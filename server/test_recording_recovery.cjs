const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const app=fs.readFileSync(__dirname+'/../dist/app.js','utf8');
const source=app.slice(app.indexOf('async function startRecording'),app.indexOf("window.addEventListener('beforeunload'"));
function context(){
 const m={id:'m1',duration:0,recordings:[],status:'open'};
 const data=new Map(),notes=[],box={hidden:true,isConnected:true};
 let uploads=0;
 const env={window:{},navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[]})}},
  activeRecorder:null,pendingRecording:false,recordingTimer:null,tab:'audio',
  Blob,Date,console,uid:()=> 'r1',meeting:()=>m,save:()=>true,render:()=>{},toast:x=>notes.push(x),
  ensureSpeechAccess:async()=>true,submitSpeech:async()=>{uploads++},blobUrl:()=>'',modal:()=>{},
  $:()=>box,esc:String,fa:String,clearInterval:()=>{},setInterval:()=>1,indexedDB:{},getDb:()=>{},
  dbPut:async(k,v)=>data.set(k,v),dbGet:async k=>data.get(k)};
 env.window.MediaRecorder=env.MediaRecorder=class{
  start(interval){assert.equal(interval,1000);this.state='recording'}
  stop(){this.state='inactive';this.done=this.onstop()}
  emit(t){this.ondataavailable({data:new Blob([t],{type:'audio/webm'})})}
 };
 vm.createContext(env);vm.runInContext(source,env);
 env.IDBKeyRange={bound:k=>({prefix:k})};
 env.audioWrite=async apply=>apply({
  put:(v,k)=>data.set(k,v),delete:key=>{
   if(typeof key==='string')data.delete(key);
   else for(const k of data.keys())if(k.startsWith(key.prefix))data.delete(k);
  }});
 env.audioRead=async prefix=>Array.from(data.keys()).filter(k=>k.startsWith(prefix)).sort().map(k=>data.get(k));
 return {env,m,data,box,uploads:()=>uploads};
}
(async()=>{
 const {env,m,data,box,uploads}=context();
 await env.startRecording('m1',true);
 const rec=env.activeRecorder.rec;
 for(let n=0;n<12;n++)rec.emit(n+',');
 await new Promise(done=>setImmediate(done));
 assert.equal(data.get('resume:r1').count,12);
 await env.showAudioRecovery(m);assert.equal(box.hidden,true,'active recorder cannot be restored');
 env.activeRecorder=null;
 data.get('resume:r1').updated=0;
 await env.showAudioRecovery(m);assert.match(box.innerHTML,/restore-record/);
 const part='part:r1:000000003',original=data.get(part);
 data.delete(part);await env.restoreRecording(m,'r1',{});
 assert.equal(m.recordings.length,0);assert.ok(data.has('resume:r1'));
 data.set(part,original);
 env.save=()=>false;await env.restoreRecording(m,'r1',{});
 assert.equal(m.recordings.length,0);assert.ok(data.has('resume:r1'));
 env.save=()=>true;await env.restoreRecording(m,'r1',{});
 assert.equal(await data.get('r1').text(),'0,1,2,3,4,5,6,7,8,9,10,11,');
 assert.equal(m.recordings.length,1);assert.equal(uploads(),0);
 assert.equal(m.recordings[0].autoMinutes,false);assert.equal(data.size,1);
 const normal=context();await normal.env.startRecording('m1',true);
 const active=normal.env.activeRecorder.rec;active.emit('abc');active.emit('def');active.stop();await active.done;
 assert.equal(normal.data.size,1);assert.equal(normal.uploads(),1);assert.equal(await normal.data.get('r1').text(),'abcdef');
 console.log('PASS: per-chunk writes, active guard, missing part, failed metadata save, ordered recovery, cleanup and explicit upload only.');
})().catch(e=>{console.error(e);process.exitCode=1});
