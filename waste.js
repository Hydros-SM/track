'use strict';

// Типы отходов, точки выгрузки и настройки машин
const Waste = (() => {
  const { html, set, $, icon } = UI;
  const blank = () => ({ map: null, layer: null, fitted: '', placing: false });
  let s = blank();

  const val = id => $(id).value.trim();
  const fail = message => { UI.toast(message, 'warn'); return false; };
  const option = (value, label, selected) => html`<option value="${value}" ${String(value) === String(selected) ? 'selected' : ''}>${label}</option>`;
  const field = (id, label, value, attrs = html``) => html`<label class="field"><span>${label}</span><input id="${id}" value="${value}" ${attrs}></label>`;
  // пустое поле — «не задано»; запятая допускается как разделитель дробной части
  const number = id => val(id) === '' ? null : Number(val(id).replace(',', '.'));
  const inRange = (n, min, max) => n === null || (Number.isFinite(n) && n >= min && n <= max);

  const types = () => Data.getWasteTypes().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const typeById = id => Data.getWasteTypes().find(t => t.id === id);
  const typeName = id => id ? (typeById(id) || { name: 'Тип удалён' }).name : '';
  const typeTag = id => {
    const t = id && typeById(id);
    return t ? html`<span class="waste-tag" style="--waste:${t.color}">${t.name}</span>` : '';
  };
  const typeList = ids => (ids && ids.length) ? ids.map(typeTag) : html`<span class="muted">любые</span>`;
  const checks = (name, selected) => html`<div class="checks">${types().filter(t => t.active !== false || selected.includes(t.id)).map(t =>
    html`<label class="check"><input type="checkbox" data-${name} value="${t.id}" ${selected.includes(t.id) ? 'checked' : ''}>${typeTag(t.id)}</label>`)}</div>`;
  const checked = name => [...document.querySelectorAll(`#modal [data-${name}]:checked`)].map(x => x.value);
  const accepts = (list, id) => !list || !list.length || list.includes(id);

  // ─── Раздел ───────────────────────────────────────────────
  function render() {
    const streams = Data.getStreams();
    set('waste-types-table', html`<table><thead><tr><th>Тип</th><th>Плотность</th><th>Площадок</th><th>Машин</th><th>Состояние</th><th></th></tr></thead><tbody>
      ${types().map(t => {
        const cars = Data.getVehicles().filter(v => v.wasteTypes && v.wasteTypes.includes(t.id)).length;
        return html`<tr><td>${typeTag(t.id)}</td><td class="num">${t.density ? `${t.density} т/м³` : '—'}</td>
          <td class="num">${streams.filter(c => c.wasteTypeId === t.id).length}</td><td class="num">${cars}</td>
          <td>${t.active === false ? UI.badge('Отключён', 'idle') : UI.badge('Используется', 'ok')}</td>
          <td class="tools"><button class="icon-btn" data-action="editType" data-id="${t.id}" title="Изменить" aria-label="Изменить">${icon('edit')}</button>
            <button class="icon-btn" data-action="deleteType" data-id="${t.id}" title="Удалить" aria-label="Удалить">${icon('trash')}</button></td></tr>`;
      })}</tbody></table>`);

    const dumps = Data.getDumpsites().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    set('dumps-table', dumps.length ? html`<table><thead><tr><th>Название</th><th>Принимает</th><th>Зона</th><th>Состояние</th><th></th></tr></thead><tbody>
      ${dumps.map(d => html`<tr><td><b>${d.name}</b><div class="muted small">${d.address}</div></td><td>${typeList(d.wasteTypes)}</td>
        <td class="num">${d.radius} м</td><td>${d.active === false ? UI.badge('Закрыта', 'idle') : UI.badge('Работает', 'ok')}</td>
        <td class="tools"><button class="icon-btn" data-action="editDump" data-id="${d.id}" title="Изменить" aria-label="Изменить">${icon('edit')}</button>
          <button class="icon-btn" data-action="deleteDump" data-id="${d.id}" title="Удалить" aria-label="Удалить">${icon('trash')}</button></td></tr>`)}</tbody></table>`
      : UI.empty('pin', 'Точек выгрузки пока нет', 'Добавьте полигон кнопкой или укажите его на карте.'));
    drawMap(dumps);
  }

  function drawMap(dumps) {
    if (!s.map) {
      s.map = Maps.create('dumps-map', 12);
      s.layer = L.layerGroup().addTo(s.map);
      s.map.on('click', e => { if (s.placing) { setPlacing(false); dumpForm(null, e.latlng); } });
    }
    s.map.invalidateSize();
    s.layer.clearLayers();
    dumps.forEach(d => {
      const color = Maps.color(d.active === false ? 'idle' : 'accent');
      L.circle([d.lat, d.lng], { radius: d.radius, color, fillOpacity: .2 })
        .bindTooltip(Maps.toHtml(html`<b>${d.name}</b>`)).on('click', () => { if (!s.placing) dumpForm(d); }).addTo(s.layer);
      L.circleMarker([d.lat, d.lng], { radius: 7, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 }).addTo(s.layer);
    });
    const key = dumps.map(d => d.id).join();
    if (dumps.length && key !== s.fitted) { s.map.fitBounds(dumps.map(d => [d.lat, d.lng]), { padding: [50, 50], maxZoom: 14 }); s.fitted = key; }
  }

  function setPlacing(on) {
    s.placing = on;
    $('dumps-place').classList.toggle('btn-accent', on);
    if (s.map) s.map.getContainer().style.cursor = on ? 'crosshair' : '';
  }
  function placeDump() {
    setPlacing(!s.placing);
    if (s.placing) UI.toast('Нажмите на карту там, где находится точка выгрузки');
  }

  // ─── Типы отходов ─────────────────────────────────────────
  function typeForm(type) {
    const t = type || { color: '#7b4fb0', active: true };
    UI.modal({
      title: type ? 'Тип отходов' : 'Новый тип отходов',
      body: html`${field('wt-name', 'Название', t.name || '')}
        <div class="field-row">${field('wt-color', 'Цвет метки', t.color, html`type="color"`)}${field('wt-density', 'Плотность, т/м³ (для расчёта тонн)', t.density ?? '', html`inputmode="decimal"`)}</div>
        <label class="check"><input type="checkbox" id="wt-active" ${t.active !== false ? 'checked' : ''}>Используется</label>`,
      actions: [{ label: 'Отмена' }, { label: 'Сохранить', kind: 'btn-accent', run: () => {
        const data = { name: val('wt-name'), color: val('wt-color'), density: number('wt-density'), active: $('wt-active').checked };
        if (!data.name) return fail('Укажите название');
        if (types().some(x => x.id !== t.id && x.name.toLowerCase() === data.name.toLowerCase())) return fail('Такой тип уже есть');
        if (!inRange(data.density, 0.001, 5)) return fail('Плотность — от 0 до 5 т/м³');
        if (type) Data.updateWasteType(type.id, data); else Data.addWasteType(data);
        UI.toast('Сохранено', 'ok');
        App.refresh();
      } }]
    });
  }

  async function deleteType({ id }) {
    const used = Data.getStreams().some(c => c.wasteTypeId === id) || Data.getOrders().some(o => o.wasteTypeId === id) ||
      Data.getVehicles().some(v => (v.wasteTypes || []).includes(id)) || Data.getDumpsites().some(d => (d.wasteTypes || []).includes(id));
    if (used) { UI.toast('Тип используется на площадках, в машинах или нарядах. Отключите его вместо удаления.', 'warn', 6000); return; }
    if (!await UI.confirm(`Удалить тип «${typeName(id)}»?`, 'Действие нельзя отменить.', 'Удалить', 'btn-danger')) return;
    Data.deleteWasteType(id);
    App.refresh();
  }

  // ─── Точки выгрузки ───────────────────────────────────────
  function dumpForm(dump, point) {
    const d = dump || { lat: point ? +point.lat.toFixed(6) : 52.9620, lng: point ? +point.lng.toFixed(6) : 63.1150, radius: 200, wasteTypes: [], active: true };
    let mini = null;
    UI.modal({
      title: dump ? 'Точка выгрузки' : 'Новая точка выгрузки',
      body: html`${field('dp-name', 'Название', d.name || '')}${field('dp-addr', 'Адрес', d.address || '')}
        <div class="field"><span>Принимает отходы (ничего не отмечено — любые)</span>${checks('dump-type', d.wasteTypes || [])}</div>
        ${field('dp-radius', 'Радиус зоны, м (въезд в неё будет считаться рейсом)', d.radius, html`type="number" min="30" max="2000"`)}
        <label class="check"><input type="checkbox" id="dp-active" ${d.active !== false ? 'checked' : ''}>Работает</label>
        <label class="field"><span>Примечания</span><textarea id="dp-notes" rows="2">${d.notes || ''}</textarea></label>
        <p class="muted small">Нажмите на карту, чтобы указать точку.</p><div id="dump-map" class="mini-map"></div>
        <div class="field-row">${field('dp-lat', 'Широта', d.lat, html`type="number" step="any"`)}${field('dp-lng', 'Долгота', d.lng, html`type="number" step="any"`)}</div>`,
      onClose: () => { if (mini) { mini.remove(); mini = null; } },
      actions: [{ label: 'Отмена' }, { label: 'Сохранить', kind: 'btn-accent', run: () => {
        const data = { name: val('dp-name'), address: val('dp-addr'), wasteTypes: checked('dump-type'), radius: Number(val('dp-radius')),
          active: $('dp-active').checked, notes: val('dp-notes'), lat: parseFloat(val('dp-lat')), lng: parseFloat(val('dp-lng')) };
        if (!data.name) return fail('Укажите название');
        if (!(Math.abs(data.lat) <= 90 && Math.abs(data.lng) <= 180)) return fail('Проверьте координаты');
        if (!(Number.isInteger(data.radius) && data.radius >= 30 && data.radius <= 2000)) return fail('Радиус — от 30 до 2000 метров');
        if (dump) Data.updateDumpsite(dump.id, data); else Data.addDumpsite(data);
        UI.toast('Сохранено', 'ok');
        App.refresh();
      } }]
    });
    mini = Maps.create('dump-map', 14);
    mini.setView([d.lat, d.lng], 14);
    const marker = L.circleMarker([d.lat, d.lng], { radius: 9, color: '#fff', weight: 2, fillColor: Maps.color('accent'), fillOpacity: 1 }).addTo(mini);
    mini.on('click', e => {
      marker.setLatLng(e.latlng);
      $('dp-lat').value = e.latlng.lat.toFixed(6);
      $('dp-lng').value = e.latlng.lng.toFixed(6);
    });
    const created = mini;
    setTimeout(() => { if (mini === created) created.invalidateSize(); }, 300);
  }

  async function deleteDump({ id }) {
    const d = Data.getDumpsites().find(x => x.id === id);
    if (!d || !await UI.confirm(`Удалить «${d.name}»?`, 'Чтобы временно не использовать точку, отметьте её как закрытую.', 'Удалить', 'btn-danger')) return;
    Data.deleteDumpsite(id);
    App.refresh();
  }

  // ─── Настройки машины ─────────────────────────────────────
  const SETTINGS = [
    ['bodyVolume', 'vs-volume', 'Объём кузова, м³', 0, 100], ['payload', 'vs-payload', 'Грузоподъёмность, т', 0, 100],
    ['compaction', 'vs-compaction', 'Коэффициент уплотнения', 1, 10], ['fuelPer100', 'vs-fuel', 'Расход, л на 100 км', 0, 200],
    ['fuelPerLift', 'vs-lift', 'Расход на контейнер, л', 0, 20], ['winterPercent', 'vs-winter', 'Зимняя надбавка, %', 0, 100]
  ];
  const vehicleFields = v => html`<div class="field"><span>Какие отходы возит (ничего не отмечено — любые)</span>${checks('car-type', v.wasteTypes || [])}</div>
    <div class="field-row">${SETTINGS.map(([key, id, label]) => field(id, label, v[key] ?? (key === 'compaction' ? 1 : ''), html`inputmode="decimal"`))}</div>`;
  // null — в форме ошибка, сообщение уже показано
  function readVehicle() {
    const data = { wasteTypes: checked('car-type') };
    for (const [key, id, label, min, max] of SETTINGS) {
      const n = number(id);
      if (!inRange(n, min, max)) { fail(`${label}: от ${min} до ${max}`); return null; }
      data[key] = key === 'compaction' ? n ?? 1 : n;
    }
    return data;
  }

  function vehicleHistory(id) {
    const v = Data.getVehicleById(id);
    if (!v) return;
    const labels = Object.fromEntries([...SETTINGS.map(([key, , label]) => [key, label]), ['wasteTypes', 'Типы отходов'], ['number', 'Гос. номер'], ['model', 'Модель']]);
    const show = (key, value) => key === 'wasteTypes' ? (value && value.length ? value.map(typeName).join(', ') : 'любые') : value ?? 'не задано';
    const rows = Data.getVehicleHistory().filter(h => h.vehicleId === id).sort((a, b) => b.changedAt.localeCompare(a.changedAt));
    UI.modal({
      title: `История настроек · ${v.number}`,
      body: rows.length ? rows.map(h => {
        const who = Data.getUserById(h.changedBy);
        return html`<div class="note"><b>${UI.dateTime(h.changedAt)}</b> · ${who ? who.name : 'пользователь не указан'}
          ${Object.entries(h.changes).map(([key, [from, to]]) => html`<div class="small">${labels[key] || key}: ${show(key, from)} → ${show(key, to)}</div>`)}</div>`;
      }) : UI.empty('list', 'Изменений пока не было'),
      actions: [{ label: 'Закрыть', kind: 'btn-accent' }]
    });
  }

  function leave() {
    if (s.map) s.map.remove();
    s = blank();
    $('dumps-place').classList.remove('btn-accent');
  }

  const views = { waste: { label: 'Отходы', title: 'Отходы и точки выгрузки', icon: 'trash', render } };
  const actions = {
    addType: () => typeForm(), editType: ({ id }) => typeForm(typeById(id)), deleteType,
    addDump: () => dumpForm(), editDump: ({ id }) => dumpForm(Data.getDumpsites().find(d => d.id === id)), deleteDump, placeDump
  };

  return { views, actions, leave, types, typeName, typeTag, typeList, accepts, vehicleFields, readVehicle, vehicleHistory };
})();
