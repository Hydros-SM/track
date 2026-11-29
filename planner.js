'use strict';

// Оптимизация маршрутов: кому и в каком порядке вывозить площадки
const Planner = (() => {
  const { html, set, $ } = UI;
  const PRIORITY = { fuel: 'Меньше топлива', time: 'Меньше времени', balance: 'Равная нагрузка водителей' };
  const DEFAULTS = { priority: 'fuel', shiftHours: 10, roadFactor: 1.3, speed: 25, serviceMinutes: 7, dumpMinutes: 15, fillShare: 0.8, auto: false };
  const ASSUMED_FUEL = 35;   // л/100 км, если норма машины не задана
  const DEFAULT_VOLUME = 1.1; // м³, если объём контейнера не указан в его названии

  const meters = (a, b) => {
    const rad = x => x * Math.PI / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
  };

  // ═══ Расчёт (чистые функции) ══════════════════════════════
  // Расстояние по дорогам пока оценивается: по прямой × коэффициент.
  // Подключая сервис маршрутов, заменить нужно только эту функцию.
  const roadKm = (a, b, settings) => meters(a, b) * settings.roadFactor / 1000;

  // Проезд машины по списку остановок: заезды на выгрузку при заполнении, возврат на стоянку
  function drive(car, stops, ctx) {
    const { settings, depot, dumps } = ctx;
    const capacity = car.bodyVolume ? car.bodyVolume * (car.compaction || 1) : Infinity;
    let position = depot || (Number.isFinite(car.lat) ? car : null) || stops[0];
    let km = 0, minutes = 0, load = 0, containers = 0, trips = 0;
    const legs = [];
    const move = to => {
      if (!position) { position = to; return; }
      const d = roadKm(position, to, settings);
      km += d;
      minutes += d / settings.speed * 60;
      position = to;
    };
    const unload = () => {
      if (!dumps.length) return;
      let best = dumps[0];
      dumps.forEach(d => { if (meters(position, d) < meters(position, best)) best = d; });
      move(best);
      minutes += settings.dumpMinutes;
      trips++;
      load = 0;
      legs.push({ dump: best });
    };
    stops.forEach(stop => {
      if (load > 0 && load + stop.demand > capacity) unload();
      move(stop);
      minutes += stop.minutes;
      load += stop.demand;
      containers += stop.containers;
      legs.push({ stop });
      // одна площадка больше кузова: несколько рейсов от неё
      while (load > capacity && dumps.length) {
        const rest = load - capacity;
        unload();
        move(stop);
        load = rest;
      }
    });
    if (load > 0) unload();
    if (depot) move(depot);
    const winter = ctx.winter ? 1 + (car.winterPercent || 0) / 100 : 1;
    const fuel = (km * (car.fuelPer100 ?? ASSUMED_FUEL) / 100 + containers * (car.fuelPerLift || 0)) * winter;
    return { km, minutes, fuel, trips, containers, legs };
  }

  // Что минимизируем при выборе места для площадки
  const score = (result, priority) => priority === 'time' ? result.minutes : priority === 'balance' ? result.minutes ** 2 / 600 + result.fuel * 0.01 : result.fuel + result.minutes * 0.001;

  function plan(stops, cars, ctx) {
    const { settings } = ctx;
    const routes = cars.map(car => ({ car, stops: [], used: (ctx.used && ctx.used[car.id]) || 0 }));
    const empty = { minutes: 0, km: 0, fuel: 0 };
    const value = (r, list) => list.length ? drive(r.car, list, ctx) : empty;
    const cost = (r, result) => score({ ...result, minutes: result.minutes + (settings.priority === 'balance' ? r.used : 0) }, settings.priority) -
      (settings.priority === 'balance' ? r.used ** 2 / 600 : 0);
    const fits = (r, result) => result.minutes + r.used <= settings.shiftHours * 60;

    // самое дешёвое место вставки среди всех машин
    function place(stop) {
      let best = null;
      routes.forEach(r => {
        const before = cost(r, value(r, r.stops));
        for (let i = 0; i <= r.stops.length; i++) {
          const list = [...r.stops.slice(0, i), stop, ...r.stops.slice(i)];
          const result = value(r, list);
          if (!fits(r, result)) continue;
          const delta = cost(r, result) - before;
          if (!best || delta < best.delta - 1e-9) best = { r, list, delta };
        }
      });
      return best;
    }

    const unassigned = [];
    const origin = ctx.depot || stops[0];
    // дальние площадки первыми: ближние проще пристроить по пути
    [...stops].sort((a, b) => meters(origin, b) - meters(origin, a)).forEach(stop => {
      const best = place(stop);
      if (best) best.r.stops = best.list;
      else unassigned.push({ stop, reason: cars.length ? 'не помещается в смену' : 'нет подходящей машины' });
    });

    // улучшения: перенос площадки и разворот участка маршрута
    for (let pass = 0; pass < 4; pass++) {
      let improved = false;
      routes.forEach(from => [...from.stops].forEach(stop => {
        const index = from.stops.indexOf(stop);
        if (index === -1) return;
        const without = from.stops.filter(x => x !== stop);
        const gain = cost(from, value(from, from.stops)) - cost(from, value(from, without));
        const saved = from.stops;
        from.stops = without;
        const best = place(stop);
        if (best && best.delta < gain - 1e-6) { best.r.stops = best.list; improved = true; }
        else from.stops = saved;
      }));
      routes.forEach(r => {
        let current = cost(r, value(r, r.stops));
        for (let i = 0; i < r.stops.length - 1; i++) {
          for (let j = i + 1; j < r.stops.length; j++) {
            const list = [...r.stops.slice(0, i), ...r.stops.slice(i, j + 1).reverse(), ...r.stops.slice(j + 1)];
            const result = value(r, list);
            if (fits(r, result) && cost(r, result) < current - 1e-6) { r.stops = list; current = cost(r, result); improved = true; }
          }
        }
      });
      if (!improved) break;
    }
    return { routes: routes.filter(r => r.stops.length).map(r => ({ car: r.car, stops: r.stops, ...drive(r.car, r.stops, ctx) })), unassigned };
  }

  // Для сравнения: участки по очереди, внутри — ближайшая следующая
  function simple(stops, cars, ctx) {
    const routes = [];
    const left = [...stops].sort((a, b) => a.district.localeCompare(b.district, 'ru'));
    let index = 0;
    cars.forEach(car => {
      const list = [];
      const limit = ctx.settings.shiftHours * 60 - ((ctx.used && ctx.used[car.id]) || 0);
      const perCar = Math.ceil(stops.length / cars.length);
      while (index < left.length && list.length < perCar) {
        const from = list.length ? list[list.length - 1] : ctx.depot || left[index];
        const district = left[index].district;
        let best = index;
        for (let i = index; i < left.length && left[i].district === district; i++) if (meters(from, left[i]) < meters(from, left[best])) best = i;
        [left[index], left[best]] = [left[best], left[index]];
        if (drive(car, [...list, left[index]], ctx).minutes > limit) break;
        list.push(left[index++]);
      }
      if (list.length) routes.push({ car, stops: list, ...drive(car, list, ctx) });
    });
    return { routes, unassigned: left.slice(index) };
  }

  const sum = routes => routes.reduce((t, r) => ({ km: t.km + r.km, minutes: t.minutes + r.minutes, fuel: t.fuel + r.fuel, trips: t.trips + r.trips, stops: t.stops + r.stops.length }),
    { km: 0, minutes: 0, fuel: 0, trips: 0, stops: 0 });

  // ═══ Обучение по накопленным данным ═══════════════════════
  const median = list => { const a = [...list].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  const containerVolume = kind => { const m = /(\d+(?:[.,]\d+)?)\s*м³/.exec(kind || ''); return m ? Number(m[1].replace(',', '.')) : DEFAULT_VOLUME; };

  function learn({ visits, orders, streams, trips, vehicles, track }, since) {
    const recent = new Map(orders.filter(o => o.date >= since).map(o => [o.id, o]));
    const result = { bySite: {}, serviceMinutes: null, speed: null, fillShare: null };
    const times = {};
    const all = [];
    let volume = 0;
    visits.forEach(v => {
      const o = recent.get(v.orderId);
      if (!o || v.status !== 'completed') return;
      const m = (Date.parse(v.completedAt) - Date.parse(v.arrivedAt)) / 60000;
      if (m >= 1 && m <= 60) { (times[v.siteId] = times[v.siteId] || []).push(m); all.push(m); }
      streams.filter(c => c.siteId === v.siteId && (!o.wasteTypeId || c.wasteTypeId === o.wasteTypeId)).forEach(c => { volume += c.count * containerVolume(c.kind); });
    });
    Object.entries(times).forEach(([id, list]) => { if (list.length >= 3) result.bySite[id] = median(list); });
    if (all.length >= 10) result.serviceMinutes = median(all);
    const moving = track.reduce((n, d) => n + d.moving, 0);
    const distance = track.reduce((n, d) => n + d.meters, 0);
    const speed = moving ? distance / moving * 3.6 : 0;
    if (moving >= 2 * 3600 && speed >= 5 && speed <= 60) result.speed = speed;
    const loads = trips.filter(t => t.status === 'confirmed' && t.volume != null && t.arrivedAt.slice(0, 10) >= since);
    if (loads.length >= 10 && volume > 0) {
      const compacted = loads.reduce((n, t) => n + Number(t.volume) * ((vehicles.find(v => v.id === t.vehicleId) || {}).compaction || 1), 0);
      const share = compacted / volume;
      if (share >= 0.2 && share <= 1.2) result.fillShare = share;
    }
    return result;
  }

  // ═══ Подготовка задачи из данных платформы ════════════════
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };
  const blank = () => ({ day: '', result: null, learned: null, off: new Set(), busy: false, map: null, layer: null, depotMap: null });
  let s = blank();

  const settings = () => ({ ...DEFAULTS, ...Data.getPlannerSettings() });

  async function loadLearned() {
    let track = [];
    try { track = await Data.trackStats(daysAgo(30), localDate()); }
    catch (e) { console.warn('[planner] track', e); }
    return learn({ visits: Data.getVisits(), orders: Data.getOrders(), streams: Data.getStreams(), trips: Data.getTrips(), vehicles: Data.getVehicles(), track }, daysAgo(30));
  }

  // Расчёт на день: по каждому типу отходов отдельно, время смены общее
  function calculate(day, learned, excluded = new Set()) {
    const base = settings();
    const cfg = { ...base, speed: learned.speed || base.speed, fillShare: learned.fillShare || base.fillShare, serviceMinutes: learned.serviceMinutes || base.serviceMinutes };
    const due = Sites.dueStreams(day).filter(c => !Data.getOrders().some(o => o.date === day && o.sites.includes(c.siteId) && (!o.wasteTypeId || o.wasteTypeId === c.wasteTypeId)));
    const cars = Data.getVehicles().filter(v => v.driverId && Data.getUserById(v.driverId) && !excluded.has(v.id));
    const warnings = new Set();
    if (!cfg.depot) warnings.add('Не указана стоянка: путь от неё и обратно не учитывается.');
    const used = {};
    // уже созданные наряды занимают часть смены
    Data.getOrders().filter(o => o.date === day).forEach(o => { used[o.vehicleId] = (used[o.vehicleId] || 0) + (o.plannedMinutes || o.sites.length * cfg.serviceMinutes); });
    const groups = [];
    [...new Set(due.map(c => c.wasteTypeId))].forEach(waste => {
      const stops = due.filter(c => c.wasteTypeId === waste).map(c => ({
        id: c.siteId, name: c.site.name, district: c.site.district, lat: c.site.lat, lng: c.site.lng, containers: c.count || 0,
        demand: (c.count || 0) * containerVolume(c.kind) * cfg.fillShare, minutes: learned.bySite[c.siteId] || cfg.serviceMinutes
      }));
      if (stops.some(x => !x.containers)) warnings.add('У части площадок не указано количество контейнеров: загрузка кузова занижена.');
      const able = cars.filter(v => Waste.accepts(v.wasteTypes, waste));
      const dumps = Data.getDumpsites().filter(d => d.active !== false && Waste.accepts(d.wasteTypes, waste));
      if (!dumps.length) warnings.add(`Нет точки выгрузки для типа «${Waste.typeName(waste)}»: заезды не учитываются.`);
      if (able.some(v => !v.bodyVolume)) warnings.add('У части машин не задан объём кузова: вместимость не ограничена.');
      if (able.some(v => v.fuelPer100 == null)) warnings.add(`У части машин не задана норма расхода: принято ${ASSUMED_FUEL} л на 100 км.`);
      const ctx = { settings: cfg, depot: cfg.depot, dumps, used, winter: [11, 12, 1, 2, 3].includes(Number(day.slice(5, 7))) };
      const best = plan(stops, able, ctx);
      const compare = able.length ? simple(stops, able, { ...ctx, used: { ...used } }) : { routes: [], unassigned: stops };
      best.routes.forEach(r => { used[r.car.id] = (used[r.car.id] || 0) + r.minutes; });
      groups.push({ waste, ...best, simple: compare });
    });
    return { day, groups, warnings: [...warnings], settings: cfg, vehicles: cars.length };
  }

  const toOrders = result => result.groups.flatMap(g => g.routes.map(r => ({
    wasteTypeId: g.waste, vehicleId: r.car.id, driverId: r.car.driverId, sites: r.stops.map(x => x.id),
    district: mostCommon(r.stops.map(x => x.district)), plannedKm: Math.round(r.km * 10) / 10, plannedMinutes: Math.round(r.minutes)
  })));
  function mostCommon(list) {
    const count = {};
    list.forEach(x => { count[x] = (count[x] || 0) + 1; });
    return Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  }

  // ═══ Экран ════════════════════════════════════════════════
  const val = id => $(id).value;
  const option = (value, label, selected) => html`<option value="${value}" ${String(value) === String(selected) ? 'selected' : ''}>${label}</option>`;
  const hours = m => `${Math.floor(m / 60)} ч ${Math.round(m % 60)} мин`;
  const n1 = n => Math.round(n * 10) / 10;

  function render() {
    if (!s.day) s.day = localDate();
    $('plan-date').value = s.day;
    const cfg = settings();
    const l = s.learned;
    const hint = (value, text) => value ? html`<span class="muted small">по данным: ${text}</span>` : html`<span class="muted small">пока задано вручную</span>`;
    const number = (key, label, min, max, step, note) => html`<label class="field"><span>${label}</span><input type="number" data-plan="${key}" min="${min}" max="${max}" step="${step}" value="${cfg[key]}">${note}</label>`;
    // поле не перерисовываем, пока в нём набирают
    if (!$('plan-settings').contains(document.activeElement)) set('plan-settings', html`<label class="field"><span>Что важнее</span><select data-plan="priority">${Object.entries(PRIORITY).map(([k, v]) => option(k, v, cfg.priority))}</select></label>
      <div class="field-row">${number('shiftHours', 'Смена, часов', 1, 24, 0.5)}${number('roadFactor', 'Коэффициент дорог', 1, 3, 0.05)}</div>
      <div class="field-row">${number('speed', 'Средняя скорость, км/ч', 5, 60, 1, l && hint(l.speed, `${n1(l.speed || 0)} км/ч`))}
        ${number('serviceMinutes', 'Минут на площадку', 1, 60, 1, l && hint(l.serviceMinutes, `${n1(l.serviceMinutes || 0)} мин`))}</div>
      <div class="field-row">${number('dumpMinutes', 'Минут на выгрузку', 1, 120, 1)}${number('fillShare', 'Заполнение контейнеров (0–1)', 0.1, 1.2, 0.05, l && hint(l.fillShare, n1(l.fillShare || 0)))}</div>
      <p class="small" style="margin-bottom:10px">Стоянка: ${cfg.depot ? html`<span class="mono">${cfg.depot.lat.toFixed(5)}, ${cfg.depot.lng.toFixed(5)}</span>` : html`<b>не указана</b>`}
        <button class="btn btn-ghost btn-sm" data-action="setDepot">Указать на карте</button></p>
      <label class="check"><input type="checkbox" data-plan="auto" ${cfg.auto ? 'checked' : ''}>Авто: создавать наряды на сегодня при входе диспетчера</label>`);
    const cars = Data.getVehicles();
    set('plan-vehicles', cars.map(v => {
      const driver = v.driverId && Data.getUserById(v.driverId);
      return html`<label class="check"><input type="checkbox" data-car="${v.id}" ${driver && !s.off.has(v.id) ? 'checked' : ''} ${driver ? '' : 'disabled'}>${UI.plate(v.number)} <span class="small">${driver ? driver.name : 'нет водителя'}</span></label>`;
    }));
    drawResult();
    if (!l) { const session = s; loadLearned().then(x => { if (session === s) { s.learned = x; if (App.view() === 'planner') render(); } }); s.learned = null; }
  }

  function drawResult() {
    const r = s.result;
    $('plan-apply').disabled = s.busy || !r || r.day < localDate() || !r.groups.some(g => g.routes.length);
    if (s.layer) s.layer.clearLayers();
    $('plan-map').hidden = !r || !r.groups.some(g => g.routes.length);
    if (!r) { set('plan-result', UI.empty('route', 'Расчёта ещё нет', 'Выберите день и нажмите «Рассчитать».')); return; }
    if (!r.groups.length) { set('plan-result', UI.empty('check', 'На этот день нечего распределять', 'Все площадки по графику уже в нарядах, или на этот день вывоза нет.')); return; }
    const best = sum(r.groups.flatMap(g => g.routes));
    const other = sum(r.groups.flatMap(g => g.simple.routes));
    const left = r.groups.flatMap(g => g.unassigned.map(u => ({ ...u, waste: g.waste })));
    const comparable = other.stops === best.stops && best.stops > 0;
    const diff = (a, b, unit) => { const d = b - a; return `${Math.abs(n1(d))} ${unit} ${d >= 0 ? 'меньше' : 'больше'}`; };
    const kpi = (n, label, t) => html`<div class="kpi tone-${t}"><b>${n}</b><span>${label}</span></div>`;
    set('plan-result', html`
      ${r.warnings.length > 0 && html`<div class="note small">${r.warnings.map(w => html`<div>${w}</div>`)}</div>`}
      <div class="kpi-strip">${kpi(best.stops, 'площадок распределено', 'ok')}${kpi(`${n1(best.km)} км`, 'пробег по оценке', 'info')}${kpi(`${n1(best.fuel)} л`, 'топливо по оценке', 'info')}
        ${kpi(hours(best.minutes), 'время всех машин', 'idle')}${kpi(best.trips, 'рейсов на выгрузку', 'idle')}${kpi(left.length, 'не распределено', left.length ? 'bad' : 'ok')}</div>
      <p class="small">${comparable ? `По сравнению с объездом участков по очереди: ${diff(best.km, other.km, 'км')}, ${diff(best.fuel, other.fuel, 'л')}, ${diff(best.minutes, other.minutes, 'мин')}.`
        : 'Сравнить с объездом участков по очереди нельзя: он обслуживает другое число площадок.'}</p>
      ${r.groups.map(g => g.routes.map(route => html`<article class="card"><div class="card-head"><h2>${UI.plate(route.car.number)} ${(Data.getUserById(route.car.driverId) || {}).name}</h2>${Waste.typeTag(g.waste)}</div>
        <div class="card-body"><p class="muted small">${route.stops.length} площадок · ${n1(route.km)} км · ${hours(route.minutes)} · ${n1(route.fuel)} л · выгрузок: ${route.trips}</p>
          <p class="route-line">${route.legs.map((leg, i) => html`${i > 0 && ' → '}${leg.dump ? html`<b>выгрузка «${leg.dump.name}»</b>` : leg.stop.name}`)}</p></div></article>`))}
      ${left.length > 0 && html`<div class="card"><div class="card-head"><h2>Не распределено</h2></div><div class="card-body">${left.map(u => html`<p class="small">${u.stop.name} (${Waste.typeName(u.waste)}) — ${u.reason}</p>`)}</div></div>`}`);

    if ($('plan-map').hidden) return;
    if (!s.map) { s.map = Maps.create('plan-map', 13); s.layer = L.layerGroup().addTo(s.map); }
    s.map.invalidateSize();
    const colors = ['#ff5b1f', '#2368c4', '#1f8a55', '#a1429b', '#c98200', '#0f8b8d', '#d3362d', '#6b5ca5'];
    const bounds = [];
    r.groups.flatMap(g => g.routes).forEach((route, i) => {
      const path = [r.settings.depot, ...route.legs.map(l => l.stop || l.dump), r.settings.depot].filter(Boolean).map(p => [p.lat, p.lng]);
      bounds.push(...path);
      L.polyline(path, { color: colors[i % colors.length], weight: 3, opacity: .85 }).bindTooltip(Maps.toHtml(html`${route.car.number}`), { sticky: true }).addTo(s.layer);
      route.stops.forEach((stop, k) => L.circleMarker([stop.lat, stop.lng], { radius: 6, color: '#fff', weight: 1, fillColor: colors[i % colors.length], fillOpacity: 1 })
        .bindTooltip(Maps.toHtml(html`${route.car.number} · ${k + 1}. ${stop.name}`)).addTo(s.layer));
    });
    if (bounds.length) s.map.fitBounds(bounds, { padding: [30, 30] });
  }

  async function run() {
    if (s.busy) return;
    const session = s;
    session.busy = true;
    $('plan-run').disabled = true;
    set('plan-result', UI.empty('route', 'Идёт расчёт…'));
    try {
      session.learned = await loadLearned();
      await new Promise(resolve => setTimeout(resolve, 30)); // дать странице показать сообщение
      if (session !== s) return;
      session.result = calculate(session.day, session.learned, session.off);
    } finally {
      session.busy = false;
      if (session === s) { $('plan-run').disabled = false; render(); }
    }
  }

  async function apply() {
    const r = s.result;
    if (!r || s.busy) return;
    const orders = toOrders(r);
    if (!await UI.confirm('Создать наряды?', `Будет создано нарядов: ${orders.length} на ${UI.date(r.day)}. Водители увидят их сразу.`, 'Создать')) return;
    const session = s;
    session.busy = true;
    try {
      const made = await Data.createPlan(r.day, orders);
      UI.toast(made.created === orders.length ? `Создано нарядов: ${made.created}` : `Создано нарядов: ${made.created} из ${orders.length}: часть площадок уже занята`, 'ok', 6000);
      session.result = null;
    } catch (e) { /* сообщение уже показано */ }
    finally {
      session.busy = false;
      if (session === s && App.user()) App.refresh();
    }
  }

  // Режим «Авто»: наряды на сегодня при входе диспетчера
  async function auto() {
    if (!settings().auto) return;
    const learned = await loadLearned();
    if (!App.user() || !settings().auto) return;
    const orders = toOrders(calculate(localDate(), learned));
    if (!orders.length) return;
    try {
      const made = await Data.createPlan(localDate(), orders);
      if (made.created && App.user()) { UI.toast(`Авто: создано нарядов ${made.created}`, 'ok', 6000); App.refresh(); }
    } catch (e) { /* сообщение уже показано */ }
  }

  function setDepot() {
    const current = settings().depot || { lat: 52.962, lng: 63.115 };
    let map = null;
    let point = settings().depot || null;
    UI.modal({
      title: 'Стоянка машин', body: html`<p class="muted small" style="margin-bottom:10px">Нажмите на карту там, откуда машины выезжают и куда возвращаются.</p><div id="depot-map" class="mini-map"></div>`,
      onClose: () => { if (map) { map.remove(); map = null; } },
      actions: [{ label: 'Отмена' }, { label: 'Сохранить', kind: 'btn-accent', run: () => {
        if (!point) { UI.toast('Нажмите на карту', 'warn'); return false; }
        Data.setPlannerSettings({ ...settings(), depot: point });
        s.result = null;
        App.refresh();
      } }]
    });
    map = Maps.create('depot-map', 13);
    map.setView([current.lat, current.lng], 13);
    const marker = L.circleMarker([current.lat, current.lng], { radius: 9, color: '#fff', weight: 2, fillColor: Maps.color('accent'), fillOpacity: 1 }).addTo(map);
    map.on('click', e => { point = { lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) }; marker.setLatLng(e.latlng); });
    const created = map;
    setTimeout(() => { if (map === created) created.invalidateSize(); }, 300);
  }

  function init() {
    $('plan-date').addEventListener('change', e => { if (e.target.value) { s.day = e.target.value; s.result = null; render(); } });
    $('plan-settings').addEventListener('change', e => {
      const key = e.target.dataset.plan;
      if (!key) return;
      let value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (e.target.type === 'number') {
        value = Number(value);
        if (!(value >= Number(e.target.min) && value <= Number(e.target.max))) { UI.toast(`Значение от ${e.target.min} до ${e.target.max}`, 'warn'); e.target.value = settings()[key]; return; }
      }
      Data.setPlannerSettings({ ...settings(), [key]: value });
      s.result = null;
      drawResult();
    });
    $('plan-vehicles').addEventListener('change', e => {
      const id = e.target.dataset.car;
      if (!id) return;
      s.off[e.target.checked ? 'delete' : 'add'](id);
      s.result = null;
      drawResult();
    });
  }
  function leave() {
    if (s.map) s.map.remove();
    s = blank();
    $('plan-run').disabled = false;
    set('plan-settings', '');
  }

  const views = { planner: { label: 'Оптимизация', title: 'Оптимизация маршрутов', icon: 'route', render, keepOnSync: true } };
  const actions = { planRun: run, planApply: apply, setDepot };

  return { views, actions, init, leave, auto, plan, simple, drive, learn, containerVolume, calculate };
})();
