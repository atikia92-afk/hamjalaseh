import copy
import unittest
from minutes_pipeline import chunks,apply_review,run_pipeline,attention_items,coverage_gaps
from minutes_service import MinutesError

SEGMENTS=[
 {'speaker':'S1','start':0,'end':5,'text':'اگر موارد حساس مشخص شود، می‌توانم واسط را بررسی کنم.'},
 {'speaker':'S2','start':6,'end':12,'text':'دستیار هر فرد باید حافظه پایدار داشته باشد و کارهای قبلی را یادش بماند.'},
 {'speaker':'S1','start':13,'end':18,'text':'من تا پنجشنبه درباره اتصال فعلی تحقیق می‌کنم.'},
 {'speaker':'S2','start':19,'end':23,'text':'موافقم گزارش تحقیق تا پنجشنبه آماده شود.'},
 {'speaker':'S2','start':24,'end':30,'text':'اتصال فعلی ما فقط خواندنی است؛ علتش را نمی‌دانم.'}]
REPORT={'title':'نیازسنجی','summary':'واسط و حافظه',
 'topics':[{'title':'واسط','summary':'بررسی واسط','segmentIds':[0]},
           {'title':'حافظه پایدار','summary':'حفظ کارهای قبلی دستیار','segmentIds':[1]},
           {'title':'اتصال فعلی','summary':'این پروتکل نمی‌تواند بنویسد.','segmentIds':[4]}],
 'decisions':[{'text':'ساخت واسط','status':'agreed','segmentIds':[0]},
              {'text':'گزارش تحقیق تا پنجشنبه','status':'agreed','segmentIds':[3]}],
 'actions':[{'text':'تحقیق درباره اتصال','ownerSpeaker':'S1','dueText':'پنجشنبه','segmentIds':[2]}],
 'openQuestions':[],'warnings':[]}

def audit():
 return {'summary':'بررسی واسط مشروط، حافظه و اتصال فعلی','missingTopics':[],'missingActions':[],'missingDecisions':[],
  'topicRevisions':[{'index':2,'summary':'طبق توضیح جلسه، اتصال فعلی فقط خواندنی است و علت نیاز به بررسی دارد.',
     'segmentIds':[4],'segmentId':4,'quote':SEGMENTS[4]['text']}],
  'decisions':[{'index':0,'status':'agreed','segmentId':0,'quote':SEGMENTS[0]['text'],'reason':'امکان مشروط'},
               {'index':1,'status':'agreed','segmentId':3,'quote':SEGMENTS[3]['text'],'reason':'موافقت صریح با گزارش'}],
  'actions':[{'index':0,'supported':True,'ownerSpeaker':'S1','dueText':'پنجشنبه','segmentId':2,'quote':SEGMENTS[2]['text'],'reason':'تعهد خود گوینده'}],
  'warnings':[]}

class PipelineTests(unittest.TestCase):
 def test_default_chunks_bound_dense_context_without_losing_global_ids(self):
  segments=[{'speaker':'S1','start':i,'text':'متن گفت‌وگو'} for i in range(95)]
  parts=chunks(segments)
  self.assertEqual([len(p) for p in parts],[40,40,15])
  self.assertEqual([s['segmentId'] for p in parts for s in p],list(range(95)))
  dense=[{'speaker':'S1','start':i,'text':'الف '*1000} for i in range(5)]
  self.assertTrue(all(sum(len(s['text']) for s in p)<=6000 for p in chunks(dense)))

 def test_chunks_cover_every_segment_once_with_original_ids(self):
  parts=chunks(SEGMENTS,max_chars=60,max_segments=2)
  self.assertEqual([s['segmentId'] for p in parts for s in p],list(range(len(SEGMENTS))))
  self.assertTrue(all(len(p)<=2 for p in parts))

 def test_condition_is_not_approval_and_explicit_agreement_is_retained(self):
  report,changes=apply_review(REPORT,audit(),SEGMENTS)
  self.assertEqual([d['status'] for d in report['decisions']],['proposed','agreed'])
  self.assertEqual(report['actions'][0]['ownerSpeaker'],'S1')
  self.assertEqual(report['actions'][0]['dueText'],'پنجشنبه')
  self.assertIn('طبق توضیح جلسه',report['topics'][2]['summary'])
  self.assertTrue(changes)

 def test_invented_quote_missing_checks_and_duplicated_verdicts_fail_closed(self):
  for change in ('quote','missing','duplicate'):
   review=audit()
   if change=='quote':review['decisions'][0]['quote']='تصویب شد'
   elif change=='missing':review['actions']=[]
   else:review['decisions'][1]['index']=0
   with self.assertRaises(ValueError):apply_review(REPORT,review,SEGMENTS)

 def test_owner_and_deadline_require_source_support(self):
  review=audit();review['actions'][0].update(ownerSpeaker='S2',dueText='۱۴۰۵/۰۹/۲۶')
  report,_=apply_review(REPORT,review,SEGMENTS)
  self.assertIsNone(report['actions'][0]['ownerSpeaker']);self.assertIsNone(report['actions'][0]['dueText'])

 def test_unsupported_decisions_and_actions_are_removed(self):
  review=audit();review['decisions'][0]['status']='unsupported';review['actions'][0]['supported']=False
  report,_=apply_review(REPORT,review,SEGMENTS)
  self.assertEqual(len(report['decisions']),1);self.assertFalse(report['actions'])

 def test_dropped_inventory_topic_is_restored_before_independent_audit(self):
  phases=[];seen=[]
  def complete(prompt,data,schema,name):
   seen.append(name)
   if name=='extract_meeting':return copy.deepcopy(REPORT)
   if name=='compose_meeting':
    report=copy.deepcopy(REPORT);report['topics']=report['topics'][::2]
    report['topics'][0]['inventoryIds']=['T0'];report['topics'][1]['inventoryIds']=['T2']
    return report
   self.assertEqual([t['title'] for t in data['draft']['topics']],['واسط','اتصال فعلی','حافظه پایدار'])
   review=audit();review['topicRevisions'][0]['index']=1
   return review
  result=run_pipeline(SEGMENTS,complete,phases.append)
  self.assertEqual(seen,['extract_meeting','compose_meeting','review_meeting'])
  self.assertTrue(any(t['title']=='حافظه پایدار' for t in result['topics']))
  self.assertEqual(result['quality']['version'],'review-v2');self.assertTrue(result['quality']['reviewed'])
  self.assertTrue(any('بازگردانده' in x for x in result['quality']['changes']))
  self.assertEqual(len(phases),3)

 def test_invalid_coverage_does_not_hide_missing_topic(self):
  def complete(prompt,data,schema,name):
   report=copy.deepcopy(REPORT)
   if name=='compose_meeting':report['topics'][0]['inventoryIds']=['T1']
   return report
  with self.assertRaises(ValueError):run_pipeline(SEGMENTS,complete)

 def test_attention_does_not_change_numbers_or_mark_reviewed_text(self):
  values=[{'text':'بودجه ۲۰ درصد است.','start':0}, {'text':'واژه مبهم','reviewReasons':['low_confidence']},
          {'text':'عدد ۵','reviewed':True}]
  self.assertEqual(len(attention_items(values)),2);self.assertEqual(values[0]['text'],'بودجه ۲۰ درصد است.')

 def test_provider_failure_never_publishes_extraction_as_final_report(self):
  def complete(*args):raise MinutesError('minutes_quota','quota')
  with self.assertRaises(MinutesError):run_pipeline(SEGMENTS,complete)

 def test_truncated_extraction_gets_only_one_separate_repair_before_composition(self):
  calls=[];repairs=[]
  def complete(prompt,data,schema,name):
   calls.append(name)
   if name=='extract_meeting':raise MinutesError('minutes_output','truncated')
   if name=='compose_meeting':
    value=copy.deepcopy(REPORT)
    for i,t in enumerate(value['topics']):t['inventoryIds']=['T'+str(i)]
    return value
   return audit()
  def repair(prompt,data,schema,name):
   repairs.append(name);return copy.deepcopy(REPORT)
  result=run_pipeline(SEGMENTS,complete,repair_complete=repair)
  self.assertEqual(repairs,['extract_meeting']);self.assertTrue(result['quality']['reviewed'])
  self.assertEqual(calls,['extract_meeting','compose_meeting','review_meeting'])
  def failed_repair(*args):raise MinutesError('minutes_output','still truncated')
  with self.assertRaises(MinutesError):run_pipeline(SEGMENTS,complete,repair_complete=failed_repair)

 def test_missing_action_is_added_only_with_original_witness_and_checked_owner(self):
  segments=copy.deepcopy(SEGMENTS)+[{'speaker':'S1','start':31,'text':'جلسه بعد را هماهنگ می‌کنم.'}]
  review=audit();review['missingActions']=[{'text':'هماهنگی جلسه بعد','ownerSpeaker':'S1','dueText':None,
      'segmentIds':[5],'segmentId':5,'quote':segments[5]['text'],'reason':'تعهد جاافتاده'}]
  report,_=apply_review(REPORT,review,segments)
  self.assertEqual(len(report['actions']),2);self.assertEqual(report['actions'][1]['ownerSpeaker'],'S1')
  review['missingActions'][0]['quote']='من تاریخ قطعی می‌دهم'
  with self.assertRaises(ValueError):apply_review(REPORT,review,segments)

 def test_malformed_review_has_one_bounded_repair_and_never_falls_back(self):
  reviews=[]
  def complete(prompt,data,schema,name):
   if name=='extract_meeting':return copy.deepcopy(REPORT)
   if name=='compose_meeting':
    value=copy.deepcopy(REPORT)
    for i,t in enumerate(value['topics']):t['inventoryIds']=['T'+str(i)]
    return value
   reviews.append(name);value=audit()
   if len(reviews)==1:value['actions']=[]
   return value
  result=run_pipeline(SEGMENTS,complete)
  self.assertEqual(len(reviews),2);self.assertTrue(result['quality']['reviewed'])

 def test_unreferenced_middle_and_ending_are_reviewed_in_small_runs(self):
  segments=[{'speaker':'S1','start':i,'text':'گفتگو'} for i in range(22)]
  report={'topics':[{'segmentIds':[0,10]}],'decisions':[],'actions':[],'openQuestions':[]}
  gaps=coverage_gaps(report,segments)
  ids=[i for gap in gaps for i in gap['indices']]
  self.assertIn(21,ids);self.assertIn(11,ids);self.assertNotIn(10,ids)
  self.assertTrue(all(len(gap['indices'])<=8 for gap in gaps))

 def test_gap_review_restores_a_requirement_absent_even_from_first_extraction(self):
  segments=copy.deepcopy(SEGMENTS)+[{'speaker':'S2','start':31,'text':'دستیار باید تاریخچه کارهای مرا حفظ کند.'},
      {'speaker':'S2','start':35,'text':'جلسه بعد هم کار قبلی را یادش باشد.'}]
  stages=[]
  def complete(prompt,data,schema,name):
   stages.append(name)
   if name=='extract_meeting':return copy.deepcopy(REPORT)
   if name=='compose_meeting':
    result=copy.deepcopy(REPORT)
    for i,t in enumerate(result['topics']):t['inventoryIds']=['T'+str(i)]
    return result
   if name=='coverage_meeting':return {'gaps':[{'id':'G0','important':True,'title':'حافظه دستیار','summary':'حفظ تاریخچه کارهای کاربر بین جلسات','segmentIds':[5,6]}]}
   return audit()
  report=run_pipeline(segments,complete)
  self.assertIn('coverage_meeting',stages)
  self.assertTrue(any(x['title']=='حافظه دستیار' for x in report['topics']))
  self.assertEqual(report['quality']['coverageGaps'],1)

 def test_unimportant_gap_needs_only_an_explicit_false_verdict(self):
  segments=copy.deepcopy(SEGMENTS)+[{'speaker':'S2','start':31+i,'text':'تکرار کوتاه'} for i in range(3)]
  def complete(prompt,data,schema,name):
   if name=='extract_meeting':return copy.deepcopy(REPORT)
   if name=='compose_meeting':
    result=copy.deepcopy(REPORT)
    for i,t in enumerate(result['topics']):t['inventoryIds']=['T'+str(i)]
    return result
   if name=='coverage_meeting':
    item=schema['properties']['gaps']['properties']['G0']
    self.assertEqual(item['required'],['important'])
    self.assertEqual(item['properties']['segmentIds']['items']['enum'],[5,6,7])
    return {'gaps':{'G0':{'important':False}}}
   return audit()
  result=run_pipeline(segments,complete)
  self.assertEqual(result['quality']['coverageGaps'],1);self.assertTrue(result['quality']['reviewed'])

 def test_review_uses_stable_required_ids_instead_of_model_row_numbers(self):
  from minutes_pipeline import audit_schema
  schema=audit_schema(REPORT)
  self.assertEqual(schema['properties']['actions']['required'],['A0'])
  self.assertEqual(schema['properties']['decisions']['required'],['D0','D1'])
  self.assertEqual(schema['properties']['topicRevisions']['items']['properties']['topicId']['enum'],['TOPIC_0','TOPIC_1','TOPIC_2'])
  review=audit();review['actions']={'A0':{k:v for k,v in review['actions'][0].items() if k!='index'}}
  review['decisions']={'D'+str(i):{k:v for k,v in x.items() if k!='index'} for i,x in enumerate(review['decisions'])}
  result,_=apply_review(REPORT,review,SEGMENTS)
  self.assertEqual(result['actions'][0]['ownerSpeaker'],'S1')
  review['actions']={'A1':review['actions']['A0']}
  with self.assertRaises(ValueError):apply_review(REPORT,review,SEGMENTS)

 def test_retry_reuses_only_validated_steps_and_never_caches_a_bad_review(self):
  cache={};calls=[];valid=False
  def checkpoint(key,value):
   if value is None:return copy.deepcopy(cache.get(key))
   cache[key]=copy.deepcopy(value)
  def complete(prompt,data,schema,name):
   calls.append(name)
   if name=='extract_meeting':return copy.deepcopy(REPORT)
   if name=='compose_meeting':
    result=copy.deepcopy(REPORT)
    for i,t in enumerate(result['topics']):t['inventoryIds']=['T'+str(i)]
    return result
   result=audit()
   if not valid:result['actions']=[]
   return result
  with self.assertRaises(ValueError):run_pipeline(SEGMENTS,complete,checkpoint=checkpoint)
  before=len(calls);valid=True;result=run_pipeline(SEGMENTS,complete,checkpoint=checkpoint)
  self.assertEqual(calls[before:],['review_meeting']);self.assertTrue(result['quality']['reviewed'])

 def test_witness_text_is_taken_from_original_source_without_model_copying(self):
  review=audit()
  for group in ('decisions','actions','topicRevisions'):
   for item in review[group]:item.pop('quote')
  report,_=apply_review(REPORT,review,SEGMENTS)
  self.assertEqual(report['actions'][0]['reviewEvidence']['quote'],SEGMENTS[2]['text'])
  self.assertEqual(report['decisions'][0]['status'],'proposed','the full source keeps conditional language visible')

 def test_topic_review_uses_existing_source_refs_without_duplicate_witness_field(self):
  from minutes_pipeline import audit_schema
  schema=audit_schema(REPORT)
  self.assertNotIn('segmentId',schema['properties']['topicRevisions']['items']['properties'])
  self.assertNotIn('segmentId',schema['properties']['missingTopics']['items']['properties'])
  review=audit();revision=review['topicRevisions'][0];revision.pop('segmentId');revision.pop('quote')
  review['missingTopics']=[{'title':'نیاز مستقل','summary':'شرح نیاز مطرح‌شده','segmentIds':[1]}]
  report,_=apply_review(REPORT,review,SEGMENTS)
  self.assertEqual(report['topics'][2]['summary'],revision['summary'])
  self.assertEqual(report['topics'][-1]['segmentIds'],[1])
  review['topicRevisions'][0]['segmentIds']=[]
  with self.assertRaises(ValueError):apply_review(REPORT,review,SEGMENTS)

if __name__=='__main__':unittest.main()
