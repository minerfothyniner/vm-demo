// =====================================================================
// НАСТРОЙКИ ЛЕНДИНГА — всё, что меняется без правки вёрстки, здесь
// =====================================================================
window.VM_CONFIG = {
  // URL веб-приложения Google Apps Script (оканчивается на /exec).
  // Пока пусто — сайт работает в ТЕСТОВОМ режиме: заявки никуда не уходят.
  // При переходе на Python-бэкенд меняется только эта строка.
  API_URL: 'https://script.google.com/macros/s/AKfycbwDINezj_w_gNlrRYU7TzBrmZ0DSUhKkkhQlrohX8GIUEN5p4_BZeaZa7glCbuUsyM/exec',

  MANAGER_TG: 'Storozhenko_1',
  PHONE_DISPLAY: '+7 (903) 563-98-49',
  PHONE_TEL: '+79035639849',
  WHATSAPP_URL: '', // пусто = кнопка WhatsApp скрыта (руководитель решает); было 'https://wa.me/79035639849'
  MAX_URL: '', // ссылка на менеджера/группу в MAX — пусто = кнопка скрыта
  PROMO_CODE: 'LALAPART',
  WORK_HOURS: 'Ежедневно с 09:00 до 21:00',

  // Реквизиты оператора ПДн (152-ФЗ), по выписке из ЕГРИП
  OPERATOR: 'Индивидуальный предприниматель Стороженко Александр Владимирович (ИНН 502602189311, ОГРНИП 321508100160293)',

  // Запасной список ЖК (актуальный подтягивается из таблицы «Справочник_ЖК»)
  JK_LIST: [
    { slug: 'savelovskiy', name: 'Савёловский Сити' },
    { slug: 'sheremetyevskiy', name: 'Шереметьевский' },
    { slug: 'rustaveli14', name: 'Руставели 14' },
    { slug: 'fonvizinskiy', name: 'Фонвизинский' },
    { slug: 'simfoniya34', name: 'Симфония 34' },
    { slug: 'd1', name: 'D1' },
    { slug: 'serdtse', name: 'Сердце Столицы' },
    { slug: 'headliner', name: 'Headliner' },
    { slug: 'level-prichalny', name: 'Level Причальный' },
    { slug: 'sydney-city', name: 'Sydney City' },
    { slug: 'sydney-prime', name: 'Sydney Prime' }
  ],

  // Группы и чаты. Пустой url = пункт не показывается.
  COMMUNITIES: {
    // Нужны ссылки-приглашения вида https://t.me/+XXXX (ссылки web.telegram.org/k/#-... работают только у участников)
    telegram: [
      { title: 'Соседи | м. Шелепиха и Звенигородская', sub: 'Сердце Столицы, Headliner, Level Причальный, Sydney City и Prime', url: 'https://t.me/+Q4yN_D076PtkZjdi' },
      { title: 'Соседи | м. Дмитровская', sub: 'Савёловский Сити, Шереметьевский, Фонвизинский, Руставели 14, Симфония 34, D1', url: 'https://t.me/+m75M3WzGA1hkYzdi' },
      { title: 'LALAPART | Вежливые мастера', sub: 'Официальный канал сервиса', url: 'https://t.me/+jc9ngBrZuzlhYWRi' }
    ],
    max: [
      { title: 'Соседи | м. Шелепиха и Звенигородская', sub: 'Беседа жителей в MAX', url: 'https://max.ru/join/M3d6traz0aeopWpkdV7hERfSiOxnsnqJc41hR6wSBvE' },
      { title: 'Соседи | м. Дмитровская', sub: 'Беседа жителей в MAX', url: 'https://max.ru/join/_Fd1CWdv1AQj1yoaUNgKp3pbb_B159PhlZXud3gUYco' },
      { title: 'LALAPART | Вежливые мастера', sub: 'Официальное сообщество в MAX', url: 'https://max.ru/join/0SpQu9YQWh4zggYG6mDyI9Eee6F_vj2dyP16FKR2auo' }
    ],
    whatsapp: [
      { title: 'Соседи | м. Шелепиха и Звенигородская', sub: 'Группа жителей в WhatsApp', url: '' },
      { title: 'Соседи | м. Дмитровская', sub: 'Группа жителей в WhatsApp', url: '' },
      { title: 'LALAPART | Вежливые мастера', sub: 'Официальная группа в WhatsApp', url: '' }
    ]
  }
};
