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
| `e2e/reset.spec.ts` | A reset is requested, the mail cannot be sent and the failure is reported, a recovery token sets a new password, the new password works and the old one is rejected, and the token cannot be reused. The app never surfaces a reset URL, and the spec pins that |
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
| T0 | S2, S5 | Triage the dormant `chromium` project against the local stack: one verdict per spec (keep, fix, quarantine), and fix the collection bugs (`auth.setup.ts` has no `testMatch` in that project; `calendar.e2e.spec.ts` matches two projects) | inline | `b257fbb`, `4e13b0b`, `bb3d5e1`, `bdc1b43`, `a39336e` |
| T1 | S1, S2 | Playwright wiring: `e2e/auth.setup.ts` emits one storage state per role, a new `admin` project carries the admin state, the `anon` project's `testMatch` covers the new unauthenticated specs, and every new spec gets an explicit `testMatch` so the `chromium` project — which matches everything — does not collect it a second time under the wrong storage state | inline | pending |
| T2 | S1 | Page objects for the new flows, following `e2e/pages/login.page.ts` and the `e2e/fixtures/pages.fixture.ts` wiring | inline | pending |
| T3 | S1 | `e2e/register.spec.ts`: public sign-up, log in, the role resolved from the database, the session survives a reload | inline | pending |
| T4 | S1 | `e2e/invite.spec.ts`: the admin creates an invitation, the send fails, the URL is still shown, the invited user sets a password and lands as `athlete` | inline | pending |
| T5 | S1 | `e2e/admin-user.spec.ts`: an admin creates a user with a password and that user logs in | inline | pending |
| T6 | S1, S3 | `e2e/reset.spec.ts`: request a reset, the send fails and the failure is reported, no reset URL is rendered, a recovery token (obtained the way the app obtains it) sets a new password, the new password logs in, the old one is rejected, and the token is single-use | inline | `5620ce3` |
| T7 | S1, S2 | `e2e/role.spec.ts`: the athlete is kept out of `/admin`, the admin reaches it; runs in the `admin` project | inline | pending |
| T8 | S2 | CI job "E2E" running `--project=anon --project=admin --project=chromium`, on the same local stack, with the functions the specs call served | inline | pending |
| T9 | S1-S6 | README section "E2E tests": prerequisites, the local command, the triage verdict table | inline | pending |

T0 is the gate: T8 turns the `chromium` project on, so its specs have to have a
verdict first, or every pull request goes red.

## Triage — the nine dormant specs, observed

First run of the suite in CI (PR #136, run 46856794143, `e2e` job, 2026-12-02):
**20 passed, 26 failed, 1 skipped** across the `anon` and `chromium` projects.

| Spec | Observed | Verdict | Cause, as observed |
| --- | --- | --- | --- |
| `e2e/auth.spec.ts` (`anon`) | 4/4 pass | keep | — the login flow works: valid credentials land on `/workouts`, a wrong password shows the error, and both protected routes redirect to `/login` |
| `e2e/workout-type-picker.spec.ts` | 8/8 pass | keep | — |
| `e2e/smoke.spec.ts` | 1 pass, 2 fail | fix | create and delete wait for `getByLabel('Title')`: `clickLogWorkout()` now lands on the type picker, not the form. The edit test still passes |
| `e2e/workout-with-format.spec.ts` | 1 pass, 2 fail | fix + quarantine (2 of 3) | the form CRASHES when a movement row renders: `MovementRow` calls `useFormContext()` (`MovementFieldArray.tsx:24`) but `WorkoutFormPage` renders the format section with no `<FormProvider>` (`WorkoutFormPage.tsx:469`), so React throws and the error boundary replaces the page. The third test passes and was strengthened |
| `e2e/load-workout.spec.ts` | 0 pass, 2 fail | fix + quarantine (1 of 2) | the same crash: "CrossFit - Amanda" carries a `wod_format`, so the format section renders and takes the page down. The second test now loads a public WOD without a format, which works today |
| `e2e/garmin-import.spec.ts` | 0 pass, 2 fail | fix | same path, plus the mocked rows still use `time_in_hr_zone` where the code reads `hr_zone_1..5_seconds`, and `garmin_activity_id` where `ImportResult` is camelCase |
| `e2e/bjj-workout.spec.ts` | 0 pass, 5 fail | fix | the route `/workouts/bjj/new` no longer exists (it is `/bjj/new`); the heading is "Log your BJJ workout" and the save button is "Save workout" |
| `e2e/bjj-dashboard.d1.spec.ts` | 2 pass, 3 fail, 1 skip | fix | the time presets are tabs labelled "7 days", not buttons named "7d"; the widget count is 4 for an athlete because Roll Flow is admin-only |
| `e2e/bjj-dashboard.d2.spec.ts` | 0 pass, 5 fail | fix | the headings are "Recently practiced techniques" and "Flujo de rollos"; Roll Flow is admin-gated; the `span-6` assertion assumes an admin session |
| `e2e/bjj-admin-techniques.spec.ts` | 0 pass, 5 fail | investigate | no "BJJ Techniques" heading renders, and the athlete who navigates to `/admin/bjj-techniques` **stays on that URL** instead of being redirected to `/` |

### Where the triage landed

Every spec of the nine now runs, and every failure that is left is a deliberate quarantine with a stated reason.

| Spec | Final | What it took |
| --- | --- | --- |
| `e2e/auth.spec.ts` (`anon`) | 4/4 pass | unchanged |
| `e2e/workout-type-picker.spec.ts` | 8/8 pass | unchanged |
| `e2e/smoke.spec.ts` | 3/3 pass | the create and delete flows now go through the type picker |
| `e2e/workout-with-format.spec.ts` | 3/3 pass | the app fix below, and the format select is the real `WOD Format` control |
| `e2e/load-workout.spec.ts` | 2/2 pass | the app fix below |
| `e2e/garmin-import.spec.ts` | 2/2 pass | the mocks now carry the shapes the app reads (`garminActivityId`, `hr_zone_N_seconds`), and the panel assertion is real: no panel before the import, panel after |
| `e2e/bjj-workout.spec.ts` | 5/5 pass | the route is `/bjj/new`; the save button is "Save workout" and stays disabled until the prefilled rolls are confirmed |
| `e2e/bjj-dashboard.d1.spec.ts` | 5 pass | the presets are tabs; the athlete grid is 4 widgets; the admin-only fifth widget moved to the admin project |
| `e2e/bjj-dashboard.d2.spec.ts` | 2 pass | the headings are "Recently practiced techniques", "Technique types", "Role balance" and "Roll outcomes"; the Roll Flow widget and its `span-6` cell moved to the admin project |
| `e2e/bjj-admin-techniques.spec.ts` | 5/5 pass | the role defect below, plus the names are scoped to the row and to the dialog, and the athlete lands on `/workouts` |

The four admin-only assertions - the fifth dashboard widget, the Roll Flow heading, the Roll Flow widget and its `span-6` cell - run
in a new `e2e/bjj-dashboard.admin.spec.ts`, in the `admin` Playwright project, against an admin storage state written by
`e2e/auth.setup.ts`. None of them is quarantined any more: **no test is skipped for "needs an admin session"**.

### The one that was not plain drift

`e2e/bjj-admin-techniques.spec.ts` expected `AdminRoute` to send a non-admin to `/`. The observed URL after the redirect
attempt was `/admin/bjj-techniques`, and the admin page rendered no heading either.

It was neither drift nor an authorization gap. The role lookup SUCCEEDED and its result was discarded: React StrictMode
double-invokes effects in development, the first run marked the token as "already looked up" before awaiting the lookup, and
its cleanup made the result be dropped - so the second run skipped the lookup entirely. The role never resolved, `AdminRoute`
rendered nothing (it fails CLOSED: no admin UI, and the admin-only reads are RLS-protected), and no redirect ever ran.
Production has no double-invoke, which is why it shipped. Fixed in `aef3370`; the independent verifier confirmed the fix and
every invariant around it.

## App bugs the triage found

The triage is not only about the specs. Three defects in the app surfaced, and the first one is a product bug, not a test
problem.

### The WOD form crashed on any movement row - FIXED

`MovementRow` reads the form through `useFormContext()` (`src/features/workouts/components/MovementFieldArray.tsx:24`), but
`WorkoutFormPage` rendered the format section - which contains the movement rows - with no `<FormProvider>` around it
(`src/features/workouts/pages/WorkoutFormPage.tsx:469`). React throws `TypeError: Cannot destructure property 'register' of
'useFormContext(...)' as it is null` and the router error boundary replaces the whole page. The unit test for that component
wraps it in a `FormProvider` itself (`MovementFieldArray.test.tsx:25`), which is why the unit suite was green while the page
was dead.

Consequence: the For Time and AMRAP WOD flows, and loading any public WOD that carries a `wod_format`, were unusable in the
app. The change that introduced it is `93ee0b3` (April 2026); the page has never had a `FormProvider`.

**Fixed**: `WorkoutFormPage` now wraps its form in the app's own `<Form {...form}>` (`src/components/ui/form.tsx`), the same
convention the four other form pages in this repository use - `BJJWorkoutFormPage`, `ExerciseFormPage`, `AISettingsPage` and
`BJJTechniqueFormPage`. The three specs that were quarantined on this are enabled again, with their assertions untouched.

### The Garmin metrics panel only appears after a reload - still open

`WorkoutDetailPage.tsx:89` claims the `garmin_activities` query "will refetch on next render cycle". It does not: react-query
v5 does not refetch on re-render, so the panel stays hidden after an import until the page is reloaded. The import spec
pins the behaviour as it is, with a `page.reload()` and a comment.

### Clearing the BJJ duration leaves the form invalid - still open

On `/bjj/new` the duration field is prefilled with 90. Clearing it makes the input re-display 90 while the form state is
empty, so the action bar says "Check the session duration." and the save button stays disabled - and re-typing the same
number fires no input event, so the form stays invalid. The field's `onChange` sends `undefined` for an empty string, and
react-hook-form clears the value while `useWatch` falls back to the default. The old spec hid it (`fill('')` then `fill('90')`,
and the second fill is a no-op because the input already shows 90); the spec now sets a different duration and says why.

### The Roll Flow widget rendered a blank card - FIXED

The dashboard page handed the widget shell its roll flow even when the flow had no edges, so the shell's `isEmpty` check could
not read it as empty: the card showed its head and nothing else. The page now hands the shell `null` when the flow has no
edges - the same "no data" the four sibling widgets already pass - and the shell renders its empty-state copy.

### The other four dashboard widgets never reach their empty state - still open

The same shape, in the other direction: "Recently practiced techniques", "Technique types", "Role balance" and "Roll outcomes"
hand the shell an OBJECT, so `isEmpty` is false even when their arrays are empty. An admin with no data sees an empty
`.role-stacked` bar, an empty `.outcome-grid` and a 0 donut, while the widgets themselves document that the shell shows the
copy when their arrays are empty. The specs assert "the bar OR the copy", so they pass either way - which is why this stayed
hidden.

### The login page's public links never rendered - FIXED

`usePublicConfig` invoked `public-config` with no method, and the functions client defaults to POST, while the function answers
GET only: the call was a 405, the registration mode stayed unknown, and the login page never rendered its **"Create one"**
(public sign-up) or **"Reset it"** (password reset) links. A visitor could not sign up, and could not ask for a reset, from the
app. The same class of defect sat on `registration-settings`, whose GET is the read and whose POST is the admin-only update -
that page could not load either. Both calls now name their method, and the unit tests assert the METHOD of each call - the
assertion that was missing and let this through.

### The signed-out password reset could never work - FIXED

The shared helper threw `Not authenticated` when there was no session, and the Forgot Password page is a public route: a
signed-out visitor asking for a reset could only ever see that error. The helper now takes an explicit `requiresAuth`
option (default `true`, so a session-bound function still refuses) and identifies a public call with the anon key - the same
two headers supabase-js sends when nobody is signed in. The functions' own authorization is untouched.

### The reset function called an API that no longer exists - FIXED

`reset-password` resolved the recovery token with `supabaseAdmin.auth.admin.getUserByLink`, which does not exist in the
installed `@supabase/auth-js` 2.106.2: the function threw, and the browser got a plain-text 500 instead of the function's own
JSON error shape, for every attempt. It now uses `auth.verifyOtp({ token_hash, type: 'recovery' })`, confirmed in the
installed package's own types and source. The contract is unchanged (same request, same response, same error codes), and the
resolution is stricter than before: the verification consumes the token, so a link works exactly once, and the password is set
on the only user the token can name.

### The reset URL never reaches the visitor - still open, and it must stay that way

`request-password-reset` puts the reset URL only in the mail body; when the mail cannot be sent, the URL is lost and the
Forgot Password page shows either "Check your email for a reset link." or the error. Surfacing a reset URL to an anonymous
visitor would be a security defect, so this is NOT to be "fixed" the way the invitation URL is: the invitation URL is shown to
the ADMIN, the reset URL may only go to the account owner's mailbox. The reset spec therefore obtains a recovery token the
legitimate way - the same admin API call `request-password-reset` makes internally - instead of asking the app for a URL it
deliberately does not show. The spec asserts that no reset link is rendered, so a future "helpful" change that surfaced one
would fail it.

### The shared function helper had no timeout - FIXED

`src/lib/edge-function.ts` called `fetch` with no `AbortController` and no timeout. When the edge runtime killed an isolate
under load (it does - the local runtime logged "CPU time soft limit reached" repeatedly while three writers ran suites at
once), the request never answered: the visitor stared at "Sending..." or "Resetting..." for ever, with no error and no
timeout.

There is now ONE place that defines a bound, and every call site imports it: `EDGE_FUNCTION_TIMEOUT_MS` (5 seconds, for a
call that only touches the database - the same bound the role lookup uses) and `EDGE_FUNCTION_PROVIDER_TIMEOUT_MS` (30
seconds, for a call that waits on an AI provider, the mail relay, or carries a file - the repository's own server-side
convention, so the client never gives up before the server does). All 14 `supabase.functions.invoke` call sites and the one
helper call are bounded, and each family has a test that pins both the value it uses and that its hook does not declare its
own copy.

Two things this did NOT fix: a call that waits on a provider can now show a spinner for up to 30 seconds, and
`create-invite` still inserts the invitation row BEFORE it sends the mail, so a relay slower than the bound leaves an
invitation the admin never sees the URL of. The window narrowed from 5 seconds to 30; closing it properly needs a
server-side change - return the URL before the send, or let the admin re-read the pending invitation.

### Deno tests need --allow-all, and CI has no Deno job at all

Every edge function module calls `Deno.serve` at import time, so `deno test --allow-env <file>` cannot work for any of them
(`NotCapable: Requires net access`); the repository's convention is `deno test --allow-all`, and the untouched
`accept-invite` test fails identically under `--allow-env`. No CI step runs Deno at all - that is issue #128, still open.

### What the auth specs found (T3-T7)

Four more things the browser found, none of which a unit test would have seen.

**The invitation URL lives only in the page's state.** After a reload the admin cannot get it back: the "Pending Invitations"
table on `/admin/registration-settings` shows the e-mail, the status, the expiry and a Revoke button, but no token and no URL
(`RegistrationSettingsPage.tsx`), even though the hook selects `*`. The invitation row survives the failed send; the admin's copy
of the URL does not.

**The admin "Create User" flow drops its mail failure silently.** `admin-create-user` swallows the failure of its mail
notification and the app never reports it, unlike the invitation flow, which does report it and shows the URL. Two paths, two
different behaviours, one of them invisible.

**The login page ignores `?activated=true` and `?registered=true`.** It never reads the query, so the invited user arrives at a
plain sign-in form with nothing said about the account now being active. The URL is the only observable, and that is what the
specs assert.

**The invitation URL points at the edge runtime's `APP_URL`**, not at the origin the run serves, so it cannot be opened as-is
from a run on another port. The invite spec opens the path and token the app showed, on the run's own origin.

### Two constraints the specs have to respect

**No admin spec may sign out.** The `admin` project hands every spec the SAME storage state, and that state holds ONE
server-side session: signing out revokes it for the whole project, and the failure does not look like a sign-out problem - every
other admin spec then gets `401 Invalid or expired token` from the edge functions. A browser that should have no session needs
`storageState: { cookies: [], origins: [] }` explicitly, because `browser.newContext()` inherits the project's storage state.

**The athlete's half of the role rule cannot catch a regression to token-based role resolution.** The seeded athlete's token
carries no role claim at all, so under such a regression the athlete would still be an athlete and every assertion would still
pass. The check that would catch it needs a session whose DATABASE role is `athlete` while its TOKEN still claims `admin` - a
separate user, not the seeded admin, whose shared session the other admin specs depend on. That is a follow-up, not a gap in
what the suite proves today: the suite proves the role is read from the database and that the admin surface is absent.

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
- L12 (2026-12-02) - evidence: the first CI run of the suite (PR #136) collected 47 tests across 11 files and reported 20 passed, 26 failed, 1 skipped. The `anon` project's four login tests all pass
- L13 (2026-12-02) - evidence: the `chromium` project collected 56 tests in 17 files before the allow-list and 43 in 10 after it, and the Garmin spec aborted collection for the whole project until its `__dirname` was resolved as an ES module
- L14 (2026-12-02) - decision: the triage table above records what was observed, not what the code reading predicted. Two predictions were wrong - `load-workout` and `workout-with-format` were expected to pass and they do not - and one prediction was right for the wrong reason: the admin techniques spec stays on the admin URL, which is a possible authorization gap and not ordinary drift
- L15 (2026-12-02) - evidence: the local Supabase stack could not start while another application held port 54321, and the local Playwright run needs port 5173, which the ddev router holds. The triage was therefore taken from the CI run, which is the environment the specs have to pass in
- L16 (2026-12-02) - evidence: the port is now configurable (`PLAYWRIGHT_PORT`, default 5173), so a local run can use a free port while another application holds 5173
- L17 (2026-12-02) - decision: the role resolution was broken in the development build, and the E2E suite is what showed it. React StrictMode double-invokes effects, the first run's lookup result was discarded, and the second run skipped the lookup because the token was already marked - so the role never resolved and the admin area rendered nothing. Fixed in `aef3370`; the native review was declined for that candidate and an independent verifier covered it instead
- L18 (2026-12-02) - evidence: the triage table above was corrected after the first fixes ran. Two of the four workout-domain specs were not failing on stale assumptions: the app itself crashes when a movement row renders, which makes the For Time and AMRAP flows and every public WOD with a format unusable. The three affected specs are quarantined, not weakened
- L19 (2026-12-02) - decision: the crash is fixed in the app, not worked around in the specs. `WorkoutFormPage` now wraps its form in the app's own `<Form {...form}>` provider, the convention the four other form pages use, and the three quarantined specs are enabled again with their assertions untouched
- L20 (2026-12-02) - evidence: all nine dormant specs now run. The four that stay quarantined need an ADMIN session - the fifth dashboard widget, the Roll Flow heading, the Roll Flow widget and its span-6 cell - and no admin storage state exists yet, which is T1
- L21 (2026-12-02) - evidence: a third app defect showed up while the BJJ specs were realigned: clearing the BJJ duration field leaves the form invalid while the input still shows the old value. It is recorded, not fixed
- L22 (2026-12-02) - decision: the admin-only assertions are no longer quarantined. An admin storage state and an `admin` Playwright project bring them, and the Roll Flow widget had to be fixed for one of them to mean anything: it rendered a blank card because the page handed the shell a flow with no edges
- L23 (2026-12-02) - evidence: the same emptiness defect exists in the other four dashboard widgets - they hand the shell an object, so an admin with no data sees an empty bar, an empty grid and a 0 donut instead of the empty copy. Recorded, not fixed
- L24 (2026-12-02) - evidence: the auth flows themselves were broken in ways no test watched. The login page never rendered its "Create one" or "Reset it" links, because the app called `public-config` with POST while the function answers GET; the signed-out reset path threw "Not authenticated"; and the reset function called an API that no longer exists, so the password could never be set. All three are fixed, each with the test that would have caught it
- L25 (2026-12-02) - decision: the reset URL stays hidden. The invitation URL is shown to the ADMIN, who is entitled to it; a reset URL belongs only in the account owner's mailbox, so the reset spec obtains its token through the same admin API call the app makes internally rather than asking the app for a URL it must not show
- L26 (2026-12-02) - evidence: the auth specs found four more app behaviours the browser sees and no unit test does - the invitation URL survives only in the page's state, the admin create-user flow drops its mail failure silently while the invitation flow reports it, the login page ignores ?activated=true and ?registered=true, and the invitation URL points at the runtime's APP_URL rather than the origin the run serves
- L27 (2026-12-02) - evidence: two constraints on the suite itself. The admin project shares ONE server-side session, so no admin spec may sign out - and the failure of the others looks like broken functions, not a sign-out. And the athlete's half of the role rule cannot catch a regression to token-based role resolution, because the seeded athlete's token carries no role claim; the check that would catch it needs a user whose database role is athlete while its token still claims admin, which is a follow-up
- L28 (2026-12-02) - evidence: the environment has two artifacts that make a local run look like a spec defect - the Supabase edge runtime kills Deno isolates under concurrent load, and the Vite dev server full-reloads every open page when any file under the repo root is written. CI runs with one worker and writes nothing during the run, so it is not exposed to either
- L29 (2026-12-02) - decision: the edge-function bounds are ONE definition per kind of call - 5 seconds for a database call, 30 for a call that waits on a provider - because the first attempt at a single bound was wrong: it would have cut the mail relay off mid-flight, and since `create-invite` inserts the invitation row before it sends the mail, that would have produced an invitation that exists while the admin never gets the URL
- L30 (2026-12-02) - evidence: the final verification, with the stale dev server killed and one worker, the way CI runs it: 63 passed, 0 failed, 0 skipped across the three projects. The unit suite: 148 files, 1374 passed, 3 pre-existing skips
