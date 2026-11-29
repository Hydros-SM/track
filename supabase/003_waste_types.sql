-- Этап 1: типы отходов, контейнеры по типам, точки выгрузки, настройки машин с историей.
-- Запускать после 002_sites_schedule.sql. Существующие записи не удаляются.
begin;

create table public.waste_types (
  id text primary key default gen_random_uuid()::text,
  name text not null unique,
  color text not null default '#8b8f93' check (color ~ '^#[0-9a-fA-F]{6}$'),
  density numeric check (density > 0 and density <= 5),  -- т/м³ в рыхлом виде
  active boolean not null default true
);
insert into public.waste_types (id, name, color) values
  ('household','Бытовой мусор','#5b6066'), ('plastic','Пластик','#e0a100'),
  ('paper','Бумага','#2368c4'), ('glass','Стеклотара','#1f8a55'), ('construction','Строительный мусор','#a4552b');

create table public.dumpsites (
  id text primary key default gen_random_uuid()::text,
  name text not null, address text not null default '',
  lat double precision not null check (abs(lat) <= 90),
  lng double precision not null check (abs(lng) <= 180),
  radius int not null default 200 check (radius between 30 and 2000),
  "wasteTypes" text[] not null default '{}',   -- пусто = принимает всё
  active boolean not null default true,
  notes text not null default ''
);

-- Контейнеры площадки: отдельная строка и свой график на каждый тип отходов
create table public.site_containers (
  id text primary key default gen_random_uuid()::text,
  "siteId" text not null references public.sites(id) on delete cascade,
  "wasteTypeId" text not null references public.waste_types(id),
  kind text not null default '',
  count int not null default 0 check (count between 0 and 100),
  "scheduleDays" int[] not null default '{}' check ("scheduleDays" <@ array[1,2,3,4,5,6,7]),
  "scheduleTime" text not null default '',
  active boolean not null default true,
  unique ("siteId", "wasteTypeId")
);
-- то, что уже задано у площадок, становится бытовым мусором
insert into public.site_containers ("siteId", "wasteTypeId", kind, count, "scheduleDays", "scheduleTime")
  select id, 'household', "containerType", "containerCount", "scheduleDays", "scheduleTime"
  from public.sites where "containerCount" > 0 or cardinality("scheduleDays") > 0;

alter table public.vehicles
  add column "wasteTypes" text[] not null default '{}',  -- пусто = любые
  add column "bodyVolume" numeric check ("bodyVolume" between 0 and 100),      -- м³
  add column payload numeric check (payload between 0 and 100),                -- т
  add column compaction numeric not null default 1 check (compaction between 1 and 10),
  add column "fuelPer100" numeric check ("fuelPer100" between 0 and 200),      -- л на 100 км
  add column "fuelPerLift" numeric check ("fuelPerLift" between 0 and 20),     -- л на контейнер
  add column "winterPercent" numeric check ("winterPercent" between 0 and 100);

create table public.vehicle_history (
  id bigint generated always as identity primary key,
  "vehicleId" text not null references public.vehicles(id) on delete cascade,
  "changedAt" timestamptz not null default now(),
  "changedBy" uuid,
  changes jsonb not null
);

-- История настроек пишется базой: обойти или подделать её из приложения нельзя
create function private.log_vehicle() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare diff jsonb;
begin
  select jsonb_object_agg(n.key, jsonb_build_array(o.value, n.value)) into diff
  from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
  where n.key in ('number','model','wasteTypes','bodyVolume','payload','compaction','fuelPer100','fuelPerLift','winterPercent')
    and n.value is distinct from o.value;
  if diff is not null then
    insert into public.vehicle_history ("vehicleId", "changedBy", changes) values (new.id, auth.uid(), diff);
  end if;
  return null;
end $$;
create trigger vehicles_history after update on public.vehicles
  for each row execute function private.log_vehicle();

alter table public.orders add column "wasteTypeId" text references public.waste_types(id);

-- Исполнители назначаются на пару «участок + тип отходов»
alter table public.district_routes add column district text, add column "wasteTypeId" text references public.waste_types(id) on delete cascade;
update public.district_routes set district = id, "wasteTypeId" = 'household', id = id || '|household';
alter table public.district_routes alter column district set not null, alter column "wasteTypeId" set not null;

-- ─── Права ───────────────────────────────────────────────
alter table public.waste_types     enable row level security;
alter table public.dumpsites       enable row level security;
alter table public.site_containers enable row level security;
alter table public.vehicle_history enable row level security;
revoke all on public.waste_types, public.dumpsites, public.site_containers, public.vehicle_history from anon, authenticated;
grant select, insert, update, delete on public.waste_types, public.dumpsites, public.site_containers to authenticated;
grant select on public.vehicle_history to authenticated;

create policy read on public.waste_types for select to authenticated using (private.my_role() is not null);
create policy edit on public.waste_types for all to authenticated using (private.is_editor()) with check (private.is_editor());
create policy read on public.dumpsites for select to authenticated using (private.my_role() is not null);
create policy edit on public.dumpsites for all to authenticated using (private.is_editor()) with check (private.is_editor());
create policy read on public.site_containers for select to authenticated using (private.my_role() is not null);
create policy edit on public.site_containers for all to authenticated using (private.is_editor()) with check (private.is_editor());
create policy read on public.vehicle_history for select to authenticated using (private.is_staff());

alter publication supabase_realtime add table public.waste_types, public.dumpsites, public.site_containers, public.vehicle_history;

-- ─── Наряды по графику: отдельно по каждому типу отходов ─
create or replace function private.generate_orders(day date, only_auto boolean) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  r record; route public.district_routes; car public.vehicles;
  rest text[]; chunk text[]; pick text; last_lat double precision; last_lng double precision;
  created int := 0; total int := 0; skipped text[] := '{}';
begin
  perform pg_advisory_xact_lock(hashtext('tbo_generate_orders'));
  for r in
    select s.district, c."wasteTypeId" as waste, w.name as waste_name, array_agg(s.id order by s.name) as ids
    from public.sites s
    join public.site_containers c on c."siteId" = s.id
    join public.waste_types w on w.id = c."wasteTypeId"
    where s.active and c.active and w.active and extract(isodow from day)::int = any (c."scheduleDays")
      and not exists (select 1 from public.orders o where o.date = day and s.id = any (o.sites)
                      and (o."wasteTypeId" is null or o."wasteTypeId" = c."wasteTypeId"))
    group by s.district, c."wasteTypeId", w.name order by s.district, w.name
  loop
    select * into route from public.district_routes where district = r.district and "wasteTypeId" = r.waste;
    if only_auto and not coalesce(route.auto, false) then continue; end if;
    select * into car from public.vehicles where id = route."vehicleId";
    if route."driverId" is null or car.id is null
       or (cardinality(car."wasteTypes") > 0 and not r.waste = any (car."wasteTypes")) then
      skipped := skipped || (r.district || ' — ' || r.waste_name); continue;
    end if;
    rest := r.ids;
    last_lat := car.lat; last_lng := car.lng;
    while cardinality(rest) > 0 loop
      chunk := '{}';
      while cardinality(rest) > 0 and cardinality(chunk) < route."maxSites" loop
        select s.id into pick from public.sites s where s.id = any (rest)
          order by power(s.lat - coalesce(last_lat, s.lat), 2)
                 + power((s.lng - coalesce(last_lng, s.lng)) * cos(radians(s.lat)), 2), s.name
          limit 1;
        select lat, lng into last_lat, last_lng from public.sites where id = pick;
        chunk := chunk || pick;
        rest := array_remove(rest, pick);
      end loop;
      insert into public.orders (date, district, "vehicleId", "driverId", sites, notes, auto, "wasteTypeId")
        values (day, r.district, route."vehicleId", route."driverId", chunk, 'Создан по графику', true, r.waste);
      created := created + 1;
      total := total + cardinality(chunk);
    end loop;
  end loop;
  return jsonb_build_object('created', created, 'sites', total, 'unassigned', to_jsonb(skipped));
end $$;

commit;
