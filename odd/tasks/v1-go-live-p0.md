# v1.0 go-live P0 — security blockers and production path

Closes the P0 items of the "Go live with v1.0" checklist that are code, not operator action.
Hosting target, Supabase Dashboard configuration and production secrets stay with the user.

## Specs

### S1 — Scope, approved by the user

User approval, verbatim: "let;s go fro P0"

In scope: the P0 group of the checklist "Go live with v1.0" that can be delivered as repository changes —
the two security blockers (S2, S3), the production database path (S4, S5) and the production
environment documentation (S6).

Out of scope, because they need a human decision or production credentials: choosing the hosting
target and its SPA fallback, setting Site URL / redirect URLs in the Supabase Dashboard, provisioning
`RESEND_API_KEY` and verifying a sending domain, and configuring SMTP.

### S2 — No anonymous read of `invitations`

`supabase/migrations/20260527000002_invitations.sql:31-35` grants:

```sql
CREATE POLICY "Public can validate token"
  ON invitations FOR SELECT
  USING (true);
```

After this work, a request carrying only the public anon key must read zero rows from `invitations`.
The signed-in admin's list must keep working: `src/features/admin/registration-settings/hooks/useInvitations.ts:5`
reads the table with the admin's JWT and is covered by the policy `"Admins have full access to invitations"`
(`supabase/migrations/20260527000002_invitations.sql:22-29`).

Evidence that no client depends on the anonymous policy: every invitation read in the application is
service-role — `supabase/functions/accept-invite/index.ts:79`, `supabase/functions/create-invite/index.ts:97`,
`supabase/functions/register-user/index.ts:86`.

### S3 — `send-email` accepts only its service-role callers

`supabase/functions/send-email/index.ts` currently has no authorization check: any caller can POST
`{ to, subject, html }` and the function relays it through Resend.

After this work, a POST without a valid service-role bearer must be rejected. These must not change:

- A GET must still answer `405` with `Method ${req.method} not allowed` **before** any authorization
  check, because the CI readiness probe sends only an `apikey` header and expects 405
  (`.github/workflows/ci.yml:173-190`).
- A missing Resend key must still answer `500` with `Resend API key not configured`.
- `request-password-reset` must still answer `500` with `{"error":{"code":"INTERNAL_ERROR","message":"Failed to send reset email"}}`
  (`e2e/reset.spec.ts:195-201`).
- `create-invite` must still return `notification_sent: false` **and** the invite URL
  (`e2e/invite.spec.ts:84-99`).

Both existing callers are function-to-function and already send the service-role key as bearer:
`supabase/functions/create-invite/index.ts:155-160` and `supabase/functions/request-password-reset/index.ts:121-126`.
The check must compare against `Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')` at runtime, never a hardcoded
key shape: the hosted key may be `sb_secret_…` while the local one is a legacy JWT.

### S4 — A guarded production migration path exists

The repository has no way to apply migrations to the hosted project: the only command anywhere is
`supabase db push --local` (`scripts/seed-users.sh:4`). After this work there is a documented, guarded
path for `supabase db push --linked` that shows what is pending and cannot run destructively by accident.

### S5 — The reference catalog reaches production, the demo data does not

The catalog the application needs — categories, equipment, exercises, public WODs, `ai_settings`,
BJJ techniques — exists only in `supabase/seed.sql`, which is labelled "Seed data for local development only".
No migration inserts it. After this work the catalog is applied by a migration, while the demo users
(`admin@example.com` / `Password123!`, `scripts/seed-users.sh:78`) and their sample workouts stay local-only.

### S6 — Production environment and deployment are documented

Every variable the production deployment needs is documented, including `APP_URL` (without which
`supabase/functions/request-password-reset/index.ts:60-68` returns 500), `RESEND_API_KEY`, the browser-exposed
`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (`src/lib/supabase.ts:3-4`), and the requirement that
`ALLOW_TEST_SUPABASE_CLIENT` stays unset in production. This closes the unmet release criterion
"environment variables documented" (`odd/tasks/v1.0-release.md:169`).

### S7 — Nothing regresses

The E2E suite stays at 63 passed, 0 failed, 0 skipped across the `anon`, `chromium` and `admin` projects.
The unit suite stays at 148 files, 1374 passed, 3 pre-existing skips.

## Tasks

| ID | Specs | Task | Route | Commit |
| --- | --- | --- | --- | --- |
| T1 | S1, S2, S7 | Drop the anonymous SELECT policy on `invitations`; prove with an integration test that anon reads zero rows and the admin still reads the list | gentle-ai-worker | `00878c0` |
| T2 | S1, S3, S7 | Guard `send-email` with a service-role bearer check placed after the method check; prove with a spec that an anonymous POST is rejected and the failure contracts hold | gentle-ai-worker | `d0cba6b` |
| T3 | S1, S4 | Guarded production migration path (`supabase db push --linked`) with a pending-migration preview and an explicit confirmation | gentle-ai-worker | `1bdb539` + `2c18669`, `27ffd44`, `966cb43` |
| T4 | S1, S5, S7 | Move the reference catalog into an idempotent migration; keep demo users and sample workouts out of it | gentle-ai-worker | `d866881` + `4027d1c` |
| T5 | S1, S6 | Production environment variables and a deployment runbook | gentle-ai-worker | `c403b5a` |

## Log

- L1 (2026-12-08) - user request, verbatim: "let;s go fro P0"
- L2 (2026-12-08) - evidence: the go-live assessment found no hosting config, no deploy workflow and no
  production migration path anywhere in the repository; CI builds a throwaway local Supabase stack, so
  nothing in the pipeline has ever exercised the hosted project.
- L3 (2026-12-08) - evidence: `supabase/migrations/20260527000002_invitations.sql:31-35` uses `USING (true)`,
  so the public anon key can read every invitation token and email; `supabase/functions/send-email/index.ts`
  has no authorization check, so it is an open relay for the Resend account. Both were verified by reading
  the files, not inferred.
- L4 (2026-12-08) - evidence: every `invitations` read in the application is service-role, and the only
  browser read is the signed-in admin's list already covered by the admin policy. The anonymous SELECT
  policy is therefore vestigial and dropping it breaks nothing in the repository.
- L5 (2026-12-08) - evidence: both `send-email` callers are function-to-function and already send the
  service-role key as bearer; no browser code calls `send-email`. A bearer check is therefore satisfiable
  without breaking password reset, which itself runs without a user session.
- L6 (2026-12-08) - decision: the tasks run one at a time, not in parallel. Concurrent suites against one
  local Supabase stack kill Deno isolates and produce failures that look like spec defects.
- L7 (2026-12-08) - environment: the local stack is running (db, studio, pg_meta, storage, rest, realtime,
  inbucket, auth, kong) but the `supabase_edge_runtime` container is NOT, so any check that calls an edge
  function needs `supabase functions serve` first.
- L8 (2026-12-08) - environment: the work happens on branch `feat/v1-go-live-p0`, cut from `main` at `d07f764`.
- L9 (2026-12-08) - open question, not blocking: the hosted `verify_jwt` setting for `send-email` is not in
  the repository (`supabase/config.toml` has no `[functions]` section), so it is unknown whether the hosted
  gateway already blocks anonymous calls. The in-function check is correct either way.
- L10 (2026-12-08) - evidence: T1 delivered in `00878c0`. RED, before the migration existed, the anon client read 63 invitation rows including tokens and e-mail addresses; GREEN after `supabase db reset` is 2 tests passing. `pg_policy` on `public.invitations` now holds only "Admins have full access to invitations".
- L11 (2026-12-08) - evidence: the local Kong gateway is NOT published on 127.0.0.1:54321 on this machine (a host process holds the port), so the E2E and integration runs use `SUPABASE_TEST_URL=http://127.0.0.1:54325` through a proxy container. This is an environment artifact, not a repository defect.
- L12 (2026-12-08) - correction: the unit-suite baseline on this branch is 148 files / 1375 passed / 3 skipped, one passing test more than S7 records (1374). After T1 it is 149 files / 1377 passed / 3 skipped - exactly the new file's two tests, same three pre-existing skips, nothing that passed before fails now. S7's intent holds; its number was off by one.
- L13 (2026-12-08) - evidence: the repository has six service-role reads of `invitations`, not three (`accept-invite:80` and `:131`, `create-invite:98` and `:125`, `register-user:87` and `:108`). All six are service-role, so the conclusion behind S2 is unchanged.
- L14 (2026-12-08) - evidence: T2 delivered in `d0cba6b`. RED, before the guard, an anonymous POST reached the provider check and answered `500 Resend API key not configured`; the response carried `X-Kong-Upstream-Latency`, so the function produced it, not the gateway. GREEN is `401` with the function's own body.
- L15 (2026-12-08) - evidence: the gateway's 401 is distinguishable from the function's — the gateway answers `{"code","message","msg"}` with an `sb-error-code` header, the function answers `{"error":{"code","message"}}`. The new spec pins the function's body, so a gateway answer cannot fake the fix.
- L16 (2026-12-08) - evidence: fail-closed is proven, not assumed. With `SUPABASE_SERVICE_ROLE_KEY` emptied, even a real service-role bearer is refused with 401.
- L17 (2026-12-08) - evidence: the E2E suite is now 66 passed / 0 failed / 0 skipped across `anon`, `chromium` and `admin` (63 before plus the 3 new tests). The unit suite is unchanged at 149 files / 1377 passed / 3 skipped. S7 holds with the new numbers.
- L18 (2026-12-08) - delivery note: the branch holds two commits and 591 authored changed lines, past the ~400-line review slice. Publishing shape (push, pull request, chained slices) is the user's decision; nothing has been pushed.
- L19 (2026-12-10) - evidence: T3 delivered in `1bdb539` (`scripts/deploy-db.sh` plus `src/__tests__/scripts/deploy-db.test.ts`). The script refuses without the Supabase CLI, without a linked project, and with uncommitted migrations; it lists the pending migrations and then requires the project ref typed at the prompt, or `--yes`. It never calls `db reset`.
- L20 (2026-12-10) - review: native review lineage `review-ac1823af6577f2b7` (high tier, base `05b452a`) returned one CRITICAL reliability finding, `R3-DEPLOY-TOCTOU`: the confirmation was not bound to the project and migration state ultimately pushed. Corrected in `2c18669`: `migrations_fingerprint` and `require_unchanged_since_preview` re-check the project ref, the clean working tree and the committed-migrations tree right before `supabase db push --linked`, on both the interactive and the `--yes` path. Review closed approved; nine WARNING findings remained advisory.
- L21 (2026-12-10) - evidence: `27ffd44` closed those nine warnings — truthful guardrail and `--help` wording (the script never inspects migration SQL), a guard that also refuses git-ignored files under `supabase/migrations`, three hardened tests (explicit `migration list --linked` assertion, a missing confirmation prompt now fails instead of skipping, the child's real exit status read from a status file), and a header line documenting the residual race during `db push`. Review lineage `review-ccc05887bfa2369a` (base `2c18669`) closed approved with two readability advisories.
- L22 (2026-12-10) - evidence: `966cb43` closed those two — the guidance now tells the operator to open and read each listed file under `supabase/migrations` (the preview is only a migration list), and the ignored-file guard reports only ignored `.sql` migrations, so a harmless artifact such as `.DS_Store` no longer blocks a deploy. Review lineage `review-02b9ad2d23e13038` (base `27ffd44`) closed approved with no findings. The script's suite is 14 tests, all passing.
- L23 (2026-12-11) - delivery note: the branch `feat/v1-go-live-p0-2-migration-path` holds 4 commits and 643 authored changed lines since `origin/main`, past the ~400-line review slice. Nothing is pushed and there is no pull request; the publishing shape is the user's decision.
- L24 (2026-12-11) - evidence: T4 delivered in `d866881`. The catalog (categories, equipment, exercises, public_wods, ai_settings, bjj_techniques) now ships in `supabase/migrations/20261208000002_reference_catalog.sql`; `supabase/seed.sql` keeps only the sample workouts. Independent verification (S5, S7): after `supabase db reset --no-seed` the six catalog tables hold the catalog and `workouts`, `auth.users` and `profiles` are empty; baseline and candidate row hashes are identical; re-applying inserts nothing and overwrites nothing; the migration has no update, delete, truncate, drop, alter, create, grant or revoke.
- L25 (2026-12-11) - evidence: hardened in `4027d1c`. Every insert ends in the target-less `on conflict do nothing`, so a row clashing on `name` as well as `id` is skipped instead of aborting the migration. It still never overwrites; existing rows are never refreshed, so a database that already has `ai_settings` or `bjj_techniques` rows keeps its own values.
- L26 (2026-12-11) - caveat: `exercises.category_id` references `categories(id)` (`supabase/migrations/20260406000004_create_exercises.sql:5`), so if production already holds a category with a catalog name but a different id, the category row is skipped and the exercise insert then fails on the foreign key. Admin insert policies exist for `public_wods` and `bjj_techniques` only (`20260407000001_create_public_wods.sql:36-38`, `20260415000002_create_bjj_tables.sql:22-23`). The migration therefore expects a database whose catalog tables are empty; the migration header and `docs/DEPLOYMENT.md` say so.
- L27 (2026-12-11) - evidence: T5 delivered in `c403b5a`.
- L28 (2026-12-11) - environment: the nine RLS integration tests had been skipping because the API proxy container was down. After restarting it they ran: `invitations-rls.integration.test.ts` and `profiles-rls.integration.test.ts` gave 2 files passed, 8 passed, 1 skipped. Unit suite on the candidate: 149 files passed, 2 skipped; 1399 passed, 12 skipped.
- L29 (2026-12-11) - delivery note: the branch `feat/v1-go-live-p0-2-migration-path` holds 8 commits and 3203 authored changed lines since `origin/main`, past the ~400-line review slice. Nothing is pushed and there is no pull request; the publishing shape is the user's decision.
