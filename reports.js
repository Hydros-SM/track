'use strict';

// Полный отчёт за период и предложения по графику вывоза
const Reports = (() => {
  const { html, set, $ } = UI;
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };
  const PRESETS = [['Сутки', 0], ['Неделя', 6], ['Месяц', 29], ['Квартал', 90]];
  const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const ON_TIME = 30; // минут от планового времени
  const blank = () => ({ from: daysAgo(6), to: localDate(), group: 'day', track: [], trackKey: '', trackState: '', report: null, request: 0 });
  let s = blank();

  const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
  const dayOf = iso => localDate(new Date(iso));
  const minutes = iso => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
  const clockMinutes = text => { const [h, m] = text.split(':').map(Number); return h * 60 + m; };
  const isoDay = day => new Date(day + 'T12:00:00').getDay() || 7;

  // ─── Расчёт отчёта (чистая функция) ───────────────────────
  const METRICS = ['orders', 'ordersDone', 'sites', 'done', 'skipped', 'containers', 'timed', 'onTime', 'trips', 'confirmed', 'volume', 'tonnes', 'meters', 'fuel', 'moving', 'idle', 'violations'];
  const zero = () => Object.fromEntries(METRICS.map(k => [k, 0]));

  function build(data, from, to) {
    const within = day => day >= from && day <= to;
    const total = zero();
    const dims = { vehicle: new Map(), driver: new Map(), district: new Map(), waste: new Map(), day: new Map() };
    // одно значение попадает в итог и во все подходящие разрезы
    const add = (keys, values) => {
      const targets = [total];
      Object.entries(keys).forEach(([dim, key]) => {
        if (key === undefined || key === null || key === '') key = '';
        if (!dims[dim].has(key)) dims[dim].set(key, zero());
        targets.push(dims[dim].get(key));
      });
      Object.entries(values).forEach(([k, v]) => targets.forEach(t => { t[k] += v; }));
    };

    const orders = data.orders.filter(o => within(o.date));
    const byId = new Map(orders.map(o => [o.id, o]));
    const keysOf = o => ({ vehicle: o.vehicleId, driver: o.driverId, district: o.district, waste: o.wasteTypeId, day: o.date });
    orders.forEach(o => add(keysOf(o), { orders: 1, ordersDone: o.status === 'completed' ? 1 : 0 }));

    const streams = new Map();
    data.streams.forEach(c => { if (!streams.has(c.siteId)) streams.set(c.siteId, []); streams.get(c.siteId).push(c); });
    const sites = new Map(data.sites.map(x => [x.id, x]));
    const served = new Map(); // контейнеры по «машина|день» для расхода топлива
    const visitRows = [];
    data.visits.forEach(v => {
      const o = byId.get(v.orderId);
      if (!o) return;
      const own = (streams.get(v.siteId) || []).filter(c => !o.wasteTypeId || c.wasteTypeId === o.wasteTypeId);
      const containers = v.status === 'completed' ? own.reduce((n, c) => n + (c.count || 0), 0) : 0;
      const planned = (own.find(c => c.scheduleTime) || {}).scheduleTime;
      const delta = planned && v.arrivedAt ? minutes(v.arrivedAt) - clockMinutes(planned) : null;
      const site = sites.get(v.siteId);
      add({ ...keysOf(o), district: site ? site.district : o.district }, {
        sites: 1, done: v.status === 'completed' ? 1 : 0, skipped: v.status === 'skipped' ? 1 : 0, containers,
        timed: delta === null ? 0 : 1, onTime: delta !== null && Math.abs(delta) <= ON_TIME ? 1 : 0
      });
      const key = `${o.vehicleId}|${o.date}`;
      served.set(key, (served.get(key) || 0) + containers);
      visitRows.push({ order: o, visit: v, site, containers, planned, delta });
    });

    const vehicles = new Map(data.vehicles.map(v => [v.id, v]));
    const types = new Map(data.types.map(t => [t.id, t]));
    const trips = data.trips.filter(t => t.status !== 'rejected' && within(dayOf(t.arrivedAt)));
    let noTonnes = 0;
    trips.forEach(t => {
      const weight = data.tonnes(t, vehicles.get(t.vehicleId), types.get(t.wasteTypeId));
      if (!weight) noTonnes++;
      const o = byId.get(t.orderId);
      add({ vehicle: t.vehicleId, driver: t.driverId, waste: t.wasteTypeId, day: dayOf(t.arrivedAt), ...(o ? { district: o.district } : {}) }, {
        trips: 1, confirmed: t.status === 'confirmed' ? 1 : 0, volume: Number(t.volume || 0), tonnes: weight ? Number(weight.value) : 0
      });
    });

    let noNorm = 0;
    data.track.filter(d => within(d.day)).forEach(d => {
      const vehicle = vehicles.get(d.vehicleId);
      const litres = data.fuel(vehicle, d.meters, served.get(`${d.vehicleId}|${d.day}`) || 0, d.day);
      if (litres === null) noNorm++;
      // водитель дня — по наряду этой машины, иначе закреплённый за ней
      const job = orders.find(o => o.vehicleId === d.vehicleId && o.date === d.day);
      add({ vehicle: d.vehicleId, driver: job ? job.driverId : vehicle && vehicle.driverId, day: d.day }, { meters: d.meters, fuel: litres || 0, moving: d.moving, idle: d.idle });
    });

    const violations = data.violations.filter(v => {
      const o = data.orders.find(x => x.id === v.orderId);
      return within(o ? o.date : dayOf(v.timestamp));
    });
    violations.forEach(v => {
      const o = byId.get(v.orderId);
      add({ driver: v.driverId, day: o ? o.date : dayOf(v.timestamp), ...(o ? { vehicle: o.vehicleId, district: o.district, waste: o.wasteTypeId } : {}) }, { violations: 1 });
    });

    // дни работы машин по нарядам, за которые нет ни одной точки GPS
    const tracked = new Set(data.track.map(d => `${d.vehicleId}|${d.day}`));
    const workDays = new Set(orders.filter(o => o.status !== 'pending').map(o => `${o.vehicleId}|${o.date}`));
    const quality = { noTonnes, noNorm, noTrack: [...workDays].filter(k => !tracked.has(k)).length, workDays: workDays.size, unconfirmed: trips.length - total.confirmed };
    return { total, dims, violations, visitRows, trips, quality };
  }

  // ─── Экран ────────────────────────────────────────────────
  const percent = (a, b) => b ? `${Math.round(a / b * 100)}%` : '—';
  const hours = sec => sec ? `${round(sec / 3600)} ч` : '—';
  const km = m => m ? `${round(m / 1000)} км` : '—';
  const litres = l => l ? `≈ ${round(l)} л` : '—';

  // [заголовок, значение для экрана, значение для Excel]
  const COLUMNS = [
    ['Нарядов', r => r.orders, r => r.orders],
    ['Площадок выполнено', r => `${r.done} из ${r.sites}`, r => r.done],
    ['Выполнение', r => percent(r.done, r.sites), r => r.sites ? round(r.done / r.sites * 100, 0) : ''],
    ['Пропущено', r => r.skipped, r => r.skipped],
    ['Контейнеров', r => r.containers, r => r.containers],
    ['По графику', r => percent(r.onTime, r.timed), r => r.timed ? round(r.onTime / r.timed * 100, 0) : ''],
    ['Рейсов', r => r.trips, r => r.trips],
    ['Объём, м³', r => round(r.volume), r => round(r.volume)],
    ['Вес, т', r => round(r.tonnes), r => round(r.tonnes, 2)],
    ['Пробег', r => km(r.meters), r => round(r.meters / 1000)],
    ['Топливо', r => litres(r.fuel), r => round(r.fuel)],
    ['В движении', r => hours(r.moving), r => round(r.moving / 3600, 2)],
    ['Простой', r => hours(r.idle), r => round(r.idle / 3600, 2)],
    ['Нарушений', r => r.violations, r => r.violations]
  ];
  const PICK = {
    vehicle: [0, 1, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13], driver: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13],
    district: [0, 1, 2, 3, 4, 5, 6, 7, 8, 13], waste: [0, 1, 3, 4, 6, 7, 8], day: [0, 1, 3, 4, 6, 7, 8, 9, 10, 13]
  };
  const SECTIONS = [['vehicle', 'По машинам', 'Машина'], ['driver', 'По водителям', 'Водитель'], ['district', 'По участкам', 'Участок'], ['waste', 'По типам отходов', 'Отходы'], ['day', 'Динамика', 'Период']];

  function keyName(dim, key) {
    if (dim === 'vehicle') return (Data.getVehicleById(key) || {}).number || 'Не указана';
    if (dim === 'driver') return (Data.getUserById(key) || {}).name || 'Не указан';
    if (dim === 'waste') return Waste.typeName(key) || 'Не указан';
    if (dim === 'day') return s.group === 'month' ? new Date(key + '-15T12:00:00').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }) : s.group === 'week' ? `неделя с ${UI.date(key)}` : UI.date(key);
    return key || 'Не указан';
  }
  function rowsOf(report, dim) {
    let map = report.dims[dim];
    if (dim === 'day' && s.group !== 'day') {
      map = new Map();
      report.dims.day.forEach((values, day) => {
        const key = Trips.groupKey(day, s.group);
        if (!map.has(key)) map.set(key, zero());
        METRICS.forEach(k => { map.get(key)[k] += values[k]; });
      });
    }
    return [...map.entries()].map(([key, values]) => ({ name: keyName(dim, key), key, values }))
      .sort((a, b) => dim === 'day' ? a.key.localeCompare(b.key) : a.name.localeCompare(b.name, 'ru', { numeric: true }));
  }

  const title = () => s.from === s.to ? UI.date(s.from) : `${UI.date(s.from)} — ${UI.date(s.to)}`;

  function render() {
    set('report-period', html`${PRESETS.map(([label, n]) => html`<button class="btn btn-ghost btn-sm ${s.from === daysAgo(n) && s.to === localDate() ? 'active' : ''}" data-action="reportPreset" data-days="${n}">${label}</button>`)}
      <input type="date" data-edge="from" value="${s.from}" aria-label="Начало периода"><span class="muted">—</span><input type="date" data-edge="to" value="${s.to}" aria-label="Конец периода">`);
    $('report-group').value = s.group;
    const key = `${s.from}|${s.to}`;
    if (key !== s.trackKey) loadTrack(key);
    draw();
  }

  async function loadTrack(key) {
    s.trackKey = key;
    s.trackState = 'loading';
    s.track = [];
    const session = s;
    const request = ++s.request;
    try {
      const track = await Data.trackStats(session.from, session.to);
      if (session !== s || request !== s.request) return;
      s.track = track;
      s.trackState = 'ok';
    } catch (e) {
      if (session !== s || request !== s.request) return;
      console.warn('[reports]', e);
      s.trackState = 'error';
    }
    if (App.view() === 'report') draw();
  }

  function draw() {
    const report = build({
      orders: Data.getOrders(), visits: Data.getVisits(), trips: Data.getTrips(), violations: Data.getViolations(), vehicles: Data.getVehicles(),
      sites: Data.getSites(), streams: Data.getStreams(), types: Data.getWasteTypes(), track: s.track, tonnes: Trips.tonnes, fuel: Tracks.fuel
    }, s.from, s.to);
    s.report = report;
    const t = report.total;
    const q = report.quality;
    const kpi = (n, label, tone) => html`<div class="kpi tone-${tone}"><b>${n}</b><span>${label}</span></div>`;
    const warnings = [
      s.trackState === 'loading' && 'Пробег и топливо ещё загружаются: не печатайте отчёт.',
      s.trackState === 'error' && 'Пробег и топливо загрузить не удалось: в отчёте их нет.',
      s.trackState === 'ok' && q.noTrack > 0 && `Нет треков за ${q.noTrack} из ${q.workDays} рабочих смен: пробег и топливо занижены.`,
      q.noNorm > 0 && `Норма расхода не задана: топливо не посчитано за ${q.noNorm} машино-дней.`,
      q.noTonnes > 0 && `Вес неизвестен у ${q.noTonnes} рейсов: тонны занижены.`,
      q.unconfirmed > 0 && `Не подтверждено рейсов: ${q.unconfirmed}.`
    ].filter(Boolean);
    const empty = !t.orders && !t.trips && !t.meters && !t.violations;

    set('full-report', html`<div class="card-body">
      <div><h2>Сводный отчёт за ${title()}</h2><p class="muted small">г. Рудный · составлен ${new Date().toLocaleString('ru-RU')} · ${App.user().name}</p></div>
      ${warnings.length > 0 && html`<div class="note small">${warnings.map(w => html`<div>${w}</div>`)}</div>`}
      <div class="kpi-strip">
        ${kpi(`${t.ordersDone} из ${t.orders}`, 'нарядов выполнено', 'info')}
        ${kpi(percent(t.done, t.sites), `площадок обслужено (${t.done} из ${t.sites}), пропущено ${t.skipped}`, 'ok')}
        ${kpi(t.containers, 'контейнеров', 'ok')}
        ${kpi(percent(t.onTime, t.timed), `прибытий по графику (±${ON_TIME} мин)`, 'info')}
        ${kpi(t.trips, 'рейсов на выгрузку', 'info')}
        ${kpi(`${round(t.volume)} м³`, 'объём', 'ok')}
        ${kpi(`${round(t.tonnes)} т`, 'вес', 'ok')}
        ${kpi(km(t.meters), 'пробег', 'idle')}
        ${kpi(litres(t.fuel), t.tonnes && t.fuel ? `топливо, ${round(t.fuel / t.tonnes)} л на тонну` : 'топливо, расчётно', 'idle')}
        ${kpi(hours(t.moving), 'в движении', 'ok')}
        ${kpi(hours(t.idle), 'простой', 'warn')}
        ${kpi(t.violations, 'нарушений', t.violations ? 'bad' : 'idle')}
      </div>
      ${empty ? UI.empty('file', 'За период нет данных') : SECTIONS.map(([dim, heading, first]) => {
        const rows = rowsOf(report, dim);
        return rows.length > 0 && html`<section class="report-block"><h2>${heading}</h2><div class="table-wrap"><table><thead><tr><th>${first}</th>${PICK[dim].map(i => html`<th>${COLUMNS[i][0]}</th>`)}</tr></thead><tbody>
          ${rows.map(r => html`<tr><td><b>${r.name}</b></td>${PICK[dim].map(i => html`<td class="num">${COLUMNS[i][1](r.values)}</td>`)}</tr>`)}</tbody></table></div></section>`;
      })}
      ${report.violations.length > 0 && html`<section class="report-block"><h2>Нарушения</h2><div class="table-wrap"><table><thead><tr><th>Время</th><th>Тип</th><th>Площадка</th><th>Водитель</th><th>Описание и отработка</th></tr></thead><tbody>
        ${report.violations.slice(0, 200).map(v => html`<tr><td class="num">${UI.dateTime(v.timestamp)}</td><td>${UI.VIOLATIONS[v.type] || v.type}</td><td>${(Data.getSiteById(v.siteId) || { name: 'Площадка удалена' }).name}</td>
          <td>${UI.shortName((Data.getUserById(v.driverId) || {}).name)}</td><td>${v.description}${v.resolvedAt && `. Отработано: ${v.resolution}`}</td></tr>`)}</tbody></table></div>
        ${report.violations.length > 200 && html`<p class="muted small">Показаны первые 200 из ${report.violations.length}; все есть в Excel.</p>`}</section>`}
      <p class="muted small">Топливо расчётное: пробег по норме машины плюс расход на контейнеры. Число контейнеров берётся по нынешним настройкам площадок.</p>
    </div>`);
  }

  // защита от формул в табличных редакторах
  const safe = rows => rows.map(r => r.map(c => typeof c === 'string' && /^[=+\-@\t\r]/.test(c) ? `'${c}` : c));
  function exportExcel() {
    if (typeof XLSX === 'undefined') { UI.toast('Excel недоступен, перезагрузите страницу', 'warn'); return; }
    if (s.trackState === 'loading') { UI.toast('Дождитесь загрузки пробега', 'warn'); return; }
    const report = s.report;
    const book = XLSX.utils.book_new();
    const sheet = (name, rows) => {
      const ws = XLSX.utils.aoa_to_sheet(safe(rows));
      ws['!cols'] = rows[0].map((_, i) => ({ wch: i ? 18 : 28 }));
      XLSX.utils.book_append_sheet(book, ws, name);
    };
    sheet('Сводка', [['Показатель', 'Значение'], ['Период', title()], ...COLUMNS.map(c => [c[0], c[2](report.total)])]);
    SECTIONS.forEach(([dim, heading, first]) => sheet(heading, [[first, ...COLUMNS.map(c => c[0])], ...rowsOf(report, dim).map(r => [r.name, ...COLUMNS.map(c => c[2](r.values))])]));
    const userName = id => (Data.getUserById(id) || {}).name || '';
    const carNumber = id => (Data.getVehicleById(id) || {}).number || '';
    sheet('Площадки', [['Дата', 'Наряд', 'Участок', 'Площадка', 'Водитель', 'Машина', 'Отходы', 'Статус', 'План', 'Прибыл', 'Выполнен', 'Контейнеров', 'Причина пропуска'],
      ...report.visitRows.map(r => [UI.date(r.order.date), r.order.number, r.site ? r.site.district : r.order.district, r.site ? r.site.name : 'Площадка удалена', userName(r.order.driverId), carNumber(r.order.vehicleId),
        Waste.typeName(r.order.wasteTypeId), UI.statusLabel(r.visit.status), r.planned || '', UI.time(r.visit.arrivedAt), UI.time(r.visit.completedAt), r.containers, r.visit.skipReason || ''])]);
    sheet('Рейсы', [['Прибытие', 'Машина', 'Водитель', 'Точка выгрузки', 'Отходы', 'Объём, м³', 'Вес по весам, т', 'Талон', 'Состояние'],
      ...report.trips.map(t => [UI.dateTime(t.arrivedAt), carNumber(t.vehicleId), userName(t.driverId), (Data.getDumpsites().find(d => d.id === t.dumpsiteId) || {}).name || '', Waste.typeName(t.wasteTypeId),
        t.volume == null ? '' : Number(t.volume), t.weight == null ? '' : Number(t.weight), t.ticket || '', t.status === 'confirmed' ? 'Подтверждён' : 'Не подтверждён'])]);
    sheet('Нарушения', [['Время', 'Тип', 'Площадка', 'Водитель', 'Описание', 'Отработка'],
      ...report.violations.map(v => [UI.dateTime(v.timestamp), UI.VIOLATIONS[v.type] || v.type, (Data.getSiteById(v.siteId) || {}).name || '', userName(v.driverId), v.description, v.resolution || ''])]);
    XLSX.writeFile(book, `tbo-report-${s.from}${s.from === s.to ? '' : '_' + s.to}.xlsx`);
  }

  function printPdf() {
    if (s.trackState === 'loading') { UI.toast('Дождитесь загрузки пробега', 'warn'); return; }
    const old = document.title;
    document.title = `Отчёт ТБО ${s.from}${s.from === s.to ? '' : ' ' + s.to}`; // имя PDF-файла
    window.print();
    document.title = old;
  }

  // ─── Предложения по графику (чистая функция) ──────────────
  // За 30 дней: плановое время расходится с фактическим, или в какой-то день контейнеры пустые
  function suggest({ streams, sites, orders, visits }, since) {
    const byId = new Map(orders.filter(o => o.date >= since).map(o => [o.id, o]));
    const result = [];
    streams.forEach(c => {
      const site = sites.find(x => x.id === c.siteId);
      if (!site || site.active === false || c.active === false || !c.scheduleDays.length) return;
      const own = visits.filter(v => v.siteId === c.siteId && byId.has(v.orderId) && byId.get(v.orderId).wasteTypeId === c.wasteTypeId);
      const times = own.filter(v => v.status === 'completed' && v.arrivedAt).map(v => minutes(v.arrivedAt)).sort((a, b) => a - b);
      if (times.length >= 5) {
        const median = Math.round(times[Math.floor(times.length / 2)] / 15) * 15 % 1440;
        const time = `${String(Math.floor(median / 60)).padStart(2, '0')}:${String(median % 60).padStart(2, '0')}`;
        if (!c.scheduleTime || Math.abs(median - clockMinutes(c.scheduleTime)) >= 30) {
          result.push({ key: `${c.id}:time:${time}`, stream: c, site, change: { scheduleTime: time },
            text: c.scheduleTime ? `Время ${c.scheduleTime} → ${time}` : `Задать время ${time}`, why: `обычное прибытие за ${times.length} визитов — около ${time}` });
        }
      }
      c.scheduleDays.forEach(day => {
        const onDay = own.filter(v => isoDay(byId.get(v.orderId).date) === day && (v.status === 'completed' || v.status === 'skipped'));
        const empty = onDay.filter(v => v.status === 'skipped' && /пуст/i.test(v.skipReason || ''));
        if (empty.length >= 3 && empty.length * 2 >= onDay.length && c.scheduleDays.length > 1) {
          result.push({ key: `${c.id}:day:${day}`, stream: c, site, change: { scheduleDays: c.scheduleDays.filter(d => d !== day) },
            text: `Убрать вывоз в ${DAYS[day - 1]}`, why: `контейнеры были пусты ${empty.length} из ${onDay.length} раз` });
        }
      });
    });
    return result;
  }

  const suggestions = () => {
    const dismissed = new Set(Data.getDismissed());
    return suggest({ streams: Data.getStreams(), sites: Data.getSites(), orders: Data.getOrders(), visits: Data.getVisits() }, daysAgo(30)).filter(x => !dismissed.has(x.key));
  };

  // Блоки в разделе «График»
  function renderAdvice() {
    const list = suggestions();
    set('schedule-advice', list.length ? html`<table><thead><tr><th>Площадка</th><th>Отходы</th><th>Предложение</th><th>Основание</th><th></th></tr></thead><tbody>
      ${list.slice(0, 50).map(x => html`<tr><td><b>${x.site.name}</b></td><td>${Waste.typeTag(x.stream.wasteTypeId)}</td><td>${x.text}</td><td class="small">${x.why}</td>
        <td class="tools"><button class="btn btn-accent btn-sm" data-action="applyAdvice" data-key="${x.key}">Принять</button> <button class="btn btn-ghost btn-sm" data-action="dismissAdvice" data-key="${x.key}">Отклонить</button></td></tr>`)}</tbody></table>`
      : UI.empty('check', 'Предложений нет', 'Появятся, когда накопится не меньше 5 визитов на площадку за 30 дней.'));
    const dayList = d => (d || []).map(n => DAYS[n - 1]).join(', ') || 'нет';
    const labels = { scheduleDays: 'дни', scheduleTime: 'время', active: 'график' };
    const show = (key, value) => key === 'scheduleDays' ? dayList(value) : key === 'active' ? (value ? 'действует' : 'отключён') : value || 'не задано';
    const history = Data.getScheduleHistory().sort((a, b) => b.changedAt.localeCompare(a.changedAt)).slice(0, 50);
    set('schedule-history', history.length ? html`<table><thead><tr><th>Когда</th><th>Кто</th><th>Площадка</th><th>Отходы</th><th>Изменение</th><th>Причина</th></tr></thead><tbody>
      ${history.map(h => html`<tr><td class="num">${UI.dateTime(h.changedAt)}</td><td>${UI.shortName((Data.getUserById(h.changedBy) || {}).name)}</td><td>${(Data.getSiteById(h.siteId) || { name: 'Площадка удалена' }).name}</td>
        <td>${Waste.typeTag(h.wasteTypeId)}</td><td class="small">${Object.entries(h.changes).map(([k, [a, b]]) => html`<div>${labels[k] || k}: ${show(k, a)} → ${show(k, b)}</div>`)}</td><td>${h.reason || '—'}</td></tr>`)}</tbody></table>`
      : UI.empty('list', 'Изменений пока не было'));
  }

  async function applyAdvice({ key }) {
    const item = suggestions().find(x => x.key === key);
    if (!item) return;
    if (!await UI.confirm('Изменить график?', `${item.site.name}: ${item.text}. Основание: ${item.why}.`, 'Изменить')) return;
    const rows = Data.getStreamsBySite(item.site.id).map(c => c.id === item.stream.id ? { ...c, ...item.change, changeReason: `По статистике: ${item.why}` } : c);
    Data.saveStreams(item.site.id, rows);
    UI.toast('График изменён', 'ok');
    App.refresh();
  }
  function dismissAdvice({ key }) {
    Data.dismiss(key);
    App.refresh();
  }

  function setPreset({ days }) { s.from = daysAgo(Number(days)); s.to = localDate(); render(); }

  function init() {
    $('report-period').addEventListener('change', e => {
      const edge = e.target.dataset.edge;
      if (!edge || !e.target.value) return;
      s[edge] = e.target.value;
      if (s.from > s.to) s[edge === 'from' ? 'to' : 'from'] = e.target.value;
      render();
    });
    $('report-group').addEventListener('change', e => { s.group = e.target.value; draw(); });
  }
  function leave() { s = blank(); set('full-report', ''); }

  const views = { report: { label: 'Отчёты', title: 'Отчёты', icon: 'file', render } };
  const actions = { reportPreset: setPreset, reportExcel: exportExcel, reportPdf: printPdf, applyAdvice, dismissAdvice };

  return { views, actions, init, leave, build, suggest, renderAdvice };
})();
