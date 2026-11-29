-- ТОО Мониторинг ТБО: защищённая схема. Запускать в пустом проекте: SQL Editor → Run.
-- Имена колонок совпадают с полями в приложении, поэтому они в кавычках.
begin;

create table public.vehicles (
  id text primary key default gen_random_uuid()::text,
  number text not null unique,
  model text not null,
  "driverId" uuid,
  lat double precision, lng double precision,
  speed int not null default 0,
  status text not null default 'idle' check (status in ('idle','en_route','at_site')),
  heading int default 0, fuel int default 100,
  "lastGpsAt" timestamptz
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  username text not null unique,
  role text not null check (role in ('driver','dispatcher','manager','admin')),
  "vehicleId" text references public.vehicles(id) on delete set null
);
alter table public.vehicles add constraint vehicles_driver_fk
  foreign key ("driverId") references public.profiles(id) on delete set null;

create table public.sites (
  id text primary key default gen_random_uuid()::text,
  name text not null, address text not null, district text not null,
  lat double precision not null check (abs(lat) <= 90),
  lng double precision not null check (abs(lng) <= 180),
  "geofenceRadius" int not null default 80 check ("geofenceRadius" between 20 and 300)
);

create sequence public.order_number start 101;
create table public.orders (
  id text primary key default gen_random_uuid()::text,
  number int not null unique default nextval('public.order_number'),
  date date not null,
  district text not null,
  "vehicleId" text references public.vehicles(id) on delete set null,
  "driverId" uuid references public.profiles(id) on delete set null,
  sites text[] not null check (cardinality(sites) > 0),
  notes text not null default '',
  status text not null default 'pending' check (status in ('pending','in_progress','completed')),
  "createdBy" uuid default auth.uid(),
  "createdAt" timestamptz not null default now()
);

create table public.visits (
  id text primary key default gen_random_uuid()::text,
  "orderId" text not null references public.orders(id) on delete cascade,
  "siteId" text not null,
  "vehicleId" text,
  status text not null default 'pending' check (status in ('pending','in_progress','completed','skipped')),
  "arrivedAt" timestamptz, "completedAt" timestamptz,
  "photoBefore" text, "photoAfter" text,
  lat double precision, lng double precision,
  "arriveDistance" int, "skipReason" text,
  unique ("orderId", "siteId")
);

create table public.violations (
  id text primary key default gen_random_uuid()::text,
  "orderId" text, "siteId" text,
  type text not null check (type in ('missed_site','no_photo','late','complaint')),
  description text not null,
  timestamp timestamptz not null default now(),
  "driverId" uuid references public.profiles(id) on delete set null,
  "resolvedAt" timestamptz, "resolvedBy" uuid, resolution text
);

-- ─── Роли ────────────────────────────────────────────────
-- Служебные функции лежат вне public, чтобы их нельзя было вызвать через API.
create schema private;
grant usage on schema private to authenticated;

create function private.my_role() returns text
  language sql stable security definer set search_path = ''
  as $$ select role from public.profiles where id = auth.uid() $$;
create function private.is_staff() returns boolean language sql stable set search_path = ''
  as $$ select coalesce(private.my_role() in ('dispatcher','manager','admin'), false) $$;
create function private.is_editor() returns boolean language sql stable set search_path = ''
  as $$ select coalesce(private.my_role() in ('dispatcher','admin'), false) $$;
create function private.owns_order(order_id text) returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.orders where id = order_id and "driverId" = auth.uid())
        and private.my_role() = 'driver' $$;

-- Визиты всегда соответствуют маршруту наряда
create function private.sync_visits() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.visits where "orderId" = new.id and not ("siteId" = any (new.sites));
  insert into public.visits ("orderId", "siteId", "vehicleId")
    select new.id, s, new."vehicleId" from unnest(new.sites) s
    on conflict ("orderId", "siteId") do update set "vehicleId" = excluded."vehicleId";
  return null;
end $$;
create trigger orders_sync_visits after insert or update of sites, "vehicleId" on public.orders
  for each row execute function private.sync_visits();

-- ─── Права ───────────────────────────────────────────────
alter table public.profiles   enable row level security;
alter table public.vehicles   enable row level security;
alter table public.sites      enable row level security;
alter table public.orders     enable row level security;
alter table public.visits     enable row level security;
alter table public.violations enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select, insert, update, delete on public.vehicles, public.sites, public.orders, public.visits to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update on public.violations to authenticated;
grant usage on sequence public.order_number to authenticated;

create policy read on public.profiles for select to authenticated
  using (id = auth.uid() or private.is_staff());
create policy admin_update on public.profiles for update to authenticated
  using (private.my_role() = 'admin') with check (private.my_role() = 'admin');

create policy read on public.vehicles for select to authenticated using (
  private.is_staff() or (private.my_role() = 'driver' and (
    "driverId" = auth.uid() or exists (select 1 from public.orders o where o."vehicleId" = vehicles.id and o."driverId" = auth.uid()))));
create policy edit on public.vehicles for all to authenticated
  using (private.is_editor()) with check (private.is_editor());

create policy read on public.sites for select to authenticated using (private.my_role() is not null);
create policy edit on public.sites for all to authenticated
  using (private.is_editor()) with check (private.is_editor());

create policy read on public.orders for select to authenticated
  using (private.is_staff() or ("driverId" = auth.uid() and private.my_role() = 'driver'));
create policy edit on public.orders for all to authenticated
  using (private.is_editor()) with check (private.is_editor());

create policy read on public.visits for select to authenticated
  using (private.is_staff() or private.owns_order("orderId"));
create policy edit on public.visits for all to authenticated
  using (private.is_editor()) with check (private.is_editor());

create policy read on public.violations for select to authenticated
  using (private.is_staff() or ("driverId" = auth.uid() and private.my_role() = 'driver'));
create policy resolve on public.violations for update to authenticated
  using (private.is_editor()) with check (private.is_editor());

-- ─── Действия водителя: время и порядок проверяет сервер ─
create function private.my_visit(visit_id text) returns public.visits
  language plpgsql security definer set search_path = '' as $$
declare v public.visits;
begin
  select * into v from public.visits where id = visit_id for update;
  if v.id is null or not private.owns_order(v."orderId") then
    raise exception 'Визит недоступен' using errcode = '42501';
  end if;
  return v;
end $$;

create function private.advance(order_id text) returns void
  language plpgsql security definer set search_path = '' as $$
declare next_status text; vehicle text;
begin
  select "vehicleId" into vehicle from public.orders where id = order_id for update;
  select status into next_status from public.visits
    where "orderId" = order_id and status in ('in_progress','pending')
    order by (status = 'in_progress') desc limit 1;
  if next_status is null then
    update public.orders set status = 'completed' where id = order_id;
  end if;
  update public.vehicles set status = case
      when next_status is null then 'idle' when next_status = 'in_progress' then 'at_site' else 'en_route' end
    where id = vehicle;
end $$;

create function public.start_order(order_id text) returns void
  language plpgsql security definer set search_path = '' as $$
declare vehicle text;
begin
  if not private.owns_order(order_id) then raise exception 'Наряд недоступен' using errcode = '42501'; end if;
  update public.orders set status = 'in_progress' where id = order_id and status = 'pending'
    returning "vehicleId" into vehicle;
  update public.vehicles set status = 'en_route' where id = vehicle;
end $$;

create function public.arrive(visit_id text, at_lat double precision default null, at_lng double precision default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare v public.visits; s public.sites; dist int;
begin
  v := private.my_visit(visit_id);
  if v.status <> 'pending' or not exists (select 1 from public.orders where id = v."orderId" and status = 'in_progress') then
    raise exception 'Прибытие сейчас отметить нельзя';
  end if;
  select * into s from public.sites where id = v."siteId";
  if at_lat is not null and at_lng is not null and s.id is not null then
    dist := round(2 * 6371000 * asin(least(1, sqrt(
      power(sin(radians(s.lat - at_lat) / 2), 2) +
      cos(radians(at_lat)) * cos(radians(s.lat)) * power(sin(radians(s.lng - at_lng) / 2), 2)))));
  end if;
  update public.visits set status = 'in_progress', "arrivedAt" = now(), lat = at_lat, lng = at_lng, "arriveDistance" = dist
    where id = v.id;
  update public.vehicles set status = 'at_site'
    where id = (select "vehicleId" from public.orders where id = v."orderId");
end $$;

create function public.complete_visit(visit_id text) returns void
  language plpgsql security definer set search_path = '' as $$
declare v public.visits;
begin
  v := private.my_visit(visit_id);
  if v.status <> 'in_progress' then raise exception 'Сначала отметьте прибытие'; end if;
  if v."photoAfter" is null then raise exception 'Нужно фото после уборки'; end if;
  update public.visits set status = 'completed', "completedAt" = now() where id = v.id;
  perform private.advance(v."orderId");
end $$;

create function public.skip_visit(visit_id text, reason text) returns void
  language plpgsql security definer set search_path = '' as $$
declare v public.visits;
begin
  v := private.my_visit(visit_id);
  if v.status not in ('pending','in_progress') or not exists (select 1 from public.orders where id = v."orderId" and status = 'in_progress') then
    raise exception 'Эту площадку пропустить нельзя';
  end if;
  if coalesce(trim(reason), '') = '' then raise exception 'Укажите причину'; end if;
  update public.visits set status = 'skipped', "skipReason" = left(reason, 500) where id = v.id;
  insert into public.violations ("orderId", "siteId", type, description, "driverId")
    values (v."orderId", v."siteId", 'missed_site', left(reason, 500), auth.uid());
  perform private.advance(v."orderId");
end $$;

create function public.set_photo(visit_id text, kind text, path text) returns void
  language plpgsql security definer set search_path = '' as $$
declare v public.visits;
begin
  v := private.my_visit(visit_id);
  if v.status not in ('pending','in_progress') then raise exception 'Визит уже закрыт'; end if;
  if kind not in ('before','after') or path not like v.id || '/%' then raise exception 'Неверное фото'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'photos' and name = path) then
    raise exception 'Фото не загружено';
  end if;
  if kind = 'before' then
    update public.visits set "photoBefore" = path where id = v.id;
  else
    update public.visits set "photoAfter" = path where id = v.id;
    if v."photoBefore" is null and not exists (select 1 from public.violations
        where type = 'no_photo' and "orderId" = v."orderId" and "siteId" = v."siteId") then
      insert into public.violations ("orderId", "siteId", type, description, "driverId")
        values (v."orderId", v."siteId", 'no_photo', 'Отсутствует фото ДО уборки', auth.uid());
    end if;
  end if;
end $$;

create function public.report_position(at_lat double precision, at_lng double precision, at_speed int default 0) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if private.my_role() is distinct from 'driver' or abs(at_lat) > 90 or abs(at_lng) > 180 then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  update public.vehicles set lat = at_lat, lng = at_lng, speed = greatest(0, at_speed), "lastGpsAt" = now()
    where "driverId" = auth.uid();
end $$;

revoke execute on all functions in schema private from public;
grant execute on function private.my_role(), private.is_staff(), private.is_editor(), private.owns_order(text) to authenticated;
revoke execute on function public.start_order(text), public.arrive(text, double precision, double precision),
  public.complete_visit(text), public.skip_visit(text, text), public.set_photo(text, text, text),
  public.report_position(double precision, double precision, int) from public, anon;
grant execute on function public.start_order(text), public.arrive(text, double precision, double precision),
  public.complete_visit(text), public.skip_visit(text, text), public.set_photo(text, text, text),
  public.report_position(double precision, double precision, int) to authenticated;

-- ─── Фото: закрытое хранилище ────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('photos', 'photos', false, 2097152, array['image/jpeg']);
-- первая папка в пути — идентификатор визита
create policy photos_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'photos' and exists (select 1 from public.visits v
    where v.id = (storage.foldername(name))[1] and v.status in ('pending','in_progress') and private.owns_order(v."orderId")));
create policy photos_read on storage.objects for select to authenticated using (
  bucket_id = 'photos' and (private.is_staff() or exists (select 1 from public.visits v
    where v.id = (storage.foldername(name))[1] and private.owns_order(v."orderId"))));

alter publication supabase_realtime add table public.vehicles, public.sites, public.orders, public.visits, public.violations, public.profiles;

commit;
