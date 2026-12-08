'use strict';
(() => {
  const isAdmin=()=>profile?.role==='admin'&&!!session?.user?.id;
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  function addActions(html) {
    if(!isAdmin())return html;
    const box=document.createElement('div');
    box.innerHTML=html;
    for(const b of box.querySelectorAll('[data-expense-receipt]')){
      let e;
      try{e=JSON.parse(b.dataset.expenseReceipt);}catch(_){continue;}
      if(!uuid.test(e?.id||'')||!e.date||b.parentElement.querySelector('[data-correct-daily-expense]'))continue;
      const edit=document.createElement('button');
      edit.type='button';
      edit.className='no-print';
      edit.textContent='تعديل الصرفية';
      edit.dataset.correctDailyExpense='';
      edit.style.cssText='display:block;min-height:44px;margin-top:6px';
      b.parentElement.append(edit);
    }
    return box.innerHTML;
  }
  const oldRows=sharedRows;
  sharedRows=function(){return addActions(oldRows.apply(this,arguments));};
  const oldReport=reportDailyHTML;
  reportDailyHTML=function(report,actions){const html=oldReport.apply(this,arguments);return actions?addActions(html):html;};
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-correct-daily-expense]');
    if(!button||!isAdmin()||document.getElementById('awtarCorrectDaily'))return;
    const entry=JSON.parse(button.parentElement.querySelector('[data-expense-receipt]').dataset.expenseReceipt);
    const before={date:entry.date,amount:Number(entry.amount),category:entry.category||'',note:entry.note||'',editVersion:entry.expenseEditVersion||null};
    const dialog=document.createElement('dialog');
    dialog.id='awtarCorrectDaily'; dialog.dir='rtl';
    dialog.style.cssText='width:min(91vw,480px);max-height:88vh;overflow:auto;border:1px solid #b6cbc7;border-radius:12px;padding:16px';
    dialog.innerHTML='<h2 id="awtarCorrectDailyTitle">تعديل الصرفية</h2><p data-stamp></p><form><label>اسم المادة<input name="item" required maxlength="100"></label><label>المبلغ (دينار)<input name="amount" inputmode="numeric" required maxlength="25"></label><label>التفاصيل<textarea name="note" required maxlength="300" rows="3"></textarea></label><p class="muted">التعديل على نفس القيد، بدون تغيير التاريخ أو الوصل.</p><p data-status role="status"></p><button type="submit">حفظ التعديل</button> <button type="button" data-cancel>إلغاء</button></form>';
    dialog.setAttribute('aria-labelledby','awtarCorrectDailyTitle');
    dialog.querySelector('[data-stamp]').textContent=datefmt(entry.date)+(entry.actorName?' · أدخلها: '+entry.actorName:'');
    const form=dialog.querySelector('form'),fields=form.elements,status=dialog.querySelector('[data-status]');
    fields.item.value=before.category;fields.amount.value=before.amount;fields.note.value=before.note;
    const cancel=dialog.querySelector('[data-cancel]'),save=form.querySelector('button[type=submit]');
    const owner=session.user.id;
    let sending=false,lastRequest=null,lastInput=null;
    cancel.onclick=()=>{if(!sending)dialog.close();};
    dialog.oncancel=e=>{if(sending)e.preventDefault();};
    dialog.onclose=()=>{dialog.remove();if(button.isConnected)button.focus();};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(sending||!isAdmin()||session.user.id!==owner)return;
      const p_item=fields.item.value.trim(),p_note=fields.note.value.trim();
      const digits=fields.amount.value.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)-(c<='٩'?1632:1776)));
      const p_amount=/^(?:[0-9]+|[0-9]{1,3}(?:[,٬][0-9]{3})+)$/.test(digits)?Number(digits.replace(/[,٬]/g,'')):NaN;
      if(!Number.isSafeInteger(p_amount)||p_amount<1||!p_item||!p_note){status.textContent='اكتب مبلغاً صحيحاً واسم المادة والتفاصيل.';return;}
      const key=JSON.stringify([p_amount,p_item,p_note]);
      if(key!==lastInput){lastRequest=crypto.randomUUID();lastInput=key;}
      sending=true;save.disabled=true;cancel.disabled=true;status.textContent='جارٍ حفظ التعديل…';
      try {
        const result=await api('/rest/v1/rpc/awtar_cash_correct',{p_request:lastRequest,p_id:entry.id,p_before:before,p_amount,p_item,p_note});
        if(result?.id!==entry.id)throw Error('تعذّر تأكيد الحفظ. جرّب نفس التعديل مرة ثانية.');
      } catch(e) {
        status.textContent=e.message||'تعذر تأكيد الحفظ. جرّب حفظ نفس التعديل مرة ثانية.';
        return;
      } finally {sending=false;save.disabled=false;cancel.disabled=false;}
      dialog.close();
      try{await refreshAdmin();await refreshFund();}catch(_){alert('تم حفظ التعديل. حدّث الكشف لعرضه.');return;}
      alert('تم حفظ التعديل على نفس الصرفية.');
    };
    document.body.append(dialog);
    dialog.showModal();
  });
})();
