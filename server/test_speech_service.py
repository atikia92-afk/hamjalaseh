import hashlib
import errno
import http.client
import io
import json
import tempfile
import threading
import time
import tracemalloc
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from speech_service import AudioSource, MultipartAudio, SpeechService, ServiceError, handler_for, normalize_transcript, SESSION_COOKIE

TOKEN = 'test-only-access-code-not-a-real-secret'
TRANSCRIPT = {"results": [
    {"type": "word", "start_time": 0, "end_time": 0.3, "alternatives": [{"content": "سلام", "speaker": "S1"}]},
    {"type": "punctuation", "alternatives": [{"content": "،", "speaker": "UU"}]},
    {"type": "word", "start_time": 0.4, "end_time": 0.8, "alternatives": [{"content": "شروع", "speaker": "S1"}]},
    {"type": "word", "start_time": 1, "end_time": 1.4, "alternatives": [{"content": "موافقم", "speaker": "S2"}]},
    {"type": "word", "start_time": 2, "end_time": 2.3, "alternatives": [{"content": "بله", "speaker": "UU"}]},
], "speakers": [{"speaker_identifiers": ["must-never-be-retained"]}]}


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.calls = []
        def provider(method, path, body=None, content_type=None, key=None):
            if isinstance(body, MultipartAudio):
                body = b''.join(body)  # Only the small in-memory test provider buffers its fixture.
            self.calls.append((method, path, body, content_type, key))
            if path == '/jobs?limit=1':
                return {"jobs": []}
            if method == 'POST':
                return {"id": "job-test-123"}
            if '/transcript?' in path:
                return TRANSCRIPT
            return {"job": {"status": "done"}}
        self.service = SpeechService(self.tmp.name, hashlib.sha256(TOKEN.encode()).hexdigest(), provider)

    def tearDown(self):
        self.service.db.close()
        self.tmp.cleanup()

    def configure(self):
        self.service.configure('test-only-provider-key-123')

    def test_diarization_text_punctuation_and_unknown_speaker(self):
        result = normalize_transcript(TRANSCRIPT)
        self.assertEqual(result['speakerCount'], 2)
        self.assertTrue(result['unknownSpeech'])
        self.assertEqual(result['segments'][0]['text'], 'سلام، شروع')
        self.assertEqual(result['segments'][1]['speaker'], 'S2')
        self.assertEqual(result['segments'][2]['speaker'], None)
        self.assertNotIn('speaker_identifiers', json.dumps(result))

    def test_empty_audio_result_does_not_invent_speakers(self):
        self.assertEqual(normalize_transcript({"results": []})['speakerCount'], 0)

    def test_key_not_returned_and_only_saved_after_validation(self):
        result = self.service.configure('test-only-provider-key-123')
        self.assertNotIn('key', json.dumps(result))
        self.assertTrue(self.service.api_key())
        self.service.provider = lambda *a, **k: (_ for _ in ()).throw(ServiceError(503, 'auth', 'invalid'))
        with self.assertRaises(ServiceError):
            self.service.configure('replacement-that-is-not-valid')
        self.assertEqual(self.service.api_key(), 'test-only-provider-key-123')

    def test_unconfigured_does_not_send_audio(self):
        with self.assertRaises(ServiceError) as error:
            self.service.submit(b'audio', 'file.webm', 'request-123')
        self.assertEqual(error.exception.code, 'not_configured')
        self.assertEqual(self.calls, [])

    def test_submit_uses_farsi_and_anonymous_diarization_only(self):
        self.configure()
        self.service.submit(b'audio', 'meeting.webm', 'request-123')
        payload = self.calls[-1][2].decode()
        self.assertIn('"language": "fa"', payload)
        self.assertIn('"diarization": "speaker"', payload)
        self.assertNotIn('get_speakers', payload)
        self.assertNotIn('speaker_identifiers', payload)
        self.assertEqual(list(Path(self.tmp.name).glob('*.webm')), [])

    def test_duplicate_request_does_not_rebill(self):
        self.configure()
        one = self.service.submit(b'audio', 'meeting.webm', 'request-123')
        two = self.service.submit(b'audio', 'meeting.webm', 'request-123')
        self.assertEqual(one['id'], two['id'])
        self.assertEqual(sum(c[0] == 'POST' for c in self.calls), 1)

    def test_complete_result_is_cached_without_repolling_provider(self):
        self.configure()
        job = self.service.submit(b'audio', 'meeting.webm', 'request-123')
        self.service.db.execute('UPDATE jobs SET updated=?', (time.time() - 10,))
        self.service.db.commit()
        done = self.service.poll(job['id'])
        self.assertEqual(done['status'], 'done')
        self.assertEqual(done['result']['speakerCount'], 2)
        calls = len(self.calls)
        self.service.poll(job['id'])
        self.assertEqual(len(self.calls), calls)

    def test_parallel_job_is_rejected(self):
        self.configure()
        self.service.submit(b'audio', 'meeting.webm', 'request-123')
        with self.assertRaises(ServiceError) as error:
            self.service.submit(b'audio', 'meeting.webm', 'request-456')
        self.assertEqual(error.exception.code, 'busy')

    def test_results_expire_after_one_day(self):
        self.configure()
        job = self.service.submit(b'audio', 'meeting.webm', 'request-123')
        self.service.db.execute('UPDATE jobs SET created=?', (time.time() - 86401,))
        self.service.db.commit()
        with self.assertRaises(ServiceError) as error:
            self.service.poll(job['id'])
        self.assertEqual(error.exception.status, 404)

    def test_http_access_origin_and_no_public_secret(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), handler_for(self.service, {'https://ashvin.atiekiaee.ir'}))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def get(path, headers=None):
                conn = http.client.HTTPConnection('127.0.0.1', server.server_port)
                conn.request('GET', path, headers=headers or {})
                response = conn.getresponse()
                data = json.loads(response.read())
                result = response.status, data, response.getheader('Access-Control-Allow-Origin')
                conn.close()
                return result
            status, data, origin = get('/status', {'Origin': 'https://ashvin.atiekiaee.ir'})
            self.assertEqual(status, 200)
            self.assertFalse(data['configured'])
            self.assertEqual(origin, 'https://ashvin.atiekiaee.ir')
            self.assertEqual(get('/access')[0], 401)
            self.assertEqual(get('/access', {'Authorization': 'Bearer '+TOKEN})[0], 200)
            self.assertEqual(get('/access', {'Authorization': 'Bearer '+TOKEN})[1]['role'], 'admin')
            self.assertEqual(get('/status', {'Origin': 'https://untrusted.example'})[0], 403)
            self.assertNotIn(TOKEN, json.dumps(data))
        finally:
            server.shutdown()
            server.server_close()

    def test_configuration_requires_private_owner_credential(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), handler_for(self.service, set()))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            for token, expected in [('', 401), ('invalid-owner-code', 401), (TOKEN, 200)]:
                conn = http.client.HTTPConnection('127.0.0.1', server.server_port)
                body = json.dumps({'apiKey': 'test-only-provider-key-123'})
                conn.request('POST', '/config', body=body, headers={
                    'Content-Type': 'application/json', 'Authorization': 'Bearer '+token})
                response = conn.getresponse()
                result = json.loads(response.read())
                self.assertEqual(response.status, expected)
                self.assertNotIn('test-only-provider-key-123', json.dumps(result))
                conn.close()
            self.assertEqual(len(self.calls), 1, 'unauthorized attempts must never reach the provider')
        finally:
            server.shutdown()
            server.server_close()

    def test_processing_session_is_private_expires_and_cannot_configure(self):
        self.configure()
        server = ThreadingHTTPServer(('127.0.0.1', 0), handler_for(self.service, {'https://ashvin.atiekiaee.ir'}))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            def request(method, path, headers=None, body=None):
                conn = http.client.HTTPConnection('127.0.0.1', server.server_port)
                conn.request(method, path, body=body, headers=headers or {})
                response = conn.getresponse()
                result = response.status, json.loads(response.read()), dict(response.getheaders())
                conn.close()
                return result
            self.assertFalse(request('GET', '/session')[1]['authorized'])
            self.assertEqual(request('POST', '/session')[0], 401)
            status, data, headers = request('POST', '/session', {
                'Authorization': 'Bearer '+TOKEN, 'Origin': 'https://ashvin.atiekiaee.ir'})
            self.assertEqual(status, 200)
            self.assertEqual(data, {'authorized': True})
            cookie = headers['Set-Cookie']
            self.assertIn('Secure; HttpOnly; SameSite=Strict', cookie)
            self.assertIn('Path=/api/ashvin/', cookie)
            self.assertEqual(headers['Access-Control-Allow-Credentials'], 'true')
            self.assertNotIn(TOKEN, cookie)
            self.assertNotIn('test-only-provider-key-123', json.dumps(data))
            auth = {'Cookie': cookie.split(';')[0]}
            self.assertTrue(request('GET', '/session', auth)[1]['authorized'])
            self.assertEqual(request('GET', '/access', auth)[0], 401)
            self.assertEqual(request('POST', '/config', auth, json.dumps({'apiKey':'new-test-provider-key'}))[0], 401)
            self.assertEqual(request('GET', '/session', {'Cookie': SESSION_COOKIE+'='+'x'*43})[1]['authorized'], False)
            upload = {**auth, 'Content-Type':'audio/wav', 'X-Audio-Filename':'test.wav', 'X-Request-ID':'session-test-123'}
            self.assertEqual(request('POST', '/jobs', upload, b'audio')[0], 202)
            self.assertEqual(request('GET', '/session', {**auth, 'Origin':'https://untrusted.example'})[0], 403)
            self.service.db.execute('UPDATE sessions SET expires=?', (time.time()-1,))
            self.service.db.commit()
            self.assertFalse(request('GET', '/session', auth)[1]['authorized'])
            self.assertEqual(request('POST', '/jobs', upload, b'audio')[0], 401)
        finally:
            server.shutdown()
            server.server_close()

    def test_private_connect_page_exchanges_code_without_secret_redirect(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), handler_for(self.service, set()))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            conn = http.client.HTTPConnection('127.0.0.1', server.server_port)
            conn.request('POST', '/connect', body='code='+TOKEN, headers={'Origin':'https://atiekiaee.ir'})
            response = conn.getresponse()
            response.read()
            self.assertEqual(response.status, 303)
            self.assertEqual(response.getheader('Location'), 'https://ashvin.atiekiaee.ir/#upload')
            self.assertIn('HttpOnly', response.getheader('Set-Cookie'))
            conn.close()
        finally:
            server.shutdown()
            server.server_close()


    def test_incomplete_upload_is_not_accepted(self):
        self.configure()
        with self.assertRaises(ServiceError) as error:
            self.service.submit(AudioSource(io.BytesIO(b'short'), 100), 'meeting.wav', 'incomplete-test-123')
        self.assertEqual(error.exception.code, 'incomplete')
        self.assertEqual(self.service.db.execute('SELECT status FROM jobs').fetchone()[0], 'failed')

    def test_provider_starts_only_after_complete_receive_and_temporary_file_is_closed(self):
        self.configure()
        source = io.BytesIO(b'a' * (512*1024+1))
        observed = {}
        def provider(method, path, body=None, content_type=None, key=None):
            self.assertEqual(source.tell(), 512*1024+1, 'provider must not start during browser upload')
            observed['file'] = body.audio.stream
            self.assertFalse(observed['file'].closed)
            received = sum(len(chunk) for chunk in body)
            self.assertGreater(received, 512*1024+1)
            return {'id':'staged-complete-job'}
        self.service.provider = provider
        result = self.service.submit(AudioSource(source, 512*1024+1), 'test.wav', 'staged-source-test')
        self.assertEqual(result['status'], 'processing')
        self.assertTrue(observed['file'].closed)

    def test_provider_failure_closes_temporary_file(self):
        self.configure()
        observed = {}
        def provider(method, path, body=None, content_type=None, key=None):
            observed['file'] = body.audio.stream
            raise ServiceError(502, 'provider_test_failure', 'test failure')
        self.service.provider = provider
        with self.assertRaises(ServiceError):
            self.service.submit(b'audio', 'test.wav', 'staged-failure-test')
        self.assertTrue(observed['file'].closed)
        self.assertEqual(self.service.db.execute('SELECT status FROM jobs').fetchone()[0], 'failed')

    def test_disk_full_and_client_disconnect_are_distinct(self):
        self.configure()
        with patch('speech_service.tempfile.TemporaryFile', side_effect=OSError(errno.ENOSPC, 'test disk full')):
            with self.assertRaises(ServiceError) as disk:
                self.service.submit(b'audio', 'test.wav', 'disk-full-test-123')
        self.assertEqual(disk.exception.code, 'upload_storage')
        class Disconnected:
            def read(self, size):
                raise ConnectionResetError(errno.ECONNRESET, 'test disconnect')
        with self.assertRaises(ServiceError) as network:
            self.service.submit(AudioSource(Disconnected(), 1000), 'test.wav', 'disconnect-test-123')
        self.assertEqual(network.exception.code, 'upload_interrupted')
        self.assertEqual(self.service.db.execute("SELECT COUNT(*) FROM jobs WHERE status='failed'").fetchone()[0], 2)

    def test_32_mib_streams_through_http_and_provider_without_full_memory_buffer(self):
        self.configure()
        self.service.provider = self.service.provider_request
        size = 32 * 1024 * 1024
        received = {}
        class Provider(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass
            def do_POST(self):
                remaining = int(self.headers['Content-Length'])
                received['length'] = remaining
                received['transfer_encoding'] = self.headers.get('Transfer-Encoding')
                received['prefix'] = self.rfile.read(min(1024, remaining))
                remaining -= len(received['prefix'])
                while remaining:
                    chunk = self.rfile.read(min(64 * 1024, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)
                received['remaining'] = remaining
                result = b'{"id":"large-stream-test-job"}'
                self.send_response(201)
                self.send_header('Content-Length', str(len(result)))
                self.end_headers()
                self.wfile.write(result)
        provider = ThreadingHTTPServer(('127.0.0.1', 0), Provider)
        server = ThreadingHTTPServer(('127.0.0.1', 0), handler_for(self.service, set()))
        for item in (provider, server):
            threading.Thread(target=item.serve_forever, daemon=True).start()
        try:
            with patch('speech_service.PROVIDER_URL', 'http://127.0.0.1:'+str(provider.server_port)):
                conn = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=30)
                chunk = b'a' * (64 * 1024)
                tracemalloc.start()
                conn.request('POST', '/jobs', body=(chunk for _ in range(size//len(chunk))), headers={
                    'Authorization':'Bearer '+TOKEN, 'Content-Type':'audio/wav', 'Content-Length':str(size),
                    'X-Audio-Filename':'large.wav', 'X-Request-ID':'large-stream-request-123'})
                response = conn.getresponse()
                result = json.loads(response.read())
                _, peak = tracemalloc.get_traced_memory()
                tracemalloc.stop()
                conn.close()
                self.assertEqual(response.status, 202)
                self.assertEqual(result['status'], 'processing')
                self.assertGreater(received['length'], size)
                self.assertEqual(received['remaining'], 0)
                self.assertIsNone(received['transfer_encoding'], 'stream must have an exact Content-Length')
                self.assertIn(b'"language": "fa"', received['prefix'])
                self.assertLess(peak, 8*1024*1024, 'upload must not accumulate the 32 MiB body in memory')
                self.assertEqual(list(Path(self.tmp.name).glob('*.wav')), [])
        finally:
            if tracemalloc.is_tracing():
                tracemalloc.stop()
            for item in (server, provider):
                item.shutdown()
                item.server_close()


if __name__ == '__main__':
    unittest.main()
