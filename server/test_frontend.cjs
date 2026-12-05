const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const listeners={};const messages=[];
const record={id:'r1',processing:{id:'job1',status:'done',result:{speakerCount:2,segments:[{speaker:'S1',start:2,end:3,text:'گفت‌وگوی اول'},{speaker:'S2',start:4,end:5,text:'گفت‌وگوی دوم'}]}}};
const meeting={id:'m1',status:'draft',minutes:'یادداشت قبلی',people:[],recordings:[record],transcript:[{id:'manual',text:'متن دستی قبلی'}]};
const people=[{id:'p1',name:'عطیه کیایی'}];let saved=0,sequence=0;
const sandbox={console,AbortSignal,FormData:class{get(name){return name==='speaker:S1'?'p1':'';}},document:{addEventListener:(name,handler)=>listeners[name]=handler,getElementById:()=>null},sessionStorage:{getItem:()=>null},meeting:id=>id===meeting.id?meeting:null,person:id=>people.find(p=>p.id===id),state:{people},uid:()=>String(++sequence),save:()=>{saved++;},render:()=>{},toast:s=>messages.push(s),fa:String,esc:String,tab:'audio',$:selector=>selector==='#dialog'?{close:()=>{}}:null,setTimeout,clearTimeout};
vm.createContext(sandbox);vm.runInContext(fs.readFileSync(__dirname+'/../dist/speech.js','utf8'),sandbox);
const form={id:'speechImportForm',dataset:{meeting:'m1',record:'r1'},querySelector:()=>({disabled:false,isConnected:true})};
(async()=>{
 await listeners.submit({target:form,preventDefault:()=>{}});
 assert.equal(meeting.transcript.length,3);assert.equal(meeting.minutes,'یادداشت قبلی');assert.equal(meeting.transcript[1].speaker,'p1');assert.equal(meeting.transcript[2].speaker,null);assert.equal(meeting.transcript[1].sourceJobId,'job1');assert.equal(meeting.transcript[1].time,'00:02');assert.deepEqual(meeting.people,['p1']);assert.equal(record.importedJobId,'job1');assert.equal(saved,1);
 await listeners.submit({target:form,preventDefault:()=>{}});assert.equal(meeting.transcript.length,3);assert.ok(messages.some(s=>s.includes('قبلاً')));
 record.importedJobId=null;meeting.status='closed';await listeners.submit({target:form,preventDefault:()=>{}});assert.equal(meeting.transcript.length,3);
 console.log('PASS: transcript append, manual name mapping, unknown speaker, timestamps, preserved minutes, duplicate import guard and closed-meeting guard.');
})().catch(e=>{console.error(e);process.exitCode=1});
