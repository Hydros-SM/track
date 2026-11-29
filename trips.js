'use strict';

// Рейсы на точки выгрузки и вывезенные объёмы
const Trips = (() => {
  const { html, set, $, icon } = UI;
  const FILLS = [[0.25, '¼'], [0.5, '½'], [0.75, '¾'], [1, 'Полный']];
  const STATUS = { draft: ['Без данных', 'warn'], pending: ['Ждёт подтверждения', 'info'], confirmed: ['Подтверждён', 'ok'], rejected: ['Отклонён', 'bad'] };
  const SOURCE = { auto: 'по треку', driver: 'отметил водитель', dispatcher: 'внёс диспетчер' };
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };
  const blank = () => ({ from: daysAgo(6), to: localDate(), group: 'day', saving: false });
  let s = blank();

  const val = id => $(id).value.trim();
  const fail = message => { UI.toast(message, 'warn'); return false; };
  const option = (value, label, selected) => html`<option value="${value}" ${String(value) === String(selected ?? '') ? 'selected' : ''}>${label}</option>`;
  const field = (id, label, value, attrs = html``) => html`<label class="field"><span>${label}</span><input id="${id}" value="${value}" ${attrs}></label>`;
  const number = id => val(id) === '' ? null : Number(val(id).replace(',', '.'));
  const inRange = (n, min, max) => n === null || (Number.isFinite(n) && n >= min && n <= max);
  const dayOf = trip => localDate(new Date(trip.arrivedAt));
  const round = n => Math.round(n * 10) / 10;
  const dumpName = id => (Data.getDumpsites().find(d => d.id === id) || { name: 'Не указана' }).name;
  const canEdit = () => ['dispatcher', 'admin'].includes(App.user().role);

  // ─── Расчёты ──────────────────────────────────────────────
  // Тонны: по весам, если они есть; иначе объём × уплотнение × плотность отходов
  function tonnes(trip, vehicle, type) {
    if (trip.weight != null) return { value: trip.weight, measured: true };
    if (trip.volume == null || !type || !type.density) return null;
    return { value: trip.volume * ((vehicle && vehicle.compaction) || 1) * type.density, measured: false };
  }
  function totals(trips, vehicles, types) {
    const sum = { trips: 0, volume: 0, tonnes: 0, noVolume: 0, noTonnes: 0, estimated: 0, unconfirmed: 0 };
    trips.filter(t => t.status !== 'rejected').forEach(t => {
      sum.trips++;
      if (t.status !== 'confirmed') sum.unconfirmed++;
      if (t.volume == null) sum.noVolume++; else sum.volume += Number(t.volume);
      const w = tonnes(t, vehicles.find(v => v.id === t.vehicleId), types.find(x => x.id === t.wasteTypeId));
      if (!w) sum.noTonnes++; else { sum.tonnes += Number(w.value); if (!w.measured) sum.estimated++; }
    });
    return sum;
  }
  // Ключ группы: день, неделя (с понедельника) или месяц
  function groupKey(day, group) {
    if (group === 'month') return day.slice(0, 7);
    if (group !== 'week') return day;
    const d = new Date(day + 'T12:00:00');
    d.setDate(d.getDate() - ((d.getDay() || 7) - 1));
    return localDate(d);
  }
  const groupLabel = (key, group) => group === 'month' ? new Date(key + '-15T12:00:00').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })
    : group === 'week' ? `неделя с ${UI.date(key)}` : UI.date(key);

  // ─── Общий раздел ─────────────────────────────────────────
  function selected() {
    const [vehicle, waste, dump, status] = ['trip-vehicle', 'trip-waste', 'trip-dump', 'trip-status'].map(val);
    return Data.getTrips().filter(t => dayOf(t) >= s.from && dayOf(t) <= s.to && (!vehicle || t.vehicleId === vehicle) &&
      (!waste || t.wasteTypeId === waste) && (!dump || t.dumpsiteId === dump) && (!status || t.status === status))
      .sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt));
  }
  function fillSelect(id, items, first) {
    const keep = $(id).value;
    set(id, [option('', first, ''), items.map(([v, l]) => option(v, l, ''))]);
    $(id).value = items.some(([v]) => v === keep) ? keep : '';
  }

  function render() {
    const vehicles = Data.getVehicles();
    const types = Data.getWasteTypes();
    fillSelect('trip-vehicle', vehicles.map(v => [v.id, v.number]), 'Все машины');
    fillSelect('trip-waste', types.map(t => [t.id, t.name]), 'Все отходы');
    fillSelect('trip-dump', Data.getDumpsites().map(d => [d.id, d.name]), 'Все точки');
    $('trip-from').value = s.from;
    $('trip-to').value = s.to;
    $('trip-group').value = s.group;
    $('trip-add').hidden = !canEdit();

    const list = selected();
    const all = totals(list, vehicles, types);
    const kpi = (n, label, t) => html`<div class="kpi tone-${t}"><b>${n}</b><span>${label}</span></div>`;
    set('trip-summary', [
      kpi(all.trips, 'рейсов', 'info'),
      kpi(`${round(all.volume)} м³`, all.noVolume ? `объём; без объёма: ${all.noVolume}` : 'объём в кузове', all.noVolume ? 'warn' : 'ok'),
      kpi(`${round(all.tonnes)} т`, all.noTonnes ? `вес; неизвестен: ${all.noTonnes}` : all.estimated ? `вес; расчётных: ${all.estimated}` : 'вес по весам', all.noTonnes ? 'warn' : 'ok'),
      kpi(all.unconfirmed, 'не подтверждено', all.unconfirmed ? 'warn' : 'idle')
    ]);

    // сводка по машинам и периодам, плюс разбивка по типам отходов
    const groups = new Map();
    list.forEach(t => {
      const key = `${groupKey(dayOf(t), s.group)}|${t.vehicleId}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    });
    const rows = [...groups.entries()].map(([key, trips]) => {
      const [period, vehicleId] = key.split('|');
      return { period, vehicle: vehicles.find(v => v.id === vehicleId), trips, sum: totals(trips, vehicles, types) };
    }).filter(r => r.sum.trips).sort((a, b) => b.period.localeCompare(a.period) || (a.vehicle ? a.vehicle.number : '').localeCompare(b.vehicle ? b.vehicle.number : ''));
    const byType = trips => [...new Set(trips.map(t => t.wasteTypeId))].map(id => {
      const x = totals(trips.filter(t => t.wasteTypeId === id), vehicles, types);
      return x.trips > 0 && html`<div>${Waste.typeTag(id) || html`<span class="muted">тип не указан</span>`} <span class="small">${x.trips} р. · ${round(x.volume)} м³ · ${round(x.tonnes)} т</span></div>`;
    });
    set('trip-groups', rows.length ? html`<table><thead><tr><th>Период</th><th>Машина</th><th>Рейсов</th><th>Объём</th><th>Вес</th><th>По типам отходов</th></tr></thead><tbody>
      ${rows.map(r => html`<tr><td>${groupLabel(r.period, s.group)}</td><td>${UI.plate(r.vehicle && r.vehicle.number)}</td><td class="num">${r.sum.trips}</td>
        <td class="num">${round(r.sum.volume)} м³</td><td class="num">${round(r.sum.tonnes)} т</td><td>${byType(r.trips)}</td></tr>`)}</tbody></table>`
      : UI.empty('truck', 'За период рейсов нет', 'Рейс появляется по треку в зоне выгрузки или по отметке водителя.'));

    set('trip-list', list.length ? html`<table><thead><tr><th>Время</th><th>Машина</th><th>Точка выгрузки</th><th>Отходы</th><th>Объём</th><th>Вес</th><th>Состояние</th><th></th></tr></thead><tbody>
      ${list.slice(0, 300).map(t => {
        const v = vehicles.find(x => x.id === t.vehicleId);
        const w = tonnes(t, v, types.find(x => x.id === t.wasteTypeId));
        const [label, tone] = STATUS[t.status];
        return html`<tr><td class="num">${UI.dateTime(t.arrivedAt)}<div class="muted small">${SOURCE[t.source]}</div></td>
          <td>${UI.plate(v && v.number)}<div class="muted small">${UI.shortName((Data.getUserById(t.driverId) || {}).name)}</div></td>
          <td>${dumpName(t.dumpsiteId)}${t.ticket && html`<div class="muted small">талон ${t.ticket}</div>`}</td><td>${Waste.typeTag(t.wasteTypeId) || '—'}</td>
          <td class="num">${t.volume == null ? '—' : `${round(Number(t.volume))} м³`}</td><td class="num">${w ? `${w.measured ? '' : '≈ '}${round(Number(w.value))} т` : '—'}</td>
          <td>${UI.badge(label, tone)}</td><td class="tools">
            ${t.photo && html`<button class="icon-btn" data-action="tripPhoto" data-id="${t.id}" title="Фото" aria-label="Фото">${icon('camera')}</button>`}
            ${canEdit() && t.status !== 'confirmed' && html`<button class="icon-btn" data-action="confirmTrip" data-id="${t.id}" title="Подтвердить" aria-label="Подтвердить">${icon('check')}</button>`}
            ${canEdit() && html`<button class="icon-btn" data-action="editTrip" data-id="${t.id}" title="Изменить" aria-label="Изменить">${icon('edit')}</button>`}</td></tr>`;
      })}</tbody></table>${list.length > 300 && html`<p class="muted small" style="padding:12px 16px">Показаны последние 300 из ${list.length}. Сузьте период или фильтры.</p>`}` : UI.empty('list', 'Список пуст'));
  }

  // ─── Действия диспетчера ──────────────────────────────────
  const findTrip = id => Data.getTrips().find(t => t.id === id);
  const confirmFields = () => ({ status: 'confirmed', confirmedBy: App.user().id, confirmedAt: new Date().toISOString() });

  function confirmTrip({ id }) {
    const t = findTrip(id);
    if (!t) return;
    // без объёма и веса подтверждать нечего: открываем карточку
    if (!t.wasteTypeId || (t.volume == null && t.weight == null)) { tripForm(t, true); return; }
    Data.updateTrip(id, confirmFields());
    UI.toast('Рейс подтверждён', 'ok');
    App.refresh();
  }

  function tripForm(trip, confirming = false) {
    const vehicles = Data.getVehicles();
    const t = trip || { vehicleId: (vehicles[0] || {}).id, dumpsiteId: (Data.getDumpsites()[0] || {}).id, arrivedAt: new Date().toISOString(), status: 'confirmed', ticket: '', note: '' };
    const when = new Date(t.arrivedAt);
    const local = `${localDate(when)}T${when.toTimeString().slice(0, 5)}`;
    const actions = [{ label: 'Отмена' }];
    if (trip) actions.unshift({ label: 'Удалить', kind: 'btn-danger', run: () => { removeTrip(t); return false; } });
    actions.push({ label: confirming ? 'Подтвердить' : 'Сохранить', kind: 'btn-accent', run: () => {
      const data = { vehicleId: val('tf-vehicle'), dumpsiteId: val('tf-dump') || null, wasteTypeId: val('tf-waste') || null,
        volume: number('tf-volume'), weight: number('tf-weight'), ticket: val('tf-ticket'), note: val('tf-note'), status: val('tf-status') };
      const arrived = new Date(val('tf-time'));
      if (!data.vehicleId || Number.isNaN(arrived.getTime())) return fail('Укажите машину и время');
      if (!inRange(data.volume, 0, 200) || !inRange(data.weight, 0, 100)) return fail('Объём — до 200 м³, вес — до 100 т');
      if (confirming) data.status = 'confirmed';
      if (data.status === 'confirmed') {
        if (!data.wasteTypeId || (data.volume === null && data.weight === null)) return fail('Для подтверждения нужны тип отходов и объём или вес');
        if (!trip || trip.status !== 'confirmed') Object.assign(data, confirmFields());
      } else Object.assign(data, { confirmedBy: null, confirmedAt: null });
      if (!trip || val('tf-time') !== local) data.arrivedAt = arrived.toISOString();
      const car = Data.getVehicleById(data.vehicleId);
      if (trip) Data.updateTrip(trip.id, data);
      else Data.addTrip({ ...data, driverId: car.driverId || null, source: 'dispatcher' });
      UI.toast('Сохранено', 'ok');
      App.refresh();
    } });
    UI.modal({
      title: trip ? 'Рейс' : 'Новый рейс', actions,
      body: html`<div class="field-row"><label class="field"><span>Машина</span><select id="tf-vehicle">${vehicles.map(v => option(v.id, v.number, t.vehicleId))}</select></label>
          ${field('tf-time', 'Прибытие', local, html`type="datetime-local"`)}</div>
        <div class="field-row"><label class="field"><span>Точка выгрузки</span><select id="tf-dump">${option('', 'Не указана', t.dumpsiteId)}${Data.getDumpsites().map(d => option(d.id, d.name, t.dumpsiteId))}</select></label>
          <label class="field"><span>Отходы</span><select id="tf-waste">${option('', 'Не указаны', t.wasteTypeId)}${Waste.types().map(x => option(x.id, x.name, t.wasteTypeId))}</select></label></div>
        ${t.fill != null && html`<p class="muted small" style="margin-bottom:10px">Водитель указал заполнение: ${Math.round(t.fill * 100)}%.</p>`}
        <div class="field-row">${field('tf-volume', 'Объём в кузове, м³', t.volume ?? '', html`inputmode="decimal"`)}${field('tf-weight', 'Вес по весам или талону, т', t.weight ?? '', html`inputmode="decimal"`)}</div>
        <div class="field-row">${field('tf-ticket', 'Номер талона', t.ticket || '')}<label class="field"><span>Состояние</span><select id="tf-status" ${confirming ? 'disabled' : ''}>${Object.entries(STATUS).map(([k, [l]]) => option(k, l, confirming ? 'confirmed' : t.status))}</select></label></div>
        <label class="field"><span>Примечание</span><textarea id="tf-note" rows="2">${t.note || ''}</textarea></label>`
    });
  }

  async function removeTrip(trip) {
    if (!await UI.confirm('Удалить рейс?', 'Если рейс ошибочный, его можно отклонить: тогда он останется в списке.', 'Удалить', 'btn-danger')) return;
    Data.deleteTrip(trip.id);
    App.refresh();
  }

  async function tripPhoto({ id }) {
    const t = findTrip(id);
    if (!t) return;
    const url = await Data.photoUrl(t.photo);
    if (!App.user()) return;
    UI.modal({ title: `Фото · ${dumpName(t.dumpsiteId)}`, body: url ? html`<img class="shot" src="${url}" alt="Фото на точке выгрузки">` : UI.empty('camera', 'Фото недоступно'),
      actions: [{ label: 'Закрыть', kind: 'btn-accent' }] });
  }

  // ─── Водитель ─────────────────────────────────────────────
  const myVehicle = () => Data.getVehicleByDriver(App.user().id) || Data.getVehicleById(App.user().vehicleId);
  const myTrips = () => Data.getTrips().filter(t => t.driverId === App.user().id && Date.now() - Date.parse(t.arrivedAt) < 2 * 86400000)
    .sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt));

  function renderDriver() {
    const trips = myTrips();
    const today = trips.filter(t => dayOf(t) === localDate() && t.status !== 'rejected').length;
    set('driver-trips-list', html`<div class="hero"><div class="hero-meta"><span>Сегодня рейсов</span></div><h2>${today}</h2>
        <button class="btn btn-accent btn-block" data-action="reportDump" style="margin-top:14px">${icon('truck')}Отметить выгрузку</button></div>
      ${trips.length ? trips.map(t => {
        const [label, tone] = STATUS[t.status];
        return html`<article class="violation tone-${tone}"><div><b>${dumpName(t.dumpsiteId)}</b>
          <p class="muted small">${UI.dateTime(t.arrivedAt)} · ${SOURCE[t.source]}${t.volume != null && ` · ${round(Number(t.volume))} м³`}</p>
          <p>${Waste.typeTag(t.wasteTypeId)} ${UI.badge(label, tone)}</p></div>
          ${t.status === 'draft' && html`<button class="btn btn-accent btn-sm" data-action="reportDump" data-id="${t.id}">Заполнить</button>`}</article>`;
      }) : UI.empty('truck', 'Рейсов пока нет')}`);
  }

  function readPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('photo')); };
      img.onload = () => {
        const scale = Math.min(1, 900 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.55));
      };
      img.src = url;
    });
  }

  function reportDump({ id } = {}) {
    const car = myVehicle();
    if (!car) { UI.toast('За вами не закреплена машина', 'warn'); return; }
    const dumps = Data.getDumpsites().filter(d => d.active !== false);
    if (!dumps.length) { UI.toast('Диспетчер ещё не добавил точки выгрузки', 'warn', 5000); return; }
    const trip = id ? findTrip(id) : null;
    const near = [...dumps].sort((a, b) => UI.distance(car, a) - UI.distance(car, b))[0];
    const active = Data.getOrdersByDriver(App.user().id).find(o => o.status === 'in_progress');
    const waste = (trip && trip.wasteTypeId) || (active && active.wasteTypeId) || ((car.wasteTypes || []).length === 1 ? car.wasteTypes[0] : '');
    const dumpId = (trip && trip.dumpsiteId) || near.id;
    UI.modal({
      title: 'Выгрузка',
      body: html`<label class="field"><span>Точка выгрузки</span><select id="td-dump">${dumps.map(d => option(d.id, d.name, dumpId))}</select></label>
        <label class="field"><span>Отходы</span><select id="td-waste">${option('', 'Выберите', waste)}${Waste.types().filter(t => t.active !== false && (Waste.accepts(car.wasteTypes, t.id) || t.id === waste)).map(t => option(t.id, t.name, waste))}</select></label>
        <div class="field"><span>Заполнение кузова</span><div class="days">${FILLS.map(([v, l]) => html`<label><input type="radio" name="td-fill" value="${v}"><span>${l}</span></label>`)}</div></div>
        <div class="field-row">${field('td-weight', 'Вес по талону, т (если есть)', '', html`inputmode="decimal"`)}${field('td-ticket', 'Номер талона', '')}</div>
        <label class="field"><span>Фото на точке выгрузки</span><input type="file" id="td-photo" accept="image/*" capture="environment"></label>`,
      actions: [{ label: 'Отмена' }, { label: 'Отправить', kind: 'btn-accent', run: () => {
        const fill = document.querySelector('input[name="td-fill"]:checked');
        const file = $('td-photo').files[0];
        const data = { tripId: trip ? trip.id : null, dumpsiteId: val('td-dump'), wasteTypeId: val('td-waste'), fill: fill && Number(fill.value), weight: number('td-weight'), ticket: val('td-ticket') };
        if (!data.wasteTypeId) return fail('Выберите тип отходов');
        if (!fill) return fail('Укажите заполнение кузова');
        if (!inRange(data.weight, 0, 100)) return fail('Вес — до 100 тонн');
        if (!file) return fail('Сделайте фото на точке выгрузки');
        if (s.saving) return false;
        send(data, file);
      } }]
    });
  }

  async function send(data, file) {
    s.saving = true;
    UI.toast('Отправка…');
    try {
      let photo;
      try { photo = await readPhoto(file); }
      catch (e) { UI.toast('Не удалось прочитать фото', 'bad'); return; }
      if (await Data.submitTrip({ ...data, photo })) UI.toast('Выгрузка отправлена', 'ok');
    } finally {
      s.saving = false;
      if (App.user()) App.refresh();
    }
  }

  function setPreset({ days }) { s.from = daysAgo(Number(days)); s.to = localDate(); render(); }

  function init() {
    ['trip-vehicle', 'trip-waste', 'trip-dump', 'trip-status'].forEach(id => $(id).addEventListener('change', render));
    $('trip-group').addEventListener('change', e => { s.group = e.target.value; render(); });
    ['trip-from', 'trip-to'].forEach(id => $(id).addEventListener('change', e => {
      if (!e.target.value) return;
      const edge = id === 'trip-from' ? 'from' : 'to';
      s[edge] = e.target.value;
      if (s.from > s.to) s[edge === 'from' ? 'to' : 'from'] = e.target.value;
      render();
    }));
  }
  function leave() {
    s = blank();
    ['trip-vehicle', 'trip-waste', 'trip-dump', 'trip-status'].forEach(id => { $(id).value = ''; });
  }

  const views = {
    trips: { label: 'Рейсы', title: 'Рейсы и объёмы', icon: 'truck', render, badge: () => ['dispatcher', 'admin'].includes(App.user().role) ? Data.getTrips().filter(t => t.status === 'pending').length : 0 }
  };
  const driverViews = { 'driver-trips': { label: 'Выгрузка', title: 'Рейсы на выгрузку', icon: 'truck', render: renderDriver } };
  const actions = { addTrip: () => tripForm(), editTrip: ({ id }) => tripForm(findTrip(id)), confirmTrip, tripPhoto, reportDump, tripPreset: setPreset };

  return { views, driverViews, actions, init, leave, totals, tonnes, groupKey };
})();
