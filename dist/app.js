'use strict';
const $ = (s, r = document) => r.querySelector(s);
const icons = {
 upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
 edit:'<path d="M13 6l5 5M4 15 15 4a3.5 3.5 0 0 1 5 5L9 20l-6 1 1-6Z"/>',
 more:'<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
 arrow:'<path d="M20 12H4m6-6-6 6 6 6"/>',
 dashboard:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
 meetings:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 15h3M8 18h6"/>',
 check:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m7 12 3 3 7-7"/>',
 people:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v1"/>',
 mic:'<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
 plus:'<path d="M12 5v14M5 12h14"/>', clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>', close:'<path d="m6 6 12 12M6 18 18 6"/>',
 back:'<path d="m9 5 7 7-7 7"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
 link:'<path d="m10 13 4-4M9 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M15 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
 stop:'<rect x="5" y="5" width="14" height="14" rx="2"/>',done:'<path d="m5 12 4 4L19 6"/>',
 doc:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h6"/>',
 flag:'<path d="M4 22V3m0 0c6-5 10 5 16 0v11c-6 5-10-5-16 0"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.doc}</svg>`;
function hydrateIcons(){document.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon));}
const fa = n => Number(n).toLocaleString('fa-IR');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => crypto.randomUUID();
const dateText = (d, options = {}) => new Intl.DateTimeFormat('fa-IR', {timeZone:'Asia/Tehran',day:'numeric',month:'long',...options}).format(new Date(d));
const todayISO = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const STORE = 'hamjalaseh-v1';
// Remove the starter content from existing browser profiles too. A local
// recording on a starter card must stay recoverable with its original metadata.
function retireExamples(data){
 const retired=new Set(data.meetings.filter(m=>
  (m.sample===true&&/^m[1-4]$/.test(m.id))||
  (m.chain==='growth'&&m.parent==='m3'&&m.title==='جلسه ادامه · آزمون نمونه'&&!m.minutesDraft&&!m.recordings.length)
 ).map(m=>m.id));
 if(!retired.size)return false;
 const examples=data.meetings.filter(m=>retired.has(m.id));
 if(examples.some(m=>m.recordings.length)){
  try{
   const key='ashvin-starter-archive-v1';
   if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({
    meetings:examples,decisions:data.decisions.filter(d=>retired.has(d.meeting)),people:data.people
   }));
  }catch{return false;}
 }
 data.meetings=data.meetings.filter(m=>!retired.has(m.id));
 data.decisions=data.decisions.filter(d=>!retired.has(d.meeting));
 const referenced=new Set(data.decisions.map(d=>d.owner));
 for(const m of data.meetings){
  if(retired.has(m.parent))m.parent=null;
  m.people.forEach(id=>referenced.add(id));
  m.transcript.forEach(t=>referenced.add(t.speaker));
  m.recordings.forEach(r=>Object.values(r.speakerMap||{}).forEach(id=>referenced.add(id)));
 }
 data.people=data.people.filter(p=>!/^p[1-4]$/.test(p.id)||p.sample||referenced.has(p.id));
 return true;
}
const emptyState=()=>({people:[],meetings:[],decisions:[]});
let state;
try{state=JSON.parse(localStorage.getItem(STORE));}catch{}
if(!['meetings','decisions','people'].every(key=>Array.isArray(state?.[key])))state=emptyState();
function save(){
 try{
  localStorage.setItem(STORE,JSON.stringify(state));
  if(typeof queueWorkspaceSync==='function')queueWorkspaceSync();
  return true;
 }catch{toast('فضای ذخیره کافی نیست. از جلسه خروجی بگیرید.');return false;}
}
const originalHost=state.people.find(p=>p.id==='p1'&&p.name==='آتیه کیایی');
if(originalHost)originalHost.name='عطیه کیایی';
const person = id => state.people.find(p => p.id === id);
const meeting = id => state.meetings.find(m => m.id === id);
const nameOf = id => person(id)?.name || 'تعیین نشده';
const isLate = d => !d.done && d.due && d.due < todayISO();
const badge = status => `<span class="badge ${status}">${{draft:'پیش‌نویس',closed:'بسته‌شده',open:'باز',late:'معوق',done:'انجام‌شده'}[status]||''}</span>`;
const avatar = p => `<span class="avatar" style="background:${/^#[0-9a-f]{6}$/i.test(p?.color || '') ? p.color : '#e7eeef'}">${esc(p?.name?.[0] || '؟')}</span>`;
let toastTimer;
function toast(message){$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),4500);}
let filter='all', search='', tab='minutes', activeRecorder=null, pendingRecording=false, recordingTimer=null, audioUrls=[];
if(retireExamples(state)||originalHost)save();
const titles={dashboard:'نمای کلی',meetings:'جلسه‌ها',decisions:'مصوبات و پیگیری‌ها',people:'افراد',upload:'بارگذاری صدا'};
function meetingMeta(m){
 const recording=minutesRecording(m);
 const seconds=recording?.processing.result.segments.reduce((n,x)=>Math.max(n,Number(x.end)||0),0)||0;
 const duration=m.duration||Math.ceil(seconds/60);
 const speakers=recording?.processing.result.speakerCount;
 const who=m.people.length?fa(m.people.length)+' نفر':speakers?fa(speakers)+' گوینده':'';
 return [duration&&fa(duration)+' دقیقه',who,m.parent&&'ادامه جلسه قبل'].filter(Boolean).join(' · ');
}
const newestFirst=(a,b)=>b.date.localeCompare(a.date);
function meetingCard(m){
 const date=new Date(m.date),open=relatedOpen(m).length;
 return `<a class="meeting-card" href="#meeting/${m.id}">
  <div class="calendar-tile">${dateText(date,{month:undefined})}<small>${dateText(date,{day:undefined})}</small></div>
  <div class="meeting-info"><h3>${esc(m.title)}</h3><div class="meeting-meta">${meetingMeta(m)}</div></div>
  <div class="meeting-end">${badge(m.status)}${open?`<span class="card-count">${fa(open)} پیگیری باز</span>`:''}</div>
 </a>`;
}
function heading(title,description='',action=''){
 return `<div class="page-heading"><div><h1>${title}</h1>${description?`<p>${description}</p>`:''}</div>${action}</div>`;
}
function meetingActions(){
 return `<div class="meeting-actions"><button class="primary" data-action="new-meeting">${icon('plus')} جلسه جدید</button><a class="secondary" href="#upload">${icon('upload')} بارگذاری صدا</a></div>`;
}
function dashboard(){
 const meetings=state.meetings.slice().sort(newestFirst);
 const open=state.decisions.filter(d=>!d.done).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
 const wave=[7,12,17,23,14,10,17,35,56,32,18,25,49,80,63,31,15,26,60,101,132,92,65,77,48,24,14,30,53,35,20,39,57,26,13,8,18,26,15,10,6];
 const recent=meetings.length?`<div class="overview-grid">
  <section><div class="section-heading"><h2>جلسه‌های اخیر</h2><a href="#meetings">همه جلسه‌ها ${icon('arrow')}</a></div>
   <div class="meeting-list">${meetings.slice(0,5).map(meetingCard).join('')}</div>
  </section>
  <section><div class="section-heading"><h2>پیگیری‌های باز</h2>${state.decisions.length?`<a href="#decisions">همه پیگیری‌ها ${icon('arrow')}</a>`:''}</div>
   ${open.length?`<div class="panel pending">${open.slice(0,4).map(d=>decisionRow(d,true)).join('')}</div>`:'<div class="empty">پیگیری بازی ندارید.</div>'}
  </section></div>`:'';
 return `<div class="page-heading"><h1>نمای کلی</h1><time class="today">${dateText(new Date(),{weekday:'long',year:'numeric'})}</time></div>
  <section class="meeting-hero">
   <div class="hero-wave" aria-hidden="true">${wave.map(h=>`<i style="height:${h}px"></i>`).join('')}</div>
   <h2>از گفت‌وگو تا صورت‌جلسه</h2>
   <p>جلسه را ضبط کنید یا فایل صوتی را بارگذاری کنید.<br>اشوین متن، خلاصه و پیگیری‌ها را آماده می‌کند.</p>
   ${meetingActions()}
  </section>${recent}`;
}
function filters(items,placeholder){
 return `<div class="filters"><div class="tabs" role="group" aria-label="فیلتر وضعیت">${items.map(([id,label])=>`<button aria-pressed="${filter===id}" class="${filter===id?'active':''}" data-filter="${id}">${label}</button>`).join('')}</div>
 <label class="search">${icon('search')}<input type="search" id="searchInput" value="${esc(search)}" placeholder="${placeholder}" aria-label="${placeholder}"></label></div>`;
}
function matchesSearch(text){return normalizeMinutesText(text).toLowerCase().includes(normalizeMinutesText(search).toLowerCase());}
function meetingResults(){
 const list=state.meetings.filter(m=>(filter==='all'||(filter==='open'?m.status!=='closed':m.status===filter))&&matchesSearch(m.title)).sort(newestFirst);
 return list.map(meetingCard).join('')||'<div class="empty">جلسه‌ای با این مشخصات پیدا نشد.</div>';
}
function meetingsPage(){
 return heading('جلسه‌ها','',meetingActions())+(state.meetings.length?
 `${filters([['all','همه'],['open','باز'],['closed','بسته‌شده']],'جست‌وجوی جلسه')}<div class="meeting-list" id="results">${meetingResults()}</div>`:
 '<div class="empty">هنوز جلسه‌ای ثبت نشده است.</div>');
}
function decisionRow(d,compact=false){
 const m=meeting(d.meeting);
 const meta=[d.owner?esc(nameOf(d.owner)):'',d.due?dateText(d.due+'T12:00:00Z'):'',m&&route()[0]!=='meeting'?`<a href="#meeting/${m.id}">${esc(m.title)}</a>`:''].filter(Boolean);
 return `<div class="decision-row">
 <button class="decision-check ${d.done?'done':''}" data-action="toggle-decision" data-id="${d.id}" aria-label="${d.done?'بازگشایی':'ثبت انجام'} ${esc(d.text)}" aria-pressed="${d.done}">${d.done?icon('done'):''}</button>
 <div class="decision-body"><h3>${esc(d.text)}</h3>${meta.length?`<div class="meeting-meta">${meta.join(' · ')}</div>`:''}</div>
 ${d.done?badge('done'):isLate(d)?badge('late'):''}
 ${compact?'':`<button class="icon-button" data-action="edit-decision" data-id="${d.id}" title="ویرایش" aria-label="ویرایش مصوبه">${icon('edit')}</button>`}
 </div>`;
}
function decisionResults(){
 const list=state.decisions.filter(d=>(filter==='all'||filter==='open'&&!d.done||filter==='done'&&d.done||filter==='late'&&isLate(d))&&matchesSearch(`${d.text} ${nameOf(d.owner)} ${meeting(d.meeting)?.title||''}`));
 return list.map(d=>decisionRow(d)).join('')||'<div class="empty">موردی پیدا نشد.</div>';
}
function decisionsPage(){
 const add=state.meetings.some(m=>m.status!=='closed')?`<button class="primary" data-action="add-decision">${icon('plus')} ثبت مصوبه</button>`:'';
 return heading('مصوبات و پیگیری‌ها','',add)+(state.decisions.length?
 `${filters([['all','همه'],['open','در جریان'],['late','معوق'],['done','انجام‌شده']],'جست‌وجوی مصوبه یا مسئول')}<div class="decision-list" id="results">${decisionResults()}</div>`:
 `<div class="empty">${add?'هنوز مصوبه‌ای ثبت نشده است.':'برای ثبت مصوبه به یک جلسه باز نیاز دارید.'}</div>`);
}
function peoplePage(){
 const cards=state.people.map(p=>{
  const list=state.meetings.filter(m=>m.people.includes(p.id)).sort(newestFirst);
  return `<article class="person-card"><div class="person-top">${avatar(p)}<div><h3>${esc(p.name)}</h3><p>${esc(p.role)}</p></div></div>
  ${list.length?`<div class="person-meetings"><span>${fa(list.length)} جلسه</span><a href="#meeting/${list[0].id}">${esc(list[0].title)} ${icon('arrow')}</a></div>`:''}
  ${p.sample?`<button class="text-button" data-action="person-sample" data-id="${p.id}">مدیریت صدای ذخیره‌شده</button>`:''}</article>`;
 }).join('');
 return heading('افراد','',`<button class="primary" data-action="add-person">${icon('plus')} افزودن فرد</button>`)+(cards?`<div class="person-grid">${cards}</div>`:'<div class="empty">نام حاضران را می‌توانید هنگام بررسی گفت‌وگوها هم اضافه کنید.</div>');
}
function sameChain(m){return state.meetings.filter(x=>x.chain===m.chain).sort((a,b)=>a.date.localeCompare(b.date));}
function relatedOpen(m){const ids=new Set(sameChain(m).map(x=>x.id));return state.decisions.filter(d=>ids.has(d.meeting)&&!d.done);}
function meetingMenu(m){
 const canClose=m.status==='closed'||m.minutes.trim()||m.minutesDraft;
 return `<details class="more">
  <summary class="secondary small" aria-label="گزینه‌های جلسه">${icon('more')} بیشتر</summary>
  <div class="menu-list">
   <button data-action="continue" data-id="${m.id}">ادامه در جلسه جدید</button>
   <span id="meetingLink"></span>
   ${minutesReviewTools(m)}
   ${m.transcript.length||state.decisions.some(d=>d.meeting===m.id)?`<button data-action="export-meeting" data-id="${m.id}">دانلود متن کامل جلسه</button>`:''}
   ${canClose?`<button data-action="toggle-closed" data-id="${m.id}">${m.status==='closed'?'بازگشایی صورت‌جلسه':'تأیید و بستن جلسه'}</button>`:''}
  </div></details>`;
}
function speakerReviewButton(m){
 if(m.status==='closed'||typeof reviewSpeech!=='function')return '';
 const records=m.recordings.filter(r=>r.processing?.result?.segments?.length);
 return records.map((r,i)=>`<button class="secondary small" data-speech="review" data-meeting="${m.id}" data-record="${r.id}">${icon('people')} ${Object.values(r.speakerMap||{}).some(Boolean)?'ویرایش گوینده‌ها':'تعیین گوینده‌ها'}${records.length>1?' · فایل '+fa(i+1):''}</button>`).join('');
}
function detailPage(m){
 if(!m)return typeof workspaceMissing==='function'?workspaceMissing():'<div class="empty">در حال دریافت جلسه…</div>';
 const open=relatedOpen(m).length,related=sameChain(m).length>1;
 const tabs=[['minutes','صورت‌جلسه'],['transcript','گفت‌وگوها'],['decisions',`پیگیری‌ها${open?' · '+fa(open):''}`],['audio','ضبط و صدا']];
 if(related)tabs.push(['chain','جلسه‌های مرتبط']);
 const meta=[dateText(m.date,{year:'numeric'}),meetingMeta(m)].filter(Boolean).join(' · ');
 const panel=detailContent(m);
 return `<div class="page-heading detail-heading">
  <div class="detail-title"><a class="back" href="#meetings" aria-label="بازگشت به جلسه‌ها">${icon('back')}</a>
   <div><h1>${esc(m.title)}</h1><p>${meta} ${badge(m.status)}</p></div>
  </div>
  <div class="detail-actions">
   <span id="reportDownload">${reportDownload(m)}</span>
   <div id="meetingOptions">${meetingMenu(m)}</div>
  </div>
 </div><div id="audioRecovery" hidden></div>${minutesWorkflowBanner(m)}
 <div class="detail-layout">
  <section class="panel meeting-sheet">
   <div class="detail-tabs" role="group" aria-label="بخش‌های جلسه">${tabs.map(([id,label])=>`<button data-tab="${id}" aria-pressed="${tab===id}" class="${tab===id?'active':''}">${label}</button>`).join('')}</div>
   ${panel}
  </section>
  ${m.people.length?`<aside class="panel members"><h3>حاضران</h3>${m.people.map(id=>`<div class="member">${avatar(person(id))}<span>${esc(nameOf(id))}</span></div>`).join('')}</aside>`:''}
 </div>`;
}
function reportDownload(m){
 return m.minutesDraft||m.minutes.trim()?`<button class="primary small" data-minutes="export" data-meeting="${m.id}">${icon('download')} دریافت صورت‌جلسه</button>`:'';
}
function manualMinutes(m){
 if(m.status==='closed')return `<div class="minutes-body">${esc(m.minutes)}</div>`;
 return `<label class="minutes-label" for="minutesEditor">متن صورت‌جلسه</label>
  <textarea id="minutesEditor" class="minutes-editor" maxlength="180000" placeholder="خلاصه جلسه و تصمیم‌ها را بنویسید…">${esc(m.minutes)}</textarea>
  <div class="form-actions"><button class="primary small" data-action="save-minutes" data-id="${m.id}">ذخیره پیش‌نویس</button></div>`;
}
function detailContent(m){
 if(tab==='minutes'){
  const report=minutesPanel(m);
  if(report)return report;
  return manualMinutes(m);
 }
 if(tab==='transcript'){
  const editable=m.status!=='closed';
  const actions=editable?`<div class="transcript-actions">${speakerReviewButton(m)}<button class="text-button" data-action="add-transcript" data-id="${m.id}">${icon('plus')} افزودن گفت‌وگو</button></div>`:'';
  return actions+(m.transcript.map(t=>`<article class="transcript-item"><div class="transcript-heading">
   ${avatar(person(t.speaker))}
   ${!editable?`<strong>${esc(nameOf(t.speaker))}</strong>`:`<select data-speaker="${t.id}" aria-label="انتخاب گوینده بخش ${esc(t.time)}">
    <option value="">${t.anonymousSpeaker?'گوینده '+esc(t.anonymousSpeaker):'گوینده نامشخص'}</option>
    ${state.people.map(p=>`<option value="${p.id}" ${t.speaker===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}
    ${typeof showMeetingPersonForm==='function'?'<option value="__new__">＋ معرفی فرد جدید</option>':''}
   </select>`}
   <time>${esc(t.time)}</time></div><p>${esc(t.text)}</p></article>`).join('')||'<div class="empty">هنوز گفت‌وگویی ثبت نشده است.</div>');
 }
 if(tab==='decisions'){
  const done=state.decisions.filter(d=>d.meeting===m.id&&d.done);
  const title=sameChain(m).length>1?'پیگیری‌های باز جلسات مرتبط':'پیگیری‌های باز';
  return `<div class="section-heading"><h2>${title}</h2>${m.status!=='closed'?`<button class="secondary small" data-action="add-decision" data-id="${m.id}">${icon('plus')} ثبت مصوبه</button>`:''}</div>
   <div class="decision-list">${relatedOpen(m).map(d=>decisionRow(d)).join('')||'<div class="empty">پیگیری بازی ندارید.</div>'}</div>
   ${done.length?`<h3 class="spacer">انجام‌شده</h3><div class="decision-list spacer">${done.map(d=>decisionRow(d)).join('')}</div>`:''}`;
 }
 if(tab==='chain')return `<div class="chain-list">${sameChain(m).map(x=>`<a href="#meeting/${x.id}" class="chain-card ${x.id===m.id?'current':''}"><div><strong>${esc(x.title)}</strong><p class="faint">${dateText(x.date)} ${x.id===m.id?'· جلسه فعلی':''}</p></div>${badge(x.status)}</a>`).join('')}</div>`;
 const canUpload=typeof showMeetingUpload==='function';
 return `${m.status!=='closed'?`<div class="record-box">
  <div id="recordStatus" class="record-status ${activeRecorder?'recording':''}">${activeRecorder?'در حال ضبط…':'ضبط از میکروفون'}</div>
  <p class="record-note">هنگام ضبط، این صفحه را باز نگه دارید. فایل صوتی در همین مرورگر می‌ماند.</p>
  <div class="record-controls">${activeRecorder?`<button class="primary" data-action="stop-record">${icon('stop')} پایان ضبط</button>`:`<button class="primary" data-action="start-record" data-id="${m.id}">${icon('mic')} شروع ضبط</button>
  ${canUpload?`<button class="secondary" data-speech="upload" data-meeting="${m.id}">${icon('upload')} افزودن فایل صوتی</button>`:processingBanner(m)}`}</div>
 </div>`:''}
 ${m.recordings.length?'<h3>فایل‌های صوتی</h3><div id="audioList"><p class="muted">در حال دریافت…</p></div>':m.status==='closed'?'<div class="empty">فایل صوتی ثبت نشده است.</div>':''}`;
}
function route(){return (location.hash.slice(1)||'dashboard').split('/');}
function render(){
 syncSpeechAccessUI();
 const [page,id]=route(),current=page==='meeting'||page==='upload'?'meetings':page;
 document.querySelectorAll('[data-nav]').forEach(a=>{
  a.classList.toggle('active',a.dataset.nav===current);
  if(a.dataset.nav===current)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
 });
 document.title=(page==='meeting'?meeting(id)?.title||'جلسه':titles[page]||titles.dashboard)+' | اشوین';
 $('#main').innerHTML=page==='meeting'?detailPage(meeting(id)):page==='meetings'?meetingsPage():page==='decisions'?decisionsPage():page==='people'?peoplePage():['upload','processing','admin'].includes(page)?realMeetingUploadPage():dashboard();
 if(typeof workspaceRefresh==='function')workspaceRefresh();
 hydrateIcons();
 if(page==='meeting'&&typeof resumeMeetingWorkflows==='function')resumeMeetingWorkflows(meeting(id));
 if(page==='meeting'&&tab==='audio'&&meeting(id))loadAudio(meeting(id));
 if(page==='meeting'&&meeting(id))showAudioRecovery(meeting(id));
}
document.addEventListener('click',e=>{
 for(const item of document.querySelectorAll('.more[open]')){
  if(!item.contains(e.target)||e.target.closest('button,a'))item.open=false;
 }
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape')for(const item of document.querySelectorAll('.more[open]')){item.open=false;item.querySelector('summary').focus();}
});
window.addEventListener('hashchange',()=>{filter='all';search='';tab=initialAudioMeeting===route()[1]?'audio':'minutes';initialAudioMeeting=null;if(activeRecorder){stopRecording();}render();window.scrollTo(0,0);});
function modal(title,html){$('#dialogContent').innerHTML=`<div class="dialog-header"><h2>${title}</h2><button class="icon-button" data-action="close-dialog" aria-label="بستن پنجره">${icon('close')}</button></div><div class="dialog-body">${html}</div>`;if(!$('#dialog').open)$('#dialog').showModal();}
function formActions(label){return `<div class="form-actions"><button type="button" class="secondary small" data-action="close-dialog">انصراف</button><button class="primary small" type="submit">${label}</button></div>`;}
function showNewMeeting(parentId){const parent=meeting(parentId);modal(parent?'ادامه در جلسه جدید':'جلسه جدید',`<p>${parent?'پیگیری‌های باز جلسه قبل در جلسه جدید نمایش داده می‌شوند.':'بعد از ساخت جلسه می‌توانید ضبط را شروع کنید.'}</p><form id="newMeetingForm" data-parent="${parent?.id||''}"><label class="field">عنوان جلسه<input name="title" maxlength="140" required placeholder="مثلاً: بررسی برنامه هفتگی" value="${esc(parent?parent.title.replace(/ · جلسه.+$/,'')+' · ادامه':'')}"></label><label class="field">دستور جلسه<textarea name="agenda" maxlength="20000" placeholder="در این جلسه درباره چه موضوع‌هایی گفت‌وگو می‌کنید؟"></textarea></label>${state.people.length?'<span class="faint">حاضران جلسه</span>':''}${state.people.map(p=>`<label class="checkbox-label"><input type="checkbox" name="people" value="${p.id}" ${!parent||parent.people.includes(p.id)?'checked':''}>${esc(p.name)} · ${esc(p.role)}</label>`).join('')}${formActions('ایجاد جلسه')}</form>`);}
function showDecision(id,meetingId){const d=state.decisions.find(x=>x.id===id);const available=state.meetings.filter(m=>m.status!=='closed'||m.id===d?.meeting);if(!available.length){toast('ابتدا یک جلسه باز ایجاد کنید.');return;}modal(d?'ویرایش مصوبه':'ثبت یک مصوبه',`<form id="decisionForm" data-id="${d?.id||''}"><label class="field">متن مصوبه<input name="text" maxlength="12000" required value="${esc(d?.text||'')}" placeholder="چه کاری باید انجام شود؟"></label><label class="field">جلسه<select name="meeting" ${d?'disabled':''}>${available.map(m=>`<option value="${m.id}" ${(d?.meeting||meetingId)===m.id?'selected':''}>${esc(m.title)}</option>`).join('')}</select></label><div class="form-grid"><label class="field">مسئول اجرا<select name="owner"><option value="">تعیین نشده</option>${state.people.map(p=>`<option value="${p.id}" ${d?.owner===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label><label class="field">مهلت (میلادی)<input type="date" name="due" value="${esc(d?.due||'')}"></label></div><p class="faint">مهلت در فهرست مصوبات با تاریخ شمسی نمایش داده می‌شود.</p>${formActions('ذخیره مصوبه')}</form>`);}
function audioConsent(id){
 if(typeof ashvinAudioModuleUnavailable!=='undefined'&&ashvinAudioModuleUnavailable)return `<p class="faint">${esc(speechReadiness())}</p>`;
 if(speechAccessState!=='ready'||!speechStatus?.configured){
  const login=speechAccessState==='missing'&&typeof workspaceLogin==='function'?` <a class="text-button" href="${esc(workspaceLogin(id))}">ورود برای تهیه خودکار صورت‌جلسه</a>`:'';
  return `<p class="faint">فقط صدا در این مرورگر ذخیره می‌شود.${login}</p>`;
 }
 return `<label class="checkbox-label"><input type="checkbox" name="autoMinutes" checked><span>با رضایت حاضران، صدا به Speechmatics و متن به ${textAnalysisProviderLabel()} فرستاده شود تا صورت‌جلسه خودکار تهیه شود.</span></label>`;
}
function meetingApproval(m){
 if(activeRecorder){toast('ابتدا ضبط را پایان دهید.');return;}
 if(m.status==='closed'){
  m.status='draft';save();render();toast('صورت‌جلسه برای ویرایش باز شد.');return;
 }
 if(!m.minutes.trim()&&!m.minutesDraft){toast('ابتدا صورت‌جلسه را تکمیل کنید.');return;}
 if(!hasEditedReport(m)&&m.minutesDraft&&(m.minutesDraft.textRevision||0)!==minutesRevision(minutesRecording(m))){
  toast('متن تغییر کرده است. ابتدا صورت‌جلسه را بازسازی کنید.');return;
 }
 modal('تأیید صورت‌جلسه',`<p>صورت‌جلسه «${esc(m.title)}» نهایی می‌شود. پیگیری‌های باز را همچنان می‌توانید ویرایش کنید.</p>${m.minutesDraft&&m.minutes.trim()&&!m.minutesLearningBaseline?'<p>گزارش خودکار تأیید می‌شود. یادداشت‌های جلسه جداگانه باقی می‌مانند.</p>':''}
 <form id="closeMeetingForm" data-id="${m.id}"><label class="checkbox-label"><input type="checkbox" required>متن و مصوبات را بررسی کرده‌ام.</label>${formActions('تأیید و بستن')}</form>`);
}
document.addEventListener('click',async e=>{const el=e.target.closest('[data-action],[data-filter],[data-tab]');if(!el)return;
 if(el.hasAttribute('data-filter')){filter=el.dataset.filter;render();return;}
 if(el.hasAttribute('data-tab')){const editor=$('#minutesEditor');if(editor){const m=meeting(route()[1]);if(m&&m.minutes!==editor.value){m.minutes=editor.value;save();}}tab=el.dataset.tab;render();return;}
 const {action,id}=el.dataset;const m=meeting(id||route()[1]);
 switch(action){
 case 'close-dialog':$('#dialog').close();break;
 case 'new-meeting':showNewMeeting();break;
 case 'continue':showNewMeeting(id);break;
 case 'save-minutes':if(m&&m.status!=='closed'){m.minutes=$('#minutesEditor').value;m.status='draft';if(save()){render();toast('پیش‌نویس ذخیره شد.');}}break;
 case 'toggle-closed':if(m)meetingApproval(m);break;
 case 'toggle-decision':{const d=state.decisions.find(d=>d.id===id);if(d){d.done=!d.done;save();render();toast(d.done?'انجام مصوبه ثبت شد.':'مصوبه دوباره در جریان قرار گرفت.');}break;}
 case 'add-decision':showDecision(null,id);break;
 case 'edit-decision':showDecision(id);break;
 case 'add-person':modal('معرفی فرد جدید',`<form id="personForm"><label class="field">نام و نام خانوادگی<input name="name" maxlength="80" required placeholder="نام فرد"></label><label class="field">نقش در تیم<input name="role" maxlength="80" placeholder="اختیاری"></label>${formActions('افزودن فرد')}</form>`);break;
 case 'person-sample':showPersonSample(id);break;
 case 'remove-sample':try{await dbDelete('sample-'+id);person(id).sample=false;save();$('#dialog').close();render();toast('نمونه صدا حذف شد.');}catch{toast('حذف نمونه صدا انجام نشد.');}break;
 case 'add-transcript':if(m?.status!=='closed')modal('ثبت بخشی از گفت‌وگو',`<form id="transcriptForm" data-id="${m.id}"><div class="form-grid"><label class="field">گوینده<select name="speaker"><option value="">نامشخص</option>${state.people.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><label class="field">زمان در فایل (دقیقه:ثانیه)<input name="time" dir="ltr" placeholder="00:00" pattern="[0-9]{1,3}:[0-5][0-9]" required></label></div><label class="field">متن گفت‌وگو<textarea name="text" maxlength="10000" required></textarea></label>${formActions('ثبت گفت‌وگو')}</form>`);break;
 case 'start-record':if(!activeRecorder&&!pendingRecording&&m?.status!=='closed')modal('ضبط از میکروفون',`<form id="recordConsentForm" data-id="${m.id}"><label class="checkbox-label"><input type="checkbox" required>حاضران با ضبط جلسه موافق‌اند.</label>${audioConsent(m.id)}${formActions('شروع ضبط')}</form>`);break;
 case 'stop-record':stopRecording();break;
 case 'restore-record':if(m)await restoreRecording(m,el.dataset.record,el);break;
 case 'export-meeting':exportMeeting(m);break;
 }
});
document.addEventListener('input',e=>{if(e.target.id==='searchInput'){search=e.target.value;const page=route()[0];$('#results').innerHTML=page==='meetings'?meetingResults():decisionResults();}});
document.addEventListener('change',e=>{if(e.target.dataset.speaker){const m=meeting(route()[1]);const t=m?.transcript.find(t=>t.id===e.target.dataset.speaker);if(t&&m.status!=='closed'){if(e.target.value==='__new__'){e.target.value=t.speaker||'';showMeetingPersonForm(m,t.id);return;}t.speaker=e.target.value||null;if(t.sourceJobId&&t.anonymousSpeaker)for(const segment of m.transcript)if(segment.sourceJobId===t.sourceJobId&&segment.anonymousSpeaker===t.anonymousSpeaker)segment.speaker=t.speaker;if(t.sourceJobId&&t.anonymousSpeaker){const r=m.recordings.find(r=>r.processing?.id===t.sourceJobId);if(r){r.speakerMap||={};r.speakerMap[t.anonymousSpeaker]=t.speaker;}}if(t.speaker&&!m.people.includes(t.speaker))m.people.push(t.speaker);save();toast('گوینده با تأیید شما ثبت شد.');render();}}});
document.addEventListener('submit',async e=>{if(!e.target.matches('#dialog form'))return;e.preventDefault();const form=e.target;const fd=new FormData(form);const value=n=>String(fd.get(n)||'').trim();
 switch(form.id){
 case 'newMeetingForm':{if(!value('title')){toast('عنوان جلسه را بنویسید.');return;}const parent=meeting(form.dataset.parent);const id=uid();const m={id,title:value('title'),date:new Date().toISOString(),duration:0,status:'open',chain:parent?.chain||uid(),parent:parent?.id||null,people:fd.getAll('people'),sample:false,minutes:value('agenda')?'دستور جلسه\n'+value('agenda'):'',transcript:[],recordings:[]};state.meetings.unshift(m);if(!save()){state.meetings.shift();return;}$('#dialog').close();initialAudioMeeting=id;location.hash='meeting/'+id;break;}
 case 'decisionForm':{const d=state.decisions.find(x=>x.id===form.dataset.id);if(!value('text')||(value('owner')&&!person(value('owner'))))return;const target=d?.meeting||value('meeting');const source=meeting(target);if(!source)return;const data={text:value('text'),owner:value('owner')||null,due:value('due')};if(d)Object.assign(d,data);else state.decisions.push({id:uid(),meeting:target,...data,done:false});save();$('#dialog').close();render();toast('مصوبه ذخیره شد.');break;}
 case 'personForm':{if(!value('name'))return;if(state.people.some(p=>normalizeMinutesText(p.name)===normalizeMinutesText(value('name')))){toast('این نام قبلاً ثبت شده است.');return;}state.people.push({id:uid(),name:value('name'),role:value('role')||'حاضر جلسه',color:['#e8edf6','#e7eee8','#f3e9e3','#ede9f4'][state.people.length%4],sample:false});save();$('#dialog').close();render();toast('فرد جدید معرفی شد.');break;}
 case 'transcriptForm':{const m=meeting(form.dataset.id);if(!m||m.status==='closed'||!value('text'))return;m.transcript.push({id:uid(),speaker:value('speaker')||null,time:value('time'),text:value('text')});if(value('speaker')&&!m.people.includes(value('speaker')))m.people.push(value('speaker'));save();$('#dialog').close();render();toast('گفت‌وگو ثبت شد.');break;}
 case 'closeMeetingForm':{const m=meeting(form.dataset.id);if(m){m.status='closed';m.closedAt=new Date().toISOString();save();$('#dialog').close();render();toast('صورت‌جلسه تأیید و بسته شد.');}break;}
 case 'recordConsentForm':$('#dialog').close();await startRecording(form.dataset.id,fd.get('autoMinutes')==='on');break;
 case 'sampleForm':{const file=fd.get('sample');if(!(file instanceof File)||!file.size){toast('یک فایل صوتی انتخاب کنید.');return;}if(file.size>15*1024*1024){toast('حجم نمونه باید کمتر از ۱۵ مگابایت باشد.');return;}const p=person(form.dataset.id);if(!p)return;try{await dbPut('sample-'+p.id,file);p.sample=true;save();$('#dialog').close();render();toast('نمونه صدا برای مرور محلی ذخیره شد.');}catch{toast('مرورگر اجازه ذخیره صدا را نداد.');}break;}
 }
});
// Audio stays in IndexedDB until the user explicitly confirms a transcription upload. Local person samples are never uploaded.
let dbPromise;
function getDb(){if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{const req=indexedDB.open('hamjalaseh-audio',1);req.onupgradeneeded=()=>req.result.createObjectStore('audio');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});return dbPromise;}
async function dbPut(key,blob){const db=await getDb();return new Promise((resolve,reject)=>{const tx=db.transaction('audio','readwrite');tx.objectStore('audio').put(blob,key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
async function dbGet(key){const db=await getDb();return new Promise((resolve,reject)=>{const req=db.transaction('audio').objectStore('audio').get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function dbDelete(key){const db=await getDb();return new Promise((resolve,reject)=>{const tx=db.transaction('audio','readwrite');tx.objectStore('audio').delete(key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});}
function revokeAudio(){audioUrls.forEach(url=>URL.revokeObjectURL(url));audioUrls=[];}
function blobUrl(blob){const url=URL.createObjectURL(blob);audioUrls.push(url);return url;}
async function loadAudio(m){revokeAudio();const area=$('#audioList');if(!area)return;if(!m.recordings?.length){area.innerHTML='<p class="muted">هنوز صدایی برای این جلسه ذخیره نشده است.</p>';return;}try{const rows=await Promise.all(m.recordings.map(async r=>{const blob=await dbGet(r.id);if(!blob)return `<div class="audio-record"><p class="muted">صدای ${dateText(r.date)} فقط در مرورگر ضبط یا بارگذاری در دسترس است.</p>${['done','processing'].includes(r.processing?.status)&&typeof reviewSpeech==='function'?`<div id="speech-record-${r.id}">${speechRecordControls(m,r)}</div>`:''}</div>`;const url=blobUrl(blob);return `<div class="audio-record"><div class="section-heading"><small>${dateText(r.date)} · ${r.seconds?fa(Math.ceil(r.seconds/60))+' دقیقه':'فایل بارگذاری‌شده'}</small><a class="text-button" href="${url}" download="ashvin-${r.id}.${r.ext}">${icon('download')} دریافت صدا</a></div><audio controls src="${url}" preload="metadata"></audio><div id="speech-record-${r.id}">${speechRecordControls(m,r)}</div></div>`;}));if(area.isConnected)area.innerHTML=rows.join('');}catch{if(area.isConnected)area.innerHTML='<p class="muted">دسترسی به حافظه صوتی مرورگر ممکن نشد.</p>';}}
async function showPersonSample(id){const p=person(id);if(!p)return;modal(`نمونه صدای ${esc(p.name)}`,`<p>یک صدای کوتاه، واضح و تک‌نفره انتخاب کنید. این نمونه فقط در مرورگر نگهداری می‌شود و برای تطبیق هویت صوتی پردازش نمی‌شود.</p><div id="samplePlayer"></div><form id="sampleForm" data-id="${p.id}"><label class="field">فایل نمونه صوتی (حداکثر ۱۵ مگابایت)<input type="file" name="sample" accept="audio/*" required></label><label class="checkbox-label"><input type="checkbox" required>این فرد با ذخیره نمونه صدای خود برای معرفی گوینده موافق است.</label>${formActions('ذخیره نمونه صدا')}</form>${p.sample?`<button class="text-button danger spacer" data-action="remove-sample" data-id="${p.id}">حذف نمونه ذخیره‌شده</button>`:''}`);if(p.sample){try{const blob=await dbGet('sample-'+id);const el=$('#samplePlayer');if(blob&&el)el.innerHTML=`<audio style="width:100%;margin-bottom:20px" controls src="${blobUrl(blob)}"></audio>`;}catch{toast('خواندن نمونه صدا ممکن نشد.');}}}
async function startRecording(id,autoMinutes=false){
 if(activeRecorder||pendingRecording)return;
 if(typeof ashvinAudioModuleUnavailable!=='undefined'&&ashvinAudioModuleUnavailable&&autoMinutes){toast(speechReadiness());return;}
 if(autoMinutes&&!await ensureSpeechAccess()){toast(speechReadiness());return;}
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){toast('این مرورگر ضبط میکروفون را پشتیبانی نمی‌کند.');return;}
 pendingRecording=true;let stream,unlock;
 try{
  stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
  if(!meeting(id)||meeting(id).status==='closed'){stream.getTracks().forEach(t=>t.stop());return;}
  const rec=new MediaRecorder(stream),chunks=[],started=Date.now(),key=uid();
  const meta={id:key,meetingId:id,date:new Date(started).toISOString(),count:0,bytes:0};
  let writes=Promise.resolve(),degraded=false;
  if(navigator.locks){
   const hold=new Promise(done=>{unlock=done});
   navigator.locks.request('ashvin-record:'+key,()=>hold).catch(()=>{});
  }
  rec.ondataavailable=e=>{
   if(!e.data.size)return;
   chunks.push(e.data);
   if(typeof getDb!=='function'||degraded)return;
   meta.count++;meta.bytes+=e.data.size;
   const step={...meta,mime:rec.mimeType||e.data.type||'audio/webm',updated:Date.now(),seconds:(Date.now()-started)/1000};
   writes=writes.then(()=>degraded?null:appendAudioPart(step,e.data)).catch(()=>{
    degraded=true;toast('ذخیرهٔ تدریجی متوقف شد. صفحه را باز نگه دارید و در پایان فایل را دریافت کنید.');
   });
  };
  rec.onstop=async()=>{
   stream.getTracks().forEach(t=>t.stop());clearInterval(recordingTimer);
   const seconds=(Date.now()-started)/1000;
   const mime=rec.mimeType||chunks[0]?.type||'audio/webm';
   const blob=new Blob(chunks,{type:mime});
   const record={id:key,date:meta.date,seconds,autoMinutes,ext:recordExtension(mime)};
   let saved=false;
   try{
    await writes;
    if(!blob.size){toast('صدایی ذخیره نشد؛ دوباره ضبط کنید.');return;}
    await saveRecording(meeting(id),record,blob);
    saved=true;
    if(meta.count)await discardAudioParts(meta).catch(()=>{});
    toast('صدای جلسه ذخیره شد.');
   }catch{
    const url=typeof URL!=='undefined'&&URL.createObjectURL?URL.createObjectURL(blob):blobUrl(blob);
    if(typeof document!=='undefined')$('#dialog')?.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});
    modal('دریافت فایل ضبط‌شده',`<p>ذخیرهٔ صدا کامل نشد. فایل را اکنون دریافت کنید.</p><a class="primary" href="${url}" download="ashvin-recording.${record.ext}">دریافت صدای ضبط‌شده</a>`);
   }finally{
    unlock?.();activeRecorder=null;render();
   }
   if(saved&&autoMinutes){
    try{await submitSpeech(meeting(id),record);}
    catch{toast('صدای جلسه ذخیره شد. ارسال را دوباره امتحان کنید.');}
   }
  };
  rec.onerror=()=>{toast('ضبط با خطا روبه‌رو شد. دسترسی میکروفون را بررسی کنید.');if(rec.state!=='inactive')rec.stop();};
  rec.start(1000);activeRecorder={rec,id,started,key};tab='audio';render();
  recordingTimer=setInterval(()=>{
   const el=$('#recordStatus');
   if(el&&activeRecorder){
    const sec=Math.floor((Date.now()-started)/1000);
    el.textContent=`در حال ضبط · ${fa(Math.floor(sec/60)).padStart(2,'۰')}:${fa(sec%60).padStart(2,'۰')}${degraded?' · ذخیرهٔ موقت متوقف شد':''}`;
   }
  },1000);
  toast('ضبط میکروفون شروع شد.');
 }catch{
  unlock?.();stream?.getTracks().forEach(t=>t.stop());toast('دسترسی میکروفون برقرار نشد. مجوز مرورگر و اتصال میکروفون را بررسی کنید.');
 }finally{pendingRecording=false;}
}
function recordExtension(mime){return mime.includes('mp4')?'m4a':mime.includes('ogg')?'ogg':'webm';}
async function saveRecording(m,record,blob){
 if(!m||m.status==='closed')throw Error('Meeting unavailable');
 await dbPut(record.id,blob);
 if(m!==meeting(m.id)||m.status==='closed')throw Error('Meeting changed');
 if(!m.recordings.some(r=>r.id===record.id)){
  const prior=m.duration;
  m.recordings.push(record);
  m.duration=Math.max(1,Math.round(m.recordings.reduce((s,r)=>s+(r.seconds||0),0)/60));
  if(save()===false){m.recordings.pop();m.duration=prior;throw Error('Storage full');}
 }
}
// Use the existing audio store so other tabs do not need to upgrade the database.
// A chunk and its manifest commit together. Never assemble a recording across a gap.
function audioRange(prefix){return IDBKeyRange.bound(prefix,prefix+'\uffff');}
async function audioWrite(apply){
 const db=await getDb();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('audio','readwrite');
  tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('Audio transaction aborted'));
  try{apply(tx.objectStore('audio'));}catch(err){tx.abort();reject(err);}
 });
}
async function audioRead(prefix){
 const db=await getDb();
 return new Promise((resolve,reject)=>{
  const req=db.transaction('audio').objectStore('audio').getAll(audioRange(prefix));
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 });
}
function appendAudioPart(meta,blob){
 return audioWrite(store=>{
  store.put(blob,'part:'+meta.id+':'+String(meta.count).padStart(9,'0'));
  store.put(meta,'resume:'+meta.id);
 });
}
function discardAudioParts(meta){
 return audioWrite(store=>{
  store.delete(audioRange('part:'+meta.id+':'));
  store.delete('resume:'+meta.id);
 });
}
async function recordingBusy(meta){
 if(activeRecorder?.key===meta.id)return true;
 if(navigator.locks?.query){
  const locks=await navigator.locks.query();
  return locks.held.some(x=>x.name==='ashvin-record:'+meta.id);
 }
 return Date.now()-meta.updated<15000;
}
async function showAudioRecovery(m){
 const box=$('#audioRecovery');if(!box||typeof indexedDB==='undefined')return;
 try{
  const buttons=[];
  for(const meta of await audioRead('resume:')){
   if(meta.meetingId!==m.id)continue;
   if(await recordingBusy(meta)){
    if(!activeRecorder&&!navigator.locks?.query)setTimeout(()=>{if(box.isConnected)showAudioRecovery(m);},16000);
    continue;
   }
   if(m.recordings.some(r=>r.id===meta.id)&&(await dbGet(meta.id))?.size>=meta.bytes){
    await discardAudioParts(meta);continue;
   }
   buttons.push(`<button class="secondary small" data-action="restore-record" data-id="${esc(m.id)}" data-record="${esc(meta.id)}">${m.status==='closed'?'دریافت':'بازیابی'} ضبط ناتمام · ${fa(Math.round(meta.seconds))} ثانیه</button>`);
  }
  if(buttons.length&&box.isConnected){box.innerHTML=buttons.join(' ');box.hidden=false;}
 }catch{toast('دسترسی به ضبط‌های ناتمام برقرار نشد.');}
}
async function restoreRecording(m,key,button){
 button.disabled=true;
 try{
  const meta=await dbGet('resume:'+key);
  if(!meta||meta.meetingId!==m.id||meta.id!==key||await recordingBusy(meta))throw Error('Recording unavailable');
  const parts=await audioRead('part:'+key+':');
  const blob=new Blob(parts,{type:meta.mime});
  if(!blob.size||meta.count!==parts.length||meta.bytes!==blob.size)throw Error('Incomplete parts');
  const ext=recordExtension(meta.mime);
  if(m.status==='closed'){
   const a=document.createElement('a');a.href=blobUrl(blob);a.download='ashvin-recovery.'+ext;a.click();return;
  }
  // Never restart an interrupted upload or transmit audio without a new user action.
  await saveRecording(m,{id:key,date:meta.date,seconds:meta.seconds,autoMinutes:false,ext},blob);
  await discardAudioParts(meta);tab='audio';render();toast('صدای ضبط‌شده تا آخرین بخش ذخیره‌شده بازیابی شد.');
 }catch{toast('بازیابی کامل نشد. بخش‌های موجود در مرورگر باقی می‌مانند.');}
 finally{button.disabled=false;}
}
function stopRecording(){if(activeRecorder?.rec.state==='recording'){activeRecorder.rec.stop();toast('در حال ذخیره صدای جلسه…');}}
window.addEventListener('beforeunload',e=>{if(activeRecorder||pendingRecording){e.preventDefault();e.returnValue='';}});
function exportMeeting(m){if(!m)return;const editor=$('#minutesEditor');if(editor&&m.status!=='closed'){m.minutes=editor.value;save();}const ds=state.decisions.filter(d=>d.meeting===m.id);const text=[m.title,dateText(m.date,{year:'numeric'}),'وضعیت: '+(m.status==='closed'?'تأییدشده':'پیش‌نویس'),'حاضران: '+m.people.map(nameOf).join('، '),'' ,[m.minutes,m.minutesDraft&&!m.minutesLearningBaseline?minutesPlainText(m):''].filter(Boolean).join('\n\n'),'','مصوبات',...ds.map((d,i)=>`${i+1}. ${d.text}\nمسئول: ${nameOf(d.owner)} | مهلت: ${d.due?dateText(d.due+'T12:00:00Z',{year:'numeric'}):'تعیین نشده'} | وضعیت: ${d.done?'انجام‌شده':'باز'}`),'','گفت‌وگوها',...m.transcript.map(t=>`[${t.time}] ${nameOf(t.speaker)}: ${t.text}`)].join('\n');const url=URL.createObjectURL(new Blob(['\ufeff'+text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=m.title.replace(/[\\/:*?"<>|]/g,'-')+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
// Preserve manual drafts while moving between routes or tabs.
document.addEventListener('input',e=>{if(e.target.id==='minutesEditor'){const m=meeting(route()[1]);if(m&&m.status!=='closed'){m.minutes=e.target.value;save();}}});

$('#dialog').addEventListener('click',e=>{if(e.target===$('#dialog')){const r=$('#dialog').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('#dialog').close();}});
render();
