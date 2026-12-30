'use strict';
let cfg=window.AWTAR_CONFIG||JSON.parse(localStorage.getItem('awtar_cloud_config')||'null'), session=JSON.parse(sessionStorage.getItem('awtar_session')||'null'), profile=null, revision=0, committed=null, materials=[],accounts=[];
const app=document.getElementById('app'),nav=document.getElementById('nav');
function busy(on){let el=document.getElementById('busy');if(on&&!el){el=document.createElement('div');el.id='busy';el.textContent='جارٍ الحفظ…';el.style='position:fixed;inset:0;background:#ffffffdd;z-index:10000;display:grid;place-items:center';document.body.append(el)}if(!on)el?.remove()}
const sessionEndedMessage='انتهت جلسة الدخول. احتفظ بأي أرقام ما حفظتها، وسجّل دخولك مرة ثانية.';
let refreshJob=null, sessionEpoch=0;
function sessionExpiry(value){
  try {
    const payload=value.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    const exp=Number(JSON.parse(atob(payload)).exp);
    if(Number.isFinite(exp)&&exp>0)return exp;
  }catch(_){}
  return Number(value?.expires_at)||0;
}
function saveSession(value){
  session=value;
  sessionStorage.setItem('awtar_session',JSON.stringify(value));
}
function publicAuthHeader(){
  return cfg.key.startsWith('sb_publishable_')?{}:{Authorization:'Bearer '+cfg.key};
}
async function refreshAccess(previous){
  if(session!==previous){
    if(session?.access_token)return session;
    throw Error(sessionEndedMessage);
  }
  if(!previous?.refresh_token)throw Error(sessionEndedMessage);
  if(refreshJob?.previous===previous)return refreshJob.promise;
  const epoch=sessionEpoch;
  const job={previous,promise:null};
  refreshJob=job;
  job.promise=(async()=>{
    let response;
    try {
      response=await fetch(cfg.url+'/auth/v1/token?grant_type=refresh_token',{
        method:'POST',headers:{apikey:cfg.key,...publicAuthHeader(),'Content-Type':'application/json'},
        body:JSON.stringify({refresh_token:previous.refresh_token})
      });
    }catch(_){throw Error('تعذّر تجديد جلسة الدخول. تأكد من الإنترنت وحاول مرة ثانية.')}
    const next=await response.json().catch(()=>null);
    if(epoch!==sessionEpoch||session!==previous)throw Error(sessionEndedMessage);
    if(!response.ok||!next?.access_token||!next?.refresh_token){
      if([400,401,403].includes(response.status))throw Error(sessionEndedMessage);
      throw Error('تعذّر تجديد جلسة الدخول مؤقتاً. حاول مرة ثانية.');
    }
    if(next.user?.id&&previous.user?.id&&next.user.id!==previous.user.id)throw Error(sessionEndedMessage);
    saveSession({...next,user:next.user||previous.user});
    return session;
  })();
  try{return await job.promise}finally{if(refreshJob===job)refreshJob=null;}
}
async function accessForRequest(){
  const current=session;
  if(!current?.access_token)throw Error(sessionEndedMessage);
  const expiry=sessionExpiry(current);
  if(refreshJob?.previous===current||!expiry||expiry<=Date.now()/1000+60)return refreshAccess(current);
  return current;
}
function jwtExpired(status,body){
  return status===401&&/^jwt expired\.?$/i.test(String(body?.message||body?.error||'').trim());
}
async function api(path,body,method){
  const login=path==='/functions/v1/awtar-auth'&&body?.action==='login';
  const epoch=sessionEpoch;
  const verb=method||(body?'POST':'GET');
  const send=async value=>{
    if(epoch!==sessionEpoch)throw Error(sessionEndedMessage);
    const response=await fetch(cfg.url+path,{method:verb,
      headers:{apikey:cfg.key,...(value?{Authorization:'Bearer '+value.access_token}:publicAuthHeader()),'Content-Type':'application/json',Prefer:'return=representation'},
      ...(body?{body:JSON.stringify(body)}:{})});
    return {response,result:await response.json().catch(()=>null)};
  };
  const credential=login?null:await accessForRequest();
  let {response,result}=await send(credential);
  // Only a confirmed pre-execution PostgREST JWT rejection is safe to replay for writes.
  if(!login&&jwtExpired(response.status,result)&&(verb==='GET'||
    (path.startsWith('/rest/v1/')&&['PGRST301','PGRST303'].includes(result.code)))){
    if(epoch!==sessionEpoch)throw Error(sessionEndedMessage);
    ({response,result}=await send(await refreshAccess(credential)));
  }
  if(!response.ok)throw Error(jwtExpired(response.status,result)?sessionEndedMessage:result?.message||result?.error_description||'تعذر الاتصال');
  return result;
}
function gate(){nav.innerHTML='';app.innerHTML=`<section class="panel"><h2>دخول الإدارة والموظفين</h2><p>الحفظ مشترك والصلاحيات تُطبّق بقاعدة البيانات.</p><form id="login"><div><label>اسم المستخدم</label><input name="username" autocomplete="username" autocapitalize="none" dir="ltr" pattern="[a-zA-Z][a-zA-Z0-9_.-]{2,31}" required></div><div><label>كلمة المرور</label><input name="password" type="password" autocomplete="current-password" required></div><button>دخول</button></form><details ${cfg?'class="hidden"':''} style="margin-top:20px"><summary>إعداد الربط أول مرة</summary><p>أدخل رابط مشروع Supabase والمفتاح العام publishable أو anon فقط. لا تدخل مفتاح service_role.</p><form id="config"><div><label>رابط المشروع</label><input name="url" type="url" value="${esc(cfg?.url||'')}" required></div><div><label>المفتاح العام</label><input name="key" value="${esc(cfg?.key||'')}" required></div><button>حفظ الربط</button></form></details><p class="notice">بياناتك القديمة باقية على جهازك. يستطيع المدير استيرادها بعد تسجيل الدخول. راجع ملف تعليمات التفعيل المرفق.</p></section>`;
document.getElementById('config').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target),url=f.get('url').replace(/\/$/,'');if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url))return alert('أدخل رابط مشروع Supabase الصحيح');const key=f.get('key').trim();try{const payload=JSON.parse(atob(key.split('.')[1]));if(payload.role==='service_role')return alert('هذا مفتاح سري! استخدم المفتاح العام فقط')}catch(_){}if(key.startsWith('sb_secret_'))return alert('استخدم المفتاح العام فقط');cfg={url,key};localStorage.setItem('awtar_cloud_config',JSON.stringify(cfg));alert('تم حفظ الربط')};
document.getElementById('login').onsubmit=async e=>{e.preventDefault();if(!cfg)return alert('أكمل إعداد الربط أولاً');busy(true);try{const f=new FormData(e.target);const signedIn=await api('/functions/v1/awtar-auth',{action:'login',username:f.get('username'),password:f.get('password')});sessionEpoch++;saveSession(signedIn);await boot()}catch(x){alert(x.message)}finally{busy(false)}}}
async function boot(){if(!cfg||!session)return gate();const epoch=sessionEpoch;try{await accessForRequest();const rows=await api('/rest/v1/awtar_users?user_id=eq.'+encodeURIComponent(session.user.id)+'&select=*');profile=rows[0];if(!profile)throw Error('حسابك غير مخوّل؛ يضيفك المدير من إدارة المستخدمين');materials=await api('/rest/v1/awtar_materials?select=*&order=name');if(profile.role==='admin'){await refreshAdmin();render()}else await employee()}catch(x){if(epoch!==sessionEpoch)return;sessionEpoch++;session=null;sessionStorage.removeItem('awtar_session');gate();alert(x.message)}}
async function refreshAdmin(){const [s]=await api('/rest/v1/awtar_state?id=eq.1&select=*');db=s.data;revision=s.revision;committed=structuredClone(db)}
function logout(){sessionEpoch++;session=null;profile=null;sessionStorage.removeItem('awtar_session');closeStatement();gate()}
const renderLocal=render;
render=function(){if(profile?.role!=='admin')return;renderLocal();nav.insertAdjacentHTML('beforeend','<button onclick="management()">الإعدادات — المواد والحسابات والسجل</button><button onclick="reloadCloud()">تحديث</button><button onclick="logout()">خروج</button>')};
async function reloadCloud(){busy(true);try{await refreshAdmin();render()}catch(x){alert(x.message)}finally{busy(false)}}
save=function(){if(profile?.role!=='admin'){alert('غير مخوّل');return false}const next=structuredClone(db);busy(true);api('/rest/v1/rpc/awtar_save',{body:next,expected:revision}).then(r=>{revision=r;committed=next;render()}).catch(async x=>{db=structuredClone(committed);alert('لم يُحفظ التغيير: '+x.message+' — سيتم تحديث البيانات؛ أعد إدخال التغيير.');try{await refreshAdmin()}catch(_){}render()}).finally(()=>busy(false));return true};
async function employee(){accounts=await api('/rest/v1/rpc/awtar_accounts',{});nav.innerHTML='<button onclick="employee().catch(x=>alert(x.message))">تحديث الحسابات</button><button onclick="logout()">خروج</button>';app.innerHTML=`<section class="panel"><h2>أهلاً ${esc(profile.name)}</h2><p>صلاحيتك: تسجيل سحب مواد وتسديد مبالغ فقط. لا يمكن تعديل العمليات أو حذفها.</p><form id="movement"><div><label>الحساب</label><select name="party" required>${accounts.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} — المتبقي ${fmt(p.balance)}</option>`).join('')}</select></div><div><label>العملية</label><select name="operation" id="operation"><option value="withdraw">سحب مواد</option><option value="pay">تسديد مبلغ</option></select></div><div id="materialBox"><label>المادة والسعر الثابت</label><select name="material">${materials.filter(m=>m.active).map(m=>`<option value="${m.id}">${esc(m.name)} — ${fmt(m.price)}</option>`).join('')}</select></div><div id="quantityBox"><label>الكمية</label><input name="quantity" type="number" min="1" max="100000" step="1" value="1"></div><div id="paymentBox" class="hidden"><label>مبلغ التسديد</label><input name="payment" type="number" min="1" step="1"></div><button>مراجعة وتسجيل</button></form><p class="muted">التاريخ والوقت واسم الموظف تُسجّل تلقائياً. الأسعار يحددها المدير.</p></section>`;
const form=document.getElementById('movement');document.getElementById('operation').onchange=e=>{const pay=e.target.value==='pay';['materialBox','quantityBox'].forEach(k=>document.getElementById(k).classList.toggle('hidden',pay));document.getElementById('paymentBox').classList.toggle('hidden',!pay)};
form.onsubmit=async e=>{e.preventDefault();const f=new FormData(form),op=f.get('operation'),qty=Number(f.get('quantity')),pay=Number(f.get('payment')),mat=materials.find(m=>m.id===f.get('material')),account=accounts.find(p=>p.id===f.get('party'));if(!account)return alert('اختر حساباً');if(op==='withdraw'&&(!mat||!Number.isSafeInteger(qty)||qty<1))return alert('اختر المادة والكمية');if(op==='pay'&&(!Number.isSafeInteger(pay)||pay<1||pay>account.balance))return alert('مبلغ التسديد غير صحيح أو أكبر من الرصيد');if(!confirm(account.name+'\n'+(op==='pay'?'تسديد '+fmt(pay):mat.name+' × '+qty+' = '+fmt(mat.price*qty))+'\nتأكيد التسجيل؟'))return;const payload={request_id:crypto.randomUUID(),party_id:account.id,operation:op,material_id:op==='withdraw'?mat.id:null,quantity:op==='withdraw'?qty:null,payment:op==='pay'?pay:null};busy(true);try{await api('/rest/v1/rpc/awtar_record',payload);alert('تم تسجيل العملية');await employee()}catch(x){alert('تعذر تأكيد العملية. حدّث الحساب وتحقق من رصيده قبل تكرار التسجيل. '+x.message)}finally{busy(false)}}}
const staffPermissions=[['cashier_enabled','مطابقة الكاشير'],['expenses_enabled','الصرفيات اليومية'],['debts_enabled','الديون والتسديدات']];
function staffPermissionFields(user){
 return staffPermissions.map(([key,label])=>`<label><input name="${key}" type="checkbox" style="width:auto" ${user?.[key]?'checked':''}> ${label}</label>`).join('');
}
function staffPermissionValues(formData){
 return Object.fromEntries(staffPermissions.map(([key])=>[key,formData.has(key)]));
}
function saveStaffPermissions(event,userId){
 event.preventDefault();
 const values=staffPermissionValues(new FormData(event.target));
 return adminAction(()=>api('/rest/v1/awtar_users?user_id=eq.'+encodeURIComponent(userId)+'&role=eq.employee',values,'PATCH'));
}
async function management(){if(profile?.role!=='admin')return;busy(true);try{const users=await api('/rest/v1/awtar_users?select=*'),audit=await api('/rest/v1/awtar_audit?select=*&order=created_at.desc&limit=100');materials=await api('/rest/v1/awtar_materials?select=*&order=name');app.innerHTML=`<section class="panel"><h2>المواد والأسعار</h2><form id="mat"><div><label>اسم المادة</label><input name="name" required maxlength="100"></div>${moneyField}<button>إضافة مادة</button></form>${materials.map(m=>`<p>${esc(m.name)} — ${fmt(m.price)} — ${m.active?'متاحة':'موقوفة'} <button onclick="toggleMaterial('${m.id}',${!m.active})">${m.active?'إيقاف':'تفعيل'}</button></p>`).join('')}</section><section class="panel"><h2>إضافة موظف</h2><p>اختَر مهمة أو أكثر لكل موظف.</p><form id="user"><div><label>اسم المستخدم</label><input name="username" dir="ltr" autocapitalize="none" autocomplete="username" spellcheck="false" placeholder="ali1" title="3 خانات أو أكثر، يبدأ بحرف إنجليزي، مثل ali1" pattern="[a-zA-Z][a-zA-Z0-9_.-]{2,31}" required></div><div><label>كلمة المرور</label><input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required><small>12 خانة على الأقل</small><div class="actions"><button type="button" class="light" onclick="suggestStaffPassword(this.form)">ولّد كلمة مرور</button><button type="button" class="light" onclick="toggleStaffPassword(this)">إظهار</button></div></div><div><label>اسم الموظف</label><input name="name" required maxlength="100"></div><fieldset><legend>صلاحيات الموظف</legend>${staffPermissionFields()}</fieldset><button>إضافة الموظف</button></form>${users.map(u=>`<p>${esc(u.name)} (${esc(u.username||'')}) — ${u.role==='admin'?'مدير':'موظف'} ${u.role==='employee'?`<form onsubmit="saveStaffPermissions(event,'${u.user_id}')">${staffPermissionFields(u)}<button>حفظ الصلاحيات</button></form>`:''} ${u.role==='employee'?`<button class="danger" onclick="revokeUser('${u.user_id}')">إيقاف الصلاحية</button>`:''}</p>`).join('')}</section><section class="panel"><h2>نقل بيانات الجهاز القديمة</h2><button onclick="importOld()">استيراد البيانات المحفوظة بهذا المتصفح</button><p>أو استخدم النسخ الاحتياطي لاستيراد ملف JSON. يتم الاستيراد فقط إذا كانت القاعدة المشتركة فارغة.</p></section><section class="panel"><h2>سجل الرقابة — آخر 100 عملية</h2>${audit.map(a=>`<p>${esc(new Date(a.created_at).toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'}))} | ${esc(a.actor_name)} | ${esc(a.action)} | ${esc(a.payload.note||'')} ${a.payload.amount?fmt(a.payload.amount):''}</p>`).join('')}</section>`;
document.getElementById('mat').onsubmit=e=>adminAction(async()=>{e.preventDefault();const f=new FormData(e.target),price=Number(f.get('amount'));if(!Number.isSafeInteger(price)||price<1)throw Error('السعر غير صحيح');await api('/rest/v1/awtar_materials',{name:f.get('name').trim(),price,active:true})});document.getElementById('user').onsubmit=e=>adminAction(async()=>{e.preventDefault();const f=new FormData(e.target),permissions=staffPermissionValues(f);if(!Object.values(permissions).some(Boolean))throw Error('اختر صلاحية واحدة على الأقل');await api('/functions/v1/awtar-auth',{action:'create',username:f.get('username').trim(),password:f.get('password'),name:f.get('name').trim()});try{await api('/rest/v1/awtar_users?username=eq.'+encodeURIComponent(f.get('username').trim().toLowerCase())+'&role=eq.employee',permissions,'PATCH');}catch(error){await management();throw Error('تم إنشاء الحساب. احفظ الصلاحيات من قائمة الموظفين. '+error.message);}alert('تم إنشاء حساب الموظف')});}catch(x){alert(x.message)}finally{busy(false)}}
async function adminAction(fn){if(profile?.role!=='admin')return;busy(true);try{await fn();await management()}catch(x){alert(x.message)}finally{busy(false)}}
function toggleMaterial(mid,active){adminAction(()=>api('/rest/v1/awtar_materials?id=eq.'+mid,{active},'PATCH'))}
function revokeUser(uid){if(confirm('إيقاف صلاحية الموظف؟'))adminAction(()=>api('/rest/v1/awtar_users?user_id=eq.'+uid,null,'DELETE'))}
function importOld(){if(profile?.role!=='admin')return;if(db.entries.length||db.parties.length)return alert('القاعدة المشتركة غير فارغة. تم منع الاستبدال');const old=JSON.parse(localStorage.getItem(KEY)||'null');if(!validDB(old))return alert('لا توجد بيانات قديمة صالحة هنا. استخدم ملف النسخة الاحتياطية من جهازك القديم');if(confirm('نقل بيانات هذا المتصفح إلى القاعدة المشتركة؟')){db=old;save()}}
const restoreBeforeCloud=restore;restore=async function(){if(profile?.role!=='admin')return;if(db.entries.length||db.parties.length)return alert('الاستيراد متاح عندما تكون القاعدة المشتركة فارغة فقط');await restoreBeforeCloud()};
const backupBeforeCloud=backup;backup=function(){return backupBeforeCloud().replace('البيانات محفوظة داخل متصفح هذا الجهاز فقط، وقد تُفقد عند مسح بيانات Safari أو استخدام التصفح الخاص. النسخة لا تحتوي على تسجيل دخول أو مزامنة بين الأجهزة.','البيانات محفوظة في قاعدة البيانات المشتركة. البيانات القديمة بهذا الجهاز تبقى محفوظة حتى تستوردها. لا تشارك حساب المدير.')};
boot();
restore=async function(){if(profile?.role!=='admin')return;if(db.entries.length||db.parties.length)return alert('الاستيراد متاح عندما تكون القاعدة المشتركة فارغة فقط');const file=document.getElementById('restore').files[0];if(!file)return alert('اختر ملف النسخة');busy(true);try{const incoming=JSON.parse(await file.text());if(!validDB(incoming))throw Error('النسخة غير صالحة');if(!confirm('استيراد البيانات إلى القاعدة المشتركة؟'))return;await api('/rest/v1/rpc/awtar_save',{body:incoming,expected:revision});await refreshAdmin();render();alert('تم الاستيراد والحفظ')}catch(x){alert('لم يتم تأكيد الاستيراد: '+x.message)}finally{busy(false)}};
const adminRenderWithSettings = render;
render = function () {
  adminRenderWithSettings();
  if (profile?.role === 'admin')
    nav.insertAdjacentHTML('afterbegin',
      '<button onclick="sharedDaily()">الصرفيات اليومية</button>');
};

const employeeWithMovements = employee;
employee = async function () {
  await employeeWithMovements();
  nav.insertAdjacentHTML('afterbegin',
    '<button onclick="sharedDaily()">الصرفيات اليومية</button>');
};

let dailyPoll = null;
let cancellingTopup = false;

function fundTopupRows(data) {
  const topups = [...(data.topups || [])].sort((a, b) =>
    b.date.localeCompare(a.date) || Number(b.created || 0) - Number(a.created || 0)
  );
  if (!topups.length) return '<p>ماكو تعزيزات مسجلة.</p>';

  return `<div class="scroll"><table>
    <thead><tr><th>التاريخ</th><th>المبلغ</th><th>البيان</th><th>الإجراء</th></tr></thead>
    <tbody>${topups.map(t => `<tr>
      <td>${esc(datefmt(t.date))}</td><td>${fmt(t.amount)}</td>
      <td>${esc(t.note || '')}</td>
      <td><button type="button" class="danger" data-cancel-topup="${esc(t.id)}"
        data-topup-amount="${esc(fmt(t.amount))}" data-topup-date="${esc(datefmt(t.date))}"
        ${cancellingTopup ? 'disabled' : ''}>إلغاء التعزيز</button></td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

async function cancelFundTopup(event) {
  const button = event.target.closest('button[data-cancel-topup]');
  if (!button || cancellingTopup || profile?.role !== 'admin') return;
  const { cancelTopup, topupAmount, topupDate } = button.dataset;
  if (!confirm('إلغاء تعزيز ' + topupAmount + ' بتاريخ ' + topupDate + '؟')) return;

  cancellingTopup = true;
  busy(true);
  try {
    await api('/rest/v1/rpc/awtar_cash_cancel_topup', { topup_id: cancelTopup });
    alert('تم إلغاء التعزيز وتصحيح الرصيد');
  } catch (error) {
    alert('لم يتم تأكيد الإلغاء: ' + error.message);
  } finally {
    cancellingTopup = false;
    await refreshFund();
    busy(false);
  }
}

async function sharedDaily() {
  if (!profile) return;
  clearInterval(dailyPoll);
  busy(true);
  try {
    const data = await api('/rest/v1/rpc/awtar_cash_summary', {});
    app.innerHTML = `
      <section class="panel">
        <h2>الصرفيات اليومية</h2>
        <p>الرصيد الافتتاحي 3,000,000 دينار، وكل صرف ينخصم منه.</p>
        <button onclick="sharedDaily()">تحديث</button>
        <div class="cards" id="fundTotals">${sharedTotals(data)}</div>
        <p id="fundSync">تم التحديث</p>
      </section>
      <section class="panel">
        <h2>تسجيل وصل صرف</h2>
        <form id="cloudSpend">
          <div><label>المادة / وجه الصرف</label>
            <input name="item" required maxlength="100"></div>
          <div><label>التفاصيل</label>
            <input name="details" required maxlength="300"></div>
          <div><label>المبلغ بالدينار</label>
            <input name="amount" type="number" min="1" step="1" required></div>
          <button>حفظ وخصم المبلغ</button>
        </form>
      </section>
      <section class="panel">
        <h2>سجل الصرفيات اليومية</h2>
        <div id="fundRows" data-today="${awtarToday()}">${sharedRows(data)}</div>
      </section>
      ${profile.role === 'admin' ? `
      <section class="panel">
        <h2>زيادة الرصيد — للمدير</h2>
        <form id="cloudTopup">
          <div><label>المبلغ</label>
            <input name="amount" type="number" min="1" step="1" required></div>
          <div><label>البيان</label>
            <input name="details" required maxlength="300"></div>
          <button>زيادة الرصيد</button>
        </form>
        <h3>سجل تعزيزات العهدة</h3>
        <div id="fundTopups">${fundTopupRows(data)}</div>
      </section>` : ''}`;

    document.getElementById('cloudSpend').onsubmit =
      e => recordFund(e, 'spend');
    const top = document.getElementById('cloudTopup');
    if (top) {
      top.onsubmit = e => recordFund(e, 'topup');
      document.getElementById('fundTopups').onclick = cancelFundTopup;
    }
    let pollActive = false;
    dailyPoll = setInterval(async () => {
      if (pollActive || document.hidden || document.getElementById('busy')) return;
      pollActive = true;
      try { await refreshFund(); } finally { pollActive = false; }
    }, 15000);
  } catch (x) {
    alert(x.message);
  } finally {
    busy(false);
  }
}

function sharedTotals(d) {
  return stat('إجمالي المخصص', d.funded) +
    stat('إجمالي المصروف', d.spent) +
    stat('الصافي المتبقي', d.remaining);
}

function sharedRows(d, showReceipts = false) {
  return `<div class="scroll"><table>
    <thead><tr>
      <th>التاريخ</th><th>المادة</th><th>التفاصيل</th>
      <th>المبلغ</th><th>الموظف</th>
      ${showReceipts ? '<th>وصل الصرف</th>' : ''}
    </tr></thead><tbody>
    ${d.entries.slice().reverse().map(e => `
      <tr>
        <td>${datefmt(e.date)}</td>
        <td>${esc(e.category)}</td>
        <td>${esc(e.note)}</td>
        <td>${fmt(e.amount)}</td>
        <td>${esc(e.actorName)}</td>
        ${showReceipts ? `<td><button type="button"
          data-expense-receipt="${esc(JSON.stringify(e))}"
          onclick="openExpenseReceipt(this)">عرض الوصل</button></td>` : ''}
      </tr>`).join('') ||
      `<tr><td colspan="${showReceipts ? 6 : 5}">لا توجد صرفيات</td></tr>`}
    </tbody></table></div>`;
}

function expenseReceiptImage(receipt) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const width = 420;
  const margin = 24;
  const lineHeight = 26;
  const font = 'system-ui, -apple-system, sans-serif';
  const fields = [];
  let height = 116;
  for (const label of receipt.querySelectorAll('dt')) {
    const value = label.nextElementSibling;
    ctx.font = '18px ' + font;
    const lines = [];
    for (const paragraph of value.textContent.split(/\r?\n/)) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const combined = line ? line + ' ' + word : word;
        if (ctx.measureText(combined).width <= width - margin * 2) {
          line = combined;
          continue;
        }
        if (line) lines.push(line);
        line = '';
        for (const char of word) {
          if (ctx.measureText(line + char).width > width - margin * 2) {
            lines.push(line);
            line = '';
          }
          line += char;
        }
      }
      lines.push(line);
    }
    fields.push({ label: label.textContent, lines, direction: value.dir || 'rtl' });
    height += 48 + lines.length * lineHeight;
  }

  const scale = 2;
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#17685c';
  ctx.fillRect(0, 0, width, 100);
  ctx.fillStyle = '#ffffff';
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.font = '18px ' + font;
  ctx.fillText(receipt.querySelector('header').textContent, width / 2, 38);
  ctx.font = 'bold 24px ' + font;
  ctx.fillText(receipt.querySelector('h2').textContent, width / 2, 72);

  let y = 132;
  ctx.textAlign = 'right';
  for (const field of fields) {
    ctx.direction = 'rtl';
    ctx.fillStyle = '#17685c';
    ctx.font = 'bold 15px ' + font;
    ctx.fillText(field.label, width - margin, y);
    y += 27;
    ctx.direction = field.direction;
    ctx.fillStyle = '#203134';
    ctx.font = '18px ' + font;
    for (const line of field.lines) {
      ctx.fillText(line, width - margin, y);
      y += lineHeight;
    }
    y += 21;
  }
  const image = new Image();
  image.className = 'expense-receipt-image';
  image.alt = [receipt.querySelector('h2').textContent, ...fields.map(field =>
    field.label + ' ' + field.lines.join(' '))].join('، ');
  image.src = canvas.toDataURL('image/png');
  return image;
}

function openExpenseReceipt(button) {
  const entry = JSON.parse(button.dataset.expenseReceipt);
  const dialog = document.createElement('dialog');
  dialog.id = 'expenseReceiptDialog';
  dialog.dir = 'rtl';
  dialog.setAttribute('aria-labelledby', 'expenseReceiptTitle');
  dialog.innerHTML = `
    <style>
      #expenseReceiptDialog {
        width: min(92vw, 480px); max-height: 85vh; overflow: auto;
        padding: 20px; border: 1px solid #aaa; border-radius: 12px;
        color: #111; background: white;
      }
      #expenseReceiptDialog::backdrop { background: #0008; }
      #expenseReceiptDialog h2, #expenseReceiptDialog header {
        text-align: center; margin: 0 0 12px;
      }
      #expenseReceiptDialog header { color: inherit; background: none; padding: 0; }
      #expenseReceiptDialog dt { font-weight: bold; margin-top: 10px; }
      #expenseReceiptDialog dd { margin: 4px 0; overflow-wrap: anywhere; }
      #expenseReceiptDialog form { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
      #expenseReceiptDialog .expense-receipt-image {
        display: block; width: 100%; height: auto; border: 1px solid #cbd9d6;
      }
      #expenseReceiptDialog .expense-receipt-image[hidden] { display: none; }
      @media print {
        body > :not(#expenseReceiptDialog) { display: none !important; }
        #expenseReceiptDialog {
          position: static; width: auto; max-width: none; max-height: none;
          overflow: visible; margin: 0; border: 0; padding: 0;
        }
        #expenseReceiptDialog::backdrop { display: none; }
        #expenseReceiptDialog form { display: none !important; }
      }
    </style>
    <form method="dialog">
      <button type="submit" autofocus>إغلاق والرجوع</button>
      <button type="button" id="printExpenseReceipt">طباعة الوصل</button>
    </form>
    <article id="expenseReceiptContent">
    <header>مطعم وكافيه أوتار</header>
    <h2 id="expenseReceiptTitle">وصل صرف نقدي</h2>
    <dl>
      <dt>رقم الوصل</dt><dd dir="ltr">${esc(entry.id)}</dd>
      <dt>التاريخ</dt><dd>${esc(datefmt(entry.date))}</dd>
      <dt>المادة / وجه الصرف</dt><dd>${esc(entry.category)}</dd>
      <dt>التفاصيل</dt><dd>${esc(entry.note)}</dd>
      <dt>المبلغ</dt><dd>${esc(fmt(entry.amount))}</dd>
      <dt>سجّله</dt><dd>${esc(entry.actorName || '—')}</dd>
    </dl>
    </article>`;
  const receipt = dialog.querySelector('#expenseReceiptContent');
  try {
    const image = expenseReceiptImage(receipt);
    if (image) {
      image.hidden = true;
      receipt.after(image);
      const showImage = () => {
        dialog.setAttribute('aria-label', receipt.querySelector('h2').textContent);
        dialog.removeAttribute('aria-labelledby');
        receipt.hidden = true;
        image.hidden = false;
      };
      if (image.complete && image.naturalWidth) showImage();
      else image.addEventListener('load', showImage, { once: true });
    }
  } catch {
    // Keep the printable text receipt if the browser cannot generate the image.
  }
  dialog.querySelector('#printExpenseReceipt').onclick = () => window.print();
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

async function refreshFund() {
  if (!profile || !document.getElementById('fundTotals')) {
    clearInterval(dailyPoll);
    return;
  }
  try {
    const d = await api('/rest/v1/rpc/awtar_cash_summary', {});
    if (!document.getElementById('fundTotals')) return;
    document.getElementById('fundTotals').innerHTML = sharedTotals(d);
    const rows = document.getElementById('fundRows');
    const day = awtarToday();
    const openDays = new Map();
    for (const group of rows.querySelectorAll('details[data-fund-date]')) {
      if (group.dataset.fundDate !== rows.dataset.today || rows.dataset.today === day)
        openDays.set(group.dataset.fundDate, group.open);
    }
    rows.innerHTML = sharedRows(d, openDays);
    rows.dataset.today = day;
    const topups = document.getElementById('fundTopups');
    if (topups) topups.innerHTML = fundTopupRows(d);
    const spend = document.getElementById('cloudSpend');
    if (!spend?.dataset.pending && !spend?.dataset.sending)
      syncDailyDate(spend?.elements.expense_date, day);
    syncDailyDate(document.getElementById('dailyReportDate'), day);
    document.getElementById('fundSync').textContent =
      'آخر تحديث: ' + new Date().toLocaleTimeString('ar-IQ');
  } catch (_) {
    const el = document.getElementById('fundSync');
    if (el) el.textContent = 'تعذر التحديث؛ تحقق من الاتصال أو سجل دخولك مجدداً';
  }
}

async function recordFund(e, operation) {
  e.preventDefault();
  const form = e.target;
  const f = new FormData(form);
  const amount = Number(f.get('amount'));
  if (!Number.isSafeInteger(amount) || amount < 1)
    return alert('المبلغ غير صحيح');
  if (!confirm('تأكيد ' +
      (operation === 'spend' ? 'صرف ' : 'إضافة ') + fmt(amount)))
    return;

  busy(true);
  try {
    await api('/rest/v1/rpc/awtar_cash_record', {
      request_id: crypto.randomUUID(),
      operation,
      amount,
      item: operation === 'spend' ? f.get('item') : 'تعزيز رصيد',
      details: f.get('details')
    });
    form.reset();
    if (profile.role === 'admin') await refreshAdmin();
    await refreshFund();
    alert('تم الحفظ في الحساب المشترك');
  } catch (x) {
    alert('لم يتم تأكيد الحفظ: ' + x.message +
      '؛ تحقق من السجل قبل تكرار العملية');
  } finally {
    busy(false);
  }
}
// تحديث التاريخ والحذف وكشف اليوم
function awtarToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad',
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const value = type => parts.find(p => p.type === type).value;
  return value('year') + '-' + value('month') + '-' + value('day');
}

function syncDailyDate(input, day) {
  if (!input) return;
  if (!input.value || input.value === input.max) input.value = day;
  input.max = day;
}

const dailyBeforeDate = sharedDaily;
sharedDaily = async function () {
  await dailyBeforeDate();
  const form = document.getElementById('cloudSpend');
  if (!form) return;

  if (!form.elements.expense_date) {
    const box = document.createElement('div');
    box.innerHTML = `
      <label>تاريخ المصروف</label>
      <input type="date" name="expense_date" required>`;
    syncDailyDate(box.querySelector('input'), awtarToday());
    form.prepend(box);
  }

  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.innerHTML = `
    <h2>البحث عن صرفيات حسب اليوم</h2>
    <label for="dailyReportDate">اختر تاريخ اليوم المطلوب</label>
    <input id="dailyReportDate" type="date">
    <button type="button">بحث</button>
    <div id="dailyReportBody"></div>`;
  app.append(panel);
  syncDailyDate(document.getElementById('dailyReportDate'), awtarToday());
  await loadDailyReport();
};

const rowsBeforeDelete = sharedRows;
sharedRows = function (d) {
  const html = rowsBeforeDelete(d, true);
  if (profile?.role !== 'admin') return html;

  const box = document.createElement('div');
  box.innerHTML = html;
  const head = document.createElement('th');
  head.textContent = 'حذف';
  box.querySelector('thead tr').append(head);

  const entries = d.entries.slice().reverse();
  box.querySelectorAll('tbody tr').forEach((row, i) => {
    if (!entries[i]) {
      row.cells[0].colSpan = box.querySelector('thead tr').cells.length;
      return;
    }
    const cell = document.createElement('td');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'حذف';
    button.setAttribute(
      'onclick',
      'deleteDailyExpense(' + JSON.stringify(entries[i].id) + ')'
    );
    cell.append(button);
    row.append(cell);
  });
  return box.innerHTML;
};

recordFund = async function (e, operation) {
  e.preventDefault();
  const form = e.target;
  const f = new FormData(form);
  const amount = Number(f.get('amount'));
  const date = operation === 'spend'
    ? f.get('expense_date') : awtarToday();

  if (!Number.isSafeInteger(amount) || amount < 1)
    return alert('المبلغ غير صحيح');
  if (!date) return alert('حدد تاريخ المصروف');
  if (!confirm('تأكيد ' +
      (operation === 'spend' ? 'صرف ' : 'إضافة ') + fmt(amount)))
    return;

  busy(true);
  try {
    await api('/rest/v1/rpc/awtar_cash_record_dated', {
      request_id: crypto.randomUUID(),
      operation,
      amount,
      item: operation === 'spend' ? f.get('item') : 'تعزيز رصيد',
      details: f.get('details'),
      expense_date: date
    });

    form.reset();
    if (form.elements.expense_date)
      form.elements.expense_date.value = date;
    if (profile.role === 'admin') await refreshAdmin();
    await refreshFund();
    alert('تم الحفظ');
  } catch (x) {
    alert('لم يتم تأكيد الحفظ: ' + x.message +
      '؛ تحقق من السجل قبل التكرار');
  } finally {
    busy(false);
  }
};

async function deleteDailyExpense(id) {
  if (profile?.role !== 'admin') return;
  if (!confirm('حذف هذا المصروف وإرجاع مبلغه للرصيد؟')) return;
  busy(true);
  try {
    await api('/rest/v1/rpc/awtar_cash_delete', {
      request_id: crypto.randomUUID(),
      entry_id: id
    });
    await refreshAdmin();
    await refreshFund();
    alert('تم الحذف وإرجاع المبلغ للرصيد');
  } catch (x) {
    alert(x.message);
  } finally {
    busy(false);
  }
}

let currentDailyReport = null;
let dailyReportRequest = 0;

function makeDailyReport(d, date) {
  const sum = list => list.reduce(
    (total, e) => total + Number(e.amount), 0
  );
  const rows = d.entries.filter(e => e.date === date);
  const opening = 3000000 +
    sum((d.topups || []).filter(e => e.date < date)) -
    sum(d.entries.filter(e => e.date < date));
  const topups = sum((d.topups || []).filter(e => e.date === date));
  const spent = sum(rows);
  return {
    date, rows, opening, topups, spent,
    closing: opening + topups - spent
  };
}

async function loadDailyReport() {
  const date = document.getElementById('dailyReportDate')?.value;
  if (!date) return;
  const request = ++dailyReportRequest;
  try {
    const d = await api('/rest/v1/rpc/awtar_cash_summary', {});
    const body = document.getElementById('dailyReportBody');
    if (!body || request !== dailyReportRequest ||
        document.getElementById('dailyReportDate').value !== date)
      return;

    currentDailyReport = makeDailyReport(d, date);
    body.innerHTML = reportDailyHTML(currentDailyReport, true) + `
      <p>
        <button onclick="printDailyReport()">طباعة الكشف</button>
        <button onclick="whatsappDailyReport()">إرسال عبر الواتساب</button>
      </p>`;
  } catch (e) {
    currentDailyReport = null;
    const body = document.getElementById('dailyReportBody');
    if (body) body.textContent = 'تعذر تحميل الكشف: ' + e.message;
  }
}

function reportDailyHTML(r, showReceipts = false) {
  return `
    <h2>مطعم وكافيه أوتار</h2>
    <h3>كشف الصرفيات اليومية — ${esc(r.date)}</h3>
    <p>الرصيد قبل اليوم: ${fmt(r.opening)}</p>
    <p>تعزيز الرصيد خلال اليوم: ${fmt(r.topups)}</p>
    ${rowsBeforeDelete({ entries: r.rows }, showReceipts)}
    <p><strong>مجموع صرف اليوم: ${fmt(r.spent)}</strong></p>
    <p><strong>الرصيد بنهاية اليوم: ${fmt(r.closing)}</strong></p>
    <small>حسب العمليات الموجودة وقت إعداد الكشف</small>`;
}

function selectedDailyReport() {
  const date = document.getElementById('dailyReportDate')?.value;
  if (!currentDailyReport || currentDailyReport.date !== date) {
    alert('اضغط عرض الكشف أولاً');
    return null;
  }
  return currentDailyReport;
}

function whatsappDailyReport() {
  const r = selectedDailyReport();
  if (!r) return;
  const text = [
    'مطعم وكافيه أوتار',
    'كشف صرفيات ' + r.date,
    'الرصيد قبل اليوم: ' + fmt(r.opening),
    'تعزيز اليوم: ' + fmt(r.topups),
    ...r.rows.map((e, i) =>
      (i + 1) + '. ' + e.category +
      ' — ' + e.note +
      ' — ' + fmt(e.amount) +
      ' — ' + e.actorName
    ),
    r.rows.length ? '' : 'لا توجد صرفيات بهذا اليوم',
    'مجموع الصرف: ' + fmt(r.spent),
    'المتبقي بنهاية اليوم: ' + fmt(r.closing)
  ].filter(Boolean).join('\n');

  window.open(
    'https://wa.me/?text=' + encodeURIComponent(text),
    '_blank', 'noopener'
  );
}

function printDailyReport() {
  const r = selectedDailyReport();
  if (!r) return;
  document.getElementById('dailyPrintFrame')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'dailyPrintFrame';
  frame.style =
    'position:fixed;width:1px;height:1px;left:-10000px;border:0';
  frame.onload = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  };
  frame.srcdoc = `
    <!doctype html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="utf-8">
      <title>كشف الصرفيات اليومية</title>
      <style>
        body {font:14px Arial;padding:20px;color:#111}
        table {border-collapse:collapse;width:100%}
        td,th {
          border:1px solid #999;padding:8px;
          text-align:right;overflow-wrap:anywhere
        }
        h2 {text-align:center}
        @page {size:A4;margin:12mm}
      </style>
    </head>
    <body>${reportDailyHTML(r)}</body>
    </html>`;
  document.body.append(frame);
}

const refreshBeforeReport = refreshFund;
refreshFund = async function () {
  await refreshBeforeReport();
  if (document.getElementById('dailyReportBody'))
    await loadDailyReport();
};
printDailyReport = function () {
  const r = selectedDailyReport();
  if (!r) return;

  document.getElementById('awtarPrintArea')?.remove();
  document.getElementById('awtarPrintStyle')?.remove();

  const area = document.createElement('section');
  area.id = 'awtarPrintArea';
  area.dir = 'rtl';
  area.innerHTML = reportDailyHTML(r);
  area.style.display = 'none';

  const style = document.createElement('style');
  style.id = 'awtarPrintStyle';
  style.textContent = `
    @media print {
      body > *:not(#awtarPrintArea) {
        display: none !important;
      }
      #awtarPrintArea {
        display: block !important;
        color: #000;
        background: #fff;
        font: 14px Arial;
      }
      #awtarPrintArea .scroll {
        overflow: visible !important;
      }
      #awtarPrintArea table {
        width: 100%;
        border-collapse: collapse;
      }
      #awtarPrintArea td,
      #awtarPrintArea th {
        border: 1px solid #999;
        padding: 7px;
        text-align: right;
      }
      @page { size: A4; margin: 12mm; }
    }
  `;

  document.head.append(style);
  document.body.append(area);
  window.print();
};
// تعديل الرصيد الافتتاحي — للمدير فقط
const totalsBeforeOpening = sharedTotals;
sharedTotals = function (d) {
  return stat('الرصيد الافتتاحي', Number(d.opening ?? 3000000)) +
    totalsBeforeOpening(d);
};

const dailyBeforeOpening = sharedDaily;
sharedDaily = async function () {
  await dailyBeforeOpening();

  const totals = document.getElementById('fundTotals');
  if (!totals) return;

  const panel = totals.closest('section');
  panel.querySelectorAll('p').forEach(p => {
    if (p.textContent.includes('الرصيد الافتتاحي 3,000,000'))
      p.remove();
  });

  if (profile?.role !== 'admin' ||
      document.getElementById('openingForm')) return;

  panel.insertAdjacentHTML('beforeend', `
    <form id="openingForm">
      <h3>تعديل الرصيد الافتتاحي — للمدير فقط</h3>
      <p>هذا يصحح رصيد البداية؛ لتمويل إضافي استخدم زيادة الرصيد.</p>
      <label>الرصيد الافتتاحي الجديد بالدينار</label>
      <input name="opening" type="number"
        min="0" max="9007199254740991"
        step="1" required>
      <button type="submit">حفظ الرصيد الافتتاحي</button>
    </form>
  `);

  document.getElementById('openingForm').onsubmit =
    changeOpeningBalance;
};

async function changeOpeningBalance(e) {
  e.preventDefault();
  if (profile?.role !== 'admin') return;
  const form = e.target;
  if (form.dataset.sending) return;
  const value = new FormData(form).get('opening');
  const amount = Number(value);
  if (!String(value).trim() || !Number.isSafeInteger(amount) || amount < 0)
    return alert('اكتب مبلغاً صحيحاً');
  if (!confirm('تغيير الرصيد الافتتاحي إلى ' + fmt(amount) + '؟')) return;
  const date = awtarToday();
  const key = 'awtar_opening_pending_' + (session?.user?.id || profile?.name || '') + '_' + date;
  let pending;
  try { pending = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (_) {}
  if (!pending || pending.amount !== amount) {
    pending = { amount, request_id: crypto.randomUUID() };
    try { sessionStorage.setItem(key, JSON.stringify(pending)); } catch (_) {}
  }
  form.dataset.sending = '1';
  busy(true);
  let saved = false;
  try {
    const result = await api('/rest/v1/rpc/awtar_cash_opening', {
      request_id: pending.request_id, new_opening: amount
    });
    if (result?.date !== date || Number(result?.after) !== amount)
      throw Error('الرد لا يطابق العهدة المطلوبة');
    saved = true;
    try { sessionStorage.removeItem(key); } catch (_) {}
    form.reset();
    // A slow refresh must not be reported as a failed save.
    alert('تم حفظ الرصيد الافتتاحي');
    if (result.entries_unchanged === true && result.dailyFund && revision === result.previous_revision && committed) {
      db = structuredClone(committed);
      db.dailyFund = result.dailyFund;
      revision = result.revision;
      committed = structuredClone(db);
    } else {
      await refreshAdminBeforeDailyV2();
    }
    await refreshFund();
  } catch (x) {
    if (saved) alert('تم الحفظ بنجاح؛ تعذر تحديث العرض فقط. حدّث الصفحة ولا تعيد التسجيل.');
    else alert('تعذر تأكيد التعديل؛ حدّث الرصيد للتحقق. إعادة نفس المبلغ تستخدم رقم العملية نفسه: ' + x.message);
  } finally {
    delete form.dataset.sending;
    busy(false);
  }
}

// احتساب الكشف حسب الرصيد الافتتاحي المحفوظ
makeDailyReport = function (d, date) {
  const sum = rows =>
    rows.reduce((total, e) => total + Number(e.amount), 0);

  const entries = d.entries || [];
  const additions = d.topups || [];
  const rows = entries.filter(e => e.date === date);

  const opening = Number(d.opening ?? 3000000) +
    sum(additions.filter(e => e.date < date)) -
    sum(entries.filter(e => e.date < date));

  const topups = sum(additions.filter(e => e.date === date));
  const spent = sum(rows);

  return {
    date, rows, opening, topups, spent,
    closing: opening + topups - spent
  };
};
loadDailyReport = async function (show = false) {
  const input = document.getElementById('dailyReportDate');
  const body = document.getElementById('dailyReportBody');
  if (!input || !body) return;
  if (!input.value) {
    if (show) alert('اختر تاريخ الكشف');
    return;
  }
  if (input.value > awtarToday()) {
    if (show) alert('اختر تاريخ اليوم أو يوماً سابقاً');
    return;
  }

  const date = input.value;
  const request = ++dailyReportRequest;

  if (show) {
    body.textContent = 'جاري تحميل الكشف…';
    body.scrollIntoView({ block: 'start' });
  }

  try {
    const data = await api('/rest/v1/rpc/awtar_cash_summary', {});
    if (request !== dailyReportRequest ||
        !body.isConnected || input.value !== date) return;

    currentDailyReport = makeDailyReport(data, date);
    body.innerHTML = reportDailyHTML(currentDailyReport, true) + `
      <p>
        <button type="button" onclick="printDailyReport()">
          طباعة الكشف
        </button>
        <button type="button" onclick="whatsappDailyReport()">
          إرسال عبر الواتساب
        </button>
      </p>`;

    if (show) body.scrollIntoView({ block: 'start' });
  } catch (error) {
    if (request !== dailyReportRequest || !body.isConnected) return;
    currentDailyReport = null;
    body.textContent = 'تعذر عرض الكشف: ' + error.message;
  }
};

const dailyBeforeReportClick = sharedDaily;
sharedDaily = async function () {
  await dailyBeforeReportClick();
  const input = document.getElementById('dailyReportDate');
  if (!input) return;

  const button = input.closest('section').querySelector('button');
  if (button) {
    button.type = 'button';
    button.onclick = () => loadDailyReport(true);
  }
};
const employeeBeforeDebts = employee;
employee = async function () {
  await employeeBeforeDebts();

  const movement = document.getElementById('movement');
  if (!movement || profile?.role !== 'employee') return;

  const description = movement.closest('section').querySelector('p');
  if (description) {
    description.textContent =
      'صلاحيتك: فتح حساب مدين وإضافة دين وسحب مواد وتسديد. التعديل والحذف للمدير.';
  }

  app.insertAdjacentHTML('beforeend', `
    <section class="panel">
      <h2>فتح حساب مدين جديد</h2>
      <form id="employeeNewAccount">
        <label>اسم الشخص أو المجهز</label>
        <input name="account_name" required maxlength="100">
        <label>رقم الهاتف — اختياري</label>
        <input name="account_phone" type="tel" maxlength="30">
        <button type="submit">فتح الحساب</button>
      </form>
    </section>

    <section class="panel">
      <h2>إضافة دين على حساب</h2>
      <form id="employeeAddDebt">
        <label>الحساب</label>
        <select name="party_id" required>
          <option value="">اختر الحساب</option>
          ${accounts.map(p => `
            <option value="${esc(p.id)}">
              ${esc(p.name)} — المتبقي ${fmt(p.balance)}
            </option>
          `).join('')}
        </select>
        <label>مبلغ الدين بالدينار</label>
        <input name="amount" type="number"
          min="1" max="9007199254740991" step="1" required>
        <label>بيان الدين / المواد المسحوبة</label>
        <input name="details" required maxlength="300">
        <button type="submit">مراجعة وإضافة الدين</button>
      </form>
      <p>سجّل العملية مرة واحدة: بسحب المواد أو بإضافة الدين.</p>
    </section>
  `);

  bindEmployeeDebt('employeeNewAccount', 'create');
  bindEmployeeDebt('employeeAddDebt', 'add');
};

function bindEmployeeDebt(formId, operation) {
  const form = document.getElementById(formId);
  let pending = null;
  let sending = false;

  form.onsubmit = async function (event) {
    event.preventDefault();
    if (sending || profile?.role !== 'employee') return;

    if (!pending) {
      const f = new FormData(form);
      const payload = { operation };

      if (operation === 'create') {
        payload.account_name =
          String(f.get('account_name') || '').trim();
        payload.account_phone =
          String(f.get('account_phone') || '').trim();

        if (!payload.account_name)
          return alert('اكتب اسم الحساب');

        if (!confirm('فتح حساب باسم: ' + payload.account_name + '؟'))
          return;
      } else {
        payload.party_id = f.get('party_id');
        payload.amount = Number(f.get('amount'));
        payload.details = String(f.get('details') || '').trim();

        const account = accounts.find(
          p => p.id === payload.party_id
        );

        if (!account) return alert('اختر الحساب');
        if (!Number.isSafeInteger(payload.amount) ||
            payload.amount < 1 || !payload.details)
          return alert('تحقق من المبلغ وبيان الدين');

        if (!confirm(
          'إضافة دين على: ' + account.name +
          '\nالمبلغ: ' + fmt(payload.amount) +
          '\nالبيان: ' + payload.details
        )) return;
      }

      pending = payload;
    }

    const button = form.querySelector('button');
    sending = true;
    button.disabled = true;

    try {
      if (!pending.request_id)
        pending.request_id = crypto.randomUUID();

      await api('/rest/v1/rpc/awtar_employee_debt', pending);
    } catch (error) {
      alert(
        'لم يتم تأكيد التسجيل: ' + error.message +
        '\nاضغط نفس الزر لإعادة المحاولة بنفس رقم العملية.'
      );
      sending = false;
      button.disabled = false;
      return;
    }

    pending = null;
    form.reset();
    alert('تم التسجيل بنجاح');

    try {
      await employee();
    } catch (error) {
      alert('العملية محفوظة؛ اضغط تحديث الحسابات لتحديث العرض.');
      sending = false;
      button.disabled = false;
    }
  };
}
const employeeBeforeInvoice = employee;
employee = async function () {
  await employeeBeforeInvoice();

  const movement = document.getElementById('movement');
  if (!movement || profile?.role !== 'employee') return;
  if (document.getElementById('materialInvoice')) return;

  // إبقاء التسديد بالاستمارة القديمة
  const operation = document.getElementById('operation');
  operation.querySelector('option[value="withdraw"]')?.remove();
  operation.value = 'pay';
  operation.dispatchEvent(new Event('change'));

  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.innerHTML = `
    <h2>سحب مواد على الحساب</h2>
    <form id="materialInvoice">
      <fieldset style="border:0;padding:0;min-width:0">
        <label>الحساب</label>
        <select name="party" required>
          <option value="">اختر الحساب</option>
          ${accounts.map(p => `
            <option value="${esc(p.id)}">
              ${esc(p.name)} — المتبقي ${fmt(p.balance)}
            </option>
          `).join('')}
        </select>

        <div class="scroll">
          <table style="min-width:650px">
            <thead><tr>
              <th>المادة</th>
              <th>الكمية</th>
              <th>سعر الوحدة</th>
              <th>الإجمالي</th>
              <th>إزالة السطر</th>
            </tr></thead>
            <tbody id="invoiceRows"></tbody>
          </table>
        </div>

        <button type="button" id="invoiceAdd">
          إضافة مادة
        </button>
        <h3>المجموع الكلي:
          <span id="invoiceTotal">0 د.ع</span>
        </h3>
      </fieldset>

      <p id="invoiceStatus" role="status"></p>
      <button type="submit" id="invoiceSave">
        مراجعة وحفظ سحب المواد
      </button>
    </form>
  `;

  movement.closest('section').after(panel);

  const form = document.getElementById('materialInvoice');
  const rows = document.getElementById('invoiceRows');
  const fieldset = form.querySelector('fieldset');
  const saveButton = document.getElementById('invoiceSave');
  const status = document.getElementById('invoiceStatus');
  let pending = null;
  let sending = false;

  function calculate() {
    let total = 0;
    let valid = true;

    rows.querySelectorAll('tr').forEach(row => {
      const quantity = Number(row.querySelector('.qty').value);
      const price = Number(row.querySelector('.price').value);
      const line = quantity * price;

      const ok = Number.isSafeInteger(quantity) &&
        quantity > 0 && quantity <= 100000 &&
        Number.isSafeInteger(price) && price > 0 &&
        Number.isSafeInteger(line);

      row.querySelector('.lineTotal').textContent =
        ok ? fmt(line) : '—';

      if (ok) total += line;
      else valid = false;
    });

    if (!Number.isSafeInteger(total)) valid = false;

    document.getElementById('invoiceTotal').textContent =
      valid ? fmt(total) : 'تحقق من الكمية والسعر';

    return valid ? total : null;
  }

  function addRow() {
    if (rows.children.length >= 50)
      return alert('الحد الأعلى 50 مادة');

    const row = document.createElement('tr');
    row.innerHTML = `
      <td><input class="itemName"
        aria-label="اسم المادة"
        required maxlength="100"></td>
      <td><input class="qty" aria-label="الكمية"
        type="number" min="1" max="100000"
        step="1" value="1" required></td>
      <td><input class="price" aria-label="سعر الوحدة"
        type="number" min="1" max="9007199254740991"
        step="1" required></td>
      <td class="lineTotal">—</td>
      <td><button type="button">إزالة</button></td>
    `;

    row.querySelector('button').onclick = () => {
      row.remove();
      calculate();
    };
    rows.append(row);
    calculate();
  }

  document.getElementById('invoiceAdd').onclick = addRow;
  rows.oninput = calculate;
  addRow();

  form.onsubmit = async function (event) {
    event.preventDefault();
    if (sending || profile?.role !== 'employee') return;

    if (!pending) {
      const partyId = form.elements.party.value;
      const account = accounts.find(p => p.id === partyId);
      if (!account) return alert('اختر الحساب');

      const items = [...rows.querySelectorAll('tr')].map(row => ({
        name: row.querySelector('.itemName').value.trim(),
        quantity: Number(row.querySelector('.qty').value),
        price: Number(row.querySelector('.price').value)
      }));

      const total = calculate();
      if (!items.length || items.some(x => !x.name) ||
          total === null || total < 1)
        return alert('أكمل أسماء المواد والكميات والأسعار');

      if (!confirm(
        'تسجيل سحب مواد على: ' + account.name +
        '\nعدد السطور: ' + items.length +
        '\nالمجموع: ' + fmt(total) +
        '\nسيُضاف المجموع إلى الدين. تأكيد؟'
      )) return;

      pending = { party_id: partyId, items };
    }

    sending = true;
    fieldset.disabled = true;
    saveButton.disabled = true;
    status.textContent = 'جاري حفظ سحب المواد…';

    try {
      if (!pending.request_id)
        pending.request_id = crypto.randomUUID();

      await api('/rest/v1/rpc/awtar_material_invoice', pending);
    } catch (error) {
      sending = false;
      saveButton.disabled = false;
      saveButton.textContent = 'إعادة محاولة نفس العملية';
      status.textContent =
        'لم يتم تأكيد الحفظ: ' + error.message +
        ' — إعادة المحاولة تستخدم نفس رقم العملية لمنع التكرار.';
      return;
    }

    pending = null;
    status.textContent = 'تم حفظ المواد وإضافة مجموعها إلى الدين';
    alert('تم حفظ سحب المواد بنجاح');

    try {
      await employee();
    } catch (_) {
      status.textContent =
        'العملية محفوظة. اضغط تحديث الحسابات لتحديث الرصيد.';
    }
  };
};
// تحديث الحساب اليومي
const legacyDailyReport = makeDailyReport;
makeDailyReport = function (d, date) {
  if (d.dailyVersion !== 2 || date < d.startDate)
    return legacyDailyReport({
      ...d,
      opening: d.legacyOpening ?? d.opening
    }, date);

  const v = d.days?.[date];
  const rows = (d.entries || []).filter(e => e.date === date);
  const opening = Number(v?.opening || 0);
  const topups = Number(v?.topups || 0);
  const spent = rows.reduce((s, e) => s + Number(e.amount), 0);

  return {
    date, rows, opening, topups, spent,
    closing: opening + topups - spent,
    daily: true,
    closed: !!v?.closed,
    unopened: !v
  };
};

const legacyDailyTotals = sharedTotals;
sharedTotals = function (d) {
  if (d.dailyVersion !== 2) return legacyDailyTotals(d);

  return '<p>حساب يوم ' + esc(datefmt(d.date)) +
    ' — توقيت بغداد</p>' +
    stat('الرصيد الافتتاحي لليوم', Number(d.opening)) +
    stat('مخصص اليوم مع التعزيزات', Number(d.funded)) +
    stat('مصروف اليوم', Number(d.spent)) +
    stat('المتبقي لليوم', Number(d.remaining));
};

const legacyDailyRows = sharedRows;
sharedRows = function (d, openDays = new Map()) {
  const today = awtarToday();
  const groups = new Map([[today, []]]);
  for (const entry of d.entries) {
    if (!groups.has(entry.date)) groups.set(entry.date, []);
    groups.get(entry.date).push(entry);
  }

  return [...groups.keys()].sort().reverse().map(day => {
    const entries = groups.get(day);
    const total = entries.reduce((amount, entry) => amount + Number(entry.amount), 0);
    const isToday = day === today;
    const open = openDays.get(day) ?? isToday;
    return `<details class="daily-ledger-day" data-fund-date="${esc(day)}"${open ? ' open' : ''}>
      <summary><strong>${isToday ? 'اليوم · ' : ''}${esc(datefmt(day))}</strong><span>${fmt(total)}</span></summary>
      ${legacyDailyRows({ ...d, entries })}
    </details>`;
  }).join('');
};

const legacyDailyHTML = reportDailyHTML;
reportDailyHTML = function (r, showReceipts) {
  const html = legacyDailyHTML(r, showReceipts);
  if (!r.daily) return html;

  return html.replace(
    'الرصيد قبل اليوم:',
    'الرصيد الافتتاحي لهذا اليوم:'
  ) + '<p>' + (
    r.unopened ? 'لم يُفتح مخصص لهذا اليوم.' :
    r.closed ? 'تم ترحيل المتبقي إلى الإيرادات: ' +
      fmt(Math.max(0, r.closing)) :
      'يُرحّل المتبقي إلى الإيرادات بعد انتهاء اليوم.'
  ) + '</p>';
};

const dailyBeforeV2 = sharedDaily;
sharedDaily = async function () {
  await dailyBeforeV2();
  const form = document.getElementById('openingForm');
  if (form) {
    form.querySelector('h3').textContent =
      'الرصيد الافتتاحي لهذا اليوم — للمدير';
    form.querySelector('p').textContent =
      'التعديل يخص اليوم فقط. كل يوم جديد يبدأ بالمخصص الأساسي المحفوظ، والمتبقي من اليوم المنتهي يُسجّل إيراداً مرة واحدة.';
  }
};

recordFund = async function (event, operation) {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.sending === 'yes') return;

  const f = new FormData(form);
  const amount = Number(f.get('amount'));
  const date = operation === 'spend'
    ? f.get('expense_date') : awtarToday();

  if (!Number.isSafeInteger(amount) || amount < 1 || !date)
    return alert('تحقق من المبلغ والتاريخ');

  const body = {
    operation,
    amount,
    item: operation === 'spend'
      ? f.get('item') : 'تعزيز رصيد',
    details: f.get('details'),
    expense_date: date
  };

  const signature = JSON.stringify(body);

  if (form.dataset.pending &&
      form.dataset.signature !== signature)
    return alert(
      'لم يُؤكد حفظ المحاولة السابقة. أعد نفس البيانات للتحقق قبل إدخال عملية أخرى.'
    );

  if (!form.dataset.pending) {
    if (!confirm(
      'تأكيد ' + (operation === 'spend' ? 'صرف ' : 'إضافة ') +
      fmt(amount) + ' بتاريخ ' + datefmt(date) + '؟'
    )) return;

    form.dataset.pending = crypto.randomUUID();
    form.dataset.signature = signature;
  }

  form.dataset.sending = 'yes';
  busy(true);
  let saved = false;

  try {
    await api('/rest/v1/rpc/awtar_cash_record_dated', {
      ...body,
      request_id: form.dataset.pending
    });

    saved = true;
    delete form.dataset.pending;
    delete form.dataset.signature;
    form.reset();

    if (form.elements.expense_date)
      form.elements.expense_date.value = awtarToday();

    if (profile.role === 'admin') await refreshAdmin();
    await refreshFund();
    alert('تم الحفظ');
  } catch (error) {
    alert(saved
      ? 'العملية محفوظة؛ حدّث الصفحة لعرض الرصيد.'
      : 'لم يتم تأكيد الحفظ: ' + error.message +
        ' — تحقق من السجل؛ إعادة نفس المحاولة تستخدم رقم العملية نفسه.');
  } finally {
    delete form.dataset.sending;
    busy(false);
  }
};

const refreshAdminBeforeDailyV2 = refreshAdmin;
refreshAdmin = async function () {
  await api('/rest/v1/rpc/awtar_cash_summary', {});
  return refreshAdminBeforeDailyV2();
};

const removeEntryBeforeDailyV2 = removeEntry;
removeEntry = function (id) {
  if (db.entries.find(e => e.id === id)?.dailyReturnDate)
    return alert(
      'هذا إيراد ترحيل تلقائي. لتصحيحه عدّل مصروفات اليوم الأصلي؛ يتحدث المتبقي تلقائياً.'
    );
  return removeEntryBeforeDailyV2(id);
};

/* Fund accounting v3: main cash and petty cash are separate assets. */
function awtarAutomaticReturn(e) {
  return !!e.dailyReturnDate && e.id === 'daily_return_' + e.dailyReturnDate;
}
function awtarCashPosition(state) {
  const rows = (state.entries || []).filter(e => !awtarAutomaticReturn(e));
  const total = rows.reduce((s,e) => s + (e.method === 'نقدي'
    ? (e.type === 'income' ? 1 : e.type === 'expense' ? -1 : 0) * Number(e.amount) : 0),0);
  const fund = state.dailyFund || {};
  const held = Object.values(fund.days || {}).reduce((s,d) =>
    s + (!d.closed ? Number(d.remaining || 0) : 0),0);
  return {total, held, main: total - held};
}
function awtarWithoutReturns(fn) {
  return function(...args) {
    const original = db.entries;
    db.entries = original.filter(e => !awtarAutomaticReturn(e));
    try { return fn.apply(this,args); } finally { db.entries = original; }
  };
}
cashBalance = function() { return awtarCashPosition(db).main; };
home = awtarWithoutReturns(home);
const awtarHomeBeforeFunds = home;
home = function() {
  const p = awtarCashPosition(db);
  return awtarHomeBeforeFunds() +
    '<section class="panel"><h2>توزيع النقد المسجّل</h2><div class="cards">' +
    stat('الموجود بعهدة الصرف',p.held) + stat('النقد الكلي: الصندوق والعهدة',p.total) +
    '</div><p class="muted">تخصيص العهدة تحويل داخلي. المتبقي يرجع للصندوق دون احتسابه إيراداً جديداً. الأرصدة مبنية على الحركات المسجّلة.</p>' +
    (db.dailyFund?.accountingVersion === 3 ? '' :
    '<p class="notice">حساب الإيرادات يستبعد ترحيل العهدة الآلي. يلزم تشغيل تحديث قاعدة البيانات fund-accounting-v3.sql لإيقاف التمويل اليومي التلقائي وتصحيح السجل المشترك.</p>') +
    (p.main < 0 ? '<p class="notice">الصندوق المسجّل لا يغطي عهدة الصرف. راجع إيرادات النقد والرصيد السابق والمبالغ المسلّمة فعلياً؛ لا تضف إيرادات وهمية لتسوية الفرق.</p>' : '') +
    '</section>';
};
ledger = awtarWithoutReturns(ledger);
showReport = awtarWithoutReturns(showReport);
exportCSV = awtarWithoutReturns(exportCSV);
printLedger = awtarWithoutReturns(printLedger);
const awtarDailyHTMLBeforeAccounting = reportDailyHTML;
reportDailyHTML = function(r, showReceipts) {
  return awtarDailyHTMLBeforeAccounting(r, showReceipts)
    .replace('تم ترحيل المتبقي إلى الإيرادات:', 'المتبقي المعاد إلى الصندوق (تحويل داخلي):')
    .replace('يُرحّل المتبقي إلى الإيرادات بعد انتهاء اليوم.', 'يعود المتبقي إلى الصندوق بعد انتهاء اليوم، ولا يزيد الإيرادات.');
};
const awtarDailyBeforeAccounting = sharedDaily;
sharedDaily = async function() {
  await awtarDailyBeforeAccounting();
  const opening = document.getElementById('openingForm');
  if (opening) {
    opening.querySelector('h3').textContent = 'المبلغ المسلّم من الصندوق لعهدة اليوم';
    opening.querySelector('p').textContent = 'اكتب مجموع عهدة بداية اليوم الفعلية. تغيير المبلغ يصحح التحويل، ولا يسجّل مصروفاً. للتمويل اللاحق استخدم تعزيز العهدة.';
    opening.querySelector('button').textContent = 'حفظ مبلغ العهدة';
  }
  const top = document.getElementById('cloudTopup');
  if (top) {
    top.closest('section').querySelector('h2').textContent = 'تعزيز العهدة من الصندوق — للمدير';
    top.querySelector('button').textContent = 'تحويل المبلغ للعهدة';
  }
};


/* Contact calling v2: attach to each account card, independently of print markup. */
(() => {
  function phoneForCall(value) {
    let n = String(value ?? '').trim()
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/[\s().\-–—]/g, '');
    if (n.startsWith('00')) n = '+' + n.slice(2);
    if (/^9640?7\d{9}$/.test(n)) n = '+964' + n.replace(/^9640?/, '');
    if (/^\+96407\d{9}$/.test(n)) n = '+964' + n.slice(5);
    if (/^07\d{9}$/.test(n)) n = '+964' + n.slice(1);
    if (/^7\d{9}$/.test(n)) n = '+964' + n;
    return /^\+?\d{7,15}$/.test(n) ? n : '';
  }
  const previous = parties;
  parties = function(type) {
    const html = previous.apply(this, arguments);
    const root = document.createElement('div');
    root.innerHTML = html;
    for (const form of root.querySelectorAll('form[onsubmit]')) {
      const handler = form.getAttribute('onsubmit') || '';
      if (!handler.includes('addMovement(')) continue;
      const p = db.parties.find(p => p.type === type &&
        (handler.includes("'" + p.id + "'") || handler.includes('"' + p.id + '"')));
      const number = p && phoneForCall(p.phone);
      if (!number) continue;
      const card = form.closest('.panel');
      const header = card && card.querySelector('.topline');
      if (!header || header.querySelector('[data-awtar-call]')) continue;
      const link = document.createElement('a');
      link.className = 'btn no-print';
      link.dataset.awtarCall = p.id;
      link.href = 'tel:' + number;
      link.textContent = '📞 اتصال';
      link.setAttribute('aria-label', 'اتصال بـ ' + p.name);
      link.style.cssText = 'display:inline-block;text-decoration:none;background:#19685e;color:#fff;padding:10px 16px;border-radius:12px;margin:8px;min-height:44px;box-sizing:border-box';
      (header.querySelector('h3')?.parentElement || header).append(link);
    }
    return root.innerHTML;
  };
})();

/* Private, shared invoice attachments. Accounting balances are never changed. */
(() => {
  const bucket = 'awtar-invoices';
  let currentParty = null;
  let uploading = false;
  let requestGeneration = 0;
  const mimeExtensions = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif','application/pdf':'pdf'};
  const previousParties = parties;
  parties = function(type) {
    const root = document.createElement('div');
    root.innerHTML = previousParties.apply(this, arguments);
    for (const form of root.querySelectorAll('form[onsubmit]')) {
      const handler = form.getAttribute('onsubmit') || '';
      if (!handler.includes('addMovement(')) continue;
      const p = db.parties.find(p => p.type === type &&
        (handler.includes("'" + p.id + "'") || handler.includes('"' + p.id + '"')));
      if (!p) continue;
      const card = form.closest('.panel');
      if (!card || card.querySelector('[data-invoice-party]')) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'no-print';
      button.dataset.invoiceParty = p.id;
      button.textContent = '📎 فواتير المكتب';
      button.style.cssText = 'margin-top:12px;margin-bottom:8px';
      form.before(button);
    }
    return root.innerHTML;
  };
  function invoiceAccounts() {
    return profile?.role === 'admin' ? db.parties : accounts;
  }
  const employeeBeforeInvoices = employee;
  employee = async function() {
    await employeeBeforeInvoices.apply(this, arguments);
    if (profile?.role !== 'employee') return;
    const panel = document.createElement('section');
    panel.className = 'panel';
    panel.innerHTML = '<h2>📎 فواتير المكاتب</h2><p>اختَر الحساب لرفع فاتورة أو فتح الفواتير المحفوظة. رفع الفاتورة لا يغيّر رصيد الدين.</p>';
    if (!accounts.length) panel.insertAdjacentHTML('beforeend','<p>لا توجد حسابات متاحة حالياً.</p>');
    for (const p of accounts) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.invoiceParty = p.id;
      button.textContent = '📎 ' + p.name;
      button.style.cssText = 'display:block;margin:8px 0;min-height:44px';
      panel.append(button);
    }
    app.append(panel);
  };
  function closeInvoices() {
    if (uploading) return alert('انتظر اكتمال رفع الفاتورة أولاً.');
    requestGeneration++;
    document.getElementById('awtarInvoiceView')?.remove();
    currentParty = null;
  }
  async function storageRequest(path, options = {}) {
    const epoch=sessionEpoch;
    const credential=await accessForRequest();
    if(epoch!==sessionEpoch)throw Error(sessionEndedMessage);
    const response = await fetch(cfg.url + '/storage/v1/' + path, {
      ...options,
      headers: {apikey:cfg.key, Authorization:'Bearer ' + credential.access_token, ...(options.headers || {})}
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(jwtExpired(response.status,result)?sessionEndedMessage:result.message || result.error || 'تعذر حفظ أو فتح الفاتورة');
    return result;
  }
  function ready() {
    if (!['admin','employee'].includes(profile?.role) || !session?.access_token) throw Error('سجّل الدخول بحساب مخوّل.');
  }
  async function loadInvoices(partyId) {
    const generation = ++requestGeneration;
    const list = document.getElementById('awtarInvoiceList');
    list.textContent = 'جارٍ تحميل الفواتير…';
    try {
      const rows = await api('/rest/v1/awtar_invoices?party_id=eq.' + encodeURIComponent(partyId) + '&select=*&order=invoice_date.desc,created_at.desc');
      if (generation !== requestGeneration || currentParty !== partyId) return;
      list.innerHTML = rows.length ? rows.map(r => `<article class="panel" style="margin-top:10px">
        <b>${esc(r.invoice_number || 'فاتورة بدون رقم')}</b> — ${esc(datefmt(r.invoice_date))}
        <p>${r.amount == null ? '' : 'المبلغ: ' + fmt(r.amount)}</p>
        <p>${esc(r.original_name)} — ${(r.size_bytes / 1024 / 1024).toFixed(2)} MB</p>
        ${r.note ? '<p>' + esc(r.note) + '</p>' : ''}
        <button type="button" data-invoice-open="${esc(r.object_path)}">فتح الفاتورة</button>
        <button type="button" data-invoice-download="${esc(r.object_path)}">تنزيل الفاتورة</button>
        </article>`).join('') : '<p>ماكو فواتير محفوظة لهذا الحساب بعد.</p>';
    } catch (error) {
      if (generation !== requestGeneration || currentParty !== partyId) return;
      list.textContent = 'تعذر تحميل الفواتير: ' + error.message + ' — إذا كانت أول مرة، شغّل ملف invoices-setup.sql ثم اضغط تحديث.';
    }
  }
  async function showInvoices(partyId) {
    ready();
    if (uploading) return;
    const p = invoiceAccounts().find(p => p.id === partyId);
    if (!p) throw Error('الحساب غير موجود');
    closeInvoices();
    currentParty = partyId;
    const view = document.createElement('section');
    view.id = 'awtarInvoiceView';
    view.setAttribute('role','dialog');
    view.setAttribute('aria-modal','true');
    view.setAttribute('aria-label','فواتير ' + p.name);
    view.style.cssText = 'position:fixed;inset:0;background:#f3f6f5;z-index:10001;overflow:auto;padding:16px;box-sizing:border-box;direction:rtl';
    view.innerHTML = `<div style="max-width:760px;margin:auto"><div class="panel">
      <button type="button" data-invoice-close>رجوع للحساب</button>
      <h2>📎 فواتير ${esc(p.name)}</h2>
      <p>الفواتير محفوظة مع الحساب وتظهر من أجهزتك عند دخولك بحساب مخوّل.</p>
      <p>حفظ الفاتورة لا يسجّل ديناً أو مصروفاً؛ سجّل الحركة المالية من الحساب عند الحاجة.</p>
      <form id="awtarInvoiceUpload">
      <div><label>رقم الفاتورة (اختياري)</label><input name="invoice_number" maxlength="100"></div>
      <div><label>تاريخ الفاتورة</label><input name="invoice_date" type="date" value="${awtarToday()}" required></div>
      <div><label>مبلغ الفاتورة — دينار عراقي (اختياري)</label><input name="invoice_amount" type="number" min="0" step="1"></div>
      <div><label>ملاحظات (اختياري)</label><input name="invoice_note" maxlength="500"></div>
      <div><label>من الاستوديو أو ملف PDF — حتى 10 ميغابايت</label><input name="invoice_file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif"></div>
      <div><label>أو صوّر الفاتورة بالكاميرا</label><input name="invoice_camera" type="file" accept="image/*" capture="environment"></div>
      <p id="awtarInvoiceChosen" role="status"></p>
      <button type="submit">حفظ الفاتورة</button><p id="awtarInvoiceStatus" role="status"></p>
      </form></div><div class="panel"><button type="button" data-invoice-refresh>تحديث الفواتير</button><div id="awtarInvoiceList"></div></div></div>`;
    document.body.append(view);
    const form = view.querySelector('form');
    for (const name of ['invoice_file','invoice_camera']) {
      form.elements[name].addEventListener('change', () => {
        const other = name === 'invoice_file' ? 'invoice_camera' : 'invoice_file';
        if (form.elements[name].files.length) form.elements[other].value = '';
        view.querySelector('#awtarInvoiceChosen').textContent = form.elements[name].files[0]?.name || '';
      });
    }
    form.addEventListener('submit', uploadInvoice);
    await loadInvoices(partyId);
  }
  async function uploadInvoice(event) {
    event.preventDefault();
    if (uploading) return;
    const form = event.target;
    const status = document.getElementById('awtarInvoiceStatus');
    let uploadedPath = null;
    let metadataAttempted = false;
    try {
      ready();
      const partyId = currentParty;
      if (!invoiceAccounts().some(p => p.id === partyId)) throw Error('الحساب غير موجود');
      const file = form.elements.invoice_file.files[0] || form.elements.invoice_camera.files[0];
      if (!file) throw Error('اختَر صورة أو PDF للفاتورة أولاً');
      if (!file.size || file.size > 10485760) throw Error('حجم الملف لازم يكون أكثر من صفر وبحد أقصى 10 ميغابايت');
      const fallback = {jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',heic:'image/heic',heif:'image/heif',pdf:'application/pdf'};
      const mime = file.type || fallback[file.name.split('.').pop().toLowerCase()];
      if (!mimeExtensions[mime]) throw Error('اختَر صورة JPG أو PNG أو WEBP أو HEIC أو ملف PDF');
      const data = new FormData(form);
      const value = String(data.get('invoice_amount') || '').trim();
      const amount = value === '' ? null : Number(value);
      if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) throw Error('أدخل مبلغاً صحيحاً');
      const date = data.get('invoice_date');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('أدخل تاريخ الفاتورة');
      uploading = true;
      form.querySelector('button[type=submit]').disabled = true;
      status.textContent = 'جارٍ رفع وحفظ الفاتورة… لا تغلق الصفحة.';
      const invoiceId = crypto.randomUUID();
      const objectPath = session.user.id + '/' + invoiceId + '.' + mimeExtensions[mime];
      await storageRequest('object/' + bucket + '/' + objectPath, {method:'POST',headers:{'Content-Type':mime,'x-upsert':'false'},body:file});
      uploadedPath = objectPath;
      const record = {id:invoiceId,party_id:partyId,invoice_number:String(data.get('invoice_number') || '').trim(),invoice_date:date,amount,note:String(data.get('invoice_note') || '').trim(),object_path:objectPath,original_name:file.name,mime_type:mime,size_bytes:file.size};
      metadataAttempted = true;
      try {
        await api('/rest/v1/awtar_invoices',record);
      } catch (error) {
        // A response may be lost after commit: confirm the same ID before cleanup.
        let confirmed;
        try {confirmed = await api('/rest/v1/awtar_invoices?id=eq.' + invoiceId + '&select=id');}
        catch (_) {throw Error('تعذر تأكيد الحفظ. اضغط تحديث الفواتير بعد رجوع الاتصال قبل إعادة الرفع.');}
        if (!confirmed.length) {
          metadataAttempted = false;
          throw error;
        }
      }
      uploadedPath = null;
      form.reset();
      form.elements.invoice_date.value = awtarToday();
      document.getElementById('awtarInvoiceChosen').textContent = '';
      status.textContent = 'تم حفظ الفاتورة ✅';
      await loadInvoices(partyId);
    } catch (error) {
      if (uploadedPath && !metadataAttempted) {
        try {await storageRequest('object/' + bucket,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[uploadedPath]})});} catch (_) {}
      }
      status.textContent = 'لم يتم تأكيد الحفظ: ' + error.message;
    } finally {
      uploading = false;
      form.querySelector('button[type=submit]').disabled = false;
    }
  }
  document.addEventListener('click', async event => {
    const target = event.target.closest('button');
    if (!target) return;
    try {
      if (target.hasAttribute('data-invoice-party')) return await showInvoices(target.dataset.invoiceParty);
      if (target.hasAttribute('data-invoice-close')) return closeInvoices();
      if (target.hasAttribute('data-invoice-refresh')) {ready();return await loadInvoices(currentParty);}
      const path = target.dataset.invoiceOpen || target.dataset.invoiceDownload;
      if (!path) return;
      ready();
      // Open synchronously so Safari permits the new tab.
      const popup = window.open('about:blank','_blank');
      if (!popup) throw Error('اسمح بفتح النوافذ لهذا الموقع ثم أعد المحاولة');
      try {
        popup.opener = null;
        const result = await storageRequest('object/sign/' + bucket + '/' + path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expiresIn:300})});
        let url = cfg.url + '/storage/v1' + result.signedURL;
        if (target.dataset.invoiceDownload) url += '&download=';
        popup.location.href = url;
      } catch(error) {popup.close();throw error;}
    } catch(error) {alert(error.message);}
  });
})();



/* Remove a completed print job before another statement can be printed. */
function clearDailyPrintJob(){
  document.getElementById('awtarPrintArea')?.remove();
  document.getElementById('awtarPrintStyle')?.remove();
}
window.addEventListener('afterprint',clearDailyPrintJob);
const statementBeforePrintCleanup=openStatement;
openStatement=function(){clearDailyPrintJob();return statementBeforePrintCleanup.apply(this,arguments);};

const employeeBeforeCashierPermission=employee;
employee=async function(){
  const rows=await api('/rest/v1/awtar_users?user_id=eq.'+encodeURIComponent(profile.user_id)+'&select=*');
  if(!rows.length){logout();return;}
  profile=rows[0];
  if(profile.debts_enabled){
    await employeeBeforeCashierPermission.apply(this,arguments);
    if(!profile.expenses_enabled)nav.querySelector('button[onclick="sharedDaily()"]')?.remove();
  }else{
    accounts=[];
    clearInterval(dailyPoll);
    nav.innerHTML='<button onclick="employee().catch(x=>alert(x.message))">تحديث الصلاحيات</button><button onclick="logout()">خروج</button>';
    if(profile.expenses_enabled)nav.insertAdjacentHTML('afterbegin','<button onclick="sharedDaily()">الصرفيات اليومية</button>');
    app.innerHTML='<section class="panel"><h2>أهلاً '+esc(profile.name)+'</h2><p>اختَر العمل المطلوب من القائمة.</p></section>';
  }
  if(profile?.cashier_enabled&&!nav.querySelector('[data-cashier-nav]'))nav.insertAdjacentHTML('afterbegin','<button data-cashier-nav onclick="cashierPage()">مطابقة الكاشير</button>');
};

function suggestStaffPassword(form){
 const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
 const random=new Uint8Array(16);
 const limit=256-(256%alphabet.length);
 const characters=[];
 while(characters.length<16){
   crypto.getRandomValues(random);
   for(const value of random){
     if(value<limit)characters.push(alphabet[value%alphabet.length]);
     if(characters.length===16)break;
   }
 }
 form.elements.password.value=characters.join('').match(/.{4}/g).join('-');
 form.elements.password.focus();
 form.elements.password.select();
}
function toggleStaffPassword(button){
 const field=button.form.elements.password;
 const show=field.type==='password';
 field.type=show?'text':'password';
 button.textContent=show?'إخفاء':'إظهار';
}
