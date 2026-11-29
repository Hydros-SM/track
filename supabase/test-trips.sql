-- Проверка этапа 3. Всё выполняется в транзакции и откатывается.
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
  insert into results (check_name, ok) values (name, n = 0 and stmt !~* '^select (public\.)?[a-z_]+\(');
exception when others then insert into results (check_name, ok) values (name, true);
end $$;
create function pg_temp.allowed(name text, stmt text) returns void language plpgsql as $$
declare n bigint;
begin
  execute stmt; get diagnostics n = row_count;
  insert into results (check_name, ok) values (name, n > 0);
exception when others then insert into results (check_name, ok) values (name || ' (' || sqlerrm || ')', false);
end $$;
create function pg_temp.expect(name text, cond boolean) returns void language sql as
  $$ insert into results (check_name, ok) values (name, coalesce(cond, false)) $$;
create function pg_temp.point(minutes int, p_lat float8) returns void language sql as
  $$ insert into public.gps_points ("vehicleId", at, lat, lng) values ('t_car', now() - make_interval(mins => minutes), p_lat, 20.0) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1','t-d1@test.invalid'), ('00000000-0000-0000-0000-0000000000e1','t-m1@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a1','t-v1@test.invalid'), ('00000000-0000-0000-0000-0000000000a2','t-v2@test.invalid');
insert into public.profiles (id, name, username, role) values
  ('00000000-0000-0000-0000-0000000000d1','D','t_d1','dispatcher'), ('00000000-0000-0000-0000-0000000000e1','M','t_m1','manager'),
  ('00000000-0000-0000-0000-0000000000a1','V','t_v1','driver'), ('00000000-0000-0000-0000-0000000000a2','W','t_v2','driver');
insert into public.vehicles (id, number, model, "driverId", "bodyVolume", "wasteTypes")
  values ('t_car','TEST-1','m','00000000-0000-0000-0000-0000000000a1', 16, '{household}');
insert into public.dumpsites (id, name, lat, lng, radius) values ('t_dump','Полигон', 10.0, 20.0, 200);

select pg_temp.point(30, 10.05);
select pg_temp.point(20, 10.0005);
select pg_temp.point(19, 10.0004);
select pg_temp.expect('меньше 2 минут в зоне — не рейс', (select count(*) = 0 from public.trips where "vehicleId" = 't_car'));
select pg_temp.point(17, 10.0003);
select pg_temp.point(14, 10.0003);
select pg_temp.expect('рейс найден по треку один раз', (select count(*) = 1 and bool_and(source = 'auto' and status = 'draft'
  and "wasteTypeId" = 'household' and "leftAt" - "arrivedAt" = interval '6 minutes') from public.trips where "vehicleId" = 't_car'));

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select pg_temp.denied('без фото нельзя', 'select public.submit_trip(''t_dump'', ''household'', 0.75, ''trips/00000000-0000-0000-0000-0000000000a1/none.jpg'')');
select pg_temp.allowed('водитель грузит фото в свою папку',
  'insert into storage.objects (bucket_id, name) values (''photos'', ''trips/00000000-0000-0000-0000-0000000000a1/1.jpg'')');
select pg_temp.denied('водитель: фото в чужую папку',
  'insert into storage.objects (bucket_id, name) values (''photos'', ''trips/00000000-0000-0000-0000-0000000000a2/1.jpg'')');
select pg_temp.denied('заполнение больше кузова', 'select public.submit_trip(''t_dump'', ''household'', 2, ''trips/00000000-0000-0000-0000-0000000000a1/1.jpg'')');
select public.submit_trip('t_dump', 'household', 0.75, 'trips/00000000-0000-0000-0000-0000000000a1/1.jpg', 4.2, 'A-1');
select pg_temp.expect('отметка дополняет найденный рейс', (select count(*) = 1 and bool_and(status = 'pending' and volume = 12 and weight = 4.2 and ticket = 'A-1') from public.trips));
select public.submit_trip('t_dump', 'household', 0.5, 'trips/00000000-0000-0000-0000-0000000000a1/1.jpg');
select pg_temp.denied('повтор в течение 10 минут', 'select public.submit_trip(''t_dump'', ''household'', 0.5, ''trips/00000000-0000-0000-0000-0000000000a1/1.jpg'')');
select pg_temp.denied('водитель: подтвердить себе', 'update public.trips set status = ''confirmed''');
select pg_temp.denied('водитель: добавить рейс напрямую', 'insert into public.trips ("vehicleId") values (''t_car'')');

select pg_temp.act('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect('другой водитель не видит рейсы', (select count(*) = 0 from public.trips));
select pg_temp.denied('другой водитель без машины', 'select public.submit_trip(''t_dump'', ''household'', 0.5, ''trips/00000000-0000-0000-0000-0000000000a2/1.jpg'')');

select pg_temp.act('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect('руководитель видит рейсы', (select count(*) = 2 from public.trips where "vehicleId" = 't_car'));
select pg_temp.denied('руководитель: менять рейсы', 'update public.trips set weight = 1');

select pg_temp.act('00000000-0000-0000-0000-0000000000d1');
select pg_temp.allowed('диспетчер подтверждает', 'update public.trips set status = ''confirmed'', "confirmedBy" = auth.uid(), "confirmedAt" = now() where "vehicleId" = ''t_car''');
select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select pg_temp.denied('подтверждённый рейс водитель не меняет', format(
  'select public.submit_trip(''t_dump'', ''household'', 1, ''trips/00000000-0000-0000-0000-0000000000a1/1.jpg'', null, '''', %L)',
  (select id from public.trips limit 1)));

set local role anon;
select pg_temp.denied('аноним: рейсы', 'select * from public.trips');
select pg_temp.denied('аноним: отметить выгрузку', 'select public.submit_trip(''t_dump'', ''household'', 1, ''x'')');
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
