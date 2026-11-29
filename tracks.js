'use strict';

// Треки машин: маршрут по времени, остановки, пробег, устройства GPS
const Tracks = (() => {
  const { html, set, $, icon } = UI;
  const SPEED_LIMIT = 60;   // км/ч
  const STOP_RADIUS = 60;   // м
  const STOP_MINUTES = 5;
  const blank = () => ({ map: null, layer: null, cursor: null, points: [], stops: [], key: '', request: 0 });
  let s = blank();

  const val = id => $(id).value;
  const option = (value, label, selected) => html`<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`;
  const duration = ms => {
    const m = Math.round(ms / 60000);
    return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`;
  };

  // ─── Расчёт по точкам ─────────────────────────────────────
  // Чистая функция: points отсортированы по времени, t — миллисекунды
  function analyse(points) {
    const result = { meters: 0, moving: 0, stopped: 0, maxSpeed: 0, speeding: 0, gaps: 0, stops: [], segments: [] };
    let segment = [];
    let anchor = 0;
    let fast = false;
    const closeStop = end => {
      const a = points[anchor];
      const ms = points[end].t - a.t;
      if (ms >= STOP_MINUTES * 60000) { result.stops.push({ lat: a.lat, lng: a.lng, from: a.t, to: points[end].t }); result.stopped += ms; }
    };
    points.forEach((p, i) => {
      result.maxSpeed = Math.max(result.maxSpeed, p.speed || 0);
      if (p.speed > SPEED_LIMIT && !fast) result.speeding++;
      fast = p.speed > SPEED_LIMIT;
      if (!i) { segment.push(p); return; }
      const prev = points[i - 1];
      const meters = UI.distance(prev, p);
      const ms = p.t - prev.t;
      const jump = ms > 0 && meters / (ms / 1000) > 42; // больше 150 км/ч — сбой GPS
      const lost = ms > 5 * 60000 && meters > 300;
      if (UI.distance(points[anchor], p) > STOP_RADIUS) { closeStop(i - 1); anchor = i; }
      if (lost) { result.gaps++; result.segments.push(segment); segment = []; }
      if (!jump) {
        segment.push(p);
        // дрожание координат на месте в пробег не входит
        if (meters > 12 || p.speed > 3) { result.meters += meters; if (!lost) result.moving += ms; }
      }
    });
    if (points.length) closeStop(points.length - 1);
    result.segments.push(segment);
    return result;
  }

  // Литры: пробег по норме плюс работа с контейнерами; зимой — с надбавкой
  function fuel(vehicle, meters, containers, day) {
    if (!vehicle || vehicle.fuelPer100 == null) return null;
    const winter = [11, 12, 1, 2, 3].includes(Number(day.slice(5, 7))) ? 1 + (vehicle.winterPercent || 0) / 100 : 1;
    return (meters / 100000 * vehicle.fuelPer100 + containers * (vehicle.fuelPerLift || 0)) * winter;
  }
  function containersServed(vehicleId, day) {
    const orders = new Map(Data.getOrders().filter(o => o.vehicleId === vehicleId && o.date === day).map(o => [o.id, o]));
    return Data.getVisits().filter(v => orders.has(v.orderId) && v.status === 'completed').reduce((sum, v) =>
      sum + Data.getStreamsBySite(v.siteId).filter(c => !orders.get(v.orderId).wasteTypeId || c.wasteTypeId === orders.get(v.orderId).wasteTypeId).reduce((n, c) => n + c.count, 0), 0);
  }
  const placeName = stop => {
    const dump = Data.getDumpsites().find(d => UI.distance(d, stop) <= d.radius);
    if (dump) return `Выгрузка: ${dump.name}`;
    const site = Data.getSites().find(x => UI.distance(x, stop) <= Math.max(x.geofenceRadius, STOP_RADIUS));
    return site ? site.name : 'Вне площадок';
  };

  // ─── Раздел ───────────────────────────────────────────────
  function render() {
    const vehicles = Data.getVehicles();
    const keep = val('track-vehicle') || (vehicles[0] || {}).id;
    set('track-vehicle', vehicles.map(v => option(v.id, `${v.number} · ${v.model}`, keep)));
    if (!val('track-date')) $('track-date').value = localDate();
    if (!s.map) { s.map = Maps.create('tracks-map', 13); s.layer = L.layerGroup().addTo(s.map); }
    s.map.invalidateSize();
    renderDevices();
    const key = ['track-vehicle', 'track-date', 'track-from', 'track-to'].map(val).join('|');
    if (key !== s.key) load(key);
  }

  async function load(key = ['track-vehicle', 'track-date', 'track-from', 'track-to'].map(val).join('|')) {
    s.key = key;
    const [vehicleId, day, from, to] = key.split('|');
    const request = ++s.request;
    const session = s;
    if (!vehicleId || !day) { draw([], vehicleId, day); return; }
    const start = new Date(`${day}T${from || '00:00'}:00`);
    const end = new Date(`${day}T${to || '23:59'}:59`);
    if (!(start < end)) { UI.toast('Время «с» должно быть раньше времени «по»', 'warn'); return; }
    $('track-status').textContent = 'Загрузка…';
    try {
      const points = await Data.getTrack(vehicleId, start.toISOString(), end.toISOString());
      if (session !== s || request !== s.request) return;
      draw(points.map(p => ({ ...p, t: Date.parse(p.at) })).sort((a, b) => a.t - b.t), vehicleId, day);
    } catch (e) {
      if (session !== s || request !== s.request) return;
      s.key = '';
      $('track-status').textContent = 'Не удалось загрузить трек';
      console.warn('[tracks]', e);
    }
  }

  function draw(points, vehicleId, day) {
    s.points = points;
    s.layer.clearLayers();
    s.cursor = null;
    const a = analyse(points);
    s.stops = a.stops;
    $('track-status').textContent = points.length ? `Точек: ${points.length}` : 'За это время координат нет';
    const vehicle = Data.getVehicleById(vehicleId);
    const litres = points.length ? fuel(vehicle, a.meters, containersServed(vehicleId, day), day) : null;
    const kpi = (n, label, t) => html`<div class="kpi tone-${t}"><b>${n}</b><span>${label}</span></div>`;
    set('track-summary', [
      kpi(`${(a.meters / 1000).toFixed(1)} км`, 'пробег', 'info'),
      kpi(duration(a.moving), 'в движении', 'ok'),
      kpi(duration(a.stopped), `остановки (${a.stops.length})`, 'warn'),
      kpi(`${Math.round(a.maxSpeed)} км/ч`, `макс. скорость, превышений: ${a.speeding}`, a.speeding ? 'bad' : 'idle'),
      kpi(litres === null ? '—' : `≈ ${litres.toFixed(1)} л`, litres === null && points.length ? 'топливо: задайте норму машине' : 'топливо, расчётно', 'idle'),
      kpi(a.gaps, 'разрывов связи', a.gaps ? 'bad' : 'idle')
    ]);

    const player = $('track-player');
    player.max = Math.max(points.length - 1, 0);
    player.value = 0;
    player.disabled = points.length < 2;
    a.segments.filter(x => x.length > 1).forEach(x => L.polyline(x.map(p => [p.lat, p.lng]), { color: Maps.color('accent'), weight: 4, opacity: .85 }).addTo(s.layer));
    a.stops.forEach((stop, i) => L.circleMarker([stop.lat, stop.lng], { radius: 9, color: '#fff', weight: 2, fillColor: Maps.color('warn'), fillOpacity: 1 })
      .bindTooltip(Maps.toHtml(html`<b>${i + 1}. ${placeName(stop)}</b><br>${UI.time(new Date(stop.from).toISOString())}–${UI.time(new Date(stop.to).toISOString())}`)).addTo(s.layer));
    Data.getDumpsites().forEach(d => L.circle([d.lat, d.lng], { radius: d.radius, color: Maps.color('info'), fillOpacity: .1 }).bindTooltip(Maps.toHtml(html`${d.name}`)).addTo(s.layer));
    if (points.length) {
      s.map.fitBounds(points.map(p => [p.lat, p.lng]), { padding: [30, 30], maxZoom: 16 });
      movePlayer(0);
    } else $('track-moment').textContent = '—';

    set('track-stops', a.stops.length ? html`<table><thead><tr><th>№</th><th>Место</th><th>С</th><th>По</th><th>Длительность</th><th>От предыдущей</th></tr></thead><tbody>
      ${a.stops.map((stop, i) => {
        const prev = a.stops[i - 1];
        const leg = prev ? analyse(points.filter(p => p.t >= prev.to && p.t <= stop.from)) : null;
        const used = leg && fuel(vehicle, leg.meters, 0, day);
        return html`<tr><td class="num">${i + 1}</td><td><button class="btn btn-ghost btn-sm" data-action="showStop" data-index="${i}">${placeName(stop)}</button></td>
          <td class="num">${UI.time(new Date(stop.from).toISOString())}</td><td class="num">${UI.time(new Date(stop.to).toISOString())}</td><td>${duration(stop.to - stop.from)}</td>
          <td class="small">${leg ? `${(leg.meters / 1000).toFixed(1)} км за ${duration(stop.from - prev.to)}${used === null ? '' : `, ≈ ${used.toFixed(1)} л`}` : '—'}</td></tr>`;
      })}</tbody></table>` : UI.empty('pin', 'Остановок нет', `Остановкой считается стоянка от ${STOP_MINUTES} минут.`));
  }

  function movePlayer(index) {
    const p = s.points[index];
    if (!p) return;
    $('track-moment').textContent = `${UI.clock(p.at)} · ${Math.round(p.speed || 0)} км/ч`;
    if (!s.cursor) {
      s.cursor = L.circleMarker([p.lat, p.lng], { radius: 11, color: '#fff', weight: 3, fillColor: Maps.color('info'), fillOpacity: 1 }).addTo(s.layer);
    } else s.cursor.setLatLng([p.lat, p.lng]);
  }

  function showStop({ index }) {
    const stop = s.stops[Number(index)];
    if (!stop) return;
    s.map.setView([stop.lat, stop.lng], 17);
    const i = s.points.findIndex(p => p.t >= stop.from);
    $('track-player').value = i;
    movePlayer(i);
    $('tracks-map').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ─── Устройства ───────────────────────────────────────────
  const canEdit = () => ['dispatcher', 'admin'].includes(App.user().role);
  function renderDevices() {
    $('gps-devices-card').hidden = !canEdit();
    if (!canEdit()) return;
    const shift = Data.getGpsSettings();
    if (document.activeElement !== $('shift-start')) $('shift-start').value = shift.shiftStart;
    if (document.activeElement !== $('shift-end')) $('shift-end').value = shift.shiftEnd;
    set('gps-devices', html`<table><thead><tr><th>Машина</th><th>Последний сигнал приложения</th><th>Состояние</th><th></th></tr></thead><tbody>
      ${Data.getVehicles().map(v => {
        const d = Data.getGpsDevices().find(x => x.id === v.id);
        return html`<tr><td>${UI.plate(v.number)}</td><td class="num">${d && d.lastSeenAt ? UI.dateTime(d.lastSeenAt) : '—'}</td>
          <td>${!d ? UI.badge('Не подключено', 'idle') : d.lastError ? html`${UI.badge('Ошибка формата', 'bad')}<div class="muted small">${d.lastError.slice(0, 200)}</div>` : d.lastSeenAt ? UI.badge('Передаёт', UI.gpsState(d.lastSeenAt).tone === 'bad' ? 'warn' : 'ok') : UI.badge('Ждём первый сигнал', 'warn')}</td>
          <td class="tools"><button class="btn btn-ghost btn-sm" data-action="connectDevice" data-id="${v.id}">${d ? 'Настройки телефона' : 'Подключить'}</button></td></tr>`;
      })}</tbody></table>`);
  }

  async function connectDevice({ id }, renew = false) {
    const vehicle = Data.getVehicleById(id);
    if (!vehicle) return;
    let token;
    try { token = await Data.createGpsToken(id, renew === true); }
    catch (e) { return; } // сообщение уже показано
    if (!App.user()) return;
    const url = sbEnabled ? `${SUPABASE_URL}/functions/v1/gps` : 'в демо-режиме приёма нет';
    UI.modal({
      title: `Телефон машины ${vehicle.number}`,
      body: html`<ol class="steps">
          <li>Установите приложение <b>Traccar Client</b> из Google Play.</li>
          <li>Идентификатор устройства:<input class="copy mono" readonly value="${token}"></li>
          <li>Адрес сервера (Server URL):<input class="copy mono" readonly value="${url}"></li>
          <li>Точность: <b>высшая</b>. Интервал: <b>10–15 секунд</b>. Включите <b>офлайн-буфер</b>.</li>
          <li>Разрешите геопозицию <b>«Всегда»</b> и отключите экономию батареи для приложения.</li>
          <li>Включите отслеживание в приложении.</li></ol>
        <p class="note small">Идентификатор — это пароль машины: не пересылайте его посторонним. Если он утёк, замените.</p>`,
      actions: [
        { label: 'Заменить идентификатор', kind: 'btn-danger', run: () => { connectDevice({ id }, true); return false; } },
        { label: 'Закрыть', kind: 'btn-accent', run: () => App.refresh() }
      ]
    });
  }

  function saveShift() {
    const shiftStart = val('shift-start');
    const shiftEnd = val('shift-end');
    if (!shiftStart || !shiftEnd) return;
    Data.setGpsSettings({ shiftStart, shiftEnd });
    UI.toast('Часы записи сохранены', 'ok');
  }

  function init() {
    ['track-vehicle', 'track-date', 'track-from', 'track-to'].forEach(id => $(id).addEventListener('change', () => load()));
    $('track-player').addEventListener('input', e => movePlayer(Number(e.target.value)));
    ['shift-start', 'shift-end'].forEach(id => $(id).addEventListener('change', saveShift));
  }

  function leave() {
    if (s.map) s.map.remove();
    s = blank();
    ['track-vehicle', 'track-date', 'track-from', 'track-to'].forEach(id => { $(id).value = ''; });
  }

  const views = { tracks: { label: 'Треки', title: 'Треки машин', icon: 'route', render } };
  const actions = { showStop, connectDevice, reloadTrack: () => load() };

  return { views, actions, init, leave, analyse, fuel };
})();
