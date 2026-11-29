'use strict';

// Облачный режим: подменяет хранилище Data на таблицы Supabase.
// Чтение идёт из памяти (на устройстве данные не сохраняются), запись —
// по отдельным строкам и только изменившимися полями. Права проверяет база.
if (sbEnabled) (() => {
  const TABLES = {
    [DB_KEYS.USERS]: 'profiles', [DB_KEYS.VEHICLES]: 'vehicles', [DB_KEYS.SITES]: 'sites',
    [DB_KEYS.ORDERS]: 'orders', [DB_KEYS.VISITS]: 'visits', [DB_KEYS.VIOLATIONS]: 'violations',
    [DB_KEYS.ROUTES]: 'district_routes', [DB_KEYS.TYPES]: 'waste_types', [DB_KEYS.DUMPS]: 'dumpsites',
    [DB_KEYS.STREAMS]: 'site_containers', [DB_KEYS.HISTORY]: 'vehicle_history',
    [DB_KEYS.DEVICES]: 'gps_devices', [DB_KEYS.SETTINGS]: 'app_settings', [DB_KEYS.TRIPS]: 'trips', [DB_KEYS.SCHEDULE_LOG]: 'schedule_history'
  };
  const EMAIL_DOMAIN = '@tazaqala.com'; // логин → технический email

  let cache = {};
  let queue = Promise.resolve();
  let pending = 0;      // записи в очереди
  let version = 0;      // растёт при каждой записи
  let signedIn = false;
  let channel = null, poll = null, reloadTimer = null, lastGps = 0;
  const photoUrls = new Map();

  let status = 'ok';
  function setStatus(next) {
    if (status === next) return;
    status = next;
    window.dispatchEvent(new CustomEvent('tbo-status'));
  }
  const failed = message => window.dispatchEvent(new CustomEvent('tbo-write-failed', { detail: { message } }));
  const clone = v => structuredClone(v);
  const check = ({ data, error }) => { if (error) throw error; return data; };

  // ─── Чтение ───────────────────────────────────────────────
  // Сервер отдаёт не больше 1000 строк за раз, поэтому читаем частями
  const PAGE = 1000;
  async function readAll(query) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const part = check(await query().range(from, from + PAGE - 1));
      rows.push(...part);
      if (part.length < PAGE) return rows;
    }
  }
  async function readTable(table) {
    // этих таблиц нет, пока не выполнены обновления из папки supabase
    const optional = ['district_routes', 'waste_types', 'dumpsites', 'site_containers', 'vehicle_history', 'gps_devices', 'app_settings', 'trips', 'schedule_history'];
    try { return await readAll(() => sb.from(table).select('*').order('id')); }
    catch (e) {
      if (optional.includes(table) && ['PGRST205', '42P01'].includes(e.code)) return [];
      throw e;
    }
  }
  async function load() {
    if (!signedIn) return false;
    if (pending) { scheduleReload(); return false; }
    const started = version;
    try {
      const entries = await Promise.all(Object.entries(TABLES).map(async ([key, table]) =>
        [key, await readTable(table)]));
      if (!signedIn) return false;
      if (started !== version) { scheduleReload(); return false; } // пока читали, данные изменились
      const next = Object.fromEntries(entries);
      next[DB_KEYS.SITES].sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
      const changed = JSON.stringify(next) !== JSON.stringify(cache);
      cache = next;
      setStatus('ok');
      if (changed) window.dispatchEvent(new CustomEvent('tbo-sync'));
      return true;
    } catch (e) {
      console.warn('[cloud] load:', e);
      setStatus('error');
      return false;
    }
  }
  function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(load, 400);
  }

  // ─── Запись ───────────────────────────────────────────────
  // Операции выполняются по порядку: сначала создать машину, потом привязать.
  function enqueue(operation) {
    pending++;
    version++;
    const result = queue.then(operation);
    queue = result.then(() => setStatus('ok'), e => {
      console.warn('[cloud] write:', e);
      setStatus(navigator.onLine ? 'ok' : 'error');
      failed(e.message);
    }).then(() => { pending--; scheduleReload(); });
    return result;
  }
  // Если политика не пропустила запись, база молча меняет 0 строк
  const touched = response => { if (!check(response).length) throw new Error('Нет прав на это изменение или запись уже удалена'); };
  const nulls = row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v === undefined ? null : v]));

  Data.init = () => {
    // следы старой версии: там лежали пароли открытым текстом
    [...Object.values(DB_KEYS), 'tbo_unsynced_seed'].forEach(k => localStorage.removeItem(k));
  };
  Data._get = key => clone(cache[key] || []);
  Data._set = (key, list) => {
    const table = TABLES[key];
    const before = new Map((cache[key] || []).map(r => [r.id, r]));
    cache[key] = clone(list);
    list.forEach(row => {
      const old = before.get(row.id);
      before.delete(row.id);
      if (!old) { enqueue(async () => touched(await sb.from(table).insert(nulls(row)).select('id'))).catch(() => {}); return; }
      const patch = nulls(Object.fromEntries(Object.keys(row).filter(k => JSON.stringify(row[k]) !== JSON.stringify(old[k])).map(k => [k, row[k]])));
      if (Object.keys(patch).length) enqueue(async () => touched(await sb.from(table).update(patch).eq('id', row.id).select('id'))).catch(() => {});
    });
    before.forEach((_, id) => enqueue(async () => touched(await sb.from(table).delete().eq('id', id).select('id'))).catch(() => {}));
  };

  // Визиты создаёт и удаляет сама база (триггер на нарядах)
  Data.replaceVisits = () => {};
  Data.deleteOrder = id => {
    cache[DB_KEYS.VISITS] = cache[DB_KEYS.VISITS].filter(v => v.orderId !== id);
    Data._set(DB_KEYS.ORDERS, Data.getOrders().filter(o => o.id !== id));
  };
  Data.createOrder = ({ date, district, driverId, vehicleId, sites, notes, wasteTypeId }) => enqueue(async () => {
    const row = check(await sb.from('orders').insert({ date, district, driverId, vehicleId, sites, notes, wasteTypeId }).select().single());
    cache[DB_KEYS.ORDERS].push(row);
    return row;
  });

  // Контейнеры удалённой площадки удаляет сама база
  Data.deleteSite = id => {
    cache[DB_KEYS.STREAMS] = (cache[DB_KEYS.STREAMS] || []).filter(c => c.siteId !== id);
    Data._set(DB_KEYS.SITES, Data.getSites().filter(s => s.id !== id));
  };

  // Наряды по графику создаёт база; ежедневный запуск тоже на сервере
  Data.generateOrders = day => enqueue(async () => check(await sb.rpc('generate_orders', { day })));
  Data.dailyJob = async () => {};

  // ─── GPS ──────────────────────────────────────────────────
  Data.getTrack = (vehicleId, from, to) => readAll(() => sb.from('gps_points').select('at,lat,lng,speed')
    .eq('vehicleId', vehicleId).gte('at', from).lte('at', to).order('at'));
  Data.createGpsToken = (vehicle, renew) => enqueue(async () => check(await sb.rpc('gps_token', { vehicle, renew })));
  Data.addTrackPoint = () => {};
  Data.createPlan = (day, routes) => enqueue(async () => check(await sb.rpc('create_plan', { day, routes })));
  Data.trackStats = (from, to) => readAll(() => sb.rpc('track_stats', { day_from: from, day_to: to }));

  // Рейсы по треку находит база
  Data.submitTrip = async ({ tripId, dumpsiteId, wasteTypeId, fill, weight, ticket, photo }) => {
    try {
      const { data: auth } = await sb.auth.getUser();
      const blob = await (await fetch(photo)).blob();
      const path = `trips/${auth.user.id}/${Date.now()}.jpg`;
      check(await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' }));
      return action('submit_trip', { dumpsite: dumpsiteId, waste: wasteTypeId, load_fill: fill, photo_path: path, load_weight: weight, ticket_number: ticket, trip_id: tripId });
    } catch (e) {
      console.warn('[cloud] trip:', e);
      failed('Выгрузка не отправлена. Проверьте связь и повторите.');
      return false;
    }
  };

  // Положение машины меняется часто: обновляем одну строку, а не перечитываем всё
  function onChange(payload) {
    const list = cache[DB_KEYS.VEHICLES];
    if (payload.table !== 'vehicles' || payload.eventType !== 'UPDATE' || !list || pending) { scheduleReload(); return; }
    const i = list.findIndex(v => v.id === payload.new.id);
    if (i === -1) { scheduleReload(); return; }
    list[i] = { ...list[i], ...payload.new };
    version++;
    window.dispatchEvent(new CustomEvent('tbo-sync'));
  }

  // ─── Пользователи: только через серверную функцию ─────────
  async function adminCall(body) {
    const { data, error } = await sb.functions.invoke('admin-users', { body });
    if (!error) return data;
    const details = error.context && error.context.json ? await error.context.json().catch(() => null) : null;
    throw new Error((details && details.error) || 'Функция admin-users недоступна');
  }
  const localUpdateUser = Data.updateUser.bind(Data);
  Data.passwordMin = 8;
  Data.addUser = ({ name, username, password, role }) => enqueue(async () => {
    const { id } = await adminCall({ action: 'create', name, username, password, role });
    const row = { id, name, username: username.toLowerCase(), role, vehicleId: null };
    cache[DB_KEYS.USERS].push(row);
    return row;
  });
  Data.updateUser = (id, updates) => {
    const { password, username, ...rest } = updates;
    const old = Data.getUserById(id);
    const rename = username && old && username.toLowerCase() !== old.username;
    if (password || rename) enqueue(() => adminCall({ action: 'update', id, password, username: rename ? username : undefined })).catch(() => {});
    localUpdateUser(id, rest);
  };
  Data.deleteUser = id => {
    cache[DB_KEYS.USERS] = cache[DB_KEYS.USERS].filter(u => u.id !== id);
    enqueue(() => adminCall({ action: 'delete', id })).catch(() => {});
  };

  // ─── Вход ─────────────────────────────────────────────────
  async function open(userId) {
    signedIn = true;
    if (!await load()) { await Data.signOut(); throw new Error('Не удалось загрузить данные'); }
    const user = Data.getUserById(userId);
    if (!user) { await Data.signOut(); return null; } // учётная запись без профиля
    channel = sb.channel('app').on('postgres_changes', { event: '*', schema: 'public' }, onChange).subscribe();
    poll = setInterval(load, 30000);
    return user;
  }
  Data.signIn = async (login, password) => {
    const email = login.includes('@') ? login : login.toLowerCase() + EMAIL_DOMAIN;
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.status === 400) return null; // неверный логин или пароль
      throw new Error('Нет связи с сервером');
    }
    return open(data.user.id);
  };
  Data.restore = async () => {
    const { data } = await sb.auth.getSession();
    return data.session ? open(data.session.user.id) : null;
  };
  Data.signOut = async () => {
    signedIn = false;
    clearInterval(poll);
    clearTimeout(reloadTimer);
    if (channel) { sb.removeChannel(channel); channel = null; }
    cache = {};
    photoUrls.clear();
    await sb.auth.signOut({ scope: 'local' });
  };

  // ─── Действия водителя: проверяет и выполняет сервер ──────
  async function action(name, args) {
    try {
      await queue;
      check(await sb.rpc(name, args));
      version++;
      await load();
      return true;
    } catch (e) {
      console.warn(`[cloud] ${name}:`, e);
      failed(e.message);
      return false;
    }
  }
  Data.startOrder = orderId => action('start_order', { order_id: orderId });
  Data.arrive = (visitId, pos) => action('arrive', { visit_id: visitId, at_lat: pos ? pos.lat : null, at_lng: pos ? pos.lng : null });
  Data.completeVisit = visitId => action('complete_visit', { visit_id: visitId });
  Data.skipVisit = (visitId, reason) => action('skip_visit', { visit_id: visitId, reason });
  Data.setPhoto = async (visit, kind, dataUrl) => {
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const path = `${visit.id}/${kind}-${Date.now()}.jpg`;
      check(await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' }));
      return action('set_photo', { visit_id: visit.id, kind, path });
    } catch (e) {
      console.warn('[cloud] photo:', e);
      failed('Фото не загружено. Проверьте связь и снимите ещё раз.');
      return false;
    }
  };
  Data.reportPosition = async (vehicleId, pos, speed) => {
    if (Date.now() - lastGps < 5000) return;
    lastGps = Date.now();
    const { error } = await sb.rpc('report_position', { at_lat: pos.lat, at_lng: pos.lng, at_speed: speed });
    setStatus(error ? 'error' : 'ok');
  };
  // Фото лежат в закрытом хранилище: выдаём временную ссылку на час
  Data.photoUrl = async path => {
    if (!path) return '';
    const hit = photoUrls.get(path);
    if (hit && hit.until > Date.now()) return hit.url;
    const { data, error } = await sb.storage.from('photos').createSignedUrl(path, 3600);
    if (error) return '';
    photoUrls.set(path, { url: data.signedUrl, until: Date.now() + 3000000 });
    return data.signedUrl;
  };

  Data.status = () => status;
  window.addEventListener('online', scheduleReload);
})();
