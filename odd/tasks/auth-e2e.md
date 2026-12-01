# Auth E2E coverage

Browser proof for the auth lifecycle, and a CI job that runs the E2E suite on
every pull request so it cannot rot again.

This document is the plan: none of the coverage it describes exists yet.

Tracking issue: #134.

## Specs

### S1 — The specs to build

User request, verbatim:

> "we need to test all the features, let's plan e2e testing so we are sure login, registration workflow works"

Scope decision, verbatim:

> "Auth flows only"

The six browser specs, and the rule each one pins:

| Spec | Rule it pins |
| --- | --- |
| `e2e/auth.spec.ts` (exists) | A valid login lands on `/workouts`; a wrong password shows an error; an unauthenticated visit to `/workouts` or `/calendar` redirects to `/login` |
| `e2e/register.spec.ts` | A public sign-up creates an account with the `athlete` role, the new user can log in, and the session survives a reload |
| `e2e/invite.spec.ts` | An invitation created by an admin can still be accepted when the mail cannot be sent: the page reports the failure and still shows the invite URL, and the invited user sets a password and lands as `athlete` |
| `e2e/admin-user.spec.ts` | An admin creates a user with a password, and that user can log in immediately |
| `e2e/reset.spec.ts` | A reset is requested, the mail cannot be sent and the failure is reported, the reset page is reached from the URL the app shows, the new password works and the old one is rejected |
| `e2e/role.spec.ts` | The role is resolved from the database: an athlete is kept out of `/admin`, an admin reaches it |

The rule behind the invite spec, quoted from the issue that asked for it (#124):

> "- [ ] A failed send does not lose the invitation: the admin still sees the URL and the invitation row stays."

### S2 — Where the proof runs

User decision, verbatim:

> "Full E2E suite on every PR"

User answer on how it lands, verbatim:

> "2. not sure, go for full suite"

The plan adds a CI job that runs the whole E2E suite, not only the auth specs:

```
pnpm exec playwright test --project=anon --project=admin --project=chromium
```

The `admin` project belongs in the command: it carries the admin storage state
for the specs that need an admin session, and without it that coverage would
never run.

Because the suite turns on in full from the first commit, the triage of the
dormant `chromium` specs (T0) has to land before the job does.

### S3 — Email

User decision, verbatim:

> "Assert the failure path and use the URL"

No external service, no inbox and no Resend key. The invite and reset specs
assert the failure path and use the URL the app shows.

### S4 — Environment

User decision, verbatim:

> "Local Supabase stack only"

The same stack CI already builds: `supabase start` -> `supabase db reset` ->
`bash scripts/seed-users.sh` -> the functions the specs call served locally ->
Playwright's own `webServer` starts the app.

Seed users, from `scripts/seed-users.sh`:

> "#   athlete1@example.com (role: athlete)"
> "#   athlete2@example.com (role: athlete)"
> "#   admin@example.com    (role: admin)"

### S5 — The gap this closes

Evidence from `.github/workflows/ci.yml`, the three Playwright steps that exist:

> "- name: Accessibility tests"
> "        run: pnpm exec playwright test e2e/a11y/ --project=a11y --grep-invert calendar.a11y"
> "- name: Calendar a11y (isolated)"
> "        run: pnpm exec playwright test e2e/a11y/calendar.a11y.spec.ts --project=a11y"
> "- name: Calendar E2E tests"
> "        run: pnpm exec playwright test e2e/calendar.e2e.spec.ts --project=calendar-e2e"

No step runs the `anon` project, where the auth spec lives, or the `chromium`
project (smoke, workouts, BJJ dashboard, garmin import, load workout). Those
specs can fail while CI stays green.

Evidence from `playwright.config.ts`: the `anon` project matches only
`/auth\.spec\.ts/`, and the `chromium` project has no `testMatch` but ignores
`/auth\.spec\.ts/` and `/belt-progression\.spec\.ts/`.

Two collection bugs surface the moment the `chromium` project turns on:
`e2e/auth.setup.ts` has no `testMatch` in that project, and
`e2e/calendar.e2e.spec.ts` matches both `chromium` and `calendar-e2e`, so it
would run twice.

### S6 — Delivery

Repo rule `.agent/rules/commits.md`:

> "- **NEVER commit directly to `main`** — this is a hard rule with zero exceptions"
> "- All commits must go through a `feat/` or `fix/` branch and merged via PR"
> "- Always include the ticket number in the commit message even if not specified in the commit-msg hook, `#<number>: <message>`"

Work lands on `feat/` or `fix/` branches, one work unit per behaviour with its
tests and its docs, merged through pull requests.

## Tasks

| ID | Spec | Task | Route | Commit |
| --- | --- | --- | --- | --- |
| T0 | S2, S5 | Triage the dormant `chromium` project against the local stack: one verdict per spec (keep, fix, quarantine), and fix the collection bugs (`auth.setup.ts` has no `testMatch` in that project; `calendar.e2e.spec.ts` matches two projects) | inline | pending |
| T1 | S1, S2 | Playwright wiring: `e2e/auth.setup.ts` emits one storage state per role, a new `admin` project carries the admin state, the `anon` project's `testMatch` covers the new unauthenticated specs, and every new spec gets an explicit `testMatch` so the `chromium` project — which matches everything — does not collect it a second time under the wrong storage state | inline | pending |
| T2 | S1 | Page objects for the new flows, following `e2e/pages/login.page.ts` and the `e2e/fixtures/pages.fixture.ts` wiring | inline | pending |
| T3 | S1 | `e2e/register.spec.ts`: public sign-up, log in, the role resolved from the database, the session survives a reload | inline | pending |
| T4 | S1 | `e2e/invite.spec.ts`: the admin creates an invitation, the send fails, the URL is still shown, the invited user sets a password and lands as `athlete` | inline | pending |
| T5 | S1 | `e2e/admin-user.spec.ts`: an admin creates a user with a password and that user logs in | inline | pending |
| T6 | S1, S3 | `e2e/reset.spec.ts`: request a reset, the send fails and the failure is reported, reach the reset page from the URL the app shows, set a new password, log in with it, the old password is rejected | inline | pending |
| T7 | S1, S2 | `e2e/role.spec.ts`: the athlete is kept out of `/admin`, the admin reaches it; runs in the `admin` project | inline | pending |
| T8 | S2 | CI job "E2E" running `--project=anon --project=admin --project=chromium`, on the same local stack, with the functions the specs call served | inline | pending |
| T9 | S1-S6 | README section "E2E tests": prerequisites, the local command, the triage verdict table | inline | pending |

T0 is the gate: T8 turns the `chromium` project on, so its specs have to have a
verdict first, or every pull request goes red.

## Log

- L1 (2026-12-01) - user request, verbatim: "we need to test all the features, let's plan e2e testing so we are sure login, registration workflow works"
- L2 - scope decision, verbatim: "Auth flows only"
- L3 - CI decision, verbatim: "Full E2E suite on every PR"
- L4 - email decision, verbatim: "Assert the failure path and use the URL"
- L5 - environment decision, verbatim: "Local Supabase stack only"
- L6 (2026-12-01) - user answer, verbatim: "1. yes , saved" (the plan is saved as `odd/tasks/auth-e2e.md`)
- L7 - user answer, verbatim: "2. not sure, go for full suite" (the CI job runs the full suite from the first commit, so T0 lands before T8)
- L8 (2026-12-01) - evidence: the CI gap quoted in S5, read from `.github/workflows/ci.yml` and `playwright.config.ts` on `main` at `7e4f6da`
- L9 (2026-12-01) - evidence: the local Supabase stack is not running on this machine (`docker ps --filter name=supabase` is empty), so T0 needs `supabase start` before the triage can run
- L10 (2026-12-01) - decision: the tracking issue is #134, so every commit can carry its ticket number
- L11 (2026-12-01) - evidence: the native review of this document (readability lens) approved it and raised three informational findings, all now closed in the text: the CI command did not select the `admin` project (R2-001), the reset spec did not carry the failure-path rule of S3 (R2-002), and the document described the CI job in the present tense while every task was pending (R2-003)
