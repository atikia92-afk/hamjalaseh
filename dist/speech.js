'use strict';
// All provider credentials remain on the server. Speaker names are assigned by the user.
const SPEECH_API = 'https://atiekiaee.ir/api/ashvin';
let speechStatus = null, speechStatusPending = false;
const speechPollers = new Map();
function accessCode(){try{return sessionStorage.getItem('ashvin-processing-access')||'';}catch{return '';}}
async function speechRequest(path, options={}){
  const {token=accessCode(),...rest}=options;
  const response=await fetch(SPEECH_API+path,{...rest,headers:{...(token?{Authorization:'Bearer '+token}:{}),...rest.headers},credentials:'omit',signal:AbortSignal.timeout(150000)});
  const data=await response.json().catch(()=>({message:'پاسخ سرور معتبر نیست.'}));
  if(!response.ok){const error=new Error(data.message||'ارتباط با پردازشگر برقرار نشد.');error.code=data.error;throw error;}
  return data;
}
async function loadSpeechStatus(){
  if(speechStatusPending)return;speechStatusPending=true;
  try{speechStatus=await speechRequest('/status');}catch{speechStatus={unavailable:true};}
  finally{speechStatusPending=false;if(route()[0]==='processing')render();}
}
function processingPage(){
  if(!speechStatus&&!speechStatusPending)setTimeout(loadSpeechStatus,0);
  const ready=speechStatus?.configured;
  return `${heading('پردازش صدای فارسی','تبدیل فایل جلسه به متن، تفکیک گوینده‌ها و بازبینی نام‌ها.')}<div class="info-strip">${icon('info')}<span>${speechStatus?.unavailable?'ارتباط با سرور پردازش برقرار نیست. دوباره بررسی کنید.':ready?'سرویس Speechmatics متصل است. برای شروع، یک جلسه را باز کنید و به بخش ضبط و صدا بروید.':'اتصال آماده است؛ برای پردازش واقعی، ابتدا حساب Speechmatics بسازید و کلید API را ثبت کنید.'}</span></div><div class="setup-grid"><section class="panel"><h2>راه‌اندازی سرویس</h2><ol class="setup-steps"><li>در <a href="https://portal.speechmatics.com/" target="_blank" rel="noopener noreferrer">پرتال Speechmatics</a> حساب بسازید و ایمیل خود را تأیید کنید.</li><li>در حساب سرویس، یک API Key با دسترسی Batch transcription بسازید. سهمیه و هزینه حساب را بررسی کنید.</li><li>کد دسترسی فضای کاری را از فایل خصوصی تحویل‌شده وارد کنید. این کد با کلید Speechmatics فرق دارد.</li><li>کلید API را در فرم روبه‌رو ثبت کنید. کلید فقط روی سرور نگهداری می‌شود و در گیت‌هاب یا حافظه مرورگر ذخیره نمی‌شود.</li></ol><p class="faint spacer">این اتصال از فارسی و تفکیک گوینده‌های همان فایل استفاده می‌کند. نام هر گوینده را شما تأیید می‌کنید؛ تطبیق هویت صوتی بین جلسه‌ها انجام نمی‌شود.</p><button class="secondary small spacer" data-speech="refresh">${icon('clock')} بررسی اتصال</button></section><section class="panel"><h2>دسترسی پردازش</h2><form id="speechAccessForm" class="spacer"><label class="field">کد دسترسی فضای کاری<input name="accessCode" type="password" autocomplete="off" required minlength="20" maxlength="150" placeholder="کد موجود در فایل خصوصی"></label><button class="secondary small" type="submit">تأیید کد دسترسی</button><p class="faint spacer">${accessCode()?'کد در این نشست مرورگر ثبت شده است.':'کد فقط تا پایان نشست همین مرورگر نگهداری می‌شود.'}</p></form><form id="speechProviderForm" class="spacer"><label class="field">کلید API سرویس Speechmatics<input name="apiKey" type="password" autocomplete="off" required minlength="16" maxlength="8192" placeholder="کلید را فقط اینجا وارد کنید"></label><button class="primary small" type="submit">بررسی و ثبت امن کلید</button><p class="faint spacer">${ready?'وضعیت: کلید ثبت شده است. برای تعویض آن، کلید تازه را وارد کنید.':'وضعیت: کلیدی ثبت نشده است.'}</p></form><p id="speechSetupMessage" class="setup-message" role="status"></p></section></div>`;
}
function processingBanner(m){
  const detected=(m.transcript||[]).filter(t=>t.sourceJobId);
  const groups=new Set(detected.filter(t=>t.anonymousSpeaker).map(t=>t.sourceJobId+':'+t.anonymousSpeaker));
  return `<div class="processing-banner"><div><strong>تبدیل صدای فارسی و تفکیک گوینده‌ها</strong><p>پس از ضبط، فایل را برای تحلیل بفرستید و متن و نام گوینده‌ها را بازبینی کنید.${groups.size?' '+fa(groups.size)+' برچسب گوینده از فایل‌های پردازش‌شده ثبت شده است.':''}</p></div><a href="#processing" class="secondary small">راه‌اندازی و وضعیت اتصال</a></div>`;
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
  if(!accessCode()){location.hash='processing';toast('ابتدا کد دسترسی پردازش را ثبت کنید.');return;}
  try{speechStatus=await speechRequest('/status');}catch{toast('ارتباط با سرور پردازش برقرار نشد.');return;}
  if(!speechStatus.configured){location.hash='processing';toast('ابتدا حساب Speechmatics را متصل کنید.');return;}
  modal('ارسال صدای جلسه برای تحلیل',`<p>فایل انتخاب‌شده برای تبدیل گفتار فارسی و تفکیک گوینده‌ها به Speechmatics ارسال می‌شود. مصرف از سهمیه همان حساب است. نام افراد و نمونه‌های صوتی ذخیره‌شده در بخش افراد ارسال نمی‌شوند.</p><p class="faint">سرور اشوین فایل خام را نگه نمی‌دارد. نتیجه پردازش حداکثر ۲۴ ساعت برای دریافت در سرور می‌ماند. نگهداری داده در Speechmatics تابع تنظیمات و شرایط حساب شماست.</p><form id="speechConsentForm" data-meeting="${m.id}" data-record="${r.id}"><label class="checkbox-label"><input type="checkbox" required>حاضران از ارسال این فایل به Speechmatics مطلع‌اند و رضایت دارند.</label>${formActions('ارسال و شروع تحلیل')}</form>`);
}
function refreshAudioIfVisible(m){if(route()[0]==='meeting'&&route()[1]===m.id&&tab==='audio')for(const r of m.recordings){const node=document.getElementById('speech-record-'+r.id);if(node)node.innerHTML=speechRecordControls(m,r);}}
async function submitSpeech(m,r){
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
  if(!r.processing?.id){await submitSpeech(m,r);return;}
  if(speechPollers.has(r.id))return;
  const poll=async()=>{
    let retry=false;
    try{
      const data=await speechRequest('/jobs/'+r.processing.id);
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
      const token=String(data.get('accessCode')||'').trim();await speechRequest('/access',{token});sessionStorage.setItem('ashvin-processing-access',token);form.reset();toast('دسترسی پردازش تأیید شد.');await loadSpeechStatus();
    }else if(form.id==='speechProviderForm'){
      if(!accessCode())throw new Error('ابتدا کد دسترسی فضای کاری را تأیید کنید.');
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
