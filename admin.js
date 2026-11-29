'use strict';

const Admin = (() => {
  const { html, set, $, icon } = UI;

  const query = view => document.querySelector(`[data-view="${view}"] [data-admin-search]`).value.trim().toLowerCase();
  const match = (view, ...parts) => parts.join(' ').toLowerCase().includes(query(view));
  const openOrders = test => Data.getOrders().filter(o => o.status !== 'completed' && test(o));
  const numbers = orders => orders.map(o => '№' + o.number).join(', ');
  const rowTools = (edit, del, id) => html`<td class="tools">
    <button class="icon-btn" data-action="${edit}" data-id="${id}" title="Изменить" aria-label="Изменить">${icon('edit')}</button>
    ${del && html`<button class="icon-btn" data-action="${del}" data-id="${id}" title="Удалить" aria-label="Удалить">${icon('trash')}</button>`}</td>`;
  const table = (heads, rows) => rows.length
    ? html`<table><thead><tr>${heads.map(h => html`<th>${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table>`
    : UI.empty('search', 'Ничего не найдено');
  const option = (value, label, selected) => html`<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`;
  const field = (id, label, value = '', attrs = html``) => html`<label class="field"><span>${label}</span><input id="${id}" value="${value}" ${attrs}></label>`;
  const val = id => $(id).value.trim();
  const fail = msg => { UI.toast(msg, 'warn'); return false; };

  function form(title, body, save) {
    UI.modal({
      title, body,
      actions: [{ label: 'Отмена' }, { label: 'Сохранить', kind: 'btn-accent', run: () => {
        const result = save();
        if (result === false) return false;
        // ошибку записи показывает общий обработчик
        Promise.resolve(result).then(() => { if (App.user()) { UI.toast('Сохранено', 'ok'); App.refresh(); } }, () => {});
      } }]
    });
  }

  async function remove(title, doDelete) {
    if (!await UI.confirm(title, 'Действие нельзя отменить.', 'Удалить', 'btn-danger')) return;
    doDelete();
    UI.toast('Удалено', 'ok');
    App.refresh();
  }

  // Учётные записи меняет только администратор
  const canEditUsers = () => App.user().role === 'admin';
  const unlinkUsers = vehicleId => {
    if (canEditUsers()) Data.getUsers().filter(u => u.vehicleId === vehicleId).forEach(u => Data.updateUser(u.id, { vehicleId: null }));
  };

  // Держим связь «водитель — машина» согласованной с обеих сторон
  function link(driverId, vehicleId) {
    Data.getVehicles().forEach(v => {
      if (v.id !== vehicleId && driverId && v.driverId === driverId) Data.updateVehicle(v.id, { driverId: null });
    });
    if (canEditUsers()) Data.getUsers().forEach(u => {
      if (u.id !== driverId && vehicleId && u.vehicleId === vehicleId) Data.updateUser(u.id, { vehicleId: null });
    });
    if (vehicleId) Data.updateVehicle(vehicleId, { driverId: driverId || null });
    if (driverId && canEditUsers()) Data.updateUser(driverId, { vehicleId: vehicleId || null });
  }

  // ─── Персонал ─────────────────────────────────────────────
  function renderPersonnel() {
    const rows = Data.getUsers().filter(u => match('admin-personnel', u.name, u.username, UI.ROLES[u.role])).map(u => {
      const v = Data.getVehicleByDriver(u.id);
      const canDelete = u.id !== 'u0' && u.id !== App.user().id;
      return html`<tr><td><b>${u.name}</b></td><td class="num">${u.username}</td><td>${UI.ROLES[u.role] || u.role}</td><td>${UI.plate(v && v.number)}</td>${rowTools('editUser', canDelete && 'deleteUser', u.id)}</tr>`;
    });
    set('admin-personnel', table(['Имя', 'Логин', 'Роль', 'Машина', ''], rows));
  }

  function userForm(user) {
    const u = user || { role: 'driver' };
    const own = user && Data.getVehicleByDriver(user.id);
    const self = user && user.id === App.user().id;
    form(user ? 'Сотрудник' : 'Новый сотрудник', html`
      ${field('af-name', 'Полное имя', u.name)}
      ${field('af-login', 'Логин', u.username, html`autocomplete="off"`)}
      ${field('af-pass', user ? 'Новый пароль (пусто — не менять)' : 'Пароль', '', html`type="password" autocomplete="new-password"`)}
      <label class="field"><span>Роль</span><select id="af-role" ${self || u.id === 'u0' ? 'disabled' : ''}>${Object.entries(UI.ROLES).map(([k, l]) => option(k, l, u.role))}</select></label>
      <label class="field"><span>Машина (для водителя)</span><select id="af-vehicle">${option('', 'Нет', '')}${Data.getVehicles().map(v => option(v.id, `${v.number} · ${v.model}`, own && own.id))}</select></label>`,
    () => {
      const data = { name: val('af-name'), username: val('af-login'), role: $('af-role').value };
      const password = $('af-pass').value;
      if (!data.name || !data.username) return fail('Заполните имя и логин');
      if (Data.getUsers().some(x => x.id !== u.id && x.username.toLowerCase() === data.username.toLowerCase())) return fail('Такой логин уже занят');
      if ((!user || data.username !== user.username) && !/^[a-z0-9._-]{3,32}$/i.test(data.username)) return fail('Логин: 3–32 символа, латиница, цифры, точка, дефис');
      if ((!user || password) && password.length < Data.passwordMin) return fail(`Пароль — не короче ${Data.passwordMin} символов`);
      if (user && user.role === 'driver' && data.role !== 'driver' && openOrders(o => o.driverId === user.id).length) return fail('У водителя есть незавершённые наряды');
      if (password) data.password = password;
      const vehicleId = data.role === 'driver' ? $('af-vehicle').value : '';
      return (async () => {
        let id = u.id;
        if (user) Data.updateUser(id, data); else id = (await Data.addUser(data)).id;
        if (vehicleId) link(id, vehicleId);
        else {
          if (own) Data.updateVehicle(own.id, { driverId: null });
          Data.updateUser(id, { vehicleId: null });
        }
      })();
    });
  }

  function deleteUser({ id }) {
    const u = Data.getUserById(id);
    if (!u || id === 'u0' || id === App.user().id) return;
    const busy = openOrders(o => o.driverId === id);
    if (busy.length) { UI.toast(`Сначала закройте наряды ${numbers(busy)}`, 'warn', 5000); return; }
    remove(`Удалить «${u.name}»?`, () => {
      const v = Data.getVehicleByDriver(id);
      if (v) Data.updateVehicle(v.id, { driverId: null });
      Data.deleteUser(id);
    });
  }

  // ─── Техника ──────────────────────────────────────────────
  function renderVehicles() {
    const rows = Data.getVehicles().map(v => ({ v, d: Data.getUserById(v.driverId) }))
      .filter(({ v, d }) => match('admin-vehicles', v.number, v.model, d ? d.name : ''))
      .map(({ v, d }) => html`<tr><td>${UI.plate(v.number)}</td><td>${v.model}</td><td>${UI.shortName(d && d.name)}</td><td>${UI.vehicleBadge(v.status)}</td>${rowTools('editVehicle', 'deleteVehicle', v.id)}</tr>`);
    set('admin-vehicles', table(['Номер', 'Модель', 'Водитель', 'Статус', ''], rows));
  }

  function vehicleForm(vehicle) {
    const v = vehicle || {};
    form(vehicle ? 'Машина' : 'Новая машина', html`
      ${field('vf-num', 'Гос. номер', v.number)}${field('vf-model', 'Модель', v.model)}
      <label class="field"><span>Водитель</span><select id="vf-driver">${option('', 'Не назначен', '')}${Data.getDrivers().map(d => option(d.id, d.name, v.driverId))}</select></label>`,
    () => {
      const data = { number: val('vf-num'), model: val('vf-model') };
      if (!data.number || !data.model) return fail('Заполните номер и модель');
      if (Data.getVehicles().some(x => x.id !== v.id && x.number.toLowerCase() === data.number.toLowerCase())) return fail('Машина с таким номером уже есть');
      const driverId = $('vf-driver').value;
      let id = v.id;
      if (vehicle) Data.updateVehicle(id, data);
      else id = Data.addVehicle({ ...data, lat: 52.9578, lng: 63.1283, speed: 0, status: 'idle', heading: 0, fuel: 100 }).id;
      if (driverId) link(driverId, id);
      else {
        unlinkUsers(id);
        Data.updateVehicle(id, { driverId: null });
      }
    });
  }

  function deleteVehicle({ id }) {
    const v = Data.getVehicleById(id);
    if (!v) return;
    const busy = openOrders(o => o.vehicleId === id);
    if (busy.length) { UI.toast(`Машина занята в нарядах ${numbers(busy)}`, 'warn', 5000); return; }
    remove(`Удалить машину ${v.number}?`, () => {
      unlinkUsers(id);
      Data.deleteVehicle(id);
    });
  }

  // ─── Площадки ─────────────────────────────────────────────
  function renderSites() {
    const rows = Data.getSites().filter(x => match('admin-sites', x.name, x.address, x.district))
      .map(x => html`<tr><td><b>${x.name}</b></td><td>${x.district}</td><td>${x.address}</td><td class="num">${x.geofenceRadius} м</td>${rowTools('editSite', 'deleteSite', x.id)}</tr>`);
    set('admin-sites', table(['Название', 'Район', 'Адрес', 'Радиус', ''], rows));
  }

  function siteForm(site) {
    const x = site || { lat: 52.9578, lng: 63.1283, geofenceRadius: 80 };
    const districts = ['Северный', 'Центральный', 'Южный', 'Западный', 'Восточный'];
    form(site ? 'Площадка' : 'Новая площадка', html`
      ${field('sf-name', 'Название', x.name)}${field('sf-addr', 'Адрес', x.address)}
      <div class="field-row"><label class="field"><span>Район</span><select id="sf-district">${districts.map(d => option(d, d, x.district))}</select></label>
        ${field('sf-radius', 'Радиус геозоны, м', x.geofenceRadius, html`type="number" min="20" max="300"`)}</div>
      <p class="muted small">Нажмите на карту, чтобы указать точку.</p><div id="site-map" class="mini-map"></div>
      <div class="field-row">${field('sf-lat', 'Широта', x.lat, html`type="number" step="any"`)}${field('sf-lng', 'Долгота', x.lng, html`type="number" step="any"`)}</div>`,
    () => {
      const data = { name: val('sf-name'), district: $('sf-district').value, lat: parseFloat(val('sf-lat')), lng: parseFloat(val('sf-lng')), geofenceRadius: parseInt(val('sf-radius'), 10) };
      data.address = val('sf-addr') || data.name;
      if (!data.name) return fail('Укажите название');
      if (!(Math.abs(data.lat) <= 90 && Math.abs(data.lng) <= 180)) return fail('Проверьте координаты');
      if (!(data.geofenceRadius >= 20 && data.geofenceRadius <= 300)) return fail('Радиус — от 20 до 300 метров');
      if (site) Data.updateSite(site.id, data); else Data.addSite(data);
    });
    const map = Maps.create('site-map', 15);
    map.setView([x.lat, x.lng], 15);
    const marker = L.circleMarker([x.lat, x.lng], { radius: 9, color: '#fff', weight: 2, fillColor: Maps.color('accent'), fillOpacity: 1 }).addTo(map);
    map.on('click', e => {
      marker.setLatLng(e.latlng);
      $('sf-lat').value = e.latlng.lat.toFixed(6);
      $('sf-lng').value = e.latlng.lng.toFixed(6);
    });
    setTimeout(() => { if (map.getContainer().isConnected) map.invalidateSize(); }, 300);
  }

  function deleteSite({ id }) {
    const x = Data.getSiteById(id);
    if (!x) return;
    const busy = openOrders(o => o.sites.includes(id));
    if (busy.length) { UI.toast(`Площадка есть в незавершённых нарядах ${numbers(busy)}`, 'warn', 5000); return; }
    remove(`Удалить «${x.name}»?`, () => Data.deleteSite(id));
  }

  // ─── Наряды и статусы ─────────────────────────────────────
  const select = (change, id, statuses, current) => html`<select data-change="${change}" data-id="${id}" aria-label="Статус">${statuses.map(k => option(k, UI.statusLabel(k), current))}</select>`;

  function renderOrders() {
    const rows = Data.getOrders().sort((a, b) => b.date.localeCompare(a.date) || b.number - a.number)
      .map(o => ({ o, d: Data.getUserById(o.driverId), v: Data.getVehicleById(o.vehicleId) }))
      .filter(({ o, d }) => match('admin-orders', '№' + o.number, o.district, d ? d.name : ''))
      .map(({ o, d, v }) => html`<tr><td class="num"><b>№${o.number}</b></td><td>${UI.date(o.date)}</td><td>${o.district}</td><td>${UI.shortName(d && d.name)}</td><td>${UI.plate(v && v.number)}</td>
        <td>${select('orderStatus', o.id, ['pending', 'in_progress', 'completed'], o.status)}</td>${rowTools('editVisits', 'deleteOrder', o.id)}</tr>`);
    set('admin-orders', table(['№', 'Дата', 'Район', 'Водитель', 'Машина', 'Статус', ''], rows));
  }

  function editVisits({ id }) {
    const order = Data.getOrderById(id);
    if (!order) return;
    UI.modal({
      title: `Визиты наряда №${order.number}`,
      body: table(['Площадка', 'Статус'], Data.getVisitsByOrder(id).map(v => {
        const x = Data.getSiteById(v.siteId);
        return html`<tr><td>${x ? x.name : 'Площадка удалена'}</td><td>${select('visitStatus', v.id, ['pending', 'in_progress', 'completed', 'skipped'], v.status)}</td></tr>`;
      })),
      actions: [{ label: 'Закрыть', kind: 'btn-accent' }]
    });
  }

  function deleteOrder({ id }) {
    const o = Data.getOrderById(id);
    if (o) remove(`Удалить наряд №${o.number}?`, () => Data.deleteOrder(id));
  }

  const changes = {
    orderStatus: (id, status) => { Data.updateOrder(id, { status }); UI.toast('Статус обновлён', 'ok'); },
    visitStatus: (id, status) => { Data.updateVisit(id, { status }); UI.toast('Статус обновлён', 'ok'); }
  };

  function init() {
    document.querySelectorAll('[data-admin-search]').forEach(input => input.addEventListener('input', () => App.refresh()));
  }
  function leave() { document.querySelectorAll('[data-admin-search]').forEach(input => { input.value = ''; }); }

  const views = {
    'admin-personnel': { label: 'Персонал', title: 'Персонал', icon: 'users', render: renderPersonnel },
    'admin-vehicles': { label: 'Техника', title: 'Техника', icon: 'truck', render: renderVehicles },
    'admin-sites': { label: 'Площадки', title: 'Контейнерные площадки', icon: 'pin', render: renderSites },
    'admin-orders': { label: 'Наряды', title: 'Все наряды', icon: 'list', render: renderOrders }
  };
  const actions = {
    addUser: () => userForm(), editUser: ({ id }) => userForm(Data.getUserById(id)), deleteUser,
    addVehicle: () => vehicleForm(), editVehicle: ({ id }) => vehicleForm(Data.getVehicleById(id)), deleteVehicle,
    addSite: () => siteForm(), editSite: ({ id }) => siteForm(Data.getSiteById(id)), deleteSite,
    editVisits, deleteOrder
  };

  return { views, actions, changes, init, leave };
})();
