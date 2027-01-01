import unittest
from minutes_service import MinutesError
from minutes_pipeline import run_pipeline
from long_minutes import merge_topics, evidence, review_candidates


def block(i):
    return {'text':'متن نمونه','speaker':'S1','start':i*10,'end':i*10+8}


class LongMinutesTest(unittest.TestCase):
    def setUp(self):
        self.segments=[block(i) for i in range(161)]
        self.cache={}
        self.calls=[]
        self.pause=True

    def checkpoint(self,key,value):
        if value is None:
            return self.cache.get(key)
        self.cache[key]=value

    def complete(self,prompt,data,schema,name):
        if name=='overview_minutes':
            return {'title':'جلسه','summary':'خلاصه'}
        ids=[x['segmentId'] for x in data]
        self.calls.append((ids[0],len(ids)))
        if ids[0]==40 and len(ids)>20:
            raise MinutesError('minutes_output','invalid response')
        if ids[0]==60 and self.pause:
            raise MinutesError('minutes_quota','stop')
        return {'topics':[{'title':'پروژه '+str(i),'summary':'گزارش','segmentId':i} for i in ids[:10]],'items':[]}

    def test_split_resume_and_more_than_40_distinct_topics(self):
        with self.assertRaises(MinutesError) as exc:
            run_pipeline(self.segments,self.complete,checkpoint=self.checkpoint)
        self.assertEqual(exc.exception.code,'minutes_quota')
        self.pause=False
        self.calls.clear()
        report=run_pipeline(self.segments,self.complete,checkpoint=self.checkpoint)
        self.assertEqual(self.calls[0],(60,20))
        self.assertEqual(report['quality']['splits'],1)
        self.assertEqual(len(report['topics']),51)
        self.assertEqual(report['topics'][-1]['segmentIds'],[160])
        self.assertFalse(report['quality']['reviewed'])

    def test_bad_reference_never_publishes_partial_minutes(self):
        def wrong(*args):
            return {'topics':[{'title':'مسئله','summary':'گزارش','segmentId':160}],'items':[]}
        with self.assertRaises(ValueError):
            run_pipeline(self.segments,wrong)

    def test_repeated_headings_keep_source_links(self):
        topic=lambda i:{'title':'زمان‌بندی جلسه','summary':'بررسی '+str(i),'segmentId':i}
        result=merge_topics([topic(i) for i in range(48)])
        self.assertEqual([i for t in result for i in t['segmentIds']],list(range(48)))
        self.assertEqual(len(result),2)

    def test_source_checks_include_last_segment_and_reject_negation(self):
        lines=['تغییر قیمت تصویب نشد.','اگر مدیر بیاید قرار شد بودجه را بررسی کنیم.',
               'تصمیم گرفتیم قرارداد تمدید شود.','من مسئول بازبینی هستم و تا سه‌شنبه تحویل می‌دهم.',
               'جلسه بعدی روز شنبه برگزار می‌شود.']
        rows=[dict(block(i),text=x) for i,x in enumerate(lines)]
        items,extra=evidence(rows,{0:{'decision'},1:{'decision'}})
        self.assertEqual([x['segmentIds'] for x in items['decisions']],[[2]])
        self.assertEqual(items['actions'][0]['ownerSpeaker'],'S1')
        self.assertEqual(items['actions'][0]['dueText'],'تا سه شنبه')
        self.assertEqual([x['segmentId'] for x in extra],[0,4])

    def test_second_pass_can_recover_missing_question_and_group_duplicate_votes(self):
        rows=[dict(block(i),text=text) for i,text in enumerate([
            'تصمیم گرفتیم گزارش مالی منتشر شود.', 'تصمیم گرفتیم گزارش مالی منتشر شود و به دست همه برسد.',
            'زمان تحویل گزارش چه روزی است؟','باید شماره نسخه روی گزارش درج شود.'])]
        items,extra=evidence(rows,{})
        def check(prompt,data,schema,name,verify):
            self.assertEqual(name,'check_minutes')
            self.assertEqual(len(data),4)
            return verify({'k0':'keep','k1':'k0','k2':'keep','k3':'requirement'})
        review_candidates(rows,items,extra,check)
        self.assertEqual(items['decisions'][0]['segmentIds'],[0,1])
        self.assertEqual(items['openQuestions'][0]['segmentIds'],[2])
        self.assertEqual(extra[0]['segmentId'],3)
        self.assertFalse(items['actions'])
