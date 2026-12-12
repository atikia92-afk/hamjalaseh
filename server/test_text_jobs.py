import copy,hashlib,http.client,json,tempfile,time,threading,unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from speech_service import SpeechService,ServiceError,handler_for,SESSION_COOKIE,normalize_transcript
from test_pipeline import SEGMENTS,REPORT

class TextJobsTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.service=SpeechService(self.tmp.name,hashlib.sha256(b'test-owner').hexdigest())
  self.data={'requestId':'text-review-fixture','consent':True,'segments':copy.deepcopy(SEGMENTS)}
 def tearDown(self):self.service.db.close();self.tmp.cleanup()
 def test_expired_source_can_be_rebuilt_from_browser_text_without_audio_provider(self):
  with patch.object(self.service,'provider') as provider:
   job=self.service.submit_text(self.data);duplicate=self.service.submit_text(self.data);provider.assert_not_called()
  self.assertEqual(job['id'],duplicate['id'])
  self.assertEqual(self.service.poll(job['id'])['result']['segments'][0]['speaker'],'S1')
  with patch('speech_service.minutes_configured',return_value=True),patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)):
   self.service.process_workflows_once()
  self.assertEqual(self.service.minutes_response(job['id'])[0],200)
 def test_changed_reused_request_and_missing_consent_are_rejected(self):
  self.service.submit_text(self.data)
  changed=copy.deepcopy(self.data);changed['segments'][0]['text']='تغییر'
  with self.assertRaises(ServiceError) as error:self.service.submit_text(changed)
  self.assertEqual(error.exception.code,'text_changed')
  self.data['consent']=False
  with self.assertRaises(ServiceError):self.service.submit_text(self.data)
 def test_invalid_times_speakers_and_empty_text_are_rejected(self):
  for change in ({'start':float('nan')},{'start':True},{'end':-1},{'speaker':'نام واقعی'},{'text':''},{'reviewReasons':42}):
   data=copy.deepcopy(self.data);data['segments'][0].update(change)
   with self.assertRaises(ServiceError):self.service.submit_text(data)
 def test_progress_is_visible_and_failure_keeps_existing_report(self):
  job=self.service.submit_text(self.data)
  self.service.db.execute("UPDATE minutes_tasks SET status='running' WHERE job_id=?",(job['id'],));self.service.db.commit()
  self.service.minutes_progress(job['id'],'بازبینی تصمیم‌ها')
  self.service.minutes_checkpoint(job['id'],'test-step',{'topics':[]})
  self.assertEqual(self.service.minutes_checkpoint(job['id'],'test-step',None),{'topics':[]})
  self.assertEqual(self.service.minutes_response(job['id'])[1]['message'],'بازبینی تصمیم‌ها')
  self.service.db.execute('UPDATE jobs SET created=? WHERE id=?',(time.time()-86401,job['id']));self.service.db.commit();self.service.cleanup()
  self.assertEqual(self.service.db.execute('SELECT count(*) FROM minutes_progress').fetchone()[0],0)
  self.assertEqual(self.service.db.execute('SELECT count(*) FROM minutes_steps').fetchone()[0],0)
 def test_only_text_and_known_review_metadata_are_retained(self):
  self.data['segments'][0].update(api_key='must-not-retain',speaker_identifiers=['must-not-retain'],reviewed=True,reviewReasons=['low_confidence'])
  job=self.service.submit_text(self.data);value=self.service.poll(job['id'])
  self.assertNotIn('must-not-retain',json.dumps(value));self.assertTrue(value['result']['segments'][0]['reviewed'])
 def test_low_asr_confidence_is_preserved_without_changing_words(self):
  result=normalize_transcript({'results':[{'type':'word','start_time':0,'end_time':1,'alternatives':[{'content':'۱۰','speaker':'S1','confidence':0.4}]}]})
  self.assertEqual(result['segments'][0]['text'],'۱۰');self.assertEqual(result['segments'][0]['reviewReasons'],['low_confidence'])
 def test_text_endpoint_requires_auth_and_accepts_processing_cookie(self):
  server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,set()));threading.Thread(target=server.serve_forever,daemon=True).start()
  try:
   for headers,expected in (({},401),({'Cookie':SESSION_COOKIE+'='+self.service.create_session()},202)):
    connection=http.client.HTTPConnection('127.0.0.1',server.server_port);connection.request('POST','/text-jobs',json.dumps(self.data),{'Content-Type':'application/json',**headers})
    response=connection.getresponse();raw=response.read();self.assertEqual(response.status,expected,raw);connection.close()
  finally:server.shutdown();server.server_close()

if __name__=='__main__':unittest.main()
