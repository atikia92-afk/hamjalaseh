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
 const localPeople=new Map(state.people.map(p=>[p.id,p]));
 state.meetings=[...state.meetings.filter(m=>m.sample),...data.meetings];
 state.decisions=[...state.decisions.filter(d=>state.meetings.some(m=>m.sample&&m.id===d.meeting)),...data.decisions];
 for(const p of data.people)localPeople.set(p.id,{...localPeople.get(p.id),...p,sample:localPeople.get(p.id)?.sample||false});
 state.people=[...localPeople.values()];workspaceMuted=true;
 try{if(save()===false)throw Error('دریافت اطلاعات ذخیره نشد؛ نسخه محلی حفظ شد.');}catch(e){Object.assign(state,old);throw e;}finally{workspaceMuted=false;}
}
function workspaceRefresh(){
 const [page,id]=route(),m=meeting(id),box=document.getElementById('workspaceStatus');
 if(box)box.outerHTML=workspaceBanner(m,page);
 const role=document.getElementById('workspaceRole');if(role&&workspacePhase==='ready')role.textContent='فضای خصوصی همگام‌شده';
 const footer=document.querySelector('.footer-storage');if(footer&&workspacePhase==='ready')footer.textContent='جلسات در فضای خصوصی ذخیره می‌شوند؛ فایل‌های صوتی در مرورگر ضبط‌کننده می‌مانند.';
}
function workspaceBanner(m,page=route()[0]){
 if(m?.sample||(!m&&page!=='meetings'&&page!=='meeting'))return '';
 const labels={checking:'در حال اتصال به فضای خصوصی…',ready:'جلسات در فضای خصوصی ذخیره شدند.',syncing:'در حال ذخیره تغییرات روی سرور…',missing:'برای دسترسی به جلسات در مرورگرهای دیگر، وارد فضای خصوصی شوید.',offline:'اتصال به فضای خصوصی برقرار نشد؛ تغییرات این مرورگر محفوظ است.',conflict:'ویرایش هم‌زمان در دو مرورگر وجود دارد؛ هر دو نسخه حفظ شده‌اند.'};
 const id=m?.id||route()[1]||'',login='https://atiekiaee.ir/api/ashvin/connect'+(id?'?meeting='+encodeURIComponent(id):'');
 return `<div id="workspaceStatus" class="info-strip" role="status"><span>${esc(workspaceMessage||labels[workspacePhase])}</span><div class="form-actions">${workspacePhase==='missing'?`<a class="secondary small" href="${esc(login)}">ورود به فضای خصوصی</a>`:workspacePhase==='conflict'?'<button class="secondary small" data-workspace="conflict">بررسی دو نسخه</button>':workspacePhase==='offline'?'<button class="secondary small" data-workspace="retry">تلاش دوباره</button>':''}${m&&!m.sample?`<button class="secondary small" data-workspace="link" data-meeting="${esc(m.id)}" ${workspacePhase!=='ready'?'disabled':''}>کپی لینک ثابت جلسه</button>`:''}</div></div>`;
}
function workspaceMissing(){return `<div class="empty"><h2>باز کردن جلسه از فضای خصوصی</h2><p>اطلاعات این جلسه را از سرور دریافت می‌کنیم. اگر برای اولین بار از این مرورگر استفاده می‌کنید، ورود به فضای خصوصی لازم است.</p></div>`;}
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
  if(workspaceCanonical(merge.data)!==workspaceCanonical(local))workspaceApply(merge.data);
  workspaceRemember(remote);
  const outgoing=workspaceProject();
  if(workspaceCanonical(outgoing)!==workspaceCanonical(remote.data)){
   workspacePhase='syncing';workspaceRefresh();
   remote=await speechRequest('/workspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:remote.revision,data:outgoing})});
   workspaceRemember(remote);
  }
  workspacePhase='ready';
  if(initial||!meeting(route()[1])&&route()[0]==='meeting')render();
  if(workspaceCanonical(workspaceProject())!==workspaceCanonical(workspaceBase.data))queueWorkspaceSync();
 }catch(e){workspacePhase='offline';workspaceMessage=e.code==='workspace_conflict'?'تغییر تازه‌ای در مرورگر دیگر ثبت شد؛ «تلاش دوباره» را بزنید تا دو نسخه بررسی شوند.':e.message;}
 finally{workspaceBusy=false;workspaceRefresh();}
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
   await syncWorkspace();if(workspacePhase!=='ready')throw Error('ابتدا منتظر ثبت اطلاعات روی سرور بمانید.');
   const link='https://ashvin.atiekiaee.ir/#meeting/'+encodeURIComponent(b.dataset.meeting);
   try{await navigator.clipboard.writeText(link);toast('لینک ثابت کپی شد؛ برای بازکردن در مرورگر تازه، ورود به فضای خصوصی لازم است.');}
   catch{modal('لینک ثابت جلسه',`<p>این لینک با ورود به فضای خصوصی شما در مرورگرهای دیگر باز می‌شود.</p><input class="field" dir="ltr" readonly value="${esc(link)}">`);}
  }else if(b.dataset.workspace==='retry'){speechAccessState='unknown';await syncWorkspace(true);}
  else if(b.dataset.workspace==='conflict')modal('بررسی ویرایش هم‌زمان',`<p>تغییرات یکسانی در دو مرورگر ویرایش شده است. پیش از انتخاب، نسخه این مرورگر به‌صورت رونوشت محلی نگهداری می‌شود؛ نسخه‌های قبلی سرور نیز حفظ می‌شوند.</p><div class="form-actions"><button class="secondary" data-workspace="remote">دریافت نسخه سرور</button><button class="secondary" data-workspace="local">ثبت نسخه این مرورگر</button></div>`);
  else if(['remote','local'].includes(b.dataset.workspace)){await workspaceResolve(b.dataset.workspace==='local');document.getElementById('dialog').close();}
 }catch(e){toast(e.message);}
});
try{const saved=JSON.parse(localStorage.getItem(workspaceKey));if(saved&&Number.isInteger(saved.revision)&&workspaceGroups.every(g=>Array.isArray(saved.data?.[g])))workspaceBase=saved;}catch{}
render();syncWorkspace(true);
