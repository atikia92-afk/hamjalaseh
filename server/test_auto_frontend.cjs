const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const app=fs.readFileSync(__dirname+'/../dist/app.js','utf8'),speech=fs.readFileSync(__dirname+'/../dist/speech.js','utf8');
const speakerUi=speech.slice(speech.indexOf('async function reviewSpeech'),speech.indexOf('function formatSpeechTime'));
assert.equal(crypto.createHash('sha256').update(speakerUi).digest('hex'),'d6f198c6465d7043eef172f6963194321aec12bfdd1d5b32930c9b9a94cb4972','speaker introduction must remain unchanged');
async function recording(auto,storageWorks=true){
 const m={id:'m1',status:'open',people:['p1'],recordings:[]};let uploads=0,access=0,stopped=false;
 const context={Blob,console,Date,activeRecorder:null,pendingRecording:false,recordingTimer:null,tab:'audio',
  meeting:()=>m,uid:()=> 'record1',ensureSpeechAccess:async()=>{access++;return true;},speechReadiness:()=>'',save:()=>{},toast:()=>{},render:()=>{},
  dbPut:async()=>{if(!storageWorks)throw Error('Storage full');},blobUrl:()=> 'blob:fixture',modal:()=>{},
  submitSpeech:async(target,r)=>{assert.equal(target,m);assert.equal(r.autoMinutes,true);uploads++;},
  navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>{stopped=true;}}]})}},
  setInterval:()=>0,clearInterval:()=>{},$:()=>null,fa:String};
 class Recorder{constructor(){this.state='inactive';this.mimeType='audio/webm';context.latest=this;}start(){this.state='recording';this.ondataavailable({data:new Blob(['synthetic-audio'])});}stop(){this.state='inactive';this.finished=this.onstop();}}
 context.MediaRecorder=Recorder;context.window={MediaRecorder:Recorder};vm.createContext(context);
 vm.runInContext(app.slice(app.indexOf('async function startRecording'),app.indexOf("window.addEventListener('beforeunload'")),context);
 await context.startRecording('m1',auto);context.stopRecording();await context.latest.finished;
 assert.ok(stopped);assert.equal(uploads,auto&&storageWorks?1:0);assert.equal(access,auto?1:0);
 assert.deepEqual(m.people,['p1'],'attendee selection is untouched');if(storageWorks)assert.equal(m.recordings[0].autoMinutes,auto);
}
async function upload(){
 const requests=[],sandbox={console,Blob,File,AbortSignal,FormData,Map,document:{addEventListener:()=>{},getElementById:()=>null},
  sessionStorage:{getItem:()=>null},setTimeout:()=>0,clearTimeout:()=>{}};
 class XHR{open(method,url){this.method=method;this.url=url;this.headers={};this.upload={};requests.push(this);}setRequestHeader(k,v){this.headers[k]=v;}send(blob){this.status=202;this.responseText='{"id":"test-job","status":"processing"}';this.onload();}}
 sandbox.XMLHttpRequest=XHR;vm.createContext(sandbox);vm.runInContext(speech,sandbox);
 await sandbox.uploadSpeechAudio(new Blob(['test']),'test.webm','test-request',()=>{},true);
 assert.equal(requests[0].headers['X-Ashvin-Auto-Minutes'],'1');assert.equal(requests[0].withCredentials,true);
 await sandbox.uploadSpeechAudio(new Blob(['test']),'test.webm','test-request2',()=>{},false);
 assert.equal(requests[1].headers['X-Ashvin-Auto-Minutes'],undefined,'local-only choice must not opt in');
}
function workflowReadiness(){
 const sandbox={Map,document:{addEventListener:()=>{}},esc:String};
 vm.createContext(sandbox);vm.runInContext(fs.readFileSync(__dirname+'/../dist/minutes.js','utf8'),sandbox);
 const m={recordings:[{autoMinutes:true,processing:{status:'submitting'}}]};
 assert.match(sandbox.minutesWorkflowContent(m),/در حال ارسال فایل جلسه/);
 assert.doesNotMatch(sandbox.minutesWorkflowContent(m),/آماده بازبینی و دریافت/,'an absent draft and absent job ID must never count as ready');
 m.recordings[0].processing={id:'job1',status:'processing'};
 m.minutesDraft={sourceJobId:'old-job'};
 assert.match(sandbox.minutesWorkflowContent(m),/در حال تبدیل گفتار/);
 m.minutesDraft={sourceJobId:'job1'};
 assert.match(sandbox.minutesWorkflowContent(m),/آماده بازبینی و دریافت/);
}
(async()=>{await recording(true);await recording(false);await recording(true,false);await upload();workflowReadiness();console.log('PASS: automatic recording stop, local-only recording, failed storage preserves audio without upload, explicit upload opt-in, accurate workflow readiness, and unchanged attendees.');})().catch(e=>{console.error(e);process.exitCode=1});
