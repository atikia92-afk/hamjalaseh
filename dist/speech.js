'use strict';
// All provider credentials remain on the server. Speaker names are assigned by the user.
const SPEECH_API = 'https://atiekiaee.ir/api/ashvin';
let speechStatus = null, speechStatusPending = false;
let speechAdminState = 'unknown', speechAdminAttempt = 0;
const speechPollers = new Map();
function accessCode(){try{return sessionStorage.getItem('ashvin-processing-access')||'';}catch{return '';}}
function isSpeechAdmin(){return speechAdminState==='authenticated';}
function forgetSpeechAdmin(){
  speechAdminAttempt++;speechAdminState='anonymous';
  try{sessionStorage.removeItem('ashvin-processing-access');}catch{}
  for(const timer of speechPollers.values())clearTimeout(timer);speechPollers.clear();
  syncSpeechAdminUI();
}
async function verifySpeechAdmin(token){
  const attempt=++speechAdminAttempt;speechAdminState='checking';syncSpeechAdminUI();
  try{
    const result=await speechRequest('/access',{token});
    if(attempt!==speechAdminAttempt)return false;
    if(result.authorized!==true||result.role!=='admin')throw new Error('این دسترسی متعلق به مدیر نیست.');
    sessionStorage.setItem('ashvin-processing-access',token);speechAdminState='authenticated';
    return true;
  }catch(error){
    if(attempt===speechAdminAttempt)forgetSpeechAdmin();
    throw error;
  }finally{syncSpeechAdminUI();}
}
function syncSpeechAdminUI(){
  if(speechAdminState==='unknown'){
    const token=accessCode();speechAdminState=token?'checking':'anonymous';
    if(token)setTimeout(()=>{if(speechAdminState==='checking'&&accessCode()===token)verifySpeechAdmin(token).catch(()=>{}).finally(()=>render());},0);
  }
  const nav=document.getElementById('speechAdminNav');if(nav)nav.hidden=!isSpeechAdmin();
  const role=document.getElementById('workspaceRole');if(role)role.textContent=isSpeechAdmin()?'مدیر فضای کاری':'فضای شخصی این مرورگر';
  const entry=document.getElementById('speechAdminEntry');
  if(entry){entry.textContent=isSpeechAdmin()?'تنظیمات مدیر':'ورود مدیر';entry.href=isSpeechAdmin()?'#processing':'#admin';}
}
function speechAdminLoginPage(){
  if(speechAdminState==='checking')return `${heading('ورود مدیر','در حال بررسی دسترسی…')}<section class="panel admin-login"><p role="status">دسترسی مدیر در سرور بررسی می‌شود.</p></section>`;
  return `${heading('ورود مدیر','تنظیمات سرویس فقط برای مدیر فضای کاری در دسترس است.')}<section class="panel admin-login"><h2>ورود با کد خصوصی</h2><p class="faint spacer">کد خصوصی مدیریت را وارد کنید. این کد با کلید سرویس فرق دارد.</p><form id="speechAccessForm" class="spacer"><label class="field">کد خصوصی مدیر<input name="accessCode" type="password" autocomplete="off" required minlength="20" maxlength="150" placeholder="کد مدیریت"></label><button class="primary small" type="submit">ورود مدیر</button></form><p class="faint spacer">ورود فقط برای نشست همین مرورگر است. کد را با دیگران به اشتراک نگذارید.</p><p id="speechSetupMessage" class="setup-message" role="status"></p></section>`;
}
async function speechRequest(path, options={}){
  const {token=accessCode(),...rest}=options;
  const response=await fetch(SPEECH_API+path,{...rest,headers:{...(token?{Authorization:'Bearer '+token}:{}),...rest.headers},credentials:'omit',signal:AbortSignal.timeout(150000)});
  const data=await response.json().catch(()=>({message:'پاسخ سرور معتبر نیست.'}));
  if(!response.ok){if(response.status===401&&token===accessCode()){forgetSpeechAdmin();setTimeout(()=>render(),0);}const error=new Error(data.message||'ارتباط با پردازشگر برقرار نشد.');error.code=data.error;throw error;}
  return data;
}
async function loadSpeechStatus(){
  if(speechStatusPending)return;speechStatusPending=true;
  try{speechStatus=await speechRequest('/status');}catch{speechStatus={unavailable:true};}
  finally{speechStatusPending=false;if(['processing','admin'].includes(route()[0]))render();}
}
function processingPage(){
  if(!isSpeechAdmin())return speechAdminLoginPage();
  if(!speechStatus&&!speechStatusPending)setTimeout(loadSpeechStatus,0);
  const ready=speechStatus?.configured;
  return `${heading('تنظیمات پردازش صدا','مدیریت اتصال و سهمیه سرویس')}<div class="section-heading"><p class="faint">با دسترسی مدیر وارد شده‌اید.</p><button class="secondary small" data-speech="logout">خروج از مدیریت</button></div><div class="info-strip">${icon('info')}<span>${speechStatus?.unavailable?'ارتباط با سرویس برقرار نیست. دوباره بررسی کنید.':ready?'پردازش صدا آماده است. برای تحلیل، بخش ضبط و صدای جلسه را باز کنید.':'سرویس هنوز تنظیم نشده است. کلید را در فرم زیر ثبت کنید.'}</span></div><div class="setup-grid"><section class="panel"><h2>وضعیت سرویس</h2><p class="spacer">سرویس: Speechmatics</p><p class="faint spacer">فایل‌ها برای تبدیل گفتار فارسی و تفکیک گوینده‌های همان فایل فرستاده می‌شوند. نام گوینده‌ها را در نتیجه هر فایل تأیید کنید.</p><p class="faint spacer">سقف هر فایل ۲۵ مگابایت است. هزینه و سهمیه را در حساب سرویس بررسی کنید.</p><button class="secondary small spacer" data-speech="refresh">${icon('clock')} بررسی اتصال</button><p class="faint spacer"><a href="https://portal.speechmatics.com/" target="_blank" rel="noopener noreferrer">حساب Speechmatics</a></p></section><section class="panel"><h2>کلید سرویس</h2><p class="faint spacer">کلید فعلی نمایش داده نمی‌شود. برای تعویض، کلید تازه را ثبت کنید؛ کلید فقط روی سرور نگهداری می‌شود.</p><form id="speechProviderForm" class="spacer"><label class="field">کلید API سرویس<input name="apiKey" type="password" autocomplete="off" required minlength="16" maxlength="8192" placeholder="کلید تازه"></label><button class="primary small" type="submit">بررسی و ثبت امن کلید</button><p class="faint spacer">${ready?'وضعیت: کلید ثبت شده است.':'وضعیت: کلیدی ثبت نشده است.'}</p></form><p id="speechSetupMessage" class="setup-message" role="status"></p></section></div>`;

}
function processingBanner(m){
  const detected=(m.transcript||[]).filter(t=>t.sourceJobId);
  const groups=new Set(detected.filter(t=>t.anonymousSpeaker).map(t=>t.sourceJobId+':'+t.anonymousSpeaker));
  return `<div class="processing-banner"><div><strong>تبدیل صدای فارسی و تفکیک گوینده‌ها</strong><p>پس از ضبط، فایل را برای تحلیل بفرستید و متن و نام گوینده‌ها را بازبینی کنید.${groups.size?' '+fa(groups.size)+' برچسب گوینده از فایل‌های پردازش‌شده ثبت شده است.':''}</p></div>${isSpeechAdmin()?'<a href="#processing" class="secondary small">تنظیمات پردازش</a>':'<span class="faint">تحلیل صدا در این نسخه به دسترسی مدیر نیاز دارد.</span>'}</div>`;
}
function speechRecordControls(m,r){
  const job=r.processing;
  const status=job?.status;
  const messages={submitting:'در حال ارسال…',processing:'در حال تبدیل و تفکیک گوینده‌ها…',done:'تحلیل آماده بازبینی است.',failed:job?.error||'پردازش کامل نشد.'};
  const imported=r.importedJobId&&r.importedJobId===job?.id;
  return `<div class="speech-record-controls"><span class="faint" role="status">${esc(imported?'متن این فایل به جلسه اضافه شده است.':messages[status]||'متن این فایل هنوز پردازش نشده است.')}</span>${m.status==='closed'?'<span class="faint">برای افزودن متن، صورت‌جلسه را بازگشایی کنید.</span>':imported?'':status==='done'?`<button class="primary small" data-speech="review" data-meeting="${m.id}" data-record="${r.id}">بازبینی و افزودن متن</button>`:status==='processing'||status==='submitting'?`<button class="secondary small" data-speech="resume" data-meeting="${m.id}" data-record="${r.id}">بررسی وضعیت</button>`:`<button class="secondary small" data-speech="analyze" data-meeting="${m.id}" data-record="${r.id}">${icon('mic')} تحلیل فارسی</button>`}</div>`;
}
async function confirmSpeechAnalysis(meetingId,recordId){
  const m=meeting(meetingId),r=m?.recordings.find(x=>x.id===recordId);if(!r||m.status==='closed')return;
  if(activeRecorder){toast('ابتدا ضبط را پایان دهید.');return;}
  if(!isSpeechAdmin()){toast('برای تحلیل صدا با مدیر فضای کاری تماس بگیرید.');return;}
  try{speechStatus=await speechRequest('/status');}catch{toast('ارتباط با سرور پردازش برقرار نشد.');return;}
  if(!speechStatus.configured){toast('سرویس آماده نیست؛ تنظیمات مدیر را بررسی کنید.');return;}
  modal('ارسال صدای جلسه برای تحلیل',`<p>فایل انتخاب‌شده برای تبدیل گفتار فارسی و تفکیک گوینده‌ها به Speechmatics ارسال می‌شود. مصرف از سهمیه همان حساب است. نام افراد و نمونه‌های صوتی ذخیره‌شده در بخش افراد ارسال نمی‌شوند.</p><p class="faint">سرور اشوین فایل خام را نگه نمی‌دارد. نتیجه پردازش حداکثر ۲۴ ساعت برای دریافت در سرور می‌ماند. نگهداری داده در Speechmatics تابع تنظیمات و شرایط حساب شماست.</p><form id="speechConsentForm" data-meeting="${m.id}" data-record="${r.id}"><label class="checkbox-label"><input type="checkbox" required>حاضران از ارسال این فایل به Speechmatics مطلع‌اند و رضایت دارند.</label>${formActions('ارسال و شروع تحلیل')}</form>`);
}
function refreshAudioIfVisible(m){if(route()[0]==='meeting'&&route()[1]===m.id&&tab==='audio')for(const r of m.recordings){const node=document.getElementById('speech-record-'+r.id);if(node)node.innerHTML=speechRecordControls(m,r);}}
async function submitSpeech(m,r){
  if(!isSpeechAdmin()){toast('برای تحلیل صدا با مدیر فضای کاری تماس بگیرید.');return;}
  if(m.status==='closed')return;
  if(r.processing&&['processing','done'].includes(r.processing.status)){pollSpeech(m,r);return;}
  if(r.processing?.status==='failed')r.processing=null;
  const requestId=r.processing?.requestId||uid();r.processing={requestId,status:'submitting'};save();refreshAudioIfVisible(m);
  try{
    const blob=await dbGet(r.id);if(!blob)throw new Error('فایل صوتی در این مرورگر موجود نیست.');
    if(blob.size>25*1024*1024)throw new Error('حجم فایل باید حداکثر ۲۵ مگابایت باشد.');
    const data=await speechRequest('/jobs',{method:'POST',headers:{'Content-Type':blob.type||'application/octet-stream','X-Audio-Filename':'meeting.'+r.ext,'X-Request-ID':requestId},body:blob});
    r.processing={...data,requestId};save();refreshAudioIfVisible(m);pollSpeech(m,r);
  }catch(error){
    // Keep the request ID on uncertain network failures to avoid paying twice.
    r.processing.status=error.code?'failed':'submitting';r.processing.error=error.message;save();refreshAudioIfVisible(m);toast(error.message);
  }
}
async function pollSpeech(m,r){
  if(!isSpeechAdmin()){toast('برای دریافت نتیجه، ورود مدیر لازم است.');return;}
  if(!r.processing?.id){await submitSpeech(m,r);return;}
  if(speechPollers.has(r.id))return;
  const attempt=speechAdminAttempt;
  const poll=async()=>{
    if(attempt!==speechAdminAttempt||!isSpeechAdmin()){speechPollers.delete(r.id);return;}
    let retry=false;
    try{
      const data=await speechRequest('/jobs/'+r.processing.id);
      if(attempt!==speechAdminAttempt||!isSpeechAdmin())return;
      r.processing={...r.processing,...data};save();refreshAudioIfVisible(m);
      if(data.status==='done')toast('متن جلسه و برچسب گوینده‌ها آماده بازبینی است.');
      retry=data.status==='processing'||data.status==='submitting';
    }catch(error){toast(error.message);}
    if(retry)speechPollers.set(r.id,setTimeout(poll,6000));else speechPollers.delete(r.id);
  };
  speechPollers.set(r.id,true);await poll();
}
function reviewSpeech(m,r){
  const result=r.processing?.result;if(!result||m.status==='closed')return;
  if(r.importedJobId===r.processing.id){toast('این متن قبلاً اضافه شده است.');return;}
  const labels=[...new Set(result.segments.map(s=>s.speaker).filter(Boolean))];
  modal('بازبینی متن و معرفی گوینده‌ها',`<p>${fa(result.speakerCount)} گوینده با برچسب جدا تشخیص داده شده است${result.unknownSpeech?'؛ بخشی از گفتار هم گوینده نامشخص دارد':''}. این تعداد تخمینی است و لزوماً تعداد همه حاضران نیست.</p><form id="speechImportForm" data-meeting="${m.id}" data-record="${r.id}">${labels.map((label,i)=>`<label class="field">گوینده ${fa(i+1)}<select name="speaker:${esc(label)}"><option value="">فعلاً نامشخص</option>${state.people.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>`).join('')}<div class="speech-preview">${result.segments.slice(0,8).map(s=>`<p><small>${formatSpeechTime(s.start)} · ${s.speaker?'گوینده '+fa(labels.indexOf(s.speaker)+1):'گوینده نامشخص'}</small><br>${esc(s.text)}</p>`).join('')||'<p>گفتار قابل‌تشخیصی در فایل پیدا نشد.</p>'}</div><p class="faint spacer">${fa(result.segments.length)} بخش گفت‌وگو به متن فعلی جلسه اضافه می‌شود. نام‌گذاری فقط برای همین فایل است و در جلسه بعد از روی صدا تکرار نمی‌شود.</p>${formActions('تأیید و افزودن به جلسه')}</form>`);
}
function formatSpeechTime(seconds){const value=Math.max(0,Math.floor(seconds));return String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');}
function showMeetingUpload(m){
  if(m.status==='closed')return;
  modal('افزودن فایل صوتی جلسه',`<p>فایل را از دستگاه انتخاب کنید. ابتدا فقط در همین مرورگر ذخیره می‌شود؛ ارسال برای تحلیل به تأیید جداگانه نیاز دارد.</p><form id="meetingAudioForm" data-meeting="${m.id}"><label class="field">فایل صوتی · حداکثر ۲۵ مگابایت<input type="file" name="audio" accept="audio/*,.webm,.mp4,.m4a,.mp3,.wav,.ogg,.flac" required></label>${formActions('افزودن فایل')}</form>`);
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-speech]');if(!button)return;
  const m=meeting(button.dataset.meeting),r=m?.recordings.find(x=>x.id===button.dataset.record);
  if(button.dataset.speech==='logout'){forgetSpeechAdmin();location.hash='dashboard';render();toast('از مدیریت خارج شدید.');return;}
  if(button.dataset.speech==='refresh'){await loadSpeechStatus();return;}
  if(button.dataset.speech==='upload'&&m)showMeetingUpload(m);
  if(button.dataset.speech==='analyze'&&r)await confirmSpeechAnalysis(m.id,r.id);
  if(button.dataset.speech==='resume'&&r)await pollSpeech(m,r);
  if(button.dataset.speech==='review'&&r)reviewSpeech(m,r);
});
document.addEventListener('submit',async event=>{
  const form=event.target;if(!['speechAccessForm','speechProviderForm','speechConsentForm','speechImportForm','meetingAudioForm'].includes(form.id))return;
  event.preventDefault();const data=new FormData(form);const button=form.querySelector('[type="submit"]');if(button)button.disabled=true;
  try{
    if(form.id==='speechAccessForm'){
      const token=String(data.get('accessCode')||'').trim();if(!await verifySpeechAdmin(token))return;form.reset();location.hash='processing';render();toast('ورود مدیر تأیید شد.');await loadSpeechStatus();
    }else if(form.id==='speechProviderForm'){
      if(!isSpeechAdmin())throw new Error('برای تغییر تنظیمات، ابتدا به‌عنوان مدیر وارد شوید.');
      await speechRequest('/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:String(data.get('apiKey')||'').trim()})});form.reset();toast('کلید بررسی و فقط روی سرور ذخیره شد.');await loadSpeechStatus();
    }else if(form.id==='speechConsentForm'){
      const m=meeting(form.dataset.meeting),r=m?.recordings.find(x=>x.id===form.dataset.record);$('#dialog').close();if(r)await submitSpeech(m,r);
    }else if(form.id==='meetingAudioForm'){
      const m=meeting(form.dataset.meeting);if(!m||m.status==='closed')throw new Error('جلسه قابل ویرایش نیست.');
      const file=data.get('audio');if(!(file instanceof File)||!file.size||file.size>25*1024*1024)throw new Error('فایل معتبر و حداکثر ۲۵ مگابایت انتخاب کنید.');
      const ext=file.name.split('.').pop().toLowerCase();if(!['webm','mp3','wav','m4a','mp4','ogg','flac','mpeg','mpga'].includes(ext))throw new Error('قالب فایل پشتیبانی نمی‌شود.');
      const record={id:uid(),date:new Date().toISOString(),seconds:0,ext,uploaded:true};await dbPut(record.id,file);m.recordings.push(record);save();$('#dialog').close();render();toast('فایل در مرورگر ذخیره شد. برای پردازش، تحلیل فارسی را بزنید.');
    }else if(form.id==='speechImportForm'){
      const m=meeting(form.dataset.meeting),r=m?.recordings.find(x=>x.id===form.dataset.record);if(!r||m.status==='closed')throw new Error('جلسه قابل ویرایش نیست.');
      if(r.importedJobId===r.processing.id)throw new Error('این متن قبلاً اضافه شده است.');
      const result=r.processing.result;
      const added=result.segments.map(s=>{const selected=data.get('speaker:'+s.speaker);return {id:uid(),speaker:person(selected)?selected:null,anonymousSpeaker:s.speaker,sourceJobId:r.processing.id,start:s.start,end:s.end,time:formatSpeechTime(s.start),text:s.text};});
      m.transcript.push(...added);for(const t of added)if(t.speaker&&!m.people.includes(t.speaker))m.people.push(t.speaker);
      r.importedJobId=r.processing.id;m.speechSpeakerCount=result.speakerCount;save();$('#dialog').close();tab='transcript';render();toast('متن و نام‌های تأییدشده به جلسه اضافه شد.');
    }
  }catch(error){toast(error.message);const message=$('#speechSetupMessage');if(message)message.textContent=error.message;}
  finally{if(button?.isConnected)button.disabled=false;}
});
