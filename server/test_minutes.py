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
from minutes_service import validate_report, source_digest, generate_report, request_json, report_schema, MinutesError
from speech_service import SpeechService, ServiceError, handler_for, SESSION_COOKIE

SEGMENTS=[{'speaker':'S1','start':0,'end':1,'text':'من نمونه را آماده می‌کنم.'}]
REPORT={'title':'جلسه آزمایشی','summary':'بررسی نمونه','topics':[{'title':'نمونه','summary':'آماده‌سازی','segmentIds':[0]}],
        'decisions':[],'actions':[{'text':'آماده‌سازی نمونه','ownerSpeaker':'S1','dueText':None,'segmentIds':[0]}], 'openQuestions':[], 'warnings':[]}
JOB='12345678-1234-1234-1234-123456789012'
TOKEN='test-only-owner-token'

class MinutesTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.service=SpeechService(self.tmp.name,hashlib.sha256(TOKEN.encode()).hexdigest())
        now=time.time()
        self.service.db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)',(JOB,'test-request',now,now,'done','test-provider',json.dumps({'segments':SEGMENTS}),None))
        self.service.db.commit()

    def tearDown(self):
        self.service.db.close()
        self.tmp.cleanup()

    def test_evidence_required_and_unknown_owner_not_guessed(self):
        for refs in ([],[1],[-1],[True],['0']):
            report=copy.deepcopy(REPORT);report['topics'][0]['segmentIds']=refs
            with self.assertRaises(ValueError):validate_report(report,SEGMENTS)
        report=copy.deepcopy(REPORT);report['actions'][0]['ownerSpeaker']='Invented'
        self.assertIsNone(validate_report(report,SEGMENTS)['actions'][0]['ownerSpeaker'])

    def test_generation_caches_by_exact_transcript(self):
        with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)) as generate:
            first=self.service.get_minutes(JOB,True)
            self.assertEqual(first['sourceJobId'],JOB)
            self.assertEqual(self.service.get_minutes(JOB),first)
            self.assertEqual(self.service.get_minutes(JOB,True),first)
            self.assertEqual(generate.call_count,1)
        changed=copy.deepcopy(SEGMENTS);changed[0]['text']='متن اصلاح‌شده'
        self.service.db.execute('UPDATE jobs SET result=? WHERE id=?',(json.dumps({'segments':changed}),JOB));self.service.db.commit()
        with self.assertRaises(ServiceError) as e:self.service.get_minutes(JOB)
        self.assertEqual(e.exception.code,'minutes_missing')

    def test_missing_credentials_and_empty_transcript(self):
        with self.assertRaises(MinutesError) as e:generate_report(self.tmp.name,SEGMENTS)
        self.assertEqual(e.exception.code,'minutes_not_configured')
        self.service.db.execute('UPDATE jobs SET result=? WHERE id=?',(json.dumps({'segments':[]}),JOB));self.service.db.commit()
        with self.assertRaises(ServiceError) as e:self.service.get_minutes(JOB,True)
        self.assertEqual(e.exception.code,'minutes_no_transcript')

    def test_text_provider_schema_and_evidence_validation(self):
        (Path(self.tmp.name)/'text-provider.json').write_text(json.dumps({'api_key':'test-only-text-provider-key'}))
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,*args):return json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(REPORT)}}]}).encode()
        with patch('minutes_service.urllib.request.urlopen',return_value=Response()) as request:
            report=validate_report(request_json({'api_key':'test-only-text-provider-key'},'prompt',SEGMENTS,report_schema()),SEGMENTS)
            payload=json.loads(request.call_args.args[0].data)
            self.assertTrue(payload['response_format']['json_schema']['strict'])
            self.assertEqual(payload['model'],'gpt-4.1-mini')
            self.assertEqual(report['actions'][0]['ownerSpeaker'],'S1')
            self.assertNotIn('test-only-text-provider-key',json.dumps(report))
        invalid=copy.deepcopy(REPORT);invalid['actions'][0]['segmentIds']=[88]
        with patch('minutes_service.urllib.request.urlopen',return_value=Response()),patch('minutes_pipeline.run_pipeline',side_effect=ValueError('Invalid evidence')):
            with self.assertRaises(MinutesError) as error:generate_report(self.tmp.name,SEGMENTS)
            self.assertEqual(error.exception.code,'minutes_review')

    def test_report_requires_owner_or_valid_processing_session(self):
        with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)):self.service.get_minutes(JOB,True)
        server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,set()))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            cookie=self.service.create_session()
            for method in ('GET','POST'):
                for headers,expected in (({},401),({'Authorization':'Bearer '+TOKEN},200),({'Cookie':SESSION_COOKIE+'='+cookie},200)):
                    conn=http.client.HTTPConnection('127.0.0.1',server.server_port)
                    conn.request(method,'/jobs/'+JOB+'/minutes',headers=headers)
                    response=conn.getresponse();raw=response.read().decode()
                    self.assertEqual(response.status,expected,raw)
                    self.assertNotIn(TOKEN,raw);conn.close()
        finally:server.shutdown();server.server_close()

if __name__=='__main__':unittest.main()
