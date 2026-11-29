-- Площадки: контейнеры и график. Участки: исполнители. Автоматические наряды.
-- Запускать после schema.sql. Только добавляет: существующие данные не меняются.
begin;

alter table public.sites
  add column "containerCount" int not null default 0 check ("containerCount" between 0 and 100),
  add column "containerType" text not null default '',
  add column "scheduleDays" int[] not null default '{}' check ("scheduleDays" <@ array[1,2,3,4,5,6,7]),
  add column "scheduleTime" text not null default '',
  add column active boolean not null default true,
  add column verified boolean not null default true,
  add column source text not null default 'manual',
  add column notes text not null default '';

alter table public.orders add column auto boolean not null default false;

-- Кто обслуживает участок (id — название участка)
create table public.district_routes (
  id text primary key,
  "driverId" uuid references public.profiles(id) on delete set null,
  "vehicleId" text references public.vehicles(id) on delete set null,
  "maxSites" int not null default 20 check ("maxSites" between 1 and 100),
  auto boolean not null default false
);
alter table public.district_routes enable row level security;
revoke all on public.district_routes from anon, authenticated;
grant select, insert, update, delete on public.district_routes to authenticated;
create policy read on public.district_routes for select to authenticated using (private.is_staff());
create policy edit on public.district_routes for all to authenticated
  using (private.is_editor()) with check (private.is_editor());
alter publication supabase_realtime add table public.district_routes;

create unique index violations_late_once on public.violations ("orderId", "siteId") where type = 'late';

-- Наряды по графику на выбранный день. Повторный запуск не создаёт дублей:
-- площадка, уже включённая в наряд на этот день, пропускается.
create function private.generate_orders(day date, only_auto boolean) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  r record; route public.district_routes;
  rest text[]; chunk text[]; pick text; last_lat double precision; last_lng double precision;
  created int := 0; total int := 0; skipped text[] := '{}';
begin
  -- два одновременных запуска выполняются по очереди
  perform pg_advisory_xact_lock(hashtext('tbo_generate_orders'));
  for r in
    select s.district, array_agg(s.id order by s.name) as ids
    from public.sites s
    where s.active and extract(isodow from day)::int = any (s."scheduleDays")
      and not exists (select 1 from public.orders o where o.date = day and s.id = any (o.sites))
    group by s.district order by s.district
  loop
    select * into route from public.district_routes where id = r.district;
    if only_auto and not coalesce(route.auto, false) then continue; end if;
    if route."driverId" is null or route."vehicleId" is null then
      skipped := skipped || r.district; continue;
    end if;
    rest := r.ids;
    select lat, lng into last_lat, last_lng from public.vehicles where id = route."vehicleId";
    while cardinality(rest) > 0 loop
      chunk := '{}';
      while cardinality(rest) > 0 and cardinality(chunk) < route."maxSites" loop
        -- следующая ближайшая площадка
        select s.id into pick from public.sites s where s.id = any (rest)
          order by power(s.lat - coalesce(last_lat, s.lat), 2)
                 + power((s.lng - coalesce(last_lng, s.lng)) * cos(radians(s.lat)), 2), s.name
          limit 1;
        select lat, lng into last_lat, last_lng from public.sites where id = pick;
        chunk := chunk || pick;
        rest := array_remove(rest, pick);
      end loop;
      insert into public.orders (date, district, "vehicleId", "driverId", sites, notes, auto)
        values (day, r.district, route."vehicleId", route."driverId", chunk, 'Создан по графику', true);
      created := created + 1;
      total := total + cardinality(chunk);
    end loop;
  end loop;
  return jsonb_build_object('created', created, 'sites', total, 'unassigned', to_jsonb(skipped));
end $$;

-- Невыполненные в срок площадки становятся нарушениями «Опоздание»
create function private.mark_overdue(today date) returns void
  language sql security definer set search_path = '' as $$
  insert into public.violations ("orderId", "siteId", type, description, "driverId")
  select o.id, v."siteId", 'late', 'Площадка не обслужена в день наряда', o."driverId"
  from public.orders o join public.visits v on v."orderId" = o.id
  where o.date < today and o.date >= today - 7 and v.status in ('pending','in_progress')
  on conflict ("orderId", "siteId") where type = 'late' do nothing
$$;

create function private.daily_job() returns void
  language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Qostanay')::date;
begin
  perform private.mark_overdue(today);
  perform private.generate_orders(today, true);
end $$;

revoke execute on function private.generate_orders(date, boolean), private.mark_overdue(date), private.daily_job()
  from public, anon, authenticated;

-- Кнопка «Сформировать наряды» у диспетчера
create function public.generate_orders(day date) returns jsonb
  language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_editor() then raise exception 'Нет доступа' using errcode = '42501'; end if;
  if day < (now() at time zone 'Asia/Qostanay')::date then raise exception 'Нельзя создавать наряды задним числом'; end if;
  return private.generate_orders(day, false);
end $$;
revoke execute on function public.generate_orders(date) from public, anon;
grant execute on function public.generate_orders(date) to authenticated;

-- Ежедневный запуск в 00:05 по местному времени (19:05 UTC)
create extension if not exists pg_cron;
select cron.schedule('tbo-daily', '5 19 * * *', 'select private.daily_job()');

commit;
