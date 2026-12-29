'use strict';
// Provider credentials are managed by the server.
const SPEECH_API = 'https://atiekiaee.ir/api/ashvin';
let speechStatus=null, speechAccessState='unknown', speechAccessPromise=null, initialAudioMeeting=null;
const speechPollers=new Map();
async function speechRequest(path,options={}){
  const {token='',...rest}=options;
  const response=await fetch(SPEECH_API+path,{...rest,headers:{...(token?{Authorization:'Bearer '+token}:{}),...rest.headers},credentials:'include',signal:AbortSignal.timeout(150000)});
  const data=await response.json().catch(()=>({message:'پاسخ سرور معتبر نیست.'}));
  if(!response.ok){
    if(response.status===401){speechAccessState='missing';updateSpeechReadiness();}
    const error=new Error(response.status===401?'برای پردازش صدا وارد شوید.':data.message||'ارتباط با پردازشگر برقرار نشد.');error.code=data.error;throw error;
  }
  return data;
}
function uploadSpeechAudio(blob,filename,requestId,onProgress,autoMinutes=false){
  return new Promise((resolve,reject)=>{
    const request=new XMLHttpRequest();
    request.open('POST',SPEECH_API+'/jobs');request.withCredentials=true;request.timeout=3600000;
    request.setRequestHeader('Content-Type',blob.type||'application/octet-stream');
    request.setRequestHeader('X-Audio-Filename',filename);request.setRequestHeader('X-Request-ID',requestId);
    if(autoMinutes)request.setRequestHeader('X-Ashvin-Auto-Minutes','1');
    request.upload.onprogress=event=>{if(event.lengthComputable)onProgress(Math.round(event.loaded/event.total*100));};
    request.onload=()=>{
      let data;try{data=JSON.parse(request.responseText);}catch{reject(new Error('پاسخ سرور معتبر نیست؛ با بررسی وضعیت دوباره تلاش کنید.'));return;}
      if(request.status>=200&&request.status<300){resolve(data);return;}
      if(request.status===401){speechAccessState='missing';updateSpeechReadiness();}
      const error=new Error(request.status===401?'برای پردازش صدا وارد شوید.':data.message||'ارسال فایل کامل نشد.');error.code=data.error;reject(error);
    };
    request.onerror=()=>reject(new Error('ارتباط هنگام ارسال فایل قطع شد؛ بررسی وضعیت را بزنید.'));
    request.ontimeout=()=>reject(new Error('زمان ارسال فایل تمام شد؛ اتصال اینترنت را بررسی و دوباره تلاش کنید.'));
    request.onabort=()=>reject(new Error('ارسال فایل متوقف شد.'));
    request.send(blob);
  });
}
async function ensureSpeechAccess(){
  if(speechAccessState==='ready')return true;
  if(speechAccessPromise)return speechAccessPromise;
  speechAccessState='checking';updateSpeechReadiness();
  speechAccessPromise=(async()=>{
    try{
      let access=await speechRequest('/session');
      let legacy='';try{legacy=sessionStorage.getItem('ashvin-processing-access')||'';}catch{}
      if(!access.authorized&&legacy){await speechRequest('/session',{method:'POST',token:legacy});access=await speechRequest('/session');}
      try{sessionStorage.removeItem('ashvin-processing-access');}catch{}
      speechAccessState=access.authorized?'ready':'missing';
      speechStatus=await speechRequest('/status');
      return access.authorized===true;
    }catch{if(speechAccessState!=='missing')speechAccessState='unavailable';return false;}
    finally{speechAccessPromise=null;updateSpeechReadiness();}
  })();
  return speechAccessPromise;
}
function syncSpeechAccessUI(){if(speechAccessState==='unknown')setTimeout(()=>ensureSpeechAccess(),0);}
function speechReadiness(){
 if(['unknown','checking'].includes(speechAccessState))return 'در حال اتصال…';
 if(speechAccessState==='unavailable')return 'ارتباط برقرار نشد.';
 if(speechAccessState!=='ready')return 'پردازش صدا بدون ورود فعال نیست.';
 return speechStatus?.configured?'':'پردازش صدا موقتاً در دسترس نیست.';
}
function uploadAction(){
 const message=speechReadiness();
 if(!message)return '<button class="primary" type="submit">بارگذاری و تهیه صورت‌جلسه</button>';
 if(speechAccessState==='missing')return `<a class="primary" href="${SPEECH_API}/connect">ورود برای بارگذاری</a>`;
 return `<span class="muted">${esc(message)}</span>${['unknown','checking'].includes(speechAccessState)?'':'<button type="button" class="secondary small" data-speech="refresh">تلاش دوباره</button>'}`;
}
function updateSpeechReadiness(){
 const node=document.getElementById('speechReadiness');
 if(node)node.innerHTML=uploadAction();
 const fields=document.getElementById('uploadFields');
 if(fields)fields.hidden=!!speechReadiness();
 const provider=document.getElementById('uploadProvider');
 if(provider)provider.textContent=textAnalysisProviderLabel();
 if(speechAccessState==='missing'&&typeof workspacePhase!=='undefined'&&workspacePhase==='ready'){
  workspacePhase='missing';workspaceRefresh();
 }
}
function realMeetingUploadPage(){
 return `${heading('بارگذاری صدا')}
 <section class="panel real-upload">
  <p>اشوین از فایل صوتی، متن گفت‌وگو و صورت‌جلسه فارسی تهیه می‌کند. بعد از پردازش می‌توانید نام گوینده‌ها را تأیید کنید.</p>
  <form id="realMeetingUploadForm">
   <div id="uploadFields" ${speechReadiness()?'hidden':''}>
    <label class="field">عنوان جلسه<input name="title" maxlength="140" placeholder="اگر خالی بگذارید، نام فایل ثبت می‌شود"></label>
    <label class="field file-field">فایل صوتی<input type="file" name="audio" accept="audio/*,.webm,.mp4,.m4a,.mp3,.wav,.ogg,.flac" required>
     <small>MP3، M4A، WAV، WEBM، OGG، FLAC یا MP4، کمتر از ۱ گیگابایت</small>
    </label>
    <label class="checkbox-label"><input type="checkbox" name="consent" required><span>حاضران با ارسال صدا به Speechmatics و متن به <bdi id="uploadProvider">${textAnalysisProviderLabel()}</bdi> برای تهیه صورت‌جلسه موافق‌اند.</span></label>
    <details class="privacy"><summary>صدا و متن کجا ذخیره می‌شوند؟</summary>
     <p>صدا در همین مرورگر می‌ماند و فقط برای پردازش از سرور اشوین عبور می‌کند. نگهداری آن در Speechmatics تابع شرایط این سرویس است. متن و صورت‌جلسه در حساب شما ذخیره می‌شوند.</p>
    </details>
   </div>
   <div class="form-actions" id="speechReadiness" role="status">${uploadAction()}</div>
   <p id="speechUploadMessage" class="setup-message" role="status"></p>
  </form>
 </section>`;
}
function validateMeetingAudio(file){
  if(!(file instanceof File)||!file.size)throw new Error('یک فایل صوتی معتبر و غیرخالی انتخاب کنید.');
  const ext=file.name.split('.').pop().toLowerCase();if(!['webm','mp3','wav','m4a','mp4','ogg','flac','mpeg','mpga'].includes(ext))throw new Error('قالب فایل پشتیبانی نمی‌شود.');return ext;
}
async function createRealMeeting(file,title,consent){
  const ext=validateMeetingAudio(file);
  if(!consent)throw new Error('تأیید رضایت حاضران برای ارسال لازم است.');
  if(!await ensureSpeechAccess())throw new Error(speechReadiness());
  speechStatus=await speechRequest('/status');if(!speechStatus.configured)throw new Error('سرویس پردازش موقتاً آماده نیست.');
  const r={id:uid(),date:new Date().toISOString(),seconds:0,ext,uploaded:true,autoMinutes:true};
  const m={id:uid(),title:title.trim()||file.name.replace(/\.[^.]+$/,''),date:new Date().toISOString(),duration:0,status:'open',chain:uid(),parent:null,people:[],sample:false,minutes:'',transcript:[],recordings:[r]};
  await dbPut(r.id,file);state.meetings.unshift(m);
  try{if(save()===false)throw Error('ذخیره جلسه انجام نشد.');}catch(error){state.meetings=state.meetings.filter(x=>x.id!==m.id);await dbDelete(r.id);throw error;}
  initialAudioMeeting=m.id;location.hash='meeting/'+m.id;tab='audio';render();
  await submitSpeech(m,r);return m;
}
function processingBanner(){return '';}
function speechRecordControls(m,r){
  const job=r.processing;
  const status=job?.status;
  const messages={submitting:job?.error||(Number.isFinite(job?.uploadProgress)?job.uploadProgress===100?'ارسال اولیه کامل شد؛ در حال آماده‌سازی پردازش…':'در حال ارسال فایل · '+fa(job.uploadProgress)+'٪':'در حال ارسال…'),processing:'در حال تبدیل و تفکیک گوینده‌ها…',done:'تحلیل آماده بازبینی است.',failed:job?.error||'پردازش کامل نشد.'};
  const imported=r.importedJobId&&r.importedJobId===job?.id;
  return `<div class="speech-record-controls"><span class="faint" role="status">${esc(imported?'متن آماده است.':messages[status]||'متن این فایل هنوز پردازش نشده است.')}</span>${m.status==='closed'?'<span class="faint">صورت‌جلسه بسته است.</span>':imported?`<button class="secondary small" data-speech="review" data-meeting="${m.id}" data-record="${r.id}">ویرایش گوینده‌ها</button>`:status==='done'?`<button class="primary small" data-speech="review" data-meeting="${m.id}" data-record="${r.id}">تأیید گوینده‌ها</button>`:status==='processing'||status==='submitting'?`<button class="secondary small" data-speech="resume" data-meeting="${m.id}" data-record="${r.id}">بررسی وضعیت</button>`:`<button class="secondary small" data-speech="analyze" data-meeting="${m.id}" data-record="${r.id}">${icon('mic')} تهیه صورت‌جلسه</button>`}</div>`;
}
async function confirmSpeechAnalysis(meetingId,recordId){
  const m=meeting(meetingId),r=m?.recordings.find(x=>x.id===recordId);if(!r||m.status==='closed')return;
  if(activeRecorder){toast('ابتدا ضبط را پایان دهید.');return;}
  if(!await ensureSpeechAccess()){toast(speechReadiness());return;}
  try{speechStatus=await speechRequest('/status');}catch{toast('ارتباط با سرور پردازش برقرار نشد.');return;}
  if(!speechStatus.configured){toast('سرویس پردازش موقتاً آماده نیست.');return;}
  modal('ارسال صدای جلسه برای تحلیل',`<p>صدا برای تبدیل به متن و تشخیص گوینده‌ها ارسال می‌شود. فایل در مرورگر شما می‌ماند و متن در حساب شما ذخیره می‌شود.</p><form id="speechConsentForm" data-meeting="${m.id}" data-record="${r.id}"><label class="checkbox-label"><input type="checkbox" required>حاضران با ارسال صدا به Speechmatics و متن به ${textAnalysisProviderLabel()} برای تهیه صورت‌جلسه موافق‌اند.</label>${formActions('ارسال و شروع تحلیل')}</form>`);
}
function refreshAudioIfVisible(m){if(route()[0]==='meeting'&&route()[1]===m.id&&tab==='audio')for(const r of m.recordings){const node=document.getElementById('speech-record-'+r.id);if(node)node.innerHTML=speechRecordControls(m,r);}if(typeof refreshWorkflowBanner==='function')refreshWorkflowBanner(m);}
async function submitSpeech(m,r){
  if(!await ensureSpeechAccess()){toast(speechReadiness());return;}
  if(m.status==='closed')return;
  if(r.processing&&['processing','done'].includes(r.processing.status)){pollSpeech(m,r);return;}
  if(r.processing?.status==='failed')r.processing=null;
  const requestId=r.processing?.requestId||uid();r.processing={requestId,status:'submitting'};save();refreshAudioIfVisible(m);
  try{
    const blob=await dbGet(r.id);if(!blob)throw new Error('فایل صوتی در این مرورگر موجود نیست.');
    const data=await uploadSpeechAudio(blob,'meeting.'+r.ext,requestId,percent=>{if(r.processing.uploadProgress!==percent){r.processing.uploadProgress=percent;refreshAudioIfVisible(m);}},r.autoMinutes===true);
    r.processing={...data,requestId};save();refreshAudioIfVisible(m);pollSpeech(m,r);
  }catch(error){
    // Keep the request ID on uncertain network failures to avoid paying twice.
    r.processing.status=error.code?'failed':'submitting';r.processing.error=error.message;save();refreshAudioIfVisible(m);toast(error.message);
  }
}
async function pollSpeech(m,r){
  if(!await ensureSpeechAccess()){toast(speechReadiness());return;}
  if(!r.processing?.id){await submitSpeech(m,r);return;}
  if(speechPollers.has(r.id))return;
  const poll=async()=>{
    let retry=false;
    try{
      const data=await speechRequest('/jobs/'+r.processing.id);
      r.processing={...r.processing,...data};save();refreshAudioIfVisible(m);
      if(data.status==='done'){toast('متن آماده است. نام گوینده‌ها را تأیید کنید.');if(r.autoMinutes&&typeof followAutomaticMinutes==='function')followAutomaticMinutes(m,r);}
      retry=data.status==='processing'||data.status==='submitting';
    }catch(error){toast(error.message);}
    if(retry)speechPollers.set(r.id,setTimeout(poll,6000));else speechPollers.delete(r.id);
  };
  speechPollers.set(r.id,true);await poll();
}
function speakerLabels(result){return [...new Set(result.segments.map(s=>s.speaker).filter(Boolean))];}
async function reviewSpeech(m,r){
  const result=r.processing?.result;if(!result||m.status==='closed')return;
  const labels=speakerLabels(result),mapped=r.speakerMap||{};
  const options=selected=>`<option value="">فعلاً نامشخص</option>${state.people.map(p=>`<option value="${p.id}" ${selected===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}<option value="__new__">＋ معرفی فرد جدید</option>`;
  modal('چه کسی چه گفت؟',`<p>${fa(result.speakerCount)} برچسب گوینده تشخیص داده شده است. نمونه‌ها را بشنوید و نام واقعی هر گوینده را تأیید کنید؛ برچسب‌ها ممکن است نیاز به اصلاح داشته باشند.</p><audio id="speakerReviewAudio" controls preload="metadata" class="speaker-review-audio"></audio><form id="speechImportForm" data-meeting="${m.id}" data-record="${r.id}"><div class="speaker-review-list">${labels.map((label,i)=>{const examples=result.segments.filter(s=>s.speaker===label).filter(s=>s.text.trim()).slice(0,3);const selected=mapped[label]||m.transcript.find(t=>t.sourceJobId===r.processing.id&&t.anonymousSpeaker===label)?.speaker||'';return `<section class="speaker-review-card"><h3>گوینده ${fa(i+1)} <small>${esc(label)}</small></h3><label class="field">نام این گوینده<select name="speaker:${esc(label)}" data-speaker-choice="${esc(label)}">${options(selected)}</select></label><div data-new-speaker="${esc(label)}" hidden><label class="field">نام فرد جدید<input name="new-name:${esc(label)}" maxlength="80" placeholder="نام و نام خانوادگی"></label><label class="field">نقش در جلسه<input name="new-role:${esc(label)}" maxlength="80" placeholder="اختیاری"></label></div>${examples.map(s=>`<blockquote><button type="button" class="text-button" data-speech="listen" data-start="${s.start}" data-end="${Math.min(s.end,s.start+30)}">پخش از ${formatSpeechTime(s.start)}</button><p>${esc(s.text)}</p></blockquote>`).join('')}</section>`;}).join('')}</div>${result.unknownSpeech?'<p class="faint spacer">بخشی از گفتار گویندهٔ نامشخص دارد و بعداً قابل اصلاح است.</p>':''}<p class="faint spacer">انتخاب هر نام به همهٔ بخش‌های همان برچسب در همین فایل اعمال می‌شود. یادداشت‌های قبلی حفظ می‌شوند.</p>${formActions(r.importedJobId===r.processing.id?'ذخیره نام گوینده‌ها':'تأیید و افزودن گفت‌وگوها')}</form>`);
  const audio=$('#speakerReviewAudio');
  try{const blob=await dbGet(r.id);if(blob&&audio?.isConnected){audio.src=blobUrl(blob);audio.addEventListener('timeupdate',()=>{if(audio.dataset.stop&&audio.currentTime>=Number(audio.dataset.stop))audio.pause();});}else if(audio)audio.hidden=true;}catch{if(audio)audio.hidden=true;}
}
function playSpeakerSnippet(button){const audio=$('#speakerReviewAudio');if(!audio?.src){toast('صدای این فایل در مرورگر موجود نیست.');return;}audio.currentTime=Number(button.dataset.start);audio.dataset.stop=button.dataset.end;audio.play().catch(()=>toast('پخش صدا انجام نشد؛ از کنترل پخش استفاده کنید.'));}
function normalizePersonName(name){return name.trim().replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/\s+/g,' ');}
function createMeetingPerson(name,role){
  name=normalizePersonName(name);if(!name||name.length>80)throw new Error('نام فرد جدید را وارد کنید.');
  const existing=state.people.find(p=>normalizePersonName(p.name)===name);if(existing)return existing;
  const p={id:uid(),name,role:role.trim().slice(0,80)||'حاضر جلسه',color:'#e7eee8',sample:false};state.people.push(p);return p;
}
function applySpeakerReview(m,r,data){
  if(m.status==='closed')throw new Error('صورت‌جلسه بسته است.');
  const labels=speakerLabels(r.processing.result),pending=[];
  for(const label of labels){const selected=data.get('speaker:'+label)||'';if(selected==='__new__'){const name=normalizePersonName(String(data.get('new-name:'+label)||''));if(!name||name.length>80)throw new Error('نام معتبر (تا ۸۰ نویسه) برای '+label+' را وارد کنید.');pending.push({label,name,role:String(data.get('new-role:'+label)||'')});}else if(selected&&!person(selected))throw new Error('فرد انتخاب‌شده معتبر نیست.');}
  const map=Object.fromEntries(labels.map(label=>[label,data.get('speaker:'+label)||null]));
  for(const p of pending)map[p.label]=createMeetingPerson(p.name,p.role).id;
  if(r.importedJobId!==r.processing.id){
    const added=r.processing.result.segments.map(s=>({id:uid(),speaker:map[s.speaker]||null,anonymousSpeaker:s.speaker,sourceJobId:r.processing.id,start:s.start,end:s.end,time:formatSpeechTime(s.start),text:s.text}));
    m.transcript.push(...added);r.importedJobId=r.processing.id;
  }else{for(const t of m.transcript)if(t.sourceJobId===r.processing.id)t.speaker=map[t.anonymousSpeaker]||null;}
  r.speakerMap=map;for(const id of Object.values(map))if(id&&!m.people.includes(id))m.people.push(id);
  m.speechSpeakerCount=r.processing.result.speakerCount;m.duration=Math.max(m.duration||0,Math.ceil(Math.max(0,...r.processing.result.segments.map(s=>s.end))/60));save();
}
function showMeetingPersonForm(m,segment){if(m.status==='closed')return;modal('معرفی فرد جدید',`<form id="meetingPersonForm" data-meeting="${m.id}" data-segment="${esc(segment||'')}"><label class="field">نام و نام خانوادگی<input name="name" maxlength="80" required></label><label class="field">نقش در جلسه<input name="role" maxlength="80" placeholder="اختیاری"></label>${formActions('افزودن به جلسه')}</form>`);}
document.addEventListener('change',event=>{const select=event.target.closest('[data-speaker-choice]');if(!select)return;const card=select.closest('.speaker-review-card');const area=card?.querySelector('[data-new-speaker]');if(area){area.hidden=select.value!=='__new__';const name=area.querySelector('input');if(name)name.required=select.value==='__new__';}});

function formatSpeechTime(seconds){const value=Math.max(0,Math.floor(seconds));return String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');}
function showMeetingUpload(m){
  if(m.status==='closed')return;
  modal('افزودن فایل صوتی جلسه',`<p>فایل در همین مرورگر ذخیره می‌شود.</p><form id="meetingAudioForm" data-meeting="${m.id}"><label class="field">فایل صوتی جلسه<input type="file" name="audio" accept="audio/*,.webm,.mp4,.m4a,.mp3,.wav,.ogg,.flac" required></label>${audioConsent(m.id)}${formActions('افزودن فایل')}</form>`);
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-speech]');if(!button)return;
  const m=meeting(button.dataset.meeting),r=m?.recordings.find(x=>x.id===button.dataset.record);
  if(button.dataset.speech==='refresh'){speechAccessState='unknown';await ensureSpeechAccess();return;}
  if(button.dataset.speech==='upload'&&m)showMeetingUpload(m);
  if(button.dataset.speech==='analyze'&&r)await confirmSpeechAnalysis(m.id,r.id);
  if(button.dataset.speech==='resume'&&r)await pollSpeech(m,r);
  if(button.dataset.speech==='review'&&r)await reviewSpeech(m,r);
  if(button.dataset.speech==='listen')playSpeakerSnippet(button);
  if(button.dataset.speech==='new-person'&&m)showMeetingPersonForm(m,button.dataset.segment);
});
document.addEventListener('submit',async event=>{
  const form=event.target;if(!['realMeetingUploadForm','speechConsentForm','speechImportForm','meetingAudioForm','meetingPersonForm'].includes(form.id))return;
  event.preventDefault();const data=new FormData(form);const button=form.querySelector('[type="submit"]');if(button)button.disabled=true;
  try{
    if(form.id==='realMeetingUploadForm'){
      await createRealMeeting(data.get('audio'),String(data.get('title')||''),data.get('consent')==='on');
    }else if(form.id==='speechConsentForm'){
      const m=meeting(form.dataset.meeting),r=m?.recordings.find(x=>x.id===form.dataset.record);$('#dialog').close();if(r){r.autoMinutes=true;save();await submitSpeech(m,r);}
    }else if(form.id==='meetingAudioForm'){
      const m=meeting(form.dataset.meeting);if(!m||m.status==='closed')throw new Error('جلسه قابل ویرایش نیست.');
      const file=data.get('audio');if(!(file instanceof File)||!file.size)throw new Error('یک فایل صوتی معتبر و غیرخالی انتخاب کنید.');
      const ext=file.name.split('.').pop().toLowerCase();if(!['webm','mp3','wav','m4a','mp4','ogg','flac','mpeg','mpga'].includes(ext))throw new Error('قالب فایل پشتیبانی نمی‌شود.');
      const record={id:uid(),date:new Date().toISOString(),seconds:0,ext,uploaded:true,autoMinutes:data.get('autoMinutes')==='on'};await dbPut(record.id,file);m.recordings.push(record);save();$('#dialog').close();render();if(record.autoMinutes)await submitSpeech(m,record);else toast('فایل در مرورگر ذخیره شد. برای تحلیل، «تهیه صورت‌جلسه» را بزنید.');
    }else if(form.id==='speechImportForm'){
      const m=meeting(form.dataset.meeting),r=m?.recordings.find(x=>x.id===form.dataset.record);if(!r||m.status==='closed')throw new Error('جلسه قابل ویرایش نیست.');
      applySpeakerReview(m,r,data);$('#dialog').close();tab='minutes';render();toast('نام گوینده‌ها ذخیره شد. بخش صورت‌جلسه باز شد.');
    }else if(form.id==='meetingPersonForm'){
      const m=meeting(form.dataset.meeting);if(!m||m.status==='closed')throw new Error('جلسه قابل ویرایش نیست.');
      const p=createMeetingPerson(String(data.get('name')||''),String(data.get('role')||''));
      if(!m.people.includes(p.id))m.people.push(p.id);const t=m.transcript.find(t=>t.id===form.dataset.segment);
      if(t){for(const item of m.transcript)if(item.id===t.id||(t.sourceJobId&&t.anonymousSpeaker&&item.sourceJobId===t.sourceJobId&&item.anonymousSpeaker===t.anonymousSpeaker))item.speaker=p.id;const r=m.recordings.find(r=>r.processing?.id===t.sourceJobId);if(r&&t.anonymousSpeaker){r.speakerMap||={};r.speakerMap[t.anonymousSpeaker]=p.id;}}
      save();$('#dialog').close();render();toast('فرد جدید به جلسه اضافه شد.');
    }
  }catch(error){toast(error.message);const message=$('#speechUploadMessage');if(message)message.textContent=error.message;}
  finally{if(button?.isConnected)button.disabled=false;}
});
