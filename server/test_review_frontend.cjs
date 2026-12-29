const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const m={id:'meeting1',status:'open',minutes:'یادداشت دست‌نخورده',people:['p1','p2'],transcript:[{sourceJobId:'audiojob',start:3,speaker:'p1',text:'بودجه 10 درصد'}],
 recordings:[{id:'record1',speakerMap:{S1:'p1',S2:'p2'},processing:{id:'audiojob',status:'done',result:{segments:[{start:3,end:7,speaker:'S1',text:'بودجه 10 درصد',reviewReasons:['low_confidence']} ]}}}],
 minutesDraft:{sourceJobId:'audiojob',title:'گزارش قبلی',summary:'خلاصه قبلی',topics:[],decisions:[],actions:[],openQuestions:[],warnings:[]}};
let calls=[],mode='success',counter=0;
const c={Map,console,setTimeout:()=>0,clearTimeout,document:{addEventListener:()=>{},getElementById:()=>null},esc:s=>String(s).replace(/[<>&"]/g,x=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[x])),
 meeting:()=>m,formatSpeechTime:String,nameOf:()=> 'عطیه',save:()=>{},render:()=>{},toast:()=>{},uid:()=>String(++counter),state:{decisions:[]},
 speechRequest:async(p,o)=>{calls.push({p,o});if(p==='/text-jobs')return {id:'textjob'};if(mode==='failed')throw Error('مدل در دسترس نیست');return {...m.minutesDraft,sourceJobId:'textjob',title:'نسخه بازبینی‌شده',quality:{reviewed:true,version:'review-v2',changes:['اصلاح تصمیم']}};}};
vm.createContext(c);vm.runInContext(fs.readFileSync(__dirname+'/../dist/minutes.js','utf8'),c);
(async()=>{
 const attendees=JSON.stringify(m.people),speakers=JSON.stringify(m.recordings[0].speakerMap);
 assert.equal(c.minutesNeedsReview(m.recordings[0].processing.result.segments[0]),true);
 c.applyMinutesTextCorrection(m,0,'بودجه ۲۰ درصد');
 assert.equal(m.transcript[0].text,'بودجه ۲۰ درصد');assert.equal(m.transcript[0].speaker,'p1');
 assert.equal(m.recordings[0].processing.result.segments[0].originalText,'بودجه 10 درصد');assert.equal(c.minutesNeedsReview(m.recordings[0].processing.result.segments[0]),false);
 assert.equal(m.minutesDraft.title,'گزارش قبلی');assert.ok(c.minutesRevisionNotice(m).includes('متن گفت‌وگو اصلاح شده'));
 await c.loadMinutes(m,false,true);assert.equal(calls.length,0,'stale cached source must not overwrite corrected text');
 await assert.rejects(c.rebuildMinutes(m,false),/تأیید ارسال/);assert.equal(calls.length,0);
 mode='failed';await c.rebuildMinutes(m,true);assert.equal(m.minutesDraft.title,'گزارش قبلی','provider failure keeps old report');
 const sent=JSON.parse(calls[0].o.body);assert.equal(sent.segments[0].text,'بودجه ۲۰ درصد');assert.equal(sent.segments[0].speaker,'S1');assert.equal(sent.consent,true);
 assert.ok(!JSON.stringify(sent).includes('p1'));assert.equal(m.minutes,'یادداشت دست‌نخورده');
 mode='success';await c.rebuildMinutes(m,true);assert.equal(m.minutesDraft.title,'نسخه بازبینی‌شده');assert.equal(m.minutesDraft.textRevision,1);assert.equal(m.minutesPrevious.title,'گزارش قبلی');
 assert.equal(JSON.parse(calls.filter(x=>x.p==='/text-jobs')[1].o.body).requestId,sent.requestId,'network retry uses the same request ID');
 assert.equal(JSON.stringify(m.people),attendees);assert.equal(JSON.stringify(m.recordings[0].speakerMap),speakers);
 assert.equal(m.minutes,'یادداشت دست‌نخورده');assert.equal(c.minutesSourceId(m.recordings[0]),'textjob');
 m.minutesDraft=m.minutesPrevious;c.setTimeout=fn=>{fn();return 0;};c.speechPollers=new Map();const before=calls.length;
 c.resumeMeetingWorkflows(m);await Promise.resolve();await Promise.resolve();
 assert.ok(calls.length>before,'a pending text rebuild resumes after reload even with an existing draft and no auto-audio flag');
 m.status='closed';assert.throws(()=>c.applyMinutesTextCorrection(m,0,'تغییر'),/بسته/);await assert.rejects(c.rebuildMinutes(m,true),/بسته/);
 console.log('PASS: corrections, original text, stale source guard, consent, private anonymous labels, retry idempotence, preserved previous report/notes/attendees/speakers, and closed guard.');
})().catch(e=>{console.error(e);process.exitCode=1});
