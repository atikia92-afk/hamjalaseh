const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{webcrypto}=require('node:crypto');
const copy=x=>JSON.parse(JSON.stringify(x));
function fixture(){
 const m={id:'meeting1',status:'open',minutes:'یادداشت من',people:['p1','p2'],transcript:[{text:'متن اصلی'}],recordings:[{id:'record1',speakerMap:{A:'p1',B:'p2'},processing:{id:'audiojob',status:'done',result:{segments:[{start:1.75,speaker:'A',text:'نیاز به حافظه داریم.'},{start:5.1,speaker:'B',text:'بررسی می‌کنم.'}]}}}],minutesDraft:{title:'گزارش قبلی',sourceJobId:'old',topics:[]}};
 let saved=true,calls=0;
 const c={crypto:webcrypto,TextEncoder,Map,console,setTimeout:()=>0,clearTimeout,document:{addEventListener:()=>{},getElementById:()=>null},esc:String,save:()=>saved,render:()=>{},toast:()=>{},meeting:()=>m,speechRequest:async()=>{calls++;throw Error('unexpected request');}};
 vm.createContext(c);for(const file of ['minutes.js','minutes-import.js'])vm.runInContext(fs.readFileSync(__dirname+'/../dist/'+file,'utf8'),c);
 return {m,c,setSaved:v=>saved=v,calls:()=>calls};
}
async function bundle(c,m){return {format:'ashvin-minutes-bundle/v1',source:{segmentCount:2,speakerLabels:['S1','S2'],fingerprint:await c.minutesSourceFingerprint(m.recordings[0].processing.result.segments)},report:{sourceJobId:'73d6dfd0-8a0b-4bff-a5b2-4ecb3cf8a260',title:'نسخه تازه',summary:'خلاصه',topics:[{title:'حافظه',summary:'نیاز مطرح شد.',segmentIds:[0]}],decisions:[],actions:[{text:'بررسی حافظه',ownerSpeaker:'S2',dueText:null,segmentIds:[1],reviewEvidence:{segmentId:1,quote:'بررسی می‌کنم.',reason:'تعهد گوینده'}}],openQuestions:[],warnings:[],generatedBy:'cloudflare',quality:{version:'review-v2',reviewed:true,changes:[]}}};}
(async()=>{
 const {c,m,calls}=fixture(),b=await bundle(c,m),original=copy(m),source=m.recordings[0].processing.result.segments;
 const longSource=Array.from({length:50},(_,i)=>source[i%2]);
 const many={...b.report,topics:longSource.map((s,i)=>({title:String(i),summary:s.text,segmentIds:[i]}))};
 assert.equal(c.minutesImportReport(many,longSource,b.source.speakerLabels).topics.length,50);
 const equivalent=copy(source);equivalent[0].start=1.01;equivalent[0].speaker='other1';equivalent[1].speaker='other2';equivalent[1].text='  بررسي مي کنم.  ';
 assert.equal(await c.minutesSourceFingerprint(equivalent),b.source.fingerprint,'labels, fractional seconds and Persian normalization are stable');
 for(const edit of [x=>x[0].text+=' تغییر',x=>x.reverse(),x=>x[1].speaker='A']){const changed=copy(source);edit(changed);assert.notEqual(await c.minutesSourceFingerprint(changed),b.source.fingerprint);}
 for(const edit of [x=>x.source.fingerprint='wrong',x=>x.source.segmentCount=3,x=>x.report.actions[0].ownerSpeaker='absent',x=>x.report.topics[0].segmentIds=[99],x=>x.report.actions[0].reviewEvidence.quote='متن ساختگی',x=>delete x.report.decisions]){
  const bad=copy(b);edit(bad);await assert.rejects(c.importMinutesBundle(m,bad));assert.equal(JSON.stringify(m),JSON.stringify(original));
 }
 assert.equal(await c.importMinutesBundle(m,b),true);assert.equal(m.minutesPrevious.title,'گزارش قبلی');assert.equal(m.minutesDraft.actions[0].ownerSpeaker,'B');assert.ok(m.minutesDraft.importedAt);assert.equal(m.minutesDraft.recordingId,'record1');
 for(const key of ['minutes','people','transcript'])assert.equal(JSON.stringify(m[key]),JSON.stringify(original[key]));
 assert.equal(JSON.stringify(m.recordings[0].processing),JSON.stringify(original.recordings[0].processing));assert.equal(JSON.stringify(m.recordings[0].speakerMap),JSON.stringify(original.recordings[0].speakerMap));
 const imported=JSON.stringify(m);assert.equal(await c.importMinutesBundle(m,b),false);assert.equal(JSON.stringify(m),imported);
 await c.loadMinutes(m,false,true);assert.equal(calls(),0,'an imported result is not fetched from an expired server job');
 const reload=fixture();Object.assign(reload.m,JSON.parse(imported));await reload.c.loadMinutes(reload.m,false,true);assert.equal(reload.calls(),0,'the binding survives JSON persistence');
 const failed=fixture(),before=JSON.stringify(failed.m);failed.setSaved(false);await assert.rejects(failed.c.importMinutesBundle(failed.m,await bundle(failed.c,failed.m)),/ذخیره نشد/);assert.equal(JSON.stringify(failed.m),before);
 for(const flag of ['closed','sample','pending']){const f=fixture(),fb=await bundle(f.c,f.m);if(flag==='closed')f.m.status='closed';if(flag==='sample')f.m.sample=true;if(flag==='pending')vm.runInContext("minutesLoads.set('meeting1',{busy:true})",f.c);await assert.rejects(f.c.importMinutesBundle(f.m,fb));}
 const stale=fixture(),sb=await bundle(stale.c,stale.m),pending=stale.c.importMinutesBundle(stale.m,sb);stale.m.recordings[0].textRevision=1;await assert.rejects(pending,/تغییر کرد/);
 console.log('PASS: source binding, speaker remapping, schema/evidence rejection, previous report, preserved meeting data, persistence, rollback, duplicate and stale/closed/pending guards.');
})().catch(e=>{console.error(e);process.exitCode=1;});
