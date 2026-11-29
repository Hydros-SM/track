-- Этап 4: история изменений графика и сводка по трекам для отчётов. Запускать после 005_trips.sql.
begin;

alter table public.site_containers add column "changeReason" text not null default '';

create table public.schedule_history (
  id bigint generated always as identity primary key,
  "siteId" text not null references public.sites(id) on delete cascade,
  "wasteTypeId" text not null,
  "changedAt" timestamptz not null default now(),
  "changedBy" uuid,
  reason text not null default '',
  changes jsonb not null
);
alter table public.schedule_history enable row level security;
revoke all on public.schedule_history from anon, authenticated;
grant select on public.schedule_history to authenticated;
create policy read on public.schedule_history for select to authenticated using (private.is_staff());
alter publication supabase_realtime add table public.schedule_history;

-- Изменение дней, времени или действия графика записывает база вместе с причиной
create function private.log_schedule() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare diff jsonb;
begin
  select jsonb_object_agg(n.key, jsonb_build_array(o.value, n.value)) into diff
  from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
  where n.key in ('scheduleDays','scheduleTime','active') and n.value is distinct from o.value;
  if diff is not null then
    insert into public.schedule_history ("siteId", "wasteTypeId", "changedBy", reason, changes)
      values (new."siteId", new."wasteTypeId", auth.uid(), left(new."changeReason", 500), diff);
  end if;
  new."changeReason" := '';
  return new;
end $$;
create trigger containers_history before update on public.site_containers
  for each row execute function private.log_schedule();
revoke execute on function private.log_schedule() from public, anon, authenticated;

-- Пробег и время по машинам и дням. Права те же, что на треки: водитель ничего не получит.
create function public.track_stats(day_from date, day_to date)
  returns table ("vehicleId" text, day date, meters double precision, moving int, idle int, lost int)
  language sql stable security invoker set search_path = '' as $$
  with p as (
    select g."vehicleId" as vehicle, (g.at at time zone 'Asia/Qostanay')::date as d, g.at, g.lat, g.lng, g.speed,
      lag(g.at) over w as prev_at, lag(g.lat) over w as prev_lat, lag(g.lng) over w as prev_lng
    from public.gps_points g
    where g.at >= (day_from::timestamp at time zone 'Asia/Qostanay')
      and g.at < ((day_to + 1)::timestamp at time zone 'Asia/Qostanay') and day_to - day_from <= 400
    window w as (partition by g."vehicleId", (g.at at time zone 'Asia/Qostanay')::date order by g.at)
  ), s as (
    select p.*, extract(epoch from p.at - p.prev_at) as dt, private.meters(p.prev_lat, p.prev_lng, p.lat, p.lng) as m from p
  ), a as (
    select vehicle, d,
      coalesce(sum(m) filter (where dt > 0 and m / dt <= 42 and (m > 12 or speed > 3)), 0) as meters,
      coalesce(sum(dt) filter (where dt > 0 and m / dt <= 42 and (m > 12 or speed > 3) and not (dt > 300 and m > 300)), 0) as moving,
      coalesce(sum(dt) filter (where dt > 300 and m > 300), 0) as lost,
      extract(epoch from max(at) - min(at)) as span
    from s group by vehicle, d
  )
  select vehicle, d, meters, moving::int, greatest(span - moving - lost, 0)::int, lost::int from a order by d, vehicle
$$;
revoke execute on function public.track_stats(date, date) from public, anon;
grant execute on function public.track_stats(date, date) to authenticated;

commit;
