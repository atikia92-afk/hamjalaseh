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
 def test_sign_in_returns_only_to_known_sections_and_keeps_errors_private(self):
  server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,set()));threading.Thread(target=server.serve_forever,daemon=True).start()
  def visit(method,path,form=None):
   c=http.client.HTTPConnection('127.0.0.1',server.server_port)
   c.request(method,path,form,{'Accept':'text/html','Content-Type':'application/x-www-form-urlencoded'})
   response=c.getresponse();body=response.read().decode();c.close()
   return response,body
  try:
   page,body=visit('GET','/connect?section=meetings')
   self.assertIn('name="section" value="meetings"',body)
   self.assertIn("style-src 'nonce-",page.getheader('Content-Security-Policy'))
   self.assertNotIn('unsafe-inline',page.getheader('Content-Security-Policy'))
   for section,expected in [('meetings','meetings'),('dashboard','dashboard'),('https://evil.invalid','upload')]:
    response,_=visit('POST','/connect','code=test-owner&section='+section)
    self.assertEqual(response.getheader('Location'),'https://ashvin.atiekiaee.ir/#'+expected)
   response,body=visit('POST','/connect','code=incorrect-key&meeting=meeting-1')
   self.assertEqual(response.status,401);self.assertNotIn('incorrect-key',body)
   self.assertIn('role="alert"',body);self.assertIn('value="meeting-1"',body)
   self.assertIsNone(response.getheader('Set-Cookie'))
  finally:server.shutdown();server.server_close()
 def test_private_code_file_sign_in_uses_existing_credential_without_persisting_it(self):
  code='file-login-test-only-'+'x'*32;self.service.access_hash=hashlib.sha256(code.encode()).hexdigest()
  server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,set()));threading.Thread(target=server.serve_forever,daemon=True).start()
  def send(file_text,typed=''):
   boundary='ashvin-test-boundary';parts=[]
   for name,value in [('code',typed),('meeting','meeting-1'),('codefile',file_text)]:
    parts.append('--'+boundary+'\r\nContent-Disposition: form-data; name="'+name+'"'+('; filename="private.txt"' if name=='codefile' else '')+'\r\n\r\n'+value+'\r\n')
   data=(''.join(parts)+'--'+boundary+'--\r\n').encode();c=http.client.HTTPConnection('127.0.0.1',server.server_port);c.request('POST','/connect',data,{'Content-Type':'multipart/form-data; boundary='+boundary});r=c.getresponse();raw=r.read();headers=dict(r.getheaders());status=r.status;c.close();return status,raw,headers
  try:
   c=http.client.HTTPConnection('127.0.0.1',server.server_port);c.request('GET','/connect?meeting=meeting-1');r=c.getresponse();r.read();self.assertEqual(r.getheader('Referrer-Policy'),'same-origin');self.assertIn("form-action 'self' https://ashvin.atiekiaee.ir;",r.getheader('Content-Security-Policy'));c.close()
   status,raw,headers=send('کد خصوصی ورود\n'+code+'\nفقط برای اشوین');self.assertEqual(status,303);self.assertIn('HttpOnly',headers['Set-Cookie']);self.assertEqual(headers['Location'],'https://ashvin.atiekiaee.ir/#meeting/meeting-1');self.assertNotIn(code,headers['Location']);self.assertNotIn(code,'\n'.join(self.service.db.iterdump()))
   self.assertEqual(send('wrong-file-content')[0],401)
   self.assertEqual(send('')[0],401)
   self.assertEqual(send('',code)[0],303)
   self.assertEqual(send('x'*4097)[0],400)
  finally:server.shutdown();server.server_close()
if __name__=='__main__':unittest.main()
