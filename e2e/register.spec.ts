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
 *    (`src/app/router.tsx:35-38`), so the spec opens it directly.
 *
 * The e-mail is unique per run (a timestamp and a random suffix): the account
 * really is created in the local stack, so a fixed address would fail on the
 * second run with "Email already registered"
 * (`supabase/functions/register-user/index.ts:126-128`).
 *
 * Known app defect (reported, not fixed here): the login page never renders
 * the "Create one" link to this form. `usePublicConfig` invokes the
 * `public-config` function without a method
 * (`src/features/auth/hooks/usePublicConfig.ts:14`), so the call is a POST,
 * and the function only answers GET
 * (`supabase/functions/public-config/index.ts:27-29`) — it answers 405, the
 * query fails and `registrationMode` stays null, so the block that renders
 * the link (`src/features/auth/LoginPage.tsx:88-102`) never renders. The
 * sign-up route itself works, which is what this spec pins.
 */

const PASSWORD = 'Password123!'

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
})
