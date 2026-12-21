'use strict';
// Viewing saved meetings must work even if the optional audio module cannot load.
// This fallback never loads or replaces that module and never uploads audio.
(()=>{
 if(typeof syncSpeechAccessUI==='function')return;
 const api='https://atiekiaee.ir/api/ashvin';
 const audioNote='بخش پردازش صدا در این مرورگر بارگیری نشده است؛ جلسات ذخیره‌شده و صورت‌جلسه‌ها همچنان در دسترس‌اند.';
 Object.assign(globalThis,{ashvinAudioModuleUnavailable:true,speechStatus:null,speechAccessState:'unknown',speechAccessPromise:null,initialAudioMeeting:null,speechPollers:new Map()});
 globalThis.speechRequest=async(path,options={})=>{
  const {token='',...rest}=options;
  const response=await fetch(api+path,{...rest,headers:{...(token?{Authorization:'Bearer '+token}:{}),...rest.headers},credentials:'include',signal:AbortSignal.timeout(150000)});
  const data=await response.json().catch(()=>({message:'پاسخ سرور معتبر نیست.'}));
  if(!response.ok){if(response.status===401)speechAccessState='missing';const e=Error(data.message||'ارتباط با فضای خصوصی برقرار نشد.');e.code=data.error;throw e;}
  return data;
 };
 globalThis.ensureSpeechAccess=async()=>{
  if(speechAccessState==='ready')return true;
  if(speechAccessPromise)return speechAccessPromise;
  speechAccessPromise=(async()=>{
   try{const access=await speechRequest('/session');speechAccessState=access.authorized?'ready':'missing';speechStatus=await speechRequest('/status');return access.authorized===true;}
   catch{if(speechAccessState!=='missing')speechAccessState='unavailable';return false;}
   finally{speechAccessPromise=null;}
  })();return speechAccessPromise;
 };
 globalThis.syncSpeechAccessUI=()=>{if(speechAccessState==='unknown')setTimeout(()=>ensureSpeechAccess(),0);};
 globalThis.speechReadiness=()=>audioNote;
 globalThis.formatSpeechTime=seconds=>{const s=Math.max(0,Math.floor(Number(seconds)||0));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');};
 globalThis.processingBanner=()=>`<div class="info-strip">${audioNote}</div>`;
 globalThis.speechRecordControls=()=>`<p class="faint">${audioNote}</p>`;
 globalThis.realMeetingUploadPage=()=>heading('بارگذاری صدای جلسه','جلسات ذخیره‌شده از فضای خصوصی قابل مشاهده‌اند.')+processingBanner()+`<a class="secondary small" href="#meetings">مشاهده جلسات ذخیره‌شده</a>`;
 globalThis.submitSpeech=async()=>{throw Error(audioNote);};
 globalThis.pollSpeech=()=>{};
 document.addEventListener('click',e=>{if(e.target.closest('[data-speech]')){e.preventDefault();toast(audioNote);}});
})();
