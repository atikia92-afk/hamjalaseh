import copy
import hashlib
import http.client
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from speech_service import SpeechService,handler_for,ServiceError
from minutes_service import MinutesError
from configure_minutes import verify_key

SEGMENTS=[{'speaker':'S1','start':0,'end':2,'text':'من نمونه را آماده می‌کنم.'}]
REPORT={'title':'آزمون جریان','summary':'تهیه نمونه','topics':[{'title':'نمونه','summary':'آماده‌سازی','segmentIds':[0]}],
        'decisions':[],'actions':[{'text':'آماده‌سازی نمونه','ownerSpeaker':'S1','dueText':None,'segmentIds':[0]}],'openQuestions':[],'warnings':[]}
JOB='11111111-2222-3333-4444-555555555555'
TOKEN='test-only-workflow-owner'

class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.service=SpeechService(self.tmp.name,hashlib.sha256(TOKEN.encode()).hexdigest())
        now=time.time()
        self.service.db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)',(JOB,'workflow-req',now,now,'done','test-provider',json.dumps({'segments':SEGMENTS}),None))
        self.service.db.commit()

    def tearDown(self):
        self.service.db.close();self.tmp.cleanup()

    def configure(self):
        (Path(self.tmp.name)/'text-provider.json').write_text(json.dumps({'api_key':'test-only-key'}))

    def opt_in(self):
        self.service.db.execute('INSERT INTO meeting_workflows VALUES (?)',(JOB,));self.service.db.commit()

    def test_automatic_report_after_transcription_and_no_duplicate_generation(self):
        self.configure();self.opt_in()
        with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)) as generate:
            self.service.process_workflows_once();self.service.process_workflows_once()
            self.assertEqual(generate.call_count,1)
        status,value=self.service.minutes_response(JOB)
        self.assertEqual(status,200);self.assertEqual(value['sourceJobId'],JOB)
        self.assertEqual(value['actions'][0]['ownerSpeaker'],'S1')

    def test_old_uploads_without_text_consent_are_not_sent_to_model(self):
        self.configure()
        with patch('speech_service.generate_report') as generate:self.service.process_workflows_once();generate.assert_not_called()

    def test_missing_key_waits_and_resumes_after_configuration(self):
        self.opt_in()
        with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)) as generate:
            self.service.process_workflows_once();generate.assert_not_called()
            with self.assertRaises(ServiceError) as error:self.service.minutes_response(JOB)
            self.assertEqual(error.exception.code,'minutes_not_configured')
            self.configure();self.service.process_workflows_once()
            self.assertEqual(generate.call_count,1)
        self.assertEqual(self.service.minutes_response(JOB)[0],200)

    def test_queued_and_running_responses_and_explicit_retry(self):
        self.configure()
        code,value=self.service.minutes_response(JOB,True)
        self.assertEqual(code,202);self.assertEqual(value['status'],'queued')
        self.service.db.execute("UPDATE minutes_tasks SET status='running'");self.service.db.commit()
        self.assertEqual(self.service.minutes_response(JOB,True)[1]['status'],'running')
        self.service.db.execute("UPDATE minutes_tasks SET status='queued'");self.service.db.commit()
        with patch('speech_service.generate_report',side_effect=MinutesError('minutes_provider','Unavailable')):self.service.process_workflows_once()
        with self.assertRaises(ServiceError):self.service.minutes_response(JOB)
        self.assertEqual(self.service.minutes_response(JOB,True)[1]['status'],'queued')
        with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)):self.service.process_workflows_once()
        self.assertEqual(self.service.minutes_response(JOB)[0],200)

    def test_worker_polls_provider_without_browser_and_survives_restart(self):
        self.configure();self.opt_in()
        self.service.db.execute("UPDATE jobs SET status='processing',updated=0 WHERE id=?",(JOB,));self.service.db.commit()
        def provider(method,path,*args):
            if '/transcript?' in path:return {'results':[{'type':'word','start_time':0,'end_time':2,'alternatives':[{'speaker':'S1','content':'سلام'}]}]}
            return {'job':{'status':'done'}}
        self.service.provider=provider
        with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)):self.service.process_workflows_once()
        self.assertEqual(self.service.poll(JOB)['status'],'done')
        self.service.db.execute("DELETE FROM minutes_reports");self.service.db.execute("UPDATE minutes_tasks SET status='running'");self.service.db.commit();self.service.db.close()
        self.service=SpeechService(self.tmp.name,hashlib.sha256(TOKEN.encode()).hexdigest())
        with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)):self.service.process_workflows_once()
        self.assertEqual(self.service.minutes_response(JOB)[0],200)

    def test_only_opted_in_upload_creates_workflow(self):
        (Path(self.tmp.name)/'provider.json').write_text(json.dumps({'api_key':'test-only-key'}))
        self.service.provider=lambda *args:{'id':'test-provider-job'}
        a=self.service.submit(b'audio','file.wav','normal-upload')
        self.service.db.execute("UPDATE jobs SET status='done' WHERE id=?",(a['id'],));self.service.db.commit()
        b=self.service.submit(b'audio','file.wav','automatic-upload',auto_minutes=True)
        self.assertIsNone(self.service.db.execute('SELECT 1 FROM meeting_workflows WHERE job_id=?',(a['id'],)).fetchone())
        self.assertIsNotNone(self.service.db.execute('SELECT 1 FROM meeting_workflows WHERE job_id=?',(b['id'],)).fetchone())

    def test_http_enqueue_is_private_and_accepts_new_cors_header(self):
        self.configure()
        server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,{'https://ashvin.atiekiaee.ir'}))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            for auth,expected in (({},401),({'Authorization':'Bearer '+TOKEN},202)):
                connection=http.client.HTTPConnection('127.0.0.1',server.server_port)
                connection.request('POST','/jobs/'+JOB+'/minutes',headers=auth)
                response=connection.getresponse();response.read();self.assertEqual(response.status,expected);connection.close()
            connection=http.client.HTTPConnection('127.0.0.1',server.server_port)
            connection.request('OPTIONS','/jobs',headers={'Origin':'https://ashvin.atiekiaee.ir','Access-Control-Request-Headers':'X-Ashvin-Auto-Minutes'})
            response=connection.getresponse();response.read();self.assertEqual(response.status,204)
            self.assertIn('X-Ashvin-Auto-Minutes',response.getheader('Access-Control-Allow-Headers'));connection.close()
        finally:server.shutdown();server.server_close()

    def test_key_validation_does_not_echo_provider_body(self):
        import urllib.error
        with patch('configure_minutes.urllib.request.urlopen',side_effect=urllib.error.HTTPError('https://example.test',401,'secret-test-key',{},None)):
            with self.assertRaises(ValueError) as error:verify_key('test-only-api-key')
            self.assertNotIn('secret-test-key',str(error.exception))
            self.assertNotIn('test-only-api-key',str(error.exception))

    def test_http_upload_to_automatic_report(self):
        self.configure()
        (Path(self.tmp.name)/'provider.json').write_text(json.dumps({'api_key':'test-only-key'}))
        def provider(method,path,*args):
            if method=='POST':return {'id':'synthetic-provider-job'}
            if '/transcript?' in path:return {'results':[{'type':'word','start_time':0,'end_time':2,'alternatives':[{'speaker':'S1','content':'نمونه را آماده می‌کنم'}]}]}
            return {'job':{'status':'done'}}
        self.service.provider=provider
        server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,set()))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        def request(method,path,body=None,extra=None):
            connection=http.client.HTTPConnection('127.0.0.1',server.server_port)
            connection.request(method,path,body=body,headers={'Authorization':'Bearer '+TOKEN,**(extra or {})})
            response=connection.getresponse();value=json.loads(response.read());code=response.status;connection.close();return code,value
        try:
            code,job=request('POST','/jobs',b'synthetic-audio',{'Content-Type':'audio/wav','X-Audio-Filename':'test.wav','X-Request-ID':'complete-http-flow','X-Ashvin-Auto-Minutes':'1'})
            self.assertEqual(code,202)
            self.service.db.execute('UPDATE jobs SET updated=0 WHERE id=?',(job['id'],));self.service.db.commit()
            with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)) as generate:
                self.service.process_workflows_once()
                code,report=request('GET','/jobs/'+job['id']+'/minutes')
                self.assertEqual(code,200);self.assertEqual(report['sourceJobId'],job['id']);self.assertEqual(generate.call_count,1)
        finally:server.shutdown();server.server_close()

if __name__=='__main__':unittest.main()
