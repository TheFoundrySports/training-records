import { test, expect } from './fixtures/pages.fixture'
import type { Page } from '@playwright/test'

/**
 * The role (T7) — the rule of S1:
 *
 *   "The role is resolved from the database: an athlete is kept out of
 *    /admin, an admin reaches it"
 *
 * THIS SPEC RUNS AS THE ATHLETE. The `chromium` Playwright project loads the
 * storage state that `e2e/auth.setup.ts` writes for the seeded athlete
 * (athlete1@example.com / Password123!), so this file pins the ATHLETE half
 * of the rule. The admin half is NOT duplicated here: it is covered by the
 * specs that run as the admin — `e2e/bjj-dashboard.admin.spec.ts` (the
 * `admin` project, the admin-only fifth dashboard widget) and
 * `e2e/bjj-admin-techniques.spec.ts` (the admin CRUD on
 * /admin/bjj-techniques).
 *
 * What the app really does:
 *  - the role comes from the DATABASE, through `public.current_user_role()`
 *    (`src/features/auth/AuthContext.tsx:60`); the JWT claim is not read
 *    anymore (`src/features/auth/AuthContext.tsx:44-45`), and that function is
 *    the one place that resolves the caller's role
 *    (`supabase/migrations/20261129000000_profiles_rls_hardening.sql:29-37`);
 *  - the lookup is asynchronous, so the gate waits for it: `AdminRoute`
 *    renders nothing while the role is unknown
 *    (`src/features/auth/AdminRoute.tsx:13`) and only then sends a non-admin
 *    to "/" (`src/features/auth/AdminRoute.tsx:15-17`);
 *  - "/" is the index route and it sends the visitor to /workouts
 *    (`src/app/router.tsx:56-57`), so an athlete that navigates to an admin
 *    URL ends up at /workouts — NOT at "/";
 *  - the admin navigation entry only renders for an admin
 *    (`src/app/AppShell.tsx:66-72`) and the admin-only "Import" button of the
 *    workouts list only renders for an admin
 *    (`src/features/workouts/pages/WorkoutListPage.tsx:258,279-282`).
 *
 * The absence assertions are only meaningful once the role has resolved: an
 * unknown role renders no admin surface either. Every test below therefore
 * waits for the database lookup first and asserts the answer it gets.
 *
 * The spec never signs out: the `admin` project shares ONE server-side
 * session across all of its specs, and a sign-out here would revoke it for
 * every other admin spec.
 */

/**
 * How long an assertion waits for the app to reach a state. The shared local
 * stack is slow under load — three suites hammer the same edge runtime — so
 * the wait is longer than the default. Nothing is softened: the exact state
 * still has to be reached, and the wait is bounded.
 */
const APP_TIMEOUT = 20_000

/** The claims of an access token. */
interface AccessTokenClaims {
  /** The PostgREST role of the token ("authenticated"), not the app role. */
  role?: string
  /** The metadata the app used to read the role from (`user_metadata.role`). */
  user_metadata?: Record<string, unknown>
}

/**
 * Waits for the role lookup the app makes against the DATABASE and returns
 * its answer.
 *
 * `supabase.rpc('current_user_role')` (`src/features/auth/AuthContext.tsx:60`)
 * is a call to the REST function, so the lookup is observed in the network.
 * The waiter has to be armed BEFORE the navigation, or the answer can arrive
 * before anybody listens for it.
 */
async function waitForRoleLookup(page: Page): Promise<string> {
  const response = await page.waitForResponse(
    (candidate) => candidate.url().includes('/rest/v1/rpc/current_user_role'),
    { timeout: APP_TIMEOUT },
  )
  expect(response.status(), 'the role lookup answered').toBe(200)
  return (await response.json()) as string
}

/**
 * The claims of the access token the browser holds.
 *
 * The session lives in the browser's local storage — supabase-js keeps it
 * under a key that ends in "-auth-token" — so the token is read from the live
 * context: the same token the app sends to the database.
 */
async function readAccessTokenClaims(page: Page): Promise<AccessTokenClaims> {
  const state = await page.context().storageState()
  const entry = state.origins
    .flatMap((origin) => origin.localStorage)
    .find((item) => item.name.endsWith('-auth-token'))

  if (!entry) throw new Error('the browser holds no session')

  const session = JSON.parse(entry.value) as { access_token?: string }
  if (!session.access_token) throw new Error('the stored session holds no access token')

  const payload = session.access_token.split('.')[1]
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AccessTokenClaims
}

test.describe('The role: an athlete is kept out of /admin', () => {
  test('an athlete that navigates to /admin ends up on /workouts', async ({ page }) => {
    // Armed before the navigation: the answer can arrive at any moment
    // after the app boots.
    const roleLookup = waitForRoleLookup(page)

    await page.goto('/admin')

    // The database is what says "athlete" — that is the answer the gate
    // acts on.
    expect(await roleLookup).toBe('athlete')

    // The gate sent the athlete off the admin URL: AdminRoute sends a
    // non-admin to "/" (src/features/auth/AdminRoute.tsx:15-17) and the index
    // route sends "/" to /workouts (src/app/router.tsx:56-57).
    await expect(page).toHaveURL('/workouts')
    await expect(page).not.toHaveURL(/\/admin/)

    // The admin area never rendered: its own sidebar entry is absent
    // (src/features/admin/admin-shell/AdminShell.tsx:12).
    await expect(page.getByRole('link', { name: 'Create User' })).toHaveCount(0)
  })

  test('the admin surface is absent for an athlete', async ({ page }) => {
    const roleLookup = waitForRoleLookup(page)

    await page.goto('/workouts')

    // The role is known now, so the absence asserted below is meaningful:
    // an unknown role would render no admin surface either.
    expect(await roleLookup).toBe('athlete')

    // The ordinary workouts list is on screen
    // (src/features/workouts/pages/WorkoutListPage.tsx:274-276).
    await expect(page.getByRole('heading', { level: 1, name: 'Workouts' })).toBeVisible()

    // The app's admin navigation entry is absent for a non-admin
    // (src/app/AppShell.tsx:66-72).
    await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)

    // The admin-only "Import" button of the workouts list is absent too
    // (src/features/workouts/pages/WorkoutListPage.tsx:258,279-282).
    await expect(page.getByRole('button', { name: 'Import' })).toHaveCount(0)
  })

  test('the role comes from the database, not from the token', async ({ page }) => {
    const roleLookup = waitForRoleLookup(page)

    await page.goto('/workouts')

    // The app asks the DATABASE for the role: the lookup is the RPC of
    // `public.current_user_role()` (src/features/auth/AuthContext.tsx:60),
    // and it answers "athlete" for the seeded athlete.
    expect(await roleLookup).toBe('athlete')

    // The token of that session carries no admin claim, and that is what
    // makes the absence asserted above meaningful: the app could not have
    // read "admin" out of it. The only "role" the token carries is the
    // PostgREST role of the request, and `user_metadata.role` — the claim the
    // app used to read — is not there at all
    // (src/features/auth/AuthContext.tsx:44-45).
    const claims = await readAccessTokenClaims(page)
    expect(claims.role).toBe('authenticated')
    expect(claims.user_metadata?.role ?? null).toBeNull()
  })
})
