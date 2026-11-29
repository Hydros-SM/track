-- Проверка графика и автонарядов. Вставить после 002_sites_schedule.sql вместо его commit,
-- чтобы изменения отменились; либо запускать отдельно после миграции: всё откатывается.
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
  insert into results (check_name, ok) values (name, n = 0 and stmt !~* '^select (public\.|private\.)?[a-z_]+\(');
exception when others then insert into results (check_name, ok) values (name, true);
end $$;
create function pg_temp.expect(name text, cond boolean) returns void language sql as
  $$ insert into results (check_name, ok) values (name, coalesce(cond, false)) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1','t-d1@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a1','t-v1@test.invalid');
insert into public.profiles (id, name, username, role) values
  ('00000000-0000-0000-0000-0000000000d1','D','t_d1','dispatcher'),
  ('00000000-0000-0000-0000-0000000000a1','V','t_v1','driver');
insert into public.vehicles (id, number, model, lat, lng) values ('t_car','TEST-1','m',10.0,10.0);
-- площадки вывозятся каждый день; t_c ближе всего к машине
insert into public.sites (id, name, address, district, lat, lng, "scheduleDays") values
  ('t_a','A','a','t_zone',10.03,10.0,'{1,2,3,4,5,6,7}'),
  ('t_b','B','b','t_zone',10.02,10.0,'{1,2,3,4,5,6,7}'),
  ('t_c','C','c','t_zone',10.01,10.0,'{1,2,3,4,5,6,7}'),
  ('t_x','X','x','t_free',10.5,10.5,'{1,2,3,4,5,6,7}');

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000d1');
insert into public.district_routes (id, "driverId", "vehicleId", "maxSites")
  values ('t_zone','00000000-0000-0000-0000-0000000000a1','t_car',2);
create temp table first_run as select public.generate_orders((now() at time zone 'Asia/Qostanay')::date + 1) as r;
select pg_temp.expect('создано 2 наряда на 3 площадки', (select (r->>'created')::int = 2 and (r->>'sites')::int = 3 from first_run));
select pg_temp.expect('участок без исполнителя назван', (select r->'unassigned' ? 't_free' from first_run));
select pg_temp.expect('порядок по близости', exists (select 1 from public.orders where sites = array['t_c','t_b']));
select pg_temp.expect('визиты созданы', (select count(*) = 3 from public.visits where "siteId" like 't\_%'));
select pg_temp.expect('повтор не создаёт дублей',
  (public.generate_orders((now() at time zone 'Asia/Qostanay')::date + 1)->>'created')::int = 0);
select pg_temp.denied('задним числом нельзя', 'select public.generate_orders(current_date - 5)');
select pg_temp.denied('внутренняя функция закрыта', 'select private.daily_job()');
select pg_temp.denied('диспетчер: больше 100 в наряде', 'update public.district_routes set "maxSites" = 500');
select pg_temp.denied('неверный день недели', 'update public.sites set "scheduleDays" = ''{9}'' where id = ''t_a''');

select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select pg_temp.denied('водитель: формировать наряды', 'select public.generate_orders(current_date + 2)');
select pg_temp.denied('водитель: менять участки', 'update public.district_routes set auto = true');
select pg_temp.denied('водитель: менять площадки', 'update public.sites set active = false');
select pg_temp.expect('водитель: не видит участки', (select count(*) = 0 from public.district_routes));

set local role anon;
select pg_temp.denied('аноним: участки', 'select * from public.district_routes');
select pg_temp.denied('аноним: формировать наряды', 'select public.generate_orders(current_date + 2)');
reset role;

-- ночное задание
select private.daily_job();
select pg_temp.expect('без «Авто» ночью ничего не создаётся',
  not exists (select 1 from public.orders where district = 't_zone' and date = (now() at time zone 'Asia/Qostanay')::date));
update public.district_routes set auto = true where id = 't_zone';
insert into public.orders (id, date, district, "driverId", "vehicleId", sites)
  values ('t_old', (now() at time zone 'Asia/Qostanay')::date - 1, 't_old', '00000000-0000-0000-0000-0000000000a1', 't_car', array['t_a']);
select private.daily_job();
select private.daily_job();
select pg_temp.expect('«Авто» создаёт наряды один раз',
  (select count(*) = 2 from public.orders where district = 't_zone' and date = (now() at time zone 'Asia/Qostanay')::date));
select pg_temp.expect('опоздание записано один раз', (select count(*) = 1 from public.violations where "orderId" = 't_old' and type = 'late'));
select pg_temp.expect('расписание ночного запуска есть', exists (select 1 from cron.job where jobname = 'tbo-daily'));

do $$
declare passed int; failed int; list text;
begin
  select count(*) filter (where ok), count(*) filter (where not ok),
         string_agg(case when ok then 'OK ' else 'FAIL ' end || check_name, '; ' order by ok, n)
    into passed, failed, list from results;
  raise exception 'RESULT passed=% failed=% :: %', passed, failed, list;
end $$;
rollback;
