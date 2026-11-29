// Приём координат от приложения-трекера (Traccar Client).
// Вход без учётной записи: машину определяет секретный «идентификатор устройства».
// В настройках функции проверку JWT нужно выключить.
import { createClient } from 'npm:@supabase/supabase-js@2';

// <parse>
type Point = { at: string; lat: number; lng: number; speed: number; bearing: number | null; accuracy: number | null };

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

// секунды или миллисекунды от 1970 года, ISO 8601 либо «гггг-мм-дд чч:мм:сс» (UTC)
function parseTime(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const n = num(v);
  let d: Date;
  if (n !== null) d = new Date(n < 1e11 ? n * 1000 : n);
  else {
    const s = String(v);
    d = new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
  }
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function build(at: unknown, lat: unknown, lng: unknown, speed: number, bearing: unknown, accuracy: unknown): Point | null {
  const time = parseTime(at);
  const a = num(lat);
  const o = num(lng);
  if (!time || a === null || o === null) return null;
  const b = num(bearing);
  return { at: time, lat: a, lng: o, speed: Math.max(0, Math.round(speed * 10) / 10), bearing: b !== null && b >= 0 ? b : null, accuracy: num(accuracy) };
}

// Протокол OsmAnd: параметры в адресе или в теле формы, скорость в узлах
function fromParams(p: Record<string, string>): Point[] {
  const pair = (p.location ?? '').split(',');
  const point = build(p.timestamp ?? Date.now(), p.lat ?? pair[0], p.lon ?? pair[1], (num(p.speed) ?? 0) * 1.852, p.bearing ?? p.heading, p.accuracy);
  return point && p.valid !== 'false' && p.valid !== '0' ? [point] : [];
}

// Новые версии приложения присылают JSON: { device_id, location: { timestamp, coords: {...} } }, скорость в м/с
// deno-lint-ignore no-explicit-any
function fromJson(body: any): Point[] {
  const list = [body?.location ?? body].flat();
  return list.map((l) => {
    const c = l?.coords ?? l;
    return build(l?.timestamp, c?.latitude ?? c?.lat, c?.longitude ?? c?.lon, (num(c?.speed) ?? 0) * 3.6, c?.heading ?? c?.bearing, c?.accuracy);
  }).filter((x): x is Point => x !== null);
}

function parseRequest(query: Record<string, string>, contentType: string, text: string): { token: string; points: Point[] } {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[') || contentType.includes('json')) {
    let body;
    try { body = JSON.parse(trimmed); } catch { return { token: query.id ?? query.deviceid ?? '', points: [] }; }
    const token = query.id ?? query.deviceid ?? body?.device_id ?? body?.deviceid ?? body?.id ?? body?.[0]?.device_id ?? '';
    return { token: String(token), points: fromJson(body) };
  }
  const params = { ...query, ...Object.fromEntries(new URLSearchParams(trimmed)) };
  return { token: params.id ?? params.deviceid ?? '', points: fromParams(params) };
}
// </parse>

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (Number(req.headers.get('content-length') ?? 0) > 200_000) return new Response('Too large', { status: 413 });

  const text = req.method === 'POST' ? (await req.text()).slice(0, 200_000) : '';
  const query = Object.fromEntries(new URL(req.url).searchParams);
  const { token, points } = parseRequest(query, req.headers.get('content-type') ?? '', text);
  if (!/^[a-f0-9]{32}$/.test(token)) return new Response('Unknown device', { status: 401 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  if (!points.length) {
    // образец запроса виден диспетчеру: поможет, если приложение шлёт другой формат
    await db.rpc('note_gps_error', { device_token: token, message: `Не разобраны координаты: ${req.method} ${new URL(req.url).search} ${text}` });
    return new Response('No position', { status: 400 });
  }
  for (let i = 0; i < points.length; i += 500) {
    const { error } = await db.rpc('ingest_gps', { device_token: token, points: points.slice(i, i + 500) });
    if (error) {
      const unknown = error.code === '42501';
      return new Response(unknown ? 'Unknown device' : 'Storage error', { status: unknown ? 401 : 500 });
    }
  }
  return new Response('OK');
});
