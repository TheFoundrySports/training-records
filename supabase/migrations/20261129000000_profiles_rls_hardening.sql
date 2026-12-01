-- =========================================================
-- Fix #120: public.profiles RLS lets an athlete promote itself to admin
--
-- Two defects, both verified against the local stack on 2026-11-29:
--
-- 1. "Users can update own profile" (20260404223748_create_profiles.sql:12-13)
--    is `for update using (auth.uid() = id)` with no WITH CHECK. Postgres uses
--    the USING expression as the implicit check, and auth.uid() = id stays
--    true after the update, so a signed-in user could set their own role to
--    'admin' (the write returned HTTP 204). Every Edge Function authorizes
--    admins by reading profiles.role, so that was a full admin takeover.
--
-- 2. "Admins can read all profiles" (20260523000001_admin_profiles_select.sql:3-5)
--    is `using (auth.uid() IS NOT NULL)`, so every authenticated user could
--    read every profile row.
--
-- The fix is not a WITH CHECK: no client code writes public.profiles at all
-- (the only client access is the read of the user_profiles view in
-- src/features/admin/users/hooks/useUsers.ts), so the write path is revoked
-- instead of constrained. Role changes happen only through the service-role
-- path (update-user-role).
--
-- public.current_user_role() is the single place that resolves the caller's
-- role, for the browser and for the Edge Functions alike. It is security
-- definer, so a policy on profiles can call it without recursing on itself.
-- =========================================================

-- 1. The one place that resolves the caller's role.
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid()
$$;

revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to authenticated;

-- 2. The client cannot write profiles any more.
drop policy if exists "Users can update own profile" on public.profiles;
revoke update, insert, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

-- 3. Only admins read every profile.
drop policy if exists "Admins can read all profiles" on public.profiles;
create policy "Admins can read all profiles"
  on public.profiles
  for select
  to authenticated
  using (public.current_user_role() = 'admin');

-- 4. Keep updated_at honest: update-user-role writes the role without it.
create or replace function public.set_profiles_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_profiles_updated_at on public.profiles;
create trigger set_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_profiles_updated_at();
