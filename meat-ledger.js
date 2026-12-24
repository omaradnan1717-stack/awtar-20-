'use strict';
(() => {
  const employeeName = 'hamdan.1177';
  const endpoint = '/rest/v1/awtar_meat_purchases';
  const isAdmin = () => profile?.role === 'admin';
  const canEnter = () => isAdmin() || (profile?.role === 'employee' && profile.username === employeeName);
  const purchasePrices = [17000, 16000, 19000];
  const productName = price => Number(price) === 16000 ? 'شحم' : Number(price) === 17000 ? 'لحم' : Number(price) === 19000 ? 'نصف خروف' : 'غير مصنّف';
  const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
  function weightBreakdown(rows) {
    const grams = {'لحم': 0, 'شحم': 0, 'نصف خروف': 0, 'غير مصنّف': 0};
    for (const row of rows) grams[productName(row.price_per_kg)] += Math.round(Number(row.kg) * 1000);
    return Object.entries(grams).filter(([name, weight]) => name !== 'غير مصنّف' || weight)
      .map(([name, weight]) => ({name, text: name + ': ' + number.format(weight / 1000) + ' كغم'}));
  }
  const normalizedSupplier = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const renamedSupplier = 'قصابة وعد العارف';
  const previousSupplierNames = ['أنس الكصاب', 'انس الكصاب'];
  const supplierName = value => previousSupplierNames.includes(normalizedSupplier(value)) ? renamedSupplier : value;
  const supplierKey = value => normalizedSupplier(supplierName(value));
  const paymentKind = 'تسديد لحوم';
  const paymentMethods = ['نقدي', 'ماستر كارد'];
  const finance = window.awtarMeatFinance;
  let pendingPayment = null;
  const paymentsIn = state => state.entries.filter(row => row.type === 'expense' && typeof row.meatPaymentSupplier === 'string' && row.meatPaymentSupplier);
  const purchaseSum = rows => rows.reduce((total,row) => total + Number(row.total),0);
  const paymentSum = rows => rows.reduce((total,row) => total + Number(row.amount),0);
  const matchSupplier = (name, choice) => !choice || supplierKey(name) === choice;
  const debtMonthOf = row => row.meatDebtMonth || row.date.slice(0,7);
  const monthLabel = month => month.split('-').reverse().join(' / ');

  function meatTotals(purchases, payments, selected, choice) {
    const buys = purchases.filter(row => matchSupplier(row.supplier, choice));
    const paid = payments.filter(row => matchSupplier(row.meatPaymentSupplier, choice));
    const purchaseRows = buys.filter(row => row.purchase_date.slice(0,7) === selected);
    const paymentRows = paid.filter(row => debtMonthOf(row) === selected);
    const prior = purchaseSum(buys.filter(row => row.purchase_date.slice(0,7) < selected)) -
      paymentSum(paid.filter(row => debtMonthOf(row) < selected));
    return {purchaseRows, paymentRows, prior, remaining: purchaseSum(purchaseRows) - paymentSum(paymentRows)};
  }

  function supplierStatement(name, month, {purchaseRows, paymentRows, prior, remaining}) {
    const receipts = new Map();
    for (const row of purchaseRows) {
      const key = row.receipt_group_id || row.id;
      if (!receipts.has(key)) receipts.set(key, []);
      receipts.get(key).push(row);
    }
    const purchases = [...receipts.values()].map(lines => ({
      date: lines[0].purchase_date,
      kind: 'add',
      amount: purchaseSum(lines),
      note: [lines[0].note, ...lines.map(line => productName(line.price_per_kg) + ': ' + number.format(line.kg) + ' كغم × ' + fmt(line.price_per_kg))]
        .filter(Boolean).join(' | ')
    }));
    const settlements = paymentRows.map(row => ({
      date: row.date,
      kind: 'pay',
      amount: Number(row.amount),
      note: row.method
    }));
    return {
      name, month: monthLabel(month), opening: prior, total: purchaseSum(purchaseRows),
      paid: paymentSum(paymentRows), remaining: prior + remaining,
      weights: weightBreakdown(purchaseRows),
      movements: [...purchases, ...settlements].sort((a, b) => a.date.localeCompare(b.date))
    };
  }

  async function shareSupplierImage(statement, phone, download = false) {
    try{
      const {month, opening, total, paid, remaining, movements} = statement;
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d');
      const font='system-ui, sans-serif';
  
      ctx.font='20px '+font;
      const rows=movements.map(m=>{
        const lines=[];
        let line='';
        for(const word of String(m.note||'').trim().split(/\s+/)){
          const next=line?line+' '+word:word;
          if(line&&ctx.measureText(next).width>167){
            lines.push(line);
            line=word;
          }else line=next;
        }
        if(line)lines.push(line);
        return {movement:m,lines,height:Math.max(58,lines.length*25+18)};
      });
      const height=504+(rows.length?rows.reduce((n,r)=>n+r.height,0):58);
      canvas.width=1080;
      canvas.height=height;
      ctx.direction='rtl';
      ctx.textAlign='right';
      ctx.textBaseline='middle';
  
      function fill(color,x,y,w,h){
        ctx.fillStyle=color;
        ctx.fillRect(x,y,w,h);
      }
      function text(value,x,y,width,size,bold=false,color='#203134'){
        ctx.fillStyle=color;
        ctx.font=(bold?'bold ':'')+size+'px '+font;
        ctx.fillText(value,x,y,width);
      }
      fill('#eef3f2',0,0,1080,height);
      fill('#102a2b',0,0,1080,92);
      text('مطعم وكافيه أوتار',1028,46,950,40,true,'#fff');
      fill('#fff',30,110,1020,height-130);
      text('كشف حساب اللحوم — '+statement.name,1016,152,952,36,true);
      if(phone||month)text([phone,month].filter(Boolean).join(' · '),1016,192,952,25);
  
      const totals=[
        ...(month?[['مدوّر من الشهر السابق',opening]]:[]),
        ['مشتريات الشهر',total],
        ['تسديدات الشهر',paid],
        [remaining>=0?'المتبقي':'الرصيد لصالحه',Math.abs(remaining)]
      ];
      totals.forEach(([label,amount],i)=>{
        const slot=972/totals.length;
        const x=1032-(i+1)*slot;
        fill('#f2f6f5',x,222,slot-16,122);
        fill('#17685c',x+slot-23,222,7,122);
        text(label,x+slot-40,256,slot-56,24,false,'#526763');
        text(fmt(amount),x+slot-40,310,slot-56,33,true);
      });
  
      text(statement.weights.map(weight => weight.text).join('  ·  '),1016,374,952,26,true);
      const columns=[
        ['التاريخ',1000,158],
        ['الحركة',820,135],
        ['المبلغ',666,204],
        ['الرصيد',445,210],
        ['ملاحظات',228,167]
      ];
      fill('#e8f1ef',60,416,956,58);
      columns.forEach(([label,x,width])=>text(label,x,445,width,25,true));
      let y=474,running=opening;
      if(!rows.length)text('لا توجد حركات',1000,y+29,925,24);
      rows.forEach(({movement:m,lines,height:rowHeight},i)=>{
        running+=(m.kind==='add'?1:-1)*m.amount;
        fill(i%2?'#f6f9f8':'#fff',60,y,956,rowHeight);
        fill('#e4ecea',60,y+rowHeight-2,956,2);
        const values=[datefmt(m.date),m.kind==='add'?'شراء':'تسديد',fmt(m.amount),fmt(running)];
        values.forEach((value,i)=>text(value,columns[i][1],y+rowHeight/2,columns[i][2],24));
        lines.forEach((line,i)=>text(line,228,y+(rowHeight-(lines.length-1)*25)/2+i*25,167,20));
        y+=rowHeight;
      });
  
      const png=canvas.toDataURL('image/png').split(',')[1];
      const bytes=Uint8Array.from(atob(png),char=>char.charCodeAt(0));
      const file=new File([bytes],'كشف-حساب-اللحوم.png',{type:'image/png'});
      const url=URL.createObjectURL(file);
      const link=document.createElement('a');
      link.href=url;
      link.download=file.name;
  
      if (download) {
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return;
      }

      let copied=false;
      if(navigator.clipboard?.write&&typeof ClipboardItem==='function'){
        try{
          await navigator.clipboard.write([new ClipboardItem({'image/png':file})]);
          copied=true;
        }catch{}
      }
  
      const dialog=document.createElement('dialog');
      dialog.className='panel';
      dialog.style.maxWidth='min(420px, 92vw)';
      const title=document.createElement('h2');
      title.textContent='إرسال كشف '+statement.name;
      const instructions=document.createElement('p');
      instructions.textContent=copied
        ? 'تم نسخ الصورة. افتح واتساب، اضغط مطوّلاً بحقل الرسالة واختر لصق، ثم اضغط إرسال.'
        : 'نزّل الصورة، ثم افتح واتساب وأرفقها من الملفات وأرسلها.';
      const preview=document.createElement('img');
      preview.src=url;
      preview.alt='معاينة صورة كشف الحساب';
      preview.style.width='100%';
      const actions=document.createElement('div');
      actions.className='actions';
      const whatsapp=document.createElement('a');
      whatsapp.className='btn';
      whatsapp.href='https://wa.me/'+phone;
      whatsapp.target='_blank';
      whatsapp.rel='noopener';
      whatsapp.textContent='فتح واتساب المجهّز';
      link.className='btn light';
      link.textContent='تنزيل الصورة';
      const close=document.createElement('button');
      close.type='button';
      close.className='light';
      close.textContent='إغلاق';
      close.onclick=()=>dialog.close();
      dialog.addEventListener('close',()=>{
        dialog.remove();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
      },{once:true});
      actions.append(...(copied?[whatsapp,link]:[link,whatsapp]),close);
      dialog.append(title,instructions,preview,actions);
      document.body.append(dialog);
      dialog.showModal();
    }catch(error){
      if(error.name!=='AbortError')alert('تعذّرت مشاركة صورة الكشف. حاول مرة ثانية.');
    }
  }

  function bindSupplierShare(form, statement, supplier) {
    const prefix = 'awtar-meat-whatsapp:' + session.user.id + ':';
    const key = prefix + supplier;
    const input = form.elements.phone;
    const status = form.querySelector('#meatShareStatus');
    try {
      const saved = localStorage.getItem(key) || (supplier === supplierKey(renamedSupplier)
        ? previousSupplierNames.map(name => localStorage.getItem(prefix + normalizedSupplier(name))).find(Boolean)
        : '');
      if (saved && whatsappPhone(saved) === saved) input.value = '+' + saved;
    } catch {
      status.textContent = 'حفظ رقم الواتساب غير متاح على هذا الجهاز.';
    }
    const call = document.getElementById('meatSupplierCall');
    const updateCall = () => {
      const phone = whatsappPhone(input.value);
      call.hidden = !phone;
      if (phone) call.href = 'tel:+' + phone;
    };
    input.addEventListener('input', updateCall);
    updateCall();
    document.getElementById('meatDownload').onclick = () => shareSupplierImage(statement, whatsappPhone(input.value), true);
    form.onsubmit = event => {
      event.preventDefault();
      const value = input.value.normalize('NFKC').replace(/[\s\p{Cf}().-]/gu, '');
      const phone = /^\+?[0-9٠-٩۰-۹]+$/.test(value) && whatsappPhone(value);
      if (!phone) {
        status.textContent = 'أدخل رقم واتساب صحيح.';
        return;
      }
      status.textContent = '';
      try {
        localStorage.setItem(key, phone);
      } catch {
        status.textContent = 'تعذّر حفظ الرقم على هذا الجهاز. يمكنك إرسال الكشف الآن.';
      }
      void shareSupplierImage(statement, phone);
    };
  }

  function paymentLimit(purchases, payments, choice, date, debtMonth) {
    const buys = purchases.filter(row => matchSupplier(row.supplier, choice) && row.purchase_date.slice(0,7) === debtMonth);
    const paid = payments.filter(row => matchSupplier(row.meatPaymentSupplier, choice) && debtMonthOf(row) === debtMonth);
    const balanceAt = day => purchaseSum(buys.filter(row => row.purchase_date <= day)) -
      paymentSum(paid.filter(row => row.date <= day));
    // A backdated payment must also leave enough to cover already posted later payments.
    return Math.max(0, [...new Set(paid.filter(row => row.date > date).map(row => row.date))]
      .reduce((min, day) => Math.min(min, balanceAt(day)), balanceAt(date)));
  }

  async function loadPurchases(end, alive = () => true) {
    const query = '?select=id,purchase_date,supplier,kg,price_per_kg,total,note,receipt_group_id&order=purchase_date.desc,id.desc&purchase_date=lte.' + end + '&limit=500';
    const rows = [];
    let page;
    do {
      page = await api(endpoint + query + '&offset=' + rows.length);
      if (!alive()) return null;
      rows.push(...page);
    } while (page.length === 500);
    return [...new Map(rows.map(row => [row.id,row])).values()];
  }

  function addButton() {
    if (!canEnter() || nav.querySelector('[data-meat-ledger]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.meatLedger = '';
    button.textContent = 'سجل اللحوم';
    button.onclick = () => openLedger();
    const logoutButton = nav.querySelector('button[onclick="logout()"]');
    nav.insertBefore(button, logoutButton);
  }

  const previousRender = render;
  render = function () {
    previousRender.apply(this, arguments);
    addButton();
  };
  const previousEmployee = employee;
  employee = async function () {
    await previousEmployee.apply(this, arguments);
    addButton();
  };

  function openLedger(filters = {}) {
    if (!canEnter()) return;
    const owner = isAdmin();
    const report = owner ? `
      <section class="panel"><h2>سجل اللحوم بالآجل</h2>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px 18px">
        <div role="group" aria-label="الشهر والسنة" style="display:grid;grid-template-columns:1fr 1.3fr;gap:8px;min-width:0">
          <label style="min-width:0">الشهر<select id="meatMonth" dir="ltr" style="min-width:0">${Array.from({length:12}, (_, i) => {
            const value = String(i + 1).padStart(2,'0');
            return `<option value="${value}"${today().slice(5,7) === value ? ' selected' : ''}>${value}</option>`;
          }).join('')}</select></label>
          <label style="min-width:0">السنة<input id="meatYear" type="number" dir="ltr" inputmode="numeric" min="1900" max="9998" step="1" value="${today().slice(0,4)}" required style="min-width:0"></label>
        </div>
        <label style="min-width:0">المجهّز<select id="meatSupplier" style="min-width:0"><option value="">كل المجهّزين</option></select></label>
      </div>
      <button type="button" id="meatRefresh" style="margin-top:10px">تحديث الكشف</button>
      <p id="meatDeleteStatus" role="status"></p>
      <div id="meatRows" aria-live="polite"></div></section>` : '';
    const entry = `
      <section class="panel"><h2>تسجيل شراء لحوم بالآجل</h2>
      <form id="meatForm">
      <label>تاريخ الشراء<input name="date" type="date" value="${today()}" required></label>
      <label>المجهّز<input name="supplier" maxlength="100" required></label>
      <fieldset><legend>وزن اللحوم حسب النوع (كغم)</legend>
      ${purchasePrices.map(price => `<label>${productName(price)} · ${fmt(price)} للكيلو<input name="kg${price}" type="number" min=".001" max="10000" step=".001" inputmode="decimal" placeholder="الوزن بالكغم"></label>`).join('')}
      </fieldset>
      <label>رقم الوصل أو ملاحظة<input name="note" maxlength="300"></label>
      <div><div class="actions"><button type="button" id="meatScan">سكنر الوصل</button><button type="button" id="meatPick">اختيار صورة</button><button type="button" id="meatRemove" hidden>إزالة الصورة</button></div>
      <input name="camera" type="file" accept="image/*" capture="environment" hidden>
      <input name="picker" type="file" accept="image/*" hidden>
      <p id="meatPhotoStatus" class="muted" role="status">صوّر الوصل على سطح غامق حتى يطلع القص أوضح.</p>
      <img id="meatPreview" alt="معاينة الوصل" style="max-width:100%;max-height:320px" hidden></div>
      <output id="meatTotal" class="notice">مبلغ الشراء ${fmt(0)}</output>
      <button type="submit">حفظ بالآجل</button><p id="meatStatus" role="status"></p></form></section>`;
    app.innerHTML = '<div id="meatEntryHome">' + entry + '</div>' + report;
    bindEntry();
    if (owner) bindReport(filters);
  }

  function bindEntry() {
    const form = document.getElementById('meatForm');
    const fields = form.elements;
    const el = id => form.querySelector('#' + id);
    const submit = form.querySelector('[type=submit]');
    let photo = '';
    let readingPhoto = false;
    let sending = false;
    let pending = null;
    const weights = purchasePrices.map(price => ({price, input: fields.namedItem('kg' + price)}));
    const getLines = () => weights.map(({price, input}) => ({price_per_kg: price, kg: input.valueAsNumber}))
      .filter(line => line.kg > 0);
    const getAmount = () => getLines().reduce((sum, line) => sum + Math.round(line.kg * line.price_per_kg), 0);
    const update = () => { el('meatTotal').textContent = 'مبلغ الشراء ' + fmt(getAmount()); };
    const setPhoto = value => {
      photo = value;
      const preview = el('meatPreview');
      if (value) preview.src = value;
      else preview.removeAttribute('src');
      preview.hidden = !value;
      el('meatRemove').hidden = !value;
    };
    for (const {input} of weights) input.oninput = update;
    el('meatScan').onclick = () => fields.camera.click();
    el('meatPick').onclick = () => fields.picker.click();
    el('meatRemove').onclick = () => {
      if (readingPhoto || sending) return;
      setPhoto('');
      el('meatPhotoStatus').textContent = 'تمت إزالة الصورة.';
    };
    for (const input of [fields.camera, fields.picker]) input.onchange = async () => {
      const file = input.files[0];
      input.value = '';
      if (!file || readingPhoto || sending) return;
      readingPhoto = submit.disabled = true;
      el('meatPhotoStatus').textContent = 'جارٍ تجهيز الوصل…';
      try {
        const {data, cropped} = await preparePhoto(file, input === fields.camera);
        setPhoto(data);
        el('meatPhotoStatus').textContent = cropped ? 'تم قص الوصل. راجع المعاينة.' : 'راجع صورة الوصل قبل الحفظ.';
      } catch (error) {
        el('meatPhotoStatus').textContent = error.message;
      } finally {
        readingPhoto = submit.disabled = false;
      }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!canEnter() || readingPhoto || sending) return;
      const status = el('meatStatus');
      const lines = getLines();
      if (!fields.supplier.value.trim() || getAmount() < 1 || !photo) {
        status.textContent = 'أدخل اسم المجهّز ومبلغ شراء صحيح وأرفق صورة الوصل.';
        return;
      }
      const record = {
        purchase_date: fields.date.value, supplier: supplierName(fields.supplier.value.trim()), meat_type: 'لحوم',
        note: fields.note.value.trim()
      };
      const fingerprint = JSON.stringify([record, lines, photo]);
      if (pending && pending.fingerprint !== fingerprint) {
        status.textContent = 'تعذّر تأكيد الحفظ السابق. أعد نفس البيانات حتى نتحقق منه قبل تسجيل وصل جديد.';
        return;
      }
      pending ||= {ids: lines.map(() => id()), fingerprint};
      const group = lines.length > 1 ? pending.ids[0] : null;
      const rows = lines.map((line, index) => ({
        ...record, ...line, id: pending.ids[index], receipt_group_id: group, receipt: photo
      }));
      sending = submit.disabled = true;
      status.textContent = 'جارٍ حفظ الشراء…';
      try {
        try {
          await api(endpoint + '?select=id', rows);
        } catch (error) {
          const confirmed = await api(endpoint + '?select=id&id=in.(' + pending.ids.join(',') + ')');
          if (!confirmed.length) pending = null;
          if (confirmed.length !== rows.length) throw error;
        }
        pending = null;
        const date = fields.date.value;
        const supplier = fields.supplier.value;
        form.reset();
        fields.date.value = date;
        fields.supplier.value = supplier;
        setPhoto('');
        update();
        el('meatPhotoStatus').textContent = 'صوّر الوصل التالي أو اختَر صورته.';
        status.textContent = 'تم حفظ الشراء بالآجل.';
        document.getElementById('meatRefresh')?.click();
      } catch (error) {
        status.textContent = 'تعذّر تأكيد الحفظ: ' + error.message;
      } finally {
        sending = submit.disabled = false;
      }
    };
  }

  function bindReport(filters) {
    const month = document.getElementById('meatMonth');
    const year = document.getElementById('meatYear');
    const supplier = document.getElementById('meatSupplier');
    const list = document.getElementById('meatRows');
    const entryHome = document.getElementById('meatEntryHome');
    const entry = entryHome.firstElementChild;
    const entrySupplier = entry.querySelector('[name=supplier]');
    const deleteStatus = document.getElementById('meatDeleteStatus');
    if (filters.selected) {
      [year.value, month.value] = filters.selected.split('-');
    }
    let records = [], payments = [], generation = 0, observer, loadedMonth = '', sending = false;
    let chosenSupplier = filters.supplier || '';
    const openDays = new Map();
    const totalAmount = purchaseSum;
    function dailyLedger(rows) {
      const currentDay = today();
      const days = new Map();
      if (loadedMonth === currentDay.slice(0,7)) days.set(currentDay, []);
      for (const row of rows) {
        if (!days.has(row.purchase_date)) days.set(row.purchase_date, []);
        days.get(row.purchase_date).push(row);
      }
      return [...days.keys()].sort().reverse().map(day => {
        const purchases = days.get(day);
        const receipts = new Map();
        for (const row of purchases) {
          const key = row.receipt_group_id || row.id;
          if (!receipts.has(key)) receipts.set(key, []);
          receipts.get(key).push(row);
        }
        return `<details class="daily-ledger-day" data-meat-day="${esc(day)}"${(openDays.get(day) ?? day === currentDay) ? ' open' : ''}>
          <summary><strong>${day === currentDay ? 'اليوم · ' : ''}${esc(datefmt(day))}</strong>
          <span style="display:inline-flex;flex-wrap:wrap;gap:4px 10px">${weightBreakdown(purchases).map(weight => `<span>${esc(weight.text)}</span>`).join('')}<span>${fmt(totalAmount(purchases))}</span></span></summary>
          <div style="padding:0 10px">${[...receipts.values()].map(lines => {
            const [row] = lines;
            return `<article style="padding:12px 0;border-top:1px solid #e4ecea">
            <h3>${esc(supplierName(row.supplier) || 'بدون اسم مجهّز')}</h3>
            ${lines.map(line => `<p>${productName(line.price_per_kg)}: ${number.format(line.kg)} كغم × ${fmt(line.price_per_kg)} · <strong>${fmt(line.total)}</strong></p>`).join('')}
            ${lines.length > 1 ? `<p>مجموع الوصل <strong>${fmt(totalAmount(lines))}</strong></p>` : ''}
            ${row.note ? '<p>' + esc(row.note) + '</p>' : ''}
            <div data-meat-receipt="${esc(row.id)}">جارٍ تحميل صورة الوصل…</div>
            <div class="actions"><button type="button" class="light" data-meat-edit-date="${esc(row.receipt_group_id || row.id)}">تعديل تاريخ الوصل</button>
            <button type="button" class="danger" data-meat-delete="${esc(row.receipt_group_id || row.id)}">حذف الوصل</button></div>
            <form data-meat-date-form hidden style="margin-top:10px">
              <label>التاريخ الصحيح<input name="correctedDate" type="date" required value="${esc(row.purchase_date)}" max="${today()}"></label>
              <div class="actions"><button type="submit">حفظ التاريخ</button><button type="button" class="light" data-meat-date-cancel>إلغاء</button></div>
              <p role="status"></p>
            </form></article>`;
          }).join('') || '<p>ماكو قيود لهذا اليوم.</p>'}</div>
          </details>`;
      }).join('') || '<p>ماكو قيود لهالشهر.</p>';
    }
    function statementTable(statement) {
      let balance = statement.opening;
      const rows = statement.movements.map(row => {
        balance += (row.kind === 'add' ? 1 : -1) * row.amount;
        return `<tr><td>${esc(datefmt(row.date))}</td><td>${row.kind === 'add' ? 'شراء بالآجل' : 'تسديد'}</td>
          <td>${fmt(row.amount)}</td><td>${fmt(balance)}</td><td>${esc(row.note || '')}</td></tr>`;
      });
      return rows.length ? `<div class="scroll"><table><thead><tr><th>التاريخ</th><th>الحركة</th><th>المبلغ</th>
        <th>الرصيد</th><th>ملاحظات</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<p>ماكو حركات لهالشهر.</p>';
    }
    function paint() {
      observer?.disconnect();
      entryHome.append(entry);
      const totals = meatTotals(records, payments, loadedMonth, supplier.value);
      const {purchaseRows: rows, paymentRows, prior, remaining} = totals;
      const statement = supplier.value ? supplierStatement(supplier.selectedOptions[0].textContent, loadedMonth, totals) : '';
      const options = Array.from(supplier.options).filter(option => option.value).map(option =>
        '<option value="' + esc(option.value) + '"' + (option.value === supplier.value ? ' selected' : '') + '>' + esc(option.textContent) + '</option>').join('');
      list.innerHTML = `<div class="cards" style="margin:14px 0">
      ${weightBreakdown(rows).map(weight => `<div class="stat"><b>${esc(weight.text)}</b></div>`).join('')}
      ${stat('مشتريات الشهر بالآجل', totalAmount(rows))}
      ${stat('تسديدات على مشتريات هذا الشهر', paymentSum(paymentRows))}
      ${stat('المتبقي من هذا الشهر فقط', remaining)}
      ${stat('مدوّر الأشهر السابقة (منفصل)', prior)}</div>
      ${statement ? '' : Array.from(supplier.options).filter(option => option.value).map(option => {
        const account = meatTotals(records, payments, loadedMonth, option.value);
        return `<button type="button" class="panel light" data-meat-account="${esc(option.value)}"
          style="display:block;width:100%;text-align:start;margin:8px 0">
          <strong>${esc(option.textContent)}</strong> · المتبقي ${fmt(account.prior + account.remaining)}
        </button>`;
      }).join('')}
      ${statement ? `<details class="panel" open>
        <summary><strong>${esc(statement.name)}</strong> · المتبقي ${fmt(statement.remaining)}</summary>
        <div class="actions" style="margin:12px 0">
          <form id="meatShareForm">
            <label>رقم واتساب المجهّز<input name="phone" type="tel" dir="ltr" placeholder="07701234567" maxlength="30" required></label>
            <p role="status" id="meatShareStatus"></p>
          </form>
          <a id="meatSupplierCall" class="btn" hidden>اتصال</a>
        </div>
        <div id="meatAccountTotals">
          <div>${statement.weights.map(weight => esc(weight.text)).join(' · ')}</div>
          <div>مدوّر من الأشهر السابقة · ${fmt(statement.opening)}</div>
          <div>مشتريات الشهر · ${fmt(statement.total)}</div>
          <div>تسديدات على مشتريات الشهر · ${fmt(statement.paid)}</div>
          <div><strong>المتبقي الكلي · ${fmt(statement.remaining)}</strong></div>
        </div>
        <label>نوع الحركة<select id="meatMovement"><option value="purchase">شراء بالآجل</option><option value="pay">تسديد</option></select></label>
        <div id="meatAccountEntry"></div>` : ''}
      <div id="meatPaymentSection"${statement ? ' hidden' : ''}><h3>تسديد اللحوم</h3>
      <p class="muted">سجّل دفعة اللحوم هنا فقط. ما تحتاج تضيفها مرة ثانية بالمصروفات أو بحساب المجهّز العام.</p>
      ${options ? `<form id="meatPaymentForm">
        <label>المجهّز<select name="paySupplier" required><option value="">اختَر المجهّز</option>${options}</select></label>
        <label>شهر الدين<select name="payDebtMonth" required></select></label>
        <label>تاريخ التسديد<input name="payDate" type="date" value="${today()}" max="${today()}" required></label>
        <label>مبلغ التسديد (دينار)<input name="payAmount" type="number" min="1" step="1" inputmode="numeric" required></label>
        <label>طريقة الدفع<select name="payMethod">${paymentMethods.map(method => '<option>' + method + '</option>').join('')}</select></label>
        <label>ملاحظة<input name="payNote" maxlength="200"></label>
        <p id="meatPayBalance" class="muted"></p>
        <button type="submit">حفظ التسديد وترحيله للمصروفات</button>
        <p id="meatPayStatus" role="status">${esc(filters.message || '')}</p></form>` : '<p>يظهر التسديد بعد تسجيل مشتريات أول مجهّز.</p>'}
      </div>
      ${statement ? `${statementTable(statement)}
        <div class="actions" style="margin:12px 0">
          <button type="button" class="light" id="meatPrint">طباعة كشف الحساب</button>
          <button type="submit" form="meatShareForm">إرسال صورة الكشف عبر واتساب</button>
          <button type="button" class="light" id="meatDownload">تنزيل صورة الكشف</button>
        </div></details>` : ''}
      <h3>التسديدات على مشتريات هذا الشهر</h3>
      ${paymentRows.length ? '<div class="scroll"><table><thead><tr><th>تاريخ الدفع</th><th>المجهّز</th><th>المبلغ</th><th>الطريقة</th></tr></thead><tbody>' +
        paymentRows.slice().sort((a,b) => b.date.localeCompare(a.date) || b.created - a.created).map(row =>
          '<tr><td>' + esc(datefmt(row.date)) + '</td><td>' + esc(supplierName(row.meatPaymentSupplier)) + '</td><td>' + fmt(row.amount) + '</td><td>' + esc(row.method) + '</td></tr>').join('') +
        '</tbody></table></div>' : '<p>ماكو تسديدات لهذا الشهر.</p>'}
      <h3>سجل المشتريات اليومي</h3>` + dailyLedger(rows);
      const shareForm = list.querySelector('#meatShareForm');
      if (shareForm) {
        bindSupplierShare(shareForm, statement, supplier.value);
        list.querySelector('#meatAccountEntry').append(entry);
        entrySupplier.value = statement.name;
        entrySupplier.readOnly = true;
        const paymentSection = list.querySelector('#meatPaymentSection');
        const paySupplier = list.querySelector('[name=paySupplier]');
        paySupplier.value = supplier.value;
        paySupplier.closest('label').hidden = true;
        list.querySelector('#meatMovement').onchange = event => {
          entry.hidden = event.target.value === 'pay';
          paymentSection.hidden = !entry.hidden;
        };
        list.querySelector('#meatPrint').onclick = () => openStatement('كشف حساب اللحوم — ' + statement.name,
          '<p>' + esc([shareForm.elements.phone.value, statement.month].filter(Boolean).join(' · ')) + '</p>' +
          list.querySelector('#meatAccountTotals').outerHTML + statementTable(statement));
      } else {
        entrySupplier.readOnly = false;
      }
      entry.hidden = false;
      bindPaymentForm();
      for (const button of list.querySelectorAll('[data-meat-account]')) {
        button.onclick = () => {
          supplier.value = button.dataset.meatAccount;
          supplier.onchange();
          list.querySelector('details')?.scrollIntoView({block:'start'});
        };
      }
      for (const button of list.querySelectorAll('[data-meat-edit-date]')) {
        const form = button.closest('article').querySelector('[data-meat-date-form]');
        button.onclick = () => { if (!sending && isAdmin()) { form.hidden = !form.hidden; if (!form.hidden) form.elements.correctedDate.focus(); } };
        form.querySelector('[data-meat-date-cancel]').onclick = () => { if (!sending) form.hidden = true; };
        form.onsubmit = event => { event.preventDefault(); correctReceiptDate(button.dataset.meatEditDate, form); };
      }
      for (const button of list.querySelectorAll('[data-meat-delete]')) {
        button.onclick = () => deleteReceipt(button);
      }
      for (const day of list.querySelectorAll('[data-meat-day]')) {
        day.addEventListener('toggle', () => {
          if (day.isConnected) openDays.set(day.dataset.meatDay, day.open);
        });
      }
      async function showPhoto(target) {
        try {
          const [row] = await api(endpoint + '?select=receipt&id=eq.' + encodeURIComponent(target.dataset.meatReceipt));
          if (!row?.receipt || !/^data:image\/jpeg;base64,/.test(row.receipt)) {
            target.textContent = 'لا توجد صورة للوصل.';
            return;
          }
          const image = document.createElement('img');
          image.alt = 'صورة وصل الشراء';
          image.style.cssText = 'display:block;max-width:100%;max-height:400px';
          image.src = row.receipt;
          target.replaceChildren(image);
        } catch {
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.textContent = 'إعادة تحميل صورة الوصل';
          retry.onclick = () => showPhoto(target);
          target.replaceChildren(retry);
        }
      }
      if ('IntersectionObserver' in window) observer = new IntersectionObserver(items => {
        for (const item of items) if (item.isIntersecting) {
          observer.unobserve(item.target);
          showPhoto(item.target);
        }
      }, {rootMargin:'240px'});
      for (const target of list.querySelectorAll('[data-meat-receipt]')) {
        if (observer) observer.observe(target);
        else {
          const day = target.closest('details');
          const load = () => {
            if (!day.open) return;
            day.removeEventListener('toggle', load);
            showPhoto(target);
          };
          day.addEventListener('toggle', load);
          load();
        }
      }
    }
    function bindPaymentForm() {
      const form = list.querySelector('#meatPaymentForm');
      if (!form) return;
      const {paySupplier, payDebtMonth, payDate, payAmount, payMethod, payNote} = form.elements;
      const status = form.querySelector('#meatPayStatus');
      const maxDisplay = form.querySelector('#meatPayBalance');
      const submit = form.querySelector('[type=submit]');
      const showLimit = () => {
        maxDisplay.textContent = paySupplier.value && payDate.value && payDebtMonth.value ?
          'المتاح للتسديد عن ' + monthLabel(payDebtMonth.value) + ': ' +
          fmt(paymentLimit(records, payments, paySupplier.value, payDate.value, payDebtMonth.value)) : '';
      };
      const setDebtMonths = () => {
        const prior = payDebtMonth.value;
        const months = paySupplier.value ? [...new Set(records.filter(row => supplierKey(row.supplier) === paySupplier.value && row.purchase_date <= today())
          .map(row => row.purchase_date.slice(0,7)))].sort().reverse() : [];
        payDebtMonth.replaceChildren(new Option('اختَر شهر الدين', ''), ...months.map(value => new Option(monthLabel(value),value)));
        if (months.includes(prior)) payDebtMonth.value = prior;
        else if (months.includes(loadedMonth)) payDebtMonth.value = loadedMonth;
        showLimit();
      };
      paySupplier.onchange = setDebtMonths;
      payDate.onchange = payDebtMonth.onchange = showLimit;
      setDebtMonths();
      form.onsubmit = async event => {
        event.preventDefault();
        if (!isAdmin() || sending) return;
        const ownerId = session?.user?.id;
        if (!ownerId) return;
        if (pendingPayment?.ownerId !== ownerId) pendingPayment = null;
        const choice = paySupplier.value, date = payDate.value, amount = payAmount.valueAsNumber, debtMonth = payDebtMonth.value;
        const name = paySupplier.selectedOptions[0]?.textContent, method = payMethod.value, note = payNote.value.trim();
        if (!choice || !name || !/^\d{4}-\d{2}$/.test(debtMonth) || debtMonth > date.slice(0,7) || !Number.isSafeInteger(amount) || amount < 1 || !paymentMethods.includes(method)) {
          status.textContent = 'أدخل المجهّز وشهر دين ما يكون بعد تاريخ الدفع، وطريقة دفع ومبلغ صحيح.';
          return;
        }
        const fingerprint = JSON.stringify([choice,date,debtMonth,amount,method,note]);
        const attempt = pendingPayment && pendingPayment.fingerprint === fingerprint ? pendingPayment : {fingerprint, key: id(), ownerId};
        sending = submit.disabled = true;
        busy(true);
        let attempted = false;
        const finished = () => openLedger({selected: loadedMonth, supplier: choice, message: 'تم تسديد ' + fmt(amount) + ' عن ' + monthLabel(debtMonth) +
          ' وترحيله للمصروفات بتاريخ ' + datefmt(date) + '.'});
        try {
          await refreshAdmin();
          if (pendingPayment && db.entries.some(row => row.id === pendingPayment.key)) {
            if (pendingPayment.key === attempt.key) { finished(); return; }
            pendingPayment = null;
            payments = paymentsIn(db);
            showLimit();
            status.textContent = 'تم تأكيد التسديد السابق. راجع الرصيد المحدّث واضغط الحفظ مجدداً للتسديد الجديد.';
            return;
          }
          pendingPayment = null;
          finance.ensureDate(date);
          const freshPurchases = await loadPurchases(today());
          if (!isAdmin() || !form.isConnected) return;
          // Read the revision again after the purchase history. The save uses the existing
          // compare-and-swap revision guard, so a concurrent payment cannot be overwritten.
          await refreshAdmin();
          if (!isAdmin() || !form.isConnected) return;
          const limit = paymentLimit(freshPurchases, paymentsIn(db), choice, date, debtMonth);
          maxDisplay.textContent = 'المتاح للتسديد عن ' + monthLabel(debtMonth) + ': ' + fmt(limit);
          if (amount > limit) throw Error('مبلغ التسديد أعلى من المتبقي لهذا المجهّز عن شهر الدين المختار.');
          if (!confirm('ترحيل ' + fmt(amount) + ' إلى المصروفات وتسديده من حساب ' + name + ' عن ' + monthLabel(debtMonth) + '؟')) return;
          const next = structuredClone(db);
          // The expense is the payment record; there is no second write or duplicate cash entry.
          next.entries.push({id: attempt.key, type: 'expense', created: Date.now(), date, amount, method,
            category: paymentKind, note: 'تسديد لحوم: ' + name + ' · عن ' + monthLabel(debtMonth) + (note ? ' · ' + note : ''),
            meatPaymentSupplier: name, meatDebtMonth: debtMonth});
          pendingPayment = attempt;
          attempted = true;
          await finance.commitAccounts(next);
          pendingPayment = null;
          finished();
        } catch (error) {
          if (attempted && isAdmin()) {
            try {
              await refreshAdmin();
              if (db.entries.some(row => row.id === attempt.key)) { pendingPayment = null; finished(); return; }
            } catch (_) {}
          }
          if (form.isConnected) status.textContent = error.message;
          else alert(error.message);
        } finally {
          sending = submit.disabled = false;
          busy(false);
        }
      };
    }
    async function correctReceiptDate(key, form) {
      if (!isAdmin() || sending || !form.reportValidity()) return;
      const lines = records.filter(row => (row.receipt_group_id || row.id) === key);
      const first = lines[0];
      const date = form.elements.correctedDate.value;
      const status = form.querySelector('[role=status]');
      const submit = form.querySelector('[type=submit]');
      if (!first || !lines.every(row => row.purchase_date === first.purchase_date)) {
        status.textContent = 'هذا الوصل يحتوي تواريخ مختلفة؛ حدّث الكشف وراجعه.';
        return;
      }
      const oldDate = first.purchase_date;
      if (date === oldDate) { status.textContent = 'التاريخ لم يتغير.'; return; }
      try {
        finance.ensureDate(date);
        if (oldDate <= today()) finance.ensureDate(oldDate);
      } catch (error) { status.textContent = error.message; return; }
      const crossMonth = date.slice(0,7) !== oldDate.slice(0,7);
      const warning = crossMonth ? ' سينتقل مبلغ الشراء إلى الشهر الصحيح، دون تغيير أي تسديد سابق. راجع رصيد الشهرين.' : '';
      if (!confirm('تعديل تاريخ الوصل (' + fmt(totalAmount(lines)) + ') من ' + datefmt(oldDate) + ' إلى ' + datefmt(date) + '؟' + warning)) return;
      const filter = first.receipt_group_id
        ? '&receipt_group_id=eq.' + encodeURIComponent(first.receipt_group_id)
        : '&id=eq.' + encodeURIComponent(first.id);
      const path = endpoint + '?select=id,purchase_date,receipt_group_id' + filter;
      const ids = lines.map(row => row.id).sort();
      const exact = (rows, expected) => Array.isArray(rows) &&
        rows.length === ids.length && rows.every(row => row.purchase_date === expected) &&
        rows.map(row => row.id).sort().every((id, index) => id === ids[index]);
      sending = submit.disabled = true;
      status.textContent = 'جارٍ حفظ التاريخ…';
      let saved = false;
      try {
        const current = await api(path);
        if (!exact(current, oldDate)) throw Error('تغيّر الوصل. حدّث الكشف قبل التعديل.');
        try {
          const changed = await api(path + '&purchase_date=eq.' + encodeURIComponent(oldDate), {purchase_date: date}, 'PATCH');
          if (!exact(changed, date)) throw Error('تعذّر تأكيد تعديل جميع بنود الوصل.');
        } catch (error) {
          // A lost response can mean the date was saved. Verify the same receipt; never insert again.
          const confirmed = await api(path);
          if (!exact(confirmed, date)) throw error;
        }
        saved = true;
        deleteStatus.textContent = 'تم تعديل تاريخ الوصل إلى ' + datefmt(date) + ' بدون تغيير المبلغ أو الصورة.';
        if (crossMonth) {
          [year.value, month.value] = date.slice(0,7).split('-');
        }
        openDays.set(date, true);
      } catch (error) {
        status.textContent = 'تعذّر تأكيد التعديل: ' + error.message + ' — حدّث الكشف قبل المحاولة.';
        deleteStatus.textContent = status.textContent;
      } finally {
        sending = submit.disabled = false;
        if (list.isConnected && saved) await refresh();
      }
    }

    async function deleteReceipt(button) {
      if (!isAdmin() || sending) return;
      const key = button.dataset.meatDelete;
      const lines = records.filter(row => (row.receipt_group_id || row.id) === key);
      const [receipt] = lines;
      if (!receipt) return;
      const message = 'حذف وصل ' + (receipt.supplier || 'اللحوم') + ' بتاريخ ' + datefmt(receipt.purchase_date) +
        ' وقيمة ' + fmt(totalAmount(lines)) + '؟ يُخصم مبلغ الوصل من مشتريات المجهّز.';
      if (!confirm(message)) return;

      const ids = lines.map(row => row.id);
      const path = endpoint + '?select=id&id=in.(' + encodeURIComponent(ids.join(',')) + ')';
      button.disabled = sending = true;
      deleteStatus.textContent = 'جارٍ حذف الوصل…';
      try {
        try {
          const deleted = await api(path, null, 'DELETE');
          if (deleted?.length !== ids.length) throw Error('تعذّر تأكيد حذف الوصل.');
        } catch (error) {
          const remaining = await api(path);
          if (remaining.length) throw error;
        }
        deleteStatus.textContent = 'تم حذف الوصل من سجل اللحوم.';
      } catch (error) {
        deleteStatus.textContent = 'تعذّر حذف الوصل: ' + error.message;
      } finally {
        button.disabled = sending = false;
        if (list.isConnected) await refresh();
      }
    }

    async function refresh() {
      if (!isAdmin() || sending) return;
      if (!year.reportValidity()) return;
      const selected = year.valueAsNumber + '-' + month.value;
      const ticket = ++generation;
      observer?.disconnect();
      entryHome.append(entry);
      list.textContent = 'جارٍ تحديث السجل…';
      try {
        const [year, value] = selected.split('-').map(Number);
        const end = selected + '-' + new Date(Date.UTC(year,value,0)).getUTCDate();
        const active = () => ticket === generation && list.isConnected && isAdmin();
        const result = await loadPurchases(end > today() ? end : today(), active);
        if (!active()) return;
        await refreshAdmin();
        if (!active()) return;
        loadedMonth = selected;
        records = result;
        payments = paymentsIn(db);
        const names = new Map();
        for (const name of [...result.map(row => row.supplier), ...payments.map(row => row.meatPaymentSupplier)]) {
          if (supplierKey(name) && !names.has(supplierKey(name))) names.set(supplierKey(name), supplierName(name));
        }
        supplier.replaceChildren(new Option('كل المجهّزين', ''), ...[...names].sort((a,b) => a[1].localeCompare(b[1],'ar')).map(([key,name]) => new Option(name,key)));
        if (names.has(chosenSupplier)) supplier.value = chosenSupplier;
        paint();
      } catch (error) {
        if (ticket === generation) list.textContent = 'تعذّر تحميل السجل: ' + error.message;
      }
    }
    month.onchange = year.onchange = document.getElementById('meatRefresh').onclick = refresh;
    supplier.onchange = () => {
      chosenSupplier = supplier.value;
      if (loadedMonth === year.valueAsNumber + '-' + month.value) paint();
    };
    refresh();
  }

  const removeOtherExpense = removeEntry;
  removeEntry = async function (key) {
    const row = db.entries.find(entry => entry.id === key);
    if (!row?.meatPaymentSupplier) return removeOtherExpense.apply(this, arguments);
    if (!isAdmin() || !confirm('إلغاء تسديد اللحوم بقيمة ' + fmt(row.amount) + '؟ سيُحذف المصروف ويعود المبلغ إلى ذمة المجهّز.')) return;
    try {
      await refreshAdmin();
      const current = db.entries.find(entry => entry.id === key);
      if (!current) return render();
      if (current.meatPaymentSupplier !== row.meatPaymentSupplier || debtMonthOf(current) !== debtMonthOf(row) || current.amount !== row.amount || current.date !== row.date) throw Error('تغيّر التسديد، راجعه قبل الإلغاء.');
      finance.ensureDate(current.date);
      const next = structuredClone(db);
      next.entries = next.entries.filter(entry => entry.id !== key);
      await finance.commitAccounts(next);
    } catch (error) { alert(error.message); }
  };

  async function preparePhoto(file, scan) {
    const scanned=await window.awtarScannedData?.(file,1800000);
    if(scanned)return {data:scanned,cropped:true};
    if (file.size > 15000000) throw Error('اختَر صورة أقل من 15 ميغابايت.');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve,reject) => {
        image.onload = resolve;
        image.onerror = () => reject(Error('تعذّر فتح الصورة. جرّب تصويرها مرة ثانية.'));
        image.src = url;
      });
      const scale = Math.min(1, 1400 / Math.max(image.naturalWidth,image.naturalHeight));
      let canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const bounds = scan && paperBounds(canvas);
      if (bounds) {
        const cropped = document.createElement('canvas');
        cropped.width = bounds[2];
        cropped.height = bounds[3];
        cropped.getContext('2d').drawImage(canvas,...bounds,0,0,cropped.width,cropped.height);
        canvas = cropped;
      }
      let data = canvas.toDataURL('image/jpeg',.78);
      if (data.length > 1800000) data = canvas.toDataURL('image/jpeg',.55);
      if (data.length > 1800000) throw Error('الصورة كبيرة. صوّر الوصل عن قرب وأعد المحاولة.');
      return {data, cropped: Boolean(bounds)};
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function paperBounds(canvas){
 const sample=document.createElement('canvas');
 const ratio=Math.min(1,240/Math.max(canvas.width,canvas.height));
 sample.width=Math.max(1,Math.round(canvas.width*ratio));
 sample.height=Math.max(1,Math.round(canvas.height*ratio));
 const ctx=sample.getContext('2d',{willReadFrequently:true});
 const {width,height}=sample;
 ctx.drawImage(canvas,0,0,width,height);
 const pixels=ctx.getImageData(0,0,width,height).data;
 const rows=new Uint16Array(height);
 const cols=new Uint16Array(width);
 for(let y=0;y<height;y++){
  for(let x=0;x<width;x++){
   const i=(y*width+x)*4;
   const low=Math.min(pixels[i],pixels[i+1],pixels[i+2]);
   const high=Math.max(pixels[i],pixels[i+1],pixels[i+2]);
   if(low>=165 && high-low<=40){
    rows[y]++;
    cols[x]++;
   }
  }
 }
 const xMin=cols.findIndex(count=>count>=height*.12);
 const xMax=cols.findLastIndex(count=>count>=height*.12);
 const yMin=rows.findIndex(count=>count>=width*.12);
 const yMax=rows.findLastIndex(count=>count>=width*.12);
 const area=(xMax-xMin)*(yMax-yMin);
 if(xMin<0||yMin<0||xMax-xMin<width*.2||yMax-yMin<height*.2||area>width*height*.92) return null;
 const left=Math.max(0,Math.floor((xMin-3)*canvas.width/width));
 const top=Math.max(0,Math.floor((yMin-3)*canvas.height/height));
 const right=Math.min(canvas.width,Math.ceil((xMax+4)*canvas.width/width));
 const bottom=Math.min(canvas.height,Math.ceil((yMax+4)*canvas.height/height));
 return [left,top,right-left,bottom-top];
}
  if (profile) addButton();
})();
