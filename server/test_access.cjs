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
 vm.createContext(context);vm.runInContext(source,context);
 return {context,nodes,calls,storage,run:code=>vm.runInContext(code,context)};
}
(async()=>{
 const guest=app();assert.equal(await guest.run('ensureSpeechAccess()'),false);
 assert.match(guest.nodes.speechReadiness.textContent,/فعال نیست/);
 assert.doesNotMatch(guest.run('realMeetingUploadPage()'),/apiKey|accessCode|password|ورود مدیر|تنظیمات/);
 assert.doesNotMatch(guest.run('processingBanner({transcript:[]})'),/#processing|#admin/);
 const owner=app('private-test-only-code');
 assert.equal(await owner.run('ensureSpeechAccess()'),true);
 assert.equal(owner.storage.size,0,'legacy owner code must be cleared after cookie exchange');
 assert.ok(owner.calls.every(c=>c.options.credentials==='include'));
 assert.equal(owner.calls.filter(c=>c.options.headers.Authorization).length,1,'master code only used for session exchange');
 assert.equal(owner.calls.find(c=>c.options.headers.Authorization).url.endsWith('/session'),true);
 const restored=app('',true);assert.equal(await restored.run('ensureSpeechAccess()'),true);
 assert.equal(restored.calls.some(c=>c.options.headers.Authorization),false);
 const denied=app();denied.context.fetch=async()=>({ok:false,status:401,json:async()=>({error:'unauthorized'})});
 assert.equal(await denied.run('ensureSpeechAccess()'),false);
 const offline=app();offline.context.fetch=async()=>{throw Error('offline')};assert.equal(await offline.run('ensureSpeechAccess()'),false);
 assert.match(offline.nodes.speechReadiness.textContent,/ارتباط/);
 console.log('PASS: no credential UI, protected sessions, one-time legacy exchange, cookie restoration, unauthorized and offline states.');
})().catch(error=>{console.error(error);process.exitCode=1;});
