import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch
from minutes_service import CLOUDFLARE_MODEL,MinutesError,configured,generate_report,provider_settings,provider_name,request_json,report_schema,validate_report
from configure_minutes import verify_key
from test_minutes import REPORT,SEGMENTS

CONFIG={'provider':'cloudflare','api_key':'test-only-cloudflare-token','account_id':'a'*32,'free_plan_confirmed':True}

class CloudflareTests(unittest.TestCase):
    def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.directory=Path(self.tmp.name)
    def tearDown(self):self.tmp.cleanup()
    def configure(self,config=None):(self.directory/'text-provider.json').write_text(json.dumps(config or CONFIG))
    def test_configuration_requires_account_and_confirmed_free_plan(self):
        for change in ({'account_id':'../../evil'},{'account_id':'https://evil.test'},{'free_plan_confirmed':False},{'api_key':''},{'model':'paid-model'}):
            self.configure({**CONFIG,**change});self.assertFalse(configured(self.directory))
        self.configure();self.assertTrue(configured(self.directory));self.assertEqual(provider_name(self.directory),'cloudflare')
        self.assertEqual(provider_settings(CONFIG)[1],'https://api.cloudflare.com/client/v4/accounts/'+'a'*32+'/ai/v1/chat/completions')

    def test_cloudflare_report_request_and_validated_evidence(self):
        self.configure()
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,*args):return json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(REPORT)}}]}).encode()
        with patch('minutes_service.urllib.request.urlopen',return_value=Response()) as request:
            result=validate_report(request_json(CONFIG,'prompt',SEGMENTS,report_schema()),SEGMENTS)
        sent=request.call_args.args[0];payload=json.loads(sent.data)
        self.assertEqual(payload['model'],CLOUDFLARE_MODEL);self.assertEqual(payload['max_completion_tokens'],7000)
        self.assertFalse(payload['store']);self.assertNotIn('max_tokens',payload)
        self.assertEqual(payload['chat_template_kwargs'],{'enable_thinking':False})

        self.assertTrue(payload['response_format']['json_schema']['strict'])
        self.assertNotIn('maxItems',json.dumps(payload['response_format']))
        self.assertEqual(result['actions'][0]['ownerSpeaker'],'S1')
        self.assertNotIn(CONFIG['api_key'],json.dumps(result))

    def test_free_quota_failure_never_falls_back_to_paid_provider(self):
        self.configure()
        error=urllib.error.HTTPError('https://example.test',429,'secret-provider-body',{},None)
        with patch('minutes_service.urllib.request.urlopen',side_effect=error) as request:
            with self.assertRaises(MinutesError) as outcome:generate_report(self.directory,SEGMENTS)
        self.assertEqual(outcome.exception.code,'minutes_quota');self.assertEqual(request.call_count,1)
        self.assertIn('رایگان',str(outcome.exception));self.assertNotIn('secret-provider-body',str(outcome.exception))

    def test_intermediate_extraction_has_compact_budget_without_changing_model_or_reasoning(self):
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,*args):return json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(REPORT)}}]}).encode()
        with patch('minutes_service.urllib.request.urlopen',return_value=Response()) as request:
            request_json(CONFIG,'compact extraction',SEGMENTS,report_schema(),'extract_meeting')
        payload=json.loads(request.call_args.args[0].data)
        self.assertEqual(payload['max_completion_tokens'],1500)
        self.assertEqual(payload['model'],CLOUDFLARE_MODEL)
        self.assertEqual(payload['chat_template_kwargs'],{'enable_thinking':False})
        with patch('minutes_service.urllib.request.urlopen',return_value=Response()) as repair:
            request_json(CONFIG,'repair extraction',SEGMENTS,report_schema(),'extract_meeting',output_budget=4000)
        repaired=json.loads(repair.call_args.args[0].data)
        self.assertEqual(repaired['max_completion_tokens'],4000)
        self.assertEqual(repaired['model'],CLOUDFLARE_MODEL)

    def test_invalid_or_truncated_model_output_is_rejected(self):
        self.configure()
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,*args):return json.dumps({'choices':[{'finish_reason':'length','message':{'content':'{}'}}]}).encode()
        with patch('minutes_service.urllib.request.urlopen',return_value=Response()):
            with self.assertRaises(MinutesError) as error:generate_report(self.directory,SEGMENTS)
        self.assertEqual(error.exception.code,'minutes_output')

    def test_timeout_is_distinct_from_invalid_report(self):
        self.configure()
        with patch('minutes_service.urllib.request.urlopen',side_effect=TimeoutError()):
            with self.assertRaises(MinutesError) as error:generate_report(self.directory,SEGMENTS)
        self.assertEqual(error.exception.code,'minutes_timeout')

    def test_secure_setup_checks_same_cloudflare_model(self):
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,*args):return b'{"choices":[{"message":{"content":"OK"}}]}'
        with patch('configure_minutes.urllib.request.urlopen',return_value=Response()) as request:verify_key(CONFIG['api_key'],CONFIG)
        payload=json.loads(request.call_args.args[0].data)
        self.assertEqual(payload['model'],CLOUDFLARE_MODEL)
        self.assertEqual(payload['chat_template_kwargs'],{'enable_thinking':False})
        self.assertFalse(payload['store']);self.assertIn('api.cloudflare.com',request.call_args.args[0].full_url)

if __name__=='__main__':unittest.main()
