import { test, expect } from './fixtures/pages.fixture'
import { LoginPage } from './pages/login.page'

/**
 * The admin "Create User" flow (T5) — the rule of S1:
 *
 *   "An admin creates a user with a password, and that user can log in
 *    immediately."
 *
 * What the flow really does:
 *  - the admin opens the Create User page
 *    (`src/features/admin/create-user/pages/CreateUserPage.tsx`), types an
 *    address and a password, and clicks "Create User"
 *    (CreateUserPage.tsx:153-161). The button calls the admin-only
 *    `admin-create-user` Edge Function
 *    (`src/features/admin/create-user/hooks/useCreateUser.ts:45-48`), which
 *    creates the account with the password the admin typed
 *    (`supabase/functions/admin-create-user/index.ts:135-140`);
 *  - the app reports the creation with the id of the new user
 *    (CreateUserPage.tsx:54);
 *  - the account's role is `athlete`: the function asks for it
 *    (`supabase/functions/admin-create-user/index.ts:139`) and the database
 *    trigger writes it
 *    (`supabase/migrations/20260404223748_create_profiles.sql:16-28`). The
 *    app resolves the role from the DATABASE, never from the token
 *    (`src/features/auth/AuthContext.tsx:49-74`);
 *  - the account can log in at once: the function creates it confirmed
 *    (`supabase/functions/admin-create-user/index.ts:135-140`), so no e-mail
 *    has to arrive first.
 *
 * The new user logs in in a FRESH browser context, not in the admin's one.
 * That is not decoration: the `admin` project hands every spec the SAME
 * storage state (`.auth/admin.json`), and that state holds ONE server-side
 * session. Signing out revokes it (the app's "Sign out" button calls
 * `supabase.auth.signOut()`, src/app/AppShell.tsx:29-31), which takes the
 * session away from every other spec of the project: their calls to the
 * Edge Functions then answer 401 "Invalid or expired token". So this spec
 * never signs the admin out; it opens a second, session-less browser for
 * the account it created.
 *
 * Re-runnable: the address is unique per run, so the account never collides
 * with the row of an earlier run.
 */

const PASSWORD = 'Password123!'

/**
 * How long the waits of this spec give the app.
 *
 * The app resolves the role of a signed-in user from the database with a
 * BOUNDED lookup (5s, then one retry: src/features/auth/AuthContext.tsx:39,
 * :139-160), and the account is created through the local edge runtime. The
 * waits are therefore longer than the default: what is under test is the
 * outcome of the flow, not how fast the local stack answers.
 */
const WAIT_TIMEOUT = 30_000

/** A new address per run: the account is a real row. */
function uniqueEmail(): string {
  return `e2e-admin-user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`
}

test.describe('Admin: create a user (T5)', () => {
  test('an admin creates a user with a password and that user logs in immediately', async ({
    browser,
    baseURL,
    adminUsersPage,
  }) => {
    const email = uniqueEmail()

    // ── The admin creates the user ─────────────────────────────────────
    await adminUsersPage.goto()
    await adminUsersPage.createUserAndWait(email, PASSWORD)
    // The app reports the creation (CreateUserPage.tsx:54).
    await expect(adminUsersPage.userCreatedMessage).toContainText('User created successfully')
    // The call succeeded, so the page shows no error (CreateUserPage.tsx:126).
    await expect(adminUsersPage.errorAlert).toHaveCount(0)

    // ── The new user logs in in a browser of their own ─────────────────
    // A fresh context, but WITHOUT the storage state: `browser.newContext()`
    // inherits the one of the project (`.auth/admin.json`), and the account
    // that logs in below has to arrive with a session of its own.
    const context = await browser.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    })
    const userPage = await context.newPage()
    const userLoginPage = new LoginPage(userPage)

    // The browser is really empty: a protected route sends it to the login
    // page (src/features/auth/ProtectedRoute.tsx:20-21).
    await userPage.goto('/workouts')
    await expect(userPage).toHaveURL(/\/login/, { timeout: WAIT_TIMEOUT })

    // The account the admin created logs in right away, with the password
    // the admin typed.
    await userLoginPage.login(email, PASSWORD)
    await expect(userPage).toHaveURL('/workouts', { timeout: WAIT_TIMEOUT })
    // The header shows the signed-in user's e-mail
    // (src/app/AppShell.tsx:79).
    await expect(userPage.getByText(email)).toBeVisible()

    // ── The account is an athlete ──────────────────────────────────────
    // The role comes from the database, so the app has resolved it by now:
    // /admin is not reachable, because AdminRoute sends a non-admin to "/"
    // (src/features/auth/AdminRoute.tsx:13-17) and the index route sends
    // "/" to /workouts (src/app/router.tsx:55-58). The redirect is the
    // proof that the role HAS resolved — and that it is not "admin".
    await userPage.goto('/admin')
    await expect(userPage).toHaveURL('/workouts', { timeout: WAIT_TIMEOUT })
    // The admin area never rendered: its own sidebar entry is absent
    // (src/features/admin/admin-shell/AdminShell.tsx:12).
    await expect(userPage.getByRole('link', { name: 'Create User' })).toHaveCount(0)
    // The app's admin navigation entry is absent for a non-admin
    // (src/app/AppShell.tsx:66-72).
    await expect(userPage.getByRole('link', { name: 'Admin' })).toHaveCount(0)

    await context.close()
  })
})
