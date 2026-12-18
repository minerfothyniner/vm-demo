(function () {
  'use strict';
  var C = window.VM_CONFIG;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var LS_TRAFFIC = 'vm_traffic_v3';
  var LS_CLIENT = 'vm_client_v3';
  var LS_JK = 'vm_jk_cache_v2';
  var JK_TTL = 24 * 60 * 60 * 1000;
  var SOURCES = ['3d_toy', 'tg_chat', 'max_chat', 'wa_chat', 'direct'];

  var SERVICES = [
    { name: 'Мелкий ремонт', desc: 'Сантехника и электрика, ТВ-зоны, окна и двери, сервис офисов. Несколько мелких задач собираем в один выезд.', point: [20, 46] },
    { name: 'Уборка', desc: 'Генеральная и поддерживающая уборка по отельному чек-листу. Подготовим квартиру к заселению после смены жильцов.', point: [85, 31] },
    { name: 'Химчистка мебели', desc: 'Диваны, кресла, стулья, матрасы и ковры на дому. По фото оценим загрязнение и подберём способ чистки.', point: [79, 66] },
    { name: 'Глажка и уход за гардеробом', desc: 'Глажка и отпаривание одежды, постельного белья и штор прямо у вас дома.' },
    { name: 'Чистка кондиционеров', desc: 'Сезонная глубокая чистка, дезинфекция и заправка кондиционеров без грязи в комнате.' },
    { name: 'Сборка и реставрация мебели', desc: 'Соберём и выровняем фасады, заменим фурнитуру, устраним сколы и потёртости.' },
    { name: 'Ремонт под ключ', desc: 'Косметический и капитальный ремонт, хоумстейджинг. Осмотр, смета до старта, поэтапная оплата, фотоотчёты, договор и гарантия.' },
    { name: 'Подписка LALAPART', desc: 'Ежемесячное обслуживание квартиры: регулярные осмотры, ремонт, уборка, управление арендой. Сохраняет состояние и стоимость объекта.', point: [44, 16] },
    { name: 'Управление недвижимостью', mode: 'manage', desc: 'Берём в управление жилые и коммерческие объекты: поиск арендаторов, заселение, уборка и ремонт между арендаторами, отчёты собственнику.' }
  ];
  var OBJ_LABELS = { residential: 'жилой объект', commercial: 'коммерческий объект' };

  var LOADED_AT = Date.now(); // для защиты от ботов: сколько заполняли форму
  var state = {
    source: 'direct',
    promo: C.PROMO_CODE,
    mode: 'hot',
    jkList: C.JK_LIST.slice(),
    jkFromUrl: false,
    lead: null,        // ответ сервера + данные клиента
    preService: '',
    platform: 'telegram',
    sending: false
  };

  // ---------------------------------------------------------------- utils
  function ls(key, val) {
    try {
      if (val === undefined) { var v = localStorage.getItem(key); return v ? JSON.parse(v) : null; }
      if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val));
    } catch (e) { return null; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function phoneDigits(v) {
    var d = String(v || '').replace(/\D/g, '');
    if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
    if (d.length === 10 && d[0] === '9') d = '7' + d;
    return d;
  }
  function validPhone(v) { return /^79\d{9}$/.test(phoneDigits(v)); }
  function isoToRu(v) { if (!v) return ''; var p = v.split('-'); return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : ''; }
  function show(el, on) { if (el) el.hidden = !on; }
  function busy(btn, on) {
    if (!btn) return;
    btn.disabled = on;
    var sp = $('.spinner', btn); if (sp) sp.hidden = !on;
  }

  // ---------------------------------------------------------------- API
  function api(payload) {
    if (!C.API_URL) return mockApi(payload);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);
    return fetch(C.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // без preflight для GAS
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      clearTimeout(timer);
      if (!j || !j.ok) { var e = new Error((j && j.error) || 'Ошибка сервера'); e.server = true; throw e; }
      return j;
    }, function (err) { clearTimeout(timer); throw err; });
  }

  function mockApi(payload) {
    console.warn('[VM] Тестовый режим: API_URL не задан, данные не отправлены', payload);
    return new Promise(function (res) {
      setTimeout(function () {
        if (payload.action === 'create_lead') {
          var d = phoneDigits(payload.phone);
          res({ ok: true, lead_id: 'L-TEST-' + Date.now().toString().slice(-4), applied_discount: '15%', coupon_id: 'LP-' + d.slice(-5) });
        } else res({ ok: true });
      }, 600);
    });
  }

  function loadJkList() {
    var cached = ls(LS_JK);
    if (cached && cached.list && cached.list.length && Date.now() - cached.at < JK_TTL) {
      state.jkList = cached.list; return Promise.resolve();
    }
    if (!C.API_URL) return Promise.resolve();
    return fetch(C.API_URL).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok && Array.isArray(j.complexes) && j.complexes.length) {
        state.jkList = j.complexes.map(function (c) { return { slug: c.slug, name: c.name, chat: c.chat_url || '' }; });
        ls(LS_JK, { at: Date.now(), list: state.jkList });
      }
    }).catch(function () { /* остаёмся на встроенном списке */ });
  }

  // ---------------------------------------------------------------- traffic
  function initTraffic() {
    var p = new URLSearchParams(location.search);
    var src = p.get('src');
    var saved = ls(LS_TRAFFIC) || {};
    var jk = (p.get('jk') || '').toLowerCase();
    state.urlJk = /^[a-z0-9_-]{1,40}$/.test(jk) ? jk : '';
    if (src && SOURCES.indexOf(src) !== -1) {
      state.source = src;
      var promo = (p.get('promo') || '').toUpperCase();
      state.promo = /^[A-Z0-9]{3,20}$/.test(promo) ? promo : C.PROMO_CODE;
    } else if (SOURCES.indexOf(saved.source) !== -1) {
      state.source = saved.source; state.promo = saved.promo || C.PROMO_CODE;
    }
    // ЖК из QR запоминаем: при повторном заходе страница остаётся «своей»
    state.jkSlug = state.urlJk || saved.jk || '';
    if (src || state.urlJk) ls(LS_TRAFFIC, { source: state.source, promo: state.promo, jk: state.jkSlug, at: Date.now() });
  }

  // Персонализация страницы под ЖК (ссылка из QR конкретного ЖК)
  function applyJk() {
    if (!state.jkSlug) return;
    var m = state.jkList.filter(function (j) { return j.slug === state.jkSlug; })[0];
    if (!m) return;
    var input = $('#jkInput');
    if (!input.value.trim() || input.value.trim() === m.name) {
      setJk(m.name); state.jkFromUrl = true; show($('#jkAutoTag'), true);
    }
    $('.intro').classList.add('personal');
    $('#heroKicker').textContent = 'Москва / ЖК «' + m.name + '»';
    $('#heroJk').textContent = 'в ЖК «' + m.name + '»';
    $('#promoLead').textContent = 'Для жителей ЖК «' + m.name + '»: ';
    document.title = 'Вежливые мастера в ЖК «' + m.name + '» | Ремонт, уборка и сервис';
    $$('#jkPills li').forEach(function (li) { li.classList.toggle('on', li.textContent === m.name); });
    var chat = $('#jkChat');
    if (m.chat && /^https:\/\/(t\.me|max\.ru)\//.test(m.chat)) {
      chat.href = m.chat;
      $('span', chat).textContent = 'Чат соседей ЖК «' + m.name + '»';
      show(chat, true);
    } else show(chat, false);
  }

  // ---------------------------------------------------------------- telegram link
  // full = заявка целиком (имя, телефон) — для запасной отправки, когда сервер недоступен
  function tgUrl(full) {
    var manage = state.mode === 'manage';
    var parts = full
      ? ['Здравствуйте! Не получилось отправить заявку на сайте «Вежливые мастера», отправляю сюда.',
         manage ? 'Хочу передать в управление ' + OBJ_LABELS[objType()] + '.'
           : state.mode === 'hot' ? 'Нужен мастер, перезвоните мне.' : 'Хочу закрепить скидку 15%, звонить не нужно.']
      : ['Здравствуйте! Пишу с сайта «Вежливые мастера».'];
    if (!manage) parts.push('Промокод ' + state.promo + ' (−15% на первый заказ).');
    if (state.source === '3d_toy') parts.push('Нашёл вас по QR-коду на игрушке.');
    var jk = $('#jkInput') ? $('#jkInput').value.trim() : '';
    if (jk) parts.push((manage ? 'Адрес объекта: ' : 'Мой ЖК: ') + jk + '.');
    if (state.preService) parts.push('Интересует: ' + state.preService + '.');
    if (full) {
      var name = $('#nameInput').value.trim(), phone = $('#phoneInput').value.trim();
      if (name) parts.push('Имя: ' + name + '.');
      if (phone) parts.push('Телефон: ' + phone + '.');
    }
    return 'https://t.me/' + C.MANAGER_TG + '?text=' + encodeURIComponent(parts.join(' '));
  }
  function updateTgLinks() {
    $$('[data-tg-link], .c-tg').forEach(function (a) { a.href = tgUrl(); });
    $$('[data-tg-full]').forEach(function (a) { a.href = tgUrl(true); });
  }

  function renderContacts() {
    var items = [
      { cls: 'c-tg', icon: 'tg', label: 'Telegram менеджеру', href: tgUrl() },
      C.WHATSAPP_URL && { cls: 'c-wa', icon: 'wa', label: 'WhatsApp', href: C.WHATSAPP_URL },
      C.MAX_URL && { cls: 'c-max', icon: 'max', label: 'MAX', href: C.MAX_URL },
      { cls: 'c-ph', icon: 'phone', label: 'Позвонить ' + C.PHONE_DISPLAY, href: 'tel:' + C.PHONE_TEL, self: true }
    ].filter(Boolean);
    var html = items.map(function (i) {
      return '<a class="' + i.cls + '" href="' + esc(i.href) + '"' + (i.self ? '' : ' target="_blank" rel="noopener"') +
        '><svg><use href="#' + i.icon + '"/></svg>' + esc(i.label) + '</a>';
    }).join('');
    $$('[data-contacts]').forEach(function (el) { el.innerHTML = html; });
  }

  function applyStaticConfig() {
    $$('[data-phone-text]').forEach(function (el) { el.textContent = C.PHONE_DISPLAY; });
    $$('[data-tel]').forEach(function (el) { el.href = 'tel:' + C.PHONE_TEL; });
    $$('[data-hours]').forEach(function (el) { el.textContent = C.WORK_HOURS; });
    $$('[data-tg-handle]').forEach(function (el) { el.textContent = '@' + C.MANAGER_TG; });
    $('#operatorText').textContent = C.OPERATOR
      ? C.OPERATOR + ' (далее — Оператор). Политика разработана в соответствии с Федеральным законом от 27.07.2006 № 152-ФЗ «О персональных данных».'
      : 'Сервис «Вежливые мастера» (экосистема LALAPART). Политика разработана в соответствии с Федеральным законом от 27.07.2006 № 152-ФЗ «О персональных данных».';
    if (state.promo !== C.PROMO_CODE) {
      $('#promoText').innerHTML = 'на первый заказ по промокоду <strong>' + esc(state.promo) + '</strong> и 5% на все следующие';
    }
    show($('#testModeBar'), !C.API_URL);
    var today = new Date().toISOString().slice(0, 10);
    $$('input[type=date]').forEach(function (i) { i.max = today; });
  }

  // ---------------------------------------------------------------- services
  function renderServices() {
    var list = $('#serviceList'), room = $('.room');
    list.innerHTML = SERVICES.map(function (s, i) {
      return '<details name="service"' + (i === 0 ? ' open' : '') + '><summary>' + esc(s.name) + '</summary><p>' + esc(s.desc) +
        '</p><button type="button" data-scroll-form="' + (s.mode || 'hot') + '" data-service="' + (s.mode ? '' : esc(s.name)) + '">Оставить заявку</button></details>';
    }).join('');
    var dets = $$('details', list);
    SERVICES.forEach(function (s, i) {
      if (!s.point) return;
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'point'; b.textContent = '+';
      b.setAttribute('aria-label', s.name);
      b.style.left = s.point[0] + '%'; b.style.top = s.point[1] + '%';
      b.dataset.idx = i;
      b.addEventListener('click', function () {
        dets.forEach(function (d, j) { d.open = j === i; });
        if (matchMedia('(max-width:860px)').matches) dets[i].scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      room.appendChild(b);
    });
    function sync() {
      $$('.point', room).forEach(function (p) {
        var on = dets[+p.dataset.idx].open;
        p.classList.toggle('active', on); p.setAttribute('aria-pressed', on);
      });
    }
    dets.forEach(function (d) {
      d.addEventListener('toggle', function () {
        if (d.open) dets.forEach(function (o) { if (o !== d) o.open = false; }); // для браузеров без details[name]
        sync();
      });
    });
    sync();

    $('#taskChips').innerHTML = SERVICES.filter(function (s) { return !s.mode; }).map(function (s) {
      return '<button type="button" class="chip" aria-pressed="false" data-tag="' + esc(s.name) + '">' + esc(s.name) + '</button>';
    }).join('');
  }

  function renderJkPills() {
    $('#jkPills').innerHTML = state.jkList.map(function (j) { return '<li>' + esc(j.name) + '</li>'; }).join('') + '<li>и соседние дома</li>';
  }

  // ---------------------------------------------------------------- communities
  function hasLinks(p) { return (C.COMMUNITIES[p] || []).some(function (c) { return c.url; }); }
  function renderCommunities() {
    // вкладки площадок без единой ссылки не показываем
    $$('.mtabs button').forEach(function (b) { b.hidden = !hasLinks(b.dataset.platform); });
    if (!hasLinks(state.platform)) {
      var first = $$('.mtabs button').filter(function (b) { return !b.hidden; })[0];
      if (first) state.platform = first.dataset.platform;
    }
    var items = (C.COMMUNITIES[state.platform] || []).filter(function (c) { return c.url; });
    $('#commList').innerHTML = items.length
      ? items.map(function (c) {
          return '<a href="' + esc(c.url) + '" target="_blank" rel="noopener"><div><b>' + esc(c.title) + '</b><span>' + esc(c.sub) +
            '</span></div><i>Перейти →</i></a>';
        }).join('')
      : '<p class="comm-empty">Ссылки на группы скоро появятся. Пока напишите менеджеру — он добавит вас в чат вашего дома.</p>';
    $$('.mtabs button').forEach(function (b) {
      var on = b.dataset.platform === state.platform;
      b.classList.toggle('active', on); b.setAttribute('aria-selected', on);
    });
  }

  // ---------------------------------------------------------------- JK combobox
  function setJk(name) {
    var i = $('#jkInput'); i.value = name; i.classList.remove('invalid');
    show($('#jkErr'), false); updateTgLinks();
  }
  function initCombo() {
    var input = $('#jkInput'), list = $('#jkList'), wrap = $('#jkCombo'), active = -1;
    function open(on) { show(list, on); input.setAttribute('aria-expanded', on); }
    function render() {
      var q = input.value.trim().toLowerCase();
      var f = q ? state.jkList.filter(function (j) { return j.name.toLowerCase().indexOf(q) !== -1; }) : state.jkList;
      active = -1;
      var html = f.map(function (j) {
        var n = esc(j.name);
        if (q) { var k = j.name.toLowerCase().indexOf(q); n = esc(j.name.slice(0, k)) + '<mark>' + esc(j.name.slice(k, k + q.length)) + '</mark>' + esc(j.name.slice(k + q.length)); }
        return '<div role="option" data-name="' + esc(j.name) + '">ЖК «' + n + '»</div>';
      }).join('');
      var exact = f.some(function (j) { return j.name.toLowerCase() === q; });
      html += q && !exact
        ? '<div role="option" class="custom" data-custom>Оставить свой адрес: «' + esc(input.value.trim()) + '»</div>'
        : '<div role="option" class="custom" data-custom>Другой дом — впишите адрес в поле</div>';
      list.innerHTML = html;
    }
    input.addEventListener('focus', function () { render(); open(true); });
    input.addEventListener('input', function () {
      state.jkFromUrl = false; show($('#jkAutoTag'), false);
      input.classList.remove('invalid'); show($('#jkErr'), false);
      render(); open(true); updateTgLinks();
    });
    input.addEventListener('keydown', function (e) {
      var opts = $$('div', list);
      if (list.hidden || !opts.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
        opts.forEach(function (o, i) { o.classList.toggle('on', i === active); });
      } else if (e.key === 'Enter' && active >= 0) {
        e.preventDefault(); opts[active].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      } else if (e.key === 'Escape') open(false);
    });
    list.addEventListener('mousedown', function (e) {
      e.preventDefault(); // не терять фокус до выбора
      var o = e.target.closest('div[role=option]'); if (!o) return;
      if (o.hasAttribute('data-name')) setJk(o.getAttribute('data-name'));
      open(false);
      if (o.hasAttribute('data-custom')) input.focus(); else input.blur();
    });
    document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) open(false); });
  }

  // ---------------------------------------------------------------- phone mask
  function initPhoneMask() {
    var input = $('#phoneInput');
    input.addEventListener('input', function () {
      var d = input.value.replace(/\D/g, '');
      if (!d) { input.value = ''; return; }
      if (d[0] === '8') d = '7' + d.slice(1);
      else if (d[0] !== '7') d = '7' + d;
      d = d.slice(0, 11);
      var r = '+7';
      if (d.length > 1) r += ' (' + d.slice(1, 4);
      if (d.length >= 4) r += ') ' + d.slice(4, 7);
      if (d.length >= 7) r += '-' + d.slice(7, 9);
      if (d.length >= 9) r += '-' + d.slice(9, 11);
      input.value = r;
      input.classList.remove('invalid'); show($('#phoneErr'), false);
    });
  }

  // ---------------------------------------------------------------- mode
  function objType() {
    var r = $('input[name=objType]:checked');
    return r && OBJ_LABELS[r.value] ? r.value : 'residential';
  }
  var MODES = {
    hot: { hint: 'Менеджер перезвонит в течение 15 минут и сориентирует по стоимости.', submit: 'Вызвать мастера со скидкой 15%' },
    cold: { hint: 'Без звонков. Закрепим скидку 15% за вашим номером и выдадим карту скидки.', submit: 'Закрепить скидку 15%' },
    manage: { hint: 'Возьмём жилой или коммерческий объект в управление: аренда, обслуживание, ремонт, отчёты. Менеджер свяжется и обсудит условия.', submit: 'Обсудить управление объектом' }
  };
  function setMode(mode) {
    if (!MODES[mode]) mode = 'hot';
    state.mode = mode;
    $$('.seg button').forEach(function (b) {
      var on = b.dataset.mode === mode; b.classList.toggle('active', on); b.setAttribute('aria-checked', on);
    });
    $('#modeHint').textContent = MODES[mode].hint;
    $('#submitText').textContent = MODES[mode].submit;
    var manage = mode === 'manage';
    show($('#objType'), manage);
    $('#jkLabel').textContent = manage ? 'Адрес объекта' : 'Ваш ЖК или адрес';
    $('#jkInput').placeholder = manage ? 'Улица и дом или название ЖК' : 'Выберите ЖК или введите адрес';
    updateTgLinks();
  }

  // ---------------------------------------------------------------- step 1
  function validate() {
    var ok = true, first = null;
    function bad(inp, err) { inp && inp.classList.add('invalid'); show(err, true); ok = false; first = first || inp || err; }
    var jk = $('#jkInput'), name = $('#nameInput'), phone = $('#phoneInput');
    if (jk.value.trim().length < 2) bad(jk, $('#jkErr')); else show($('#jkErr'), false);
    if (name.value.trim().length < 2) bad(name, $('#nameErr')); else { name.classList.remove('invalid'); show($('#nameErr'), false); }
    if (!validPhone(phone.value)) bad(phone, $('#phoneErr')); else show($('#phoneErr'), false);
    if (!$('#consent').checked) bad(null, $('#consentErr')); else show($('#consentErr'), false);
    if (first && first.focus) first.focus();
    return ok;
  }

  function submitStep1(e) {
    e.preventDefault();
    if (state.sending || !validate()) return;
    var btn = $('#submitBtn');
    show($('#netErr'), false);
    state.sending = true; busy(btn, true);

    var client = {
      name: $('#nameInput').value.trim(),
      phone: $('#phoneInput').value.trim(),
      phoneNormalized: phoneDigits($('#phoneInput').value),
      jk: $('#jkInput').value.trim()
    };
    api({
      action: 'create_lead',
      company_hp: $('#companyHp').value,
      form_ms: Date.now() - LOADED_AT,
      lead_type: state.mode,
      object_type: state.mode === 'manage' ? objType() : '',
      name: client.name,
      phone: client.phone,
      jk: client.jk,
      source: state.source,
      promo_code: state.promo
    }).then(function (res) {
      client.discount = res.applied_discount || '15%';
      client.couponId = res.coupon_id || ('LP-' + client.phoneNormalized.slice(-5));
      state.lead = { id: res.lead_id, type: state.mode, client: client };
      $('#step1').hidden = true;
      if (state.mode === 'manage') { showManage(client); }
      else {
        ls(LS_CLIENT, client); // карта скидки и «С возвращением» — только для заявок на услуги
        if (state.mode === 'hot') showHot(client); else showCold(client);
      }
      $('#leadCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (err) {
      var box = $('#netErr');
      $('p', box).textContent = err && err.server
        ? 'Не получилось отправить заявку: ' + err.message + '. Отправьте её менеджеру в Telegram — данные уже подставлены.'
        : 'Не получилось отправить заявку. Отправьте её менеджеру в Telegram — данные уже подставлены, или попробуйте ещё раз.';
      updateTgLinks();
      show(box, true);
    }).then(function () { state.sending = false; busy(btn, false); });
  }

  // ---------------------------------------------------------------- step 2
  function showManage(c) {
    show($('#step2Manage'), true); show($('#step2Hot'), false); show($('#step2Cold'), false);
    show($('#manageSaved'), false); show($('#manageErr'), false);
    $('#manageComment').value = '';
    $('#manageDesc').textContent = 'Менеджер свяжется по номеру ' + c.phone + ' и обсудит условия управления (с 9:00 до 21:00).';
  }
  function showHot(c) {
    show($('#step2Hot'), true); show($('#step2Cold'), false);
    show($('#hotSaved'), false); show($('#hotErr'), false);
    $('#hotComment').value = ''; $('#hotBirthday').value = '';
    $$('#taskChips .chip').forEach(function (ch) { ch.setAttribute('aria-pressed', ch.dataset.tag === state.preService); });
    var disc = c.discount === '5%' ? 'Ваша скидка постоянного клиента — 5%.' : 'Скидка 15% закреплена.';
    $('#hotDesc').textContent = 'Перезвоним на ' + c.phone + ' в течение 15 минут (с 9:00 до 21:00). ' + disc;
  }
  function showCold(c) {
    show($('#step2Cold'), true); show($('#step2Hot'), false);
    show($('#coldSaved'), false); show($('#coldErr'), false);
    $('#coldBirthday').value = '';
    $('#coldTitle').textContent = 'Скидка ' + c.discount + ' закреплена';
    drawCoupon('couponCanvas', c);
    $('#shareCoupon').href = shareUrl(c);
  }

  function sendUpdate(form, extra, savedEl, errEl) {
    if (!state.lead) return;
    var btn = $('button[type=submit]', form);
    show(errEl, false); show(savedEl, false); busy(btn, true);
    var payload = { action: 'update_lead', lead_id: state.lead.id, phone_normalized: state.lead.client.phoneNormalized };
    Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
    api(payload).then(function () { show(savedEl, true); })
      .catch(function () { show(errEl, true); })
      .then(function () { busy(btn, false); });
  }

  function resetForm() {
    show($('#step2Hot'), false); show($('#step2Cold'), false); show($('#step2Manage'), false);
    $('#step1').hidden = false; state.lead = null;
  }

  // ---------------------------------------------------------------- coupon
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function fit(ctx, text, max) {
    if (ctx.measureText(text).width <= max) return text;
    while (text.length > 1 && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
    return text + '…';
  }
  // canvas не ждёт веб-шрифты сам: сначала грузим нужные начертания, потом рисуем
  function drawCoupon(id, d) {
    paintCoupon(id, d);
    if (!document.fonts || !document.fonts.load) return;
    Promise.all([
      document.fonts.load('bold 16px Montserrat', 'АБВ'),
      document.fonts.load('16px Montserrat', 'АБВ'),
      document.fonts.load('italic 600 40px "Cormorant Garamond"', 'АБВ')
    ]).then(function () { paintCoupon(id, d); }, function () {});
  }
  function paintCoupon(id, d) {
    var cv = document.getElementById(id); if (!cv) return;
    var W = 720, H = 420, dpr = 2, ctx = cv.getContext('2d');
    cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0b3a30'); bg.addColorStop(1, '#06221c');
    rr(ctx, 0, 0, W, H, 26); ctx.fillStyle = bg; ctx.fill();
    ctx.strokeStyle = 'rgba(239,208,149,.45)'; ctx.lineWidth = 1.5; rr(ctx, 18, 18, W - 36, H - 36, 18); ctx.stroke();
    var gold = ctx.createLinearGradient(0, 0, W, 0); gold.addColorStop(0, '#e7bd77'); gold.addColorStop(.5, '#ffe4aa'); gold.addColorStop(1, '#e6ba71');
    ctx.fillStyle = gold; ctx.font = 'bold 22px Montserrat, Arial'; ctx.fillText('ВЕЖЛИВЫЕ МАСТЕРА × LALAPART', 44, 66);
    ctx.fillStyle = 'rgba(255,253,246,.6)'; ctx.font = '12px Montserrat, Arial'; ctx.fillText('ПЕРСОНАЛЬНАЯ КАРТА ЖИТЕЛЯ', 44, 88);
    var big = d.discount === '5%' ? '−5% постоянному клиенту' : '−15% на первый заказ';
    var fs = 50; ctx.font = 'italic 600 ' + fs + 'px "Cormorant Garamond", Georgia, serif';
    while (fs > 30 && ctx.measureText(big).width > W - 88) { fs -= 2; ctx.font = 'italic 600 ' + fs + 'px "Cormorant Garamond", Georgia, serif'; }
    ctx.fillStyle = '#fffdf6'; ctx.fillText(big, 44, 172);
    ctx.fillStyle = '#efd095'; ctx.font = '17px Montserrat, Arial';
    ctx.fillText('промокод ' + state.promo + ' · ремонт, уборка, химчистка · далее 5%', 44, 206);
    ctx.strokeStyle = 'rgba(239,208,149,.25)'; ctx.beginPath(); ctx.moveTo(44, 238); ctx.lineTo(W - 44, 238); ctx.stroke();
    ctx.fillStyle = 'rgba(255,253,246,.55)'; ctx.font = '11px Montserrat, Arial';
    ctx.fillText('ВЛАДЕЛЕЦ', 44, 270); ctx.fillText('ЖИЛОЙ КОМПЛЕКС', 300, 270); ctx.fillText('КОД КАРТЫ', 540, 270);
    ctx.fillStyle = '#fffdf6'; ctx.font = 'bold 17px Montserrat, Arial'; ctx.fillText(fit(ctx, d.name || 'Житель ЖК', 230), 44, 298);
    ctx.font = '15px Montserrat, Arial'; ctx.fillStyle = 'rgba(255,253,246,.8)'; ctx.fillText(d.phone || '', 44, 322);
    ctx.fillStyle = '#fffdf6'; ctx.font = 'bold 16px Montserrat, Arial'; ctx.fillText(fit(ctx, d.jk || 'Москва', 220), 300, 298);
    ctx.fillStyle = '#efd095'; ctx.font = 'bold 20px monospace'; ctx.fillText(d.couponId || '', 540, 300);
    ctx.fillStyle = 'rgba(255,253,246,.55)'; ctx.font = '12.5px Montserrat, Arial';
    ctx.fillText('Telegram @' + C.MANAGER_TG + '   ·   ' + C.PHONE_DISPLAY + '   ·   ежедневно 09:00–21:00', 44, 378);
  }
  function download(id) {
    var cv = document.getElementById(id); if (!cv) return;
    var a = document.createElement('a');
    a.download = 'vezhlivye-mastera-skidka.png';
    a.href = cv.toDataURL('image/png');
    document.body.appendChild(a); a.click(); a.remove();
  }
  function shareUrl(d) {
    var text = 'Моя скидка в «Вежливых мастерах» (LALAPART): ' + d.discount + ' по промокоду ' + state.promo +
      '. Код карты: ' + d.couponId + '. Менеджер: @' + C.MANAGER_TG + ', ' + C.PHONE_DISPLAY;
    return 'https://t.me/share/url?url=' + encodeURIComponent('https://t.me/' + C.MANAGER_TG) + '&text=' + encodeURIComponent(text);
  }

  // ---------------------------------------------------------------- repeat visit
  function checkRepeat() {
    var c = ls(LS_CLIENT);
    var box = $('#repeatBanner');
    if (!c || !c.phone) { show(box, false); return; }
    $('#repeatText').innerHTML = 'С возвращением! Скидка <strong>' + esc(c.discount || '15%') + '</strong> закреплена за номером <strong>' + esc(c.phone) + '</strong>.';
    show(box, true);
  }

  // ---------------------------------------------------------------- scroll to form
  function scrollToForm(mode, service) {
    resetForm(); setMode(mode || 'hot');
    state.preService = service || '';
    updateTgLinks();
    $('#leadCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { var i = $('#jkInput').value ? $('#nameInput') : $('#jkInput'); if (i && !matchMedia('(hover:none)').matches) i.focus({ preventScroll: true }); }, 500);
  }

  // ---------------------------------------------------------------- events
  function bind() {
    $('#step1').addEventListener('submit', submitStep1);
    $('#step1').addEventListener('input', function () { if (!$('#netErr').hidden) updateTgLinks(); });
    $$('.seg button').forEach(function (b) { b.addEventListener('click', function () { setMode(b.dataset.mode); }); });

    $('#taskChips').addEventListener('click', function (e) {
      var ch = e.target.closest('.chip'); if (!ch) return;
      ch.setAttribute('aria-pressed', ch.getAttribute('aria-pressed') !== 'true');
    });
    $('#hotForm').addEventListener('submit', function (e) {
      e.preventDefault();
      sendUpdate(this, {
        tasks: $$('#taskChips .chip[aria-pressed=true]').map(function (c) { return c.dataset.tag; }),
        comment: $('#hotComment').value.trim(),
        birthday: isoToRu($('#hotBirthday').value)
      }, $('#hotSaved'), $('#hotErr'));
    });
    $('#manageForm').addEventListener('submit', function (e) {
      e.preventDefault();
      sendUpdate(this, { comment: $('#manageComment').value.trim() }, $('#manageSaved'), $('#manageErr'));
    });
    $('#coldForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = $('input[name=future]:checked');
      sendUpdate(this, { future_need: f ? f.value : '', birthday: isoToRu($('#coldBirthday').value) }, $('#coldSaved'), $('#coldErr'));
    });
    $$('[data-reset]').forEach(function (b) { b.addEventListener('click', function () { resetForm(); }); });
    $$('[data-download]').forEach(function (b) { b.addEventListener('click', function () { download(b.dataset.download); }); });

    document.addEventListener('click', function (e) {
      var s = e.target.closest('[data-scroll-form]');
      if (s) { e.preventDefault(); scrollToForm(s.dataset.scrollForm, s.dataset.service); }
      var o = e.target.closest('[data-open]');
      if (o) { var dlg = document.getElementById(o.dataset.open); if (dlg && dlg.showModal) dlg.showModal(); }
    });
    $$('dialog').forEach(function (d) {
      d.addEventListener('click', function (e) { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
    });

    $$('.mtabs button').forEach(function (b) { b.addEventListener('click', function () { state.platform = b.dataset.platform; renderCommunities(); }); });

    // repeat banner
    $('#repeatOrderBtn').addEventListener('click', function () {
      var c = ls(LS_CLIENT); if (!c) return;
      scrollToForm('hot');
      setJk(c.jk || ''); $('#nameInput').value = c.name || ''; $('#phoneInput').value = c.phone || '';
    });
    $('#repeatCouponBtn').addEventListener('click', function () {
      var c = ls(LS_CLIENT); if (!c) return;
      drawCoupon('couponCanvas2', c); $('#shareCoupon2').href = shareUrl(c); $('#couponDlg').showModal();
    });
    $('#repeatClearBtn').addEventListener('click', function () { ls(LS_CLIENT, null); checkRepeat(); });

    // mobile nav
    var nav = $('#nav'), menu = $('#menuBtn');
    menu.addEventListener('click', function () { menu.setAttribute('aria-expanded', nav.classList.toggle('open')); });
    nav.addEventListener('click', function (e) { if (e.target.tagName === 'A') { nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); } });

    // FAB
    var fab = $('#fab'), fabBtn = $('#fabBtn'), fabMenu = $('#fabMenu');
    function fabOpen(on) { fab.classList.toggle('open', on); show(fabMenu, on); fabBtn.setAttribute('aria-expanded', on); }
    fabBtn.addEventListener('click', function (e) { e.stopPropagation(); fabOpen(fabMenu.hidden); });
    document.addEventListener('click', function (e) { if (!fab.contains(e.target)) fabOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { fabOpen(false); nav.classList.remove('open'); } });
  }

  // ---------------------------------------------------------------- init
  initTraffic();
  applyStaticConfig();
  renderServices();
  renderJkPills();
  renderContacts();
  renderCommunities();
  initCombo();
  initPhoneMask();
  setMode('hot');
  bind();
  applyJk();
  checkRepeat();
  updateTgLinks();
  loadJkList().then(function () { renderJkPills(); applyJk(); });
})();
