/**
 * Бэкенд «Вежливые мастера × LALAPART» (Этап 1 — Google Apps Script)
 *
 * Контракт:
 *   POST {action:"create_lead", ...}  -> {ok, lead_id, applied_discount, coupon_id}
 *   POST {action:"update_lead", ...}  -> {ok}
 *   GET                                -> {ok, complexes:[{slug,name,chat_url}]}
 *   Триггер checkBirthdays()          -> ежедневная сводка ДР
 *
 * Свойства скрипта (Настройки проекта -> Свойства скрипта), всё необязательно:
 *   BOT_TOKEN     — токен Telegram-бота от @BotFather
 *   CHAT_ID       — ID чата диспетчеров (для групп начинается с -100...)
 *   NOTIFY_EMAIL  — почта для уведомлений (можно несколько через запятую)
 * Если не задано ни то, ни другое — заявки просто пишутся в таблицу.
 */

const CODE_VERSION = '2026-12-18.2'; // видно в ответе GET — так проверяем, что развёрнута свежая версия

const CONFIG = {
  SPREADSHEET_ID: '', // пусто, если скрипт создан из таблицы (Расширения -> Apps Script)
  TIMEZONE: 'Europe/Moscow',
  SHEETS: { LEADS: 'Заявки', CLIENTS: 'Клиенты', COMPLEXES: 'Справочник_ЖК' },
  DEFAULT_PROMO: 'LALAPART',
  LOCK_TIMEOUT_MS: 10000,
  DEDUP_SECONDS: 60, // повторная отправка с того же номера в течение минуты не создаёт дубль
  // Защита от спама (счётчики в CacheService, таблицу не трогают)
  MIN_FILL_MS: 3000,         // форму отправили быстрее 3 с после загрузки страницы — это бот
  MAX_LEADS_PER_HOUR: 30,    // общий потолок новых заявок в час со всего сайта
  MAX_LEADS_PER_PHONE: 5,    // не больше 5 заявок с одного номера за 6 часов
  PHONE_WINDOW_SEC: 21600    // 6 часов — максимум, который хранит CacheService
};

const SOURCE_LABELS = {
  '3d_toy': 'QR на 3D-игрушке',
  'tg_chat': 'Соседский чат Telegram',
  'max_chat': 'Чат MAX',
  'wa_chat': 'Чат WhatsApp',
  'direct': 'Прямой заход'
};

const LEAD_TYPES = ['hot', 'cold', 'manage']; // manage — заявка на управление объектом недвижимости
const OBJECT_TYPES = { residential: 'жилой объект', commercial: 'коммерческий объект' };

const DEFAULT_COMPLEXES = [
  ['savelovskiy', 'Савёловский Сити', '', true],
  ['sheremetyevskiy', 'Шереметьевский', '', true],
  ['rustaveli14', 'Руставели 14', '', true],
  ['fonvizinskiy', 'Фонвизинский', '', true],
  ['simfoniya34', 'Симфония 34', '', true],
  ['d1', 'D1', '', true]
];

// ===================================================================== SETUP

function setupSheets() {
  const ss = getSpreadsheet_();

  const leads = getOrCreateSheet_(ss, CONFIG.SHEETS.LEADS);
  initHeaderRow_(leads, ['lead_id', 'created_at', 'lead_type', 'phone', 'name', 'jk', 'tasks',
    'future_need', 'comment', 'source', 'promo_code', 'applied_discount', 'status'],
    [150, 155, 90, 130, 140, 170, 240, 200, 260, 140, 110, 120, 120]);
  leads.getRange('D2:D').setNumberFormat('@');
  leads.getRange('M2:M5000').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['Новая', 'В работе', 'Выполнена', 'Отмена'], true)
    .setAllowInvalid(false).build());

  const clients = getOrCreateSheet_(ss, CONFIG.SHEETS.CLIENTS);
  initHeaderRow_(clients, ['phone', 'name', 'birthday', 'jk', 'telegram_username', 'first_source',
    'completed_orders', 'current_discount', 'created_at'],
    [130, 140, 115, 170, 150, 140, 140, 130, 155]);
  clients.getRange('A2:A').setNumberFormat('@');
  clients.getRange('C2:C').setNumberFormat('@');

  const cx = getOrCreateSheet_(ss, CONFIG.SHEETS.COMPLEXES);
  initHeaderRow_(cx, ['jk_slug', 'jk_name', 'tg_chat_url', 'is_active'], [150, 200, 280, 100]);
  if (cx.getLastRow() < 2) cx.getRange(2, 1, DEFAULT_COMPLEXES.length, 4).setValues(DEFAULT_COMPLEXES);
  cx.getRange('D2:D100').insertCheckboxes();
}

function setupBirthdayTrigger() {
  const exists = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'checkBirthdays');
  if (exists) return;
  ScriptApp.newTrigger('checkBirthdays').timeBased().everyDays(1).atHour(10).inTimezone(CONFIG.TIMEZONE).create();
}

/**
 * Помощник для настройки Telegram: показывает в журнале ID чатов, где боту писали.
 * 1) Впишите BOT_TOKEN в свойства скрипта. 2) Менеджер пишет боту /start
 *    (или бота добавляют в группу и пишут там любое сообщение).
 * 3) Запустите эту функцию -> Журнал выполнения -> скопируйте нужный ID в CHAT_ID.
 */
function showTelegramChats() {
  const token = PropertiesService.getScriptProperties().getProperty('BOT_TOKEN');
  if (!token) { console.log('Сначала добавьте BOT_TOKEN в свойства скрипта'); return; }
  const res = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates', { muteHttpExceptions: true }).getContentText());
  if (!res.ok) { console.log('Ошибка Telegram: ' + res.description + ' (если подключён вебхук — getUpdates не работает)'); return; }
  const seen = {};
  (res.result || []).forEach(u => {
    const m = u.message || u.channel_post || u.my_chat_member || {};
    const c = m.chat; if (!c || seen[c.id]) return;
    seen[c.id] = true;
    console.log('CHAT_ID = ' + c.id + '   ←  ' + (c.title || [c.first_name, c.last_name].filter(Boolean).join(' ')) + (c.username ? ' (@' + c.username + ')' : '') + ' [' + c.type + ']');
  });
  if (!Object.keys(seen).length) console.log('Сообщений нет. Напишите боту /start и запустите функцию ещё раз.');
}

/** Запустите вручную, чтобы проверить уведомления (Telegram и/или почта). */
function testNotification() {
  notify_('✅ <b>Тест уведомлений</b>\nБэкенд лендинга «Вежливые мастера» настроен.', false, 'Тест уведомлений');
}

// ===================================================================== HTTP

function doGet() {
  try {
    const sheet = getSpreadsheet_().getSheetByName(CONFIG.SHEETS.COMPLEXES);
    if (!sheet) return json_({ ok: false, error: 'Лист Справочник_ЖК не найден' });
    const complexes = sheet.getDataRange().getValues().slice(1)
      .filter(r => r[1] && (r[3] === true || String(r[3]).toUpperCase() === 'TRUE'))
      .map(r => ({ slug: String(r[0] || '').trim(), name: String(r[1]).trim(), chat_url: String(r[2] || '').trim() }));
    return json_({ ok: true, version: CODE_VERSION, complexes: complexes });
  } catch (err) {
    console.error('doGet', err);
    return json_({ ok: false, error: 'Ошибка сервера' });
  }
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) return json_({ ok: false, error: 'Пустой запрос' });
    const p = JSON.parse(e.postData.contents);
    if (p.action === 'create_lead') return createLead_(p);
    if (p.action === 'update_lead') return updateLead_(p);
    return json_({ ok: false, error: 'Неизвестное действие' });
  } catch (err) {
    console.error('doPost', err);
    return json_({ ok: false, error: 'Сервер временно недоступен' });
  }
}

// ===================================================================== CREATE

function createLead_(p) {
  if (p.company_hp && String(p.company_hp).trim() !== '') return json_({ ok: true }); // honeypot
  // слишком быстрое заполнение — бот; отвечаем «успехом», чтобы он не подбирал обход
  const fillMs = Number(p.form_ms);
  if (p.form_ms != null && isFinite(fillMs) && fillMs >= 0 && fillMs < CONFIG.MIN_FILL_MS) return json_({ ok: true });

  const phone = normalizePhone_(p.phone);
  if (!phone) return json_({ ok: false, error: 'некорректный номер телефона' });
  const leadType = LEAD_TYPES.indexOf(p.lead_type) !== -1 ? p.lead_type : 'hot';
  const isManage = leadType === 'manage';
  const objectType = isManage ? (OBJECT_TYPES[p.object_type] ? p.object_type : 'residential') : '';
  const name = clean_(p.name, 100);
  const jk = clean_(p.jk, 150);
  const source = SOURCE_LABELS[p.source] ? p.source : 'direct';
  const promo = /^[A-Z0-9]{3,20}$/.test(String(p.promo_code || '')) ? String(p.promo_code) : CONFIG.DEFAULT_PROMO;
  if (name.length < 2 || jk.length < 2) return json_({ ok: false, error: isManage ? 'заполните имя и адрес объекта' : 'заполните имя и ЖК' });

  // Защита от двойного нажатия: тот же номер + тот же тип за минуту -> тот же ответ
  const cache = CacheService.getScriptCache();
  const dedupKey = 'lead_' + phone + '_' + leadType;
  const prev = cache.get(dedupKey);
  if (prev) return json_(JSON.parse(prev));

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  let leadId, discount, couponId;
  try {
    const ss = getSpreadsheet_();
    const leads = ss.getSheetByName(CONFIG.SHEETS.LEADS);
    const clients = ss.getSheetByName(CONFIG.SHEETS.CLIENTS);
    if (!leads || !clients) throw new Error('Листы не созданы — выполните setupSheets()');

    const now = new Date();
    const limitErr = checkLimits_(cache, phone, now);
    if (limitErr) return json_({ ok: false, error: limitErr });

    const createdAt = Utilities.formatDate(now, CONFIG.TIMEZONE, 'dd.MM.yyyy HH:mm:ss');
    findOrCreateClient_(clients, { phone, name, jk, source, createdAt });
    discount = countCompletedOrders_(leads, phone) >= 1 ? '5%' : '15%';
    leadId = generateLeadId_(leads, now);
    couponId = 'LP-' + phone.slice(-5);

    const row = leads.getLastRow() + 1;
    leads.getRange(row, 4).setNumberFormat('@');
    leads.getRange(row, 1, 1, 13).setValues([[leadId, createdAt, leadType, phone, safe_(name), safe_(jk),
      isManage ? 'Управление: ' + OBJECT_TYPES[objectType] : '', '', '',
      source, isManage ? '' : promo, isManage ? '' : discount, 'Новая']]);
    recalcClient_(ss, phone);
    SpreadsheetApp.flush();
    countLead_(cache, phone, now);
  } finally {
    lock.releaseLock();
  }

  const isHot = leadType === 'hot';
  if (isManage) {
    notify_([
      '🏢 <b>УПРАВЛЕНИЕ ОБЪЕКТОМ — связаться с собственником</b>',
      '<b>ID:</b> ' + esc_(leadId),
      '<b>Объект:</b> ' + OBJECT_TYPES[objectType],
      '<b>Адрес:</b> ' + esc_(jk),
      '<b>Имя:</b> ' + esc_(name),
      '<b>Телефон:</b> +' + phone,
      '<b>Источник:</b> ' + esc_(SOURCE_LABELS[source])
    ].join('\n'), false, 'Управление объектом ' + leadId);
  } else {
    notify_([
      isHot ? '🔥 <b>ГОРЯЧАЯ ЗАЯВКА — перезвонить до 15 минут</b>' : '❄️ <b>СОХРАНЕНИЕ СКИДКИ (не звонить)</b>',
      '<b>ID:</b> ' + esc_(leadId),
      '<b>Имя:</b> ' + esc_(name),
      '<b>Телефон:</b> +' + phone,
      '<b>ЖК:</b> ' + esc_(jk),
      '<b>Скидка:</b> ' + discount + (discount === '15%' ? ' (первый заказ)' : ' (постоянный клиент)'),
      '<b>Источник:</b> ' + esc_(SOURCE_LABELS[source]),
      '<b>Купон:</b> ' + couponId
    ].join('\n'), !isHot, (isHot ? 'Горячая заявка ' : 'Сохранение скидки ') + leadId);
  }

  const resp = { ok: true, lead_id: leadId, applied_discount: discount, coupon_id: couponId };
  cache.put(dedupKey, JSON.stringify(resp), CONFIG.DEDUP_SECONDS);
  return json_(resp);
}

// ===================================================================== ANTI-SPAM

function hourKey_(now) { return 'leads_h_' + Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyyMMddHH'); }

/** Возвращает текст ошибки, если лимит превышен, иначе ''. Вызывается под блокировкой. */
function checkLimits_(cache, phone, now) {
  const perPhone = Number(cache.get('leads_ph_' + phone) || 0);
  if (perPhone >= CONFIG.MAX_LEADS_PER_PHONE) {
    return 'с этого номера уже отправлено несколько заявок, менеджер скоро свяжется';
  }
  const hourly = Number(cache.get(hourKey_(now)) || 0);
  if (hourly >= CONFIG.MAX_LEADS_PER_HOUR) {
    // один сигнал менеджеру за час, чтобы не заваливать чат
    const alertKey = 'alert_' + hourKey_(now);
    if (!cache.get(alertKey)) {
      cache.put(alertKey, '1', 3600);
      notify_('⚠️ <b>Слишком много заявок за час</b>\nСайт временно не принимает новые заявки (лимит ' +
        CONFIG.MAX_LEADS_PER_HOUR + ' в час). Возможен спам. Клиентам предложено написать в Telegram.', false, 'Лимит заявок превышен');
    }
    return 'сейчас много обращений';
  }
  return '';
}

function countLead_(cache, phone, now) {
  const k = 'leads_ph_' + phone;
  cache.put(k, String(Number(cache.get(k) || 0) + 1), CONFIG.PHONE_WINDOW_SEC);
  const h = hourKey_(now);
  cache.put(h, String(Number(cache.get(h) || 0) + 1), 3600);
}

// ===================================================================== UPDATE

function updateLead_(p) {
  const leadId = clean_(p.lead_id, 40);
  const phoneCheck = normalizePhone_(p.phone_normalized);
  if (!leadId || !phoneCheck) return json_({ ok: false, error: 'нет данных заявки' });

  const tasks = Array.isArray(p.tasks) ? p.tasks.map(t => clean_(t, 100)).filter(Boolean).slice(0, 20).join(', ') : '';
  const futureNeed = clean_(p.future_need, 300);
  const comment = clean_(p.comment, 1000);
  const birthday = normalizeBirthday_(p.birthday);

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  let meta = null;
  try {
    const ss = getSpreadsheet_();
    const leads = ss.getSheetByName(CONFIG.SHEETS.LEADS);
    const clients = ss.getSheetByName(CONFIG.SHEETS.CLIENTS);
    const last = leads.getLastRow();
    if (last < 2) return json_({ ok: false, error: 'заявка не найдена' });

    const rows = leads.getRange(2, 1, last - 1, 6).getValues();
    let target = -1;
    for (let i = rows.length - 1; i >= 0; i--) { // свежие заявки внизу
      if (String(rows[i][0]).trim() === leadId) { target = i + 2; meta = rows[i]; break; }
    }
    // заявку может дополнить только тот, кто её создал (совпадение телефона)
    if (target === -1 || normalizePhone_(meta[3]) !== phoneCheck) return json_({ ok: false, error: 'заявка не найдена' });

    if (tasks) leads.getRange(target, 7).setValue(safe_(tasks));
    if (futureNeed) leads.getRange(target, 8).setValue(safe_(futureNeed));
    if (comment) leads.getRange(target, 9).setValue(safe_(comment));
    if (birthday) updateClientBirthday_(clients, phoneCheck, birthday);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  if (tasks || futureNeed || comment || birthday) {
    const lines = ['📝 <b>ДОПОЛНЕНИЕ К ЗАЯВКЕ ' + esc_(leadId) + '</b>',
      '<b>Клиент:</b> ' + esc_(meta[4]) + ' (+' + phoneCheck + ')'];
    if (tasks) lines.push('<b>Услуги:</b> ' + esc_(tasks));
    if (futureNeed) lines.push('<b>На будущее:</b> ' + esc_(futureNeed));
    if (comment) lines.push('<b>Комментарий:</b> ' + esc_(comment));
    if (birthday) lines.push('<b>Дата рождения:</b> ' + birthday);
    notify_(lines.join('\n'), String(meta[2]) === 'cold', 'Дополнение к заявке ' + leadId);
  }
  return json_({ ok: true });
}

// ===================================================================== BIRTHDAYS

function checkBirthdays() {
  const sheet = getSpreadsheet_().getSheetByName(CONFIG.SHEETS.CLIENTS);
  if (!sheet || sheet.getLastRow() < 2) return;
  const now = new Date();
  const today = Utilities.formatDate(now, CONFIG.TIMEZONE, 'dd.MM');
  const in3 = Utilities.formatDate(new Date(now.getTime() + 3 * 864e5), CONFIG.TIMEZONE, 'dd.MM');
  const t = [], s = [];
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues().forEach(r => {
    const dm = dayMonth_(r[2]); if (!dm) return;
    const line = '• ' + esc_(r[1] || 'Клиент') + ' (+' + esc_(normalizePhone_(r[0]) || r[0]) + '), ЖК ' + esc_(r[3] || '—');
    if (dm === today) t.push(line); else if (dm === in3) s.push(line);
  });
  if (!t.length && !s.length) return;
  const lines = ['🎂 <b>ДНИ РОЖДЕНИЯ</b>'];
  if (t.length) lines.push('\n<b>Сегодня:</b>', ...t);
  if (s.length) lines.push('\n<b>Через 3 дня:</b>', ...s);
  notify_(lines.join('\n'), false, 'Дни рождения клиентов');
}

// ===================================================================== SHEETS HELPERS

function getSpreadsheet_() {
  const ss = CONFIG.SPREADSHEET_ID ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Таблица не найдена: создайте скрипт из таблицы или укажите CONFIG.SPREADSHEET_ID');
  return ss;
}

/**
 * Скидка считается скриптом по листу «Заявки», без формул в таблице
 * (формулы ломаются из-за локали ru_RU: там разделитель «;», а не «,»).
 */
function countCompletedOrders_(leadsSheet, phone) {
  const last = leadsSheet.getLastRow();
  if (last < 2) return 0;
  return leadsSheet.getRange(2, 4, last - 1, 10).getValues() // D..M
    .filter(r => normalizePhone_(r[0]) === phone && String(r[9]).trim() === 'Выполнена').length;
}

function findClientRow_(sheet, phone) {
  const last = sheet.getLastRow();
  if (last < 2) return -1;
  const phones = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < phones.length; i++) {
    if ((normalizePhone_(phones[i][0]) || String(phones[i][0]).trim()) === phone) return i + 2;
  }
  return -1;
}

function findOrCreateClient_(sheet, d) {
  const found = findClientRow_(sheet, d.phone);
  if (found !== -1) return { row: found };
  const row = sheet.getLastRow() + 1;
  sheet.getRange(row, 1).setNumberFormat('@');
  sheet.getRange(row, 3).setNumberFormat('@');
  sheet.getRange(row, 1, 1, 9).setValues([[d.phone, safe_(d.name), '', safe_(d.jk), '', d.source, 0, '15%', d.createdAt]]);
  return { row: row };
}

/** Записывает в «Клиенты» число выполненных заказов и текущую скидку. */
function recalcClient_(ss, phone) {
  const clients = ss.getSheetByName(CONFIG.SHEETS.CLIENTS);
  const row = findClientRow_(clients, phone);
  if (row === -1) return;
  const n = countCompletedOrders_(ss.getSheetByName(CONFIG.SHEETS.LEADS), phone);
  clients.getRange(row, 7, 1, 2).setValues([[n, n >= 1 ? '5%' : '15%']]);
}

/** Простой триггер: менеджер меняет статус в «Заявках» -> пересчёт клиента. */
function onEdit(e) {
  try {
    const sh = e.range.getSheet();
    if (sh.getName() !== CONFIG.SHEETS.LEADS) return;
    const c1 = e.range.getColumn(), c2 = c1 + e.range.getNumColumns() - 1;
    if (13 < c1 || 13 > c2) return; // не задета колонка M (status)
    const ss = sh.getParent();
    const phones = sh.getRange(e.range.getRow(), 4, e.range.getNumRows(), 1).getValues();
    const done = {};
    phones.forEach(r => { const p = normalizePhone_(r[0]); if (p && !done[p]) { done[p] = true; recalcClient_(ss, p); } });
  } catch (err) { console.error('onEdit', err); }
}

/** Однократно: пересчитать всех клиентов (и убрать старые формулы с #ERROR!). */
function recalcAllClients() {
  const ss = getSpreadsheet_();
  const clients = ss.getSheetByName(CONFIG.SHEETS.CLIENTS);
  const last = clients.getLastRow(); if (last < 2) return;
  clients.getRange(2, 1, last - 1, 1).getValues().forEach(r => {
    const p = normalizePhone_(r[0]); if (p) recalcClient_(ss, p);
  });
}

function updateClientBirthday_(sheet, phone, bday) {
  const last = sheet.getLastRow(); if (last < 2) return;
  const phones = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < phones.length; i++) {
    if ((normalizePhone_(phones[i][0]) || String(phones[i][0]).trim()) === phone) {
      const c = sheet.getRange(i + 2, 3); c.setNumberFormat('@'); c.setValue(bday); return;
    }
  }
}

function generateLeadId_(sheet, now) {
  const prefix = 'L-' + Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyyMMdd') + '-';
  let max = 0;
  const last = sheet.getLastRow();
  if (last >= 2) {
    sheet.getRange(2, 1, last - 1, 1).getValues().forEach(r => {
      const id = String(r[0] || '');
      if (id.indexOf(prefix) === 0) { const n = parseInt(id.slice(prefix.length), 10); if (n > max) max = n; }
    });
  }
  return prefix + String(max + 1).padStart(3, '0');
}

function getOrCreateSheet_(ss, name) { return ss.getSheetByName(name) || ss.insertSheet(name); }

function initHeaderRow_(sheet, headers, widths) {
  const r = sheet.getRange(1, 1, 1, headers.length);
  r.setValues([headers]).setFontWeight('bold').setBackground('#082c25').setFontColor('#efd095').setVerticalAlignment('middle');
  sheet.setRowHeight(1, 32); sheet.setFrozenRows(1);
  (widths || []).forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

// ===================================================================== NOTIFY

function notify_(html, silent, subject) {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('BOT_TOKEN'), chatId = props.getProperty('CHAT_ID');
  if (token && chatId) {
    try {
      const r = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        payload: JSON.stringify({ chat_id: chatId, text: html, parse_mode: 'HTML', disable_notification: !!silent })
      });
      if (r.getResponseCode() !== 200) console.error('Telegram', r.getResponseCode(), r.getContentText());
    } catch (err) { console.error('Telegram', err); }
  }
  const email = props.getProperty('NOTIFY_EMAIL');
  if (email) {
    try {
      MailApp.sendEmail({ to: email, subject: '[Вежливые мастера] ' + subject, htmlBody: html.replace(/\n/g, '<br>') });
    } catch (err) { console.error('Mail', err); }
  }
}

// ===================================================================== UTILS

function normalizePhone_(raw) {
  if (!raw) return '';
  let d = String(raw).replace(/\D/g, '');
  if (d.length === 10 && d[0] === '9') d = '7' + d;
  else if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
  return /^79\d{9}$/.test(d) ? d : '';
}

function normalizeBirthday_(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  let m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) { const k = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (k) m = [null, k[3], k[2], k[1]]; }
  if (!m) return '';
  const d = +m[1], mo = +m[2], y = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1920 || y > new Date().getFullYear()) return '';
  return m[1] + '.' + m[2] + '.' + m[3];
}

function dayMonth_(v) {
  if (!v) return '';
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v)) return Utilities.formatDate(v, CONFIG.TIMEZONE, 'dd.MM');
  const m = String(v).trim().match(/^(\d{2})\.(\d{2})\.\d{4}$/);
  return m ? m[1] + '.' + m[2] : '';
}

function clean_(v, max) { return v == null ? '' : String(v).replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, max || 500); }

/** Не даём пользовательскому тексту стать формулой в таблице (=, +, -, @). */
function safe_(v) { const s = String(v == null ? '' : v); return /^[=+\-@]/.test(s) ? "'" + s : s; }

function esc_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
