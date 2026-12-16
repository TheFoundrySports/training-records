# Deployment

Production environment reference and deployment runbook for Training Records.

Every behaviour stated here is traced to a file in this repository. Where the repository cannot
answer a question (hosted-platform behaviour, the hosting target), the document says so under
[Open points](#open-points) instead of asserting it.

The production system has three parts, deployed in this order:

1. **Database** — the migrations under `supabase/migrations`, applied with `scripts/deploy-db.sh`.
2. **Edge Functions** — every function under `supabase/functions`, deployed with `scripts/deploy-functions.sh`,
   plus their secrets.
3. **SPA** — the static build of the React app (`pnpm run build`), served by a static host.

No CI workflow deploys anything: production deployments are manual (`docs/STANDARDS.md`). The only
production-facing workflow, `.github/workflows/function-drift.yml`, compares the deployed functions with the
repository and fails on drift.

---

## Environment variables

Legend for **Prod**: **required** — production is broken or degraded without it; **auto** — provided by the
platform, do not set by hand (see [Open points](#open-points)); **must stay unset**; **n/a** — local
development, tests or CI only.

### SPA (build time, browser-exposed)

Vite inlines `VITE_*` variables into the JavaScript bundle at build time. **Everything listed here is public**:
anyone can read it from the served files. Never put a secret in a `VITE_*` variable.

| Variable | Read at | Prod | Notes |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | `src/lib/supabase.ts:3`, `src/lib/edge-function.ts:92` | **required**, public | Hosted project URL (`https://<project-ref>.supabase.co`). The app throws on load when it is missing (`src/lib/supabase.ts:6-11`). |
| `VITE_SUPABASE_ANON_KEY` | `src/lib/supabase.ts:4`, `src/lib/edge-function.ts:81` | **required**, public | The project's anon / publishable key. Safe to expose only because RLS protects the data. Never use the service-role / secret key here. |
| `import.meta.env.DEV` | `src/features/bjj/position-vocabulary.ts:69` | built-in | Set by Vite itself (`false` in `vite build`); not an operator setting. |

`VITE_SUPABASE_URL` is also read by `vite.config.ts:6` from the shell environment, but only to configure the
**dev-server** proxy (`vite.config.ts:16-24`); it has no effect on the production build.

### Edge Functions (runtime secrets)

Set with `supabase secrets set NAME=value` against the linked project; list the names with `supabase secrets list`.

| Variable | Read at | Prod | Effect when missing / wrong |
| --- | --- | --- | --- |
| `SUPABASE_URL` | every function except `send-email`, e.g. `request-password-reset/index.ts:58` | auto | Functions that check it answer `500 Server configuration error` (`request-password-reset/index.ts:62-65`, `reset-password/index.ts:72-74`, `accept-invite/index.ts:56-58`); the others assume it with `!`. |
| `SUPABASE_SERVICE_ROLE_KEY` | every privileged function, e.g. `request-password-reset/index.ts:59`, `send-email/index.ts:75` | auto, **secret** | `send-email` compares the caller's bearer to this value at runtime and refuses everyone when it is unset (`send-email/index.ts:74-92`, `:109-112`). Its two callers send the same variable as bearer (`create-invite/index.ts:155-160`, `request-password-reset/index.ts:121-126`), so they stay consistent automatically. Never expose it to the browser. |
| `SUPABASE_ANON_KEY` | `public-wods/index.ts:34` | auto | `public-wods` queries with it under RLS. |
| `APP_URL` | `request-password-reset/index.ts:60`, `create-invite/index.ts:141`, `admin-create-user/index.ts:53` | **required** | The public origin of the SPA, e.g. `https://app.example.com`, **without a trailing slash** (the functions append `/reset-password`, `/accept-invite`, `/login`). Missing: `request-password-reset` answers 500 (`:67-70`); `create-invite` falls back to `https://` + `SUPABASE_URL` minus `.supabase.co` (`:141`), which yields a broken invite link; `admin-create-user` falls back to `http://localhost:5173` (`:53`). |
| `RESEND_API_KEY` | `send-email/index.ts:114` | **required**, secret | `send-email` answers `500 Resend API key not configured` (`:115-118`). Consequences: password reset answers `500 Failed to send reset email` (`request-password-reset/index.ts:133-141`); `create-invite` still creates the invitation and returns its URL, with `notification_sent: false` (`create-invite/index.ts:153-183`). The sender is hardcoded as `Training Records <noreply@resend.dev>` (`send-email/index.ts:146`); changing it is a code change. Provisioning the key and verifying a sending domain are operator actions. |
| `OPENAI_API_KEY` | `ai-generate/index.ts:76`, `training-evaluation/index.ts:108`, `bjj-section-ai/index.ts:123,133`, `workout-notes-ai/index.ts:124,134` | **required** for real AI output, secret | Without it every AI function returns a **mock** response instead of failing (`ai-generate/index.ts:78-90`, `training-evaluation/index.ts:154-157`, `bjj-section-ai/index.ts:284-285`, `workout-notes-ai/index.ts:237-238`). Provider: `ai-generate` and `training-evaluation` always call `https://api.openai.com/v1/chat/completions` with `gpt-4o-mini` (`ai-generate/index.ts:108,115`, `training-evaluation/index.ts:185,192`). `bjj-section-ai` and `workout-notes-ai` use the base URL and model of the `ai_settings` row, and only without a row fall back to `https://api.minimax.io/v1` / `MiniMax-M3` (`bjj-section-ai/index.ts:115-143`, `workout-notes-ai/index.ts:116-144`). |
| `ALLOW_TEST_SUPABASE_CLIENT` | `request-password-reset/index.ts:40`, `reset-password/index.ts:51`, `accept-invite/index.ts:35`, `update-user-role/index.ts:54` | **must stay unset** | When it is `true` and a test double is present on `globalThis.__TEST_SUPABASE__`, these functions replace their service-role client with that double. It exists for the Deno unit tests only. Check that it is absent from `supabase secrets list`. |

### Deployment tooling and CI

| Variable | Read at | Prod | Notes |
| --- | --- | --- | --- |
| `SUPABASE_ACCESS_TOKEN` | `scripts/deploy-functions.sh:90` (suggested alternative to `supabase login`); `.github/workflows/function-drift.yml:46,51,83` | operator / CI secret | Supabase personal access token. In the drift workflow it is a repository secret; without it the check is skipped with a warning (`function-drift.yml:51-54`). |
| `SUPABASE_PROJECT_ID` | `.github/workflows/function-drift.yml:47,51,84` | CI secret | Ref of the hosted project, used by the drift check. |

### Local development and tests only (n/a in production)

| Variable | Read at | Purpose |
| --- | --- | --- |
| `CI` | `playwright.config.ts:28-31,131`; `src/__tests__/db/profiles-rls.integration.test.ts:36`, `src/__tests__/db/invitations-rls.integration.test.ts:36`; set in `.github/workflows/a11y.yml` | Test-runner behaviour in CI. |
| `PLAYWRIGHT_PORT` | `playwright.config.ts:5` | Dev-server port for E2E runs (default `5173`). |
| `SUPABASE_TEST_URL`, `SUPABASE_TEST_ANON_KEY`, `SUPABASE_TEST_SERVICE_KEY` | `src/__tests__/db/profiles-rls.integration.test.ts:23-28`, `src/__tests__/db/invitations-rls.integration.test.ts:23-28` | Point the RLS integration tests at a stack (default: local). |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | `e2e/reset.spec.ts:60-72`, `e2e/send-email-auth.spec.ts:52-69` | E2E specs; default to the local stack. |
| `SUPABASE_AUTH_CONTAINER` | `scripts/seed-users.sh:33` | Local auth container name for the demo-user seed. |
| `CONFIRM_RESET` | `scripts/dev.sh:191` | Confirms `./scripts/dev.sh reset`. |
| `OPENAI_API_KEY` (Studio) | `supabase/config.toml:95` | Local Supabase Studio AI only; unrelated to the functions' key. |

> Not inspected: the tracked `.env.example` template. This document was written without opening any `.env*`
> file; the reference above is built from the code that reads the variables.

---

## Runbook

### 1. Prerequisites

- Supabase CLI installed — both scripts refuse to run without it (`scripts/deploy-db.sh` `require_cli`,
  `scripts/deploy-functions.sh` `require_cli`). CI pins version `2.102.0` (`.github/workflows/ci.yml`).
- Authenticated CLI: `supabase login`, or `SUPABASE_ACCESS_TOKEN` exported. `deploy-functions.sh` checks this with
  `supabase projects list` before deploying.
- Node.js and pnpm for the SPA build (see `README.md` → Prerequisites).
- A clean git checkout of the commit you are releasing. `deploy-db.sh` refuses to run with uncommitted
  migrations (see below).
- The production values at hand: project ref, `APP_URL`, `RESEND_API_KEY`, `OPENAI_API_KEY`, the anon / publishable key.
- Operator actions outside this repository (not automated, not verifiable here): choose the static host,
  set the Auth Site URL and redirect URLs in the Supabase Dashboard so they allow `APP_URL` (the local values
  live in `supabase/config.toml:150-156` and do not apply to the hosted project), verify the Resend sending
  domain, configure SMTP, and confirm you have a database backup you can restore.

### 2. Link the project

```bash
supabase link --project-ref <your-project-ref>
```

This writes `supabase/.temp/project-ref` (git-ignored, `.gitignore:69`). **Both deploy scripts target whatever
project this file names**; neither accepts a `--project-ref` argument. Check it before every deploy:

```bash
./scripts/deploy-functions.sh --dry-run   # prints "Target project: <ref> (linked)" and deploys nothing
```

### 3. Apply the migrations — `scripts/deploy-db.sh`

```bash
./scripts/deploy-db.sh
```

What the script does, in order:

1. Refuses to run when the Supabase CLI is missing, when no project is linked (`supabase/.temp/project-ref`
   missing or empty) or when `supabase/migrations` does not exist.
2. Refuses to run when `supabase/migrations` has **uncommitted changes** (`git status --porcelain`) or
   **git-ignored `.sql` migrations** (the CLI would apply them although they are not in the repository).
3. Records a fingerprint of the committed migrations (`git rev-parse HEAD:supabase/migrations`).
4. Prints the target project ref and runs `supabase migration list --linked` as the preview of what is pending.
5. Asks you to **type the project ref** to confirm. Any other answer aborts. When stdin is not a terminal it
   refuses unless `--yes` was given; `--yes` skips the prompt and is also passed to `supabase db push`.
6. Right before pushing, re-checks that the linked project ref and the committed migrations are the same as at
   the preview, and re-runs the uncommitted / ignored checks; any change aborts with nothing applied.
7. Runs `supabase db push --linked`.

What it does **not** do:

- **It never inspects the migration SQL.** The preview only lists file names. A destructive statement
  (`DROP`, `TRUNCATE`, `DELETE`, a column type change) will run against production data. Before typing the
  project ref, **open and read every listed file under `supabase/migrations`**.
- It does not lock: a migration changed while `supabase db push` itself is running is still applied
  (documented residual race in the script header).
- It passes no seed option, so `supabase/seed.sql` ("Seed data for local development only") is not part of
  this path. The demo users from `scripts/seed-users.sh` never reach production. The reference catalog
  (categories, equipment, exercises, public WODs, `ai_settings`, BJJ techniques) ships in the migration
  `supabase/migrations/20261208000002_reference_catalog.sql`, so it reaches production through this path.
- It never overwrites existing catalog rows: every catalog insert skips a row that clashes on `id` or `name`,
  so a database that already has `ai_settings` or `bjj_techniques` rows keeps its own values. Before the first
  push, confirm that the catalog tables (`categories`, `equipment`, `exercises`, `public_wods`, `ai_settings`,
  `bjj_techniques`) are empty, or accept that clashing rows are skipped. An admin can have written to
  `public_wods` and `bjj_techniques` (they have admin insert policies). A skipped category with a catalog name
  but a different id makes the dependent exercise insert fail on the foreign key.
- It takes no backup.

Exit codes: `0` applied, `1` refused or failed, `2` unknown argument.

### 4. Set the function secrets

```bash
supabase secrets set APP_URL=https://<your-app-origin>
supabase secrets set RESEND_API_KEY=YOUR_RESEND_API_KEY
supabase secrets set OPENAI_API_KEY=YOUR_OPENAI_API_KEY
supabase secrets list
```

Values typed on the command line end up in your shell history; clear it or use your shell's
no-history mechanism. In `supabase secrets list`, confirm that `ALLOW_TEST_SUPABASE_CLIENT` is **absent**.

### 5. Deploy the Edge Functions — `scripts/deploy-functions.sh`

```bash
./scripts/deploy-functions.sh --dry-run   # list the functions and the target, deploy nothing
./scripts/deploy-functions.sh
```

What the script does:

- Deploys every directory under `supabase/functions` that contains an `index.ts`, skipping directories that start
  with `_` (shared code), one `supabase functions deploy <name>` per function.
- Refuses to run when the CLI is missing, not authenticated (`supabase projects list` fails) or no project is linked.
- **Asks for no confirmation**: without `--dry-run` it deploys immediately to the linked project. Run the
  dry run first and read the `Target project` line.
- Continues past a failed function, then exits `1` with "one or more functions failed to deploy". Re-run after
  fixing the cause; deploying a function again replaces it.
- **Does not remove** functions that are deployed but no longer in the repository: delete those with
  `supabase functions delete <name>`. The Function Drift workflow reports both missing and stale deployments.
- Does not set secrets (step 4) and does not touch the database.

### 6. Build and serve the SPA

```bash
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co \
VITE_SUPABASE_ANON_KEY=<your-anon-or-publishable-key> \
pnpm run build
```

`pnpm run build` runs the type check and `vite build` (`package.json`); serve the generated static files with
your host. Requirements for the host:

- **Build-time values.** `VITE_*` values are baked into the bundle; changing them requires a rebuild. Vite also
  loads `.env*` files from the checkout when building, so build from a checkout whose local env files do not
  point at a development stack.
- **SPA fallback.** The app uses `createBrowserRouter` (`src/app/router.tsx:30`), so every unknown path must
  serve `index.html` (deep links such as `/reset-password?token=…` and `/accept-invite?token=…` come from emails).
- **`/api/v1/*` routing.** `src/lib/api.ts:3` calls the relative path `/api/v1`, used by the exercises and public-WOD
  hooks (`src/features/exercises/hooks/useExercises.ts`, `useExerciseMutations.ts`,
  `src/features/public-wods/hooks/usePublicWods.ts`). In development the Vite dev server proxies it to
  `<VITE_SUPABASE_URL>/functions/v1` (`vite.config.ts:16-24`); that proxy does **not** exist in a static build.
  The production host must rewrite/proxy `/api/v1/*` to `https://<your-project-ref>.supabase.co/functions/v1/*`,
  forwarding the `Authorization` header, or the exercise library and public WODs fail. All other function calls go
  directly to `VITE_SUPABASE_URL` and need no proxy.
- `pnpm run preview` (`vite preview`) is for checking a build locally, not a production server.

The hosting target itself is an open decision (see [Open points](#open-points)).

### 7. Verify after deploying

- [ ] `supabase migration list --linked` shows no pending migration.
- [ ] Function Drift workflow is green, or `./scripts/deploy-functions.sh --dry-run` list matches `supabase functions list`.
- [ ] `supabase secrets list` contains `APP_URL`, `RESEND_API_KEY`, `OPENAI_API_KEY`, and **not** `ALLOW_TEST_SUPABASE_CLIENT`.
- [ ] The served bundle contains no secret: search the built files for the service-role / secret key value and
      for `sb_secret_` — expect no match.
- [ ] Anonymous read of invitations returns zero rows:
      `curl -s "https://<ref>.supabase.co/rest/v1/invitations?select=id" -H "apikey: <anon-key>"` → `[]`
      (policy dropped by `supabase/migrations/20261208000001_invitations_drop_public_select.sql`).
- [ ] An unauthenticated POST to `send-email` is refused (it requires the service-role bearer,
      `send-email/index.ts:109-112`).
- [ ] A deep link (e.g. `https://<app>/workouts`) loads the app after a full page reload (SPA fallback).
- [ ] Sign in works; the exercise library and public WODs load (proves the `/api/v1` routing).
- [ ] The reference catalog exists (exercises, public WODs, BJJ techniques are listed).
- [ ] Password reset to a real mailbox delivers an email whose link starts with `APP_URL/reset-password`.
- [ ] Creating an invitation returns `notification_sent: true` and the email arrives.
- [ ] An AI feature returns real output, not the mock (for example the training evaluation does not start with
      `Mock evaluation:`, `training-evaluation/index.ts:157`).

### 8. When a migration fails halfway

What the repository offers — and what it does not:

- `deploy-db.sh` stops with `ERROR: failed to apply the migrations to <ref>` and exit code `1`. It does not retry.
- There are **no down migrations** and **no rollback command** in this repository; the migration files contain
  no explicit `BEGIN` / `COMMIT`. Whether the CLI wraps each file in a transaction is Supabase CLI behaviour that
  this repository does not document or test — do not assume a partial file was rolled back.
- No backup is taken by the tooling.

What to do:

1. Do not re-run the script blindly.
2. Run `supabase migration list --linked` to see which migrations are recorded as applied and which are still pending.
3. Inspect the production schema/data affected by the failing file (Dashboard or SQL) to learn what actually ran.
4. Fix forward: correct the failing migration if it is **not** recorded as applied, or add a new migration that
   repairs the state; commit it, then run `./scripts/deploy-db.sh` again and read the new preview.
5. If data was lost, restore from the backup confirmed in the prerequisites. Restore procedures depend on the
   hosted plan and are not covered by this repository.

Do not deploy functions or the SPA that depend on a schema that failed to apply.

---

## Open points

Not verifiable from this repository; confirm against the hosted project or the Supabase documentation:

- That hosted Edge Functions receive `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`
  automatically. The repository only documents this for the **local** runtime (`.github/workflows/ci.yml`, comment
  on the serve steps). Check `supabase secrets list` after linking.
- Whether the hosted gateway accepts the `/api/v1` requests from `src/lib/api.ts`, which send `Authorization` but
  no `apikey` header, and whether it accepts a non-JWT publishable key as bearer for calls made without a session.
  `supabase/config.toml` sets no per-function `verify_jwt`.
- Whether secrets set after a function deploy take effect without redeploying.
- The hosting target, its SPA fallback and its `/api/v1` rewrite syntax.
- Backup and point-in-time-restore availability on the hosted plan.
