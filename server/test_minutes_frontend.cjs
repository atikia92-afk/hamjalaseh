const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const listeners={},messages=[];let calls=0,saved=0;
const result={sourceJobId:'job1',title:'آزمون <script>',summary:'خلاصه',topics:[{title:'موضوع',summary:'شرح',segmentIds:[0]}],decisions:[{text:'پیشنهاد',status:'proposed',segmentIds:[0]}],actions:[{text:'آماده‌سازی نمونه',ownerSpeaker:'S1',dueText:null,segmentIds:[0]}],openQuestions:[],warnings:['بازبینی لازم است']};
const m={id:'m1',status:'draft',minutes:'یادداشت دستی',recordings:[{processing:{id:'job1',status:'done',result:{segments:[{start:12,speaker:'S1',text:'متن'}]}},speakerMap:{S1:'p1'}}],transcript:[],people:['p1']};
const sandbox={document:{addEventListener:(n,f)=>listeners[n]=f,getElementById:()=>null},console,Map,Array,setTimeout:()=>{},clearTimeout,meeting:()=>m,nameOf:()=> 'عطیه',esc:s=>String(s).replace(/</g,'&lt;').replace(/>/g,'&gt;'),formatSpeechTime:s=>'00:'+s,speechRequest:async()=>{calls++;return result;},save:()=>saved++,toast:s=>messages.push(s),render:()=>{},state:{decisions:[]},uid:()=>String(saved)};
vm.createContext(sandbox);vm.runInContext(fs.readFileSync(__dirname+'/../dist/minutes.js','utf8'),sandbox);
const click=action=>listeners.click({target:{closest:()=>({dataset:{minutes:action,meeting:'m1'}})}});
(async()=>{
 await sandbox.loadMinutes(m);assert.equal(calls,1);assert.equal(m.minutesDraft.sourceJobId,'job1');await sandbox.loadMinutes(m);assert.equal(calls,1);
 assert.ok(sandbox.minutesReportHtml(m).includes('&lt;script&gt;'));assert.ok(sandbox.minutesPlainText(m).includes('عطیه'));assert.ok(sandbox.minutesPlainText(m).includes('تعیین نشده'));
 await click('apply');const text=m.minutes;assert.ok(text.startsWith('یادداشت دستی'));await click('apply');assert.equal(m.minutes,text,'repeated apply preserves edits');
 await click('actions');await click('actions');assert.equal(sandbox.state.decisions.length,1);assert.equal(sandbox.state.decisions[0].due,'');assert.equal(sandbox.state.decisions[0].owner,'p1');
 m.status='closed';const count=saved;await click('actions');await click('apply');assert.equal(saved,count,'closed meeting cannot mutate');
 m.recordings[0].processing.id='job2';sandbox.minutesPanel(m);assert.equal(m.minutesDraft,undefined,'a different file must not reuse an old report');
 console.log('PASS: authenticated report loading, escaped content, confirmed names, preserved notes, idempotent actions, absent deadlines, closed guard and correct source file.');
})().catch(e=>{console.error(e);process.exitCode=1});
