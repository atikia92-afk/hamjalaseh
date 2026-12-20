import copy,hashlib,http.client,json,tempfile,threading,time,unittest
from pathlib import Path
from http.server import ThreadingHTTPServer
from speech_service import SpeechService,handler_for,SESSION_COOKIE
from meeting_store import WorkspaceError,clean_workspace

DATA={'meetings':[{'id':'meeting-1','title':'جلسه خصوصی','date':'2026-12-15T10:00:00Z','duration':25,'status':'open','chain':'chain-1','parent':None,'people':['person-1'],'sample':False,'minutes':'متن خصوصی','transcript':[{'id':'turn-1','text':'متن جلسه','time':'00:01','speaker':'person-1'}],'recordings':[]}],
 'people':[{'id':'person-1','name':'حاضر جلسه','role':'مدیر','color':'#e7eee8'}],
 'decisions':[{'id':'decision-1','meeting':'meeting-1','text':'پیگیری کار','owner':'person-1','due':'','done':False,'minutesSource':'job-1:0'}]}
class WorkspaceTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.hash=hashlib.sha256(b'test-owner').hexdigest();self.service=SpeechService(self.tmp.name,self.hash)
 def tearDown(self):self.service.db.close();self.tmp.cleanup()
 def test_persists_across_restart_and_job_cleanup(self):
  value=self.service.workspace.replace({'revision':0,'data':DATA});self.assertEqual(value['revision'],1)
  self.service.cleanup();self.assertEqual(self.service.workspace.get()['data'],DATA)
  self.service.db.close();self.service=SpeechService(self.tmp.name,self.hash)
  self.assertEqual(self.service.workspace.get()['data'],DATA)
 def test_concurrent_update_cannot_overwrite_and_previous_revision_is_retained(self):
  self.service.workspace.replace({'revision':0,'data':DATA});changed=copy.deepcopy(DATA);changed['meetings'][0]['minutes']='ویرایش تازه'
  self.service.workspace.replace({'revision':1,'data':changed})
  with self.assertRaises(WorkspaceError) as e:self.service.workspace.replace({'revision':1,'data':DATA})
  self.assertEqual(e.exception.status,409);self.assertEqual(self.service.workspace.get()['data'],changed)
  old=self.service.db.execute('SELECT data FROM meeting_workspace_history WHERE revision=1').fetchone()[0];self.assertEqual(json.loads(old),DATA)
  self.assertEqual(self.service.workspace.replace({'revision':2,'data':changed})['revision'],2)
 def test_invalid_references_secrets_samples_and_unsafe_identifiers_rejected(self):
  for change in [lambda x:x['people'][0].update(color='red;evil'),lambda x:x['meetings'][0].update(id='"onclick='),lambda x:x['meetings'][0].update(sample=True),lambda x:x['meetings'][0].update(people=['absent']),lambda x:x['meetings'][0].update(date='invalid'),lambda x:x['meetings'][0].update(token='secret'),lambda x:x['people'][0].update(sample=True),lambda x:x['decisions'][0].update(owner='absent'),lambda x:x['meetings'].append(copy.deepcopy(x['meetings'][0]))]:
   data=copy.deepcopy(DATA);change(data)
   with self.assertRaises(WorkspaceError):clean_workspace(data)
  self.assertEqual(self.service.workspace.get()['revision'],0)
 def test_workspace_requires_auth_accepts_same_owner_on_independent_sessions_and_rejects_foreign_origins(self):
  server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,{'https://ashvin.atiekiaee.ir'}));threading.Thread(target=server.serve_forever,daemon=True).start()
  def request(method,path,headers={},data=None):
   c=http.client.HTTPConnection('127.0.0.1',server.server_port);c.request(method,path,json.dumps(data) if data is not None else None,headers);r=c.getresponse();raw=r.read();h=dict(r.getheaders());c.close();return r.status,raw,h
  try:
   self.assertEqual(request('GET','/workspace')[0],401)
   self.assertEqual(request('POST','/workspace',data={'revision':0,'data':DATA})[0],401)
   one={'Cookie':SESSION_COOKIE+'='+self.service.create_session(),'Origin':'https://ashvin.atiekiaee.ir'}
   two={'Cookie':SESSION_COOKIE+'='+self.service.create_session(),'Origin':'https://ashvin.atiekiaee.ir'}
   self.assertEqual(request('POST','/workspace',one,{'revision':0,'data':DATA})[0],200)
   status,body,headers=request('GET','/workspace',two);self.assertEqual(status,200);self.assertEqual(json.loads(body)['data'],DATA);self.assertEqual(headers['Cache-Control'],'no-store')
   self.assertEqual(request('GET','/workspace',{**two,'Origin':'https://evil.invalid'})[0],403)
   c=http.client.HTTPConnection('127.0.0.1',server.server_port);c.request('POST','/connect','code=test-owner&meeting=meeting-1',{'Content-Type':'application/x-www-form-urlencoded'});r=c.getresponse();r.read();self.assertEqual(r.status,303);self.assertEqual(r.getheader('Location'),'https://ashvin.atiekiaee.ir/#meeting/meeting-1');c.close()
   c=http.client.HTTPConnection('127.0.0.1',server.server_port);c.request('POST','/connect','code=test-owner&meeting=https://evil.invalid',{'Content-Type':'application/x-www-form-urlencoded'});r=c.getresponse();r.read();self.assertEqual(r.getheader('Location'),'https://ashvin.atiekiaee.ir/#upload');c.close()
  finally:server.shutdown();server.server_close()
if __name__=='__main__':unittest.main()
