import { test as base, expect } from './fixtures/pages.fixture'
import type { APIRequestContext } from '@playwright/test'

/**
 * Password reset (T6) — the rules of S1 and S3:
 *
 *   S1: "A reset is requested, the mail cannot be sent and the failure is
 *        reported, the reset page is reached from the URL the app shows, the
 *        new password works and the old one is rejected."
 *   S3: "Assert the failure path and use the URL."
 *
 * One part of that rule cannot be taken literally, and the log of the feature
 * document says so (L25): the app shows NO reset URL, and it must not — the
 * URL may only reach the account owner's mailbox. The reset page is therefore
 * reached with a recovery token obtained the legitimate way (the admin API
 * call `request-password-reset` makes internally), and the rest of the rule
 * is asserted exactly as the app behaves.
 *
 * What the flow really does:
 *
 *  - the visitor asks for a reset on the Forgot Password page
 *    (`src/features/auth/pages/ForgotPasswordPage.tsx`), which calls the
 *    `request-password-reset` Edge Function through the shared helper
 *    (`src/lib/edge-function.ts:43-53`). The helper identifies a signed-out
 *    call with the anon key (`src/lib/edge-function.ts:41-48`), because the
 *    page is a public route and the visitor has no session;
 *  - `send-email` has no API key in this environment
 *    (`supabase/functions/send-email/index.ts:43-46`), so the mail CANNOT be
 *    sent: `request-password-reset` answers 500
 *    `{"error":{"code":"INTERNAL_ERROR","message":"Failed to send reset email"}}`
 *    (`supabase/functions/request-password-reset/index.ts:134-142`) and the
 *    page shows that failure
 *    (`src/features/auth/pages/ForgotPasswordPage.tsx:83-92`). That failure is
 *    the expected outcome here, and S3 asks for exactly this assertion;
 *  - the app does NOT surface a reset URL when the mail fails: the URL is only
 *    in the mail body
 *    (`supabase/functions/request-password-reset/index.ts:111-118`), and the
 *    Forgot Password page shows either "Check your email for a reset link."
 *    (`ForgotPasswordPage.tsx:55-61`) or the error. Surfacing a reset URL to
 *    an anonymous visitor would be a security defect — the invitation URL is
 *    shown to the ADMIN, the reset URL may only go to the account owner's
 *    mailbox — so the URL stays hidden (see `odd/tasks/auth-e2e.md`, log L25).
 *    This spec therefore obtains its recovery token the legitimate way: with
 *    the service-role key, `auth.admin.generateLink({ type: 'recovery' })`
 *    returns the link whose `hashed_token` is what `reset-password` resolves
 *    (`supabase/functions/reset-password/index.ts:112-120`) — the very call
 *    `request-password-reset` makes internally
 *    (`supabase/functions/request-password-reset/index.ts:100-103`);
 *  - the reset page sets the new password and reports the success
 *    (`src/features/auth/pages/ResetPasswordPage.tsx:94-102`), and the
 *    verification CONSUMES the token, so a link works exactly once.
 *
 * The throwaway user is the spec's own: it is created through the admin API
 * with a unique address per run and deleted again, so a second run starts
 * from the same state. The seeded users (`athlete1@example.com`,
 * `athlete2@example.com`, `admin@example.com`) are never touched: the other
 * auth specs authenticate with them.
 */

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321'

const ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ?? 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'

/**
 * The service-role key of the local stack: the well-known demo key that
 * `scripts/seed-users.sh` already hardcodes (scripts/seed-users.sh:35). The
 * environment variable wins, so the same spec runs on the CI runner, where
 * the key of the local stack is injected.
 */
const SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

/** The message `request-password-reset` answers when the mail cannot be sent. */
const SEND_FAILED_MESSAGE = 'Failed to send reset email'

/**
 * How long an assertion waits for the app to reach a state. The shared local
 * stack can be slow - three suites hammer the same edge runtime, whose Deno
 * isolates are killed when they overrun their CPU limit - so the wait is
 * longer than the default five seconds. Nothing is softened: the exact state
 * still has to be reached, and the wait is bounded.
 */
const APP_TIMEOUT = 15_000

/**
 * The two passwords of the throwaway user. Both satisfy the app's own
 * validator (`src/features/auth/lib/password-validation.ts:61-83`), and the
 * stricter rule of the edge function
 * (`supabase/functions/reset-password/index.ts:34-38`), which also asks for a
 * lowercase letter.
 */
const OLD_PASSWORD = 'OldPass123!'
const NEW_PASSWORD = 'NewPass123!'
const REPLAY_PASSWORD = 'AnotherPass123!'

interface ThrowawayUser {
  email: string
  id: string
}

function uniqueEmail(): string {
  return `e2e-reset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`
}

function adminHeaders(): Record<string, string> {
  return {
    apikey: SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
  }
}

/**
 * Creates the throwaway user through the admin API. The password is
 * confirmed, so the user can sign in straight away, and the database trigger
 * gives it the `athlete` role
 * (`supabase/migrations/20260404223748_create_profiles.sql:16-28`).
 */
async function createUser(request: APIRequestContext, email: string): Promise<string> {
  const response = await request.post(`${SUPABASE_URL}/auth/v1/admin/users`, {
    headers: adminHeaders(),
    data: { email, password: OLD_PASSWORD, email_confirm: true },
  })
  const body = (await response.json()) as { id?: string; msg?: string }
  expect(response.status(), `createUser(${email}) answered ${JSON.stringify(body)}`).toBe(200)
  expect(body.id, `createUser(${email}) answered ${JSON.stringify(body)}`).toBeTruthy()
  return body.id as string
}

/**
 * The legitimate way to get a recovery token: the same admin API call
 * `request-password-reset` makes internally
 * (`supabase/functions/request-password-reset/index.ts:100-103`). The
 * `hashed_token` of the answer is what the reset function resolves
 * (`supabase/functions/reset-password/index.ts:112-120`).
 */
async function generateRecoveryToken(request: APIRequestContext, email: string): Promise<string> {
  const response = await request.post(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    headers: adminHeaders(),
    data: { type: 'recovery', email },
  })
  const body = (await response.json()) as { hashed_token?: string; msg?: string }
  expect(response.status(), `generateLink(${email}) answered ${JSON.stringify(body)}`).toBe(200)
  expect(body.hashed_token, `generateLink(${email}) answered ${JSON.stringify(body)}`).toBeTruthy()
  return body.hashed_token as string
}

/** Removes the throwaway user; the profile row cascades with it. */
async function deleteUser(request: APIRequestContext, userId: string): Promise<void> {
  const response = await request.delete(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
    headers: adminHeaders(),
  })
  expect(response.status(), `deleteUser(${userId}) answered ${response.status()}`).toBe(200)
}

const test = base.extend<{ throwawayUser: ThrowawayUser; recoveryToken: string }>({
  // A user of the spec's own, unique per run and removed again afterwards.
  throwawayUser: async ({ request }, use) => {
    const email = uniqueEmail()
    const id = await createUser(request, email)
    await use({ email, id })
    await deleteUser(request, id)
  },
  // A recovery token for that user. Only the tests that need it ask for it.
  recoveryToken: async ({ request, throwawayUser }, use) => {
    await use(await generateRecoveryToken(request, throwawayUser.email))
  },
})

test.describe('Auth: password reset', () => {
  test('the reset request reaches the function and the page reports that the mail could not be sent', async ({
    page,
    throwawayUser,
    forgotPasswordPage,
  }) => {
    await forgotPasswordPage.goto()

    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/functions/v1/request-password-reset') &&
        response.request().method() === 'POST',
      // The function has to answer for the failure to be observed. The shared
      // local edge runtime can take seconds under load, so the wait is longer
      // than the default - but it is bounded, so a function that never
      // answers fails with a readable message instead of a test timeout.
      { timeout: 20_000 },
    )
    await forgotPasswordPage.requestReset(throwawayUser.email)
    const response = await responsePromise

    // ── 1. The request reaches the function ───────────────────────────────
    // The call is the app's own: a POST to the function with the address
    // (src/features/auth/hooks/useForgotPassword.ts:18-22, src/lib/edge-function.ts:43-53).
    expect(response.url()).toContain('/functions/v1/request-password-reset')
    expect(response.request().method()).toBe('POST')
    expect(JSON.parse(response.request().postData() ?? '{}')).toEqual({
      email: throwawayUser.email,
    })

    // A signed-out visitor has no session, so the call identifies itself
    // with the anon key — the two headers supabase-js sends when nobody is
    // signed in (src/lib/edge-function.ts:41-48).
    expect(response.request().headers().apikey).toBe(ANON_KEY)
    expect(response.request().headers().authorization).toBe(`Bearer ${ANON_KEY}`)

    // The function answered: the mail cannot be sent in this environment, so
    // the reset fails (supabase/functions/request-password-reset/index.ts:134-142).
    expect(response.status()).toBe(500)
    expect(await response.json()).toEqual({
      error: { code: 'INTERNAL_ERROR', message: SEND_FAILED_MESSAGE },
    })

    // ── 2. The page reports the failure ───────────────────────────────────
    // The error is rendered in the alert region
    // (src/features/auth/pages/ForgotPasswordPage.tsx:83-92).
    await forgotPasswordPage.expectError(SEND_FAILED_MESSAGE)

    // The success message is not shown: the request failed
    // (src/features/auth/pages/ForgotPasswordPage.tsx:55-61).
    await expect(forgotPasswordPage.successStatus).toHaveCount(0)

    // ── 3. No reset URL reaches the visitor ───────────────────────────────
    // The URL lives only in the mail body
    // (supabase/functions/request-password-reset/index.ts:111-118), and the
    // mail is never sent. Showing it here would hand a reset link to an
    // anonymous visitor, so it stays hidden (odd/tasks/auth-e2e.md, log L25).
    await expect(page.locator('a[href*="/reset-password"]')).toHaveCount(0)
  })

  test('a recovery token sets a new password and the page reports the success', async ({
    page,
    recoveryToken,
    resetPasswordPage,
  }) => {
    await resetPasswordPage.goto(recoveryToken)

    await resetPasswordPage.resetPasswordAndWait(NEW_PASSWORD)

    // The page reports the success
    // (src/features/auth/pages/ResetPasswordPage.tsx:94-102).
    await expect(resetPasswordPage.successStatus).toContainText('Password reset successful!')

    // And the app sends the visitor to the login page
    // (src/features/auth/pages/ResetPasswordPage.tsx:33-35).
    await expect(page).toHaveURL(/\/login\?reset=true/, { timeout: APP_TIMEOUT })
  })

  test('the new password logs in and the old one is rejected', async ({
    page,
    throwawayUser,
    recoveryToken,
    loginPage,
    resetPasswordPage,
  }) => {
    await resetPasswordPage.goto(recoveryToken)
    await resetPasswordPage.resetPasswordAndWait(NEW_PASSWORD)
    await expect(page).toHaveURL(/\/login\?reset=true/, { timeout: APP_TIMEOUT })

    // ── The OLD password is rejected ──────────────────────────────────────
    // The app answers a failed sign-in with its own message and stays on the
    // login page (src/features/auth/LoginPage.tsx:24-29).
    await loginPage.goto()
    await loginPage.login(throwawayUser.email, OLD_PASSWORD)
    await expect(loginPage.errorAlert).toContainText('Invalid email or password', {
      timeout: APP_TIMEOUT,
    })
    await expect(page).not.toHaveURL('/workouts', { timeout: APP_TIMEOUT })

    // ── The NEW password logs in ──────────────────────────────────────────
    // The app navigates to the workouts list (src/features/auth/LoginPage.tsx:32).
    await loginPage.login(throwawayUser.email, NEW_PASSWORD)
    await expect(page).toHaveURL('/workouts', { timeout: APP_TIMEOUT })
    await expect(page.getByRole('heading', { level: 1, name: 'Workouts' })).toBeVisible()
  })

  test('the recovery token is consumed: the same link cannot be used twice', async ({
    page,
    recoveryToken,
    resetPasswordPage,
  }) => {
    // The first use consumes the token: the verification resolves it to its
    // user and the token cannot be resolved a second time
    // (supabase/functions/reset-password/index.ts:112-120).
    await resetPasswordPage.goto(recoveryToken)
    await resetPasswordPage.resetPasswordAndWait(NEW_PASSWORD)
    await expect(page).toHaveURL(/\/login\?reset=true/, { timeout: APP_TIMEOUT })

    // The replay is rejected: the function answers 400 INVALID_TOKEN
    // (supabase/functions/reset-password/index.ts:118-121) and the page shows
    // that error (src/features/auth/pages/ResetPasswordPage.tsx:147-156).
    await resetPasswordPage.goto(recoveryToken)
    await resetPasswordPage.resetPassword(REPLAY_PASSWORD)
    await resetPasswordPage.expectError('Reset link is invalid or has expired')

    // The replay did not set a password: the page is still the form, and the
    // app did not report a success
    // (src/features/auth/pages/ResetPasswordPage.tsx:94-102).
    await expect(resetPasswordPage.successStatus).toHaveCount(0)
  })
})
