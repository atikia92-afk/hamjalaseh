const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const copy=x=>JSON.parse(JSON.stringify(x)),empty=()=>({meetings:[],people:[],decisions:[]});
const actual={id:'meeting-1',title:'جلسه',date:'2026-12-15T10:00:00Z',duration:25,status:'open',chain:'chain-1',parent:null,people:['person-1'],sample:false,minutes:'یادداشت',transcript:[],recordings:[{id:'record-1',date:'2026-12-15T10:00:00Z',seconds:3,ext:'mp3',speakerMap:{S1:'person-1'},blob:'must-not-upload'}]};
const initial=()=>({meetings:[copy(actual),{id:'sample-1',sample:true}],people:[{id:'person-1',name:'نام تأییدشده',role:'حاضر',color:'#e7eee8',sample:true},{id:'unused',name:'نمونه'}],decisions:[{id:'decision-1',meeting:'meeting-1',text:'پیگیری',owner:'person-1',due:'',done:false,minutesSource:'job:0'},{id:'sample-decision',meeting:'sample-1'}]});
function client(server,s=initial()){
 const storage=new Map(),c={state:s,console,Map,Set,Date,JSON,document:{addEventListener:()=>{},getElementById:()=>null,querySelector:()=>null},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},setTimeout:()=>1,clearTimeout:()=>{},ensureSpeechAccess:async()=>true,speechAccessState:'ready',save:()=>true,render:()=>{},route:()=>['meeting','meeting-1'],meeting:id=>c.state.meetings.find(x=>x.id===id),esc:String,toast:()=>{}};
 c.speechRequest=async(path,options)=>{assert.equal(path,'/workspace');if(!options)return copy(server);const d=JSON.parse(options.body);if(d.revision!==server.revision){const e=Error('conflict');e.code='workspace_conflict';throw e;}server.revision++;server.data=copy(d.data);return copy(server);};
 vm.createContext(c);vm.runInContext(fs.readFileSync(__dirname+'/../dist/workspace.js','utf8').replace('render();syncWorkspace(true);',''),c);
 return {c,storage,run:s=>vm.runInContext(s,c)};
}
(async()=>{
 const server={revision:0,data:empty()},a=client(server);const projected=a.c.workspaceProject();
 assert.equal(projected.meetings.length,1);assert.equal(projected.people.length,1);assert.equal(projected.decisions.length,1);assert.equal(projected.people[0].sample,undefined);assert.ok(!JSON.stringify(projected).includes('must-not-upload'));
 const voice=JSON.stringify(a.c.state.meetings[0].recordings[0].speakerMap);await a.c.syncWorkspace(true);assert.equal(server.revision,1);assert.equal(a.run('workspacePhase'),'ready');assert.equal(JSON.stringify(a.c.state.meetings[0].recordings[0].speakerMap),voice);
 const b=client(server,{meetings:[{id:'sample-1',sample:true}],people:[],decisions:[]});await b.c.syncWorkspace(true);assert.equal(b.c.state.meetings.find(x=>x.id==='meeting-1').minutes,'یادداشت');assert.equal(b.c.state.people[0].name,'نام تأییدشده');assert.equal(b.c.state.decisions[0].minutesSource,'job:0');
 a.c.state.meetings[0].minutes='ویرایش الف';await a.c.syncWorkspace();b.c.state.meetings.find(x=>x.id==='meeting-1').minutes='ویرایش ب';await b.c.syncWorkspace();assert.equal(b.run('workspacePhase'),'conflict');assert.equal(server.data.meetings[0].minutes,'ویرایش الف');assert.equal(b.c.state.meetings.find(x=>x.id==='meeting-1').minutes,'ویرایش ب');
 await b.c.workspaceResolve(false);assert.equal(b.c.state.meetings.find(x=>x.id==='meeting-1').minutes,'ویرایش الف');assert.ok(b.storage.get('ashvin-workspace-conflict-backup').includes('ویرایش ب'));
 const base=copy(server.data),left=copy(base),right=copy(base);left.meetings[0].minutes='متن تازه';right.decisions[0].done=true;const merged=b.c.workspaceMerge(base,left,right);assert.equal(merged.conflicts.length,0);assert.equal(merged.data.meetings[0].minutes,'متن تازه');assert.equal(merged.data.decisions[0].done,true);
 // A network error cannot replace local notes or mark the link saved.
 b.c.speechRequest=async()=>{throw Error('offline')};const before=JSON.stringify(b.c.state);await b.c.syncWorkspace();assert.equal(b.run('workspacePhase'),'offline');assert.equal(JSON.stringify(b.c.state),before);assert.equal(b.c.workspaceLink(b.c.meeting('meeting-1')),'');assert.match(b.c.workspaceAccount('meeting',b.c.meeting('meeting-1')),/retry/);
 b.c.ensureSpeechAccess=async()=>false;b.c.speechAccessState='missing';await b.c.syncWorkspace();assert.equal(b.run('workspacePhase'),'missing');assert.match(b.c.workspaceMissing(),/connect\?meeting=meeting-1/);
 assert.equal(b.c.workspaceLink(b.c.meeting('meeting-1')),'');
 assert.equal(b.c.workspaceBanner,undefined);
 const restored=client(server,empty());await restored.c.syncWorkspace(true);
 assert.match(restored.c.workspaceLink(restored.c.meeting('meeting-1')),/کپی لینک جلسه/);
 const trimmed=client(copy(server),empty());await trimmed.c.syncWorkspace(true);
 trimmed.c.state.people.push({id:'local',name:'محلی'});
 trimmed.c.speechRequest=async()=>({revision:20,data:empty()});await trimmed.c.syncWorkspace(true);
 assert.equal(trimmed.c.state.meetings.length,0);assert.equal(trimmed.c.state.decisions.length,0);
 assert.deepEqual(copy(trimmed.c.state.people.map(p=>p.id)),['local'],'retired meeting contacts must disappear without deleting private local contacts');
 // Failed local persistence rolls back a downloaded workspace rather than destroying edits.
 const failed=client(server);failed.c.save=()=>false;const old=JSON.stringify(failed.c.state);assert.throws(()=>failed.c.workspaceApply(empty()),/ذخیره نشد/);assert.equal(JSON.stringify(failed.c.state),old);
 // Applying remote updates keeps voice samples and unrelated sample meetings local.
 const applied=client(server);applied.c.workspaceApply(server.data);assert.equal(applied.c.state.people[0].sample,true);assert.ok(applied.c.state.meetings.some(m=>m.sample));
 console.log('PASS: private migration, independent browser recovery, confirmed names, local audio exclusion, three-way merge, conflict backups, offline/auth gates and failed-storage rollback.');
})().catch(e=>{console.error(e);process.exitCode=1;});
