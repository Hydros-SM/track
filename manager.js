'use strict';

const Manager = (() => {
  const { html, set, $ } = UI;
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };
  const blank = () => ({ fleet: null, charts: {}, from: daysAgo(6), to: localDate() });
  let s = blank();

  const PRESETS = [['Сегодня', 0], ['7 дней', 6], ['30 дней', 29]];

  function renderPeriod() {
    document.querySelectorAll('.period').forEach(el => set(el, html`
      ${PRESETS.map(([label, n]) => html`<button class="btn btn-ghost btn-sm ${s.from === daysAgo(n) && s.to === localDate() ? 'active' : ''}" data-action="setPeriod" data-days="${n}">${label}</button>`)}
      <input type="date" data-period="from" value="${s.from}" aria-label="Начало периода"><span class="muted">—</span>
      <input type="date" data-period="to" value="${s.to}" aria-label="Конец периода">`));
  }
  function setPeriod({ days }) { s.from = daysAgo(Number(days)); s.to = localDate(); App.refresh(); }
  function setDate(edge, day) {
    if (!day) return;
    s[edge] = day;
    if (s.from > s.to) s[edge === 'from' ? 'to' : 'from'] = day;
    App.refresh();
  }

  // Все цифры за выбранный период
  function period() {
    const orders = Data.getOrders().filter(o => o.date >= s.from && o.date <= s.to).sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
    const ids = new Set(orders.map(o => o.id));
    const visits = Data.getVisits().filter(v => ids.has(v.orderId));
    const violations = Data.getViolations().filter(v => ids.has(v.orderId));
    return { orders, visits, violations };
  }
  const count = (list, status) => list.filter(x => x.status === status).length;
  const percent = (a, b) => b ? Math.round(a / b * 100) : 0;
  const kpi = (n, label, t) => html`<div class="kpi tone-${t}"><b>${n}</b><span>${label}</span></div>`;

  function summary({ orders, visits, violations }) {
    const done = count(visits, 'completed');
    return [
      kpi(orders.length, 'нарядов', 'info'),
      kpi(count(orders, 'completed'), 'нарядов выполнено', 'ok'),
      kpi(`${percent(done, visits.length)}%`, `площадок обслужено (${done} из ${visits.length})`, 'ok'),
      kpi(count(visits, 'skipped'), 'пропущено', 'bad'),
      kpi(visits.filter(v => v.photoBefore || v.photoAfter).length, 'фотоотчётов', 'idle'),
      kpi(violations.length, 'нарушений', violations.length ? 'bad' : 'idle')
    ];
  }

  function chart(key, id, config) {
    if (s.charts[key]) s.charts[key].destroy();
    Chart.defaults.color = UI.cssVar('--muted');
    Chart.defaults.borderColor = UI.cssVar('--line');
    Chart.defaults.font.family = "'Golos Text', sans-serif";
    s.charts[key] = new Chart($(id), config);
  }

  function renderStats() {
    renderPeriod();
    const data = period();
    set('stats-grid', summary(data));

    const days = [];
    for (const d = new Date(s.from + 'T12:00:00'); localDate(d) <= s.to && days.length < 366; d.setDate(d.getDate() + 1)) days.push(localDate(d));
    const dayOf = new Map(data.orders.map(o => [o.id, o.date]));
    const series = status => days.map(day => data.visits.filter(v => v.status === status && dayOf.get(v.orderId) === day).length);
    chart('days', 'chart-days', {
      type: 'bar',
      data: {
        labels: days.map(d => new Date(d + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })),
        datasets: [
          { label: 'Выполнено', data: series('completed'), backgroundColor: UI.cssVar('--ok'), borderRadius: 4 },
          { label: 'Пропущено', data: series('skipped'), backgroundColor: UI.cssVar('--bad'), borderRadius: 4 }
        ]
      },
      options: { animation: false, responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } } }
    });
    chart('status', 'chart-status', {
      type: 'doughnut',
      data: {
        labels: ['Выполнено', 'В работе', 'Не начато'],
        datasets: [{ data: ['completed', 'in_progress', 'pending'].map(x => count(data.orders, x)), backgroundColor: ['--ok', '--warn', '--idle'].map(UI.cssVar), borderWidth: 0 }]
      },
      options: { animation: false, responsive: true, maintainAspectRatio: false, cutout: '68%', plugins: { legend: { position: 'bottom' } } }
    });

    const districts = [...new Set(data.orders.map(o => o.district))].sort();
    set('district-table', districts.length ? html`<table><thead><tr><th>Район</th><th>Нарядов</th><th>Обслужено</th><th>Пропущено</th><th>Выполнение</th></tr></thead><tbody>
      ${districts.map(name => {
        const ids = new Set(data.orders.filter(o => o.district === name).map(o => o.id));
        const v = data.visits.filter(x => ids.has(x.orderId));
        return html`<tr><td><b>${name}</b></td><td class="num">${ids.size}</td><td class="num">${count(v, 'completed')}</td><td class="num">${count(v, 'skipped')}</td><td class="num">${percent(count(v, 'completed'), v.length)}%</td></tr>`;
      })}</tbody></table>` : UI.empty('chart', 'За период нет нарядов'));
  }

  function renderKpi() {
    renderPeriod();
    const data = period();
    const rows = Data.getDrivers().map(driver => {
      const orders = data.orders.filter(o => o.driverId === driver.id);
      const ids = new Set(orders.map(o => o.id));
      const visits = data.visits.filter(v => ids.has(v.orderId));
      const viols = data.violations.filter(v => ids.has(v.orderId) && v.driverId === driver.id).length;
      const done = count(visits, 'completed');
      // доля выполненных минус 10 пунктов за каждое нарушение
      const score = visits.length ? Math.max(0, percent(done, visits.length) - viols * 10) : null;
      return { driver, orders: orders.length, done, total: visits.length, skipped: count(visits, 'skipped'), viols, score };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    set('kpi-table', rows.length ? html`<table><thead><tr><th>Место</th><th>Водитель</th><th>Машина</th><th>Нарядов</th><th>Выполнено</th><th>Пропущено</th><th>Нарушений</th><th>Результат</th></tr></thead><tbody>
      ${rows.map((r, i) => {
        const vehicle = Data.getVehicleByDriver(r.driver.id);
        return html`<tr><td class="num">${r.score === null ? '—' : i + 1}</td><td><b>${r.driver.name}</b></td><td>${UI.plate(vehicle && vehicle.number)}</td>
          <td class="num">${r.orders}</td><td class="num">${r.done} из ${r.total}</td><td class="num">${r.skipped}</td><td class="num">${r.viols}</td>
          <td>${r.score === null ? '—' : UI.badge(`${r.score}%`, r.score >= 80 ? 'ok' : r.score >= 50 ? 'warn' : 'bad')}</td></tr>`;
      })}</tbody></table>
      <p class="muted small" style="padding:12px 16px">Результат: доля выполненных площадок минус 10 пунктов за каждое нарушение.</p>` : UI.empty('users', 'Нет водителей'));
  }

  const periodTitle = () => s.from === s.to ? UI.date(s.from) : `${UI.date(s.from)} — ${UI.date(s.to)}`;

  function renderReport() {
    renderPeriod();
    const data = period();
    set('report-content', html`<div class="card-body">
      <div><h2>Отчёт за ${periodTitle()}</h2><p class="muted small">г. Рудный · составлен ${new Date().toLocaleString('ru-RU')}</p></div>
      <div class="kpi-strip">${summary(data)}</div>
      ${data.orders.length ? html`<div class="table-wrap"><table><thead><tr><th>Наряд</th><th>Дата</th><th>Участок</th><th>Отходы</th><th>Водитель</th><th>Машина</th><th>Выполнено</th><th>Пропущено</th><th>Статус</th></tr></thead><tbody>
        ${data.orders.map(o => {
          const v = data.visits.filter(x => x.orderId === o.id);
          const driver = Data.getUserById(o.driverId);
          const vehicle = Data.getVehicleById(o.vehicleId);
          return html`<tr><td class="num">№${o.number}</td><td>${UI.date(o.date)}</td><td>${o.district}</td><td>${Waste.typeTag(o.wasteTypeId) || '—'}</td><td>${UI.shortName(driver && driver.name)}</td><td>${UI.plate(vehicle && vehicle.number)}</td>
            <td class="num">${count(v, 'completed')} из ${v.length}</td><td class="num">${count(v, 'skipped')}</td><td>${UI.statusBadge(o.status)}</td></tr>`;
        })}</tbody></table></div>` : UI.empty('file', 'За период нет нарядов')}
      ${data.violations.length > 0 && html`<div><h2>Нарушения</h2>${data.violations.map(v => {
        const site = Data.getSiteById(v.siteId);
        const driver = Data.getUserById(v.driverId);
        return html`<p class="note"><b>${UI.VIOLATIONS[v.type] || v.type}</b> · ${site ? site.name : 'Площадка удалена'} · ${UI.shortName(driver && driver.name)} · ${UI.dateTime(v.timestamp)}<br>${v.description}${v.resolvedAt && `. Отработано: ${v.resolution}`}</p>`;
      })}</div>`}
    </div>`);
  }

  function reportRows() {
    const { orders, visits } = period();
    const rows = [['Наряд', 'Дата', 'Район', 'Водитель', 'ТС', 'Площадка', 'Адрес', 'Статус', 'Прибыл', 'Выполнен', 'Фото', 'Причина пропуска', 'Тип отходов', 'Контейнеры']];
    orders.forEach(o => {
      const driver = Data.getUserById(o.driverId);
      const vehicle = Data.getVehicleById(o.vehicleId);
      o.sites.forEach(siteId => {
        const site = Data.getSiteById(siteId);
        const v = visits.find(x => x.orderId === o.id && x.siteId === siteId) || { status: 'pending' };
        rows.push([`№${o.number}`, UI.date(o.date), o.district, driver ? driver.name : '', vehicle ? vehicle.number : '',
          site ? site.name : 'Площадка удалена', site ? site.address : '', UI.statusLabel(v.status),
          UI.time(v.arrivedAt), UI.time(v.completedAt), v.photoBefore || v.photoAfter ? 'Да' : 'Нет', v.skipReason || '',
          Waste.typeName(o.wasteTypeId), site ? Sites.containers(site, o.wasteTypeId) : '']);
      });
    });
    // защита от формул в табличных редакторах
    return rows.map(r => r.map(c => /^[=+\-@\t\r]/.test(c) ? `'${c}` : c));
  }
  const fileName = ext => `tbo-report-${s.from}${s.from === s.to ? '' : '_' + s.to}.${ext}`;

  function exportCSV() {
    const csv = reportRows().map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = fileName('csv');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function exportExcel() {
    if (typeof XLSX === 'undefined') { UI.toast('Excel недоступен, перезагрузите страницу', 'warn'); return; }
    const ws = XLSX.utils.aoa_to_sheet(reportRows());
    ws['!cols'] = [10, 12, 14, 24, 12, 28, 32, 12, 10, 10, 6, 32, 20, 40].map(wch => ({ wch }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Отчёт');
    XLSX.writeFile(wb, fileName('xlsx'));
  }

  function renderMap() {
    if (!s.fleet) s.fleet = Maps.fleet('manager-map');
    s.fleet.map.invalidateSize();
    s.fleet.update();
  }

  function leave() {
    if (s.fleet) s.fleet.destroy();
    Object.values(s.charts).forEach(c => c.destroy());
    s = blank();
  }

  function init() {
    document.querySelectorAll('.period').forEach(el => el.addEventListener('change', e => {
      if (e.target.dataset.period) setDate(e.target.dataset.period, e.target.value);
    }));
  }

  const views = {
    'mgr-stats': { label: 'Сводка', title: 'Сводка', icon: 'chart', render: renderStats },
    'mgr-map': { label: 'Карта', title: 'Карта', icon: 'map', render: renderMap, every: 4 },
    'mgr-kpi': { label: 'KPI', title: 'Рейтинг водителей', icon: 'trophy', render: renderKpi },
    'mgr-report': { label: 'Отчёт', title: 'Отчёт', icon: 'file', render: renderReport }
  };
  const actions = { setPeriod, exportCSV, exportExcel, printReport: () => window.print() };

  return { views, actions, init, leave };
})();
