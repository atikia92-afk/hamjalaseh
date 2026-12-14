import copy,json,unittest
from unittest.mock import patch
from minutes_service import request_json,report_schema,bounded_evidence_schema,validate_json_schema,json_object_content,MinutesError
from test_cloudflare import CONFIG
from test_pipeline import REPORT,SEGMENTS

class JsonGenerationTests(unittest.TestCase):
 def response(self,value,finish='stop',raw=False):
  content=value if raw else json.dumps(value)
  class Response:
   def __enter__(self):return self
   def __exit__(self,*args):pass
   def read(self,*args):return json.dumps({'choices':[{'finish_reason':finish,'message':{'content':content}}]}).encode()
  return Response()

 def test_cloudflare_report_avoids_constrained_decoder_but_supplies_full_schema(self):
  schema=bounded_evidence_schema(report_schema(),range(len(SEGMENTS)))
  with patch('minutes_service.urllib.request.urlopen',return_value=self.response(REPORT)) as call:
   result=request_json(CONFIG,'system',SEGMENTS,schema,'extract_meeting')
  sent=json.loads(call.call_args.args[0].data)
  self.assertNotIn('response_format',sent)
  embedded=json.loads(sent['messages'][0]['content'].split('JSON Schema:\n')[1])
  refs=embedded['properties']['topics']['items']['properties']['segmentIds']
  self.assertEqual(refs['maxItems'],5);self.assertEqual(refs['items']['enum'],list(range(len(SEGMENTS))))
  self.assertEqual(result,REPORT);self.assertFalse(sent['store']);self.assertEqual(sent['chat_template_kwargs'],{'enable_thinking':False})
  self.assertNotIn(CONFIG['api_key'],json.dumps(sent['messages']))

 def test_local_contract_rejects_invalid_shapes_and_reference_values(self):
  schema=bounded_evidence_schema(report_schema(),range(len(SEGMENTS)))
  invalid=[]
  value=copy.deepcopy(REPORT);del value['actions'];invalid.append(value)
  value=copy.deepcopy(REPORT);value['topics'][0]['segmentIds']=[999];invalid.append(value)
  value=copy.deepcopy(REPORT);value['topics'][0]['segmentIds']=[True];invalid.append(value)
  value=copy.deepcopy(REPORT);value['topics'][0]['segmentIds']=[0]*6;invalid.append(value)
  value=copy.deepcopy(REPORT);value['unexpected']='private value';invalid.append(value)
  value=copy.deepcopy(REPORT);value['decisions'][0]['status']='approved';invalid.append(value)
  for value in invalid:
   with patch('minutes_service.urllib.request.urlopen',return_value=self.response(value)):
    with self.assertRaises(MinutesError) as error:request_json(CONFIG,'system',SEGMENTS,schema,'extract_meeting')
   self.assertEqual(error.exception.code,'minutes_output');self.assertNotIn('private value',str(error.exception))

 def test_complete_json_fence_is_allowed_but_partial_or_extra_text_is_never_salvaged(self):
  self.assertEqual(json_object_content('```json\n{"ok":true}\n```'),{'ok':True})
  for raw in ('{"ok":true} trailing','intro {"ok":true}','```json\n{"ok":true','{"ok":'):
   with self.assertRaises(ValueError):json_object_content(raw)
  with patch('minutes_service.urllib.request.urlopen',return_value=self.response(REPORT,finish='length')):
   with self.assertRaises(MinutesError):request_json(CONFIG,'system',SEGMENTS,report_schema(),'extract_meeting')

 def test_local_validator_handles_nullable_and_exact_primitive_types(self):
  schema={'type':'object','properties':{'note':{'type':['string','null']},'count':{'type':'integer','enum':[1,2]},
   'values':{'type':'array','minItems':1,'maxItems':2,'items':{'type':'string','maxLength':4}}},'required':['note','count','values'],'additionalProperties':False}
  validate_json_schema({'note':None,'count':1,'values':['متن']},schema)
  for value in ({'note':None,'count':True,'values':['a']},{'note':5,'count':1,'values':['a']},
   {'note':None,'count':1,'values':[]},{'note':None,'count':1,'values':['12345']}):
   with self.assertRaises(ValueError):validate_json_schema(value,schema)

 def test_openai_report_keeps_native_strict_schema_mode(self):
  with patch('minutes_service.urllib.request.urlopen',return_value=self.response(REPORT)) as call:
   request_json({'api_key':'synthetic-key'},'system',SEGMENTS,report_schema(),'extract_meeting')
  sent=json.loads(call.call_args.args[0].data)
  self.assertTrue(sent['response_format']['json_schema']['strict'])
  self.assertEqual(sent['messages'][0]['content'],'system')

if __name__=='__main__':unittest.main()
