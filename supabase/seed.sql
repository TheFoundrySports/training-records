-- Seed data for local development only: demo users and their sample workouts.
--
-- The reference catalog (categories, equipment, exercises, public_wods,
-- ai_settings, bjj_techniques) is NOT seeded here; it is applied by the
-- migration supabase/migrations/20261208000002_reference_catalog.sql.
--
-- IMPORTANT: Do NOT insert into auth.users directly via SQL — Supabase Auth
-- requires fields like `aud` to be set correctly or login will fail with
-- "invalid_credentials". Use the Admin API instead:
--
--   SERVICE_KEY="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU"
--   curl -s -X POST "http://127.0.0.1:54321/auth/v1/admin/users" \
--     -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" \
--     -H "Content-Type: application/json" \
--     -d '{"email":"athlete1@example.com","password":"Password123!","email_confirm":true}'
--
-- Users are created via scripts/seed-users.sh (run once after supabase db reset).
-- Passwords: Password123!
--   athlete1@example.com (role: athlete)
--   athlete2@example.com (role: athlete)
--   admin@example.com    (role: admin)
--
-- After creating users via the Admin API, update the admin profile:
--   UPDATE public.profiles SET role = 'admin'
--   WHERE id = (SELECT id FROM auth.users WHERE email = 'admin@example.com');

-- Sample workouts for athlete1 (only inserted if the seed user exists)
-- Users are created via scripts/seed-users.sh after supabase db reset.
do $do$
declare
  athlete1_id uuid;
begin
  select id into athlete1_id
  from auth.users
  where email = 'athlete1@example.com'
  limit 1;

  if athlete1_id is not null then
    insert into public.workouts (id, user_id, title, type, performed_at, duration_minutes, rpe, notes)
    values
      (
        'aaaaaaaa-0000-0000-0000-000000000001',
        athlete1_id,
        'Morning CrossFit WOD',
        'crossfit',
        now() - interval '1 day',
        45,
        8,
        '5 rounds: 10 pull-ups, 20 push-ups, 30 squats. Felt strong.'
      ),
      (
        'aaaaaaaa-0000-0000-0000-000000000002',
        athlete1_id,
        'Functional Training Session',
        'functional',
        now() - interval '3 days',
        60,
        7,
        'Focused on mobility and core stability.'
      ),
      (
        'aaaaaaaa-0000-0000-0000-000000000003',
        athlete1_id,
        'AMRAP Workout',
        'crossfit',
        now() - interval '5 days',
        30,
        9,
        '15-min AMRAP: 5 deadlifts, 10 box jumps, 15 kettlebell swings.'
      )
    on conflict (id) do nothing;
  end if;
end $do$;

-- Sample workout for athlete2 (only inserted if the seed user exists)
do $do$
begin
  if exists (select 1 from auth.users where id = '00000000-0000-0000-0000-000000000002') then
    insert into public.workouts (id, user_id, title, type, performed_at, duration_minutes, rpe, notes)
    values
      (
        'aaaaaaaa-0000-0000-0000-000000000004',
        '00000000-0000-0000-0000-000000000002',
        'Athlete 2 - Functional Flow',
        'functional',
        now() - interval '2 days',
        50,
        6,
        'Light session: yoga-inspired movements and band work.'
      )
    on conflict (id) do nothing;
  end if;
end $do$;
