import { test, expect } from './fixtures/pages.fixture'

/**
 * Public registration (T3) — the rule of S1:
 *
 *   "A public sign-up creates an account with the `athlete` role, the new user
 *    can log in, and the session survives a reload."
 *
 * What the flow really does:
 *  - the sign-up form calls the `register-user` Edge Function
 *    (`src/features/auth/hooks/useRegister.ts:15`); the function creates the
 *    auth user with the service role
 *    (`supabase/functions/register-user/index.ts:118-124`) and the database
 *    trigger `handle_new_user` writes `public.profiles.role = 'athlete'`
 *    (`supabase/migrations/20260404223748_create_profiles.sql:16-28`);
 *  - the app resolves the role from the DATABASE, never from the token:
 *    `public.current_user_role()` (`src/features/auth/AuthContext.tsx:49-74`).
 *    So the role is proved the way the app sees it — the admin navigation
 *    entry is absent (`src/app/AppShell.tsx:66-72`), the admin-only "Import"
 *    button is absent (`src/features/workouts/pages/WorkoutListPage.tsx:257-281`)
 *    and `/admin` is not reachable (`src/features/auth/AdminRoute.tsx:13-17`);
 *  - the sign-up form lives on its own public route
 *    (`src/app/router.tsx:35-38`), so the spec opens it directly — and the
 *    way a visitor signs up, the "Create one" link of the login page, is
 *    asserted too.
 *
 * The e-mail is unique per run (a timestamp and a random suffix): the account
 * really is created in the local stack, so a fixed address would fail on the
 * second run with "Email already registered"
 * (`supabase/functions/register-user/index.ts:126-128`).
 *
 * The way INTO this form is pinned because it was broken once: the login
 * page renders its "Create one" link only when the registration is open
 * (`src/features/auth/LoginPage.tsx:88-95`), and it learns that from the
 * `public-config` function — called with the method the function answers
 * (`src/features/auth/hooks/usePublicConfig.ts:28-29`). That call named no
 * method once, so the functions client sent a POST, the function answered
 * GET only (`supabase/functions/public-config/index.ts:28-29`) with a 405, the
 * query failed and `registrationMode` stayed null: the link never rendered
 * and a visitor could not sign up from the app. The defect is fixed; the
 * assertion below is here to keep it that way.
 */

const PASSWORD = 'Password123!'

/**
 * How long an assertion waits for the app to reach a state. The login page
 * asks the `public-config` function whether the registration is open, and
 * the shared local edge runtime can take seconds under load, so the wait is
 * longer than the default. Nothing is softened: the link still has to be
 * there, and the wait is bounded.
 */
const APP_TIMEOUT = 15_000

function uniqueEmail(): string {
  return `e2e-register-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`
}

test.describe('Auth: public registration', () => {
  test('a public sign-up creates an athlete that can log in and survives a reload', async ({
    page,
    loginPage,
    registerPage,
  }) => {
    const email = uniqueEmail()

    // ── The public sign-up form ──────────────────────────────────────────
    await registerPage.goto()

    // ── 1. The sign-up succeeds and the app says so ───────────────────────
    // The app's own confirmation of a successful sign-up: it navigates to the
    // login page with ?registered=true
    // (src/features/auth/pages/RegisterPage.tsx:55).
    await registerPage.registerAndWait(email, PASSWORD)
    await expect(page).toHaveURL(/\/login\?registered=true/)
    // The sign-in form is on screen: the account exists and the app is back
    // at the login page (src/features/auth/LoginPage.tsx:49-87).
    await expect(loginPage.emailInput).toBeVisible()
    await expect(loginPage.passwordInput).toBeVisible()
    await expect(loginPage.submitButton).toBeVisible()

    // ── 2 & 3. The new account can log in, and it lands on /workouts ─────
    await loginPage.login(email, PASSWORD)
    await expect(page).toHaveURL('/workouts')
    // The workouts list is the page the app lands on
    // (src/features/workouts/pages/WorkoutListPage.tsx:274-276).
    await expect(page.getByRole('heading', { level: 1, name: 'Workouts' })).toBeVisible()
    // A brand new athlete has no workouts: the list shows its empty state
    // (src/features/workouts/pages/WorkoutListPage.tsx:319-325).
    await expect(page.getByText('No workouts yet')).toBeVisible()

    // ── 4. The session survives a reload ──────────────────────────────────
    await page.reload()
    await expect(page).toHaveURL('/workouts')
    // Still signed in: the header shows the signed-in user's e-mail
    // (src/app/AppShell.tsx:79).
    await expect(page.getByText(email)).toBeVisible()
    // And the protected list is still on screen.
    await expect(page.getByRole('heading', { level: 1, name: 'Workouts' })).toBeVisible()
    await expect(page.getByText('No workouts yet')).toBeVisible()

    // ── 5. The athlete is not an admin ────────────────────────────────────
    // /admin is not reachable: AdminRoute waits for the role to resolve and
    // only then redirects a non-admin to "/"
    // (src/features/auth/AdminRoute.tsx:13-17), and the index route sends
    // "/" to /workouts (src/app/router.tsx:55-58). The redirect is the proof
    // that the role HAS resolved — and that it is not "admin".
    await page.goto('/admin')
    await expect(page).toHaveURL('/workouts')
    // The admin area never rendered: its own sidebar entry is absent
    // (src/features/admin/admin-shell/AdminShell.tsx:12).
    await expect(page.getByRole('link', { name: 'Create User' })).toHaveCount(0)
    // The app's admin navigation entry is absent for a non-admin
    // (src/app/AppShell.tsx:66-72).
    await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0)
    // The admin-only "Import" button of the workouts list is absent too
    // (src/features/workouts/pages/WorkoutListPage.tsx:257-281). The role is
    // resolved by now — the redirect above only happens after it resolved.
    await expect(page.getByRole('button', { name: 'Import' })).toHaveCount(0)
  })

  test('the login page shows the public sign-up link when nobody is signed in', async ({
    page,
    registerPage,
  }) => {
    // The `anon` project runs without a storage state, so this browser holds
    // no session at all (playwright.config.ts, the `anon` project).
    await page.goto('/login')

    // The login page shows the link to the public sign-up form: "Create one"
    // (src/features/auth/LoginPage.tsx:93), pointing at the public sign-up
    // route (src/features/auth/LoginPage.tsx:92). The block that renders it
    // needs the registration mode from the `public-config` function
    // (src/features/auth/LoginPage.tsx:88), so the link shows up once that
    // call has answered.
    await expect(registerPage.registerLink).toBeVisible({ timeout: APP_TIMEOUT })
    await expect(registerPage.registerLink).toHaveAttribute('href', '/register')

    // And the link really opens the public sign-up form.
    await registerPage.openFromLoginPage()
  })
})
