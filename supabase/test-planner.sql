-- Проверка этапа 5. Всё выполняется в транзакции и откатывается.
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
begin
  execute stmt;
  insert into results (check_name, ok) values (name, false);
exception when others then insert into results (check_name, ok) values (name, true);
end $$;
create function pg_temp.expect(name text, cond boolean) returns void language sql as
  $$ insert into results (check_name, ok) values (name, coalesce(cond, false)) $$;
create function pg_temp.route(sites text, waste text default 'household') returns jsonb language sql as
  $$ select jsonb_build_array(jsonb_build_object('wasteTypeId', waste, 'vehicleId', 't_car', 'driverId', '00000000-0000-0000-0000-0000000000a1',
       'district', 't', 'sites', to_jsonb(string_to_array(sites, ',')), 'plannedKm', 12.5, 'plannedMinutes', 90)) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1','t-d1@test.invalid'), ('00000000-0000-0000-0000-0000000000e1','t-m1@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a1','t-v1@test.invalid');
insert into public.profiles (id, name, username, role) values
  ('00000000-0000-0000-0000-0000000000d1','D','t_d1','dispatcher'), ('00000000-0000-0000-0000-0000000000e1','M','t_m1','manager'),
  ('00000000-0000-0000-0000-0000000000a1','V','t_v1','driver');
insert into public.vehicles (id, number, model, "wasteTypes") values ('t_car','TEST-1','m','{household}');
insert into public.sites (id, name, address, district, lat, lng) values
  ('t_a','A','a','t',10,20), ('t_b','B','b','t',10.01,20), ('t_c','C','c','t',10.02,20);

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000d1');
create temp table first_run as select public.create_plan((now() at time zone 'Asia/Qostanay')::date + 1, pg_temp.route('t_b,t_a')) as r;
select pg_temp.expect('наряд создан в заданном порядке с планом', (select count(*) = 1 and bool_and(sites = array['t_b','t_a'] and "plannedKm" = 12.5 and "plannedMinutes" = 90 and status = 'pending')
  from public.orders where district = 't'));
select pg_temp.expect('визиты созданы', (select count(*) = 2 from public.visits where "siteId" like 't\_%'));
select pg_temp.expect('повтор не создаёт дублей', (public.create_plan((now() at time zone 'Asia/Qostanay')::date + 1, pg_temp.route('t_b,t_a'))->>'created')::int = 0);
select public.create_plan((now() at time zone 'Asia/Qostanay')::date + 1, pg_temp.route('t_a,t_c,t_missing'));
select pg_temp.expect('берутся только свободные площадки, план не приписывается неполному маршруту',
  exists (select 1 from public.orders where district = 't' and sites = array['t_c'] and "plannedKm" is null));
select pg_temp.denied('машина не того типа', 'select public.create_plan(current_date + 2, pg_temp.route(''t_a'', ''plastic''))');
select pg_temp.denied('задним числом нельзя', 'select public.create_plan(current_date - 5, pg_temp.route(''t_a''))');
select pg_temp.denied('мусор вместо плана', 'select public.create_plan(current_date + 2, ''{}''::jsonb)');

select pg_temp.act('00000000-0000-0000-0000-0000000000e1');
select pg_temp.denied('руководитель не создаёт наряды', 'select public.create_plan(current_date + 3, pg_temp.route(''t_a''))');
select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select pg_temp.denied('водитель не создаёт наряды', 'select public.create_plan(current_date + 3, pg_temp.route(''t_a''))');
set local role anon;
select pg_temp.denied('аноним не создаёт наряды', 'select public.create_plan(current_date + 3, ''[]''::jsonb)');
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
