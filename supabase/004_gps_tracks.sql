-- Этап 2: приём GPS с телефонов и хранение треков. Запускать после 003_waste_types.sql.
begin;

create table public.app_settings (
  id text primary key,
  value jsonb not null
);
-- запись треков идёт в эти часы (местное время) или пока у машины есть начатый наряд
insert into public.app_settings (id, value) values ('gps', '{"shiftStart":"05:00","shiftEnd":"23:00"}');

-- Код устройства машины. id совпадает с id машины.
create table public.gps_devices (
  id text primary key references public.vehicles(id) on delete cascade,
  token text not null unique,
  "lastSeenAt" timestamptz,
  "lastError" text
);

create table public.gps_points (
  id bigint generated always as identity primary key,
  "vehicleId" text not null references public.vehicles(id) on delete cascade,
  at timestamptz not null,
  lat double precision not null, lng double precision not null,
  speed real not null default 0,          -- км/ч
  bearing real, accuracy real,
  source text not null default 'phone',
  unique ("vehicleId", at)
);

alter table public.app_settings enable row level security;
alter table public.gps_devices  enable row level security;
alter table public.gps_points   enable row level security;
revoke all on public.app_settings, public.gps_devices, public.gps_points from anon, authenticated;
grant select, insert, update on public.app_settings to authenticated;
grant select on public.gps_devices, public.gps_points to authenticated;
create policy read on public.app_settings for select to authenticated using (private.is_staff());
create policy edit on public.app_settings for all to authenticated using (private.is_editor()) with check (private.is_editor());
-- коды видят только диспетчер и администратор
create policy read on public.gps_devices for select to authenticated using (private.is_editor());
create policy read on public.gps_points for select to authenticated using (private.is_staff());

-- Одна точка: записывается только в смену; положение машины двигается только вперёд по времени
create function private.record_point(vehicle text, p_at timestamptz, p_lat double precision, p_lng double precision,
    p_speed real, p_bearing real, p_accuracy real, p_source text) returns boolean
  language plpgsql security definer set search_path = '' as $$
declare cfg jsonb; local_time time; from_t time; to_t time; in_shift boolean;
begin
  if p_at is null or p_lat is null or p_lng is null or abs(p_lat) > 90 or abs(p_lng) > 180 or (p_lat = 0 and p_lng = 0) then return false; end if;
  if p_at > now() + interval '10 minutes' or p_at < now() - interval '30 days' then return false; end if;
  if p_accuracy > 200 then return false; end if;
  select value into cfg from public.app_settings where id = 'gps';
  from_t := coalesce(cfg->>'shiftStart', '00:00')::time;
  to_t := coalesce(cfg->>'shiftEnd', '23:59')::time;
  local_time := (p_at at time zone 'Asia/Qostanay')::time;
  in_shift := case when from_t <= to_t then local_time between from_t and to_t else local_time >= from_t or local_time <= to_t end;
  if not in_shift and not exists (select 1 from public.orders where "vehicleId" = vehicle and status = 'in_progress') then return false; end if;
  insert into public.gps_points ("vehicleId", at, lat, lng, speed, bearing, accuracy, source)
    values (vehicle, p_at, p_lat, p_lng, greatest(0, least(coalesce(p_speed, 0), 250)), p_bearing, p_accuracy, p_source)
    on conflict ("vehicleId", at) do nothing;
  if not found then return false; end if;
  update public.vehicles set lat = p_lat, lng = p_lng, speed = round(greatest(0, least(coalesce(p_speed, 0), 250))), "lastGpsAt" = p_at
    where id = vehicle and ("lastGpsAt" is null or "lastGpsAt" < p_at);
  return true;
end $$;

-- Приём от серверной функции gps: пачка точек по коду устройства
create function public.ingest_gps(device_token text, points jsonb) returns int
  language plpgsql security definer set search_path = '' as $$
declare vehicle text; p jsonb; saved int := 0;
begin
  select id into vehicle from public.gps_devices where token = device_token;
  if vehicle is null then raise exception 'Неизвестный код устройства' using errcode = '42501'; end if;
  if jsonb_typeof(points) <> 'array' or jsonb_array_length(points) > 500 then raise exception 'Неверный набор точек'; end if;
  for p in select * from jsonb_array_elements(points) loop
    if private.record_point(vehicle, (p->>'at')::timestamptz, (p->>'lat')::double precision, (p->>'lng')::double precision,
        (p->>'speed')::real, (p->>'bearing')::real, (p->>'accuracy')::real, 'phone') then
      saved := saved + 1;
    end if;
  end loop;
  update public.gps_devices set "lastSeenAt" = now(), "lastError" = null where id = vehicle;
  return saved;
end $$;

create function public.note_gps_error(device_token text, message text) returns void
  language sql security definer set search_path = '' as $$
  update public.gps_devices set "lastSeenAt" = now(), "lastError" = left(message, 600) where token = device_token
$$;
revoke execute on function public.ingest_gps(text, jsonb), public.note_gps_error(text, text) from public, anon, authenticated;
grant execute on function public.ingest_gps(text, jsonb), public.note_gps_error(text, text) to service_role;

-- Выдать или заменить код устройства машины
create function public.gps_token(vehicle text, renew boolean default false) returns text
  language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  if not private.is_editor() then raise exception 'Нет доступа' using errcode = '42501'; end if;
  insert into public.gps_devices (id, token) values (vehicle, replace(gen_random_uuid()::text, '-', ''))
    on conflict (id) do update set token = case when renew then excluded.token else public.gps_devices.token end,
      "lastError" = null
    returning token into result;
  return result;
end $$;
revoke execute on function public.gps_token(text, boolean) from public, anon;
grant execute on function public.gps_token(text, boolean) to authenticated;

-- Браузер водителя: пишет трек, только пока приложение-трекер этой машины молчит
create or replace function public.report_position(at_lat double precision, at_lng double precision, at_speed int default 0) returns void
  language plpgsql security definer set search_path = '' as $$
declare vehicle text;
begin
  if private.my_role() is distinct from 'driver' or abs(at_lat) > 90 or abs(at_lng) > 180 then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  for vehicle in select id from public.vehicles where "driverId" = auth.uid() loop
    if not exists (select 1 from public.gps_devices where id = vehicle and "lastSeenAt" > now() - interval '2 minutes' and "lastError" is null) then
      perform private.record_point(vehicle, now(), at_lat, at_lng, at_speed::real, null, null, 'browser');
    end if;
  end loop;
end $$;

-- Старше 90 дней остаётся одна точка на 2 минуты
create function private.thin_tracks() returns void
  language sql security definer set search_path = '' as $$
  delete from public.gps_points where id in (
    select id from (
      select id, row_number() over (partition by "vehicleId", floor(extract(epoch from at) / 120) order by at) as n
      from public.gps_points where at < now() - interval '90 days') x
    where n > 1)
$$;

create or replace function private.daily_job() returns void
  language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Qostanay')::date;
begin
  perform private.mark_overdue(today);
  perform private.generate_orders(today, true);
  perform private.thin_tracks();
end $$;

revoke execute on function private.record_point(text, timestamptz, double precision, double precision, real, real, real, text),
  private.thin_tracks() from public, anon, authenticated;

alter publication supabase_realtime add table public.app_settings;

commit;
