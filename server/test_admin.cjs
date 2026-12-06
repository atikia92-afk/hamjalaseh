const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../dist/speech.js','utf8');
function app(savedToken=''){
 const storage=new Map(savedToken?[['ashvin-processing-access',savedToken]]:[]);
 const nodes={speechAdminNav:{hidden:true},workspaceRole:{},speechAdminEntry:{}};
 const timers=[],calls=[];
 const context={AbortSignal,console,document:{getElementById:id=>nodes[id],addEventListener:()=>{}},sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:()=>{},heading:(a,b)=>a+' '+b,icon:()=>'',render:()=>{},route:()=>['processing'],toast:()=>{}};
 context.fetch=async(url,options)=>{calls.push({url,options});return {ok:true,status:200,json:async()=>({authorized:true,role:'admin'})};};
 vm.createContext(context);vm.runInContext(source,context);
 return {context,nodes,storage,timers,calls,run:code=>vm.runInContext(code,context)};
}
(async()=>{
 const guest=app();guest.run('syncSpeechAdminUI()');
 assert.equal(guest.nodes.speechAdminNav.hidden,true);
 assert.match(guest.run('processingPage()'),/speechAccessForm/);
 assert.doesNotMatch(guest.run('processingPage()'),/speechProviderForm|portal.speechmatics/);
 assert.doesNotMatch(guest.run('processingBanner({transcript:[]})'),/href="#processing"/);
 assert.equal(guest.calls.length,0);

 const owner=app('private-test-token');owner.run('syncSpeechAdminUI()');
 assert.equal(owner.nodes.speechAdminNav.hidden,true,'stored code must be verified before showing settings');
 assert.doesNotMatch(owner.run('processingPage()'),/speechProviderForm/);
 await owner.run("verifySpeechAdmin('private-test-token')");
 assert.equal(owner.calls[0].options.headers.Authorization,'Bearer private-test-token');
 assert.equal(owner.nodes.speechAdminNav.hidden,false);
 owner.run('speechStatus={configured:true}');
 assert.match(owner.run('processingPage()'),/speechProviderForm/);
 owner.run('forgetSpeechAdmin()');
 assert.equal(owner.nodes.speechAdminNav.hidden,true);
 assert.equal(owner.storage.size,0);
 assert.doesNotMatch(owner.run('processingPage()'),/speechProviderForm/);

 const denied=app('invalid-code');
 denied.context.fetch=async()=>({ok:false,status:401,json:async()=>({error:'unauthorized',message:'denied'})});
 await assert.rejects(denied.run("verifySpeechAdmin('invalid-code')"));
 assert.equal(denied.nodes.speechAdminNav.hidden,true);
 assert.equal(denied.storage.size,0);

 const role=app();role.context.fetch=async()=>({ok:true,status:200,json:async()=>({authorized:true,role:'viewer'})});
 await assert.rejects(role.run("verifySpeechAdmin('test-viewer-token')"));
 assert.equal(role.run('isSpeechAdmin()'),false);

 const race=app();let resolve;
 race.context.fetch=()=>new Promise(r=>resolve=r);
 const pending=race.run("verifySpeechAdmin('test-private-code')");
 race.run('forgetSpeechAdmin()');
 resolve({ok:true,status:200,json:async()=>({authorized:true,role:'admin'})});
 assert.equal(await pending,false);
 assert.equal(race.run('isSpeechAdmin()'),false,'late login must not restore a logged-out session');
 console.log('PASS: anonymous/direct-route gate, no cached-token flash, verified admin role, invalid code, logout and late-login race.');
})().catch(error=>{console.error(error);process.exitCode=1;});
