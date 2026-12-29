#!/usr/bin/env python3
"""Single-workspace Speechmatics proxy. No speaker recognition or voiceprints."""
import hashlib
import errno
import hmac
import io
import json
import math
import os
import re
import secrets
import sqlite3
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import html
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.cookies import SimpleCookie, CookieError
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from minutes_service import configured as minutes_configured, provider_name, generate_report, source_digest, validate_report, MinutesError
from minutes_learning import LearningStore,suggest_rules
from meeting_store import MeetingStore,WorkspaceError

UPLOAD_CHUNK = 256 * 1024
PROVIDER_URL = "https://eu1.asr.api.speechmatics.com/v2"
EXTENSIONS = {"webm", "wav", "mp3", "m4a", "mp4", "ogg", "flac", "mpeg", "mpga"}
JOB_ID = re.compile(r"[a-zA-Z0-9_-]{5,100}\Z")
SESSION_AGE = 7 * 86400
SESSION_COOKIE = '__Secure-ashvin_test'


class ServiceError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class AudioSource:
    """A length-delimited incoming audio stream; never read it into one buffer."""
    def __init__(self, stream, length):
        self.stream, self.length = stream, length

    def chunks(self):
        remaining = self.length
        while remaining:
            chunk = self.stream.read(min(UPLOAD_CHUNK, remaining))
            if not chunk:
                raise ServiceError(400, 'incomplete', 'فایل کامل دریافت نشد؛ دوباره ارسال کنید.')
            remaining -= len(chunk)
            yield chunk


class MultipartAudio:
    def __init__(self, prefix, audio, suffix):
        self.prefix, self.audio, self.suffix = prefix, audio, suffix
        self.length = len(prefix) + audio.length + len(suffix)

    def __iter__(self):
        yield self.prefix
        yield from self.audio.chunks()
        yield self.suffix


def normalize_transcript(data):
    """Only retain text/times/anonymous labels; never retain voice identifiers."""
    segments, speakers = [], set()
    current = None
    unknown = False
    results = data.get("results")
    if not isinstance(results, list):
        raise ServiceError(502, "invalid_output", "پاسخ متن سرویس معتبر نیست.")
    for item in results:
        if item.get("type") not in ("word", "punctuation"):
            continue
        alternatives = item.get("alternatives") or []
        if not alternatives:
            continue
        content = alternatives[0].get("content", "")
        if not isinstance(content, str) or not content.strip():
            continue
        if item["type"] == "punctuation":
            if current:
                current["text"] += content
            continue
        label = alternatives[0].get("speaker")
        label = label[:32] if isinstance(label, str) and label not in ("UU", "", "unknown") else None
        if label:
            speakers.add(label)
        else:
            unknown = True
        try:
            start, end = float(item["start_time"]), float(item["end_time"])
            if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end < start:
                continue
        except (KeyError, ValueError, TypeError):
            continue
        if (not current or current["speaker"] != label or start - current["end"] > 1.5
                or len(current["text"]) > 450
                or (current["text"].endswith((".", "؟", "?", "!")) and start - current["start"] > 10)):
            current = {"start": start, "end": end, "speaker": label, "text": content}
            segments.append(current)
        else:
            current["text"] += " " + content
            current["end"] = max(end, current["end"])
        confidence=alternatives[0].get('confidence')
        if type(confidence) in (int,float) and 0<=confidence<0.75:
            current['reviewReasons']=['low_confidence']
    return {"language": "fa", "segments": segments, "speakerCount": len(speakers),
            "unknownSpeech": unknown, "text": "\n".join(s["text"] for s in segments)}


class SpeechService:
    def __init__(self, directory, access_hash, provider=None, daily_limit=20):
        self.directory = Path(directory)
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.access_hash = access_hash.strip()
        if not re.fullmatch(r"[a-f0-9]{64}", self.access_hash):
            raise ValueError("A SHA-256 access-code hash is required")
        self.lock = threading.RLock()
        self.submit_lock = threading.Lock()
        self.minutes_lock = threading.Lock()
        self.workflow_lock = threading.Lock()
        self.learning_lock = threading.Lock()
        self.provider = provider or self.provider_request
        self.daily_limit = daily_limit
        self.failures = {}
        self.db = sqlite3.connect(self.directory / "jobs.sqlite3", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("""CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY, request_id TEXT UNIQUE, created REAL, updated REAL,
            status TEXT, provider_id TEXT, result TEXT, error TEXT)""")
        self.db.execute("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires REAL)")
        self.db.execute('CREATE TABLE IF NOT EXISTS minutes_reports (job_id TEXT PRIMARY KEY, source_digest TEXT, report TEXT, created REAL)')
        self.db.execute('CREATE TABLE IF NOT EXISTS meeting_workflows (job_id TEXT PRIMARY KEY)')
        self.db.execute('CREATE TABLE IF NOT EXISTS minutes_tasks (job_id TEXT PRIMARY KEY, status TEXT, updated REAL, error_code TEXT, error TEXT)')
        self.db.execute('CREATE TABLE IF NOT EXISTS minutes_progress (job_id TEXT PRIMARY KEY, message TEXT)')
        self.db.execute('CREATE TABLE IF NOT EXISTS minutes_steps (job_id TEXT, step_key TEXT, value TEXT, PRIMARY KEY(job_id,step_key))')
        self.learning=LearningStore(self.db,self.lock)
        self.workspace=MeetingStore(self.db,self.lock)
        self.db.execute("UPDATE minutes_tasks SET status='queued' WHERE status='running'")
        self.db.execute("UPDATE jobs SET status='failed', error=? WHERE status='submitting'",
                        ("ارسال قبلی کامل نشد؛ وضعیت آن را در حساب Speechmatics بررسی کنید.",))
        self.db.commit()

    def api_key(self):
        try:
            return json.loads((self.directory / "provider.json").read_text())["api_key"]
        except (OSError, ValueError, KeyError):
            return ""

    def create_session(self):
        token = secrets.token_urlsafe(32)
        with self.lock:
            self.db.execute('DELETE FROM sessions WHERE expires <= ?', (time.time(),))
            self.db.execute('INSERT INTO sessions VALUES (?, ?)',
                            (hashlib.sha256(token.encode()).hexdigest(), time.time() + SESSION_AGE))
            self.db.commit()
        return token

    def session_authorized(self, cookie_header):
        try:
            cookies = SimpleCookie(cookie_header)
            token = cookies[SESSION_COOKIE].value if SESSION_COOKIE in cookies else ''
        except CookieError:
            return False
        if not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
            return False
        with self.lock:
            row = self.db.execute('SELECT expires FROM sessions WHERE token_hash=?',
                                  (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
            return bool(row and row['expires'] > time.time())

    def authenticate(self, authorization, address):
        now = time.time()
        with self.lock:
            self.failures = {k: v for k, v in self.failures.items() if now - v[0] < 600}
            failed = self.failures.get(address, (now, 0))
            if failed[1] >= 15:
                raise ServiceError(429, "auth_limit", "تلاش‌های ناموفق زیاد است؛ ده دقیقه بعد دوباره تلاش کنید.")
        token = authorization[7:] if authorization.startswith("Bearer ") else ""
        if not token or not hmac.compare_digest(hashlib.sha256(token.encode()).hexdigest(), self.access_hash):
            with self.lock:
                self.failures[address] = (failed[0], failed[1] + 1)
            raise ServiceError(401, "unauthorized", "کد دسترسی پردازش درست نیست.")
        with self.lock:
            self.failures.pop(address, None)

    def provider_request(self, method, path, body=None, content_type=None, key=None):
        started = time.monotonic()
        headers = {"Authorization": "Bearer " + (key or self.api_key()), "Accept": "application/json"}
        if content_type:
            headers["Content-Type"] = content_type
        if isinstance(body, MultipartAudio):
            headers['Content-Length'] = str(body.length)
        request = urllib.request.Request(PROVIDER_URL + path, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=3600 if isinstance(body, MultipartAudio) else 120) as response:
                raw = response.read(10 * 1024 * 1024 + 1)
                if len(raw) > 10 * 1024 * 1024:
                    raise ServiceError(502, "output_large", "پاسخ سرویس بیش از حد بزرگ است.")
                return json.loads(raw)
        except urllib.error.HTTPError as error:
            if error.code in (401, 403):
                raise ServiceError(503, "provider_auth", "کلید یا دسترسی حساب Speechmatics را بررسی کنید.") from None
            if error.code == 429:
                raise ServiceError(429, "provider_limit", "سهمیه یا ظرفیت سرویس پر است؛ کمی بعد تلاش کنید.") from None
            if error.code == 413:
                raise ServiceError(413, 'provider_file_size', 'سرویس پردازش حجم فایل را نپذیرفت؛ برای ارسال مستقیم، فایل باید کمتر از ۱ گیگابایت باشد.') from None
            raise ServiceError(502, "provider_error", "سرویس پردازش درخواست را نپذیرفت؛ فایل و حساب سرویس را بررسی کنید.") from None
        except (OSError, urllib.error.URLError, TimeoutError, ValueError) as error:
            cause = getattr(error, 'reason', error)
            # Operational diagnostics only: never URLs, credentials, bodies or transcript text.
            print(json.dumps({'event':'provider_transport_error', 'type':type(error).__name__,
                              'cause':type(cause).__name__, 'errno':getattr(cause, 'errno', None),
                              'elapsed_seconds':round(time.monotonic()-started, 1)}), flush=True)
            raise ServiceError(502, "provider_unavailable", "ارتباط با سرویس پردازش برقرار نشد.") from None

    def configure(self, key):
        if not isinstance(key, str) or not 16 <= len(key.strip()) <= 8192 or "\n" in key or "\r" in key:
            raise ServiceError(400, "invalid_key", "کلید API معتبر را وارد کنید.")
        key = key.strip()
        self.provider("GET", "/jobs?limit=1", key=key)
        with self.lock:
            target = self.directory / "provider.json"
            temporary = self.directory / (".provider-" + uuid.uuid4().hex)
            with open(temporary, "x", encoding="utf-8") as stream:
                os.chmod(temporary, 0o600)
                json.dump({"api_key": key}, stream)
            os.replace(temporary, target)
        return {"configured": True, "provider": "Speechmatics"}

    def cleanup(self):
        self.db.execute("DELETE FROM jobs WHERE created < ?", (time.time() - 86400,))
        self.db.execute('DELETE FROM minutes_reports WHERE job_id NOT IN (SELECT id FROM jobs)')
        self.db.execute('DELETE FROM meeting_workflows WHERE job_id NOT IN (SELECT id FROM jobs)')
        self.db.execute('DELETE FROM minutes_tasks WHERE job_id NOT IN (SELECT id FROM jobs)')
        self.db.execute('DELETE FROM minutes_progress WHERE job_id NOT IN (SELECT id FROM jobs)')
        self.db.execute('DELETE FROM minutes_steps WHERE job_id NOT IN (SELECT id FROM jobs)')
        self.db.execute('DELETE FROM minutes_learning_snapshots WHERE job_id NOT IN (SELECT id FROM jobs)')
        self.db.execute('DELETE FROM minutes_learning_usage WHERE created < ?',(time.time()-86400,))
        self.db.commit()

    @staticmethod
    def public_job(row):
        output = {"id": row["id"], "status": row["status"], "error": row["error"]}
        if row["result"]:
            output["result"] = json.loads(row["result"])
        return output

    def submit(self, audio, filename, request_id, auto_minutes=False):
        if not isinstance(request_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{8,100}", request_id):
            raise ServiceError(400, "request_id", "شناسه درخواست معتبر نیست.")
        extension = filename.lower().rsplit(".", 1)[-1]
        source = audio if isinstance(audio, AudioSource) else AudioSource(io.BytesIO(audio), len(audio))
        if extension not in EXTENSIONS or source.length <= 0:
            raise ServiceError(400, "invalid_audio", "یک فایل صوتی معتبر و غیرخالی انتخاب کنید.")
        with self.lock:
            self.cleanup()
            existing = self.db.execute("SELECT * FROM jobs WHERE request_id=?", (request_id,)).fetchone()
            if existing:
                return self.public_job(existing)
            if not self.api_key():
                raise ServiceError(503, "not_configured", "ابتدا کلید Speechmatics را در راه‌اندازی پردازش ثبت کنید.")
            used = self.db.execute("SELECT COUNT(*) FROM jobs WHERE created > ?", (time.time() - 86400,)).fetchone()[0]
            if used >= self.daily_limit:
                raise ServiceError(429, "daily_limit", "سقف پردازش روزانه این فضای کاری پر شده است.")
            if self.db.execute("SELECT 1 FROM jobs WHERE status IN ('submitting','processing')").fetchone():
                raise ServiceError(409, "busy", "ابتدا پردازش فایل قبلی را کامل کنید.")
            identifier = str(uuid.uuid4())
            now = time.time()
            self.db.execute("INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)",
                            (identifier, request_id, now, now, "submitting", None, None, None))
            if auto_minutes:
                self.db.execute('INSERT INTO meeting_workflows VALUES (?)',(identifier,))
            self.db.commit()
        boundary = "ashvin-" + uuid.uuid4().hex
        config = {"type": "transcription", "transcription_config": {
            "language": "fa", "operating_point": "enhanced", "diarization": "speaker"}}
        # Never request get_speakers, speaker identifiers, enrollment, or recognition.
        prefix = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"config\"\r\n\r\n".encode()
                   + json.dumps(config).encode() + f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"data_file\"; filename=\"meeting.{extension}\"\r\nContent-Type: application/octet-stream\r\n\r\n".encode()
                   )
        try:
            # Complete the browser upload before starting the provider's HTTP request.
            # This keeps slow client connections out of the provider upload deadline.
            # TemporaryFile is private and is removed on success, failure and disconnect.
            with tempfile.TemporaryFile(mode='w+b') as staged:
                for chunk in source.chunks():
                    staged.write(chunk)
                staged.seek(0)
                payload = MultipartAudio(prefix, AudioSource(staged, source.length), f"\r\n--{boundary}--\r\n".encode())
                result = self.provider("POST", "/jobs", payload, "multipart/form-data; boundary=" + boundary)
            provider_id = result.get("id", "")
            if not isinstance(provider_id, str) or not JOB_ID.fullmatch(provider_id):
                raise ServiceError(502, "invalid_job", "سرویس شناسه پردازش معتبر برنگرداند.")
            with self.lock:
                self.db.execute("UPDATE jobs SET provider_id=?,status='processing',updated=? WHERE id=?",
                                (provider_id, time.time(), identifier))
                self.db.commit()
        except (ServiceError, OSError) as failure:
            if isinstance(failure, ServiceError):
                error = failure
            elif getattr(failure, 'errno', None) in (errno.ENOSPC, errno.EDQUOT, errno.EACCES):
                error = ServiceError(507, 'upload_storage', 'فضای موقت سرور برای دریافت فایل کافی نیست؛ دوباره تلاش کنید.')
            else:
                error = ServiceError(408, 'upload_interrupted', 'دریافت فایل از مرورگر قطع شد؛ اتصال اینترنت را بررسی و دوباره ارسال کنید.')
            with self.lock:
                self.db.execute("UPDATE jobs SET status='failed',error=? WHERE id=?", (error.message, identifier))
                self.db.commit()
            raise error from None
        with self.lock:
            return self.public_job(self.db.execute("SELECT * FROM jobs WHERE id=?", (identifier,)).fetchone())

    def enqueue_minutes(self, identifier, retry=False):
        with self.lock:
            if self.db.execute('SELECT 1 FROM minutes_reports WHERE job_id=?',(identifier,)).fetchone():
                return
            task=self.db.execute('SELECT status FROM minutes_tasks WHERE job_id=?',(identifier,)).fetchone()
            if task and (not retry or task['status'] in ('queued','running')):
                return
            ready=minutes_configured(self.directory)
            self.learning.snapshot(identifier)
            self.db.execute('INSERT OR REPLACE INTO minutes_tasks VALUES (?,?,?,?,?)',
                (identifier,'queued' if ready else 'blocked',time.time(),None if ready else 'minutes_not_configured',
                 None if ready else 'متن جلسه آماده است؛ تهیه خودکار صورت‌جلسه منتظر فعال‌سازی مدل تحلیل متن توسط مدیر است.'))
            self.db.commit()

    def submit_text(self,data):
        """Reanalyse consented browser text; no audio resubmission or provider credential access."""
        if not isinstance(data,dict) or data.get('consent') is not True:
            raise ServiceError(400,'text_consent','تأیید ارسال متن برای تهیه صورت‌جلسه لازم است.')
        request_id=data.get('requestId');values=data.get('segments')
        if not isinstance(request_id,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{8,100}',request_id):
            raise ServiceError(400,'request_id','شناسه درخواست معتبر نیست.')
        if not isinstance(values,list) or not 1<=len(values)<=10000:
            raise ServiceError(400,'text_segments','متن جلسه معتبر نیست.')
        segments=[]
        for item in values:
            if not isinstance(item,dict):raise ServiceError(400,'text_segments','بخش متن معتبر نیست.')
            text=item.get('text');speaker=item.get('speaker');start=item.get('start');end=item.get('end',start)
            reasons=item.get('reviewReasons') or []
            if not isinstance(reasons,list) or any(not isinstance(reason,str) for reason in reasons):
                raise ServiceError(400,'text_segments','اطلاعات بازبینی متن معتبر نیست.')
            if (not isinstance(text,str) or not text.strip() or len(text)>10000 or
                (speaker is not None and (not isinstance(speaker,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,32}',speaker))) or
                type(start) not in (int,float) or type(end) not in (int,float) or
                not math.isfinite(start) or not math.isfinite(end) or start<0 or end<start):
                raise ServiceError(400,'text_segments','متن، زمان یا برچسب گوینده معتبر نیست.')
            segments.append({'text':text,'speaker':speaker,'start':start,'end':end,
                'reviewed':item.get('reviewed') is True,'reviewReasons':['low_confidence'] if 'low_confidence' in reasons else []})
        if sum(len(s['text']) for s in segments)>180000:
            raise ServiceError(400,'minutes_long','متن بیش از ظرفیت این تحلیل است؛ جلسه را تقسیم کنید.')
        with self.lock:
            self.cleanup()
            row=self.db.execute('SELECT * FROM jobs WHERE request_id=?',(request_id,)).fetchone()
            if row:
                if source_digest(json.loads(row['result'])['segments'])!=source_digest(segments):
                    raise ServiceError(409,'text_changed','متن این درخواست تغییر کرده است؛ درخواست تازه بسازید.')
                return self.public_job(row)
            if self.db.execute('SELECT count(*) FROM jobs WHERE created>?',(time.time()-86400,)).fetchone()[0]>=self.daily_limit:
                raise ServiceError(429,'daily_limit','سهمیه روزانه پردازش اشوین تمام شده است؛ بعداً تلاش کنید.')
            identifier=str(uuid.uuid4());now=time.time()
            result={'language':'fa','segments':segments,'speakerCount':len({s['speaker'] for s in segments if s['speaker']}),'text':'\n'.join(s['text'] for s in segments)}
            self.db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)',(identifier,request_id,now,now,'done','text-only',json.dumps(result,ensure_ascii=False),None))
            self.db.execute('INSERT INTO meeting_workflows VALUES (?)',(identifier,));self.db.commit()
            self.enqueue_minutes(identifier)
            return {'id':identifier,'status':'done'}

    def minutes_progress(self,identifier,message):
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO minutes_progress VALUES (?,?)',(identifier,message));self.db.commit()

    def learning_suggestions(self,data):
        if not self.learning_lock.acquire(blocking=False):
            raise MinutesError('learning_busy','پیشنهاد یادگیری دیگری در حال تهیه است.',409)
        try:
            # Charge attempts as well as successes; raw corrections are never stored here.
            with self.lock:
                self.db.execute('DELETE FROM minutes_learning_usage WHERE created < ?',(time.time()-86400,))
                used=self.db.execute('SELECT count(*) FROM minutes_learning_usage').fetchone()[0]
                if used>=10:raise MinutesError('learning_limit','سقف ۱۰ پیشنهاد یادگیری در ۲۴ ساعت پر شده است.',429)
                self.db.execute('INSERT INTO minutes_learning_usage VALUES (?)',(time.time(),));self.db.commit()
            return suggest_rules(self.directory,data)
        finally:self.learning_lock.release()

    def minutes_checkpoint(self,identifier,key,value):
        with self.lock:
            if value is None:
                row=self.db.execute('SELECT value FROM minutes_steps WHERE job_id=? AND step_key=?',(identifier,key)).fetchone()
                return json.loads(row['value']) if row else None
            self.db.execute('INSERT OR REPLACE INTO minutes_steps VALUES (?,?,?)',(identifier,key,json.dumps(value,ensure_ascii=False)));self.db.commit()

    def minutes_response(self, identifier, generate=False):
        try:
            return 200,self.get_minutes(identifier)
        except ServiceError as error:
            if error.code!='minutes_missing':
                raise
        if generate:
            self.enqueue_minutes(identifier,retry=True)
        with self.lock:
            task=self.db.execute('SELECT * FROM minutes_tasks WHERE job_id=?',(identifier,)).fetchone()
        if not task:
            raise ServiceError(404,'minutes_missing','هنوز پیش‌نویس هوشمند برای این فایل آماده نشده است.')
        if task['status'] in ('queued','running'):
            with self.lock:
                phase=self.db.execute('SELECT message FROM minutes_progress WHERE job_id=?',(identifier,)).fetchone()
            return 202,{'sourceJobId':identifier,'status':task['status'],
                        'message':phase['message'] if task['status']=='running' and phase else 'در حال تهیه صورت‌جلسه…' if task['status']=='running' else 'متن آماده است؛ صورت‌جلسه در صف تهیه است.'}
        raise ServiceError(503 if task['status']=='blocked' else 502,task['error_code'] or 'minutes_failed',
                           task['error'] or 'تهیه صورت‌جلسه کامل نشد؛ دوباره تلاش کنید.')

    def process_workflows_once(self):
        if not self.workflow_lock.acquire(blocking=False):
            return
        try:
            with self.lock:
                self.cleanup()
                jobs=self.db.execute("SELECT jobs.id FROM jobs JOIN meeting_workflows ON jobs.id=job_id WHERE status IN ('processing','done')").fetchall()
            for job in jobs:
                try:
                    value=self.poll(job['id'])
                    if value['status']=='done' and value.get('result',{}).get('segments'):
                        self.enqueue_minutes(job['id'])
                except ServiceError:
                    pass
            with self.lock:
                if minutes_configured(self.directory):
                    self.db.execute("UPDATE minutes_tasks SET status='queued',error_code=NULL,error=NULL WHERE status='blocked'")
                task=self.db.execute("SELECT job_id FROM minutes_tasks WHERE status='queued' ORDER BY updated LIMIT 1").fetchone()
                if not task:
                    self.db.commit()
                    return
                self.db.execute("UPDATE minutes_tasks SET status='running',updated=? WHERE job_id=?",(time.time(),task['job_id']))
                self.db.commit()
            try:
                self.get_minutes(task['job_id'],generate=True)
                status,code,message='done',None,None
            except ServiceError as error:
                status='blocked' if error.code=='minutes_not_configured' else 'failed'
                code,message=error.code,error.message
            except Exception:
                status,code,message='failed','minutes_failed','تهیه صورت‌جلسه کامل نشد؛ دوباره تلاش کنید.'
            with self.lock:
                self.db.execute('UPDATE minutes_tasks SET status=?,updated=?,error_code=?,error=? WHERE job_id=?',
                                (status,time.time(),code,message,task['job_id']))
                self.db.commit()
        finally:
            self.workflow_lock.release()

    def start_workflow_worker(self):
        stop=threading.Event()
        def run():
            while not stop.is_set():
                try:
                    self.process_workflows_once()
                except Exception:
                    print('{"event":"workflow_worker_error"}',flush=True)
                stop.wait(4)
        threading.Thread(target=run,daemon=True,name='ashvin-minutes').start()
        return stop

    def get_minutes(self, identifier, generate=False):
        job=self.poll(identifier)
        if job['status']!='done' or not job.get('result',{}).get('segments'):
            raise ServiceError(409,'minutes_no_transcript','ابتدا متن پردازش‌شده و غیرخالی جلسه باید آماده شود.')
        segments=job['result']['segments']
        digest=source_digest(segments)
        with self.lock:
            row=self.db.execute('SELECT report FROM minutes_reports WHERE job_id=? AND source_digest=?',(identifier,digest)).fetchone()
        if row:
            return json.loads(row['report'])
        if not generate:
            raise ServiceError(404,'minutes_missing','هنوز پیش‌نویس هوشمند برای این فایل آماده نشده است.')
        if not self.minutes_lock.acquire(blocking=False):
            raise ServiceError(409,'minutes_busy','تحلیل متن دیگری در حال انجام است؛ کمی بعد دوباره تلاش کنید.')
        try:
            report=generate_report(self.directory,segments,progress=lambda message:self.minutes_progress(identifier,message),
                checkpoint=lambda key,value:self.minutes_checkpoint(identifier,key,value),preferences=self.learning.snapshot(identifier))
            report.update(sourceJobId=identifier,generatedBy=report.pop('_provider','openai'),generatedAt=time.time())
            with self.lock:
                self.db.execute('INSERT OR REPLACE INTO minutes_reports VALUES (?,?,?,?)',(identifier,digest,json.dumps(report,ensure_ascii=False),time.time()))
                self.db.commit()
            return report
        except MinutesError as error:
            raise ServiceError(error.status,error.code,str(error)) from None
        finally:
            self.minutes_lock.release()

    def poll(self, identifier):
        with self.lock:
            self.cleanup()
            row = self.db.execute("SELECT * FROM jobs WHERE id=?", (identifier,)).fetchone()
            if not row:
                raise ServiceError(404, "job_missing", "این نتیجه موجود نیست یا مهلت ۲۴ساعته دریافت آن گذشته است.")
            if row["status"] != "processing" or time.time() - row["updated"] < 5:
                return self.public_job(row)
            self.db.execute("UPDATE jobs SET updated=? WHERE id=?", (time.time(), identifier))
            self.db.commit()
        provider_id = row["provider_id"]
        status = self.provider("GET", "/jobs/" + provider_id).get("job", {}).get("status")
        if status == "done":
            result = normalize_transcript(self.provider("GET", "/jobs/" + provider_id + "/transcript?format=json-v2"))
            with self.lock:
                self.db.execute("UPDATE jobs SET status='done',result=?,error=NULL WHERE id=?", (json.dumps(result, ensure_ascii=False), identifier))
                self.db.commit()
        elif status in ("rejected", "expired", "deleted"):
            with self.lock:
                self.db.execute("UPDATE jobs SET status='failed',error=? WHERE id=?", ("پردازش سرویس کامل نشد؛ فایل یا سهمیه حساب را بررسی کنید.", identifier))
                self.db.commit()
        with self.lock:
            return self.public_job(self.db.execute("SELECT * FROM jobs WHERE id=?", (identifier,)).fetchone())


def handler_for(service, allowed_origins):
    class Handler(BaseHTTPRequestHandler):
        server_version = "Ashvin"

        def log_message(self, *args):
            pass  # No tokens, audio, transcript text or request bodies in access logs.

        def reply(self, status, value=None, headers=None):
            body = json.dumps(value, ensure_ascii=False).encode() if value is not None else b""
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            origin = self.headers.get("Origin", "")
            if origin in allowed_origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Credentials", "true")
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Audio-Filename, X-Request-ID, X-Ashvin-Auto-Minutes")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(body)

        def body(self, maximum):
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                raise ServiceError(400, "length", "اندازه درخواست معتبر نیست.")
            if length <= 0 or length > maximum:
                raise ServiceError(413, "body_size", "حجم درخواست بیش از حد مجاز است.")
            data = self.rfile.read(length)
            if len(data) != length:
                raise ServiceError(400, "incomplete", "فایل کامل دریافت نشد.")
            return data

        def audio_body(self):
            try:
                length = int(self.headers.get('Content-Length', '0'))
            except ValueError:
                raise ServiceError(400, 'length', 'اندازه درخواست معتبر نیست.')
            if length <= 0:
                raise ServiceError(400, 'empty_audio', 'یک فایل صوتی غیرخالی انتخاب کنید.')
            return AudioSource(self.rfile, length)

        def connect_form(self):
            content_type=self.headers.get('Content-Type','')
            if content_type.split(';')[0].strip()!='multipart/form-data':
                return parse_qs(self.body(4096).decode())
            raw=self.body(12000)
            message=BytesParser(policy=email_policy).parsebytes(('Content-Type: '+content_type+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+raw)
            if not message.is_multipart():raise ServiceError(400,'connect_form','فرم ورود معتبر نیست.')
            values={};file_text=''
            for part in message.iter_parts():
                name=part.get_param('name',header='content-disposition')
                if name not in ('code','meeting','section','codefile') or name in values:raise ServiceError(400,'connect_form','فرم ورود معتبر نیست.')
                value=part.get_payload(decode=True)
                if not isinstance(value,bytes) or len(value)>4096:raise ServiceError(400,'connect_form','فایل ورود باید متنی و کوچک‌تر از ۴ کیلوبایت باشد.')
                try:text=value.decode('utf-8-sig')
                except UnicodeError:raise ServiceError(400,'connect_form','فایل کد ورود متنی معتبر نیست.')
                values[name]=[text]
                if name=='codefile':file_text=text
            if not values.get('code',[''])[0].strip() and file_text:
                candidates=re.findall(r'[A-Za-z0-9_-]{8,128}',file_text)[:64]
                values['code']=[next((s for s in candidates if hmac.compare_digest(hashlib.sha256(s.encode()).hexdigest(),service.access_hash)),'')]
            return values

        def login_page(self, fields, status=200, error=''):
            target=fields.get('meeting',[''])[0]
            target=target if re.fullmatch(r'[A-Za-z0-9_-]{1,100}',target) else ''
            section=fields.get('section',[''])[0]
            section=section if section in ('dashboard','meetings','people','decisions') else 'upload'
            nonce=secrets.token_urlsafe(18)
            body = (f'<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">'
                    '<meta name="viewport" content="width=device-width, initial-scale=1">'
                    f'<title>ورود به اشوین</title><style nonce="{nonce}">'
                    '*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;'
                    'font:15px/2 Tahoma,sans-serif;color:#183335;background:#f5f8f8;padding:20px}'
                    'main{background:white;border:1px solid #e1e9e9;border-radius:20px;padding:32px;width:min(100%,420px)}'
                    'h1{font-size:23px;margin:0 0 20px}button,input{font:inherit;border-radius:10px;width:100%;'
                    'padding:8px 12px}input{margin:6px 0 14px;border:1px solid #c3d5cf}button{color:white;'
                    'background:#12685c;border:0;margin-top:18px}summary,button{cursor:pointer}'
                    'summary,a{color:#12685c;font-size:14px}summary{margin-bottom:10px}p{font-size:13px;'
                    'color:#577372;margin:0}p[role=alert]{color:#a94440;margin:8px 0}a{display:block;text-align:center;margin-top:14px}'
                    '</style></head><body><main><h1>ورود به اشوین</h1>'
                    + ('<p role="alert">'+html.escape(error)+'</p>' if error else '') +
                    '<form method="post" enctype="multipart/form-data">'
                    '<label>کد ورود <input type="password" name="code" autocomplete="off" dir="ltr"></label>'
                    '<details><summary>ورود با فایل کد</summary>'
                    '<label>فایل کد ورود <input type="file" name="codefile" accept=".txt,text/plain"></label>'
                    '<p>فایل فقط برای ورود خوانده می‌شود و ذخیره نمی‌شود.</p></details>'
                    f'<input type="hidden" name="meeting" value="{html.escape(target,quote=True)}">'
                    f'<input type="hidden" name="section" value="{section}">'
                    '<button type="submit">ورود</button></form>'
                    '<a href="https://ashvin.atiekiaee.ir/#dashboard">بازگشت به اشوین</a></main></body></html>').encode()
            self.send_response(status)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Referrer-Policy', 'same-origin')
            self.send_header('Content-Security-Policy', f"default-src 'none'; style-src 'nonce-{nonce}'; form-action 'self' https://ashvin.atiekiaee.ir; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(body)

        def dispatch(self):
            origin = self.headers.get("Origin", "")
            route = urlsplit(self.path).path.rstrip("/")
            if origin and origin not in allowed_origins and not (route == '/connect' and origin == 'https://atiekiaee.ir'):
                raise ServiceError(403, "origin", "این مبدأ اجازه دسترسی ندارد.")
            if self.command == "OPTIONS":
                return self.reply(204)
            if self.command == "GET" and route == "/status":
                return self.reply(200, {"provider": "Speechmatics", "configured": bool(service.api_key()),
                                        "maxUploadMB": None, "authRequired": True, "retentionHours": 24,
                                        "minutesConfigured":minutes_configured(service.directory),"minutesProvider":provider_name(service.directory),"minutesVersion":"review-v2","learningAvailable":True})
            if self.command == 'GET' and route == '/connect':
                return self.login_page(parse_qs(urlsplit(self.path).query))
            if self.command == 'GET' and route == '/session':
                return self.reply(200, {'authorized': service.session_authorized(self.headers.get('Cookie', ''))})
            if self.command == 'POST' and route in ('/session', '/connect'):
                authorization = self.headers.get('Authorization', '')
                if route == '/connect':
                    form=self.connect_form()
                    code = form.get('code', [''])[0]
                    authorization = 'Bearer ' + code
                try:
                    service.authenticate(authorization, self.client_address[0])
                except ServiceError as exc:
                    if route=='/connect' and exc.status==401 and 'text/html' in self.headers.get('Accept',''):
                        return self.login_page(form,401,'کد ورود درست نیست. کد یا فایل را بررسی کنید.')
                    raise
                cookie = (SESSION_COOKIE + '=' + service.create_session() + '; Path=/api/ashvin/; '
                          'Max-Age=' + str(SESSION_AGE) + '; Secure; HttpOnly; SameSite=Strict')
                headers = {'Set-Cookie': cookie, 'Referrer-Policy': 'no-referrer'}
                if route == '/connect':
                    target=form.get('meeting',[''])[0]
                    section=form.get('section',[''])[0]
                    section=section if section in ('dashboard','meetings','people','decisions') else 'upload'
                    headers['Location'] = 'https://ashvin.atiekiaee.ir/#'+('meeting/'+target if re.fullmatch(r'[A-Za-z0-9_-]{1,100}',target) else section)
                    return self.reply(303, headers=headers)
                return self.reply(200, {'authorized': True}, headers=headers)
            # Browser sessions can process audio, but never change provider credentials.
            processing_route = route in ('/jobs','/text-jobs','/learning','/learning/suggestions','/workspace') or bool(re.fullmatch(r'/jobs/[a-f0-9-]{36}(?:/minutes)?', route))
            if not (processing_route and service.session_authorized(self.headers.get('Cookie', ''))):
                service.authenticate(self.headers.get("Authorization", ""), self.client_address[0])
            if self.command == "GET" and route == "/access":
                # This deployment has one owner credential, never a public/user grant.
                return self.reply(200, {"authorized": True, "role": "admin"})
            if route=='/workspace' and self.command=='GET':return self.reply(200,service.workspace.get())
            if route=='/workspace' and self.command=='POST':
                try:data=json.loads(self.body(12*1024*1024))
                except (ValueError,UnicodeError):raise ServiceError(400,'json','اطلاعات فضای کاری معتبر نیست.')
                return self.reply(200,service.workspace.replace(data))
            if self.command == "POST" and route == "/config":
                try:
                    data = json.loads(self.body(12000))
                    key = data.get("apiKey") if isinstance(data, dict) else None
                except ValueError:
                    raise ServiceError(400, "json", "درخواست تنظیمات معتبر نیست.")
                return self.reply(200, service.configure(key))
            if self.command == "POST" and route == "/jobs":
                if self.headers.get("Content-Type", "").split(";")[0] not in {
                    "audio/webm", "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a",
                    "audio/ogg", "audio/flac", "audio/x-flac", "video/mp4", "video/webm", "application/octet-stream"}:
                    raise ServiceError(415, "audio_type", "قالب فایل صوتی پشتیبانی نمی‌شود.")
                audio = self.audio_body()
                return self.reply(202, service.submit(audio, self.headers.get("X-Audio-Filename", ""), self.headers.get("X-Request-ID", ""),
                                                       auto_minutes=self.headers.get('X-Ashvin-Auto-Minutes')=='1'))
            if self.command=='POST' and route=='/text-jobs':
                try:data=json.loads(self.body(2*1024*1024))
                except (ValueError,UnicodeError):raise ServiceError(400,'json','متن درخواست معتبر نیست.')
                return self.reply(202,service.submit_text(data))
            if self.command=='GET' and route=='/learning':return self.reply(200,service.learning.get())
            if self.command=='POST' and route in ('/learning','/learning/suggestions'):
                try:data=json.loads(self.body(200000))
                except (ValueError,UnicodeError):raise ServiceError(400,'json','متن درخواست معتبر نیست.')
                return self.reply(200,service.learning.replace(data) if route=='/learning' else service.learning_suggestions(data))
            if self.command == "GET" and re.fullmatch(r"/jobs/[a-f0-9-]{36}", route):
                return self.reply(200, service.poll(route.rsplit("/", 1)[-1]))
            if self.command in ('GET','POST') and re.fullmatch(r'/jobs/[a-f0-9-]{36}/minutes',route):
                status,value=service.minutes_response(route.split('/')[2],generate=self.command=='POST')
                return self.reply(status,value)
            raise ServiceError(404, "not_found", "مسیر پیدا نشد.")

        def handle_request(self):
            self.connection.settimeout(300)  # Idle timeout, not a total upload-duration limit.
            try:
                self.dispatch()
            except (MinutesError,WorkspaceError) as error:
                self.reply(error.status, {"error":error.code,"message":str(error)})
            except ServiceError as error:
                self.reply(error.status, {"error": error.code, "message": error.message})
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                pass
            except Exception:
                self.reply(500, {"error": "server_error", "message": "خطای داخلی پردازش؛ کمی بعد دوباره تلاش کنید."})

        do_GET = do_POST = do_OPTIONS = handle_request
    return Handler


if __name__ == "__main__":
    access_hash = Path(os.environ.get("ASHVIN_ACCESS_HASH_FILE", "/etc/ashvin/access.sha256")).read_text().strip()
    service = SpeechService(os.environ.get("ASHVIN_STATE_DIR", "/var/lib/ashvin"), access_hash)
    service.start_workflow_worker()
    origins = set(os.environ.get("ASHVIN_ORIGINS", "https://ashvin.atiekiaee.ir").split(","))
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("ASHVIN_PORT", "8766"))), handler_for(service, origins)).serve_forever()
