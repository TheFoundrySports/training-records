# Training Records

A workout tracking web app for athletes — log CrossFit/functional workouts and BJJ sessions, browse your training calendar, generate workouts with AI, and import Garmin activity data.

---

## Table of Contents

- [Tech Stack](#tech-stack)
- [Features](#features)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Local Setup](#local-setup)
- [Seed Data](#seed-data)
- [Scripts](#scripts)
- [E2E Tests](#e2e-tests)
- [AI Integration](#ai-integration)
- [User Roles](#user-roles)
- [Database](#database)
- [Deployment](#deployment)
- [Commit Convention](#commit-convention)

---

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| UI | React | 19.x |
| Language | TypeScript | 5.9.x |
| Build | Vite | 8.x |
| Styling | Tailwind CSS v4 + shadcn/ui | 4.x |
| Routing | React Router | 7.x |
| Server state | TanStack Query | 5.x |
| Forms | React Hook Form + Zod | 7.x + 4.x |
| Auth / Backend | Supabase (Auth + PostgreSQL + Edge Functions) | 2.x |
| Unit testing | Vitest + React Testing Library | 4.x |
| E2E testing | Playwright | 1.59.x |

---

## Features

### Workouts
- **Workout list** (`/workouts`) — browse all logged workouts with type badges and date
- **Workout detail** (`/workouts/:id`) — view full workout, movements, notes, RPE, Garmin data
- **CrossFit / Functional workout form** (`/workouts/new/crossfit`) — structured form with movement field arrays, WOD format selector, RPE, and notes
- **Workout type picker** (`/workouts/new`) — choose between CrossFit/Functional or BJJ before creating
- **Edit workout** (`/workouts/:id/edit`) — full edit of existing workouts

### BJJ
- **BJJ workout form** (`/bjj/new`) — multi-section editor; each section has goal, description, duration, and technique multi-select
- **AI section enhancement** — click "Enhance with AI" on any section to get a refined description and matched techniques; preview the result before applying
- **Technique search** — combobox with debounced search over the technique catalog; opens on focus

### AI
- **AI workout generator** (`/ai`) — free-text prompt → AI generates a structured workout proposal → prefill into the workout form
- **BJJ section AI** — enhances section descriptions and suggests relevant techniques from the catalog

### Calendar
- **Monthly calendar** (`/calendar`) — visual overview of all workouts by day; navigate by month

### Exercises
- **Exercise library** (`/exercises`) — browse and manage the exercise catalog
- **Create / Edit exercise** (`/exercises/new`, `/exercises/:id/edit`) — form with name, description, category, and equipment

### Garmin (embedded)
- **FIT file import** — import Garmin activity data linked to a workout
- **Training evaluation** — AI-generated evaluation card based on Garmin HR/pace data
- **Adaptation warning** — detects overtraining signals from recent activity data
- **HR zone bar** — visualises heart rate zone distribution per activity

### Admin
- **BJJ technique catalog** (`/admin/bjj-techniques`) — manage the technique library (admin only)
- **AI settings** (`/admin/ai-settings`) — configure the AI provider: name, base URL, and model (admin only); see [AI Integration](#ai-integration)

---

## Project Structure

```
src/
├── app/                        # Router, AppShell, providers
├── components/
│   └── ui/                     # shadcn/ui component copies
├── features/
│   ├── admin/
│   │   ├── ai-settings/        # AI provider config page + hook
│   │   └── bjj-techniques/     # BJJ technique catalog CRUD
│   ├── ai/                     # AI workout generation chat page
│   ├── auth/                   # Login, AuthContext, ProtectedRoute, AdminRoute
│   ├── bjj/                    # BJJ workout form, section editor, technique search, AI preview
│   ├── calendar/               # Monthly calendar view, hooks, utils
│   ├── exercises/              # Exercise library CRUD
│   ├── garmin/                 # FIT import, training evaluation, HR zones
│   ├── public-wods/            # Public WOD library hooks
│   └── workouts/               # CrossFit/functional workout CRUD, format registry
├── lib/
│   ├── api.ts                  # Fetch wrapper with Bearer auth
│   ├── queryClient.ts
│   └── supabase.ts
└── types/                      # Shared TypeScript types

supabase/
├── functions/                  # Deno Edge Functions
│   ├── ai-generate/            # Workout generation from free-text prompt
│   ├── bjj-section-ai/         # BJJ section enhancement + technique matching
│   ├── exercises/              # Exercise CRUD
│   ├── garmin-import/          # Garmin FIT file processing
│   ├── public-wods/            # Public WOD library
│   ├── training-evaluation/    # Garmin-based training evaluation
│   └── workouts/               # Workout CRUD
├── migrations/                 # Ordered SQL migrations
└── seed.sql                    # Reference + sample data
```

---

## Prerequisites

- Node.js LTS (v24 — see `.nvmrc`)
- pnpm 9+ (`corepack enable` or `npm i -g pnpm`)
- [Supabase CLI](https://supabase.com/docs/guides/cli) — `brew install supabase/tap/supabase`
- Docker (required by Supabase local dev stack)

---

## Local Setup

### Initial setup (first time only)

```bash
# 1. Install dependencies (pnpm is the project's packageManager — see package.json)
pnpm install

# 2. Configure environment variables
cp .env.example .env
# Defaults already point to the local Supabase instance (127.0.0.1:54321)

# 3. Bring up the full dev stack (Supabase + Edge Functions + Vite, all in background)
./scripts/dev.sh start
# On first run this also applies migrations (via supabase start), seeds reference
# data (via supabase/seed.sql), and creates the three test users via
# scripts/seed-users.sh. Idempotent on subsequent runs.

# 4. Open the app
open http://localhost:5173
```

### Daily workflow

`scripts/dev.sh` orchestrates the three services so you don't need three terminals:

| Command                                                   | What it does                                                  |
|-----------------------------------------------------------|---------------------------------------------------------------|
| `./scripts/dev.sh start`                                  | Bring up Supabase + Edge Functions + Vite in the background   |
| `./scripts/dev.sh status`                                 | Show what's running and which ports are listening             |
| `./scripts/dev.sh logs [vite\|functions\|supabase\|seed\|all]` | Tail the logs in `.dev-state/logs/`                        |
| `./scripts/dev.sh stop`                                   | Stop Vite + functions (Supabase data persists)                |
| `./scripts/dev.sh reset`                                  | Tear down everything, including Supabase volumes (data wiped) |

The script is idempotent: `start` is a no-op for anything already running, and
seeds users only when `auth.users` is empty. State lives in `.dev-state/` at the
repo root (gitignored).

### Manual fallback (no script)

If you'd rather run the pieces yourself, use three terminals:

**Terminal 1 — Supabase Edge Functions:**
```bash
supabase functions serve
```

**Terminal 2 — Vite dev server:**
```bash
pnpm dev
```

**Terminal 3 (optional) — Engram Cloud (persistent memory across team):**
```bash
cd infra/engram-cloud
docker compose up
```

> `supabase functions serve` and `pnpm dev` must run concurrently.
> Vite proxies `/api/v1/*` → `http://127.0.0.1:54321/functions/v1/*`.

### Supabase data lifecycle

| Command                    | What happens to DB data                                          |
|----------------------------|------------------------------------------------------------------|
| `supabase start`           | Creates Docker volumes on first run, then reuses them            |
| `supabase stop`            | Stops containers, volumes kept                                   |
| `supabase db reset`        | Drops + recreates DB, reapplies migrations, runs `seed.sql`     |
| `supabase db push --local` | Applies new migrations without dropping data                     |
| `./scripts/dev.sh reset`   | Equivalent to `supabase stop --no-backup` + wipe of `.dev-state/`|

After any `db reset`, re-run `bash scripts/seed-users.sh` to recreate the test
users.

---

## Seed Data

`supabase db reset` applies all migrations and runs `supabase/seed.sql`, which inserts:

- **Reference data** — 4 workout categories, 6 equipment items, ~30 exercises
- **Public WODs** — 37 benchmark and hero WODs (Murph, Fran, Cindy, DT, etc.)
- **BJJ techniques** — ~35 techniques across takedowns, guard passes, guards, submissions, and escapes
- **Sample workouts** — a few logged workouts for the seeded athletes

`scripts/seed-users.sh` creates three test users (run after `supabase db reset`):

| Email | Password | Role |
|-------|----------|------|
| `athlete1@example.com` | `Password123!` | athlete |
| `athlete2@example.com` | `Password123!` | athlete |
| `admin@example.com` | `Password123!` | admin |

> The script uses `docker exec` directly into the GoTrue container — it works with Supabase CLI 2.x and above. Override the container name via `SUPABASE_AUTH_CONTAINER` env var if needed.

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Vite dev server |
| `npm run build` | TypeScript check + Vite production build |
| `npm run lint` | ESLint |
| `npm run preview` | Preview production build |
| `npm test` | Vitest (watch mode) |
| `npm run test:coverage` | Vitest with v8 coverage report |
| `npm run test:e2e` | Playwright E2E tests |

---

## E2E Tests

The Playwright specs live in `e2e/` and run against the **local Supabase stack** — never against a hosted project. They drive the real app in a real browser, so the database, the seeded users and the Edge Functions the specs call all have to be up locally first.

### Prerequisites

Run these from the repository root, in this order:

```bash
# 1. Start the local Supabase stack (database, auth, storage)
supabase start

# 2. Apply the migrations and seed the reference data
supabase db reset

# 3. Create the seeded users the specs log in with
bash scripts/seed-users.sh
```

`supabase db reset` applies every migration and runs `supabase/seed.sql`. The seed script then creates the three users the specs use — `athlete1@example.com` and `athlete2@example.com` (athletes) and `admin@example.com` (admin), all with the password `Password123!` (see [Seed Data](#seed-data)).

> The seed script reaches the local Supabase auth container with `docker exec`, and it takes the container name from the name of the working directory (`supabase_auth_<folder name>`). Run it from the same checkout you started Supabase in; `SUPABASE_AUTH_CONTAINER` overrides the name.

### Edge Functions the specs call

`supabase functions serve` takes ONE function name, so each function the specs call needs its own process — and the runtime takes a moment to come up before the specs run:

```bash
supabase functions serve exercises
supabase functions serve register-user
```

| Function | Spec that calls it |
|----------|--------------------|
| `exercises` | the public-WOD specs (the exercise picker they open) |
| `register-user` | the registration spec (`e2e/register.spec.ts`) |
| `create-invite` | the invite spec — being written |
| `accept-invite` | the invite spec — being written |
| `admin-create-user` | the admin-user spec — being written |
| `request-password-reset` | the reset spec — being written |
| `reset-password` | the reset spec — being written |

### Running the suite locally

```bash
pnpm exec playwright test --project=anon --project=chromium --project=admin --reporter=list
```

Playwright starts the dev server itself (the `webServer` block in `playwright.config.ts`), unless one is already listening on that port. The default port is **5173**; when another application already holds it, pick a free one with `PLAYWRIGHT_PORT`:

```bash
PLAYWRIGHT_PORT=5180 pnpm exec playwright test --project=anon --project=chromium --project=admin --reporter=list
```

CI uses the default port.

### The three projects

| Project | Session | Storage state |
|---------|---------|---------------|
| `anon` | none — no session | — |
| `chromium` | the athlete session | `.auth/athlete.json` |
| `admin` | the admin session | `.auth/admin.json` |

The storage states are written by `e2e/auth.setup.ts`: it logs in as `athlete1@example.com` and as `admin@example.com` and saves the session of each.

### In CI

The `e2e` job in `.github/workflows/ci.yml` runs the same three projects on every pull request, against its own local Supabase stack.

### The plan behind the suite

`odd/tasks/auth-e2e.md` holds the specs of the suite, the triage of the dormant specs and the record of the app defects the suite found.

### Unit tests

`pnpm test -- --run` runs the Vitest suite — no browser and no local stack needed.

---

## AI Integration

The app uses an **OpenAI-compatible** chat completions interface — any provider that exposes a `POST /chat/completions` endpoint works (OpenAI, MiniMax, Azure OpenAI, OpenRouter, local Ollama, etc.).

### How it works

1. The `ai-generate`, `training-evaluation`, `bjj-section-ai` and `workout-notes-ai` Edge Functions call the AI provider
2. `ai-generate` and `training-evaluation` always use OpenAI (`gpt-4o-mini`). `bjj-section-ai` and `workout-notes-ai` are configured in two places:
   - **API key** — set as a Supabase Edge Function secret (never stored in DB)
   - **Provider settings** (base URL + model) — configurable by an admin from `/admin/ai-settings`

### Developer setup

#### Step 1 — Set the API key as a Supabase secret

For local development:

```bash
# Create supabase/functions/.env (gitignored)
echo "OPENAI_API_KEY=your-api-key-here" >> supabase/functions/.env
```

For production (Supabase hosted):

```bash
supabase secrets set OPENAI_API_KEY=your-api-key-here
```

The env var name is always `OPENAI_API_KEY` regardless of the provider — it's just the key value that changes.

#### Step 2 — Configure provider settings (admin UI)

Log in as `admin@example.com`, go to **Admin → AI Settings**, and set:

| Field | Description | Default |
|-------|-------------|---------|
| Provider Name | Label for the config (e.g. `openai`, `minimax`) | `openai` |
| Base URL | API endpoint root | `https://api.openai.com/v1` |
| Model | Model identifier | `gpt-4o-mini` |

**Examples for common providers:**

| Provider | Base URL | Model example |
|----------|----------|---------------|
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| MiniMax 2.7 | `https://api.minimaxi.chat/v1` | `MiniMax-Text-01` |
| Azure OpenAI | `https://{resource}.openai.azure.com/openai/deployments/{deployment}` | `gpt-4o` |
| OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` |
| Ollama (local) | `http://localhost:11434/v1` | `llama3` |

#### Fallback behaviour

| State | Behaviour |
|-------|-----------|
| DB config present + `OPENAI_API_KEY` set | Full AI — uses DB base URL + model + env key |
| No DB config + `OPENAI_API_KEY` set | `bjj-section-ai` / `workout-notes-ai` fall back to MiniMax defaults (`https://api.minimax.io/v1`, `MiniMax-M3`) |
| No key at all | Returns a mock response — app doesn't crash |

---

## User Roles

| Role | Access |
|------|--------|
| `athlete` | All app pages — workouts, BJJ, calendar, exercises, AI chat |
| `admin` | Everything above + `/admin/bjj-techniques` + `/admin/ai-settings` |

Role is stored in `profiles.role` (PostgreSQL) and in Supabase user metadata. The `AdminRoute` component guards all `/admin/*` routes client-side; RLS policies enforce it server-side.

---

## Database

Migrations live in `supabase/migrations/` and are applied in order by `supabase db reset`.

| Migration | Description |
|-----------|-------------|
| `20260404223748` | Profiles table (id, role) |
| `20260404223751` | Workouts table |
| `20260406000001` | Workout iteration 2 columns |
| `20260406000002` | Categories reference table |
| `20260406000003` | Equipment reference table |
| `20260406000004` | Exercises table |
| `20260407000001` | Public WODs table |
| `20260409000001` | Allow anon SELECT on public WODs |
| `20260412000001` | Garmin activities table |
| `20260412000002` | Training evaluations table |
| `20260412000003` | Workouts ↔ Garmin FK |
| `20260412000004` | Garmin FIT files storage bucket |
| `20260415000001` | Extend workout type enum for BJJ |
| `20260415000002` | BJJ tables (workouts, sections, techniques) |
| `20260415000003` | BJJ create workout RPC |
| `20260426000001` | Add `guard_pass` to BJJ category constraint |
| `20260427000001` | AI settings table (provider config) |

---

## Deployment

Production environment variables (which are required, which are browser-exposed, which must stay unset) and the
deployment runbook (`scripts/deploy-db.sh`, `scripts/deploy-functions.sh`, serving the SPA, post-deploy checks,
failed-migration recovery) are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Commit Convention

This project follows [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(bjj): add technique search combobox
fix(auth): redirect to login on 401
chore(deps): update vite to 8.0.1
docs: update AI setup instructions
test(calendar): add CalendarGrid unit tests
```
