-- Проверка прав. Всё выполняется в транзакции и откатывается: данные не остаются.
begin;
create temp table results (n serial, check_name text, ok boolean);
-- чтобы редактор Supabase не предупреждал о таблице без RLS
alter table results enable row level security;
create policy test_all on results using (true) with check (true);
grant all on results to authenticated, anon;
grant all on sequence results_n_seq to authenticated, anon;
do $$ begin execute format('grant usage on schema %s to authenticated, anon', pg_my_temp_schema()::regnamespace); end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a','t-admin@test.invalid'),
  ('00000000-0000-0000-0000-00000000000d','t-disp@test.invalid'),
  ('00000000-0000-0000-0000-00000000000e','t-mgr@test.invalid'),
  ('00000000-0000-0000-0000-000000000001','t-drv1@test.invalid'),
  ('00000000-0000-0000-0000-000000000002','t-drv2@test.invalid'),
  ('00000000-0000-0000-0000-000000000009','t-none@test.invalid');
insert into public.profiles (id, name, username, role) values
  ('00000000-0000-0000-0000-00000000000a','A','t_admin','admin'),
  ('00000000-0000-0000-0000-00000000000d','D','t_disp','dispatcher'),
  ('00000000-0000-0000-0000-00000000000e','M','t_mgr','manager'),
  ('00000000-0000-0000-0000-000000000001','V1','t_drv1','driver'),
  ('00000000-0000-0000-0000-000000000002','V2','t_drv2','driver');
insert into public.vehicles (id, number, model, "driverId") values
  ('t_v1','T1','m','00000000-0000-0000-0000-000000000001'),
  ('t_v2','T2','m','00000000-0000-0000-0000-000000000002');
insert into public.sites (id, name, address, district, lat, lng) values
  ('t_s1','1','1','x',52.0,63.0), ('t_s2','2','2','x',52.001,63.0);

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
create function pg_temp.expect(name text, cond boolean) returns void language sql as
  $$ insert into results (check_name, ok) values (name, coalesce(cond, false)) $$;

-- аноним
set local role anon;
select pg_temp.denied('anon: читать пользователей', 'select * from public.profiles');
select pg_temp.denied('anon: читать наряды', 'select * from public.orders');
select pg_temp.denied('anon: менять площадки', 'update public.sites set name = ''x''');
select pg_temp.denied('anon: действие водителя', 'select public.report_position(1, 1)');
reset role;

set local role authenticated;
-- диспетчер
select pg_temp.act('00000000-0000-0000-0000-00000000000d');
insert into public.orders (id, date, district, "vehicleId", "driverId", sites) values
  ('t_o1', current_date, 'x', 't_v1', '00000000-0000-0000-0000-000000000001', array['t_s1','t_s2']);
select pg_temp.expect('диспетчер: наряд создаёт визиты', (select count(*) = 2 from public.visits where "orderId" = 't_o1'));
select pg_temp.denied('диспетчер: менять роли', 'update public.profiles set role = ''admin'' where id = auth.uid()');
select pg_temp.denied('диспетчер: добавлять нарушения', 'insert into public.violations (type, description) values (''late'',''x'')');

-- руководитель
select pg_temp.act('00000000-0000-0000-0000-00000000000e');
select pg_temp.expect('руководитель: видит наряды', (select count(*) >= 1 from public.orders));
select pg_temp.denied('руководитель: менять наряды', 'update public.orders set notes = ''x''');
select pg_temp.denied('руководитель: менять площадки', 'delete from public.sites');

-- чужой водитель
select pg_temp.act('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('водитель 2: не видит чужой наряд', (select count(*) = 0 from public.orders));
select pg_temp.expect('водитель 2: не видит чужие визиты', (select count(*) = 0 from public.visits));
select pg_temp.expect('водитель 2: видит только себя', (select count(*) = 1 from public.profiles));
select pg_temp.denied('водитель 2: начать чужой наряд', 'select public.start_order(''t_o1'')');

-- свой водитель
select pg_temp.act('00000000-0000-0000-0000-000000000001');
select pg_temp.denied('водитель: менять наряд напрямую', 'update public.orders set status = ''completed''');
select pg_temp.denied('водитель: менять визит напрямую', 'update public.visits set status = ''completed''');
select pg_temp.denied('водитель: стать админом', 'update public.profiles set role = ''admin''');
select pg_temp.denied('водитель: прибыть до начала наряда', format('select public.arrive(%L)', (select id from public.visits where "siteId" = 't_s1')));
select public.start_order('t_o1');
select public.report_position(52.0, 63.0, 10);
select pg_temp.expect('водитель: GPS пишется в свою машину', (select lat = 52.0 and "lastGpsAt" is not null from public.vehicles where id = 't_v1'));
select public.arrive((select id from public.visits where "siteId" = 't_s1'), 52.001, 63.0);
select pg_temp.expect('сервер считает расстояние', (select "arriveDistance" between 105 and 117 from public.visits where "siteId" = 't_s1'));
select pg_temp.denied('водитель: выполнить без фото', format('select public.complete_visit(%L)', (select id from public.visits where "siteId" = 't_s1')));
select pg_temp.denied('водитель: подставить несуществующее фото', format('select public.set_photo(%L, ''after'', %L)',
  (select id from public.visits where "siteId" = 't_s1'), (select id from public.visits where "siteId" = 't_s1') || '/x.jpg'));
select public.skip_visit((select id from public.visits where "siteId" = 't_s2'), 'причина');
select pg_temp.expect('наряд открыт, пока площадка в работе', (select status = 'in_progress' from public.orders where id = 't_o1'));
select public.skip_visit((select id from public.visits where "siteId" = 't_s1'), 'причина');
select pg_temp.expect('наряд закрыт после всех площадок', (select status = 'completed' from public.orders where id = 't_o1'));
select pg_temp.expect('пропуски стали нарушениями', (select count(*) = 2 from public.violations));

-- вход без профиля
select pg_temp.act('00000000-0000-0000-0000-000000000009');
select pg_temp.expect('без профиля: ничего не видно',
  (select (select count(*) from public.sites) + (select count(*) from public.orders) + (select count(*) from public.vehicles) = 0));

reset role;
-- Итог выводится как «ошибка»: так редактор его покажет, а транзакция отменится сама.
do $$
declare passed int; failed int; list text;
begin
  select count(*) filter (where ok), count(*) filter (where not ok),
         string_agg(case when ok then 'OK    ' else 'СБОЙ  ' end || check_name, E'\n' order by ok, n)
    into passed, failed, list from results;
  raise exception E'ИТОГ ПРОВЕРКИ (изменения отменены): успешно %, сбоев %\n%', passed, failed, list;
end $$;
rollback;
