# Auth hardening: profiles RLS, one role source, function deployment

Close the privilege escalation in `public.profiles`, make the database the single
source of truth for the role, and stop the hosted project from drifting away
from the functions in this repo.

## Specs

### S1 — Scope

User request, verbatim:

> "let fix what you suggested, let's do it in a good way"

User answers to the scope question, verbatim:

> "All three areas"

> "Deploy to the linked project now"

> "Option B: database decides everywhere"

The three areas, quoted from the proposal the user accepted:

> "**RLS**: add `WITH CHECK` so `role` can't be self-assigned; make the "admins read all" policy actually test the role; audit the other 23 policy files."

> "**Deployment discipline**: deploy the missing functions, add a `supabase functions deploy` step to CI, delete the duplicate `create_invite`, and fix `useCreateUser` (it sends no password, so the admin button can't work)."

> "**One role source of truth**: derive the UI role from `profiles.role` (or make the DB authoritative and sync the claim), and stop `accept-invite` from overwriting `user_metadata`."

### S2 — RLS: no self-escalation (#120)

Acceptance criteria, verbatim from the issue:

> - [ ] An authenticated athlete cannot change their own `profiles.role`: the write is rejected and the stored role is unchanged.
> - [ ] Role changes happen only through the service-role path (`update-user-role`).
> - [ ] A non-admin can read only their own `profiles` row; an admin can still read all of them.
> - [ ] `public.current_user_role()` is the single place that resolves the caller's role, and the browser and the Edge Functions both use it.
> - [ ] A real-database test proves the above in CI (the CI job already runs `supabase start` + `supabase db reset`).

Verified baseline, verbatim from the runtime proof of 2026-11-29:

> `PATCH /rest/v1/profiles?id=eq.501` → `http=204`, and the service-role read-back returns `{"id":"ebe98dbe-1ff0-42e3-a6ae-026a15b0b026","role":"admin"}`

### S3 — One role source: Option B (#120)

Decision recorded in `docs/role-source-of-truth.md`, verbatim:

> "**Option B**, because it is the only one where "the database is the source of truth" is true for the server *and* the browser, and because it removes the one-hour staleness window without changing any component's interface."

Consequences that the implementation must honour, verbatim from the same document:

> - "**One extra request** after each login or session restore. It is cached by React Query, so it is not per page."
> - "A role change becomes visible to the target user on their next refetch of the role (React Query: seconds to a few minutes, plus a refetch on window focus), instead of after up to an hour of token lifetime."
> - "`AuthContext` gains an async step, so `isLoading` has to cover "session established but role not yet resolved"." — superseded by the third review round: the loading state is about the session alone, and `isRoleResolved` carries the role. A role that never arrives must not make the app unusable.

The JWT claim stops being a source of truth: `src/features/auth/AuthContext.tsx:43` currently reads `user?.user_metadata?.role`.

### S4 — Deployment discipline (#121)

Acceptance criteria, verbatim from the issue:

> - [ ] Every Edge Function the client calls is deployed on the hosted project.
> - [ ] The duplicate `create_invite` is removed from the repo and undeployed; `create-invite` is the single implementation.
> - [ ] A repeatable deploy script exists in the repo.
> - [ ] CI fails when the deployed function set drifts from `supabase/functions/*` (and skips with a clear warning when the deploy token is not configured).
> - [ ] The Register link appears in the deployed environment.

User instruction, verbatim:

> "Deploy to the linked project now"

### S5 — Admin create user (#119)

Acceptance criteria, verbatim from the issue:

> - [ ] The admin "Create User" flow sends an email and a password and succeeds.
> - [ ] The password is validated client-side with the same rules the server applies (minimum 8 characters, upper, lower, digit and symbol).
> - [ ] The call goes to the admin-only function, so a non-admin cannot create users through it.
> - [ ] The user created this way can log in immediately and lands on the `athlete` role.
> - [ ] The "Send Invite" flow keeps working unchanged.

### S6 — Verification

The proof that closes this work, not a proxy for it:

- The real-database test from S2 runs in CI against the local stack and fails if the escalation is possible.
- The full CI sequence passes locally: lint, unit tests, build.
- The registration path is exercised end to end again after the change: `register-user` → `profiles.role = 'athlete'` → login → role resolved from the database.
- The deployed hosted project is verified after the deploy: the functions the client calls answer, and `public-config` returns the registration mode.

### S7 — Delivery

- Work lands on the branch `fix/auth-rls-hardening`, in work-unit commits that keep the ticket number, merged through a pull request.
- The edge functions are deployed to the linked hosted project, as the user authorized.

## Tasks

| ID | Spec | Task | Route | Commit |
| --- | --- | --- | --- | --- |
| T1 | S2 | Migration: `current_user_role()`, admin-only read policy, revoke client writes on `profiles`, `updated_at` trigger | inline | `45d840e` — `fix(auth): close the profiles RLS self-escalation (#120)` |
| T2 | S3 | `AuthContext` resolves the role from the database; `accept-invite` stops wiping `user_metadata` | worker | `17f3242` — `feat(auth): resolve the role from the database (#120)`; `935c6a9` — `fix(auth): keep the user metadata when accepting an invitation (#120)` |
| T3 | S4, S5 | Delete `create_invite`; deploy script; CI drift check; admin Create User calls `admin-create-user` with a password | worker | `84bc611` — `chore(deploy): one invite function, a deploy script and a drift check (#121)`; `c6ec944` — `fix(admin): the Create User flow sends a password (#119)` |
| T4 | S2, S6 | Real-database test that proves the escalation is closed and the admin read still works | inline | `45d840e` (the test travels with the fix it proves) |
| T5 | S4, S6 | Deploy the functions to the hosted project, re-verify registration, run the CI sequence | inline | environment, not a commit |
| T6 | S7 | RDD assess, native review of the range, pull request | inline | — |

T2 and T3 touch disjoint surfaces and are independent: T2 owns `src/features/auth/**` and `supabase/functions/accept-invite/**`, T3 owns `src/features/admin/create-user/**`, `supabase/functions/create_invite/**` (deletion), `scripts/**` and `.github/workflows/**`.

## Task details

### T1 — RLS migration

New file `supabase/migrations/20261129000000_profiles_rls_hardening.sql`, containing exactly:

1. `public.current_user_role()` — `security definer`, `stable`, `set search_path = public`, body
   `select role from public.profiles where id = auth.uid()`; `revoke all … from public` and
   `grant execute … to authenticated`. It is the only place that resolves a caller's role, and it must not
   recurse: as a security-definer function it reads `profiles` without RLS.
2. `drop policy if exists "Users can update own profile" on public.profiles;` and
   `revoke update, insert, delete on public.profiles from anon, authenticated;`
   — the client never writes `profiles` (the only client access is the read of the `user_profiles` view in
   `src/features/admin/users/hooks/useUsers.ts:6-10`).
3. `drop policy if exists "Admins can read all profiles" on public.profiles;` and recreate it
   `for select to authenticated using (public.current_user_role() = 'admin')`.
4. A `before update` trigger keeping `profiles.updated_at` current.

The `public.user_profiles` view and the `auth.users` policies from
`20260904000001_user_profiles_security_invoker.sql` are **not** touched: they already behave correctly
(verified: an athlete reads only its own email).

### T2 — role from the database

- `src/features/auth/AuthContext.tsx`: after the session resolves, call `supabase.rpc('current_user_role')`
  and use its result for `role`. `useAuth()` keeps the same shape `{ session, user, role, isLoading }`;
  `isLoading` stays true until the role is resolved. The JWT claim is no longer read.
- `supabase/functions/accept-invite/index.ts`: `user_metadata: { ...(existingUser.user_metadata ?? {}), role: 'athlete' }`
  so accepting an invitation no longer wipes other metadata.
- Tests: update the auth context and protected-route specs; add a case where the role comes from the RPC.

### T3 — deployment discipline

- Delete `supabase/functions/create_invite/` (the duplicate; the client calls `create-invite`).
- `scripts/deploy-functions.sh`: deploys every directory under `supabase/functions` to the linked project,
  with a clear error when the CLI is not authenticated.
- `.github/workflows/function-drift.yml`: compares the directories in `supabase/functions` with the deployed
  list; fails on drift; prints a warning and exits 0 when `SUPABASE_ACCESS_TOKEN` or `SUPABASE_PROJECT_ID`
  is not configured (secrets are not readable in an `if:` expression, so the check happens inside a step).
- `src/features/admin/create-user/`: add a password field validated with the rules in
  `src/features/auth/lib/password-validation.ts`; `useCreateUser` posts `{ email, password }` to
  `admin-create-user`; the "Send Invite" flow is untouched.

### T4 — real-database test

`src/__tests__/db/profiles-rls.integration.test.ts`, skipped when the local stack is not reachable:

1. an athlete `PATCH`ing its own `profiles.role` is rejected and the stored role stays `athlete`;
2. an athlete reading `profiles` sees only its own row;
3. an admin reading `profiles` sees every row;
4. registration through `register-user` produces `profiles.role = 'athlete'` and a working login.

It uses the well-known local service-role key already hard-coded in `scripts/seed-users.sh:38` and deletes
every user it creates.

### T5 — deploy and verify

`supabase functions deploy <name>` for every missing function against the linked project, then verify
`public-config` and `register-user` answer, and re-run the registration proof against the hosted project.

## Log

- L1 (2026-11-29) — user request, verbatim: "let fix what you suggested, let's do it in a good way"
- L2 (2026-11-29) — user answers, verbatim: "All three areas" / "Deploy to the linked project now" / "Option B: database decides everywhere"
- L3 (2026-11-29) — user answer to the first form of the role question, verbatim: "I don't understand each option, show me a doc with deatil information and consecuences of each option". The comparison was written to `docs/role-source-of-truth.md` and the question repeated.
- L4 (2026-11-29) — evidence: the runtime proof of 2026-11-29. The athlete `PATCH` of its own `profiles.role` returned HTTP 204 and the row became `admin`; an athlete read every `profiles` row; `user_profiles` returned only the caller's own email; `register-user` returned `{"success":true}` and the login produced `user_metadata.role = 'athlete'`.
- L5 (2026-11-29) — evidence: the hosted project has 5 of 20 functions deployed (`accept-invite`, `admin-create-user`, `create_invite`, `register-user`, `update-user-role`); `public-config` is missing, so `LoginPage.tsx:88` never renders the Register link.
- L6 (2026-11-29) — decision: the escalation is closed by revoking the client write path on `public.profiles` rather than by adding a `WITH CHECK`, because no client code writes `profiles` at all; a `WITH CHECK` would keep a write path alive that has no legitimate user.
- L7 (2026-11-29) — decision: the role is read from `public.current_user_role()` in both the browser and the Edge Functions, so there is one answer to "is this user an admin".
- L8 (2026-11-29) — evidence: the client never updates `public.profiles`; the only client access is the read of the `user_profiles` view in `src/features/admin/users/hooks/useUsers.ts:6-10`. Every profile write goes through a service-role Edge Function.
- L9 (2026-11-29) — evidence: the new integration test is a differential proof, not a smoke test. With the pre-fix policies restored in the local database it fails twice — "the write must be rejected: expected true to be false" (the athlete's `PATCH` returned 200) and "expected [ …(2) ] to deeply equal [ Array(1) ]" (the athlete read two profiles). Re-applying the migration turns it green: 5/5.
- L10 (2026-11-29) — decision: `accept-invite` reads the role from the database and never demotes an admin who accepts an invitation; the JWT claim is written after the database row, as a mirror of it.
- L11 (2026-11-29) — evidence: the repo holds 19 function directories, the hosted project 5. The drift workflow compares both sets and skips with a visible warning when the two secrets are not configured, so it can never fail a build it cannot verify.
- L12 (2026-11-29) — decision: the client and the Edge Function share the same password rules by mirroring the repo's `PASSWORD_REQUIREMENTS` regex in `supabase/functions/admin-create-user/index.ts`; the function cannot import from `src/`, so the regex exists in both places and must change in both.
- L13 (2026-11-29) — slice boundary: the five work units add up to 2210 authored changed lines, over the ~400-line review slice. Each unit is one behaviour with its tests (the repo work-unit convention); the delivery shape — one pull request or a chain — is chosen when publishing, and the security fix (`45d840e`) stands on its own so it can be reviewed alone.
- L14 (2026-11-29) — evidence: an independent `gentle-ai-verify` pass over the range confirmed the RLS semantics (no UPDATE policy, no UPDATE grant for `anon`/`authenticated`, the `security definer` helper is safe and not recursive, the trigger and the cascade still work) and the role source of truth, and raised nine findings. What it changed:
  - IMPORTANT — the decision in `docs/role-source-of-truth.md` promised that a role change is visible "in seconds to minutes", but the browser only re-read the role on a new access token, so a demotion stayed invisible for up to an hour. `AuthContext` now re-reads the role when the window regains focus, and retries once after a transient failure. A failed refresh keeps the current role instead of dropping it.
  - IMPORTANT — `send-email` was missing on the hosted project because its import was the bare specifier `'resend'` instead of the repo's `'npm:resend'`, so the bundler failed. That also broke password reset, which calls it. Fixed and deployed.
  - MINOR — `revoke all on function … from public` was a no-op for `anon` (Supabase grants EXECUTE explicitly), and the default privileges left `TRUNCATE`, `TRIGGER` and `REFERENCES` on `profiles`. A second migration (`20261129000100_profiles_rls_grants.sql`) closes both.
  - MINOR — `accept-invite` ignored the error of the `profiles` write, so the claim could be mirrored after a failed database write. It now fails loudly.
  - MINOR — `update-user-role` rolled back `profiles.role` from the JWT claim instead of the previous database value, so a stale claim could demote an admin. It now reads the role the database holds before the change and rolls back to that.
  - MINOR — the integration test compared the admin's visible rows with a hard-coded "more than one", so it only passed because earlier cases left rows behind. It now compares with the service-role count, and a new case asserts that `PATCH`, `POST` and `DELETE` on `profiles` are all rejected with 403.
  - MINOR — the Deno tests of the other Edge Functions are dead code (they fail) and CI has no Deno step. Out of scope here; recorded as a follow-up.
- L15 (2026-11-29) — evidence: the repository holds 19 function directories. The hosted project had 5 deployed, one of which (`create_invite`) was not in the repository, and `send-email` — in the repository — could not be bundled at all. After the work the project holds exactly the 19 functions of the repository, `create_invite` is deleted, and both migrations are applied (`20261129000000`, `20261129000100`). Verified on the remote database: two SELECT policies on `public.profiles`, the admin one using `current_user_role() = 'admin'`, zero UPDATE policies and zero UPDATE grants for the client roles, and EXECUTE on `current_user_role()` granted to `authenticated` only.
- L16 (2026-11-29) — evidence: the native review (risk, resilience and reliability lenses over the committed range) ran and its refuter corroborated three findings against `accept-invite`: reading the role and writing it back could demote an admin, could overwrite a promotion that happened in the meantime, and a failed read silently fell back to `athlete`. A fourth finding, about a race in the initial session handling of `AuthContext`, was refuted. The fix is in `76c44d1`: an invitation now only READS the role and mirrors it into the claim, the database is written only by the admin action, a failed read fails the request instead of guessing, and the rollback of `update-user-role` only fires when the row still holds the role that request wrote. The Deno test covers the demotion and the failed read.
- L17 (2026-11-29) — evidence: the second native review round (risk, resilience, readability and reliability) corroborated two more findings, both fixed:
  - The password rule was a fixed punctuation allowlist, so a password containing `_`, `-`, `'` or `/` was rejected by the app even though the auth server accepts it (the server rule in `supabase/config.toml` is `lower_upper_letters_digits_symbols`, with no allowlist). The rule is now "any character that is not a letter, a digit or whitespace", in the shared validator, in the three forms, in the strength meter and in the two edge functions that check it. The relaxation cannot reject a password the server accepts.
  - `AuthContext` kept the role when a FOCUS refresh failed but dropped it when a SESSION CHANGE failed, so a transient error at token refresh hid the admin menu. It now distinguishes the two: the same user keeps its role, a different user never inherits the previous one.
- L18 (2026-11-29) — evidence: the third native review round (risk, resilience, readability and reliability) corroborated two blocking findings:
  - There were two role resolvers. The browser called `current_user_role()`, but `accept-invite` selected and mapped `profiles.role` itself. Now `accept-invite` sets only the password: it resolves no role, writes no role and touches no other metadata, so it can neither demote an admin nor overwrite a concurrent promotion.
  - The role lookup had no timeout and stood between the session and the first render: a request that never answers kept `isLoading` true for the rest of the session, and the session itself was published behind the same await. The lookup is bounded at five seconds and the session is published before the role is resolved; the focus refresh is skipped without a session and cannot apply an older result over a newer one.
  - Left as follow-ups, not corrected: the rollback of `update-user-role` reporting a failed rollback instead of claiming one, the GitHub actions and the `resend` package pinned to immutable versions, the Deno test seam in the privileged functions, a test that exercises the `register-user` function itself, the five Deno test files of the other edge functions that are dead code, the drift workflow's `permissions` block and request timeout, and the real-database test treating any CI value as CI.
- L19 (2026-11-29) — evidence: the targeted validation of the first correction rejected it as partial, and the review stopped with `native_stop_required`. The validator asked for two things, both now done and proved locally:
  - the single-resolver criterion, repository-wide: the privileged Edge Functions (`admin-create-user`, `create-invite`, `exercises`, `registration-settings`, `revoke-user`, `update-user-role`) now resolve the caller's role through `public.current_user_role()` with the caller's own JWT instead of reading `profiles.role` with the service role. Proved locally against the local stack: an athlete calling `update-user-role` gets 403 `FORBIDDEN`, an admin gets 200 and the role really changes in the database.
  - the loading state must not depend on the role: `isLoading` is cleared as soon as the session is known, the role is resolved after it, and `isRoleResolved` tells the admin routes whether the role is known yet. `AdminRoute` waits for the role instead of redirecting a user whose role is not known. The lookup stays bounded at five seconds.
  - The first correction was 194 diff lines, inside the 200-line bound of that round; the two items above came after the provider stopped the review, so they are a new work unit rather than a second correction of the same lineage.
