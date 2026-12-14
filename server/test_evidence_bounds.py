import copy,json,unittest
from unittest.mock import patch
from minutes_service import bounded_evidence_schema,validate_evidence_bounds,report_schema,request_json
from minutes_pipeline import audit_schema,run_pipeline,ReviewFailure
from test_cloudflare import CONFIG
from test_pipeline import REPORT,SEGMENTS

class EvidenceBoundsTests(unittest.TestCase):
 def test_real_global_ids_and_short_arrays_are_bound_without_mutating_schema(self):
  schema=report_schema();before=copy.deepcopy(schema)
  bounded=bounded_evidence_schema(schema,range(120,160))
  self.assertEqual(schema,before)
  for group in ('topics','decisions','actions','openQuestions'):
   refs=bounded['properties'][group]['items']['properties']['segmentIds']
   self.assertEqual(refs['items']['enum'],list(range(120,160)))
   self.assertEqual(refs['maxItems'],5);self.assertEqual(refs['minItems'],1)
  audit=bounded_evidence_schema(audit_schema(REPORT),[0,1,2,3,4])
  self.assertEqual(audit['properties']['decisions']['properties']['D0']['properties']['segmentId']['enum'],list(range(5)))

 def test_cloudflare_keeps_reference_bounds_in_actual_request(self):
  class Response:
   def __enter__(self):return self
   def __exit__(self,*args):pass
   def read(self,*args):
    value=copy.deepcopy(REPORT)
    for group in ('topics','decisions','actions','openQuestions'):
     for item in value[group]:item['segmentIds']=[120]
    return json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(value)}}]}).encode()
  schema=bounded_evidence_schema(report_schema(),range(120,160))
  with patch('minutes_service.urllib.request.urlopen',return_value=Response()) as call:
   request_json(CONFIG,'prompt',[],schema,'constraint_canary')
  sent=json.loads(call.call_args.args[0].data)['response_format']['json_schema']['schema']
  refs=sent['properties']['topics']['items']['properties']['segmentIds']
  self.assertEqual(refs['maxItems'],5);self.assertEqual(refs['minItems'],1)
  self.assertEqual(refs['items']['enum'],list(range(120,160)))

 def test_locally_rejects_counting_non_source_ids_and_boolean_ids(self):
  for value in ({'segmentIds':list(range(120,420))},{'segmentIds':[120,160]},
   {'nested':[{'segmentId':True}]},{'segmentIds':['120']},{'segmentIds':[True]},
   {'segmentIds':None},{'segmentId':-1}):
   with self.assertRaises(ValueError):validate_evidence_bounds(value,range(120,160))
  validate_evidence_bounds({'nested':[{'segmentIds':[120,130],'segmentId':130}]},range(120,160))

 def test_irrelevant_gap_can_have_no_refs_and_tiny_sources_cap_array_size(self):
  schema={'type':'object','properties':{'segmentIds':{'type':'array','items':{'type':'integer'}}}}
  refs=bounded_evidence_schema(schema,[7])['properties']['segmentIds']
  self.assertEqual(refs['minItems'],0);self.assertEqual(refs['maxItems'],1)
  validate_evidence_bounds({'segmentIds':[]},[7])
  for ids in ([],[True],[-1],['1']):
   with self.assertRaises(ValueError):bounded_evidence_schema(schema,ids)

 def test_gap_keeps_its_own_ids_and_can_cite_its_eight_turns(self):
  schema={'type':'object','properties':{'segmentIds':{'type':'array','items':{'type':'integer','enum':list(range(80,88))}}}}
  refs=bounded_evidence_schema(schema,range(195),max_refs=8)['properties']['segmentIds']
  self.assertEqual(refs['items']['enum'],list(range(80,88)));self.assertEqual(refs['maxItems'],8)
  validate_evidence_bounds({'segmentIds':list(range(80,88))},range(195),max_refs=8)
  with self.assertRaises(ValueError):bounded_evidence_schema(schema,[1,2])

 def test_pipeline_rejects_provider_ignoring_bounds_after_one_repair(self):
  calls=[]
  def bad(prompt,data,schema,name):
   calls.append(name)
   self.assertEqual(schema['properties']['topics']['items']['properties']['segmentIds']['items']['enum'],list(range(len(SEGMENTS))))
   value=copy.deepcopy(REPORT);value['topics'][0]['segmentIds']=[0]*6
   return value
  with self.assertRaises(ReviewFailure):run_pipeline(SEGMENTS,bad)
  self.assertEqual(calls,['extract_meeting','extract_meeting'])

if __name__=='__main__':unittest.main()
