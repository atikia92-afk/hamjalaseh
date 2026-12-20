"""Persistent single-owner workspace, independent of temporary ASR jobs."""
import json
import math
import re
import time
from datetime import datetime

ID=re.compile(r'[A-Za-z0-9_-]{1,100}\Z')
GROUPS=('meetings','people','decisions')
MEETING_KEYS={'id','title','date','duration','status','chain','parent','people','sample','minutes','transcript','recordings',
 'speechSpeakerCount','minutesDraft','minutesPrevious','minutesWorkflow','minutesLearningBaseline'}
RECORD_KEYS={'id','date','seconds','ext','uploaded','autoMinutes','processing','speakerMap','importedJobId','textRevision','minutesJob','minutesRequest'}
PERSON_KEYS={'id','name','role','color'}
DECISION_KEYS={'id','meeting','text','owner','due','done','sourceJobId','sourceActionIndex','sourceKey','minutesSource'}
FORBIDDEN={'__proto__','prototype','constructor','api_key','apiKey','accessCode','token','authorization','audio','blob','voiceprint','speaker_identifiers'}

class WorkspaceError(ValueError):
 def __init__(self,message,status=400,code='workspace_invalid'):
  self.status,self.code=status,code;super().__init__(message)

def clean_workspace(data):
 def fail():raise WorkspaceError('ساختار اطلاعات جلسه معتبر نیست.')
 def identifier(x):
  if not isinstance(x,str) or not ID.fullmatch(x):fail()
 def text(x,limit=200000):
  if not isinstance(x,str) or len(x)>limit:fail()
 def date(x):
  text(x,60)
  try:datetime.fromisoformat(x.replace('Z','+00:00'))
  except ValueError:fail()
 def tree(x,depth=0):
  if depth>18:fail()
  if x is None or type(x) is bool:return
  if type(x) in (int,float):
   if not math.isfinite(x):fail()
  elif isinstance(x,str):text(x)
  elif isinstance(x,list):
   if len(x)>20000:fail()
   for item in x:tree(item,depth+1)
  elif isinstance(x,dict):
   if len(x)>200:fail()
   for key,value in x.items():
    if not isinstance(key,str) or key in FORBIDDEN or len(key)>100:fail()
    tree(value,depth+1)
  else:fail()
 if not isinstance(data,dict) or set(data)!=set(GROUPS):fail()
 tree(data)
 for group,limit in [('meetings',500),('people',2000),('decisions',10000)]:
  values=data[group]
  if not isinstance(values,list) or len(values)>limit:fail()
  seen=set()
  for x in values:
   if not isinstance(x,dict):fail()
   identifier(x.get('id'))
   if x['id'] in seen:fail()
   seen.add(x['id'])
 people={p['id'] for p in data['people']};meetings={m['id'] for m in data['meetings']}
 for p in data['people']:
  if set(p)-PERSON_KEYS:fail()
  text(p.get('name'),140);text(p.get('role'),300)
  if not re.fullmatch(r'#[a-fA-F0-9]{6}',p.get('color','')):fail()
 for m in data['meetings']:
  if set(m)-MEETING_KEYS or m.get('sample') is not False:fail()
  text(m.get('title'),200);date(m.get('date'));text(m.get('minutes'))
  if m.get('status') not in ('open','draft','closed'):fail()
  identifier(m.get('chain'))
  if m.get('parent') is not None:identifier(m['parent'])
  if not isinstance(m.get('people'),list) or any(p not in people for p in m['people']):fail()
  if not isinstance(m.get('transcript'),list) or not isinstance(m.get('recordings'),list):fail()
  for t in m['transcript']:
   if not isinstance(t,dict):fail()
   identifier(t.get('id'));text(t.get('text'),10000);text(t.get('time'),30)
   if t.get('speaker') is not None and t['speaker'] not in people:fail()
  for r in m['recordings']:
   if not isinstance(r,dict) or set(r)-RECORD_KEYS:fail()
   identifier(r.get('id'))
   date(r.get('date'))
   if r.get('ext') not in ('webm','wav','mp3','m4a','mp4','ogg','flac','mpeg','mpga'):fail()
   if not isinstance(r.get('speakerMap',{}),dict):fail()
   if any(v is not None and v not in people for v in r.get('speakerMap',{}).values()):fail()
   processing=r.get('processing')
   if processing is not None:
    if not isinstance(processing,dict):fail()
    if 'id' in processing:identifier(processing['id'])
    result=processing.get('result')
    if result is not None:
     if not isinstance(result,dict) or not isinstance(result.get('segments'),list):fail()
     for s in result['segments']:
      if not isinstance(s,dict):fail()
      text(s.get('text'),10000)
      for key in ('start','end'):
       if key in s and (type(s[key]) not in (int,float) or s[key]<0):fail()
 for d in data['decisions']:
  if set(d)-DECISION_KEYS or d.get('meeting') not in meetings:fail()
  text(d.get('text'),12000);text(d.get('due',''),60)
  if d.get('owner') is not None and d['owner'] not in people:fail()
  if type(d.get('done')) is not bool:fail()
 # Stored data is a JSON value with no file blobs, API credentials or sample voice data.
 return json.loads(json.dumps(data,ensure_ascii=False,allow_nan=False))

class MeetingStore:
 def __init__(self,db,lock):
  self.db,self.lock=db,lock
  db.execute('CREATE TABLE IF NOT EXISTS meeting_workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL, updated REAL NOT NULL)')
  db.execute('CREATE TABLE IF NOT EXISTS meeting_workspace_history (revision INTEGER PRIMARY KEY, data TEXT NOT NULL, updated REAL NOT NULL)')
  db.execute('INSERT OR IGNORE INTO meeting_workspace VALUES (1,0,?,?)',(json.dumps({g:[] for g in GROUPS}),time.time()))
 def get(self):
  with self.lock:
   row=self.db.execute('SELECT revision,data,updated FROM meeting_workspace WHERE id=1').fetchone()
   return {'revision':row['revision'],'data':json.loads(row['data']),'updatedAt':row['updated']}
 def replace(self,value):
  if not isinstance(value,dict) or type(value.get('revision')) is not int or value['revision']<0:raise WorkspaceError('نسخه فضای کاری معتبر نیست.')
  data=clean_workspace(value.get('data'));raw=json.dumps(data,ensure_ascii=False,allow_nan=False)
  if len(raw.encode())>12*1024*1024:raise WorkspaceError('فضای کاری بیش از ظرفیت فعلی است.',413)
  with self.lock:
   current=self.get()
   if current['revision']!=value['revision']:raise WorkspaceError('نسخه دیگری از اطلاعات روی سرور ثبت شده است؛ ابتدا تغییرات را همگام کنید.',409,'workspace_conflict')
   if current['data']==data:return current
   self.db.execute('INSERT OR REPLACE INTO meeting_workspace_history VALUES (?,?,?)',(current['revision'],json.dumps(current['data'],ensure_ascii=False),current['updatedAt']))
   self.db.execute('UPDATE meeting_workspace SET revision=?,data=?,updated=? WHERE id=1',(current['revision']+1,raw,time.time()))
   self.db.execute('DELETE FROM meeting_workspace_history WHERE revision NOT IN (SELECT revision FROM meeting_workspace_history ORDER BY revision DESC LIMIT 20)')
   self.db.commit();return self.get()
