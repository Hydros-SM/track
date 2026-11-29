'use strict';

const DB_KEYS = {
  USERS: 'tbo_users',
  VEHICLES: 'tbo_vehicles',
  SITES: 'tbo_sites',
  ORDERS: 'tbo_orders',
  VISITS: 'tbo_visits',
  VIOLATIONS: 'tbo_violations',
  SESSION: 'tbo_session',
  ROUTES: 'tbo_routes', // кто обслуживает участок по типу отходов; id — «участок|тип»
  TYPES: 'tbo_waste_types',
  DUMPS: 'tbo_dumpsites',
  STREAMS: 'tbo_site_containers', // контейнеры площадки: по строке на тип отходов
  HISTORY: 'tbo_vehicle_history',
  DEVICES: 'tbo_gps_devices',
  SETTINGS: 'tbo_settings',
  TRACK: 'tbo_track', // только демо: в облаке точки читаются по запросу
  TRIPS: 'tbo_trips',
  SCHEDULE_LOG: 'tbo_schedule_history'
};

const DEFAULT_WASTE_TYPES = [
  ['household', 'Бытовой мусор', '#5b6066'], ['plastic', 'Пластик', '#e0a100'], ['paper', 'Бумага', '#2368c4'],
  ['glass', 'Стеклотара', '#1f8a55'], ['construction', 'Строительный мусор', '#a4552b']
].map(([id, name, color]) => ({ id, name, color, density: null, active: true }));
const VEHICLE_SETTINGS = ['number', 'model', 'wasteTypes', 'bodyVolume', 'payload', 'compaction', 'fuelPer100', 'fuelPerLift', 'winterPercent'];

function genId() {
  return Math.random().toString(36).slice(2, 10);
}

// Дата YYYY-MM-DD по местному времени устройства (toISOString дала бы дату по UTC)
function localDate(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function seedDatabase() {
  const users = [
    { id: 'u0', name: 'Администратор', role: 'admin', username: 'admin', password: 'admin' },
    { id: 'u1', name: 'Жаксыбекова Айгерим', role: 'dispatcher', username: 'dispatcher', password: '1234' },
    { id: 'u2', name: 'Ахметов Дулат (Директор)', role: 'manager', username: 'manager', password: '1234' },
    { id: 'u3', name: 'Петров Алексей', role: 'driver', username: 'driver1', password: '1234', vehicleId: 'v1' },
    { id: 'u4', name: 'Иванов Сергей', role: 'driver', username: 'driver2', password: '1234', vehicleId: 'v2' },
    { id: 'u5', name: 'Сейткали Нурлан', role: 'driver', username: 'driver3', password: '1234', vehicleId: 'v3' }
  ];

  const vehicles = [
    { id: 'v1', number: 'А123ВС', model: 'КамАЗ-5320', driverId: 'u3', lat: 52.9578, lng: 63.1283, speed: 0, status: 'en_route', heading: 45, fuel: 68 },
    { id: 'v2', number: 'В456ДЕ', model: 'МАЗ-500', driverId: 'u4', lat: 52.9635, lng: 63.1360, speed: 0, status: 'idle', heading: 180, fuel: 82 },
    { id: 'v3', number: 'С789ЖЗ', model: 'КамАЗ-5320', driverId: 'u5', lat: 52.9510, lng: 63.1195, speed: 0, status: 'idle', heading: 270, fuel: 45 }
  ];

  const sites = [
    { id: 's1', name: 'мкр. Северный, д. 5', address: 'мкр. Северный, 5', district: 'Северный', lat: 52.9660, lng: 63.1185, geofenceRadius: 80 },
    { id: 's2', name: 'мкр. Северный, д. 12', address: 'мкр. Северный, 12', district: 'Северный', lat: 52.9675, lng: 63.1225, geofenceRadius: 80 },
    { id: 's3', name: 'мкр. Северный, д. 18', address: 'мкр. Северный, 18', district: 'Северный', lat: 52.9690, lng: 63.1255, geofenceRadius: 80 },
    { id: 's4', name: 'мкр. Северный, д. 24', address: 'мкр. Северный, 24', district: 'Северный', lat: 52.9708, lng: 63.1280, geofenceRadius: 80 },
    { id: 's5', name: 'ул. Абая, 15', address: 'ул. Абая, 15', district: 'Центральный', lat: 52.9612, lng: 63.1201, geofenceRadius: 70 },
    { id: 's6', name: 'ул. Валиханова, 8', address: 'ул. Валиханова, 8', district: 'Центральный', lat: 52.9592, lng: 63.1248, geofenceRadius: 70 },
    { id: 's7', name: 'ул. Ауэзова, 22', address: 'ул. Ауэзова, 22', district: 'Центральный', lat: 52.9558, lng: 63.1290, geofenceRadius: 70 },
    { id: 's8', name: 'ул. Ленина, 45', address: 'ул. Ленина, 45', district: 'Центральный', lat: 52.9578, lng: 63.1325, geofenceRadius: 70 },
    { id: 's9', name: 'ул. Горняков, 3', address: 'ул. Горняков, 3', district: 'Южный', lat: 52.9540, lng: 63.1205, geofenceRadius: 90 },
    { id: 's10', name: 'ул. Горняков, 15', address: 'ул. Горняков, 15', district: 'Южный', lat: 52.9525, lng: 63.1245, geofenceRadius: 90 },
    { id: 's11', name: 'ул. Победы, 12', address: 'ул. Победы, 12', district: 'Южный', lat: 52.9512, lng: 63.1290, geofenceRadius: 90 },
    { id: 's12', name: 'ул. Шевченко, 7', address: 'ул. Шевченко, 7', district: 'Западный', lat: 52.9602, lng: 63.1105, geofenceRadius: 80 },
    { id: 's13', name: 'ул. Шевченко, 25', address: 'ул. Шевченко, 25', district: 'Западный', lat: 52.9582, lng: 63.1072, geofenceRadius: 80 },
    { id: 's14', name: 'мкр. Восточный, 3', address: 'мкр. Восточный, 3', district: 'Восточный', lat: 52.9572, lng: 63.1405, geofenceRadius: 80 },
    { id: 's15', name: 'мкр. Восточный, 8', address: 'мкр. Восточный, 8', district: 'Восточный', lat: 52.9558, lng: 63.1438, geofenceRadius: 80 }
  ];

  const today = localDate();
  const yesterday = localDate(new Date(Date.now() - 86400000));
  const twoDaysAgo = localDate(new Date(Date.now() - 172800000));

  const orders = [
    { id: 'o1', number: 125, date: today, district: 'Северный', vehicleId: 'v1', driverId: 'u3', sites: ['s1', 's2', 's3', 's4'], notes: 'Начать с дома 5. Осторожно у д.18 — яма на въезде.', status: 'in_progress', createdBy: 'u1', createdAt: new Date(Date.now() - 7200000).toISOString() },
    { id: 'o2', number: 126, date: today, district: 'Центральный', vehicleId: 'v2', driverId: 'u4', sites: ['s5', 's6', 's7', 's8'], notes: '', status: 'pending', createdBy: 'u1', createdAt: new Date(Date.now() - 3600000).toISOString() },
    { id: 'o3', number: 124, date: today, district: 'Южный', vehicleId: 'v3', driverId: 'u5', sites: ['s9', 's10', 's11'], notes: 'Ремонт дороги на ул. Горняков.', status: 'completed', createdBy: 'u1', createdAt: new Date(Date.now() - 10800000).toISOString() },
    { id: 'o4', number: 123, date: yesterday, district: 'Северный', vehicleId: 'v1', driverId: 'u3', sites: ['s1', 's2', 's3'], notes: '', status: 'completed', createdBy: 'u1', createdAt: new Date(Date.now() - 86400000 - 7200000).toISOString() },
    { id: 'o5', number: 122, date: yesterday, district: 'Центральный', vehicleId: 'v2', driverId: 'u4', sites: ['s5', 's6', 's7'], notes: '', status: 'completed', createdBy: 'u1', createdAt: new Date(Date.now() - 86400000 - 3600000).toISOString() },
    { id: 'o6', number: 121, date: twoDaysAgo, district: 'Западный', vehicleId: 'v3', driverId: 'u5', sites: ['s12', 's13'], notes: '', status: 'completed', createdBy: 'u1', createdAt: new Date(Date.now() - 172800000 - 3600000).toISOString() }
  ];

  const visits = [
    // Order o1 — in_progress
    { id: 'vis1', orderId: 'o1', siteId: 's1', vehicleId: 'v1', status: 'completed', arrivedAt: new Date(Date.now() - 5400000).toISOString(), completedAt: new Date(Date.now() - 5100000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9660, lng: 63.1185 },
    { id: 'vis2', orderId: 'o1', siteId: 's2', vehicleId: 'v1', status: 'in_progress', arrivedAt: new Date(Date.now() - 1800000).toISOString(), completedAt: null, photoBefore: null, photoAfter: null, lat: 52.9675, lng: 63.1225 },
    { id: 'vis3', orderId: 'o1', siteId: 's3', vehicleId: 'v1', status: 'pending', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    { id: 'vis4', orderId: 'o1', siteId: 's4', vehicleId: 'v1', status: 'pending', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    // Order o2 — pending
    { id: 'vis5', orderId: 'o2', siteId: 's5', vehicleId: 'v2', status: 'pending', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    { id: 'vis6', orderId: 'o2', siteId: 's6', vehicleId: 'v2', status: 'pending', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    { id: 'vis7', orderId: 'o2', siteId: 's7', vehicleId: 'v2', status: 'pending', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    { id: 'vis8', orderId: 'o2', siteId: 's8', vehicleId: 'v2', status: 'pending', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    // Order o3 — completed
    { id: 'vis9', orderId: 'o3', siteId: 's9', vehicleId: 'v3', status: 'completed', arrivedAt: new Date(Date.now() - 10200000).toISOString(), completedAt: new Date(Date.now() - 9900000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9540, lng: 63.1205 },
    { id: 'vis10', orderId: 'o3', siteId: 's10', vehicleId: 'v3', status: 'completed', arrivedAt: new Date(Date.now() - 9600000).toISOString(), completedAt: new Date(Date.now() - 9300000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9525, lng: 63.1245 },
    { id: 'vis11', orderId: 'o3', siteId: 's11', vehicleId: 'v3', status: 'skipped', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    // Yesterday orders
    { id: 'vis12', orderId: 'o4', siteId: 's1', vehicleId: 'v1', status: 'completed', arrivedAt: new Date(Date.now() - 86400000 - 5400000).toISOString(), completedAt: new Date(Date.now() - 86400000 - 5100000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9660, lng: 63.1185 },
    { id: 'vis13', orderId: 'o4', siteId: 's2', vehicleId: 'v1', status: 'completed', arrivedAt: new Date(Date.now() - 86400000 - 4500000).toISOString(), completedAt: new Date(Date.now() - 86400000 - 4200000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9675, lng: 63.1225 },
    { id: 'vis14', orderId: 'o4', siteId: 's3', vehicleId: 'v1', status: 'completed', arrivedAt: new Date(Date.now() - 86400000 - 3600000).toISOString(), completedAt: new Date(Date.now() - 86400000 - 3300000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9690, lng: 63.1255 },
    { id: 'vis15', orderId: 'o5', siteId: 's5', vehicleId: 'v2', status: 'completed', arrivedAt: new Date(Date.now() - 86400000 - 4000000).toISOString(), completedAt: new Date(Date.now() - 86400000 - 3700000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9612, lng: 63.1201 },
    { id: 'vis16', orderId: 'o5', siteId: 's6', vehicleId: 'v2', status: 'completed', arrivedAt: new Date(Date.now() - 86400000 - 3200000).toISOString(), completedAt: new Date(Date.now() - 86400000 - 2900000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9592, lng: 63.1248 },
    { id: 'vis17', orderId: 'o5', siteId: 's7', vehicleId: 'v2', status: 'skipped', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null },
    { id: 'vis18', orderId: 'o6', siteId: 's12', vehicleId: 'v3', status: 'completed', arrivedAt: new Date(Date.now() - 172800000 - 3600000).toISOString(), completedAt: new Date(Date.now() - 172800000 - 3300000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9602, lng: 63.1105 },
    { id: 'vis19', orderId: 'o6', siteId: 's13', vehicleId: 'v3', status: 'completed', arrivedAt: new Date(Date.now() - 172800000 - 2800000).toISOString(), completedAt: new Date(Date.now() - 172800000 - 2500000).toISOString(), photoBefore: null, photoAfter: null, lat: 52.9582, lng: 63.1072 }
  ];

  const violations = [
    { id: 'viol1', orderId: 'o3', siteId: 's11', type: 'missed_site', description: 'Площадка пропущена без объяснений', timestamp: new Date(Date.now() - 9000000).toISOString(), driverId: 'u5' },
    { id: 'viol2', orderId: 'o5', siteId: 's7', type: 'missed_site', description: 'Площадка пропущена — водитель не зафиксировал посещение', timestamp: new Date(Date.now() - 86400000 - 2800000).toISOString(), driverId: 'u4' },
    { id: 'viol3', orderId: 'o1', siteId: 's2', type: 'no_photo', description: 'Площадка посещена, но фотоотчёт отсутствует', timestamp: new Date(Date.now() - 1800000).toISOString(), driverId: 'u3' }
  ];

  // Заполняем только отсутствующие ключи: загруженное из облака не трогаем
  const seed = {
    [DB_KEYS.USERS]: users,
    [DB_KEYS.VEHICLES]: vehicles,
    [DB_KEYS.SITES]: sites,
    [DB_KEYS.ORDERS]: orders,
    [DB_KEYS.VISITS]: visits,
    [DB_KEYS.VIOLATIONS]: violations
  };
  Object.entries(seed).forEach(([key, val]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(val));
  });
}

const Data = {
  init() {
    if (!localStorage.getItem(DB_KEYS.USERS)) {
      seedDatabase();
    } else {
      const users = this.getUsers();
      if (!users.find(u => u.role === 'admin')) {
        users.push({ id: 'u0', name: 'Администратор', role: 'admin', username: 'admin', password: 'admin' });
        this._set(DB_KEYS.USERS, users);
      }
    }
    this._upgradeLocal();
  },

  // Демо-режим: справочник отходов и перенос старых полей площадок в контейнеры по типам
  _upgradeLocal() {
    if (!localStorage.getItem(DB_KEYS.TYPES)) localStorage.setItem(DB_KEYS.TYPES, JSON.stringify(DEFAULT_WASTE_TYPES));
    if (!localStorage.getItem(DB_KEYS.STREAMS)) {
      const streams = this.getSites().filter(s => s.containerCount > 0 || (s.scheduleDays || []).length).map(s => ({
        id: genId(), siteId: s.id, wasteTypeId: 'household', kind: s.containerType || '', count: s.containerCount || 0,
        scheduleDays: s.scheduleDays || [], scheduleTime: s.scheduleTime || '', active: true
      }));
      localStorage.setItem(DB_KEYS.STREAMS, JSON.stringify(streams));
    }
  },

  reset() {
    Object.values(DB_KEYS).forEach(k => localStorage.removeItem(k));
    seedDatabase();
  },

  _get(key) { return JSON.parse(localStorage.getItem(key) || '[]'); },
  _set(key, val) { localStorage.setItem(key, JSON.stringify(val)); },

  // Auth
  getSession() { return JSON.parse(localStorage.getItem(DB_KEYS.SESSION) || 'null'); },
  setSession(user) { localStorage.setItem(DB_KEYS.SESSION, JSON.stringify(user)); },
  clearSession() { localStorage.removeItem(DB_KEYS.SESSION); },
  login(username, password) {
    return this._get(DB_KEYS.USERS).find(u => u.username === username && u.password === password) || null;
  },

  // Users
  getUsers() { return this._get(DB_KEYS.USERS); },
  getUserById(id) { return this._get(DB_KEYS.USERS).find(u => u.id === id); },
  getDrivers() { return this._get(DB_KEYS.USERS).filter(u => u.role === 'driver'); },

  // Vehicles
  getVehicles() { return this._get(DB_KEYS.VEHICLES); },
  getVehicleById(id) { return this._get(DB_KEYS.VEHICLES).find(v => v.id === id); },
  getVehicleByDriver(driverId) { return this._get(DB_KEYS.VEHICLES).find(v => v.driverId === driverId); },
  updateVehicle(id, updates) {
    const list = this._get(DB_KEYS.VEHICLES);
    const i = list.findIndex(v => v.id === id);
    if (i === -1) return;
    // в облаке историю настроек пишет база
    if (!sbEnabled) {
      const changes = {};
      VEHICLE_SETTINGS.forEach(key => {
        if (key in updates && JSON.stringify(updates[key] ?? null) !== JSON.stringify(list[i][key] ?? null)) changes[key] = [list[i][key] ?? null, updates[key] ?? null];
      });
      if (Object.keys(changes).length) {
        this._set(DB_KEYS.HISTORY, [...this.getVehicleHistory(), { id: genId(), vehicleId: id, changedAt: new Date().toISOString(), changedBy: (this.getSession() || {}).id, changes }]);
      }
    }
    list[i] = { ...list[i], ...updates };
    this._set(DB_KEYS.VEHICLES, list);
  },

  // Sites
  getSites() { return this._get(DB_KEYS.SITES); },
  getSiteById(id) { return this._get(DB_KEYS.SITES).find(s => s.id === id); },

  // Orders
  getOrders() { return this._get(DB_KEYS.ORDERS); },
  getOrderById(id) { return this._get(DB_KEYS.ORDERS).find(o => o.id === id); },
  getOrdersByDriver(driverId) { return this._get(DB_KEYS.ORDERS).filter(o => o.driverId === driverId); },
  getTodayOrders() {
    const today = localDate();
    return this._get(DB_KEYS.ORDERS).filter(o => o.date === today);
  },
  createOrder(order) {
    const list = this._get(DB_KEYS.ORDERS);
    const maxNum = list.reduce((m, o) => Math.max(m, o.number), 100);
    order.id = genId();
    order.number = maxNum + 1;
    order.createdAt = new Date().toISOString();
    list.push(order);
    this._set(DB_KEYS.ORDERS, list);
    return order;
  },
  updateOrder(id, updates) {
    const list = this._get(DB_KEYS.ORDERS);
    const i = list.findIndex(o => o.id === id);
    if (i !== -1) { list[i] = { ...list[i], ...updates }; this._set(DB_KEYS.ORDERS, list); }
  },
  deleteOrder(id) {
    this._set(DB_KEYS.ORDERS, this._get(DB_KEYS.ORDERS).filter(o => o.id !== id));
    this._set(DB_KEYS.VISITS, this._get(DB_KEYS.VISITS).filter(v => v.orderId !== id));
  },

  // User CRUD
  addUser(user) {
    const list = this._get(DB_KEYS.USERS);
    user.id = 'u' + genId();
    list.push(user);
    this._set(DB_KEYS.USERS, list);
    return user;
  },
  updateUser(id, updates) {
    const list = this._get(DB_KEYS.USERS);
    const i = list.findIndex(u => u.id === id);
    if (i !== -1) { list[i] = { ...list[i], ...updates }; this._set(DB_KEYS.USERS, list); }
  },
  deleteUser(id) {
    this._set(DB_KEYS.USERS, this._get(DB_KEYS.USERS).filter(u => u.id !== id));
  },

  // Vehicle CRUD
  addVehicle(vehicle) {
    const list = this._get(DB_KEYS.VEHICLES);
    vehicle.id = 'v' + genId();
    list.push(vehicle);
    this._set(DB_KEYS.VEHICLES, list);
    return vehicle;
  },
  deleteVehicle(id) {
    this._set(DB_KEYS.VEHICLES, this._get(DB_KEYS.VEHICLES).filter(v => v.id !== id));
  },

  // Site CRUD
  addSite(site) {
    const list = this._get(DB_KEYS.SITES);
    site.id = 's' + genId();
    list.push(site);
    this._set(DB_KEYS.SITES, list);
    return site;
  },
  updateSite(id, updates) {
    const list = this._get(DB_KEYS.SITES);
    const i = list.findIndex(s => s.id === id);
    if (i !== -1) { list[i] = { ...list[i], ...updates }; this._set(DB_KEYS.SITES, list); }
  },
  deleteSite(id) {
    this._set(DB_KEYS.STREAMS, this.getStreams().filter(c => c.siteId !== id));
    this._set(DB_KEYS.SITES, this._get(DB_KEYS.SITES).filter(s => s.id !== id));
  },

  // Справочники: типы отходов и точки выгрузки
  _add(key, row) { row.id = genId(); this._set(key, [...this._get(key), row]); return row; },
  _update(key, id, updates) { this._set(key, this._get(key).map(r => r.id === id ? { ...r, ...updates } : r)); },
  _remove(key, id) { this._set(key, this._get(key).filter(r => r.id !== id)); },
  getWasteTypes() { return this._get(DB_KEYS.TYPES); },
  addWasteType(row) { return this._add(DB_KEYS.TYPES, row); },
  updateWasteType(id, updates) { this._update(DB_KEYS.TYPES, id, updates); },
  deleteWasteType(id) { this._remove(DB_KEYS.TYPES, id); },
  getDumpsites() { return this._get(DB_KEYS.DUMPS); },
  addDumpsite(row) { return this._add(DB_KEYS.DUMPS, row); },
  updateDumpsite(id, updates) { this._update(DB_KEYS.DUMPS, id, updates); },
  deleteDumpsite(id) { this._remove(DB_KEYS.DUMPS, id); },
  getVehicleHistory() { return this._get(DB_KEYS.HISTORY); },

  // GPS: устройства, часы записи и треки
  getGpsDevices() { return this._get(DB_KEYS.DEVICES); },
  getGpsSettings() { return { shiftStart: '05:00', shiftEnd: '23:00', ...(this._get(DB_KEYS.SETTINGS).find(r => r.id === 'gps') || {}).value }; },
  setGpsSettings(value) {
    const rest = this._get(DB_KEYS.SETTINGS).filter(r => r.id !== 'gps');
    this._set(DB_KEYS.SETTINGS, [...rest, { id: 'gps', value }]);
  },
  async createGpsToken(vehicleId, renew) {
    const list = this.getGpsDevices();
    const old = list.find(d => d.id === vehicleId);
    if (old && !renew) return old.token;
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    this._set(DB_KEYS.DEVICES, [...list.filter(d => d.id !== vehicleId), { id: vehicleId, token, lastSeenAt: null, lastError: null }]);
    return token;
  },
  addTrackPoint(point) {
    this._set(DB_KEYS.TRACK, [...this._get(DB_KEYS.TRACK), point].slice(-5000));
    this._detectTrip(point);
  },

  // Оптимизация маршрутов
  getPlannerSettings() { return (this._get(DB_KEYS.SETTINGS).find(r => r.id === 'planner') || {}).value || {}; },
  setPlannerSettings(value) {
    const rest = this._get(DB_KEYS.SETTINGS).filter(r => r.id !== 'planner');
    this._set(DB_KEYS.SETTINGS, [...rest, { id: 'planner', value }]);
  },
  // Демо-версия серверной функции create_plan
  async createPlan(day, routes) {
    const result = { created: 0, sites: 0 };
    routes.forEach(r => {
      const free = r.sites.filter(id => this.getSiteById(id) && !this.getOrders().some(o => o.date === day && o.sites.includes(id) && (!o.wasteTypeId || o.wasteTypeId === r.wasteTypeId)));
      if (!free.length) return;
      const whole = free.length === r.sites.length;
      const order = this.createOrder({ date: day, district: r.district, vehicleId: r.vehicleId, driverId: r.driverId, sites: free, wasteTypeId: r.wasteTypeId,
        notes: 'Маршрут составлен оптимизатором', status: 'pending', plannedKm: whole ? r.plannedKm : null, plannedMinutes: whole ? r.plannedMinutes : null });
      this.replaceVisits(order.id, free, r.vehicleId);
      result.created++;
      result.sites += free.length;
    });
    return result;
  },

  // История и предложения по графику
  getScheduleHistory() { return this._get(DB_KEYS.SCHEDULE_LOG); },
  getDismissed() { return ((this._get(DB_KEYS.SETTINGS).find(r => r.id === 'schedule_dismissed') || {}).value || {}).keys || []; },
  dismiss(key) {
    const keys = [...new Set([...this.getDismissed(), key])].slice(-500);
    const rest = this._get(DB_KEYS.SETTINGS).filter(r => r.id !== 'schedule_dismissed');
    this._set(DB_KEYS.SETTINGS, [...rest, { id: 'schedule_dismissed', value: { keys } }]);
  },
  // Демо: в облаке пробег по дням считает база
  async trackStats(from, to) {
    const days = new Map();
    this._get(DB_KEYS.TRACK).forEach(p => {
      const day = localDate(new Date(p.at));
      if (day < from || day > to) return;
      const key = `${p.vehicleId}|${day}`;
      if (!days.has(key)) days.set(key, []);
      days.get(key).push({ ...p, t: Date.parse(p.at) });
    });
    return [...days.entries()].map(([key, points]) => {
      const [vehicleId, day] = key.split('|');
      const a = Tracks.analyse(points.sort((x, y) => x.t - y.t));
      const span = points[points.length - 1].t - points[0].t;
      return { vehicleId, day, meters: a.meters, moving: a.moving / 1000, idle: Math.max(0, span - a.moving) / 1000 };
    });
  },

  // Рейсы
  getTrips() { return this._get(DB_KEYS.TRIPS); },
  addTrip(trip) {
    return this._add(DB_KEYS.TRIPS, { orderId: null, leftAt: null, status: 'draft', fill: null, volume: null, weight: null, ticket: '', photo: null, note: '', arrivedAt: new Date().toISOString(), ...trip });
  },
  updateTrip(id, updates) { this._update(DB_KEYS.TRIPS, id, updates); },
  deleteTrip(id) { this._remove(DB_KEYS.TRIPS, id); },
  _meters(a, b) {
    const rad = x => x * Math.PI / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
  },
  // Демо-версия серверного определения рейса: 2 минуты в зоне выгрузки
  _detectTrip(point) {
    const inside = d => d.active !== false && this._meters(d, point) <= d.radius;
    const dump = this.getDumpsites().find(inside);
    if (!dump) return;
    const at = Date.parse(point.at);
    const half = 30 * 60000;
    const old = this.getTrips().find(t => t.vehicleId === point.vehicleId && t.dumpsiteId === dump.id &&
      Date.parse(t.arrivedAt) <= at + half && Date.parse(t.leftAt || t.arrivedAt) >= at - half);
    if (old) { if (!old.leftAt || old.leftAt < point.at) this.updateTrip(old.id, { leftAt: point.at }); return; }
    const first = this._get(DB_KEYS.TRACK).filter(p => p.vehicleId === point.vehicleId && Date.parse(p.at) >= at - half && p.at <= point.at && this._meters(dump, p) <= dump.radius)
      .map(p => p.at).sort()[0];
    if (!first || at - Date.parse(first) < 2 * 60000) return;
    const car = this.getVehicleById(point.vehicleId) || {};
    const job = this.getOrders().filter(o => o.vehicleId === car.id && o.status !== 'pending' && o.date === localDate(new Date(first)))
      .sort((a, b) => (b.status === 'in_progress') - (a.status === 'in_progress') || b.number - a.number)[0];
    this.addTrip({ vehicleId: car.id, driverId: car.driverId || null, dumpsiteId: dump.id, source: 'auto', arrivedAt: first, leftAt: point.at,
      orderId: job ? job.id : null, wasteTypeId: (job && job.wasteTypeId) || ((car.wasteTypes || []).length === 1 ? car.wasteTypes[0] : null) });
  },
  async submitTrip({ tripId, dumpsiteId, wasteTypeId, fill, weight, ticket, photo }) {
    const user = this.getSession();
    const car = this.getVehicleByDriver(user.id) || this.getVehicleById(user.vehicleId);
    if (!car) return false;
    const recent = t => t.vehicleId === car.id && t.dumpsiteId === dumpsiteId;
    const trip = tripId ? this.getTrips().find(t => t.id === tripId)
      : this.getTrips().find(t => recent(t) && t.status === 'draft' && Date.now() - Date.parse(t.leftAt || t.arrivedAt) < 2 * 3600000);
    if (!trip && this.getTrips().some(t => recent(t) && t.status !== 'rejected' && Date.now() - Date.parse(t.arrivedAt) < 600000)) return false;
    const id = trip ? trip.id : this.addTrip({ vehicleId: car.id, driverId: user.id, dumpsiteId, source: 'driver' }).id;
    this.updateTrip(id, { dumpsiteId, wasteTypeId, fill, weight, ticket, photo, status: 'pending',
      volume: car.bodyVolume ? Math.round(car.bodyVolume * fill * 100) / 100 : null });
    return true;
  },
  async getTrack(vehicleId, from, to) {
    return this._get(DB_KEYS.TRACK).filter(p => p.vehicleId === vehicleId && p.at >= from && p.at <= to);
  },

  // Контейнеры площадки. rows заменяет все строки площадки; строка того же типа сохраняет id
  getStreams() { return this._get(DB_KEYS.STREAMS); },
  getStreamsBySite(siteId) { return this.getStreams().filter(c => c.siteId === siteId); },
  saveStreams(siteId, rows) {
    const all = this.getStreams();
    const own = all.filter(c => c.siteId === siteId);
    const next = rows.map(row => {
      const old = own.find(c => c.wasteTypeId === row.wasteTypeId);
      const stream = { active: true, kind: '', count: 0, scheduleDays: [], scheduleTime: '', ...old, ...row, siteId, id: old ? old.id : genId() };
      // в облаке историю пишет база
      if (!sbEnabled && old) {
        const changes = {};
        ['scheduleDays', 'scheduleTime', 'active'].forEach(k => { if (JSON.stringify(old[k]) !== JSON.stringify(stream[k])) changes[k] = [old[k], stream[k]]; });
        if (Object.keys(changes).length) this._set(DB_KEYS.SCHEDULE_LOG, [...this.getScheduleHistory(),
          { id: genId(), siteId, wasteTypeId: stream.wasteTypeId, changedAt: new Date().toISOString(), changedBy: (this.getSession() || {}).id, reason: stream.changeReason || '', changes }]);
        stream.changeReason = '';
      }
      return stream;
    });
    this._set(DB_KEYS.STREAMS, [...all.filter(c => c.siteId !== siteId), ...next]);
  },

  // Visits
  getVisits() { return this._get(DB_KEYS.VISITS); },
  getVisitsByOrder(orderId) { return this._get(DB_KEYS.VISITS).filter(v => v.orderId === orderId); },
  getVisit(orderId, siteId) { return this._get(DB_KEYS.VISITS).find(v => v.orderId === orderId && v.siteId === siteId); },
  createVisit(visit) {
    const list = this._get(DB_KEYS.VISITS);
    visit.id = genId();
    list.push(visit);
    this._set(DB_KEYS.VISITS, list);
    return visit;
  },
  updateVisit(id, updates) {
    const list = this._get(DB_KEYS.VISITS);
    const i = list.findIndex(v => v.id === id);
    if (i !== -1) { list[i] = { ...list[i], ...updates }; this._set(DB_KEYS.VISITS, list); }
  },

  // Приводит визиты наряда в соответствие с маршрутом и машиной
  replaceVisits(orderId, siteIds, vehicleId) {
    const list = this._get(DB_KEYS.VISITS);
    const own = list.filter(v => v.orderId === orderId);
    const next = siteIds.map(siteId => {
      const old = own.find(v => v.siteId === siteId);
      return old ? { ...old, vehicleId } : { id: genId(), orderId, siteId, vehicleId, status: 'pending', arrivedAt: null, completedAt: null, photoBefore: null, photoAfter: null, lat: null, lng: null };
    });
    this._set(DB_KEYS.VISITS, [...list.filter(v => v.orderId !== orderId), ...next]);
  },

  // Violations
  getViolations() { return this._get(DB_KEYS.VIOLATIONS); },
  updateViolation(id, updates) {
    const list = this._get(DB_KEYS.VIOLATIONS);
    const i = list.findIndex(v => v.id === id);
    if (i !== -1) { list[i] = { ...list[i], ...updates }; this._set(DB_KEYS.VIOLATIONS, list); }
  },
  addViolation(viol) {
    const list = this._get(DB_KEYS.VIOLATIONS);
    viol.id = genId();
    viol.timestamp = new Date().toISOString();
    list.push(viol);
    this._set(DB_KEYS.VIOLATIONS, list);
    return viol;
  },

  // ─── Локальный демо-режим (в облачном эти методы заменяет cloud.js) ─
  passwordMin: 4,
  status: () => 'local',
  async signIn(username, password) {
    const user = this.login(username, password);
    if (user) this.setSession(user);
    return user;
  },
  async restore() {
    const session = this.getSession();
    return (session && this.getUserById(session.id)) || null;
  },
  async signOut() { this.clearSession(); },

  async startOrder(orderId) {
    const order = this.getOrderById(orderId);
    if (!order || order.status !== 'pending') return false;
    this.replaceVisits(orderId, order.sites, order.vehicleId);
    this.updateOrder(orderId, { status: 'in_progress' });
    this.updateVehicle(order.vehicleId, { status: 'en_route' });
    return true;
  },
  async arrive(visitId, pos, distance) {
    const visit = this.getVisits().find(v => v.id === visitId);
    if (!visit || visit.status !== 'pending') return false;
    this.updateVisit(visitId, { status: 'in_progress', arrivedAt: new Date().toISOString(), lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, arriveDistance: distance });
    this.updateVehicle(this.getOrderById(visit.orderId).vehicleId, { status: 'at_site', ...(pos || {}) });
    return true;
  },
  // Закрывает наряд, когда не осталось начатых и новых площадок
  _advance(orderId) {
    const order = this.getOrderById(orderId);
    const visits = this.getVisitsByOrder(orderId);
    const started = visits.some(v => v.status === 'in_progress');
    const open = started || visits.some(v => v.status === 'pending');
    if (!open) this.updateOrder(orderId, { status: 'completed' });
    this.updateVehicle(order.vehicleId, { status: !open ? 'idle' : started ? 'at_site' : 'en_route' });
  },
  async completeVisit(visitId) {
    const visit = this.getVisits().find(v => v.id === visitId);
    if (!visit || visit.status !== 'in_progress' || !visit.photoAfter) return false;
    this.updateVisit(visitId, { status: 'completed', completedAt: new Date().toISOString() });
    this._advance(visit.orderId);
    return true;
  },
  async skipVisit(visitId, reason) {
    const visit = this.getVisits().find(v => v.id === visitId);
    if (!visit || (visit.status !== 'pending' && visit.status !== 'in_progress')) return false;
    this.updateVisit(visitId, { status: 'skipped', skipReason: reason });
    this.addViolation({ orderId: visit.orderId, siteId: visit.siteId, type: 'missed_site', description: reason, driverId: this.getOrderById(visit.orderId).driverId });
    this._advance(visit.orderId);
    return true;
  },
  async setPhoto(visit, kind, dataUrl) {
    this.updateVisit(visit.id, { [kind === 'before' ? 'photoBefore' : 'photoAfter']: dataUrl });
    const fresh = this.getVisits().find(v => v.id === visit.id);
    const reported = this.getViolations().some(v => v.type === 'no_photo' && v.orderId === visit.orderId && v.siteId === visit.siteId);
    if (kind === 'after' && fresh && !fresh.photoBefore && !reported) {
      this.addViolation({ orderId: visit.orderId, siteId: visit.siteId, type: 'no_photo', description: 'Отсутствует фото ДО уборки', driverId: this.getOrderById(visit.orderId).driverId });
    }
    return true;
  },
  async reportPosition(vehicleId, pos, speed) {
    const at = new Date().toISOString();
    this.updateVehicle(vehicleId, { ...pos, speed, lastGpsAt: at });
    this.addTrackPoint({ vehicleId, at, ...pos, speed });
  },
  async photoUrl(value) { return value || ''; },

  // ─── Участки и наряды по графику ─
  getRoutes() { return this._get(DB_KEYS.ROUTES); },
  getRoute(district, wasteTypeId) { return this.getRoutes().find(r => r.district === district && r.wasteTypeId === wasteTypeId); },
  setRoute(district, wasteTypeId, fields) {
    const list = this.getRoutes();
    const i = list.findIndex(r => r.district === district && r.wasteTypeId === wasteTypeId);
    if (i !== -1) list[i] = { ...list[i], ...fields };
    else list.push({ id: `${district}|${wasteTypeId}`, district, wasteTypeId, driverId: null, vehicleId: null, maxSites: 20, auto: false, ...fields });
    this._set(DB_KEYS.ROUTES, list);
  },
  // Демо-версия серверной функции generate_orders
  async generateOrders(day, onlyAuto = false) {
    const iso = new Date(day + 'T12:00:00').getDay() || 7;
    const result = { created: 0, sites: 0, unassigned: [] };
    const sites = this.getSites().filter(s => s.active !== false);
    this.getWasteTypes().filter(t => t.active !== false).forEach(type => {
      const covered = new Set(this.getOrders().filter(o => o.date === day && (!o.wasteTypeId || o.wasteTypeId === type.id)).flatMap(o => o.sites));
      const due = new Set(this.getStreams().filter(c => c.active !== false && c.wasteTypeId === type.id && c.scheduleDays.includes(iso)).map(c => c.siteId));
      const groups = {};
      sites.filter(s => due.has(s.id) && !covered.has(s.id)).forEach(s => { (groups[s.district] = groups[s.district] || []).push(s); });
      Object.keys(groups).sort().forEach(district => {
        const route = this.getRoute(district, type.id) || {};
        if (onlyAuto && !route.auto) return;
        const car = route.vehicleId && this.getVehicleById(route.vehicleId);
        const fits = car && (!(car.wasteTypes || []).length || car.wasteTypes.includes(type.id));
        if (!route.driverId || !fits) { result.unassigned.push(`${district} — ${type.name}`); return; }
        const rest = groups[district];
        let from = car;
        while (rest.length) {
          const chunk = [];
          while (rest.length && chunk.length < (route.maxSites || 20)) {
            const near = p => (p.lat - from.lat) ** 2 + ((p.lng - from.lng) * Math.cos(p.lat * Math.PI / 180)) ** 2;
            let best = 0;
            rest.forEach((p, i) => { if (near(p) < near(rest[best])) best = i; });
            [from] = rest.splice(best, 1);
            chunk.push(from.id);
          }
          const order = this.createOrder({ date: day, district, driverId: route.driverId, vehicleId: route.vehicleId, sites: chunk, wasteTypeId: type.id, notes: 'Создан по графику', status: 'pending', auto: true });
          this.replaceVisits(order.id, chunk, route.vehicleId);
          result.created++;
          result.sites += chunk.length;
        }
      });
    });
    return result;
  },
  // В облаке это делает база по расписанию, в демо — при входе
  async dailyJob() { await this.generateOrders(localDate(), true); },

  // Stats helpers
  getStats() {
    const orders = this.getOrders();
    const visits = this.getVisits();
    const today = localDate();
    const todayOrders = orders.filter(o => o.date === today);
    const todayVisits = visits.filter(v => todayOrders.find(o => o.id === v.orderId));
    return {
      todayOrders: todayOrders.length,
      completedOrders: todayOrders.filter(o => o.status === 'completed').length,
      inProgressOrders: todayOrders.filter(o => o.status === 'in_progress').length,
      todayVisits: todayVisits.length,
      completedVisits: todayVisits.filter(v => v.status === 'completed').length,
      skippedVisits: todayVisits.filter(v => v.status === 'skipped').length,
      violations: this.getViolations().filter(v => {
        const o = orders.find(o => o.id === v.orderId);
        return o && o.date === today;
      }).length
    };
  }
};
