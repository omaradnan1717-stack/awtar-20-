/* Local receipt OCR; only confirmed dinar amounts enter the existing calculator. */
function awtarOcrDigits(s){
 return String(s||'').replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
}
function awtarOcrAmount(token){
 const s=awtarOcrDigits(token).trim().replace(/٬/g,',').replace(/٫/g,'.');
 // IQD is booked as whole dinars. Never reinterpret a decimal or a dot as a thousand separator.
 if(!/^(?:\d{1,10}|\d{1,3}(?:,\d{3})+)(?:\.0{1,3})?$/.test(s))return null;
 if(/^\d{1,3}\.000$/.test(s))return null;
 const n=Number(s.replace(/,/g,''));
 return Number.isSafeInteger(n)&&n>0&&n<=1000000000?n:null;
}
// Parse the entire amount field before validating it. Never drop an invalid/zero span
// and never use a secondary charge as the total when the labelled amount is unclear.
function awtarMasterRead(raw){
 const text=awtarOcrDigits(raw),lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 const monetary=/(?:\b(?:amount|total|grand\s*total|paid|purchase)\b|المبلغ|مبلغ|الإجمالي|الاجمالي|إجمالي|اجمالي|المجموع|القيمة|قيمة)/i;
 const currency=/(?:\bIQD\b|د\s*\.?\s*ع(?:\s*\.)?|دينار(?:\s+عراقي)?)/i;
 const ignore=/(?:\b(?:card|pan|rrn|ref(?:erence)?|terminal|merchant|auth|approval|trace|stan|date|time|invoice\s*(?:no|number)|receipt\s*(?:no|number)|transaction\s*(?:id|no|number)|fee|tax|vat|gst|tip|discount|balance|change|cashback|commission|charge|sub[\s-]*total)\b|بطاقة|مرجع|تاريخ|وقت|رقم|عمولة|ضريب[ةه]|خصم|رصيد|باقي|رسوم|القيمة\s+المضافة|المجموع\s+الفرعي)/i;
 const ignored=i=>ignore.test(lines[i]||'') || (i>0&&ignore.test(lines[i-1])&&!/\d/.test(lines[i-1])&&!monetary.test(lines[i]));
 const strip=line=>line
  .replace(/(?:\b(?:grand\s*total|total|amount|paid|purchase|sale|transaction|net)\b|المبلغ|مبلغ|الإجمالي|الاجمالي|إجمالي|اجمالي|المجموع|القيمة|قيمة)/gi,' ')
  .replace(/(?:\bIQD\b|د\s*\.?\s*ع(?:\s*\.)?|دينار(?:\s+عراقي)?)/gi,' ')
  .trim().replace(/^[\s:=]+|[\s:=]+$/g,'').trim();
 const result=(values=[],blocked=false)=>({values:[...new Set(values)].slice(0,8),blocked});
 const explicit=[];
 for(let i=0;i<lines.length;i++){
  if(ignored(i)||!monetary.test(lines[i]))continue;
  let value=strip(lines[i]);
  if(!value){
   if(i+1>=lines.length||ignored(i+1))return result([],true);
   value=strip(lines[i+1]);
  }
  const n=awtarOcrAmount(value);
  if(n===null)return result([],true);
  explicit.push(n);
 }
 if(explicit.length)return result(explicit);
 // With no confirmed total, an ignored charge/card amount makes a standalone currency line unsafe.
 if(lines.some((line,i)=>ignored(i)&&(monetary.test(line)||currency.test(line))))return result([],true);
 const secondary=[];
 for(let i=0;i<lines.length;i++){
  if(ignored(i)||!currency.test(lines[i]))continue;
  const n=awtarOcrAmount(strip(lines[i]));
  if(n===null)return result([],true);
  secondary.push(n);
 }
 if(secondary.length)return result(secondary);
 if(lines.length===1&&/^[\d,.٬٫\s]+$/.test(lines[0])){
  const n=awtarOcrAmount(lines[0]);
  return n===null?result([],true):result([n]);
 }
 return result();
}
function awtarMasterCandidates(raw){return awtarMasterRead(raw).values;}
let awtarOcrFrame=null,awtarOcrIdle=0;
function awtarStopOcrFrame(){clearTimeout(awtarOcrIdle);awtarOcrFrame?.remove();awtarOcrFrame=null;}
function awtarReadMasterPhoto(blob,onProgress,signal,lang='eng'){
 return new Promise((resolve,reject)=>{
  clearTimeout(awtarOcrIdle);
  let frame=awtarOcrFrame;
  if(!frame){
   frame=document.createElement('iframe');
   frame.hidden=true;frame.title='قارئ مبلغ الوصل';frame.sandbox='allow-scripts';
   frame.src='./master-ocr-frame.html?v=20270101-1';
   awtarOcrFrame=frame;
  }
  const job=crypto.randomUUID();let sent=false,done=false,timeout;
  function finish(error,result){
   if(done)return;done=true;clearTimeout(timeout);window.removeEventListener('message',message);signal?.removeEventListener('abort',abort);
   if(error){if(awtarOcrFrame===frame)awtarStopOcrFrame();reject(error);}
   else{awtarOcrIdle=setTimeout(awtarStopOcrFrame,60000);resolve(result);}
  }
  function message(event){
   if(event.source!==frame.contentWindow)return;
   const m=event.data||{};
   if(m.kind==='awtar-ocr-ready'&&!sent){sent=true;frame.contentWindow.postMessage({kind:'awtar-ocr-recognize',job,blob,lang},'*');}
   else if(m.job===job&&m.kind==='awtar-ocr-progress')onProgress(Math.max(0,Math.min(100,Number(m.progress)||0)),m.phase);
   else if(m.job===job&&m.kind==='awtar-ocr-result')finish(null,String(m.text||'').slice(0,12000));
   else if((m.job===job||!m.job)&&m.kind==='awtar-ocr-error')finish(Error('تعذرت القراءة الآلية. اكتب المبلغ من الصورة.'));
  }
  function abort(){finish(Error('أُلغيت القراءة.'));}
  window.addEventListener('message',message);signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted){abort();return;}
  timeout=setTimeout(()=>finish(Error('تأخرت القراءة. اكتب المبلغ من الصورة أو أعد التصوير.')),90000);
  if(!frame.isConnected)document.body.append(frame);
  else {sent=true;frame.contentWindow.postMessage({kind:'awtar-ocr-recognize',job,blob,lang},'*');}
 });
}
async function awtarMasterPhotoBlob(file){
 if(!file||file.size>15000000)throw Error('اختَر صورة واضحة أقل من 15 ميغابايت.');
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();
  await new Promise((ok,no)=>{image.onload=ok;image.onerror=()=>no(Error('تعذر فتح الصورة. جرّب تصوير جديد أو JPG.'));image.src=url;});
  const scale=Math.min(1,2400/Math.max(image.naturalWidth,image.naturalHeight),Math.sqrt(3500000/(image.naturalWidth*image.naturalHeight)));
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round(image.naturalWidth*scale));c.height=Math.max(1,Math.round(image.naturalHeight*scale));
  const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);
  return await new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('تعذر تجهيز الصورة.')),'image/jpeg',.92));
 }finally{URL.revokeObjectURL(url);}
}
function awtarMountMasterOcr(box,form,input,status,isDuplicate){
 const controls=document.createElement('div');
 controls.innerHTML='<div style="display:flex;gap:7px;flex-wrap:wrap;margin:10px 0"><button type="button" data-ocr-camera>📷 صوّر مبلغ الماستر</button><button type="button" class="light" data-ocr-gallery>من الصور</button></div><input data-master-ocr type="file" accept="image/*" capture="environment" hidden><input data-master-ocr type="file" accept="image/*" hidden><div data-ocr-review hidden style="padding:8px;background:#f0f6f3;border-radius:10px"><p role="status" aria-live="polite" data-ocr-status></p><img data-ocr-preview alt="صورة المبلغ للمراجعة" style="display:block;max-width:100%;max-height:240px;margin:auto;object-fit:contain"><div data-ocr-candidates style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0"></div><button type="button" class="light" data-ocr-manual>إدخال يدوي الآن</button> <button type="button" class="light" data-ocr-cancel>إلغاء الصورة</button><p>تأكد من المبلغ ثم اضغط إضافة الوصل؛ الصورة لا تُرفع ولا تُحفظ.</p></div>';
 box.querySelector('details').insertBefore(controls,box.querySelector('label'));
 const [camera,gallery]=controls.querySelectorAll('input[type=file]'),review=controls.querySelector('[data-ocr-review]'),preview=controls.querySelector('[data-ocr-preview]'),message=controls.querySelector('[data-ocr-status]'),choices=controls.querySelector('[data-ocr-candidates]');
 let state=null,serial=0,url='',busy=false,original='';
 function clear(restore=false){
  serial++;state?.controller?.abort();if(restore&&state)input.value=original;
  if(url)URL.revokeObjectURL(url);url='';preview.removeAttribute('src');review.hidden=true;choices.replaceChildren();
  state=null;busy=false;input.setCustomValidity(input.value.trim()?'اضغط إضافة الوصل أولاً':'');
 }
 const cancel=()=>{clear(true);status.textContent='';};
 function choose(fileInput){
  if(busy||state)return alert('أضف المبلغ الحالي أو ألغِ صورته أولاً.');
  if(input.value.trim())return alert('أضف المبلغ المكتوب أو امسحه قبل التصوير.');
  fileInput.click();
 }
 controls.querySelector('[data-ocr-camera]').onclick=()=>choose(camera);
 controls.querySelector('[data-ocr-gallery]').onclick=()=>choose(gallery);
 controls.querySelector('[data-ocr-cancel]').onclick=cancel;
 controls.querySelector('[data-ocr-manual]').onclick=()=>{if(!state)return;serial++;state.controller.abort();busy=false;message.textContent='اكتب المبلغ الصحيح من الصورة ثم أضفه.';input.focus();};
 async function selected(event){
  const file=event.target.files?.[0];event.target.value='';
  if(!file||busy||state||!box.isConnected)return;
  if(input.value.trim())return alert('أضف المبلغ المكتوب أو امسحه قبل التصوير.');
  original=input.value;const token=++serial;state={key:null,controller:new AbortController()};busy=true;review.hidden=false;choices.replaceChildren();message.textContent='جارٍ تجهيز الصورة…';
  try{
   if(file.size>15000000)throw Error('اختَر صورة واضحة أقل من 15 ميغابايت.');
   try{const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');if(token===serial&&state)state.key=hash;}catch(_){}
   if(token!==serial||!box.isConnected)return;
   if(state.key&&isDuplicate(state.key)){clear(true);status.textContent='هاي الصورة مضافة بالقائمة من قبل.';return;}
   const blob=await awtarMasterPhotoBlob(file);
   if(token!==serial||!box.isConnected)return;
   url=URL.createObjectURL(blob);preview.src=url;message.textContent='جارٍ قراءة مبلغ الصورة… أول مرة قد تتأخر.';
   const progress=(p,phase)=>{if(token===serial&&box.isConnected)message.textContent=phase==='recognizing text'?'جارٍ قراءة المبلغ '+Math.round(p)+'٪…':'جارٍ تجهيز قارئ المبلغ…';};
   const signal=state.controller.signal;
   const text=await awtarReadMasterPhoto(blob,progress,signal,'eng');
   if(token!==serial||!box.isConnected)return;
   let reading=awtarMasterRead(text);
   if(!reading.values.length&&!reading.blocked&&!input.value.trim()){
    message.textContent='أجرب قراءة النص العربي…';
    const arabic=await awtarReadMasterPhoto(blob,progress,signal,'ara');
    if(token!==serial||!box.isConnected)return;reading=awtarMasterRead(arabic);
   }
   const values=reading.values;
   if(values.length===1&&!input.value.trim()){input.value=String(values[0]);input.setCustomValidity('اضغط إضافة الوصل أولاً');}
   values.forEach(n=>{const b=document.createElement('button');b.type='button';b.className='light';b.textContent=fmt(n);b.onclick=()=>{input.value=String(n);input.setCustomValidity('اضغط إضافة الوصل أولاً');input.focus();};choices.append(b);});
   message.textContent=reading.blocked?'المبلغ غير واضح بالكامل؛ اكتبه من الصورة حتى ما ينضاف رقم ناقص.':values.length===1?'هذا المبلغ المقترح. راجعه بالصورة قبل الإضافة.':values.length?'أكثر من مبلغ مقترح؛ اختَر المبلغ الصحيح أو اكتبه.':'ما تحدد المبلغ بوضوح؛ اكتبه من الصورة.';
  }catch(e){if(token===serial&&box.isConnected)message.textContent=e.message||'تعذرت القراءة. اكتب المبلغ يدوياً.';}
  finally{if(token===serial)busy=false;}
 }
 camera.addEventListener('change',selected);gallery.addEventListener('change',selected);
 form.addEventListener('submit',e=>{if(!state||box.hidden)return;e.preventDefault();e.stopImmediatePropagation();message.textContent='راجع المبلغ واضغط إضافة الوصل أو إلغاء الصورة قبل الحفظ.';review.scrollIntoView({block:'nearest'});},true);
 return {canAdd:()=>!busy,key:()=>state?.key||null,added:()=>clear(),reset:()=>clear(true)};
}
