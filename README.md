# ТБО Мониторинг

Наряды, техника и фотофиксация вывоза ТБО, г. Рудный. HTML, CSS и JavaScript без сборки, база и вход — Supabase.

## Настройка Supabase

1. SQL Editor: один раз выполнить `supabase/schema.sql`, затем при желании `supabase/seed.sql` (демо-площадки и машины). Затем `supabase/002_sites_schedule.sql`: контейнеры, график вывоза и автоматические наряды (включает расширение pg_cron). Затем `supabase/003_waste_types.sql`: типы отходов, точки выгрузки, настройки машин. Затем `supabase/004_gps_tracks.sql` и Edge Function `gps` из `supabase/functions/gps/index.ts` с выключенной проверкой JWT: приём координат от Traccar Client. Затем `supabase/005_trips.sql`: рейсы на точки выгрузки и объёмы. Затем `supabase/006_reports.sql`: история графика и сводка по трекам для отчётов. Затем `supabase/007_planner.sql`: наряды по рассчитанным маршрутам.
2. Authentication → Users → Add user: `admin@tazaqala.com`, свой пароль, отметить Auto Confirm User.
3. Назначить роль администратора (SQL Editor):

   ```sql
   insert into public.profiles (id, name, username, role)
   select id, 'Администратор', 'admin', 'admin' from auth.users where email = 'admin@tazaqala.com';
   ```

4. Authentication → отключить самостоятельную регистрацию (Allow new users to sign up).
5. Edge Functions → создать функцию `admin-users` из `supabase/functions/admin-users/index.ts`. Через неё администратор добавляет сотрудников.
6. Адрес проекта и publishable-ключ записать в `supabase-config.js`.

`supabase/test-rls.sql` проверяет права ролей; результат выводится сообщением об ошибке, данные отменяются.

## Локальное демо без облака

В `supabase-config.js` сделать `SUPABASE_URL` и `SUPABASE_KEY` пустыми строками.

## Секреты

В репозитории может лежать только publishable-ключ. Ключи `service_role` и `sb_secret_…`, пароли и строки подключения к базе добавлять нельзя.
