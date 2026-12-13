'use strict';
// Only approved general preferences leave this dialog for persistent storage.
let minutesLearningRevision=0;
const learningKinds={style:'سبک نگارش',terminology:'واژه‌گزینی',coverage:'پوشش موضوعات'};
let learningProposal=null;

function minutesLearningTools(m){
 if(m.sample)return '';
 return `<div class="form-actions spacer">${m.status!=='closed'&&m.minutesDraft?`<button class="secondary small" data-learning="suggest" data-meeting="${m.id}">یادگیری از اصلاح من</button>`:''}<button class="text-button" data-learning="manage" data-meeting="${m.id}">آموخته‌های اشوین</button></div>`;
}
async function loadMinutesLearning(){
 const profile=await speechRequest('/learning');
 if(!Number.isInteger(profile.revision)||!Array.isArray(profile.rules))throw Error('دریافت آموخته‌ها کامل نشد.');
 minutesLearningRevision=profile.revision;return profile;
}
async function learningAccess(){
 if(typeof ensureSpeechAccess==='function'&&!await ensureSpeechAccess())throw Error('دسترسی خصوصی پردازش لازم است.');
}
function learningRuleFields(rule,i,proposal=false){
 return `<fieldset class="spacer"><legend>آموخته ${i+1}</legend><label class="checkbox-label"><input type="checkbox" name="enabled-${i}" ${rule.enabled?'checked':''}>${proposal?'این قاعده را برای جلسات بعد یاد بگیر':'فعال در گزارش‌های بعدی'}</label><label class="field">نوع<select name="kind-${i}">${Object.entries(learningKinds).map(([key,label])=>`<option value="${key}" ${rule.kind===key?'selected':''}>${label}</option>`).join('')}</select></label><label class="field">قاعده عمومی<textarea name="text-${i}" rows="2" maxlength="300" required>${esc(rule.text)}</textarea></label>${proposal?'':`<label class="checkbox-label"><input type="checkbox" name="remove-${i}">حذف این آموخته</label>`}</fieldset>`;
}
async function showLearningManager(){
 await learningAccess();const profile=await loadMinutesLearning();
 modal('آموخته‌های خصوصی اشوین',`<p>این قواعد فقط در فضای کاری خصوصی شما نگهداری می‌شوند و هنگام تهیه گزارش به سرویس تحلیل متن ارسال می‌شوند. نام‌ها، اعداد، هویت صدا و مصوبات جلسه را در اینجا ننویسید.</p><p class="faint">غیرفعال یا حذف کردن، گزارش‌های قبلی را تغییر نمی‌دهد. برای اعمال ترجیحات تازه روی یک جلسه قدیمی، آن را بازسازی کنید.</p><form id="learningManageForm" data-revision="${profile.revision}">${profile.rules.map((r,i)=>learningRuleFields(r,i)).join('')||'<p>هنوز آموخته تأییدشده‌ای ندارید. متن صورت‌جلسه را اصلاح کنید و «یادگیری از اصلاح من» را بزنید.</p>'}<input type="hidden" name="ids" value="${esc(JSON.stringify(profile.rules.map(r=>r.id)))}">${profile.rules.length?formActions('ذخیره آموخته‌ها'):''}</form>`);
}
function showLearningCorrection(m){
 if(m.sample||m.status==='closed'||!m.minutesDraft)return;
 const before=m.minutesLearningBaseline||minutesPlainText(m);
 const after=document.getElementById('minutesEditor')?.value||m.minutes||before;
 modal('یادگیری از اصلاح صورت‌جلسه',`<p>دو متن را بررسی کنید و فقط بخش اصلاح‌شده مورد نظر را نگه دارید. اشوین از تفاوت آن‌ها قواعد نگارشی پیشنهاد می‌دهد؛ هیچ پیشنهادی بدون تأیید شما فعال نمی‌شود.</p><form id="learningSuggestForm" data-meeting="${m.id}"><label class="field">پیش از اصلاح<textarea name="before" rows="5" maxlength="24000" required>${esc(before)}</textarea></label><label class="field">نسخه اصلاح‌شده شما<textarea name="after" rows="6" maxlength="24000" required>${esc(after)}</textarea></label><p class="faint">این کار خودِ مدل را آموزش نمی‌دهد. متن‌های مقایسه در حافظه سرور نگهداری نمی‌شوند؛ فقط قواعد تأییدشده می‌مانند. اطلاعات خاص این جلسه نباید به جلسات دیگر تعمیم یابد.</p><label class="checkbox-label"><input name="consent" type="checkbox" required>با ارسال این دو متن به ${textAnalysisProviderLabel()} برای پیشنهاد آموخته موافقم.</label>${formActions('پیشنهاد آموخته از این اصلاح')}</form>`);
}
async function suggestMinutesLearning(data){
 if(data.consent!==true)throw Error('تأیید ارسال دو متن لازم است.');
 if(normalizeMinutesText(data.before)===normalizeMinutesText(data.after))throw Error('دو متن یکسان‌اند؛ ابتدا صورت‌جلسه را اصلاح کنید.');
 await learningAccess();
 const profile=await loadMinutesLearning();
 const value=await speechRequest('/learning/suggestions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(!Array.isArray(value.rules)||value.rules.length>4)throw Error('پیشنهاد یادگیری معتبر نیست.');
 learningProposal={profile,rules:value.rules};
 return value;
}
function showLearningProposal(){
 const rules=learningProposal?.rules||[];
 modal('تأیید آموخته‌های پیشنهادی',`<p>فقط قواعد عمومیِ درست را انتخاب کنید. متن هر قاعده قابل اصلاح است؛ نام اشخاص، واقعیت جلسه، مبلغ و تاریخ را حذف کنید.</p>${rules.length?`<form id="learningApproveForm">${rules.map((r,i)=>learningRuleFields({...r,enabled:false},i,true)).join('')}${formActions('یادگیری موارد انتخاب‌شده')}</form>`:'<p>از این تغییر، قاعده عمومی مطمئنی پیدا نشد. اصلاح‌های مربوط به واقعیت همان جلسه به آموخته همیشگی تبدیل نمی‌شوند.</p>'}`);
}
function learningRulesFromForm(data,rules,proposal=false){
 return rules.flatMap((r,i)=>{
  const enabled=data.get('enabled-'+i)==='on';
  if(data.get('remove-'+i)==='on'||(proposal&&!enabled))return [];
  return [{id:proposal?'learn-'+uid():r.id,kind:String(data.get('kind-'+i)),text:String(data.get('text-'+i)||'').trim(),enabled}];
 });
}
async function saveMinutesLearning(profile,rules){
 const value=await speechRequest('/learning',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:profile.revision,rules})});
 if(!Number.isInteger(value.revision))throw Error('ذخیره آموخته‌ها تأیید نشد.');
 minutesLearningRevision=value.revision;return value;
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-learning]');if(!b)return;
 const m=meeting(b.dataset.meeting);if(!m||m.sample)return;
 try{if(b.dataset.learning==='manage')await showLearningManager();else if(b.dataset.learning==='suggest'){await learningAccess();showLearningCorrection(m);}}
 catch(error){toast(error.message);}
});
document.addEventListener('submit',async e=>{
 const form=e.target;if(!['learningSuggestForm','learningApproveForm','learningManageForm'].includes(form.id))return;
 e.preventDefault();const data=new FormData(form),button=form.querySelector('[type="submit"]');
 if(button)button.disabled=true;
 try{
  if(form.id==='learningSuggestForm'){
   const m=meeting(form.dataset.meeting);if(!m||m.sample||m.status==='closed')throw Error('جلسه قابل اصلاح نیست.');
   if(button)button.textContent='در حال مقایسه اصلاح‌ها…';
   await suggestMinutesLearning({consent:data.get('consent')==='on',before:String(data.get('before')||''),after:String(data.get('after')||'')});
   showLearningProposal();return;
  }
  if(form.id==='learningApproveForm'){
   if(!learningProposal)throw Error('پنجره پیشنهاد را دوباره باز کنید.');
   const {profile,rules}=learningProposal;
   const additions=learningRulesFromForm(data,rules,true).filter(x=>!profile.rules.some(r=>normalizeMinutesText(r.text)===normalizeMinutesText(x.text)));
   if(!additions.length)throw Error('حداقل یک قاعده جدید را انتخاب کنید.');
   await saveMinutesLearning(profile,[...profile.rules,...additions]);learningProposal=null;
  }else{
   const ids=JSON.parse(String(data.get('ids')));
   await saveMinutesLearning({revision:Number(form.dataset.revision)},learningRulesFromForm(data,ids.map(id=>({id}))));
  }
  document.getElementById('dialog').close();toast('آموخته‌ها ذخیره شدند؛ گزارش‌های تازه از آن‌ها استفاده می‌کنند.');
 }catch(error){toast(error.message);}
 finally{if(button?.isConnected){button.disabled=false;if(form.id==='learningSuggestForm')button.textContent='پیشنهاد آموخته از این اصلاح';}}
});
