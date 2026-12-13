import copy,hashlib,http.client,json,tempfile,threading,time,unittest
from pathlib import Path
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from speech_service import SpeechService,handler_for,SESSION_COOKIE
from minutes_service import MinutesError
from minutes_learning import validate_rules,suggest_rules,POLICY
from minutes_pipeline import run_pipeline
from test_pipeline import SEGMENTS,REPORT,audit

RULE={'id':'short-summary','kind':'style','text':'خلاصه مدیریتی کوتاه و روشن باشد.','enabled':True}
class LearningTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.hash=hashlib.sha256(b'test-owner').hexdigest()
  self.service=SpeechService(self.tmp.name,self.hash)
  (Path(self.tmp.name)/'text-provider.json').write_text(json.dumps({'api_key':'test-only-key'}))
 def tearDown(self):self.service.db.close();self.tmp.cleanup()
 def test_profile_persists_and_concurrent_edits_fail_without_overwrite(self):
  value=self.service.learning.replace({'revision':0,'rules':[RULE]})
  self.assertEqual(value['revision'],1)
  with self.assertRaises(MinutesError) as e:self.service.learning.replace({'revision':0,'rules':[]})
  self.assertEqual(e.exception.code,'learning_conflict')
  self.service.db.close();self.service=SpeechService(self.tmp.name,self.hash)
  self.assertEqual(self.service.learning.get()['rules'],[RULE])
 def test_invalid_or_duplicate_rules_do_not_replace_profile(self):
  for values in ([RULE,RULE],[{**RULE,'text':'x'*301}],[{**RULE,'kind':'facts'}],[{**RULE,'enabled':'true'}],None):
   with self.assertRaises(MinutesError):self.service.learning.replace({'revision':0,'rules':values})
  self.assertEqual(self.service.learning.get(),{'revision':0,'rules':[]})
 def test_suggestions_are_not_activated_and_raw_corrections_are_not_persisted(self):
  data={'consent':True,'before':'private before correction','after':'private after correction'}
  with patch('minutes_learning.request_json',return_value={'rules':[{'kind':'style','text':RULE['text']}]}) as call:
   value=self.service.learning_suggestions(data)
  self.assertEqual(len(value['rules']),1);self.assertEqual(self.service.learning.get()['rules'],[])
  self.assertIn('نام شخص',call.call_args.args[1])
  dump='\n'.join(self.service.db.iterdump())
  self.assertNotIn(data['before'],dump);self.assertNotIn(data['after'],dump)
 def test_consent_and_actual_edit_required_and_quota_is_bounded(self):
  with patch('minutes_learning.request_json') as call:
   for data in ({'before':'a','after':'b'},{'consent':True,'before':'a','after':' a '}):
    with self.assertRaises(MinutesError):suggest_rules(self.tmp.name,data)
   call.assert_not_called()
  self.service.db.executemany('INSERT INTO minutes_learning_usage VALUES (?)',[(time.time(),)]*10);self.service.db.commit()
  with self.assertRaises(MinutesError) as e:self.service.learning_suggestions({'consent':True,'before':'a','after':'b'})
  self.assertEqual(e.exception.code,'learning_limit')
 def test_snapshot_fixes_preferences_for_job_and_cleanup_retains_only_global_rules(self):
  self.service.learning.replace({'revision':0,'rules':[RULE,{**RULE,'id':'disabled','enabled':False}]})
  job=self.service.submit_text({'consent':True,'requestId':'learning-fixture-1','segments':SEGMENTS})
  self.service.learning.replace({'revision':1,'rules':[]})
  with patch('speech_service.generate_report',return_value=copy.deepcopy(REPORT)) as generate:self.service.process_workflows_once()
  self.assertEqual(generate.call_args.kwargs['preferences'],{'revision':1,'rules':[RULE]})
  self.service.db.execute('UPDATE jobs SET created=?',(time.time()-86401,));self.service.db.commit();self.service.cleanup()
  self.assertEqual(self.service.db.execute('SELECT count(*) FROM minutes_learning_snapshots').fetchone()[0],0)
  self.assertEqual(self.service.learning.get()['revision'],2)
 def test_style_applies_to_final_report_and_not_extraction_and_keeps_source_guards(self):
  stages=[];keys=[]
  def complete(prompt,data,schema,name):
   stages.append(name)
   if name=='extract_meeting':
    self.assertNotIn(POLICY,prompt);self.assertIsInstance(data,list);return copy.deepcopy(REPORT)
   self.assertIn(POLICY,prompt);self.assertEqual(data['writingPreferences'],profile['rules'])
   if name=='compose_meeting':
    report=copy.deepcopy(REPORT)
    for i,t in enumerate(report['topics']):t['inventoryIds']=['T'+str(i)]
    return report
   return audit()
  profile={'revision':1,'rules':[RULE]}
  result=run_pipeline(SEGMENTS,complete,checkpoint=lambda k,v:keys.append(k) if v is not None else None,preferences=profile)
  self.assertEqual(result['decisions'][0]['status'],'proposed')
  self.assertEqual(result['quality']['learning'],{'revision':1,'ruleIds':[RULE['id']]})
  self.assertEqual(len(stages),3)
  first=keys[:];keys.clear();profile['rules']=[{**RULE,'text':'متن روشن و کامل باشد.'}]
  # Same validation fixture, new prompt data must produce distinct checkpoint keys.
  run_pipeline(SEGMENTS,complete,checkpoint=lambda k,v:keys.append(k) if v is not None else None,preferences=profile)
  self.assertEqual(len(first),len(keys));self.assertEqual(first[0],keys[0]);self.assertTrue(all(a!=b for a,b in zip(first[1:],keys[1:])))
 def test_coverage_and_terminology_rules_still_reach_extraction(self):
  for kind in ('coverage','terminology'):
   def complete(prompt,data,schema,name):
    self.assertEqual(data['writingPreferences'][0]['kind'],kind)
    raise MinutesError('stop-test','stop')
   with self.assertRaises(MinutesError):run_pipeline(SEGMENTS,complete,preferences={'rules':[{**RULE,'kind':kind}]})
 def test_http_profile_and_suggestions_are_private_and_check_origin(self):
  server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.service,{'https://ashvin.atiekiaee.ir'}))
  threading.Thread(target=server.serve_forever,daemon=True).start()
  cookie=SESSION_COOKIE+'='+self.service.create_session()
  try:
   for method,path,headers,expected in [('GET','/learning',{},401),('POST','/learning/suggestions',{},401),
     ('GET','/learning',{'Cookie':cookie},200),('POST','/learning',{'Cookie':cookie,'Origin':'https://evil.invalid'},403)]:
    c=http.client.HTTPConnection('127.0.0.1',server.server_port)
    c.request(method,path,body='{}' if method=='POST' else None,headers=headers);r=c.getresponse();r.read();self.assertEqual(r.status,expected);c.close()
  finally:server.shutdown();server.server_close()

if __name__=='__main__':unittest.main()
