import { test, expect } from '@playwright/test'

/**
 * The `send-email` relay is a service-role function (S3) — the rule:
 *
 *   "A POST without a valid service-role bearer must be rejected."
 *
 * What the relay is and who may use it:
 *  - `send-email` is not a public function. It is the mail relay the other
 *    Edge Functions call to reach the mail provider
 *    (`supabase/functions/send-email/index.ts`), and every caller of it is a
 *    function that holds the service-role key
 *    (`supabase/functions/create-invite/index.ts:155-160`,
 *    `supabase/functions/request-password-reset/index.ts:121-126`). No
 *    browser code calls it;
 *  - without a check, any caller could POST `{ to, subject, html }` and the
 *    function would relay it through the project's mail account. That is an
 *    open relay, and the production deployment has a real provider key.
 *
 * Why the assertions are on the BODY and not only on the status:
 *
 *   The gateway can answer an anonymous call itself, with a 401 of its own,
 *   before the function ever runs. Such an answer would make a status-only
 *   assertion pass while the FUNCTION is still wide open — a green that
 *   proves nothing. So every assertion below pins the answer the FUNCTION
 *   itself produces: the `{ "error": { "code", "message" } }` shape of
 *   `errorResponse` (`supabase/functions/send-email/index.ts:23-28`). A
 *   gateway answer has a different body, so it cannot satisfy them.
 *
 *   The local run therefore serves the functions with `--no-verify-jwt`
 *   (what `scripts/dev.sh:97` does), so that the gateway never decides and
 *   the function's own check is what is exercised. The CI job serves the
 *   functions with the gateway's JWT verification ON
 *   (`.github/workflows/ci.yml:168-172`); the same body assertion holds
 *   there, because the request that carries the project's own publishable
 *   key is forwarded to the function (the key is the credential the gateway
 *   knows, it is not a forged JWT).
 *
 * What the three tests prove:
 *  1. an anonymous POST is rejected by the function itself;
 *  2. a GET is still answered with the method error, BEFORE any
 *     authorization check — the readiness probe of the CI job sends only an
 *     `apikey` header and expects 405
 *     (`.github/workflows/ci.yml:173-190`), so the check may not come first;
 *  3. a caller that DOES hold the service-role key still reaches the relay:
 *     the guard lets it through and the function answers with its own
 *     provider error. The address is deliberately invalid, so a stack that
 *     DOES have a provider key answers the format error instead of sending
 *     a mail.
 */

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321'

/**
 * The anon key of the local stack: the publishable key the app sends when
 * nobody is signed in (`src/lib/edge-function.ts:41-48, 92-100`). The
 * environment variable wins, so the same spec runs on the CI runner.
 */
const ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ?? 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'

/**
 * The service-role key of the local stack: the well-known demo key that
 * `scripts/seed-users.sh` already hardcodes (scripts/seed-users.sh:35) and
 * that `e2e/reset.spec.ts` uses for the same reason. The environment
 * variable wins, so the same spec runs on the CI runner.
 */
const SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

/** The body the function answers when the caller is not the service role. */
const UNAUTHORIZED_BODY = {
  error: { code: 'UNAUTHORIZED', message: 'Service role authorization required' },
}

test.describe('send-email: the relay belongs to the service role', () => {
  test('an anonymous POST is rejected by the function itself', async ({ request }) => {
    const response = await request.post(`${SUPABASE_URL}/functions/v1/send-email`, {
      headers: {
        apikey: ANON_KEY,
        Authorization: `Bearer ${ANON_KEY}`,
        'Content-Type': 'application/json',
      },
      data: {
        to: 'someone@example.com',
        subject: 'Anything',
        html: '<p>Anything</p>',
      },
    })

    // The request is refused…
    expect(response.status()).toBe(401)

    // …and the body is the FUNCTION's own answer, not a gateway answer. The
    // whole point of the body assertion: a gateway that refused the call
    // itself would answer with a different body, and a green here then
    // proves that the FUNCTION refused it.
    expect(await response.json()).toEqual(UNAUTHORIZED_BODY)
  })

  test('a GET is still answered with the method error', async ({ request }) => {
    // The readiness probe of the CI job sends only an `apikey` header and
    // expects 405 (`.github/workflows/ci.yml:173-190`), so the method check
    // comes before the authorization check.
    const response = await request.get(`${SUPABASE_URL}/functions/v1/send-email`, {
      headers: { apikey: ANON_KEY },
    })

    expect(response.status()).toBe(405)
    expect(await response.json()).toEqual({
      error: { code: 'METHOD_NOT_ALLOWED', message: 'Method GET not allowed' },
    })
  })

  test('a service-role caller still reaches the relay', async ({ request }) => {
    const response = await request.post(`${SUPABASE_URL}/functions/v1/send-email`, {
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      // An invalid address on purpose: the guard is what is under test, and a
      // stack that does have a provider key answers the format error
      // instead of sending a mail to a real inbox.
      data: { to: 'not-an-address', subject: 'Anything', html: '<p>Anything</p>' },
    })

    const body = await response.json()

    // The guard let the request through: the answer is the function's own,
    // and not the unauthorized one.
    expect(response.status()).not.toBe(401)
    expect(body).not.toEqual(UNAUTHORIZED_BODY)

    // The function answered with its own body: the local stack has no mail
    // provider key, so the relay stops at the provider check
    // (supabase/functions/send-email/index.ts), and a stack that has one
    // stops at the format check instead. Both are the function's own
    // answers, and neither sends a mail.
    expect([
      { error: { code: 'INTERNAL_ERROR', message: 'Resend API key not configured' } },
      { error: { code: 'BAD_REQUEST', message: 'Invalid email address format' } },
    ]).toContainEqual(body)
  })
})
