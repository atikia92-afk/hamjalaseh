'use strict';
function minutesImportTools(m){return !m.sample&&m.status!=='closed'?`<button class="secondary small" data-minutes-import="${m.id}">بارگذاری نسخه آماده</button>`:'';}
function minutesImportSource(segments){
 const labels=[];
 const turns=segments.map(s=>{
  const speaker=s.speaker??null;
  if(speaker!==null&&!labels.includes(speaker))labels.push(speaker);
  if(typeof s.text!=='string'||!Number.isFinite(s.start)||s.start<0)throw Error('متن منبع معتبر نیست.');
  return {speaker:speaker===null?null:labels.indexOf(speaker),second:Math.floor(s.start),text:normalizeMinutesText(s.text.normalize('NFC'))};
 });
 return {labels,turns};
}
async function minutesImportHash(text){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');}
async function minutesSourceFingerprint(segments){return minutesImportHash(JSON.stringify(minutesImportSource(segments).turns));}
function minutesImportReport(value,segments,sourceLabels){
 if(!value||typeof value!=='object'||Array.isArray(value)||!Array.isArray(sourceLabels))throw Error('ساختار گزارش معتبر نیست.');
 const current=minutesImportSource(segments).labels;
 if(sourceLabels.length!==current.length||new Set(sourceLabels).size!==sourceLabels.length||sourceLabels.some(x=>typeof x!=='string'))throw Error('برچسب‌های منبع معتبر نیست.');
 const text=(v,max=12000)=>{if(typeof v!=='string'||v.length>max)throw Error('متن گزارش معتبر نیست.');return v;};
 const refs=item=>{
  if(!Array.isArray(item.segmentIds)||!item.segmentIds.length||item.segmentIds.length>30||item.segmentIds.some(i=>!Number.isInteger(i)||i<0||i>=segments.length))throw Error('ارجاع گزارش به متن جلسه معتبر نیست.');
  return [...new Set(item.segmentIds)];
 };
 if(typeof value.sourceJobId!=='string'||!/^[-a-f0-9]{36}$/.test(value.sourceJobId))throw Error('شناسه منبع گزارش معتبر نیست.');
 const clean={sourceJobId:value.sourceJobId,title:text(value.title,200),summary:text(value.summary)};
 for(const group of ['topics','decisions','actions','openQuestions']){
  if(!Array.isArray(value[group])||value[group].length>Math.max(40,segments.length*4))throw Error('بخش‌های گزارش کامل نیستند.');
  clean[group]=value[group].map(x=>{
   if(!x||typeof x!=='object'||Array.isArray(x))throw Error('مورد گزارش معتبر نیست.');
   const item={segmentIds:refs(x)};
   if(group==='topics'){item.title=text(x.title,200);item.summary=text(x.summary);}
   else item.text=text(x.text);
   if(group==='decisions'){if(!['agreed','proposed'].includes(x.status))throw Error('وضعیت تصمیم معتبر نیست.');item.status=x.status;}
   if(group==='actions'){
    if(x.ownerSpeaker!==null&&!sourceLabels.includes(x.ownerSpeaker))throw Error('گوینده مسئول در منبع وجود ندارد.');
    item.ownerSpeaker=x.ownerSpeaker===null?null:current[sourceLabels.indexOf(x.ownerSpeaker)];
    item.dueText=x.dueText===null?null:text(x.dueText,200);
   }
   if(x.reviewEvidence){
    const ev=x.reviewEvidence,i=ev.segmentId;
    if(!Number.isInteger(i)||i<0||i>=segments.length||!item.segmentIds.includes(i))throw Error('شاهد گزارش معتبر نیست.');
    const quote=text(ev.quote,10000);
    if(!normalizeMinutesText(quote)||!normalizeMinutesText(segments[i].text).includes(normalizeMinutesText(quote)))throw Error('نقل‌قول با متن جلسه مطابقت ندارد.');
    item.reviewEvidence={segmentId:i,quote,reason:text(ev.reason,2000)};
   }
   return item;
  });
 }
 if(!Array.isArray(value.warnings)||value.warnings.length>15)throw Error('ملاحظات گزارش معتبر نیست.');
 clean.warnings=value.warnings.map(x=>text(x,2000));
 if(['cloudflare','openai','assistant_reviewed'].includes(value.generatedBy))clean.generatedBy=value.generatedBy;
 if(Number.isFinite(value.generatedAt)&&value.generatedAt>=0)clean.generatedAt=value.generatedAt;
 const q=value.quality;
 if(q){
  if(typeof q!=='object'||!Array.isArray(q.changes)||q.changes.length>40)throw Error('اطلاعات بازبینی گزارش معتبر نیست.');
  clean.quality={version:text(q.version,80),reviewed:q.reviewed===true,changes:q.changes.map(x=>text(x,12000))};
  for(const field of ['chunkCount','inventoryTopics','coverageGaps'])if(Number.isInteger(q[field])&&q[field]>=0)clean.quality[field]=q[field];
  if(q.learning&&Number.isInteger(q.learning.revision)&&q.learning.revision>=0&&Array.isArray(q.learning.ruleIds)&&q.learning.ruleIds.length<=20){
   clean.quality.learning={revision:q.learning.revision,ruleIds:q.learning.ruleIds.map(x=>text(x,100))};
  }
 }
 return clean;
}
async function importMinutesBundle(m,bundle){
 if(m.sample||m.status==='closed')throw Error('ابتدا جلسه واقعی و باز را انتخاب کنید.');
 const r=minutesRecording(m),revision=minutesRevision(r);
 if(!r)throw Error('متن جلسه موجود نیست.');
 if(minutesLoads.get(m.id)?.busy||minutesLoads.get(m.id)?.waiting)throw Error('ابتدا منتظر پایان پردازش جاری بمانید.');
 if(bundle?.format!=='ashvin-minutes-bundle/v1'||bundle.source?.segmentCount!==r.processing.result.segments.length||!Array.isArray(bundle.source?.speakerLabels))throw Error('این فایل نسخه آماده اشوین نیست یا تعداد بخش‌های منبع متفاوت است.');
 const fingerprint=await minutesSourceFingerprint(r.processing.result.segments);
 if(fingerprint!==bundle.source.fingerprint)throw Error('متن یا ترتیب گوینده‌های این گزارش با فایل جلسه فعلی مطابقت ندارد.');
 const report=minutesImportReport(bundle.report,r.processing.result.segments,bundle.source.speakerLabels);
 const digest=await minutesImportHash(JSON.stringify(bundle.report));
 if(minutesRecording(m)!==r||minutesRevision(r)!==revision||m.status==='closed')throw Error('جلسه هنگام خواندن فایل تغییر کرد؛ دوباره بارگذاری کنید.');
 if(minutesLoads.get(m.id)?.busy||minutesLoads.get(m.id)?.waiting)throw Error('پردازش دیگری شروع شده است؛ پس از پایان آن دوباره بارگذاری کنید.');
 if(m.minutesDraft?.importDigest===digest)return false;
 const before={draft:m.minutesDraft,previous:m.minutesPrevious,workflow:m.minutesWorkflow,job:r.minutesJob,load:minutesLoads.get(m.id)};
 if(m.minutesDraft)m.minutesPrevious=JSON.parse(JSON.stringify(m.minutesDraft));
 report.recordingId=r.id||r.processing.id;report.textRevision=revision;report.importDigest=digest;report.importedAt=Date.now();
 m.minutesDraft=report;r.minutesJob={id:report.sourceJobId,revision,imported:true};
 m.minutesWorkflow={status:'done',message:'نسخه آماده در این جلسه ذخیره شد.'};minutesLoads.delete(m.id);
 if(save()===false){
  for(const [key,value] of [['minutesDraft',before.draft],['minutesPrevious',before.previous],['minutesWorkflow',before.workflow]]){if(value===undefined)delete m[key];else m[key]=value;}
  if(before.job===undefined)delete r.minutesJob;else r.minutesJob=before.job;
  if(before.load===undefined)minutesLoads.delete(m.id);else minutesLoads.set(m.id,before.load);
  throw Error('نسخه آماده ذخیره نشد؛ گزارش قبلی حفظ شد.');
 }
 return true;
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-minutes-import]');if(!b)return;
 const m=meeting(b.dataset.minutesImport),r=m&&minutesRecording(m);if(!m||!r||m.sample||m.status==='closed')return;
 modal('بارگذاری نسخه آماده صورت‌جلسه',`<p>فایل نسخه آماده فقط در همین مرورگر خوانده می‌شود؛ صدا یا متن برای تحلیل دوباره ارسال نمی‌شود. مطابقت متن منبع و ارجاع‌ها بررسی می‌شود.</p><p>گزارش فعلی در «مشاهده نسخه قبلی» حفظ می‌شود. یادداشت‌ها، مصوبات و معرفی گوینده‌ها دست‌نخورده می‌مانند. محتوای فایل همچنان برای بازبینی شماست.</p><form id="minutesImportForm" data-meeting="${m.id}" data-record="${r.id||r.processing.id}" data-revision="${minutesRevision(r)}"><label class="field">فایل نسخه آماده اشوین<input type="file" name="report" accept=".json,application/json" required></label>${formActions('نمایش نسخه آماده در جلسه')}</form>`);
});
document.addEventListener('submit',async e=>{
 const form=e.target;if(form.id!=='minutesImportForm')return;e.preventDefault();
 const m=meeting(form.dataset.meeting),r=m&&minutesRecording(m),button=form.querySelector('[type="submit"]');
 if(button)button.disabled=true;
 try{
  const file=form.querySelector('[name="report"]').files[0];
  if(!file||file.size>2*1024*1024)throw Error('فایل JSON معتبر و کوچک‌تر از ۲ مگابایت انتخاب کنید.');
  const raw=await file.text();
  if(!r||(r.id||r.processing.id)!==form.dataset.record||minutesRevision(r)!==Number(form.dataset.revision))throw Error('فایل یا متن جلسه تغییر کرده است.');
  const changed=await importMinutesBundle(m,JSON.parse(raw.replace(/^\uFEFF/,'')));
  document.getElementById('dialog').close();render();toast(changed?'نسخه آماده ذخیره شد؛ برای مقایسه «مشاهده نسخه قبلی» را بزنید.':'همین نسخه قبلاً بارگذاری شده است.');
 }catch(error){toast(error instanceof SyntaxError?'فایل JSON معتبر نیست.':error.message);}
 finally{if(button?.isConnected)button.disabled=false;}
});
