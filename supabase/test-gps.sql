-- Проверка этапа 2. Всё выполняется в транзакции и откатывается.
begin;
create temp table results (n serial, check_name text, ok boolean);
alter table results enable row level security;
create policy test_all on results using (true) with check (true);
grant all on results to authenticated, anon, service_role;
grant all on sequence results_n_seq to authenticated, anon, service_role;
do $$ begin execute format('grant usage on schema %s to authenticated, anon, service_role', pg_my_temp_schema()::regnamespace); end $$;

create function pg_temp.act(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid, true);
end $$;
create function pg_temp.denied(name text, stmt text) returns void language plpgsql as $$
declare n bigint;
begin
  execute stmt; get diagnostics n = row_count;
  insert into results (check_name, ok) values (name, n = 0 and stmt !~* '^select (public\.|private\.)?[a-z_]+\(');
exception when others then insert into results (check_name, ok) values (name, true);
end $$;
create function pg_temp.expect(name text, cond boolean) returns void language sql as
  $$ insert into results (check_name, ok) values (name, coalesce(cond, false)) $$;
-- точка в виде, который присылает функция gps
create function pg_temp.pt(p_at timestamptz, p_lat float8 default 10.0, acc int default 5) returns jsonb language sql as
  $$ select jsonb_build_array(jsonb_build_object('at', p_at, 'lat', p_lat, 'lng', 20.0, 'speed', 30, 'accuracy', acc)) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1','t-d1@test.invalid'), ('00000000-0000-0000-0000-0000000000e1','t-m1@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a1','t-v1@test.invalid');
insert into public.profiles (id, name, username, role) values
  ('00000000-0000-0000-0000-0000000000d1','D','t_d1','dispatcher'), ('00000000-0000-0000-0000-0000000000e1','M','t_m1','manager'),
  ('00000000-0000-0000-0000-0000000000a1','V','t_v1','driver');
insert into public.vehicles (id, number, model, "driverId") values ('t_car','TEST-1','m','00000000-0000-0000-0000-0000000000a1');
-- на время проверки запись круглосуточная
update public.app_settings set value = '{"shiftStart":"00:00","shiftEnd":"23:59:59"}' where id = 'gps';

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000d1');
create temp table tk as select public.gps_token('t_car') as code;
grant select on tk to authenticated, anon, service_role;
select pg_temp.expect('диспетчер получает код', (select length(code) = 32 from tk));
select pg_temp.expect('код не меняется без замены', public.gps_token('t_car') = (select code from tk));
select pg_temp.denied('диспетчер: подделать точку', 'insert into public.gps_points ("vehicleId", at, lat, lng) values (''t_car'', now(), 1, 1)');
select pg_temp.denied('диспетчер: приём напрямую', 'select public.ingest_gps((select code from tk), ''[]'')');

set local role service_role;
select pg_temp.expect('точка принята', public.ingest_gps((select code from tk), pg_temp.pt(now() - interval '1 minute')) = 1);
select pg_temp.expect('повтор не дублируется', public.ingest_gps((select code from tk), pg_temp.pt(now() - interval '1 minute')) = 0);
select pg_temp.expect('старая точка из буфера сохранена', public.ingest_gps((select code from tk), pg_temp.pt(now() - interval '1 hour', 11.0)) = 1);
select pg_temp.expect('точка из будущего отброшена', public.ingest_gps((select code from tk), pg_temp.pt(now() + interval '1 hour')) = 0);
select pg_temp.expect('неточная точка отброшена', public.ingest_gps((select code from tk), pg_temp.pt(now() - interval '2 minutes', 10.0, 900)) = 0);
select pg_temp.denied('чужой код', 'select public.ingest_gps(repeat(''0'', 32), ''[]'')');
reset role;
select pg_temp.expect('положение машины по самой свежей точке', (select lat = 10.0 and speed = 30 from public.vehicles where id = 't_car'));

-- вне смены: пустое окно
update public.app_settings set value = jsonb_build_object('shiftStart', ((now() at time zone 'Asia/Qostanay') + interval '2 hours')::time, 'shiftEnd', ((now() at time zone 'Asia/Qostanay') + interval '3 hours')::time) where id = 'gps';
set local role service_role;
select pg_temp.expect('вне смены не пишется', public.ingest_gps((select code from tk), pg_temp.pt(now() - interval '3 minutes')) = 0);
reset role;
insert into public.orders (date, district, "vehicleId", "driverId", sites, status)
  values (current_date, 't', 't_car', '00000000-0000-0000-0000-0000000000a1', array['s1'], 'in_progress');
set local role service_role;
select pg_temp.expect('вне смены с начатым нарядом пишется', public.ingest_gps((select code from tk), pg_temp.pt(now() - interval '4 minutes')) = 1);

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select public.report_position(12.0, 20.0, 5);
select pg_temp.expect('водитель не видит треки', (select count(*) = 0 from public.gps_points));
select pg_temp.expect('водитель не видит коды', (select count(*) = 0 from public.gps_devices));
select pg_temp.denied('водитель: получить код', 'select public.gps_token(''t_car'')');
select pg_temp.denied('водитель: менять часы записи', 'update public.app_settings set value = ''{}''');
select pg_temp.act('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect('руководитель видит треки', (select count(*) = 3 from public.gps_points where "vehicleId" = 't_car'));
select pg_temp.expect('браузер молчит, пока работает приложение', not exists (select 1 from public.gps_points where source = 'browser' and "vehicleId" = 't_car'));
select pg_temp.expect('руководитель не видит коды', (select count(*) = 0 from public.gps_devices));
select pg_temp.denied('руководитель: менять часы записи', 'update public.app_settings set value = ''{}''');

set local role anon;
select pg_temp.denied('аноним: треки', 'select * from public.gps_points');
select pg_temp.denied('аноним: приём напрямую', 'select public.ingest_gps(repeat(''0'', 32), ''[]'')');
reset role;
update public.gps_devices set "lastSeenAt" = now() - interval '10 minutes' where id = 't_car';
set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select public.report_position(12.0, 20.0, 5);
reset role;
select pg_temp.expect('без приложения пишет браузер', exists (select 1 from public.gps_points where source = 'browser' and "vehicleId" = 't_car'));

insert into public.gps_points ("vehicleId", at, lat, lng)
  select 't_car', date_trunc('hour', now() - interval '100 days') + make_interval(secs => g * 10), 1, 1 from generate_series(0, 59) g;
select private.daily_job();
select pg_temp.expect('старые треки прорежены', (select count(*) = 5 from public.gps_points where "vehicleId" = 't_car' and at < now() - interval '90 days'));

do $$
declare passed int; failed int; list text;
begin
  select count(*) filter (where ok), count(*) filter (where not ok),
         string_agg(case when ok then 'OK ' else 'FAIL ' end || check_name, '; ' order by ok, n)
    into passed, failed, list from results;
  raise exception 'RESULT passed=% failed=% :: %', passed, failed, list;
end $$;
rollback;
