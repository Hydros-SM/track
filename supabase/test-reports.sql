-- Проверка этапа 4. Всё выполняется в транзакции и откатывается.
begin;
create temp table results (n serial, check_name text, ok boolean);
alter table results enable row level security;
create policy test_all on results using (true) with check (true);
grant all on results to authenticated, anon;
grant all on sequence results_n_seq to authenticated, anon;
do $$ begin execute format('grant usage on schema %s to authenticated, anon', pg_my_temp_schema()::regnamespace); end $$;

create function pg_temp.act(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid, true);
end $$;
create function pg_temp.denied(name text, stmt text) returns void language plpgsql as $$
declare n bigint;
begin
  execute stmt; get diagnostics n = row_count;
  insert into results (check_name, ok) values (name, n = 0);
exception when others then insert into results (check_name, ok) values (name, true);
end $$;
create function pg_temp.expect(name text, cond boolean) returns void language sql as
  $$ insert into results (check_name, ok) values (name, coalesce(cond, false)) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1','t-d1@test.invalid'), ('00000000-0000-0000-0000-0000000000e1','t-m1@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a1','t-v1@test.invalid');
insert into public.profiles (id, name, username, role) values
  ('00000000-0000-0000-0000-0000000000d1','D','t_d1','dispatcher'), ('00000000-0000-0000-0000-0000000000e1','M','t_m1','manager'),
  ('00000000-0000-0000-0000-0000000000a1','V','t_v1','driver');
insert into public.vehicles (id, number, model, "driverId") values ('t_car','TEST-1','m','00000000-0000-0000-0000-0000000000a1');
insert into public.sites (id, name, address, district, lat, lng) values ('t_s','S','s','t',10,20);
-- 10 минут в движении, затем 10 минут на месте
insert into public.gps_points ("vehicleId", at, lat, lng, speed)
  select 't_car', timestamptz '2001-03-05 05:00:00+00' + make_interval(secs => g * 60), 10 + least(g, 10) * 0.001, 20, case when g between 1 and 10 then 20 else 0 end
  from generate_series(0, 20) g;
-- скачок координат не входит в пробег
insert into public.gps_points ("vehicleId", at, lat, lng, speed) values ('t_car', '2001-03-05 05:20:05+00', 11, 20, 0);

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000d1');
insert into public.site_containers (id, "siteId", "wasteTypeId", "scheduleDays", "scheduleTime") values ('t_c','t_s','household','{1}','08:00');
update public.site_containers set "scheduleTime" = '09:00', "changeReason" = 'пробки' where id = 't_c';
select pg_temp.expect('изменение времени записано с причиной и автором', (select count(*) = 1 and bool_and(reason = 'пробки'
  and "changedBy" = '00000000-0000-0000-0000-0000000000d1' and changes->'scheduleTime' = '["08:00","09:00"]') from public.schedule_history where "siteId" = 't_s'));
update public.site_containers set count = 5 where id = 't_c';
select pg_temp.expect('количество контейнеров в историю графика не пишется', (select count(*) = 1 from public.schedule_history where "siteId" = 't_s'));
update public.site_containers set "scheduleDays" = '{1,3}' where id = 't_c';
select pg_temp.expect('прошлая причина не переносится', (select reason = '' from public.schedule_history where "siteId" = 't_s' order by id desc limit 1));
select pg_temp.denied('историю нельзя изменить', 'update public.schedule_history set reason = ''x''');
select pg_temp.denied('историю нельзя удалить', 'delete from public.schedule_history');
select pg_temp.denied('историю нельзя дописать', 'insert into public.schedule_history ("siteId","wasteTypeId",changes) values (''t_s'',''household'',''{}'')');

select pg_temp.act('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect('пробег посчитан без скачка', (select meters between 1100 and 1125 from public.track_stats('2001-03-05','2001-03-05') where "vehicleId" = 't_car'));
select pg_temp.expect('время в движении и простой', (select moving = 600 and idle = 605 and lost = 0 from public.track_stats('2001-03-05','2001-03-05') where "vehicleId" = 't_car'));
select pg_temp.expect('другие дни не попадают', (select count(*) = 0 from public.track_stats('2001-03-06','2001-03-07') where "vehicleId" = 't_car'));
select pg_temp.expect('руководитель видит историю графика', (select count(*) = 2 from public.schedule_history where "siteId" = 't_s'));
select pg_temp.denied('руководитель: менять график', 'update public.site_containers set "scheduleTime" = ''10:00''');

select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect('водитель не получает сводку треков', (select count(*) = 0 from public.track_stats('2001-03-05','2001-03-05')));
select pg_temp.expect('водитель не видит историю графика', (select count(*) = 0 from public.schedule_history));

set local role anon;
select pg_temp.denied('аноним: сводка треков', 'select * from public.track_stats(''2001-03-05'',''2001-03-05'')');
select pg_temp.denied('аноним: история графика', 'select * from public.schedule_history');
reset role;

do $$
declare passed int; failed int; list text;
begin
  select count(*) filter (where ok), count(*) filter (where not ok),
         string_agg(case when ok then 'OK ' else 'FAIL ' end || check_name, '; ' order by ok, n)
    into passed, failed, list from results;
  raise exception 'RESULT passed=% failed=% :: %', passed, failed, list;
end $$;
rollback;
