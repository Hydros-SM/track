-- Проверка этапа 1. Всё выполняется в транзакции и откатывается.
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

select pg_temp.expect('пять типов отходов', (select count(*) = 5 from public.waste_types));
select pg_temp.expect('контейнеры площадок перенесены', not exists (
  select 1 from public.sites s where (s."containerCount" > 0 or cardinality(s."scheduleDays") > 0)
    and not exists (select 1 from public.site_containers c where c."siteId" = s.id and c."wasteTypeId" = 'household')));
select pg_temp.expect('прежние участки получили тип', not exists (select 1 from public.district_routes where district is null or "wasteTypeId" is null));

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1','t-d1@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a1','t-v1@test.invalid');
insert into public.profiles (id, name, username, role) values
  ('00000000-0000-0000-0000-0000000000d1','D','t_d1','dispatcher'),
  ('00000000-0000-0000-0000-0000000000a1','V','t_v1','driver');

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000000d1');
insert into public.vehicles (id, number, model, lat, lng, "wasteTypes") values ('t_car','TEST-1','m',10.0,10.0,'{household}');
insert into public.sites (id, name, address, district, lat, lng) values
  ('t_a','A','a','t_zone',10.02,10.0), ('t_b','B','b','t_zone',10.01,10.0);
insert into public.site_containers ("siteId", "wasteTypeId", count, "scheduleDays") values
  ('t_a','household',2,'{1,2,3,4,5,6,7}'), ('t_b','household',1,'{1,2,3,4,5,6,7}'), ('t_a','plastic',1,'{1,2,3,4,5,6,7}');
insert into public.district_routes (id, district, "wasteTypeId", "driverId", "vehicleId") values
  ('t_zone|household','t_zone','household','00000000-0000-0000-0000-0000000000a1','t_car'),
  ('t_zone|plastic','t_zone','plastic','00000000-0000-0000-0000-0000000000a1','t_car');
insert into public.dumpsites (id, name, lat, lng) values ('t_dump','Полигон',10.1,10.1);
select pg_temp.denied('тип у площадки не повторяется', 'insert into public.site_containers ("siteId","wasteTypeId") values (''t_a'',''plastic'')');
select pg_temp.denied('используемый тип не удалить', 'delete from public.waste_types where id = ''plastic''');

create temp table run1 as select public.generate_orders((now() at time zone 'Asia/Qostanay')::date + 1) as r;
select pg_temp.expect('наряд только по типу, который возит машина',
  (select count(*) = 1 and bool_and("wasteTypeId" = 'household' and sites = array['t_b','t_a']) from public.orders where district = 't_zone'));
select pg_temp.expect('неподходящая машина названа', (select r->'unassigned' ? 't_zone — Пластик' from run1));
update public.vehicles set "wasteTypes" = '{household,plastic}', "bodyVolume" = 16 where id = 't_car';
select public.generate_orders((now() at time zone 'Asia/Qostanay')::date + 1);
select public.generate_orders((now() at time zone 'Asia/Qostanay')::date + 1);
select pg_temp.expect('пластик отдельным нарядом и без дублей', (select count(*) = 2 from public.orders where district = 't_zone'));
select pg_temp.expect('история настроек записана с автором', (select count(*) = 1 and bool_and(changes ? 'bodyVolume' and changes ? 'wasteTypes'
  and "changedBy" = '00000000-0000-0000-0000-0000000000d1') from public.vehicle_history where "vehicleId" = 't_car'));
update public.vehicles set speed = 20 where id = 't_car';
select pg_temp.expect('координаты и скорость в историю не пишутся', (select count(*) = 1 from public.vehicle_history where "vehicleId" = 't_car'));
select pg_temp.denied('историю нельзя дописать', 'insert into public.vehicle_history ("vehicleId", changes) values (''t_car'', ''{}'')');
select pg_temp.denied('историю нельзя удалить', 'delete from public.vehicle_history');

select pg_temp.act('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect('водитель видит типы и точки выгрузки', (select count(*) >= 5 from public.waste_types) and exists (select 1 from public.dumpsites));
select pg_temp.expect('водитель не видит историю', (select count(*) = 0 from public.vehicle_history));
select pg_temp.denied('водитель: менять типы', 'update public.waste_types set name = ''x''');
select pg_temp.denied('водитель: менять точки выгрузки', 'delete from public.dumpsites');
select pg_temp.denied('водитель: менять контейнеры', 'update public.site_containers set count = 0');
select pg_temp.denied('водитель: менять настройки машины', 'update public.vehicles set "bodyVolume" = 99');

set local role anon;
select pg_temp.denied('аноним: типы', 'select * from public.waste_types');
select pg_temp.denied('аноним: точки выгрузки', 'select * from public.dumpsites');
select pg_temp.denied('аноним: контейнеры', 'select * from public.site_containers');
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
