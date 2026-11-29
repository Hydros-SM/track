'use strict';

// Карты Leaflet: создание и слой «площадки + техника»
const Maps = (() => {
  const { html, tone } = UI;
  const CENTER = [52.9620, 63.1280];
  const color = t => UI.cssVar(`--${t}`);

  // Тепловой слой падает, если перерисовывается на скрытой карте (холст нулевой ширины)
  if (window.L && L.HeatLayer) {
    const redraw = L.HeatLayer.prototype._redraw;
    L.HeatLayer.prototype._redraw = function () {
      if (this._map && this._map.getSize().x && this._canvas.width) redraw.call(this);
      else this._frame = null;
    };
  }

  function create(id, zoom = 14) {
    const map = L.map(id).setView(CENTER, zoom);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 19 }).addTo(map);
    return map;
  }
  // Leaflet принимает HTML-строку: собираем её тем же экранирующим шаблоном
  const toHtml = content => { const d = document.createElement('div'); UI.set(d, content); return d.innerHTML; };

  // Статус площадки по сегодняшним нарядам
  function siteStatuses() {
    const visits = Data.getVisits();
    const result = {};
    Data.getTodayOrders().forEach(o => o.sites.forEach(id => {
      const v = visits.find(x => x.orderId === o.id && x.siteId === id);
      if (v) result[id] = v.status;
    }));
    return result;
  }

  // Маркеры обновляются на месте, поэтому открытые подсказки не закрываются
  function fleet(containerId) {
    const map = create(containerId);
    const sites = new Map();
    const vehicles = new Map();
    let heat = null, heatKey = '';

    function sync(store, items, make, change) {
      const alive = new Set(items.map(i => i.id));
      store.forEach((m, id) => { if (!alive.has(id)) { m.remove(); store.delete(id); } });
      items.forEach(item => {
        if (!store.has(item.id)) store.set(item.id, make(item).bindPopup('').addTo(map));
        change(store.get(item.id), item);
      });
    }

    function update() {
      // на скрытой карте тепловой слой падает: у холста нулевой размер
      if (!map.getContainer().clientWidth) return;
      const statuses = siteStatuses();
      sync(sites, Data.getSites(),
        s => L.circleMarker([s.lat, s.lng], { radius: 9, color: '#fff', weight: 2, fillOpacity: 1 }),
        (m, s) => {
          const st = statuses[s.id] || 'pending';
          m.setLatLng([s.lat, s.lng]).setStyle({ fillColor: color(tone(st)) });
          m.setPopupContent(toHtml(html`<b>${s.name}</b><br>${s.address}<br>Сегодня: <b>${UI.statusLabel(st)}</b>`));
        });

      sync(vehicles, Data.getVehicles().filter(v => Number.isFinite(v.lat) && Number.isFinite(v.lng)),
        v => L.marker([v.lat, v.lng], { zIndexOffset: 1000 }),
        (m, v) => {
          const gps = UI.gpsState(v.lastGpsAt);
          const driver = Data.getUserById(v.driverId);
          m.setLatLng([v.lat, v.lng]);
          const tag = toHtml(html`<div class="truck-tag tone-${gps.tone}">${v.number}${v.speed > 0 ? ` · ${v.speed} км/ч` : ''}</div>`);
          if (m._tag !== tag) { m._tag = tag; m.setIcon(L.divIcon({ html: tag, className: '', iconSize: [0, 0] })); }
          m.setPopupContent(toHtml(html`<b>${v.number}</b> · ${v.model}<br>Водитель: ${driver ? driver.name : '—'}<br>
            Статус: <b>${(UI.VEHICLE_STATUS[v.status] || [v.status])[0]}</b><br>GPS: ${gps.label}, ${gps.age}`));
        });

      // тепловая карта неотработанных нарушений
      const points = Data.getViolations().filter(v => !v.resolvedAt)
        .map(v => Data.getSiteById(v.siteId)).filter(Boolean).map(s => [s.lat, s.lng, 1]);
      const key = JSON.stringify(points);
      if (typeof L.heatLayer === 'function' && key !== heatKey) {
        heatKey = key;
        if (heat) { map.removeLayer(heat); heat = null; }
        if (points.length) heat = L.heatLayer(points, { radius: 35, blur: 25, maxZoom: 17, gradient: { 0.4: '#FFC107', 0.7: '#FF5722', 1: '#B71C1C' } }).addTo(map);
      }
    }

    function focus(vehicleId) {
      const m = vehicles.get(vehicleId);
      if (m) { map.setView(m.getLatLng(), 16); m.openPopup(); }
    }
    return { map, update, focus, destroy: () => map.remove() };
  }

  return { create, fleet, color, toHtml };
})();
