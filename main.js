'use strict';

// Ядро: вход, навигация, общие события и обновление экрана
const App = (() => {
  const { $, html, set, icon } = UI;
  const MODULES = [Driver, Dispatcher, Sites, Waste, Tracks, Trips, Reports, Planner, Manager, Admin];
  const VIEWS = Object.assign({}, ...MODULES.map(m => m.views), Trips.driverViews);
  const ROLE_VIEWS = {
    driver: { ...Driver.views, ...Trips.driverViews },
    dispatcher: { ...Dispatcher.views, ...Planner.views, ...Trips.views, ...Tracks.views, ...Sites.views, ...Waste.views, ...Reports.views },
    manager: { ...Manager.views, ...Reports.views, ...Trips.views, ...Tracks.views },
    admin: { ...Admin.views, ...Planner.views, ...Trips.views, ...Tracks.views, ...Sites.views, ...Waste.views, ...Reports.views }
  };

  let user = null;
  let view = null;
  let adminMode = false; // диспетчер открыл «Управление»
  let timer = null;
  let seconds = 0;

  // ─── Навигация ────────────────────────────────────────────
  function navIds() {
    const ids = Object.keys(adminMode ? Admin.views : ROLE_VIEWS[user.role]);
    return adminMode ? ids.filter(id => id !== 'admin-personnel') : ids; // диспетчер не управляет пользователями
  }

  function renderNav() {
    const item = (action, iconName, label, extra = '') => html`<button data-action="${action}" ${extra}>${icon(iconName)}<span>${label}</span></button>`;
    const items = navIds().map(id => {
      const v = VIEWS[id];
      const n = v.badge ? v.badge() : 0;
      return html`<button data-action="go" data-view-id="${id}" class="${id === view ? 'active' : ''}" ${id === view ? html`aria-current="page"` : ''}>
        ${icon(v.icon)}<span>${v.label}</span>${n > 0 && html`<b class="count">${n}</b>`}</button>`;
    });
    if (user.role === 'dispatcher') items.push(adminMode ? item('leaveAdmin', 'home', 'Назад') : item('enterAdmin', 'settings', 'Управление'));
    set('nav', items);
  }

  function go(id) {
    if (!user || !navIds().includes(id)) return;
    view = id;
    document.querySelectorAll('.view').forEach(el => el.classList.toggle('active', el.dataset.view === id));
    title(VIEWS[id].title);
    $('views').scrollTop = 0;
    renderNav();
    VIEWS[id].render();
  }

  const title = text => { $('view-title').textContent = text; };

  // Перерисовать текущий раздел после изменения данных
  function refresh() {
    if (!user || !view) return;
    renderNav();
    VIEWS[view].render();
  }

  // ─── Вход и выход ─────────────────────────────────────────
  function start(account) {
    user = account;
    $('screen-login').hidden = true;
    $('screen-app').hidden = false;
    $('user-avatar').textContent = user.name[0];
    $('user-name').textContent = user.name;
    $('user-role').textContent = UI.ROLES[user.role];
    if (user.role === 'driver') Driver.enter(user);
    const first = user.role === 'driver' && Data.getOrdersByDriver(user.id).some(o => o.status === 'in_progress') ? 'driver-active' : navIds()[0];
    go(first);
    if (user.role === 'dispatcher' || user.role === 'admin') Data.dailyJob().then(() => user && Planner.auto()).then(() => { if (user && !$('modal').open && !VIEWS[view].keepOnSync) refresh(); });
    timer = setInterval(tick, 1000);
  }

  let signingIn = false;
  async function login(event) {
    event.preventDefault();
    if (signingIn) return;
    signingIn = true;
    $('btn-login').disabled = true;
    $('login-error').hidden = true;
    try {
      const found = await Data.signIn($('login-username').value.trim(), $('login-password').value);
      if (found && ROLE_VIEWS[found.role]) { $('login-form').reset(); start(found); }
      else showLoginError('Неверный логин или пароль');
    } catch (e) {
      showLoginError(e.message);
    } finally {
      signingIn = false;
      $('btn-login').disabled = false;
    }
  }
  function showLoginError(text) {
    $('login-error').textContent = text;
    $('login-error').hidden = false;
  }

  function logout() {
    clearInterval(timer);
    UI.closeModal();
    MODULES.forEach(m => m.leave && m.leave());
    user = null;
    view = null;
    adminMode = false;
    $('screen-app').hidden = true;
    $('screen-login').hidden = false;
    return Data.signOut();
  }

  // ─── Таймер: демо-симуляция и живые разделы ───────────────
  function tick() {
    seconds++;
    // выдуманные координаты не должны попадать в облачную базу
    if (!sbEnabled && user.role !== 'driver' && seconds % 4 === 0) simulateVehicles();
    const v = VIEWS[view];
    if (v && v.every && seconds % v.every === 0) v.render();
  }

  function simulateVehicles() {
    const orders = Data.getTodayOrders();
    Data.getVehicles().forEach(v => {
      const order = orders.find(o => o.vehicleId === v.id && o.status === 'in_progress');
      if (!order || v.status === 'at_site') return;
      const visits = Data.getVisitsByOrder(order.id);
      const next = order.sites.map(id => visits.find(x => x.siteId === id)).find(x => x && x.status === 'pending');
      const site = next && Data.getSiteById(next.siteId);
      if (!site) return;
      const moved = {
        lat: v.lat + (site.lat - v.lat) * 0.08 + (Math.random() - 0.5) * 0.0002,
        lng: v.lng + (site.lng - v.lng) * 0.08 + (Math.random() - 0.5) * 0.0002,
        speed: Math.round(20 + Math.random() * 20)
      };
      const at = new Date().toISOString();
      Data.updateVehicle(v.id, { ...moved, status: 'en_route', lastGpsAt: at });
      Data.addTrackPoint({ vehicleId: v.id, at, ...moved });
    });
  }

  // ─── Состояние связи ──────────────────────────────────────
  function showSync() {
    const [text, tone] = {
      local: ['Демо без облака', 'idle'], ok: ['Облако на связи', 'ok'],
      error: ['Нет связи с облаком', 'bad']
    }[!sbEnabled ? 'local' : navigator.onLine ? Data.status() : 'error'];
    $('sync-pill').textContent = text;
    $('sync-pill').className = `pill tone-${tone}`;
  }

  // ─── Синхронизация ────────────────────────────────────────
  let syncTimer = null;
  function onSync() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      if (!user) return;
      // роль или учётную запись могли изменить с другого устройства
      const fresh = Data.getUserById(user.id);
      if (!fresh || fresh.role !== user.role) { logout(); UI.toast('Учётная запись изменена, войдите снова', 'warn'); return; }
      if (user.role === 'driver') Driver.onSync();
      // формы и открытые окна не перерисовываем, чтобы не сбить ввод
      renderNav();
      if (!VIEWS[view].keepOnSync && !$('modal').open) VIEWS[view].render();
    }, 300);
  }

  const actions = Object.assign({}, ...MODULES.map(m => m.actions), {
    go: ({ viewId }) => go(viewId),
    logout,
    closeModal: () => UI.closeModal(),
    toggleTheme: () => { UI.toggleTheme(); refresh(); },
    enterAdmin: () => { adminMode = true; go(navIds()[0]); },
    leaveAdmin: () => { adminMode = false; go('disp-map'); }
  });

  function init() {
    UI.initTheme();
    UI.hydrateIcons();
    Data.init();
    [Dispatcher, Sites, Tracks, Trips, Reports, Planner, Manager, Admin].forEach(m => m.init());

    document.addEventListener('click', e => {
      const el = e.target.closest('[data-action]');
      if (el && !el.disabled && actions[el.dataset.action]) actions[el.dataset.action](el.dataset, el);
    });
    document.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.photo) Driver.handlePhoto(el.dataset.photo, el);
      else if (el.dataset.change && Admin.changes[el.dataset.change]) { Admin.changes[el.dataset.change](el.dataset.id, el.value); if (!$('modal').open) refresh(); }
    });
    $('login-form').addEventListener('submit', login);
    $('modal').addEventListener('cancel', e => { e.preventDefault(); UI.closeModal(); });
    $('modal').addEventListener('click', e => { if (e.target === $('modal')) UI.closeModal(); });
    $('modal').addEventListener('close', () => { if (view && !VIEWS[view].keepOnSync) refresh(); });

    window.addEventListener('tbo-sync', onSync);
    window.addEventListener('tbo-status', showSync);
    window.addEventListener('online', showSync);
    window.addEventListener('offline', showSync);
    window.addEventListener('tbo-write-failed', e => UI.toast(`Не сохранено: ${(e.detail && e.detail.message) || 'проверьте связь'}`, 'bad', 6000));
    showSync();
    $('demo-hint').hidden = sbEnabled;

    Data.restore()
      .then(account => { if (account && !user && ROLE_VIEWS[account.role]) start(account); })
      .catch(e => showLoginError(e.message));
  }

  return {
    init, go, refresh, title,
    user: () => user,
    view: () => view,
    canEditOrders: () => Boolean(user) && user.role === 'dispatcher' && !adminMode
  };
})();

document.addEventListener('DOMContentLoaded', App.init);
