const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const calls=[],listeners={},modals=[];let profile={revision:0,rules:[]},sequence=0;
const draft={sourceJobId:'audio1',title:'گزارش',summary:'شرح',topics:[],decisions:[],actions:[],openQuestions:[],warnings:[]};
const m={id:'m1',status:'draft',people:['p1'],transcript:[],minutes:'متن اصلاح‌شده',minutesDraft:draft,
 recordings:[{id:'r1',processing:{id:'audio1',status:'done',result:{segments:[{text:'متن جلسه',speaker:'S1',start:0,end:1}]}},speakerMap:{S1:'p1'}}]};
const sandbox={Map,console,setTimeout:()=>0,clearTimeout,document:{addEventListener:(name,fn)=>(listeners[name]??=[]).push(fn),getElementById:()=>null},
 esc:s=>String(s).replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c])),modal:(title,html)=>modals.push({title,html}),
 normalizeMinutesText:s=>s.trim(),meeting:()=>m,ensureSpeechAccess:async()=>true,toast:()=>{},save:()=>true,render:()=>{},state:{decisions:[]},
 uid:()=>String(++sequence),nameOf:()=> 'شخص تأییدشده',formatSpeechTime:String,formActions:()=>'<button type="submit">ذخیره</button>',
 speechRequest:async(path,options)=>{calls.push({path,options});
 if(path==='/learning/suggestions')return {rules:[{id:'candidate-0',kind:'style',text:'<script>خلاصه کوتاه باشد',enabled:true}]};
 if(path==='/learning'){
  if(options?.method==='POST'){const value=JSON.parse(options.body);if(value.revision!==profile.revision)throw Error('conflict');profile={revision:profile.revision+1,rules:value.rules};}
  return JSON.parse(JSON.stringify(profile));
 }
 if(path==='/text-jobs')return {id:'text'+sequence};
 return {...draft,sourceJobId:m.recordings[0].minutesJob?.id||'audio1'};
 }};
vm.createContext(sandbox);
for(const file of ['minutes.js','learning.js'])vm.runInContext(fs.readFileSync(__dirname+'/../dist/'+file,'utf8'),sandbox);
(async()=>{
 const original=JSON.stringify(m);
 await assert.rejects(sandbox.suggestMinutesLearning({before:'a',after:'b'}),/تأیید/);
 await assert.rejects(sandbox.suggestMinutesLearning({consent:true,before:'a',after:'a'}),/یکسان/);
 assert.equal(calls.length,0);
 await sandbox.suggestMinutesLearning({consent:true,before:'شرح طولانی',after:'شرح کوتاه'});
 assert.equal(calls.filter(x=>x.path==='/learning/suggestions').length,1);
 assert.equal(calls.filter(x=>x.options?.method==='POST'&&x.path==='/learning').length,0,'suggestions never activate themselves');
 assert.equal(profile.rules.length,0);assert.equal(JSON.stringify(m),original,'learning does not mutate notes, attendees or speakers');
 sandbox.showLearningProposal();assert.ok(modals.at(-1).html.includes('&lt;script&gt;'));assert.ok(!modals.at(-1).html.includes('checked'),'proposal choices start unchecked');
 const form=new Map([['enabled-0','on'],['kind-0','style'],['text-0','خلاصه مدیریتی کوتاه باشد.']]);
 const rules=sandbox.learningRulesFromForm(form,[{id:'candidate-0'}],true);
 await sandbox.saveMinutesLearning({revision:0},rules);assert.equal(profile.rules.length,1);
 await assert.rejects(sandbox.saveMinutesLearning({revision:0},[]),/conflict/);assert.equal(profile.rules.length,1);
 const disabled=sandbox.learningRulesFromForm(new Map([['kind-0','style'],['text-0','متن']]),rules);
 assert.equal(disabled[0].enabled,false);assert.equal(sandbox.learningRulesFromForm(new Map([['remove-0','on']]),rules).length,0);
 assert.equal(sandbox.minutesLearningTools({...m,sample:true}),'');assert.ok(!sandbox.minutesLearningTools({...m,status:'closed'}).includes('data-learning="suggest"'));
 assert.ok(sandbox.minutesReviewTools(m).includes('آموخته‌های اشوین'));
 const r=m.recordings[0];r.minutesRequest={id:'old-request',revision:0,version:'review-v2',learningRevision:0};
 await sandbox.rebuildMinutes(m,true);
 const payload=JSON.parse(calls.find(x=>x.path==='/text-jobs').options.body);
 assert.notEqual(payload.requestId,'old-request','changed learning revision cannot reuse a failed job with older preferences');
 assert.equal(payload.segments[0].speaker,'S1');assert.ok(!JSON.stringify(payload).includes('p1'));
 console.log('PASS: explicit learning consent, no-op guard, proposed rules inactive, escaped preview, optimistic save, disable/delete, private demo guard, preserved meeting data and new preference revision.');
})().catch(e=>{console.error(e);process.exitCode=1});
