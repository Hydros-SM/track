'use strict';

const Dispatcher = (() => {
  const { html, set, $, icon } = UI;
  const blank = () => ({ fleet: null, route: [], editingId: null, log: [], seen: {} });
  let s = blank();

  const value = id => $(id).value;
  const byNewest = (a, b) => b.date.localeCompare(a.date) || b.number - a.number;

  // ─── Общие элементы (используются и водителем, и админом) ─
  function orderCard(o, action = 'openOrder') {
    const visits = Data.getVisitsByOrder(o.id);
    const done = visits.filter(v => v.status === 'completed').length;
    const skipped = visits.filter(v => v.status === 'skipped').length;
    const total = Math.max(o.sites.length, 1);
    const vehicle = Data.getVehicleById(o.vehicleId);
    const driver = Data.getUserById(o.driverId);
    return html`<button class="order tone-${UI.tone(o.status)}" data-action="${action}" data-id="${o.id}">
      <span class="order-top"><span class="order-num">№${o.number}</span>${UI.statusBadge(o.status)}</span>
      <span class="order-top"><b>${o.district}</b><span class="muted small">${UI.date(o.date)}</span></span>
      ${o.wasteTypeId && html`<span>${Waste.typeTag(o.wasteTypeId)}</span>`}
      <span class="progress"><i style="width:${done / total * 100}%"></i><i class="skip" style="width:${skipped / total * 100}%"></i></span>
      <span class="order-meta">${UI.plate(vehicle && vehicle.number)}<span>${UI.shortName(driver && driver.name)}</span><span>${done} из ${o.sites.length} площадок</span></span>
    </button>`;
  }

  function stopRow(i, site, visit, { action, id, current, tools, waste } = {}) {
    const st = visit ? visit.status : 'pending';
    const mark = st === 'completed' ? '✓' : st === 'skipped' ? '✕' : i + 1;
    const cls = `stop tone-${UI.tone(st)} ${st === 'completed' || st === 'skipped' ? 'done' : ''} ${st === 'in_progress' ? 'active-stop' : ''} ${current ? 'current' : ''}`;
    const info = html`<span class="stop-num">${mark}</span><span class="stop-info">
      <b>${site ? site.name : 'Площадка удалена'}</b><span>${site ? site.address : ''}</span>
      ${site && Sites.containers(site, waste) && html`<span>Контейнеры: ${Sites.containers(site, waste)}</span>`}
      ${visit && visit.arrivedAt && html`<span>Прибыл ${UI.time(visit.arrivedAt)}${visit.completedAt && ` · выполнено ${UI.time(visit.completedAt)}`}${visit.arriveDistance > (site ? site.geofenceRadius : Infinity) && ` · в ${UI.meters(visit.arriveDistance)} от площадки`}</span>`}
      ${visit && visit.skipReason && html`<span>Причина: ${visit.skipReason}</span>`}
    </span>`;
    return action
      ? html`<li><button class="${cls}" data-action="${action}" data-id="${id}">${info}${UI.statusBadge(st)}</button></li>`
      : html`<li><div class="${cls}">${info}<span class="stop-tools">${tools}${UI.statusBadge(st)}</span></div></li>`;
  }

  function openOrder({ id }) {
    const order = Data.getOrderById(id);
    if (!order) return;
    const visits = Data.getVisitsByOrder(id);
    const vehicle = Data.getVehicleById(order.vehicleId);
    const driver = Data.getUserById(order.driverId);
    const actions = [{ label: 'Повторить', run: () => { fillForm(order, null); App.go('disp-create'); } }];
    if (order.status === 'pending') {
      actions.push({ label: 'Изменить', run: () => { fillForm(order, order.id); App.go('disp-create'); } });
      actions.push({ label: 'Удалить', kind: 'btn-danger', run: () => { deleteOrder(order); return false; } });
    }
    actions.push({ label: 'Закрыть', kind: 'btn-accent' });
    UI.modal({
      title: `Наряд №${order.number} · ${order.district}`,
      body: html`<div class="facts">
          <div><span>Водитель</span><b>${driver ? driver.name : '—'}</b></div><div><span>Машина</span>${UI.plate(vehicle && vehicle.number)}</div>
          <div><span>Дата</span><b>${UI.date(order.date)}</b></div><div><span>Статус</span>${UI.statusBadge(order.status)}</div>
          <div><span>Отходы</span>${order.wasteTypeId ? Waste.typeTag(order.wasteTypeId) : 'не указаны'}</div>
          ${order.plannedKm != null && html`<div><span>План по расчёту</span><b>${order.plannedKm} км · ${order.plannedMinutes} мин</b></div>`}</div>
        ${order.notes && html`<div class="note">${order.notes}</div>`}
        <ol class="stops">${order.sites.map((siteId, i) => {
          const v = visits.find(x => x.siteId === siteId);
          const photos = v && (v.photoBefore || v.photoAfter) && html`<button class="icon-btn" data-action="openPhotos" data-order="${id}" data-site="${siteId}" title="Фотоотчёт">${icon('camera')}</button>`;
          return stopRow(i, Data.getSiteById(siteId), v, { tools: photos, waste: order.wasteTypeId });
        })}</ol>`,
      actions: App.canEditOrders() ? actions : [{ label: 'Закрыть', kind: 'btn-accent' }]
    });
  }

  async function openPhotos({ order, site }) {
    const visit = Data.getVisit(order, site);
    if (!visit) return;
    const [before, after] = await Promise.all([Data.photoUrl(visit.photoBefore), Data.photoUrl(visit.photoAfter)]);
    if (!App.user()) return;
    const place = Data.getSiteById(site);
    const shot = (src, label) => html`<figure><figcaption><b>${label}</b></figcaption>${src ? html`<img src="${src}" alt="${label}">` : html`<div class="none">Нет фото</div>`}</figure>`;
    UI.modal({
      title: place ? place.name : 'Фотоотчёт',
      body: html`<div class="photos">${shot(before, 'До')}${shot(after, 'После')}</div>
        <p class="muted small" style="margin-top:12px">Координаты: ${visit.lat ? `${visit.lat.toFixed(5)}, ${visit.lng.toFixed(5)}` : '—'} · прибыл ${UI.dateTime(visit.arrivedAt)} · выполнено ${UI.dateTime(visit.completedAt)}</p>`,
      actions: [{ label: 'К наряду', run: () => { openOrder({ id: order }); return false; } }, { label: 'Закрыть', kind: 'btn-accent' }]
    });
  }

  async function deleteOrder(order) {
    if (!await UI.confirm(`Удалить наряд №${order.number}?`, 'Действие нельзя отменить.', 'Удалить', 'btn-danger')) return;
    const current = Data.getOrderById(order.id);
    if (!current || current.status !== 'pending') { UI.toast('Водитель уже начал этот наряд', 'warn'); return; }
    Data.deleteOrder(order.id);
    UI.toast('Наряд удалён', 'ok');
    App.refresh();
  }

  // ─── Карта и сводка ───────────────────────────────────────
  function renderMap() {
    if (!s.fleet) s.fleet = Maps.fleet('dispatcher-map');
    s.fleet.map.invalidateSize();
    s.fleet.update();
    const orders = Data.getTodayOrders();
    const visits = Data.getVisits().filter(v => orders.some(o => o.id === v.orderId));
    const done = visits.filter(v => v.status === 'completed').length;
    const open = Data.getViolations().filter(v => !v.resolvedAt).length;
    const online = Data.getVehicles().filter(v => ['ok', 'warn'].includes(UI.gpsState(v.lastGpsAt).tone)).length;
    const kpi = (n, label, t) => html`<div class="kpi tone-${t}"><b>${n}</b><span>${label}</span></div>`;
    set('disp-summary', [
      kpi(orders.length, 'нарядов сегодня', 'info'),
      kpi(`${visits.length ? Math.round(done / visits.length * 100) : 0}%`, `площадок выполнено (${done} из ${visits.length})`, 'ok'),
      kpi(`${online}/${Data.getVehicles().length}`, 'машин на связи', 'warn'),
      kpi(open, 'неотработанных нарушений', open ? 'bad' : 'idle')
    ]);
    set('vehicle-list', Data.getVehicles().map(v => {
      const driver = Data.getUserById(v.driverId);
      const gps = UI.gpsState(v.lastGpsAt);
      return html`<button class="vehicle" data-action="focusVehicle" data-id="${v.id}">
        <span>${UI.plate(v.number)}<span class="muted small">${UI.shortName(driver && driver.name)} · GPS ${gps.age}</span></span>${UI.vehicleBadge(v.status)}</button>`;
    }));
  }

  // ─── Список нарядов ───────────────────────────────────────
  function renderOrders() {
    const q = value('orders-search').trim().toLowerCase();
    const status = value('orders-status');
    const day = value('orders-date');
    const list = Data.getOrders().filter(o => {
      if (status && o.status !== status) return false;
      if (day && o.date !== day) return false;
      const d = Data.getUserById(o.driverId);
      const v = Data.getVehicleById(o.vehicleId);
      return !q || `№${o.number} ${o.district} ${d ? d.name : ''} ${v ? v.number : ''}`.toLowerCase().includes(q);
    }).sort(byNewest);
    set('disp-orders-list', list.length ? list.map(o => orderCard(o)) : UI.empty('search', 'Ничего не найдено', 'Измените фильтры или создайте наряд.'));
  }
  function resetOrderFilters() {
    ['orders-search', 'orders-status', 'orders-date'].forEach(id => { $(id).value = ''; });
    renderOrders();
  }

  // ─── Конструктор наряда ───────────────────────────────────
  const options = (items, first) => [html`<option value="">${first}</option>`, items.map(([v, l]) => html`<option value="${v}">${l}</option>`)];

  function fillSelects() {
    const keep = ['order-driver', 'order-vehicle', 'site-district', 'order-waste'].map(id => [id, value(id)]);
    set('order-waste', options(Waste.types().filter(t => t.active !== false).map(t => [t.id, t.name]), 'Не указан (все контейнеры)'));
    set('order-driver', options(Data.getDrivers().map(d => [d.id, d.name]), 'Выберите водителя'));
    set('order-vehicle', options(Data.getVehicles().map(v => [v.id, `${v.number} · ${v.model}`]), 'Выберите машину'));
    set('site-district', options([...new Set(Data.getSites().map(x => x.district))].map(d => [d, d]), 'Все районы'));
    keep.forEach(([id, v]) => { $(id).value = v; });
  }

  function renderForm() {
    if (!value('order-date')) $('order-date').value = localDate();
    fillSelects();
    s.route = s.route.filter(id => Data.getSiteById(id));
    renderPicker();
    renderRoute();
    $('btn-create-order').textContent = s.editingId ? 'Сохранить изменения' : 'Создать наряд';
    if (s.editingId) App.title(`Изменение наряда №${(Data.getOrderById(s.editingId) || {}).number || ''}`);
  }

  function renderPicker() {
    const q = value('site-search').trim().toLowerCase();
    const district = value('site-district');
    const sites = Data.getSites().filter(x => (x.active !== false || s.route.includes(x.id)) && (!district || x.district === district) && (!q || `${x.name} ${x.address}`.toLowerCase().includes(q)));
    set('site-pick-list', sites.length ? sites.map(x => html`<label class="check">
      <input type="checkbox" value="${x.id}" data-site-pick ${s.route.includes(x.id) ? 'checked' : ''}>
      <span class="stop-info"><b>${x.name}</b><span>${x.district}</span></span></label>`) : UI.empty('pin', 'Нет площадок'));
  }

  function toggleSite(id, on) {
    s.route = s.route.filter(x => x !== id);
    if (on) s.route.push(id);
    renderRoute();
  }

  // Все площадки по графику на дату наряда, ещё не включённые в другие наряды
  function addDue() {
    const day = value('order-date') || localDate();
    const district = value('site-district');
    const waste = value('order-waste');
    if (!waste && new Set(Sites.dueStreams(day).map(c => c.wasteTypeId)).size > 1) { UI.toast('В этот день вывозят разные отходы: сначала выберите тип', 'warn'); return; }
    const covered2 = Sites.coveredIds(day, waste);
    const add = Sites.dueSites(day, waste).filter(x => (!district || x.district === district) && !covered2.has(x.id) && !s.route.includes(x.id));
    if (!add.length) { UI.toast('По графику на эту дату добавить нечего', 'warn'); return; }
    if (!waste) $('order-waste').value = (Sites.dueStreams(day)[0] || {}).wasteTypeId || '';
    s.route.push(...add.map(x => x.id));
    renderPicker();
    renderRoute();
    UI.toast(`Добавлено по графику: ${add.length}`, 'ok');
  }

  function routeLength(ids) {
    const pts = ids.map(id => Data.getSiteById(id));
    return pts.slice(1).reduce((sum, p, i) => sum + UI.distance(pts[i], p), 0);
  }

  function renderRoute() {
    set('route-list', s.route.length ? html`<ol class="stops">${s.route.map((id, i) => {
      const x = Data.getSiteById(id);
      const btn = (name, label, dir, off) => html`<button type="button" class="icon-btn" data-action="${name}" data-id="${id}" data-dir="${dir}" title="${label}" aria-label="${label}" ${off ? 'disabled' : ''}>${icon(dir === '-1' ? 'up' : dir === '1' ? 'down' : 'close')}</button>`;
      return html`<li class="route-row"><div class="stop tone-info"><span class="stop-num">${i + 1}</span><span class="stop-info"><b>${x.name}</b><span>${x.district}</span></span>
        <span class="stop-tools">${btn('moveSite', 'Выше', '-1', i === 0)}${btn('moveSite', 'Ниже', '1', i === s.route.length - 1)}${btn('removeSite', 'Убрать', '0')}</span></div></li>`;
    })}</ol>` : UI.empty('route', 'Маршрут пуст', 'Отметьте площадки в списке.'));
    $('route-distance').textContent = s.route.length > 1 ? `Площадок: ${s.route.length}. Длина по прямой: ${UI.meters(routeLength(s.route))}.` : '';
  }

  function moveSite({ id, dir }) {
    const i = s.route.indexOf(id);
    const j = i + Number(dir);
    if (i < 0 || j < 0 || j >= s.route.length) return;
    [s.route[i], s.route[j]] = [s.route[j], s.route[i]];
    renderRoute();
  }
  function removeSite({ id }) { toggleSite(id, false); renderPicker(); }

  // «Ближайший следующий», начиная от выбранной машины или первой площадки
  function optimizeRoute() {
    if (s.route.length < 3) { UI.toast('Нужно хотя бы три площадки', 'warn'); return; }
    const rest = s.route.map(id => Data.getSiteById(id));
    const vehicle = Data.getVehicleById(value('order-vehicle'));
    let from = vehicle && Number.isFinite(vehicle.lat) ? vehicle : rest[0];
    const result = [];
    while (rest.length) {
      let best = 0;
      rest.forEach((p, i) => { if (UI.distance(from, p) < UI.distance(from, rest[best])) best = i; });
      [from] = rest.splice(best, 1);
      result.push(from.id);
    }
    s.route = result;
    renderRoute();
    UI.toast('Порядок объезда обновлён', 'ok');
  }

  function fillForm(order, editingId) {
    s.editingId = editingId;
    s.route = order.sites.filter(id => Data.getSiteById(id));
    fillSelects();
    $('order-date').value = editingId ? order.date : localDate();
    $('order-driver').value = order.driverId;
    $('order-vehicle').value = order.vehicleId;
    $('order-notes').value = order.notes || '';
    $('order-waste').value = order.wasteTypeId || '';
  }

  function resetOrderForm() {
    s.route = [];
    s.editingId = null;
    $('order-form').reset();
    $('order-date').value = localDate();
    if (App.view() === 'disp-create') App.go('disp-create');
  }

  function linkDriverVehicle() {
    const vehicle = Data.getVehicleByDriver(value('order-driver'));
    if (vehicle) $('order-vehicle').value = vehicle.id;
  }

  let saving = false;
  async function submitOrder() {
    if (saving) return;
    const date = value('order-date');
    const driverId = value('order-driver');
    const vehicleId = value('order-vehicle');
    const sites = [...s.route];
    if (!date || !driverId || !vehicleId || !sites.length) { UI.toast('Укажите дату, водителя, машину и площадки', 'warn'); return; }
    // район наряда — самый частый среди площадок
    const count = {};
    sites.forEach(id => { const d = Data.getSiteById(id).district; count[d] = (count[d] || 0) + 1; });
    const district = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const wasteTypeId = value('order-waste') || null;
    const car = Data.getVehicleById(vehicleId);
    if (wasteTypeId && car && !Waste.accepts(car.wasteTypes, wasteTypeId)) { UI.toast(`Машина ${car.number} не возит «${Waste.typeName(wasteTypeId)}»`, 'warn'); return; }
    const fields = { date, district, driverId, vehicleId, sites, wasteTypeId, notes: value('order-notes').trim() };
    let order;
    if (s.editingId) {
      order = Data.getOrderById(s.editingId);
      if (!order || order.status !== 'pending') { UI.toast('Наряд уже начат или удалён', 'warn'); return; }
      Data.updateOrder(order.id, order.plannedKm != null ? { ...fields, plannedKm: null, plannedMinutes: null } : fields);
      Data.replaceVisits(order.id, sites, vehicleId);
    } else {
      saving = true;
      try { order = await Data.createOrder({ ...fields, status: 'pending', createdBy: App.user().id }); }
      catch (e) { return; } // сообщение уже показано, форма остаётся заполненной
      finally { saving = false; }
      if (!App.user()) return;
      Data.replaceVisits(order.id, sites, vehicleId);
    }
    UI.toast(`Наряд №${order.number} ${s.editingId ? 'изменён' : 'создан'}`, 'ok');
    resetOrderForm();
    App.go('disp-orders');
  }

  // ─── Нарушения ────────────────────────────────────────────
  function renderViolations() {
    if (!$('viol-type').options.length) set('viol-type', options(Object.entries(UI.VIOLATIONS), 'Все типы'));
    const keep = value('viol-driver');
    set('viol-driver', options(Data.getDrivers().map(d => [d.id, d.name]), 'Все водители'));
    $('viol-driver').value = keep;
    const [state, type, driverId] = ['viol-state', 'viol-type', 'viol-driver'].map(value);
    const list = Data.getViolations().filter(v =>
      (!state || (state === 'done') === Boolean(v.resolvedAt)) && (!type || v.type === type) && (!driverId || v.driverId === driverId)
    ).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    set('violations-list', list.length ? list.map(v => {
      const site = Data.getSiteById(v.siteId);
      const driver = Data.getUserById(v.driverId);
      const order = Data.getOrderById(v.orderId);
      return html`<article class="violation tone-${v.resolvedAt ? 'ok' : 'bad'}"><div>
          <b>${UI.VIOLATIONS[v.type] || v.type}</b>
          <p class="muted small">${site ? site.name : 'Площадка удалена'} · ${driver ? driver.name : '—'} · ${UI.dateTime(v.timestamp)}${order && ` · наряд №${order.number}`}</p>
          <p>${v.description}</p>
          ${v.resolvedAt && html`<p class="muted small">Отработано ${UI.dateTime(v.resolvedAt)}: ${v.resolution}</p>`}
        </div>${!v.resolvedAt && html`<button class="btn btn-ghost btn-sm" data-action="resolveViolation" data-id="${v.id}">Отработать</button>`}</article>`;
    }) : UI.empty('check', 'Нарушений нет'));
  }

  function resolveViolation({ id }) {
    UI.modal({
      title: 'Отработка нарушения',
      body: html`<label class="field"><span>Что сделано</span><textarea id="resolution" rows="3"></textarea></label>`,
      actions: [{ label: 'Отмена' }, {
        label: 'Сохранить', kind: 'btn-accent', run: () => {
          const text = $('resolution').value.trim();
          if (!text) { UI.toast('Напишите, что сделано', 'warn'); return false; }
          Data.updateViolation(id, { resolvedAt: new Date().toISOString(), resolvedBy: App.user().id, resolution: text });
          App.refresh();
        }
      }]
    });
  }

  // ─── GPS ──────────────────────────────────────────────────
  function collectSignals() {
    Data.getVehicles().forEach(v => {
      if (!v.lastGpsAt || s.seen[v.id] === v.lastGpsAt) return;
      s.seen[v.id] = v.lastGpsAt;
      s.log.unshift(`${UI.clock(v.lastGpsAt)} · ${v.number} · ${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}${v.speed > 0 ? ` · ${v.speed} км/ч` : ''}`);
    });
    s.log.length = Math.min(s.log.length, 100);
  }

  function renderGps() {
    collectSignals();
    $('gps-diag-updated').textContent = `Обновлено ${UI.clock()}`;
    const vehicles = Data.getVehicles();
    set('gps-diag-table', vehicles.length ? html`<table><thead><tr><th>Машина</th><th>Водитель</th><th>Связь</th><th>Последний сигнал</th><th>Скорость</th><th>Координаты</th></tr></thead><tbody>
      ${vehicles.map(v => {
        const g = UI.gpsState(v.lastGpsAt);
        const d = Data.getUserById(v.driverId);
        return html`<tr><td>${UI.plate(v.number)}<div class="muted small">${v.model}</div></td><td>${d ? d.name : '—'}</td><td>${UI.badge(g.label, g.tone)}</td>
          <td class="num">${v.lastGpsAt ? UI.clock(v.lastGpsAt) : '—'}<div class="muted small">${g.age}</div></td><td class="num">${v.speed || 0} км/ч</td>
          <td class="num">${Number.isFinite(v.lat) ? `${v.lat.toFixed(4)}, ${v.lng.toFixed(4)}` : '—'}</td></tr>`;
      })}</tbody></table>` : UI.empty('truck', 'Нет техники'));
    set('gps-event-log', s.log.length ? s.log.map(line => html`<div>${line}</div>`) : UI.empty('signal', 'Сигналов пока нет'));
  }
  function clearGpsLog() { s.log = []; renderGps(); }

  function focusVehicle({ id }) { s.fleet.focus(id); }

  function leave() {
    if (s.fleet) s.fleet.destroy();
    s = blank();
    $('order-form').reset();
    ['orders-search', 'orders-status', 'orders-date', 'site-search', 'site-district', 'viol-driver', 'viol-type'].forEach(id => { $(id).value = ''; });
  }

  function init() {
    $('order-form').addEventListener('submit', e => { e.preventDefault(); submitOrder(); });
    $('order-driver').addEventListener('change', linkDriverVehicle);
    $('site-search').addEventListener('input', renderPicker);
    $('site-district').addEventListener('change', renderPicker);
    $('site-pick-list').addEventListener('change', e => { if (e.target.matches('[data-site-pick]')) toggleSite(e.target.value, e.target.checked); });
    $('orders-search').addEventListener('input', renderOrders);
    ['orders-status', 'orders-date'].forEach(id => $(id).addEventListener('change', renderOrders));
    ['viol-state', 'viol-type', 'viol-driver'].forEach(id => $(id).addEventListener('change', renderViolations));
  }

  const views = {
    'disp-map': { label: 'Карта', title: 'Оперативная карта', icon: 'map', render: renderMap, every: 4 },
    'disp-orders': { label: 'Наряды', title: 'Наряды', icon: 'list', render: renderOrders },
    'disp-create': { label: 'Создать', title: 'Новый наряд', icon: 'plus', render: renderForm, keepOnSync: true },
    'disp-violations': { label: 'Нарушения', title: 'Нарушения', icon: 'alert', render: renderViolations, badge: () => Data.getViolations().filter(v => !v.resolvedAt).length },
    'disp-gps': { label: 'GPS', title: 'GPS-мониторинг', icon: 'signal', render: renderGps, every: 1 }
  };
  const actions = { openOrder, openPhotos, resetOrderFilters, resetOrderForm, optimizeRoute, addDue, moveSite, removeSite, resolveViolation, clearGpsLog, focusVehicle };

  return { views, actions, init, leave, orderCard, stopRow };
})();
