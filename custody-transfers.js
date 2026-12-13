'use strict';
(() => {
  const field = 'cashierCustodyTransfers';
  const names = Object.freeze({omar:'عمر', imad:'عماد'});
  const direction = Object.freeze({omarToImad:['omar','imad'], imadToOmar:['imad','omar']});
  const finance = window.awtarMeatFinance;
  let pending = null, working = false;
  const isAdmin = () => profile?.role === 'admin';
  const savedTransfers = state => Array.isArray(state[field]) ? state[field] : [];
  const validRows = state => savedTransfers(state).filter(r => r
    && Object.hasOwn(direction,r.direction)
    && typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)
    && Number.isSafeInteger(r.amount) && r.amount > 0);
  const label = key => {
    const [from,to] = direction[key];
    return 'من ' + names[from] + ' إلى ' + names[to];
  };
  function monthTotals(matches, state, month) {
    const result = {omar:0, imad:0, outgoing:0, incoming:0, rows:[]};
    for (const row of matches) {
      if (row.date?.slice(0,7) !== month || row.kind === 'workers') continue;
      if (Object.hasOwn(names,row.custody)) {
        result[row.custody] += Number(row.total) - (Number(row.master)||0) - (Number(row.opening)||0);
      }
    }
    result.rows = validRows(state).filter(r => r.date.slice(0,7) === month);
    for (const row of result.rows) {
      const [from,to] = direction[row.direction];
      result[from] -= row.amount;
      result[to] += row.amount;
      result[from === 'omar' ? 'outgoing' : 'incoming'] += row.amount;
    }
    return result;
  }
  function section(month, totals, message = '') {
    const locked = monthLocked(month);
    const date = monthDate(month);
    return `<section class="panel" id="awtarCustodyTransfers"><h2>تحويل عهدة نقدية</h2>
      <div class="cards">${stat('عهدة عمر لهذا الشهر بعد التحويلات',totals.omar)}
      ${stat('عهدة عماد لهذا الشهر بعد التحويلات',totals.imad)}</div>
      <p class="muted">الأرقام أعلاه حسب تسليمات الكاشير وتحويلات هذا الشهر فقط، مو جرد للصندوق. التحويل ينقص من عهدة المرسِل ويزيد عهدة المستلم. ما ينحسب إيراد أو مصروف وما يغيّر الماستر.</p>
      ${locked ? '<p class="notice">الشهر مقفول. افتحه من الإقفال الشهري حتى تسجّل تحويل بتاريخه.</p>' : `<form id="awtarCustodyForm" class="no-print">
        <div><label for="custodyDirection">اتجاه التحويل</label><select id="custodyDirection" name="route" required><option value="">اختَر المرسِل والمستلم</option><option value="imadToOmar">من عماد إلى عمر</option><option value="omarToImad">من عمر إلى عماد</option></select></div>
        <div><label for="custodyAmount">المبلغ (د.ع)</label><input id="custodyAmount" name="amount" type="number" step="1" min="1" max="999999999999" inputmode="numeric" required></div>
        <div><label for="custodyDate">تاريخ التسليم</label><input id="custodyDate" name="date" type="date" value="${esc(date)}" min="${esc(month)}-01" max="${esc(date)}" required></div>
        <div><label for="custodyNote">ملاحظة أو رقم وصل (اختياري)</label><input id="custodyNote" name="note" maxlength="200"></div>
        <button type="submit">تسجيل تحويل العهدة</button></form>`}
      <p id="awtarCustodyResult" role="status">${esc(message)}</p>
      <details ${totals.rows.length ? 'open' : ''}><summary>سجل التحويلات لهذا الشهر (${totals.rows.length})</summary>
      ${totals.rows.length ? `<div class="scroll"><table><thead><tr><th>التاريخ</th><th>الاتجاه</th><th>المبلغ</th><th>الملاحظة</th></tr></thead><tbody>
        ${[...totals.rows].sort((a,b)=>b.date.localeCompare(a.date)||Number(b.created)-Number(a.created)).map(r=>`<tr><td>${esc(datefmt(r.date))}</td><td>${label(r.direction)}</td><td>${fmt(r.amount)}</td><td>${esc(r.note || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<p>ماكو تحويلات مسجلة لهذا الشهر.</p>'}</details>
      </section>`;
  }
  const previousPage = cashierPage;
  cashierPage = function () {
    previousPage.apply(this, arguments);
    if (!isAdmin()) return;
    const anchor = document.getElementById('awtarCashierCustody');
    if (!anchor) return;
    const month = filterMonth || awtarMonthNow();
    anchor.insertAdjacentHTML('afterend',section(month,monthTotals(cashierGroups(),db,month)));
    const form = document.getElementById('awtarCustodyForm');
    if (form) form.onsubmit = event => submit(event,form,month);
  };
  async function submit(event, form, month) {
    event.preventDefault();
    if (!isAdmin() || working || monthPendingSave || !form.reportValidity()) return;
    const status = document.getElementById('awtarCustodyResult');
    const button = form.querySelector('[type=submit]');
    const uid = session?.user?.id;
    if (!uid) return;
    const active = () => isAdmin() && uid === session?.user?.id;
    const liveForm = () => active() && form.isConnected;
    if (pending?.uid !== uid) pending = null;
    const route = form.elements.route.value;
    const amount = form.elements.amount.valueAsNumber;
    const date = form.elements.date.value, note = form.elements.note.value.trim();
    const key = JSON.stringify([route, amount, date, note]);
    if (!Object.hasOwn(direction,route) || !Number.isSafeInteger(amount) || amount < 1
        || amount > 999999999999 || date.slice(0,7) !== month || note.length > 200) {
      status.textContent = 'اختَر الاتجاه وأدخل مبلغ وتاريخ صحيحين.';
      return;
    }
    const finish = (message) => {
      if (!active()) return;
      filterMonth = month;
      monthFollowCurrent = month === awtarMonthNow();
      cashierPage();
      const result = document.getElementById('awtarCustodyResult');
      if (result) result.textContent = message;
    };
    working = button.disabled = true;
    status.textContent = 'جارٍ التحقق من العهدة…';
    try {
      if (!finance?.ensureDate || !finance?.commitAccounts) throw Error('تعذّر تحميل خدمة الحفظ. حدّث الصفحة وجرب مرة ثانية.');
      await refreshAdmin();
      if (!liveForm()) return;
      finance.ensureDate(date);
      if (monthLocked(month)) throw Error('الشهر مقفول.');
      if (pending && savedTransfers(db).some(r=>r?.id===pending.row.id)) {
        pending = null;
        finish('التحويل السابق محفوظ. راجع السجل قبل إضافة تحويل ثاني.');
        return;
      }
      if (pending && pending.key !== key) {
        throw Error('المحاولة السابقة ما ظهرت بالسجل. أعد نفس بياناتها أولاً حتى نتأكد من تسجيلها.');
      }
      if (db[field] !== undefined && !Array.isArray(db[field])) throw Error('تعذّر قراءة سجل التحويلات.');
      const totals = monthTotals(cashierGroups(),db,month);
      const [from] = direction[route];
      if (!pending) {
        const duplicate = totals.rows.some(r=>r.direction===route&&r.date===date&&r.amount===amount);
        const warning = (duplicate ? '\nموجود تحويل بنفس الاتجاه والمبلغ والتاريخ. سجّله فقط إذا صار تسليم ثاني فعلاً.' : '') +
          (amount > totals[from] ? '\nالمبلغ أعلى من عهدة المرسِل المحسوبة من تسليمات هذا الشهر. تأكد من النقد المسلّم فعلاً.' : '');
        if (!confirm('تسجيل تسليم نقد فعلي ' + label(route) + ' بقيمة ' + fmt(amount) + '؟' + warning)) {
          status.textContent = 'ما تسجّل أي تحويل.';
          return;
        }
        pending = {uid,key,row:{id:id(),direction:route,amount,date,note,created:Date.now(),recordedBy:uid}};
      }
      const attempt = pending;
      const next = structuredClone(db);
      next[field] = [...savedTransfers(next),attempt.row];
      status.textContent = 'جارٍ حفظ تحويل العهدة…';
      try {
        await finance.commitAccounts(next);
      } catch (error) {
        if (!active()) return;
        try { await refreshAdmin(); } catch (_) {}
        if (!active()) return;
        if (!savedTransfers(db).some(r=>r?.id===attempt.row.id)) {
          finish('ما تأكد حفظ التحويل. راجع السجل، وإذا تعيد المحاولة استخدم نفس البيانات حتى ما يتكرر.');
          const retry = document.getElementById('awtarCustodyForm');
          if (retry) {
            retry.elements.route.value = route; retry.elements.amount.value = amount;
            retry.elements.date.value = date; retry.elements.note.value = note;
          }
          return;
        }
      }
      pending = null;
      finish('تم تسجيل تحويل العهدة ' + label(route) + ' بقيمة ' + fmt(amount) + '.');
    } catch (error) {
      if (liveForm()) status.textContent = error.message || 'تعذّر تسجيل تحويل العهدة.';
    } finally {
      working = button.disabled = false;
    }
  }
})();
