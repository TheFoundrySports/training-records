-- =========================================================
-- Follow-up to #120: close the grant gaps the first hardening left open
--
-- Supabase applies default privileges to anon and authenticated on every table
-- of the public schema (GRANT ALL), so revoking only UPDATE, INSERT and DELETE
-- left TRUNCATE, TRIGGER and REFERENCES behind. The same default privileges
-- grant EXECUTE on new functions to anon, which made
-- `revoke all ... from public` a no-op for that role.
--
-- Neither is reachable today (PostgREST has no TRUNCATE verb and there is no
-- exec_sql RPC), but "the client cannot write public.profiles" should be true
-- as a statement, not as an accident of the reachable verbs.
-- =========================================================

revoke truncate, trigger, references on public.profiles from anon, authenticated;
revoke execute on function public.current_user_role() from anon;
