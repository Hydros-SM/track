'use strict';

const Driver = (() => {
  const { html, set, $, icon } = UI;
  const blank = () => ({ user: null, orderId: null, siteId: null, pos: null, watchId: null, map: null, layer: null, fitted: null, track: [], known: new Set(), nearby: new Set() });
  let s = blank();

  const SKIP_REASONS = ['Нет подъезда к площадке', 'Контейнеры пусты', 'Поломка техники', 'Ремонт дороги', 'Другая причина'];

  const myOrders = () => {
    const rank = { in_progress: 0, pending: 1, completed: 2 };
    return Data.getOrdersByDriver(s.user.id).sort((a, b) => rank[a.status] - rank[b.status] || b.date.localeCompare(a.date));
  };
  const ordered = order => {
    const visits = Data.getVisitsByOrder(order.id);
    return order.sites.map(id => visits.find(v => v.siteId === id)).filter(Boolean);
  };
  const currentVisit = () => s.orderId && s.siteId ? Data.getVisit(s.orderId, s.siteId) : null;
  const nextVisit = list => list.find(v => v.status === 'in_progress') || list.find(v => v.status === 'pending');

  function enter(user) {
    s = blank();
    s.user = user;
    myOrders().forEach(o => s.known.add(o.id));
    const active = myOrders().find(o => o.status === 'in_progress');
    if (active) open(active.id);
    $('gps-pill').hidden = false;
    startGPS();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  }

  function leave() {
    if (s.watchId !== null) navigator.geolocation.clearWatch(s.watchId);
    if (s.map) s.map.remove();
    $('gps-pill').hidden = true;
    s = blank();
  }

  function open(orderId) {
    const order = Data.getOrderById(orderId);
    if (!order) return;
    if (s.orderId !== orderId) s.track = [];
    s.orderId = orderId;
    const next = nextVisit(ordered(order));
    s.siteId = next ? next.siteId : null;
  }

  // ─── Список нарядов ───────────────────────────────────────
  function renderOrders() {
    const orders = myOrders();
    set('driver-orders-list', orders.length
      ? orders.map(o => Dispatcher.orderCard(o, 'selectOrder'))
      : UI.empty('list', 'Нарядов пока нет', 'Новые задания появятся здесь.'));
  }

  async function selectOrder({ id }) {
    const order = Data.getOrderById(id);
    if (!order) return;
    if (order.status === 'pending') {
      const ok = await UI.confirm(`Начать наряд №${order.number}?`, `${order.district} район, площадок: ${order.sites.length}.`, 'Начать');
      if (!ok || !s.user || !await exclusive(() => Data.startOrder(id))) return;
      UI.toast('Наряд начат', 'ok');
    }
    open(id);
    App.go('driver-active');
  }

  // Не даёт отправить второе действие, пока выполняется первое
  async function exclusive(task) {
    if (s.busy) return false;
    const session = s;
    session.busy = true;
    try { return await task() && session === s; }
    finally { session.busy = false; }
  }

  // ─── Активный наряд ───────────────────────────────────────
  function renderActive() {
    const order = s.orderId && Data.getOrderById(s.orderId);
    $('driver-active-content').hidden = !order;
    set('driver-no-active', order ? '' : UI.empty('play', 'Нет активного наряда', 'Выберите задание в разделе «Наряды».'));
    if (!order) return;

    const list = ordered(order);
    const visit = currentVisit();
    const site = s.siteId && Data.getSiteById(s.siteId);
    const done = list.filter(v => v.status === 'completed').length;
    const skipped = list.filter(v => v.status === 'skipped').length;
    const total = Math.max(list.length, 1);
    const isOpen = visit && (visit.status === 'pending' || visit.status === 'in_progress');
    const title = site ? site.name : s.siteId ? 'Площадка удалена' : 'Все площадки обслужены';

    set('driver-hero', html`
      <div class="hero-meta"><span>Наряд №${order.number} · ${order.district}</span><span>${done + skipped} из ${list.length}</span></div>
      <h2 id="active-site-name">${title}</h2>
      ${order.wasteTypeId && html`<p>${Waste.typeTag(order.wasteTypeId)} ${site && Sites.containers(site, order.wasteTypeId)}</p>`}
      <p class="muted">${site ? site.address : ''} <b id="active-distance"></b></p>
      <div class="progress"><i style="width:${done / total * 100}%"></i><i class="skip" style="width:${skipped / total * 100}%"></i></div>
      ${order.notes && html`<p class="muted small" style="margin-bottom:14px">${order.notes}</p>`}
      ${s.siteId && html`<div class="hero-actions">
        <button class="btn btn-accent" id="btn-arrive" data-action="arrive" ${visit && visit.status === 'pending' ? '' : 'disabled'}>${icon('pin')}Прибыл</button>
        <button class="btn btn-ok" id="btn-complete-site" data-action="completeSite" ${visit && visit.status === 'in_progress' ? '' : 'disabled'}>${icon('check')}Выполнено</button>
        ${site ? html`<a class="btn btn-ghost" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${site.lat},${site.lng}">${icon('nav')}Навигатор</a>` : html`<span></span>`}
        <button class="btn btn-ghost" id="btn-skip-site" data-action="skipSite" ${isOpen ? '' : 'disabled'}>Пропустить</button>
      </div>`}`);

    renderPhoto('before', visit && visit.photoBefore, !visit);
    renderPhoto('after', visit && visit.photoAfter, !visit);

    set('driver-route', html`<div class="card-head"><h2>Маршрут</h2>${UI.statusBadge(order.status)}</div>
      <ol class="stops">${order.sites.map((id, i) => {
        const st = Data.getSiteById(id);
        const v = list.find(x => x.siteId === id);
        return Dispatcher.stopRow(i, st, v, { action: 'selectSite', id, current: id === s.siteId, waste: order.wasteTypeId });
      })}</ol>`);
    updateDistance();
  }

  // Поля выбора файла не пересоздаются: обновление не прервёт съёмку
  function renderPhoto(type, src, disabled) {
    const slot = $(`slot-${type}`);
    const img = slot.querySelector('img');
    img.hidden = !src;
    if (!src) { img.dataset.photoPath = ''; img.removeAttribute('src'); }
    else if (img.dataset.photoPath !== src) {
      img.dataset.photoPath = src;
      Data.photoUrl(src).then(url => { if (img.dataset.photoPath === src) img.src = url; });
    }
    slot.querySelector('input').disabled = disabled;
  }

  function updateDistance() {
    const el = $('active-distance');
    const site = s.siteId && Data.getSiteById(s.siteId);
    if (el) el.textContent = s.pos && site ? `· ${UI.meters(UI.distance(s.pos, site))}` : '';
  }

  function selectSite({ id }) {
    const v = Data.getVisit(s.orderId, id);
    if (!v || v.status === 'completed' || v.status === 'skipped') return;
    s.siteId = id;
    renderActive();
  }

  async function arrive() {
    const visit = currentVisit();
    if (!visit || visit.status !== 'pending') return;
    const site = Data.getSiteById(visit.siteId);
    const dist = s.pos && site ? Math.round(UI.distance(s.pos, site)) : null;
    if (!s.pos) {
      if (!await UI.confirm('GPS недоступен', 'Прибытие будет записано без координат.', 'Записать')) return;
    } else if (site && dist > site.geofenceRadius) {
      if (!await UI.confirm('Вы далеко от площадки', `До неё ${UI.meters(dist)} при радиусе ${site.geofenceRadius} м. Расстояние будет сохранено в отчёте.`, 'Всё равно отметить')) return;
    }
    if (!s.user || !await exclusive(() => Data.arrive(visit.id, s.pos, dist))) return;
    UI.toast('Прибытие записано', 'ok');
    renderActive();
  }

  // После закрытия визита выбирает начатую, затем новую площадку
  function showNext() {
    const next = nextVisit(ordered(Data.getOrderById(s.orderId)));
    s.siteId = next ? next.siteId : null;
    renderActive();
    return !next;
  }

  async function completeSite() {
    const visit = currentVisit();
    if (!visit || visit.status !== 'in_progress') return;
    if (!visit.photoAfter) { UI.toast('Добавьте фото после уборки', 'warn'); return; }
    if (!await exclusive(() => Data.completeVisit(visit.id))) return;
    UI.toast(showNext() ? 'Наряд полностью выполнен' : 'Площадка выполнена', 'ok');
  }

  function skipSite() {
    const visit = currentVisit();
    if (!visit) return;
    UI.modal({
      title: 'Пропуск площадки',
      body: html`<p class="muted">Пропуск будет записан как нарушение.</p>
        ${SKIP_REASONS.map(r => html`<label class="check"><input type="radio" name="skip-reason" value="${r}">${r}</label>`)}
        <label class="field"><span>Комментарий</span><textarea id="skip-comment" rows="2"></textarea></label>`,
      actions: [{ label: 'Отмена' }, {
        label: 'Пропустить', kind: 'btn-danger', run: () => {
          const reason = document.querySelector('input[name="skip-reason"]:checked');
          const comment = $('skip-comment').value.trim();
          if (!reason) { UI.toast('Выберите причину', 'warn'); return false; }
          if (reason.value === 'Другая причина' && !comment) { UI.toast('Опишите причину', 'warn'); return false; }
          const text = comment ? `${reason.value}. ${comment}` : reason.value;
          exclusive(() => Data.skipVisit(visit.id, text)).then(ok => {
            if (!ok) return;
            UI.toast('Площадка пропущена', 'warn');
            showNext();
          });
        }
      }]
    });
  }

  function handlePhoto(type, input) {
    const file = input.files && input.files[0];
    const visit = currentVisit();
    input.value = '';
    if (!file) return;
    if (!visit) { UI.toast('Сначала выберите площадку', 'warn'); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); UI.toast('Не удалось прочитать фото', 'bad'); };
    img.onload = async () => {
      const scale = Math.min(1, 900 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      UI.toast('Загрузка фото…');
      const saved = await Data.setPhoto(visit, type, canvas.toDataURL('image/jpeg', 0.55));
      if (saved) UI.toast('Фото сохранено', 'ok');
      if (s.user) renderActive();
    };
    img.src = url;
  }

  // ─── GPS ──────────────────────────────────────────────────
  function gpsPill(text, t) {
    const el = $('gps-pill');
    el.textContent = text;
    el.className = `pill tone-${t}`;
  }

  function startGPS() {
    gpsPill('GPS: поиск', 'idle');
    if (!navigator.geolocation) { gpsPill('GPS не поддерживается', 'bad'); return; }
    s.watchId = navigator.geolocation.watchPosition(onPosition, () => {
      if (sbEnabled) { // в облачном режиме координаты не выдумываем
        s.pos = null;
        gpsPill('GPS недоступен', 'bad');
      } else {
        s.pos = { lat: 52.9578 + (Math.random() - .5) * .002, lng: 63.1283 + (Math.random() - .5) * .002 };
        gpsPill('GPS: симуляция (демо)', 'warn');
      }
      updateDistance();
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  }

  function onPosition({ coords }) {
    s.pos = { lat: coords.latitude, lng: coords.longitude };
    const speed = coords.speed != null ? Math.round(coords.speed * 3.6) : 0;
    gpsPill(`GPS ±${Math.round(coords.accuracy)} м${speed > 0 ? ` · ${speed} км/ч` : ''}`, 'ok');
    if (s.orderId) s.track.push([s.pos.lat, s.pos.lng]);
    const vehicle = Data.getVehicleByDriver(s.user.id) || Data.getVehicleById(s.user.vehicleId);
    if (vehicle) Data.reportPosition(vehicle.id, s.pos, speed);
    updateDistance();
    if (App.view() === 'driver-map') renderMap();
    // подсказка о прибытии — один раз на площадку
    const visit = currentVisit();
    const site = visit && Data.getSiteById(visit.siteId);
    if (site && visit.status === 'pending' && !s.nearby.has(visit.id) && UI.distance(s.pos, site) <= site.geofenceRadius) {
      s.nearby.add(visit.id);
      UI.toast(`Вы у площадки: ${site.name}`, 'ok', 4000);
    }
  }

  function renderMap() {
    if (!s.map) { s.map = Maps.create('driver-route-map'); s.layer = L.layerGroup().addTo(s.map); }
    s.map.invalidateSize();
    s.layer.clearLayers();
    const order = s.orderId && Data.getOrderById(s.orderId);
    const coords = [];
    if (order) order.sites.forEach((id, i) => {
      const site = Data.getSiteById(id);
      if (!site) return;
      const v = Data.getVisit(order.id, id);
      const c = Maps.color(UI.tone(v ? v.status : 'pending'));
      L.circle([site.lat, site.lng], { radius: site.geofenceRadius, color: c, fillOpacity: .18, weight: 2 }).addTo(s.layer);
      L.circleMarker([site.lat, site.lng], { radius: 10, color: '#fff', weight: 2, fillColor: c, fillOpacity: 1 })
        .bindTooltip(Maps.toHtml(html`${i + 1}. ${site.name}`)).addTo(s.layer);
      coords.push([site.lat, site.lng]);
    });
    if (coords.length > 1) L.polyline(coords, { color: Maps.color('info'), weight: 3, dashArray: '8 6' }).addTo(s.layer);
    if (s.track.length > 1) L.polyline(s.track, { color: Maps.color('accent'), weight: 4 }).addTo(s.layer);
    if (s.pos) L.marker([s.pos.lat, s.pos.lng], { icon: L.divIcon({ html: '<div class="truck-tag tone-ok">Вы здесь</div>', className: '', iconSize: [0, 0] }) }).addTo(s.layer);
    if (coords.length && s.fitted !== s.orderId) { s.map.fitBounds(coords, { padding: [40, 40] }); s.fitted = s.orderId; }
  }

  function notifyNew() {
    myOrders().forEach(o => {
      if (s.known.has(o.id)) return;
      s.known.add(o.id);
      if (o.status !== 'pending') return;
      UI.toast(`Новый наряд №${o.number} · ${o.district}`, 'ok', 6000);
      if ('Notification' in window && Notification.permission === 'granted') new Notification('Новый наряд', { body: `№${o.number} · ${o.district} район` });
    });
  }

  const views = {
    'driver-orders': { label: 'Наряды', title: 'Мои наряды', icon: 'list', render: renderOrders },
    'driver-active': { label: 'Активный', title: 'Активный наряд', icon: 'play', render: renderActive },
    'driver-map': { label: 'Карта', title: 'Карта маршрута', icon: 'map', render: renderMap }
  };
  const actions = { selectOrder, selectSite, arrive, completeSite, skipSite };

  return { views, actions, enter, leave, handlePhoto, onSync: () => s.user && notifyNew() };
})();
