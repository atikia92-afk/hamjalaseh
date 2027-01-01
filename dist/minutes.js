'use strict';
const minutesLoads=new Map();
const minutesPollers=new Map();
function normalizeMinutesText(text){return String(text).replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/\u200c/g,' ').replace(/\s+/g,' ').trim();}
function minutesNeedsReview(s){return !s.reviewed&&((s.reviewReasons||[]).includes('low_confidence')||/[0-9۰-۹٠-٩]|\b(?:درصد|میلیون|میلیارد)\b/.test(s.text)||/(?:^|\s)(ده|بیست|سی|چهل|پنجاه|صد|هزار)(?:\s|$)/.test(s.text));}
function minutesProgress(m){
 const pending=minutesLoads.get(m.id);
 if(!pending?.message)return '';
 return `<p class="muted" role="status">${esc(pending.message)}</p>`;
}
function minutesReviewTools(m){
 const r=minutesRecording(m);
 if(!r)return '';
 const pending=minutesLoads.get(m.id),open=m.status!=='closed';
 return `${m.minutesPrevious?`<button data-minutes="previous" data-meeting="${m.id}">مشاهده نسخه قبلی</button>`:''}
  ${open?`<button data-minutes="text-review" data-meeting="${m.id}">بازبینی متن و اعداد</button>`:''}
  ${open&&m.minutesDraft&&!pending?.busy&&!pending?.waiting?`<button data-minutes="rebuild" data-meeting="${m.id}">تهیه دوباره صورت‌جلسه</button>`:''}
  ${typeof minutesLearningTools==='function'?minutesLearningTools(m):''}`;
}
function minutesRevisionNotice(m){
 if(m.status==='closed'||!m.minutesDraft||(m.minutesDraft.textRevision||0)===minutesRevision(minutesRecording(m)))return '';
 return '<p class="revision-note">متن گفت‌وگو اصلاح شده است. برای به‌روز کردن گزارش، از منوی «بیشتر» گزینه «تهیه دوباره صورت‌جلسه» را بزنید.</p>';
}
function minutesQualityHtml(m,interactive=true){
 const d=m.minutesDraft,changes=interactive?d.quality?.changes||[]:[];
 const warnings=d.warnings||[];
 if(!warnings.length&&!changes.length)return '';
 return `<details class="report-notes"><summary>نکات بازبینی</summary>${warnings.map(x=>`<p>${esc(x)}</p>`).join('')}
  ${changes.length?`<details><summary>اصلاح‌های خودکار</summary>${changes.map(x=>`<p>${esc(x)}</p>`).join('')}</details>`:''}</details>`;
}
async function showMinutesRegenerate(m){
 if(m.status==='closed')return;
 if(typeof ensureSpeechAccess==='function'&&!await ensureSpeechAccess()){toast('برای تهیه صورت‌جلسه دوباره وارد شوید.');return;}
 try{speechStatus=await speechRequest('/status');if(typeof loadMinutesLearning==='function')await loadMinutesLearning();}catch(e){toast(e.message);return;}
 if(!minutesGenerationReady()){toast('تولید خودکار هنوز فعال نیست.');return;}
 modal('تهیه دوباره صورت‌جلسه',`<p>متن فعلی برای استخراج موضوعات، ساخت گزارش و بازبینی تصمیم‌ها به ${textAnalysisProviderLabel()} ارسال می‌شود. فایل صوتی دوباره ارسال نمی‌شود.</p><p class="faint">نسخه فعلی و یادداشت‌ها حفظ می‌شوند. پیگیری‌های قبلی تغییر نمی‌کنند.</p><form id="minutesRegenerateForm" data-meeting="${m.id}"><label class="checkbox-label"><input type="checkbox" name="consent" required>با ارسال متن این جلسه برای تهیه و بازبینی صورت‌جلسه موافقم.</label>${formActions('تهیه صورت‌جلسه')}</form>`);
}
async function rebuildMinutes(m,consent){
 if(m.status==='closed')throw new Error('صورت‌جلسه بسته است.');
 if(!consent)throw new Error('تأیید ارسال متن لازم است.');
 const r=minutesRecording(m);if(!r)throw new Error('متن جلسه آماده نیست.');
 const revision=minutesRevision(r);
 const learningRevision=typeof minutesLearningRevision==='number'?minutesLearningRevision:0;
 if(!r.minutesRequest||r.minutesRequest.revision!==revision||r.minutesRequest.version!=='review-v2'||(r.minutesRequest.learningRevision||0)!==learningRevision||(r.minutesJob?.id&&m.minutesDraft?.sourceJobId===r.minutesJob.id))r.minutesRequest={id:'text-'+uid(),revision,version:'review-v2',learningRevision};
 if(save()===false)throw new Error('ذخیره درخواست در مرورگر انجام نشد؛ ابتدا از اطلاعات جلسه خروجی بگیرید.');minutesLoads.set(m.id,{busy:true,message:'در حال ارسال متن اصلاح‌شده…'});refreshMinutesPanel(m);
 try{
  const job=await speechRequest('/text-jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:true,requestId:r.minutesRequest.id,segments:r.processing.result.segments.map(s=>({text:s.text,speaker:s.speaker,start:s.start,end:s.end??s.start,reviewed:s.reviewed===true,reviewReasons:s.reviewReasons||[]}))})});
  if(minutesRecording(m)!==r||minutesRevision(r)!==revision)throw new Error('فایل یا متن هنگام ارسال تغییر کرده است؛ دوباره بازسازی کنید.');
  r.minutesJob={id:job.id,revision};save();minutesLoads.delete(m.id);await loadMinutes(m,true,true);
 }catch(e){minutesLoads.set(m.id,{message:e.message});refreshMinutesPanel(m);throw e;}
}
function applyMinutesTextCorrection(m,index,text){
 if(m.status==='closed')throw new Error('صورت‌جلسه بسته است.');
 const r=minutesRecording(m),s=r?.processing.result.segments[index];
 if(!s||typeof text!=='string'||!text.trim()||text.length>10000)throw new Error('متن معتبر و غیرخالی وارد کنید.');
 if(minutesLoads.get(m.id)?.busy||minutesLoads.get(m.id)?.waiting)throw new Error('ابتدا منتظر پایان بازسازی جاری بمانید.');
 const before={...s},revision=r.textRevision,rows=m.transcript.filter(t=>t.sourceJobId===r.processing.id&&t.start===s.start&&(t.anonymousSpeaker===s.speaker||(!t.anonymousSpeaker&&t.speaker===r.speakerMap?.[s.speaker]))),texts=rows.map(t=>t.text);
 if(s.originalText===undefined)s.originalText=s.text;
 const changed=s.text!==text.trim();s.text=text.trim();s.reviewed=true;
 for(const t of m.transcript)if(t.sourceJobId===r.processing.id&&t.start===s.start&&(t.anonymousSpeaker===s.speaker||(!t.anonymousSpeaker&&t.speaker===r.speakerMap?.[s.speaker])))t.text=s.text;
 if(changed){r.textRevision=minutesRevision(r)+1;minutesLoads.delete(m.id);}
 if(save()===false){for(const key of Object.keys(s))delete s[key];Object.assign(s,before);r.textRevision=revision;rows.forEach((t,i)=>t.text=texts[i]);throw new Error('اصلاح متن ذخیره نشد؛ ابتدا فضای مرورگر را آزاد یا خروجی دریافت کنید.');}return changed;
}
async function minutesReviewAudio(m,index){const r=minutesRecording(m),s=r?.processing.result.segments[index],audio=document.getElementById('minutesReviewAudio');if(!s||!audio)return;try{const blob=await dbGet(r.id);if(blob&&audio.isConnected){audio.src=blobUrl(blob);audio.addEventListener('loadedmetadata',()=>{audio.currentTime=s.start;},{once:true});}else{audio.hidden=true;const note=document.getElementById('minutesAudioMissing');if(note)note.hidden=false;}}catch{audio.hidden=true;}}
function showMinutesTextReview(m,attention=true,index=null){
 const r=minutesRecording(m);if(!r||m.status==='closed')return;
 const segments=r.processing.result.segments;let choices=segments.map((s,i)=>({s,i})).filter(x=>!attention||minutesNeedsReview(x.s));
 if(index!==null)choices=segments.map((s,i)=>({s,i}));
 if(!choices.length){modal('بازبینی متن و اعداد',`<p>بخش بررسی‌نشده‌ای با عدد یا واژه کم‌اطمینان پیدا نشد. می‌توانید همه گفت‌وگوها را بررسی کنید.</p><button class="secondary" data-minutes="text-all" data-meeting="${m.id}">نمایش همه بخش‌ها</button>`);return;}
 const selected=index===null?choices[0].i:index,s=segments[selected];if(!s)return;
 modal('بازبینی متن با صدای جلسه',`<p class="faint">اعداد و واژه‌های کم‌اطمینان را با صدا بررسی کنید. اشوین متن را حدس نمی‌زند؛ فقط اصلاح شما ذخیره می‌شود.</p><form id="minutesTextReviewForm" data-meeting="${m.id}" data-revision="${minutesRevision(r)}" data-record="${r.id||r.processing.id}"><label class="field">بخش گفت‌وگو<select name="index" data-minutes-text-choice="${m.id}">${choices.map(x=>`<option value="${x.i}" ${x.i===selected?'selected':''}>${formatSpeechTime(x.s.start)} · ${esc(x.s.text.slice(0,65))}</option>`).join('')}</select></label><p id="minutesTextSpeaker">${esc(minutesOwner(m,s.speaker))}</p><audio id="minutesReviewAudio" controls preload="metadata" class="speaker-review-audio"></audio><p id="minutesAudioMissing" class="faint" hidden>صدای این فایل در این مرورگر موجود نیست.</p><label class="field">متن این بخش<textarea name="text" rows="5" maxlength="10000" required>${esc(s.text)}</textarea></label>${s.originalText!==undefined?`<details><summary>متن پیش از اصلاح</summary><p>${esc(s.originalText)}</p></details>`:""}<p class="faint">اصلاح متن، نام گوینده یا بخش انتخاب حاضران را تغییر نمی‌دهد. گزارش قبلی پس از اصلاح، نیاز به بازسازی دارد.</p>${formActions('تأیید و ذخیره متن')}</form>${attention?`<button class="text-button" data-minutes="text-all" data-meeting="${m.id}">نمایش همه بخش‌ها</button>`:''}`);
 minutesReviewAudio(m,selected);
}
document.addEventListener('change',e=>{const choice=e.target.closest('[data-minutes-text-choice]');if(!choice)return;const m=meeting(choice.dataset.minutesTextChoice);if(m)showMinutesTextReview(m,false,Number(choice.value));});
document.addEventListener('submit',async e=>{const form=e.target;if(!['minutesRegenerateForm','minutesTextReviewForm'].includes(form.id))return;e.preventDefault();const data=new FormData(form),m=meeting(form.dataset.meeting);if(!m)return;const button=form.querySelector('[type="submit"]');if(button)button.disabled=true;try{if(form.id==='minutesTextReviewForm'){if((minutesRecording(m)?.id||minutesRecording(m)?.processing.id)!==form.dataset.record||minutesRevision(minutesRecording(m))!==Number(form.dataset.revision))throw new Error('متن تغییر کرده است؛ پنجره را دوباره باز کنید.');const changed=applyMinutesTextCorrection(m,Number(data.get('index')),String(data.get('text')||''));document.getElementById('dialog').close();render();toast(changed?'متن اصلاح شد؛ صورت‌جلسه را بازسازی کنید.':'این بخش تأیید شد.');}else{document.getElementById('dialog').close();await rebuildMinutes(m,data.get('consent')==='on');}}catch(error){toast(error.message);}finally{if(button?.isConnected)button.disabled=false;}});
function textAnalysisProviderLabel(){return speechStatus?.minutesProvider==='cloudflare'?'Cloudflare Workers AI':speechStatus?.minutesProvider==='openai'?'OpenAI':'سرویس تحلیل متنِ تنظیم‌شده روی سرور';}
function refreshWorkflowBanner(m){
 const n=document.getElementById('meetingWorkflow');
 if(n?.dataset.meeting===m.id)n.innerHTML=minutesWorkflowStatus(m);
}
function minutesSourceId(r){return r?.minutesJob?.id||r?.processing?.id;}
function minutesRevision(r){return r?.textRevision||0;}
function minutesWorkflowContent(m){
 const r=[...m.recordings].reverse().find(r=>r.autoMinutes);if(!r)return '';
 const status=r.processing?.status;
 const ready=!!minutesSourceId(r)&&m.minutesDraft?.sourceJobId===minutesSourceId(r)&&(m.minutesDraft.textRevision||0)===minutesRevision(r);
 if(ready)return 'صورت‌جلسه آماده بازبینی و دریافت است.';
 if(status==='done')return m.minutesWorkflow?.message||'متن آماده است. در حال تهیه صورت‌جلسه…';
 if(status==='failed')return r.processing.error||'پردازش کامل نشد. از بخش ضبط و صدا دوباره تلاش کنید.';
 if(status==='processing')return 'در حال تبدیل گفتار فارسی و تفکیک گوینده‌ها…';
 if(status==='submitting')return r.processing.error||'در حال ارسال فایل جلسه…';
 return 'در انتظار ارسال صدا…';
}
function minutesWorkflowStatus(m){
 const r=[...m.recordings].reverse().find(r=>r.autoMinutes);
 if(!r||m.status==='closed'||(typeof tab!=='undefined'&&(tab==='audio'&&r.processing?.status!=='done'||tab==='minutes'&&minutesRecording(m))))return '';
 if(minutesSourceId(r)&&m.minutesDraft?.sourceJobId===minutesSourceId(r))return '';
 return `<div role="status" class="progress-note">${esc(minutesWorkflowContent(m))}</div>`;
}
function minutesWorkflowBanner(m){
 return m&&!m.sample&&m.recordings.some(r=>r.autoMinutes)?`<div id="meetingWorkflow" data-meeting="${m.id}">${minutesWorkflowStatus(m)}</div>`:'';
}
function scheduleMinutesPoll(m,delay=4000){if(minutesPollers.has(m.id))return;minutesPollers.set(m.id,setTimeout(()=>{minutesPollers.delete(m.id);loadMinutes(m,false,true);},delay));}
function followAutomaticMinutes(m,r){if(r.autoMinutes&&r.processing?.status==='done')loadMinutes(m,false,true);}
function resumeMeetingWorkflows(m){if(!m||m.sample||m.status==='closed')return;setTimeout(()=>{for(const r of m.recordings){if(!r.autoMinutes&&!r.minutesJob)continue;if(r.autoMinutes&&['submitting','processing'].includes(r.processing?.status)&&!speechPollers.has(r.id))pollSpeech(m,r);if(r.processing?.status==='done'&&m.minutesDraft?.sourceJobId!==minutesSourceId(r)&&!minutesLoads.get(m.id)?.busy)loadMinutes(m,false,true);}},0);}
function minutesGenerationReady(){return typeof speechStatus!=='undefined'&&speechStatus?.minutesConfigured===true;}
function minutesRecording(m){return [...m.recordings].reverse().find(r=>r.processing?.status==='done'&&r.processing.result?.segments?.length);}
function minutesOwner(m,label){const r=minutesRecording(m);const id=m.transcript.find(t=>t.sourceJobId===r?.processing.id&&t.anonymousSpeaker===label)?.speaker||r?.speakerMap?.[label];return id?nameOf(id):label?'گوینده '+label+' (نام تأیید نشده)':'مسئول تعیین نشده';}
function minutesEvidence(m,item){
 const r=minutesRecording(m);
 const links=(item.segmentIds||[]).map(i=>{
  const s=r?.processing.result.segments[i];
  return s?`<button class="text-button" data-minutes="evidence" data-meeting="${m.id}" data-index="${i}">${formatSpeechTime(s.start)}</button>`:'';
 }).filter(Boolean);
 const review=item.reviewEvidence;
 return links.length||review?`<details class="source"><summary>بخش مرتبط گفت‌وگو</summary>${review?`<blockquote>${esc(review.quote)}</blockquote><p class="faint">${esc(review.reason)}</p>`:''}<div class="minutes-evidence">${links.join('')}</div></details>`:'';
}
function freshActions(m){
 return (m.minutesDraft?.actions||[]).filter((x,i)=>!state.decisions.some(d=>d.meeting===m.id&&(d.minutesSource===m.minutesDraft.sourceJobId+':'+i||normalizeMinutesText(d.text)===normalizeMinutesText(x.text))));
}
function minutesForDisplay(d){
 if(!d||!d.quality?.version?.startsWith('section-'))return d;
 // Clean generated prose only. Preserve the source, editable notes and evidence.
 const clean=s=>s.replace(/^\s*<(?:title|summary)>\s*/i,'').replace(/\s*<\/(?:title|summary)>\s*[,،]?\s*$/i,'').trim();
 const topics=d.topics.map(t=>{
  const title=clean(t.title);let summary=clean(t.summary);
  if(title==='نیازها و درخواست‌ها'){
   summary=summary.split('\n').filter(line=>! /^(?:اکنون |حالا )?(?:جلسه را|موضوع )[^؟?!]* (?:آغاز|شروع|بررسی|مطرح|تمام) می[ ‌]?کنیم[.!]?$/.test(line.trim())).join('\n');
  }
  return {...t,title,summary};
 }).filter(t=>t.summary);
 return {...d,title:clean(d.title),summary:clean(d.summary),topics};
}
function minutesReportHtml(m,interactive=true){
 const d=minutesForDisplay(m.minutesDraft);if(!d)return '';
 const group=(title,items,template,extra='')=>{
  if(!items?.length)return '';
  const rows=items.map(item=>`<section>${template(item)}${interactive?minutesEvidence(m,item):''}</section>`).join('');
  return interactive?`<details class="report-group"><summary>${title}<span>${items.length.toLocaleString('fa-IR')}</span></summary>${rows}${extra}</details>`:`<h3>${title}</h3>${rows}`;
 };
 const edit=interactive&&m.status!=='closed'&&!hasEditedReport(m)?`<button class="text-button" data-minutes="edit" data-meeting="${m.id}">ویرایش</button>`:'';
 const add=interactive&&m.status!=='closed'&&freshActions(m).length?`<button class="secondary small spacer" data-minutes="actions" data-meeting="${m.id}">افزودن به پیگیری‌ها</button>`:'';
 const approved=d.decisions.filter(x=>x.status==='agreed'),proposed=d.decisions.filter(x=>x.status!=='agreed');
 const text=x=>`<p>${esc(x.text)}</p>`;
 return `<div class="minutes-report">
  <div class="report-heading"><h2>${esc(d.title)}</h2>${edit}</div>
  <p class="minutes-summary">${esc(d.summary)}</p>
  ${group('تصمیم‌ها',approved,text)}
  ${group('اقدام‌ها',d.actions,x=>`<p>${esc(x.text)}</p><p class="faint">${esc(minutesOwner(m,x.ownerSpeaker))}${x.dueText?' · '+esc(x.dueText):''}</p>`,add)}
  ${group('پیشنهادها',proposed,text)}
  ${group('محورهای گفت‌وگو',d.topics,x=>`<h4>${esc(x.title)}</h4><p>${esc(x.summary).replace(/\n/g,'<br>')}</p>`)}
  ${group('پرسش‌های باز',d.openQuestions,text)}
  ${minutesQualityHtml(m,interactive)}
 </div>`;
}
function minutesPanel(m){
 if(m.sample||!minutesRecording(m))return '';
 const r=minutesRecording(m);
 if(m.minutesDraft&&m.minutesDraft.sourceJobId!==r.processing.id&&m.minutesDraft.sourceJobId!==minutesSourceId(r)&&m.minutesDraft.recordingId!==(r.id||r.processing.id)){
  m.minutesPrevious=m.minutesDraft;delete m.minutesDraft;minutesLoads.delete(m.id);
 }
 if(m.status!=='closed')setTimeout(()=>loadMinutes(m),0);
 return `<div id="minutesIntelligence" data-meeting="${m.id}" class="minutes-intelligence">${minutesPanelContent(m)}</div>`;
}
function hasEditedReport(m){
 return !!m.minutes.trim()&&(!m.minutesDraft||!!m.minutesLearningBaseline);
}
function minutesPanelContent(m){
 const progress=minutesProgress(m);
 if(m.minutesDraft){
  const report=minutesReportHtml(m);
  const revised=hasEditedReport(m);
  const manual=m.minutes.trim()?`<div class="minutes-body">${esc(m.minutes)}</div>`:'';
  const edit=revised&&m.status!=='closed'?`<button class="text-button" data-minutes="edit" data-meeting="${m.id}">ویرایش صورت‌جلسه</button>`:'';
  return progress+minutesRevisionNotice(m)+(revised?
   `${edit}${manual}<details class="report-notes"><summary>گزارش خودکار اشوین</summary>${report}</details>`:
   `${report}${manual?`<details class="report-notes"><summary>یادداشت جلسه</summary>${manual}</details>`:''}`);
 }
 const pending=minutesLoads.get(m.id);
 if(pending?.busy||pending?.waiting)return progress;
 const ready=minutesGenerationReady();
 const manual=typeof manualMinutes==='function'?manualMinutes(m):'';
 if(m.status==='closed')return manual;
 const action=ready?`<button class="primary small" data-minutes="generate" data-meeting="${m.id}">تولید صورت‌جلسه از متن</button>`:
  typeof workspaceLogin==='function'&&typeof speechAccessState!=='undefined'&&speechAccessState==='missing'?`<a class="secondary small" href="${esc(workspaceLogin(m.id))}">ورود برای تهیه صورت‌جلسه</a>`:
  '<p class="muted">تولید خودکار هنوز فعال نیست.</p>';
 return `<div class="generate">${progress}${action}</div>${manual}`;
}
function refreshMinutesPanel(m){
 if(typeof route==='function'&&route()[1]!==m.id)return;
 const n=document.getElementById('minutesIntelligence');
 if(n?.dataset.meeting===m.id)n.innerHTML=minutesPanelContent(m);
 const download=document.getElementById('reportDownload'),menu=document.getElementById('meetingOptions');
 if(download)download.innerHTML=reportDownload(m);
 if(menu){menu.innerHTML=meetingMenu(m);if(typeof workspaceRefresh==='function')workspaceRefresh();}
 refreshWorkflowBanner(m);
}
async function loadMinutes(m,generate=false,force=false){
 const r=minutesRecording(m);if(!r||m.status==='closed')return;
 const jobId=minutesSourceId(r),revision=minutesRevision(r);if(revision!==(r.minutesJob?.revision||0))return;if((m.minutesDraft?.sourceJobId===jobId&&(m.minutesDraft.textRevision||0)===revision)||minutesLoads.get(m.id)?.busy||(!force&&minutesLoads.has(m.id)))return;
 minutesLoads.set(m.id,{busy:true,sourceJobId:jobId,message:generate?'در حال دسته‌بندی و تحلیل متن…':'در حال دریافت پیش‌نویس…'});refreshMinutesPanel(m);
 try{
  let d;
  try{d=await speechRequest('/jobs/'+jobId+'/minutes',{method:generate?'POST':'GET'});}
  catch(e){if(e.code==='minutes_missing'&&r.autoMinutes)d=await speechRequest('/jobs/'+jobId+'/minutes',{method:'POST'});else throw e;}
  if(d.sourceJobId!==jobId)throw new Error('این پیش‌نویس مربوط به فایل فعلی نیست.');
  if(minutesSourceId(minutesRecording(m))!==jobId||minutesRevision(r)!==revision){if(minutesLoads.get(m.id)?.sourceJobId===jobId)minutesLoads.delete(m.id);return;}
  if(['queued','running'].includes(d.status)){m.minutesWorkflow={status:d.status,message:d.message};minutesLoads.set(m.id,{message:d.message,waiting:true});scheduleMinutesPoll(m);}
  else{
   if(!Array.isArray(d.topics)||!Array.isArray(d.actions))throw new Error('پیش‌نویس دریافتی کامل نیست.');
   if(minutesSourceId(minutesRecording(m))!==jobId||minutesRevision(r)!==revision)return;
   if(m.minutesDraft&&m.minutesDraft.sourceJobId!==d.sourceJobId)m.minutesPrevious={...m.minutesDraft};d.recordingId=r.id||r.processing.id;d.textRevision=revision;m.minutesDraft=d;m.minutesWorkflow={status:'done',message:'صورت‌جلسه آماده بازبینی و دریافت است.'};minutesLoads.set(m.id,{message:''});
   if(minutesPollers.has(m.id)){clearTimeout(minutesPollers.get(m.id));minutesPollers.delete(m.id);}
  }
  save();
 }catch(e){const message=e.code==='minutes_missing'?'هنوز پیش‌نویسی برای این جلسه آماده نشده است.':e.message;minutesLoads.set(m.id,{message});m.minutesWorkflow={status:e.code==='minutes_not_configured'?'blocked':'failed',message};save();try{speechStatus=await speechRequest('/status');}catch{}if(r.autoMinutes&&(!e.code||['minutes_not_configured','minutes_busy'].includes(e.code)))scheduleMinutesPoll(m,30000);}
 refreshMinutesPanel(m);
}
function minutesPlainText(m){
 const d=minutesForDisplay(m.minutesDraft);
 const group=(label,items,template)=>items.length?[label,...items.map(template)]:[];
 return [d.title,d.summary,...group('محورهای گفت‌وگو',d.topics,x=>x.title+'\n'+x.summary),
  ...group('تصمیم‌ها و پیشنهادها',d.decisions,x=>(x.status==='agreed'?'توافق: ':'پیشنهاد: ')+x.text),
  ...group('اقدامات',d.actions,x=>x.text+'\n'+minutesOwner(m,x.ownerSpeaker)+' | مهلت: '+(x.dueText||'تعیین نشده')),
  ...group('پرسش‌های باز',d.openQuestions,x=>x.text)].join('\n\n');
}
function editMinutesDraft(m){
 const original=minutesPlainText(m);
 const text=hasEditedReport(m)?m.minutes:[m.minutes,original].filter(Boolean).join('\n\n');
 modal('ویرایش صورت‌جلسه',`<form id="editMinutesForm" data-meeting="${m.id}" data-source="${esc(m.minutesDraft.sourceJobId)}">
  <label class="field">متن صورت‌جلسه<textarea class="minutes-editor" name="text" rows="14" maxlength="180000" required>${esc(text)}</textarea></label>
  <p class="faint">پس از ذخیره، نسخه ویرایش‌شده برای دانلود و تأیید استفاده می‌شود. گزارش خودکار هم در دسترس می‌ماند.</p>
  ${formActions('ذخیره تغییرات')}</form>`);
}
document.addEventListener('submit',e=>{
 const form=e.target;if(form.id!=='editMinutesForm')return;
 e.preventDefault();
 const m=meeting(form.dataset.meeting);
 if(!m||m.status==='closed'||!m.minutesDraft||m.minutesDraft.sourceJobId!==form.dataset.source){toast('نسخه جلسه تغییر کرده است. صفحه را دوباره باز کنید.');return;}
 const text=String(new FormData(form).get('text')||'').trim();
 if(!text){toast('متن نباید خالی باشد.');return;}
 const old={minutes:m.minutes,status:m.status,minutesLearningBaseline:m.minutesLearningBaseline};
 if(!m.minutesLearningBaseline)m.minutesLearningBaseline=[m.minutes,minutesPlainText(m)].filter(Boolean).join('\n\n');
 m.minutes=text;m.status='draft';
 if(save()===false){Object.assign(m,old);return;}
 document.getElementById('dialog').close();render();toast('تغییرات ذخیره شد.');
});
function minutesDocument(m){
 const people=m.people.map(nameOf).join('، ');
 const content=hasEditedReport(m)?`<div class="written">${esc(m.minutes)}</div>`:minutesReportHtml(m,false);
 return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.title)}</title>
 <style>body{font:16px/2 Tahoma,sans-serif;max-width:860px;margin:32px auto;padding:24px;color:#203936}header{border-bottom:2px solid #286e61;padding-bottom:18px}h1{font-size:24px}h2,h3,b{color:#16685c}h3{border-bottom:1px solid #dfeae6}h4,p{margin:.5em 0}section{padding:8px 0}small,.faint{color:#536960}.minutes-summary,.written{white-space:pre-line;overflow-wrap:anywhere;margin:24px 0}details{font-size:14px;margin:24px 0}@media print{body{margin:0;padding:0;font-size:12pt}h3,h4{break-after:avoid}section{break-inside:avoid}}</style></head>
 <body><header><b>اشوین</b> · ${m.status==='closed'?'صورت‌جلسه تأییدشده':'پیش‌نویس صورت‌جلسه'}<h1>${esc(m.title)}</h1>
 <small>${dateText(m.date,{year:'numeric'})}${people?' · حاضران ثبت‌شده &nbsp; '+esc(people):''}</small></header>${content}</body></html>`;
}
function exportMinutesHtml(m){
 const url=URL.createObjectURL(new Blob(['\ufeff'+minutesDocument(m)],{type:'text/html;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download='صورت‌جلسه-'+m.title.replace(/[\\/:*?"<>|]/g,'-')+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-minutes]');if(!b)return;const m=meeting(b.dataset.meeting);if(!m)return;const action=b.dataset.minutes;
 if(action==='export'&&(m.minutesDraft||m.minutes.trim())){exportMinutesHtml(m);return;}
 if(action==='previous'&&m.minutesPrevious){modal('نسخه قبلی صورت‌جلسه',`<p class="faint">نسخه قبلی برای مقایسه نگه داشته شده است.</p><pre style="white-space:pre-wrap;font:inherit">${esc(minutesPlainText({...m,minutesDraft:m.minutesPrevious}))}</pre>`);return;}
 if(action==='evidence'){const r=minutesRecording(m),s=r.processing.result.segments[Number(b.dataset.index)];if(!s)return;modal('ارجاع به گفت‌وگو',`<p>${esc(minutesOwner(m,s.speaker))} · ${formatSpeechTime(s.start)}</p><p>${esc(s.text)}</p>${m.status!=='closed'?`<button class="secondary small" data-minutes="text-edit" data-meeting="${m.id}" data-index="${b.dataset.index}">اصلاح متن این بخش</button>`:''}<audio id="speakerReviewAudio" hidden controls class="speaker-review-audio"></audio>`);try{const blob=await dbGet(r.id);const a=document.getElementById('speakerReviewAudio');if(blob&&a){a.hidden=false;a.src=blobUrl(blob);a.addEventListener('loadedmetadata',()=>{a.currentTime=s.start;},{once:true});}}catch{}return;}
 if(m.status==='closed'){toast('ابتدا صورت‌جلسه را بازگشایی کنید.');return;}
 if(action==='edit'&&m.minutesDraft){editMinutesDraft(m);return;}
 if(action==='generate'){if(!minutesGenerationReady()){toast('تولید خودکار صورت‌جلسه هنوز توسط مدیر فعال نشده است.');return;}await showMinutesRegenerate(m);return;}
 if(action==='rebuild'){await showMinutesRegenerate(m);return;}
 if(action==='text-review'){showMinutesTextReview(m);return;}
 if(action==='text-all'){showMinutesTextReview(m,false);return;}
 if(action==='text-edit'){showMinutesTextReview(m,false,Number(b.dataset.index));return;}
 if(action==='actions'&&m.minutesDraft&&(m.minutesDraft.textRevision||0)!==minutesRevision(minutesRecording(m))){toast('ابتدا صورت‌جلسه را با متن اصلاح‌شده بازسازی کنید.');return;}
 if(action==='actions'&&m.minutesDraft){let count=0;m.minutesDraft.actions.forEach((x,i)=>{const source=m.minutesDraft.sourceJobId+':'+i;if(!freshActions(m).includes(x))return;const r=minutesRecording(m);state.decisions.push({id:uid(),meeting:m.id,text:x.text,owner:r.speakerMap?.[x.ownerSpeaker]||null,due:'',done:false,minutesSource:source});count++;});save();render();toast(count?'اقدامات اضافه شدند؛ مسئول و مهلت‌های نامشخص را تعیین کنید.':'اقدامات قبلاً اضافه شده‌اند.');}
});
