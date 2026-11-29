-- Этап 5: создание нарядов по рассчитанным маршрутам. Запускать после 006_reports.sql.
begin;

alter table public.orders
  add column "plannedKm" numeric check ("plannedKm" >= 0),
  add column "plannedMinutes" int check ("plannedMinutes" >= 0);

-- Всё одним действием: два диспетчера не создадут два наряда на одну площадку
create function public.create_plan(day date, routes jsonb) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; car public.vehicles; waste text; wanted text[]; free text[];
  created int := 0; total int := 0;
begin
  if not private.is_editor() then raise exception 'Нет доступа' using errcode = '42501'; end if;
  if day < (now() at time zone 'Asia/Qostanay')::date then raise exception 'Нельзя создавать наряды задним числом'; end if;
  if jsonb_typeof(routes) <> 'array' or jsonb_array_length(routes) > 200 then raise exception 'Неверный план'; end if;
  perform pg_advisory_xact_lock(hashtext('tbo_generate_orders'));
  for r in select * from jsonb_array_elements(routes) loop
    waste := r->>'wasteTypeId';
    select * into car from public.vehicles where id = r->>'vehicleId';
    if car.id is null or not exists (select 1 from public.profiles where id = (r->>'driverId')::uuid and role = 'driver') then
      raise exception 'Машина или водитель не найдены: пересчитайте маршруты';
    end if;
    if cardinality(car."wasteTypes") > 0 and not waste = any (car."wasteTypes") then
      raise exception 'Машина % не возит этот тип отходов', car.number;
    end if;
    select coalesce(array_agg(x order by n), '{}') into wanted from jsonb_array_elements_text(r->'sites') with ordinality t(x, n);
    -- только существующие действующие площадки, ещё не включённые в наряд этого дня
    select coalesce(array_agg(x order by n), '{}') into free from unnest(wanted) with ordinality t(x, n)
      where exists (select 1 from public.sites s where s.id = x and s.active)
        and not exists (select 1 from public.orders o where o.date = day and x = any (o.sites)
                        and (o."wasteTypeId" is null or o."wasteTypeId" = waste));
    if cardinality(free) = 0 then continue; end if;
    insert into public.orders (date, district, "vehicleId", "driverId", sites, notes, "wasteTypeId", "plannedKm", "plannedMinutes")
      values (day, coalesce(r->>'district', 'Сводный'), car.id, (r->>'driverId')::uuid, free, 'Маршрут составлен оптимизатором', waste,
        case when cardinality(free) = cardinality(wanted) then (r->>'plannedKm')::numeric end,
        case when cardinality(free) = cardinality(wanted) then (r->>'plannedMinutes')::int end);
    created := created + 1;
    total := total + cardinality(free);
  end loop;
  return jsonb_build_object('created', created, 'sites', total);
end $$;
revoke execute on function public.create_plan(date, jsonb) from public, anon;
grant execute on function public.create_plan(date, jsonb) to authenticated;

commit;
