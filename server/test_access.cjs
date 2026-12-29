const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../dist/speech.js','utf8');
function app(legacy='',authorized=false){
 const storage=new Map(legacy?[['ashvin-processing-access',legacy]]:[]),calls=[];
 const nodes={speechReadiness:{textContent:''}};
 const context={AbortSignal,console,File:class File{},document:{getElementById:id=>nodes[id],addEventListener:()=>{}},sessionStorage:{getItem:k=>storage.get(k)||null,removeItem:k=>storage.delete(k)},setTimeout:()=>{},clearTimeout:()=>{},heading:(a,b)=>a+' '+b,icon:()=>'',esc:String};
 context.fetch=async(url,options)=>{
   calls.push({url,options});
   if(url.endsWith('/session')&&options.method==='POST')authorized=true;
   return {ok:true,status:200,json:async()=>url.endsWith('/status')?{configured:true}:{authorized}};
 };
 vm.createContext(context);vm.runInContext(source,context);vm.runInContext(fs.readFileSync(__dirname+'/../dist/minutes.js','utf8'),context);
 return {context,nodes,calls,storage,run:code=>vm.runInContext(code,context)};
}
(async()=>{
 const guest=app();assert.equal(await guest.run('ensureSpeechAccess()'),false);
 assert.match(guest.nodes.speechReadiness.innerHTML,/ورود برای بارگذاری/);
 assert.match(guest.run('realMeetingUploadPage()'),/id="uploadFields" hidden/);
 assert.doesNotMatch(guest.run('realMeetingUploadPage()'),/آزما[یي]ش|تست|نمونه/);
 assert.doesNotMatch(guest.run('realMeetingUploadPage()'),/apiKey|accessCode|password|ورود مدیر|تنظیمات/);
 assert.doesNotMatch(guest.run('processingBanner({transcript:[]})'),/#processing|#admin/);
 const owner=app('private-test-only-code');
 assert.equal(await owner.run('ensureSpeechAccess()'),true);
 assert.match(owner.nodes.speechReadiness.innerHTML,/type="submit"/);
 assert.doesNotMatch(owner.run('realMeetingUploadPage()'),/id="uploadFields" hidden/);
 assert.equal(owner.storage.size,0,'legacy owner code must be cleared after cookie exchange');
 assert.ok(owner.calls.every(c=>c.options.credentials==='include'));
 assert.equal(owner.calls.filter(c=>c.options.headers.Authorization).length,1,'master code only used for session exchange');
 assert.equal(owner.calls.find(c=>c.options.headers.Authorization).url.endsWith('/session'),true);
 const restored=app('',true);assert.equal(await restored.run('ensureSpeechAccess()'),true);
 assert.equal(restored.calls.some(c=>c.options.headers.Authorization),false);
 const denied=app();denied.context.fetch=async()=>({ok:false,status:401,json:async()=>({error:'unauthorized'})});
 assert.equal(await denied.run('ensureSpeechAccess()'),false);
 const offline=app();offline.context.fetch=async()=>{throw Error('offline')};assert.equal(await offline.run('ensureSpeechAccess()'),false);
 assert.match(offline.nodes.speechReadiness.innerHTML,/ارتباط/);
 const large=app();large.context.file=Object.assign(new large.context.File(),{name:'full-meeting.mp3',size:512*1024*1024});
 assert.equal(large.run('validateMeetingAudio(file)'),'mp3','large files must not be rejected by the former 25 MiB cap');
 large.context.file.size=0;assert.throws(()=>large.run('validateMeetingAudio(file)'));
 let request;
 large.context.XMLHttpRequest=class{
   constructor(){request=this;this.headers={};this.upload={};}
   open(method,url){this.method=method;this.url=url;}
   setRequestHeader(key,value){this.headers[key]=value;}
   send(blob){this.sent=blob;this.upload.onprogress({lengthComputable:true,loaded:50,total:100});this.status=202;this.responseText='{"id":"test-job","status":"processing"}';this.onload();}
 };
 large.context.file.size=512*1024*1024;
 large.context.progress=[];
 const result=await large.run("uploadSpeechAudio(file,'meeting.mp3','idempotent-request',percent=>progress.push(percent))");
 assert.equal(result.status,'processing');assert.equal(request.sent,large.context.file,'file must be sent directly without creating a full memory copy');
 assert.equal(request.withCredentials,true);assert.equal(request.timeout,3600000);assert.equal(request.headers['X-Request-ID'],'idempotent-request');
 assert.equal(request.headers.Authorization,undefined);assert.equal(large.context.progress[0],50);
 console.log('PASS: no credential UI, protected sessions, one-time legacy exchange, cookie restoration, unauthorized and offline states.');
 console.log('PASS: 512 MiB file validation, direct blob upload, progress, extended timeout and request ID.');
})().catch(error=>{console.error(error);process.exitCode=1;});
