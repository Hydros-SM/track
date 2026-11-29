-- Этап 3: рейсы на точки выгрузки и объёмы. Запускать после 004_gps_tracks.sql.
begin;

create table public.trips (
  id text primary key default gen_random_uuid()::text,
  "vehicleId" text not null references public.vehicles(id) on delete cascade,
  "driverId" uuid references public.profiles(id) on delete set null,
  "dumpsiteId" text references public.dumpsites(id) on delete set null,
  "wasteTypeId" text references public.waste_types(id),
  "orderId" text references public.orders(id) on delete set null,
  "arrivedAt" timestamptz not null default now(),
  "leftAt" timestamptz,
  source text not null default 'dispatcher' check (source in ('auto','driver','dispatcher')),
  status text not null default 'draft' check (status in ('draft','pending','confirmed','rejected')),
  fill numeric check (fill > 0 and fill <= 1),            -- заполнение кузова
  volume numeric check (volume >= 0 and volume <= 200),   -- м³ в кузове
  weight numeric check (weight >= 0 and weight <= 100),   -- т по весам или талону
  ticket text not null default '',
  photo text,
  note text not null default '',
  "confirmedBy" uuid, "confirmedAt" timestamptz
);
create index trips_vehicle_time on public.trips ("vehicleId", "arrivedAt");

alter table public.trips enable row level security;
revoke all on public.trips from anon, authenticated;
grant select, insert, update, delete on public.trips to authenticated;
create policy read on public.trips for select to authenticated
  using (private.is_staff() or ("driverId" = auth.uid() and private.my_role() = 'driver'));
create policy edit on public.trips for all to authenticated
  using (private.is_editor()) with check (private.is_editor());
alter publication supabase_realtime add table public.trips;

create function private.meters(a_lat float8, a_lng float8, b_lat float8, b_lng float8) returns float8
  language sql immutable set search_path = '' as $$
  select 2 * 6371000 * asin(least(1, sqrt(power(sin(radians(b_lat - a_lat) / 2), 2) +
    cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2))))
$$;

-- Рейс по треку: машина пробыла в зоне выгрузки не меньше 2 минут.
-- Повторные точки в течение 30 минут продолжают тот же рейс.
create function private.detect_trip() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare d public.dumpsites; trip public.trips; first_at timestamptz; job public.orders; car public.vehicles;
begin
  select * into d from public.dumpsites
    where active and private.meters(lat, lng, new.lat, new.lng) <= radius
    order by private.meters(lat, lng, new.lat, new.lng) limit 1;
  if d.id is null then return null; end if;

  select * into trip from public.trips
    where "vehicleId" = new."vehicleId" and "dumpsiteId" = d.id
      and "arrivedAt" <= new.at + interval '30 minutes' and coalesce("leftAt", "arrivedAt") >= new.at - interval '30 minutes'
    order by "arrivedAt" desc limit 1;
  if trip.id is not null then
    update public.trips set "leftAt" = greatest(coalesce("leftAt", new.at), new.at),
      "arrivedAt" = case when source = 'auto' then least("arrivedAt", new.at) else "arrivedAt" end
      where id = trip.id;
    return null;
  end if;

  select min(at) into first_at from public.gps_points
    where "vehicleId" = new."vehicleId" and at between new.at - interval '30 minutes' and new.at
      and private.meters(d.lat, d.lng, lat, lng) <= d.radius;
  if first_at is null or new.at - first_at < interval '2 minutes' then return null; end if;

  select * into car from public.vehicles where id = new."vehicleId";
  select * into job from public.orders
    where "vehicleId" = car.id and status <> 'pending' and date = (first_at at time zone 'Asia/Qostanay')::date
    order by (status = 'in_progress') desc, number desc limit 1;
  insert into public.trips ("vehicleId", "driverId", "dumpsiteId", "wasteTypeId", "orderId", "arrivedAt", "leftAt", source)
    values (car.id, car."driverId", d.id,
      coalesce(job."wasteTypeId", case when cardinality(car."wasteTypes") = 1 then car."wasteTypes"[1] end),
      job.id, first_at, new.at, 'auto');
  return null;
end $$;
create trigger gps_points_trip after insert on public.gps_points
  for each row execute function private.detect_trip();

-- Отметка выгрузки водителем: дополняет рейс, найденный по треку, или создаёт новый
create function public.submit_trip(dumpsite text, waste text, load_fill numeric, photo_path text,
    load_weight numeric default null, ticket_number text default '', trip_id text default null) returns text
  language plpgsql security definer set search_path = '' as $$
declare car public.vehicles; trip public.trips; job public.orders; result text;
begin
  if private.my_role() is distinct from 'driver' then raise exception 'Нет доступа' using errcode = '42501'; end if;
  select * into car from public.vehicles where "driverId" = auth.uid() limit 1;
  if car.id is null then raise exception 'За вами не закреплена машина'; end if;
  if not exists (select 1 from public.dumpsites where id = dumpsite and active) then raise exception 'Выберите точку выгрузки'; end if;
  if not exists (select 1 from public.waste_types where id = waste) then raise exception 'Выберите тип отходов'; end if;
  if load_fill is null or load_fill <= 0 or load_fill > 1 then raise exception 'Укажите заполнение кузова'; end if;
  if photo_path is null or photo_path not like 'trips/' || auth.uid() || '/%'
     or not exists (select 1 from storage.objects where bucket_id = 'photos' and name = photo_path) then
    raise exception 'Нужно фото на точке выгрузки';
  end if;

  if trip_id is not null then
    select * into trip from public.trips where id = trip_id and "driverId" = auth.uid() and status in ('draft','pending') for update;
    if trip.id is null then raise exception 'Этот рейс уже нельзя изменить'; end if;
  else
    -- тот же заезд, уже найденный по треку
    select * into trip from public.trips where "vehicleId" = car.id and "dumpsiteId" = dumpsite and status = 'draft'
      and coalesce("leftAt", "arrivedAt") >= now() - interval '2 hours' order by "arrivedAt" desc limit 1 for update;
    if trip.id is null and exists (select 1 from public.trips where "vehicleId" = car.id and "dumpsiteId" = dumpsite
        and status <> 'rejected' and "arrivedAt" > now() - interval '10 minutes') then
      raise exception 'Эта выгрузка уже отмечена';
    end if;
  end if;

  if trip.id is null then
    select * into job from public.orders where "vehicleId" = car.id and "driverId" = auth.uid() and status <> 'pending'
      order by (status = 'in_progress') desc, date desc, number desc limit 1;
    insert into public.trips ("vehicleId", "driverId", "dumpsiteId", "orderId", source)
      values (car.id, auth.uid(), dumpsite, job.id, 'driver') returning * into trip;
  end if;
  update public.trips set "dumpsiteId" = dumpsite, "wasteTypeId" = waste, fill = load_fill,
      volume = round(car."bodyVolume" * load_fill, 2), weight = load_weight, ticket = left(coalesce(ticket_number, ''), 60),
      photo = photo_path, status = 'pending'
    where id = trip.id returning id into result;
  return result;
end $$;
revoke execute on function public.submit_trip(text, text, numeric, text, numeric, text, text) from public, anon;
grant execute on function public.submit_trip(text, text, numeric, text, numeric, text, text) to authenticated;
revoke execute on function private.detect_trip() from public, anon, authenticated;
grant execute on function private.meters(float8, float8, float8, float8) to authenticated;

-- Фото с точки выгрузки: водитель кладёт только в свою папку
create policy trip_photos_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'photos' and (storage.foldername(name))[1] = 'trips' and (storage.foldername(name))[2] = auth.uid()::text
  and private.my_role() = 'driver');
create policy trip_photos_read on storage.objects for select to authenticated using (
  bucket_id = 'photos' and (storage.foldername(name))[1] = 'trips' and (storage.foldername(name))[2] = auth.uid()::text);

commit;
