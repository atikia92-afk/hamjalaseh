const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const runtime=fs.readFileSync(__dirname+'/../dist/meeting-runtime.js','utf8');
let calls=[];
const c={Map,console,AbortSignal,setTimeout:()=>0,document:{addEventListener:()=>{},getElementById:()=>null},heading:x=>x,toast:()=>{},fetch:async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>url.endsWith('/session')?{authorized:true}:{minutesConfigured:true,minutesProvider:'cloudflare'}}}};
vm.createContext(c);vm.runInContext(runtime,c);
(async()=>{
 assert.equal(c.ashvinAudioModuleUnavailable,true);assert.equal(c.formatSpeechTime(1501.9),'25:01');
 assert.equal(await c.ensureSpeechAccess(),true);assert.equal(c.speechStatus.minutesProvider,'cloudflare');assert.equal(calls.length,2);assert.ok(calls.every(x=>x.options.credentials==='include'));
 assert.ok(c.realMeetingUploadPage().includes('#meetings'));await assert.rejects(c.submitSpeech(),/بارگیری نشده/);assert.equal(calls.length,2,'fallback must not upload audio');
 vm.runInContext(fs.readFileSync(__dirname+'/../dist/minutes.js','utf8'),c);
 c.speechRequest=async()=>{throw Error('cached report should not request an expired job');};
 const m={id:'m1',status:'open',minutesDraft:{sourceJobId:'text-job',textRevision:0},recordings:[{id:'r1',minutesJob:{id:'text-job',revision:0},processing:{id:'audio-job',status:'done',result:{segments:[{start:1,text:'متن جلسه'}]}}}]};await c.loadMinutes(m,false,true);assert.equal(m.minutesDraft.sourceJobId,'text-job');
 // Normal browsers retain the original audio module and its attendee handling.
 const original=()=>{},normal={syncSpeechAccessUI:original};vm.createContext(normal);vm.runInContext(runtime,normal);assert.equal(normal.syncSpeechAccessUI,original);assert.equal(normal.ashvinAudioModuleUnavailable,undefined);
 console.log('PASS: meetings/auth/text reports survive an unavailable audio module, no audio upload occurs, and the normal audio module remains untouched.');
})().catch(e=>{console.error(e);process.exitCode=1;});
