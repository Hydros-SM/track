// Управление пользователями. Служебный ключ есть только здесь, на сервере.
// Вызывать может только администратор.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['driver', 'dispatcher', 'manager', 'admin'];
const email = (login: string) => `${login}@tazaqala.com`;
const validLogin = (v: unknown) => typeof v === 'string' && /^[a-z0-9._-]{3,32}$/.test(v);
const validPassword = (v: unknown) => typeof v === 'string' && v.length >= 8 && v.length <= 72;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Метод не поддерживается' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth.user) return reply({ error: 'Войдите в систему' }, 401);
  const { data: me } = await admin.from('profiles').select('role').eq('id', auth.user.id).maybeSingle();
  if (me?.role !== 'admin') return reply({ error: 'Только для администратора' }, 403);

  const body = await req.json().catch(() => ({}));
  const login = typeof body.username === 'string' ? body.username.trim().toLowerCase() : body.username;

  if (body.action === 'create') {
    const name = String(body.name ?? '').trim();
    if (!name || !ROLES.includes(body.role)) return reply({ error: 'Укажите имя и роль' }, 400);
    if (!validLogin(login)) return reply({ error: 'Логин: 3–32 символа, латиница, цифры, точка, дефис' }, 400);
    if (!validPassword(body.password)) return reply({ error: 'Пароль: от 8 до 72 символов' }, 400);
    const { data, error } = await admin.auth.admin.createUser({ email: email(login), password: body.password, email_confirm: true });
    if (error) return reply({ error: 'Не удалось создать: возможно, логин занят' }, 400);
    const { error: profileError } = await admin.from('profiles').insert({ id: data.user.id, name, username: login, role: body.role });
    if (profileError) {
      await admin.auth.admin.deleteUser(data.user.id);
      return reply({ error: 'Не удалось создать профиль: ' + profileError.message }, 400);
    }
    return reply({ id: data.user.id });
  }

  if (typeof body.id !== 'string') return reply({ error: 'Не указан пользователь' }, 400);

  if (body.action === 'update') {
    const change: Record<string, unknown> = {};
    if (body.password !== undefined && body.password !== null) {
      if (!validPassword(body.password)) return reply({ error: 'Пароль: от 8 до 72 символов' }, 400);
      change.password = body.password;
    }
    if (login) {
      if (!validLogin(login)) return reply({ error: 'Неверный логин' }, 400);
      change.email = email(login);
      change.email_confirm = true;
    }
    const { error } = await admin.auth.admin.updateUserById(body.id, change);
    if (error) return reply({ error: error.message }, 400);
    if (login) await admin.from('profiles').update({ username: login }).eq('id', body.id);
    return reply({ ok: true });
  }

  if (body.action === 'delete') {
    if (body.id === auth.user.id) return reply({ error: 'Нельзя удалить себя' }, 400);
    const { error } = await admin.auth.admin.deleteUser(body.id);
    if (error) return reply({ error: error.message }, 400);
    return reply({ ok: true });
  }

  return reply({ error: 'Неизвестное действие' }, 400);
});
