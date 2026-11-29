'use strict';

// Общие функции интерфейса: безопасный HTML, значки, форматы, окна.
const UI = (() => {
  // ─── Безопасный HTML: всё подставляемое экранируется ──────
  class Safe { constructor(s) { this.s = s; } }
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = v => String(v).replace(/[&<>"']/g, c => ESC[c]);
  function str(v) {
    if (Array.isArray(v)) return v.map(str).join('');
    if (v instanceof Safe) return v.s;
    if (v === null || v === undefined || v === false) return '';
    return esc(v);
  }
  const html = (parts, ...vals) => new Safe(parts.reduce((out, p, i) => out + p + (i < vals.length ? str(vals[i]) : ''), ''));
  const $ = id => document.getElementById(id);
  const set = (target, content) => { (typeof target === 'string' ? $(target) : target).innerHTML = str(content); };

  // ─── Значки ───────────────────────────────────────────────
  const ICONS = {
    truck: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z',
    map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    play: 'M7 4l13 8-13 8z',
    plus: 'M12 5v14M5 12h14',
    alert: 'M12 3l10 18H2zM12 10v5M12 18h.01',
    signal: 'M5 19v-3M10 19v-7M15 19V8M20 19V4',
    settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6',
    chart: 'M4 4v16h16M8 16v-5M12 16V8M16 16v-3',
    trophy: 'M8 4h8v6a4 4 0 01-8 0zM8 6H4a4 4 0 004 4M16 6h4a4 4 0 01-4 4M12 14v4M8 20h8',
    file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6',
    users: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21a7 7 0 0114 0M16 4a4 4 0 010 7M18 15a7 7 0 014 6',
    pin: 'M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11zM12 12a2 2 0 100-4 2 2 0 000 4z',
    camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 16a3 3 0 100-6 3 3 0 000 6z',
    check: 'M5 13l4 4L19 7',
    close: 'M6 6l12 12M18 6L6 18',
    search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5',
    logout: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
    theme: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 3v18M12 8h7M12 12h9M12 16h7',
    route: 'M6 20a2 2 0 100-4 2 2 0 000 4zM18 8a2 2 0 100-4 2 2 0 000 4zM8 18h7a3 3 0 000-6H9a3 3 0 010-6h7',
    up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
    edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
    print: 'M7 8V3h10v5M7 18H3V8h18v10h-4M7 14h10v7H7z',
    download: 'M12 3v12M7 11l5 5 5-5M4 21h16',
    nav: 'M3 11l18-8-8 18-2-8z',
    home: 'M3 11l9-8 9 8M5 10v11h14V10',
    calendar: 'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5'
  };
  const icon = name => new Safe(`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name] || ''}"/></svg>`);
  const hydrateIcons = () => document.querySelectorAll('i[data-icon]').forEach(el => set(el, icon(el.dataset.icon)));

  // ─── Форматы и словари ────────────────────────────────────
  const time = iso => iso ? new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—';
  const clock = (d = new Date()) => new Date(d).toLocaleTimeString('ru-RU');
  const date = iso => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('ru-RU') : '—';
  const dateTime = iso => iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  const shortName = name => name ? name.split(' ').slice(0, 2).join(' ') : '—';

  const STATUS = {
    pending: ['Не начато', 'idle'], in_progress: ['В работе', 'warn'],
    completed: ['Выполнено', 'ok'], skipped: ['Пропущено', 'bad']
  };
  const VEHICLE_STATUS = { idle: ['Простой', 'idle'], en_route: ['В пути', 'info'], at_site: ['На объекте', 'ok'] };
  const VIOLATIONS = { missed_site: 'Пропущена площадка', no_photo: 'Отсутствует фото', late: 'Опоздание', complaint: 'Жалоба жителей' };
  const ROLES = { driver: 'Водитель', dispatcher: 'Диспетчер', manager: 'Руководитель', admin: 'Администратор' };
  const statusLabel = s => (STATUS[s] || [s])[0];
  const tone = s => (STATUS[s] || [0, 'idle'])[1];
  const badge = (label, t) => html`<span class="badge tone-${t}">${label}</span>`;
  const statusBadge = s => badge(statusLabel(s), tone(s));
  const vehicleBadge = s => { const [l, t] = VEHICLE_STATUS[s] || [s, 'idle']; return badge(l, t); };
  const plate = number => number ? html`<span class="plate">${number}</span>` : '—';
  const empty = (ic, title, text = '') => html`<div class="empty">${icon(ic)}<b>${title}</b>${text}</div>`;

  function distance(a, b) { // метры по прямой
    const rad = x => x * Math.PI / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }
  const meters = m => m < 1000 ? `${Math.round(m)} м` : `${(m / 1000).toFixed(1)} км`;

  function gpsState(iso) {
    if (!iso) return { tone: 'idle', label: 'Нет данных', age: '—' };
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 1000));
    const age = sec < 60 ? `${sec} с назад` : sec < 3600 ? `${Math.floor(sec / 60)} мин назад` : `${Math.floor(sec / 3600)} ч назад`;
    // телефон водителя передаёт координаты не чаще раза в 5 секунд
    if (sec < 15) return { tone: 'ok', label: 'Онлайн', age };
    if (sec < 60) return { tone: 'warn', label: 'Недавно', age };
    return { tone: 'bad', label: 'Нет связи', age };
  }

  // ─── Уведомления и окна ───────────────────────────────────
  let toastTimer;
  function toast(msg, type = '', dur = 3200) {
    const el = $('toast');
    el.textContent = msg;
    el.className = type ? `tone-${type}` : '';
    // popover поднимает уведомление над открытым окном
    if (el.matches(':popover-open')) el.hidePopover();
    el.showPopover();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.hidePopover(), dur);
  }

  let modalCleanup = null;
  // actions: [{label, kind, run}] — run возвращает false, чтобы окно не закрылось
  function modal({ title, body, actions = [], onClose }) {
    const el = $('modal');
    if (el.open) closeModal();
    $('modal-title').textContent = title;
    set('modal-body', body);
    const foot = $('modal-foot');
    foot.replaceChildren(...actions.map(a => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ${a.kind || 'btn-ghost'}`;
      b.textContent = a.label;
      b.addEventListener('click', () => { if (!a.run || a.run() !== false) closeModal(b); });
      return b;
    }));
    foot.hidden = !actions.length;
    modalCleanup = onClose || null;
    el.showModal();
  }
  // source: кнопка, нажатие которой закрывает окно. Если её действие уже
  // открыло новое окно, старая кнопка отсоединена и закрывать нечего.
  function closeModal(source) {
    if (source instanceof Node && !source.isConnected) return;
    const cleanup = modalCleanup;
    modalCleanup = null;
    if (cleanup) cleanup();
    if ($('modal').open) $('modal').close();
  }

  function confirm(title, text, okLabel = 'Продолжить', kind = 'btn-accent') {
    return new Promise(resolve => {
      let answer = false;
      modal({
        title, body: html`<p>${text}</p>`,
        actions: [{ label: 'Отмена' }, { label: okLabel, kind, run: () => { answer = true; } }],
        onClose: () => setTimeout(() => resolve(answer))
      });
    });
  }

  // ─── Тема ─────────────────────────────────────────────────
  const THEME_KEY = 'tbo_theme';
  function applyTheme(theme) { document.documentElement.dataset.theme = theme; }
  function initTheme() {
    applyTheme(localStorage.getItem(THEME_KEY) || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  }
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  }
  const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  return {
    html, set, $, icon, hydrateIcons, time, clock, date, dateTime, shortName,
    statusLabel, tone, badge, statusBadge, vehicleBadge, plate, empty,
    VEHICLE_STATUS, VIOLATIONS, ROLES, distance, meters, gpsState,
    toast, modal, closeModal, confirm, initTheme, toggleTheme, cssVar
  };
})();
