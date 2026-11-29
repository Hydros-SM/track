'use strict';

// Площадки сбора мусора и график вывоза (диспетчер и администратор)
const Sites = (() => {
  const { html, set, $, icon } = UI;
  const TYPES = ['Евроконтейнер 1,1 м³', 'Евроконтейнер 0,66 м³', 'Металлический 0,75 м³', 'Бункер 8 м³', 'Заглублённый', 'Раздельный сбор'];
  const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const PRECISION = { osm: 'отметка на карте', house: 'по адресу дома', near: 'по соседнему дому' };

  const blank = () => ({ map: null, layer: null, fitted: '', selected: new Set(), placing: false, day: '', generating: false });
  let s = blank();

  const val = id => $(id).value.trim();
  const fail = message => { UI.toast(message, 'warn'); return false; };
  const option = (value, label, selected) => html`<option value="${value}" ${String(value) === String(selected) ? 'selected' : ''}>${label}</option>`;
  const unique = list => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
  const days = site => site.scheduleDays || [];
  const isActive = site => site.active !== false;
  const streams = siteId => Data.getStreamsBySite(siteId);
  const dayText = (d, time) => {
    if (!d.length) return '';
    const text = d.length === 7 ? 'ежедневно' : [...d].sort().map(n => DAYS[n - 1]).join(', ');
    return time ? `${text} в ${time}` : text;
  };
  // wasteId — только этот тип отходов
  const containers = (site, wasteId) => streams(site.id).filter(c => c.count > 0 && (!wasteId || c.wasteTypeId === wasteId))
    .map(c => `${c.count} × ${c.kind || 'тип не указан'} (${Waste.typeName(c.wasteTypeId)})`).join('; ');
  const containerCount = (site, wasteId) => streams(site.id).filter(c => !wasteId || c.wasteTypeId === wasteId).reduce((n, c) => n + (c.count || 0), 0);
  const hasSchedule = site => streams(site.id).some(c => c.active !== false && c.scheduleDays.length);
  const scheduleText = site => streams(site.id).filter(c => c.scheduleDays.length)
    .map(c => `${Waste.typeName(c.wasteTypeId)}: ${dayText(c.scheduleDays, c.scheduleTime)}${c.active === false ? ' (отключён)' : ''}`).join('; ') || 'не задан';
  const openOrders = ids => Data.getOrders().filter(o => o.status !== 'completed' && o.sites.some(id => ids.includes(id)));

  const dayPicker = selected => html`<div class="days">${DAYS.map((label, i) => html`<label><input type="checkbox" data-day value="${i + 1}" ${selected.includes(i + 1) ? 'checked' : ''}><span>${label}</span></label>`)}</div>`;
  const pickedDays = (root = $('modal')) => [...root.querySelectorAll('[data-day]:checked')].map(x => Number(x.value));
  const kindOptions = selected => [option('', 'Не указан', selected), unique([...TYPES, selected]).map(t => option(t, t, selected))];
  const wasteOptions = selected => Waste.types().filter(t => t.active !== false || t.id === selected).map(t => option(t.id, t.name, selected));

  // Изменился ли уже существующий график
  const scheduleChanged = (old, row) => Boolean(old) && ['scheduleDays', 'scheduleTime', 'active'].some(k =>
    k in row && JSON.stringify(k === 'scheduleDays' ? [...row[k]].sort() : row[k]) !== JSON.stringify(k === 'scheduleDays' ? [...(old[k] || [])].sort() : old[k]));

  // Строка «тип отходов» в карточке площадки
  function streamRow(c) {
    const row = document.createElement('fieldset');
    row.className = 'stream';
    set(row, html`<div class="field-row"><label class="field"><span>Отходы</span><select data-s="wasteTypeId">${wasteOptions(c.wasteTypeId)}</select></label>
        <label class="field"><span>Контейнеры</span><select data-s="kind">${kindOptions(c.kind || '')}</select></label></div>
      <div class="field-row"><label class="field"><span>Количество</span><input data-s="count" type="number" min="0" max="100" value="${c.count || 0}"></label>
        <label class="field"><span>Желательное время</span><input data-s="scheduleTime" type="time" value="${c.scheduleTime || ''}"></label></div>
      <div class="field"><span>Дни вывоза</span>${dayPicker(c.scheduleDays || [])}</div>
      <div class="field-row"><label class="check"><input type="checkbox" data-s="active" ${c.active !== false ? 'checked' : ''}>График действует</label>
        <button type="button" class="btn btn-ghost btn-sm" data-remove>Убрать этот тип</button></div>`);
    row.querySelector('[data-remove]').addEventListener('click', () => row.remove());
    return row;
  }
  function readStreams() {
    return [...document.querySelectorAll('#sf-streams .stream')].map(row => {
      const get = name => row.querySelector(`[data-s="${name}"]`);
      return { wasteTypeId: get('wasteTypeId').value, kind: get('kind').value, count: Number(get('count').value || 0),
        scheduleTime: get('scheduleTime').value, scheduleDays: pickedDays(row), active: get('active').checked };
    });
  }
  const districtList = () => html`<datalist id="district-options">${unique(Data.getSites().map(x => x.district)).map(d => html`<option value="${d}"></option>`)}</datalist>`;

  // ─── Список и карта ───────────────────────────────────────
  function filtered() {
    const q = val('sites-search').toLowerCase();
    const [district, waste, state] = ['sites-district', 'sites-type', 'sites-state'].map(val);
    return Data.getSites().filter(x =>
      (!q || `${x.name} ${x.address} ${x.district} ${x.notes || ''}`.toLowerCase().includes(q)) &&
      (!district || x.district === district) && (!waste || streams(x.id).some(c => c.wasteTypeId === waste)) &&
      (!state || (state === 'noschedule' && !hasSchedule(x)) || (state === 'unverified' && x.verified === false) ||
        (state === 'off' && !isActive(x)) || (state === 'nocontainers' && !containerCount(x))));
  }

  function refreshSelect(id, items, first) {
    const keep = $(id).value;
    set(id, [option('', first, ''), items.map(([value, label]) => option(value, label, ''))]);
    $(id).value = items.some(([value]) => value === keep) ? keep : '';
  }

  function renderSites() {
    const all = Data.getSites();
    refreshSelect('sites-district', unique(all.map(x => x.district)).map(d => [d, d]), 'Все участки');
    refreshSelect('sites-type', Waste.types().map(t => [t.id, t.name]), 'Все отходы');
    const kpi = (n, label, t) => html`<div class="kpi tone-${t}"><b>${n}</b><span>${label}</span></div>`;
    set('sites-summary', [
      kpi(all.length, 'площадок', 'info'),
      kpi(all.reduce((sum, x) => sum + containerCount(x), 0), 'контейнеров', 'ok'),
      kpi(all.filter(x => isActive(x) && !hasSchedule(x)).length, 'без графика', 'warn'),
      kpi(all.filter(x => x.verified === false).length, 'не проверено на месте', 'bad')
    ]);

    const list = filtered();
    const ids = new Set(all.map(x => x.id));
    s.selected.forEach(id => { if (!ids.has(id)) s.selected.delete(id); });
    set('sites-table', list.length ? html`<table><thead><tr>
        <th><input type="checkbox" data-select-all aria-label="Выбрать все найденные" ${list.every(x => s.selected.has(x.id)) ? 'checked' : ''}></th>
        <th>Площадка</th><th>Участок</th><th>Контейнеры</th><th>График</th><th>Состояние</th><th></th></tr></thead><tbody>
      ${list.map(x => html`<tr>
        <td><input type="checkbox" data-select="${x.id}" aria-label="Выбрать" ${s.selected.has(x.id) ? 'checked' : ''}></td>
        <td><b>${x.name}</b><div class="muted small">${x.address}</div></td>
        <td>${x.district}</td><td>${streams(x.id).length ? streams(x.id).map(c => html`<div>${Waste.typeTag(c.wasteTypeId)} <span class="small">${c.count} × ${c.kind || 'тип не указан'}</span></div>`) : html`<span class="muted">не указаны</span>`}</td>
        <td class="small">${scheduleText(x)}</td>
        <td>${!isActive(x) ? UI.badge('Отключена', 'idle') : x.verified === false ? UI.badge('Проверить', 'warn') : UI.badge('Работает', 'ok')}</td>
        <td class="tools">
          <button class="icon-btn" data-action="showSite" data-id="${x.id}" title="Показать на карте" aria-label="Показать на карте">${icon('pin')}</button>
          <button class="icon-btn" data-action="editSite" data-id="${x.id}" title="Изменить" aria-label="Изменить">${icon('edit')}</button>
          <button class="icon-btn" data-action="deleteSite" data-id="${x.id}" title="Удалить" aria-label="Удалить">${icon('trash')}</button></td></tr>`)}
      </tbody></table>` : UI.empty('pin', 'Площадки не найдены', 'Измените фильтры или добавьте площадку.'));
    $('sites-bulk').disabled = !s.selected.size;
    $('sites-bulk').textContent = s.selected.size ? `Изменить выбранные (${s.selected.size})` : 'Изменить выбранные';
    drawMap(list);
  }

  function drawMap(list) {
    if (!s.map) {
      s.map = Maps.create('sites-map', 13);
      s.layer = L.layerGroup().addTo(s.map);
      s.map.on('click', e => { if (s.placing) { setPlacing(false); siteForm(null, e.latlng); } });
    }
    s.map.invalidateSize();
    s.layer.clearLayers();
    list.forEach(x => {
      const tone = !isActive(x) ? 'idle' : x.verified === false ? 'warn' : hasSchedule(x) ? 'ok' : 'info';
      L.circleMarker([x.lat, x.lng], { radius: 8, color: '#fff', weight: 2, fillColor: Maps.color(tone), fillOpacity: 1 })
        .bindTooltip(Maps.toHtml(html`<b>${x.name}</b><br>${containers(x) || 'контейнеры не указаны'}<br>График: ${scheduleText(x)}`))
        .on('click', () => { if (!s.placing) siteForm(x); })
        .addTo(s.layer);
    });
    // карту подгоняем только при смене набора, чтобы не мешать просмотру
    const key = list.map(x => x.id).join();
    if (list.length && key !== s.fitted) { s.map.fitBounds(list.map(x => [x.lat, x.lng]), { padding: [30, 30], maxZoom: 16 }); s.fitted = key; }
  }

  function setPlacing(on) {
    s.placing = on;
    $('sites-place').classList.toggle('btn-accent', on);
    if (s.map) s.map.getContainer().style.cursor = on ? 'crosshair' : '';
  }
  function placeSite() {
    setPlacing(!s.placing);
    if (s.placing) UI.toast('Нажмите на карту там, где стоит площадка');
  }
  function showSite({ id }) {
    const x = Data.getSiteById(id);
    if (!x) return;
    s.map.setView([x.lat, x.lng], 17);
    $('sites-map').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ─── Карточка площадки ────────────────────────────────────
  function siteForm(site, point) {
    const x = site || { lat: point ? +point.lat.toFixed(6) : 52.9620, lng: point ? +point.lng.toFixed(6) : 63.1150, geofenceRadius: 80, active: true, verified: true };
    const field = (id, label, value, attrs = html``) => html`<label class="field"><span>${label}</span><input id="${id}" value="${value}" ${attrs}></label>`;
    const body = html`
      ${field('sf-name', 'Название', x.name || '')}${field('sf-addr', 'Адрес', x.address || '')}
      <div class="field-row">${field('sf-district', 'Участок', x.district || '', html`list="district-options"`)}${field('sf-radius', 'Радиус геозоны, м', x.geofenceRadius, html`type="number" min="20" max="300"`)}</div>${districtList()}
      <div class="field-row"><label class="check"><input type="checkbox" id="sf-active" ${isActive(x) ? 'checked' : ''}>Участвует в графике</label>
        <label class="check"><input type="checkbox" id="sf-verified" ${x.verified !== false ? 'checked' : ''}>Проверена на месте</label></div>
      <div class="field"><span>Контейнеры и график по типам отходов</span><div id="sf-streams"></div>
        <button type="button" class="btn btn-ghost btn-sm" id="sf-add-stream">Добавить тип отходов</button></div>
      ${site && html`<label class="field"><span>Причина изменения графика (нужна, если меняете дни, время или действие)</span><input id="sf-reason"></label>`}
      <label class="field"><span>Примечания</span><textarea id="sf-notes" rows="2">${x.notes || ''}</textarea></label>
      <p class="muted small">Нажмите на карту, чтобы уточнить точку.</p><div id="site-map" class="mini-map"></div>
      <div class="field-row">${field('sf-lat', 'Широта', x.lat, html`type="number" step="any"`)}${field('sf-lng', 'Долгота', x.lng, html`type="number" step="any"`)}</div>`;
    let mini = null;
    UI.modal({
      title: site ? 'Площадка' : 'Новая площадка', body,
      onClose: () => { if (mini) { mini.remove(); mini = null; } },
      actions: [{ label: 'Отмена' }, { label: 'Сохранить', kind: 'btn-accent', run: () => {
        const data = {
          name: val('sf-name'), district: val('sf-district'), lat: parseFloat(val('sf-lat')), lng: parseFloat(val('sf-lng')),
          geofenceRadius: Number(val('sf-radius')), active: $('sf-active').checked, verified: $('sf-verified').checked, notes: val('sf-notes')
        };
        const rows = readStreams();
        data.address = val('sf-addr') || data.name;
        if (!data.name || !data.district) return fail('Укажите название и участок');
        if (!(Math.abs(data.lat) <= 90 && Math.abs(data.lng) <= 180)) return fail('Проверьте координаты');
        if (!(Number.isInteger(data.geofenceRadius) && data.geofenceRadius >= 20 && data.geofenceRadius <= 300)) return fail('Радиус — от 20 до 300 метров');
        if (rows.some(c => !(Number.isInteger(c.count) && c.count >= 0 && c.count <= 100))) return fail('Контейнеров — от 0 до 100');
        if (new Set(rows.map(c => c.wasteTypeId)).size !== rows.length) return fail('Каждый тип отходов указывается один раз');
        if (site) {
          const changed = rows.filter(row => scheduleChanged(streams(site.id).find(c => c.wasteTypeId === row.wasteTypeId), row));
          const reason = val('sf-reason');
          if (changed.length && !reason) return fail('Укажите причину изменения графика');
          changed.forEach(row => { row.changeReason = reason; });
        }
        const saved = site ? (Data.updateSite(site.id, data), site) : Data.addSite({ ...data, source: 'manual' });
        Data.saveStreams(saved.id, rows);
        UI.toast('Площадка сохранена', 'ok');
        App.refresh();
      } }]
    });
    const current = site ? streams(site.id) : [{ wasteTypeId: (Waste.types().find(t => t.id === 'household') || Waste.types()[0] || {}).id, count: 1, kind: TYPES[0] }];
    current.filter(c => c.wasteTypeId).forEach(c => $('sf-streams').appendChild(streamRow(c)));
    $('sf-add-stream').addEventListener('click', () => {
      const used = new Set(readStreams().map(c => c.wasteTypeId));
      const free = Waste.types().find(t => t.active !== false && !used.has(t.id));
      if (!free) { UI.toast('Все типы отходов уже добавлены', 'warn'); return; }
      $('sf-streams').appendChild(streamRow({ wasteTypeId: free.id, count: 1 }));
    });
    mini = Maps.create('site-map', 16);
    mini.setView([x.lat, x.lng], 16);
    const marker = L.circleMarker([x.lat, x.lng], { radius: 9, color: '#fff', weight: 2, fillColor: Maps.color('accent'), fillOpacity: 1 }).addTo(mini);
    mini.on('click', e => {
      marker.setLatLng(e.latlng);
      $('sf-lat').value = e.latlng.lat.toFixed(6);
      $('sf-lng').value = e.latlng.lng.toFixed(6);
    });
    const created = mini;
    setTimeout(() => { if (mini === created) created.invalidateSize(); }, 300);
  }

  async function removeSites(ids) {
    const busy = openOrders(ids);
    if (busy.length) { UI.toast(`Сначала закройте наряды ${busy.map(o => '№' + o.number).join(', ')}`, 'warn', 6000); return; }
    const title = ids.length === 1 ? `Удалить «${(Data.getSiteById(ids[0]) || {}).name}»?` : `Удалить площадок: ${ids.length}?`;
    if (!await UI.confirm(title, 'Действие нельзя отменить. Чтобы только исключить из графика, отключите площадку.', 'Удалить', 'btn-danger')) return;
    ids.forEach(id => { Data.deleteSite(id); s.selected.delete(id); });
    UI.toast('Удалено', 'ok');
    App.refresh();
  }

  // ─── Групповое изменение ──────────────────────────────────
  function bulkEdit() {
    const ids = [...s.selected];
    if (!ids.length) return;
    UI.modal({
      title: `Выбрано площадок: ${ids.length}`,
      body: html`<p class="muted small" style="margin-bottom:12px">Меняются только заполненные поля.</p>
        <label class="field"><span>Участок</span><input id="bf-district" list="district-options" placeholder="не менять"></label>${districtList()}
        <label class="field"><span>Контейнеры какого типа отходов менять</span><select id="bf-waste">${option('', 'не менять контейнеры', '')}${wasteOptions('')}</select></label>
        <div class="field-row"><label class="field"><span>Количество</span><input id="bf-count" type="number" min="0" max="100" placeholder="не менять"></label>
          <label class="field"><span>Контейнеры</span><select id="bf-type">${option('', 'не менять', '')}${TYPES.map(t => option(t, t, ''))}</select></label></div>
        <label class="check"><input type="checkbox" id="bf-schedule">Изменить дни и время</label>
        <div class="field">${dayPicker([])}</div>
        <label class="field"><span>Желательное время</span><input id="bf-time" type="time"></label>
        <label class="field"><span>Причина изменения графика</span><input id="bf-reason"></label>
        <label class="check"><input type="checkbox" id="bf-remove">Убрать этот тип отходов у выбранных площадок</label>
        <div class="field-row"><label class="field"><span>Участие в графике</span><select id="bf-active">${option('', 'не менять', '')}${option('1', 'участвуют', '')}${option('0', 'отключены', '')}</select></label>
          <label class="field"><span>Проверка на месте</span><select id="bf-verified">${option('', 'не менять', '')}${option('1', 'проверены', '')}${option('0', 'не проверены', '')}</select></label></div>`,
      actions: [
        { label: 'Удалить выбранные', kind: 'btn-danger', run: () => { removeSites(ids); return false; } },
        { label: 'Отмена' },
        { label: 'Применить', kind: 'btn-accent', run: () => {
          const data = {};
          if (val('bf-district')) data.district = val('bf-district');
          const waste = $('bf-waste').value;
          const stream = {};
          if (val('bf-count') !== '') {
            const n = Number(val('bf-count'));
            if (!(Number.isInteger(n) && n >= 0 && n <= 100)) return fail('Контейнеров — от 0 до 100');
            stream.count = n;
          }
          if ($('bf-type').value) stream.kind = $('bf-type').value;
          if ($('bf-schedule').checked) { stream.scheduleDays = pickedDays(); stream.scheduleTime = val('bf-time'); stream.active = true; }
          const remove = $('bf-remove').checked;
          if (!waste && (remove || Object.keys(stream).length)) return fail('Выберите тип отходов');
          if (waste && !remove && !Object.keys(stream).length) return fail('Укажите, что менять у контейнеров');
          if ($('bf-active').value) data.active = $('bf-active').value === '1';
          if ($('bf-verified').value) data.verified = $('bf-verified').value === '1';
          if (!Object.keys(data).length && !waste) return fail('Нечего менять');
          const reason = val('bf-reason');
          const affectsSchedule = waste && !remove && ids.some(id => scheduleChanged(streams(id).find(c => c.wasteTypeId === waste), stream));
          if (affectsSchedule && !reason) return fail('Укажите причину изменения графика');
          ids.forEach(id => {
            if (Object.keys(data).length) Data.updateSite(id, data);
            if (!waste) return;
            const rows = streams(id);
            const others = rows.filter(c => c.wasteTypeId !== waste);
            const old = rows.find(c => c.wasteTypeId === waste);
            const next = { ...old, wasteTypeId: waste, ...stream };
            if (scheduleChanged(old, stream)) next.changeReason = reason;
            Data.saveStreams(id, remove ? others : [...others, next]);
          });
          s.selected.clear();
          UI.toast(`Изменено площадок: ${ids.length}`, 'ok');
          App.refresh();
        } }
      ]
    });
  }

  // ─── Справочник Рудного ───────────────────────────────────
  function importDirectory() {
    const existing = Data.getSites();
    const exists = item => existing.some(x => x.name.toLowerCase() === item.name.toLowerCase() || UI.distance(x, item) < 25);
    const fresh = RUDNY_SITES.filter(item => !exists(item));
    if (!fresh.length) { UI.toast('Все площадки справочника уже добавлены'); return; }
    UI.modal({
      title: 'Справочник площадок Рудного',
      body: html`<p class="note small">Источники: список стоянок одного перевозчика (iagorod.kz, январь 2023) и OpenStreetMap, © участники OpenStreetMap (ODbL). Список неполный и мог устареть. Площадки добавятся с пометкой «Проверить», без графика.</p>
        <label class="check"><input type="checkbox" id="import-all" checked><b>Выбрать все (${fresh.length})</b></label>
        <div class="pick-list">${fresh.map(item => html`<label class="check"><input type="checkbox" data-import value="${item.ref}" checked>
          <span class="stop-info"><b>${item.name}</b><span>${PRECISION[item.precision]}${item.houses && ` · дома: ${item.houses}`}</span></span></label>`)}</div>
        ${RUDNY_MISSING.length > 0 && html`<p class="muted small">Не найдены на карте, добавьте вручную: ${RUDNY_MISSING.join('; ')}.</p>`}`,
      actions: [{ label: 'Отмена' }, { label: 'Добавить', kind: 'btn-accent', run: () => {
        const refs = new Set([...document.querySelectorAll('#modal [data-import]:checked')].map(x => x.value));
        if (!refs.size) return fail('Ничего не выбрано');
        fresh.filter(item => refs.has(item.ref)).forEach(item => Data.addSite({
          name: item.name, address: item.name, district: item.district, lat: item.lat, lng: item.lng, geofenceRadius: item.precision === 'osm' ? 80 : 150,
          active: true, verified: false,
          source: item.ref, notes: [item.houses && `Дома: ${item.houses}`, `Координаты: ${PRECISION[item.precision]}`].filter(Boolean).join('. ')
        }));
        UI.toast(`Добавлено площадок: ${refs.size}`, 'ok');
        App.refresh();
      } }]
    });
    $('import-all').addEventListener('change', e => document.querySelectorAll('#modal [data-import]').forEach(x => { x.checked = e.target.checked; }));
  }

  // ─── График и автоматические наряды ───────────────────────
  const addDays = (day, n) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return localDate(d); };
  const isoDay = day => new Date(day + 'T12:00:00').getDay() || 7;
  const activeType = id => Waste.types().some(t => t.id === id && t.active !== false);
  // Пары «площадка + тип отходов», которые надо вывезти в этот день
  const dueStreams = (day, wasteId) => {
    const sites = new Map(Data.getSites().filter(isActive).map(x => [x.id, x]));
    return Data.getStreams().filter(c => c.active !== false && sites.has(c.siteId) && activeType(c.wasteTypeId) &&
      c.scheduleDays.includes(isoDay(day)) && (!wasteId || c.wasteTypeId === wasteId)).map(c => ({ ...c, site: sites.get(c.siteId) }));
  };
  const dueSites = (day, wasteId) => [...new Map(dueStreams(day, wasteId).map(c => [c.siteId, c.site])).values()];
  // наряд без типа отходов закрывает площадку по всем типам
  const orderFor = (day, siteId, wasteId) => Data.getOrders().find(o => o.date === day && o.sites.includes(siteId) && (!wasteId || !o.wasteTypeId || o.wasteTypeId === wasteId));
  const coveredIds = (day, wasteId) => new Set(Data.getOrders().filter(o => o.date === day && (!wasteId || !o.wasteTypeId || o.wasteTypeId === wasteId)).flatMap(o => o.sites));

  function renderSchedule() {
    if (!s.day) s.day = localDate();
    $('schedule-date').value = s.day;
    set('schedule-week', Array.from({ length: 7 }, (_, i) => {
      const day = addDays(localDate(), i);
      const due = dueStreams(day);
      const left = due.filter(c => !orderFor(day, c.siteId, c.wasteTypeId)).length;
      return html`<button class="day-card ${day === s.day ? 'active' : ''} tone-${!due.length ? 'idle' : left ? 'warn' : 'ok'}" data-action="pickDay" data-day-value="${day}">
        <span>${new Date(day + 'T12:00:00').toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
        <b>${due.length}</b><span class="small">вывозов · ${due.reduce((n, c) => n + (c.count || 0), 0)} конт.</span>
        <span class="small">${!due.length ? 'вывоза нет' : left ? `без наряда: ${left}` : 'всё в нарядах'}</span></button>`;
    }));

    const due = dueStreams(s.day);
    const drivers = Data.getDrivers();
    const vehicles = Data.getVehicles();
    const pairs = new Map();
    Data.getStreams().forEach(c => {
      const site = Data.getSiteById(c.siteId);
      if (site && activeType(c.wasteTypeId)) pairs.set(`${site.district}|${c.wasteTypeId}`, [site.district, c.wasteTypeId]);
    });
    const rows = [...pairs.values()].sort((a, b) => a[0].localeCompare(b[0], 'ru', { numeric: true }) || Waste.typeName(a[1]).localeCompare(Waste.typeName(b[1]), 'ru')).map(([district, waste]) => {
      const route = Data.getRoute(district, waste) || {};
      const here = due.filter(c => c.site.district === district && c.wasteTypeId === waste);
      const left = here.filter(c => !orderFor(s.day, c.siteId, waste)).length;
      const car = vehicles.find(v => v.id === route.vehicleId);
      const ready = route.driverId && car && Waste.accepts(car.wasteTypes, waste);
      const attrs = html`data-district="${district}" data-waste="${waste}"`;
      return html`<tr><td><b>${district}</b></td><td>${Waste.typeTag(waste)}</td><td class="num">${here.length}${left > 0 && html` <span class="muted small">(без наряда ${left})</span>`}</td>
        <td><select data-route="driverId" ${attrs} aria-label="Водитель">${option('', 'Не назначен', route.driverId || '')}${drivers.map(d => option(d.id, d.name, route.driverId))}</select></td>
        <td><select data-route="vehicleId" ${attrs} aria-label="Машина">${option('', 'Не назначена', route.vehicleId || '')}${vehicles.filter(v => Waste.accepts(v.wasteTypes, waste) || v.id === route.vehicleId).map(v => option(v.id, v.number, route.vehicleId))}</select></td>
        <td><input type="number" class="short" min="1" max="100" value="${route.maxSites || 20}" data-route="maxSites" ${attrs} aria-label="Площадок в наряде"></td>
        <td><label class="check"><input type="checkbox" data-route="auto" ${attrs} ${route.auto ? 'checked' : ''}>Авто</label></td>
        <td>${ready ? UI.badge(route.auto ? 'Автоматически' : 'По кнопке', route.auto ? 'ok' : 'info') : UI.badge(car && !Waste.accepts(car.wasteTypes, waste) ? 'Машина не подходит' : 'Нет исполнителя', here.length ? 'bad' : 'idle')}</td></tr>`;
    });
    set('schedule-routes', rows.length ? html`<table><thead><tr><th>Участок</th><th>Отходы</th><th>К вывозу</th><th>Водитель</th><th>Машина</th><th>Площадок в наряде</th><th>Ежедневно</th><th>Режим</th></tr></thead><tbody>${rows}</tbody></table>`
      : UI.empty('route', 'Графиков пока нет', 'Добавьте площадкам контейнеры и дни вывоза.'));

    set('schedule-due', due.length ? html`<table><thead><tr><th>Площадка</th><th>Участок</th><th>Отходы</th><th>Контейнеры</th><th>Время</th><th>Наряд</th></tr></thead><tbody>
      ${due.map(c => {
        const order = orderFor(s.day, c.siteId, c.wasteTypeId);
        return html`<tr><td><b>${c.site.name}</b></td><td>${c.site.district}</td><td>${Waste.typeTag(c.wasteTypeId)}</td><td>${c.count ? `${c.count} × ${c.kind || 'тип не указан'}` : '—'}</td><td class="num">${c.scheduleTime || '—'}</td>
          <td>${order ? html`<button class="btn btn-ghost btn-sm" data-action="openOrder" data-id="${order.id}">№${order.number}</button>` : UI.badge('Без наряда', 'warn')}</td></tr>`;
      })}</tbody></table>` : UI.empty('check', 'На этот день вывоз не запланирован', 'Дни вывоза задаются в карточке площадки или групповым изменением.'));
    Reports.renderAdvice();
    $('schedule-generate').disabled = s.generating || s.day < localDate() || !due.some(c => !orderFor(s.day, c.siteId, c.wasteTypeId));
  }

  function pickDay({ dayValue }) { s.day = dayValue; renderSchedule(); }

  async function generate() {
    if (s.generating) return;
    const session = s;
    session.generating = true;
    renderSchedule();
    try {
      const result = await Data.generateOrders(session.day);
      if (session !== s) return;
      const missing = result.unassigned || [];
      UI.toast(`Создано нарядов: ${result.created}, площадок: ${result.sites}${missing.length ? `. Без исполнителя: ${missing.join(', ')}` : ''}`, missing.length ? 'warn' : 'ok', 7000);
    } catch (e) { /* сообщение уже показано */ }
    finally {
      session.generating = false;
      if (session === s && App.user()) App.refresh();
    }
  }

  function init() {
    $('sites-search').addEventListener('input', renderSites);
    ['sites-district', 'sites-type', 'sites-state'].forEach(id => $(id).addEventListener('change', renderSites));
    $('sites-table').addEventListener('change', e => {
      const box = e.target;
      if (box.dataset.select) s.selected[box.checked ? 'add' : 'delete'](box.dataset.select);
      else if (box.matches('[data-select-all]')) filtered().forEach(x => s.selected[box.checked ? 'add' : 'delete'](x.id));
      else return;
      renderSites();
    });
    $('schedule-date').addEventListener('change', e => { if (e.target.value) { s.day = e.target.value; renderSchedule(); } });
    $('schedule-routes').addEventListener('change', e => {
      const { route, district, waste } = e.target.dataset;
      if (!route) return;
      let value = e.target.type === 'checkbox' ? e.target.checked : e.target.value || null;
      if (route === 'maxSites') value = Math.min(100, Math.max(1, Math.round(Number(value)) || 20));
      const fields = { [route]: value };
      // машина водителя подставляется сама
      if (route === 'driverId' && value && !(Data.getRoute(district, waste) || {}).vehicleId) {
        const vehicle = Data.getVehicleByDriver(value);
        if (vehicle && Waste.accepts(vehicle.wasteTypes, waste)) fields.vehicleId = vehicle.id;
      }
      Data.setRoute(district, waste, fields);
      renderSchedule();
    });
  }

  function leave() {
    if (s.map) s.map.remove();
    s = blank();
    $('sites-place').classList.remove('btn-accent');
    ['sites-search', 'sites-district', 'sites-type', 'sites-state'].forEach(id => { $(id).value = ''; });
  }

  const views = {
    sites: { label: 'Площадки', title: 'Площадки сбора мусора', icon: 'pin', render: renderSites },
    schedule: { label: 'График', title: 'График вывоза', icon: 'calendar', render: renderSchedule }
  };
  const actions = {
    addSite: () => siteForm(), editSite: ({ id }) => siteForm(Data.getSiteById(id)), deleteSite: ({ id }) => removeSites([id]),
    showSite, placeSite, bulkEdit, importDirectory, pickDay, generateOrders: generate
  };

  return { views, actions, init, leave, containers, dueStreams, dueSites, coveredIds };
})();
