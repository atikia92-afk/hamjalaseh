'use strict';
const workspaceKey='ashvin-private-workspace-v1';
const workspaceMeetingKeys=['id','title','date','duration','status','chain','parent','people','sample','minutes','transcript','recordings','speechSpeakerCount','minutesDraft','minutesPrevious','minutesWorkflow','minutesLearningBaseline'];
const workspaceRecordKeys=['id','date','seconds','ext','uploaded','autoMinutes','processing','speakerMap','importedJobId','textRevision','minutesJob','minutesRequest'];
const workspaceGroups=['meetings','people','decisions'];
const workspaceEmpty=()=>({meetings:[],people:[],decisions:[]});
let workspacePhase='checking',workspaceMessage='',workspaceBase=null,workspaceTimer=null,workspaceBusy=false,workspaceMuted=false,workspaceConflict=null;
const workspacePick=(x,keys)=>Object.fromEntries(keys.filter(k=>x[k]!==undefined).map(k=>[k,x[k]]));
function workspaceCanonical(x){if(Array.isArray(x))return '['+x.map(workspaceCanonical).join(',')+']';if(x&&typeof x==='object')return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+workspaceCanonical(x[k])).join(',')+'}';return JSON.stringify(x);}
function workspaceProject(s=state){
 const meetings=s.meetings.filter(m=>!m.sample).map(m=>({...workspacePick(m,workspaceMeetingKeys),sample:false,recordings:m.recordings.map(r=>workspacePick(r,workspaceRecordKeys))}));
 const ids=new Set(meetings.map(m=>m.id)),decisions=s.decisions.filter(d=>ids.has(d.meeting)).map(d=>workspacePick(d,['id','meeting','text','owner','due','done','sourceJobId','sourceActionIndex','sourceKey','minutesSource']));
 const peopleIds=new Set(decisions.map(d=>d.owner).filter(Boolean));
 for(const m of meetings){m.people.forEach(id=>peopleIds.add(id));m.transcript.forEach(t=>{if(t.speaker)peopleIds.add(t.speaker);});m.recordings.forEach(r=>Object.values(r.speakerMap||{}).forEach(id=>{if(id)peopleIds.add(id);}));}
 const people=s.people.filter(p=>peopleIds.has(p.id)).map(p=>workspacePick(p,['id','name','role','color']));
 return JSON.parse(JSON.stringify({meetings,people,decisions}));
}
function workspaceMerge(base,local,remote){
 const data=workspaceEmpty(),conflicts=[];
 for(const group of workspaceGroups){
  const b=new Map(base[group].map(x=>[x.id,x])),l=new Map(local[group].map(x=>[x.id,x])),r=new Map(remote[group].map(x=>[x.id,x]));
  for(const id of new Set([...l.keys(),...r.keys(),...b.keys()])){
   const bv=b.get(id),lv=l.get(id),rv=r.get(id),eq=(a,c)=>workspaceCanonical(a)===workspaceCanonical(c);
   let v;if(eq(lv,rv)||eq(rv,bv))v=lv;else if(eq(lv,bv))v=rv;else {conflicts.push({group,id});continue;}
   if(v)data[group].push(v);
  }
 }
 return {data,conflicts};
}
function workspaceRemember(value){workspaceBase=JSON.parse(JSON.stringify(value));try{localStorage.setItem(workspaceKey,JSON.stringify(workspaceBase));}catch{workspaceMessage='اطلاعات روی سرور ثبت شد؛ حافظه مرورگر برای نگهداری وضعیت همگام‌سازی کافی نیست.';}}
function workspaceApply(data){
 if((typeof activeRecorder!=='undefined'&&activeRecorder)||(typeof pendingRecording!=='undefined'&&pendingRecording)||(typeof minutesLoads!=='undefined'&&[...minutesLoads.values()].some(x=>x.busy||x.waiting)))throw Error('پس از پایان ضبط یا پردازش جاری، همگام‌سازی را دوباره انجام دهید.');
 data=JSON.parse(JSON.stringify(data));
 const old={meetings:state.meetings,people:state.people,decisions:state.decisions};
 // Drop previously synced people removed along with a meeting. Keep local
 // contacts, stored audio samples and people linked to an unsynced meeting.
 const before=new Set((workspaceBase?.data.people||[]).map(p=>p.id));
 const localPeople=new Map(state.people.filter(p=>p.sample||!before.has(p.id)||old.meetings.some(m=>m.sample&&m.people?.includes(p.id))).map(p=>[p.id,p]));
 state.meetings=[...state.meetings.filter(m=>m.sample),...data.meetings];
 state.decisions=[...state.decisions.filter(d=>state.meetings.some(m=>m.sample&&m.id===d.meeting)),...data.decisions];
 for(const p of data.people)localPeople.set(p.id,{...localPeople.get(p.id),...p,sample:localPeople.get(p.id)?.sample||false});
 state.people=[...localPeople.values()];workspaceMuted=true;
 try{if(save()===false)throw Error('دریافت اطلاعات ذخیره نشد؛ نسخه محلی حفظ شد.');}catch(e){Object.assign(state,old);throw e;}finally{workspaceMuted=false;}
}
function workspaceLogin(id=''){
 const [page]=route();
 const dest=id?'?meeting='+encodeURIComponent(id):['dashboard','meetings','decisions','people'].includes(page)?'?section='+page:'';
 return 'https://atiekiaee.ir/api/ashvin/connect'+dest;
}
function workspaceAccount(page,m){
 if(page==='meeting'&&!m||page==='upload'||page==='processing'||page==='admin')return '';
 if(workspacePhase==='missing')return `<a class="text-button" href="${esc(workspaceLogin(m?.id))}">ورود</a>`;
 if(workspacePhase==='offline')return '<button class="text-button" data-workspace="retry" title="تغییرات در مرورگر ذخیره شده‌اند">اتصال دوباره</button>';
 if(workspacePhase==='conflict')return '<button class="text-button" data-workspace="conflict">بررسی دو نسخه</button>';
 return '';
}
function workspaceLink(m){
 return m&&!m.sample&&workspacePhase==='ready'?`<button data-workspace="link" data-meeting="${esc(m.id)}">کپی لینک جلسه</button>`:'';
}
function workspaceRefresh(){
 const [page,id]=route(),m=meeting(id);
 const account=document.getElementById('account'),link=document.getElementById('meetingLink');
 if(account)account.innerHTML=workspaceAccount(page,m);
 if(link)link.innerHTML=workspaceLink(m);
 for(const action of document.querySelectorAll?.('.menu-list [data-learning],.menu-list [data-minutes="rebuild"]')||[])action.hidden=speechAccessState!=='ready';
 const missing=document.getElementById('missingMeeting');
 if(missing&&!m)missing.outerHTML=workspaceMissing();
 if(typeof updateSpeechReadiness==='function')updateSpeechReadiness();
}
function workspaceMissing(){
 let body='در حال دریافت جلسه…';
 if(workspacePhase==='missing')body=`<h2>این جلسه خصوصی است</h2><a class="primary" href="${esc(workspaceLogin(route()[1]))}">ورود و مشاهده جلسه</a>`;
 if(workspacePhase==='offline')body='دریافت جلسه انجام نشد. <button class="text-button" data-workspace="retry">تلاش دوباره</button>';
 if(workspacePhase==='conflict')body='<button class="secondary" data-workspace="conflict">بررسی دو نسخه</button>';
 if(workspacePhase==='ready')body='جلسه پیدا نشد. <a class="text-button" href="#meetings">بازگشت به جلسه‌ها</a>';
 return `<div class="empty" id="missingMeeting">${body}</div>`;
}
function queueWorkspaceSync(){
 if(workspaceMuted||!workspaceBase||['missing','conflict','checking'].includes(workspacePhase))return;
 clearTimeout(workspaceTimer);workspacePhase='syncing';workspaceRefresh();workspaceTimer=setTimeout(()=>syncWorkspace(),900);
}
async function syncWorkspace(initial=false){
 if(workspaceBusy)return;workspaceBusy=true;clearTimeout(workspaceTimer);workspaceMessage='';
 try{
  if(!await ensureSpeechAccess()){workspacePhase=speechAccessState==='missing'?'missing':'offline';return;}
  let remote=await speechRequest('/workspace');
  const local=workspaceProject(),merge=workspaceMerge(workspaceBase?.data||workspaceEmpty(),local,remote.data);
  if(merge.conflicts.length){workspaceConflict={remote,local,conflicts:merge.conflicts};workspacePhase='conflict';return;}
  const changed=workspaceCanonical(merge.data)!==workspaceCanonical(local);
  if(changed)workspaceApply(merge.data);
  workspaceRemember(remote);
  const outgoing=workspaceProject();
  if(workspaceCanonical(outgoing)!==workspaceCanonical(remote.data)){
   workspacePhase='syncing';workspaceRefresh();
   remote=await speechRequest('/workspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:remote.revision,data:outgoing})});
   workspaceRemember(remote);
  }
  workspacePhase='ready';
  if(changed||route()[0]==='meeting'&&!meeting(route()[1]))render();
  if(workspaceCanonical(workspaceProject())!==workspaceCanonical(workspaceBase.data))queueWorkspaceSync();
 }catch(e){workspacePhase=speechAccessState==='missing'?'missing':'offline';workspaceMessage=e.code==='workspace_conflict'?'تغییر تازه‌ای در مرورگر دیگر ثبت شد؛ «تلاش دوباره» را بزنید تا دو نسخه بررسی شوند.':e.message;}
 finally{
  workspaceBusy=false;workspaceRefresh();
  if(workspaceMessage&&workspacePhase!=='missing')toast(workspaceMessage);
 }
}
async function workspaceResolve(useLocal){
 if(!workspaceConflict)throw Error('تعارض فعالی وجود ندارد.');
 const local=workspaceProject(),remote=workspaceConflict.remote;
 // Preserve the complete local version before either explicit resolution.
 localStorage.setItem('ashvin-workspace-conflict-backup',JSON.stringify({createdAt:Date.now(),data:local,remoteRevision:remote.revision}));
 if(useLocal){
  const next=await speechRequest('/workspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:remote.revision,data:local})});workspaceRemember(next);
 }else{workspaceApply(remote.data);workspaceRemember(remote);}
 workspaceConflict=null;workspacePhase='ready';workspaceMessage='';render();
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-workspace]');if(!b)return;
 try{
  if(b.dataset.workspace==='link'){
   if(workspacePhase!=='ready'||!meeting(b.dataset.meeting))throw Error('پس از ذخیره جلسه دوباره تلاش کنید.');
   const link='https://ashvin.atiekiaee.ir/#meeting/'+encodeURIComponent(b.dataset.meeting);
   try{await navigator.clipboard.writeText(link);toast('لینک کپی شد. برای مشاهده جلسه باید وارد شوید.');}
   catch{modal('لینک جلسه',`<label class="field">برای مشاهده جلسه باید وارد شوید.<input dir="ltr" readonly value="${esc(link)}"></label>`);}
  }else if(b.dataset.workspace==='retry'){speechAccessState='unknown';await syncWorkspace(true);}
  else if(b.dataset.workspace==='conflict')modal('بررسی ویرایش هم‌زمان',`<p>تغییرات یکسانی در دو مرورگر ویرایش شده است. پیش از انتخاب، نسخه این مرورگر به‌صورت رونوشت محلی نگهداری می‌شود؛ نسخه‌های قبلی سرور نیز حفظ می‌شوند.</p><div class="form-actions"><button class="secondary" data-workspace="remote">دریافت نسخه سرور</button><button class="secondary" data-workspace="local">ثبت نسخه این مرورگر</button></div>`);
  else if(['remote','local'].includes(b.dataset.workspace)){await workspaceResolve(b.dataset.workspace==='local');document.getElementById('dialog').close();}
 }catch(e){toast(e.message);}
});
try{const saved=JSON.parse(localStorage.getItem(workspaceKey));if(saved&&Number.isInteger(saved.revision)&&workspaceGroups.every(g=>Array.isArray(saved.data?.[g])))workspaceBase=saved;}catch{}
render();syncWorkspace(true);
