// @ts-nocheck — Deno global types not available in editor
/**
 * Unit tests for reset-password Edge Function.
 *
 * Run with:
 *   cd supabase/functions/reset-password
 *   deno test --allow-all index.test.ts
 */

import { assertEquals, assertExists } from 'https://deno.land/std@0.208.0/assert/mod.ts'
import handler from './index.ts'

// ── Types for mock ─────────────────────────────────────────────────────────────

interface MockOptions {
  userId?: string
  userEmail?: string
  verifyTokenError?: boolean
  verifyTokenErrorMessage?: string
  updatePasswordError?: boolean
  updatePasswordErrorMessage?: string
}

// ── Mock factory ─────────────────────────────────────────────────────────────

/**
 * The double mirrors the installed client: `@supabase/auth-js` 2.106.2 has no
 * `auth.admin.getUserByLink`, and the API that resolves a recovery token to
 * its user is `auth.verifyOtp` with the recovery type.
 */
function makeMockSupabase(opts: MockOptions = {}) {
  const {
    userId = 'user-123',
    userEmail = 'test@example.com',
    verifyTokenError = false,
    verifyTokenErrorMessage = 'Invalid or expired token',
    updatePasswordError = false,
    updatePasswordErrorMessage = 'Failed to update password',
  } = opts

  const calls = {
    verifyOtp: [] as Array<{ token_hash: string; type: string }>,
    updateUserById: [] as Array<{ id: string; attributes: Record<string, unknown> }>,
  }

  const client = {
    auth: {
      verifyOtp: (params: { token_hash: string; type: string }) => {
        calls.verifyOtp.push(params)
        return verifyTokenError
          ? Promise.resolve({
              data: { user: null, session: null },
              error: { message: verifyTokenErrorMessage },
            })
          : Promise.resolve({
              data: { user: { id: userId, email: userEmail }, session: null },
              error: null,
            })
      },
      admin: {
        updateUserById: (id: string, attributes: Record<string, unknown>) => {
          calls.updateUserById.push({ id, attributes })
          return updatePasswordError
            ? Promise.resolve({ data: null, error: { message: updatePasswordErrorMessage } })
            : Promise.resolve({ data: { id }, error: null })
        },
      },
    },
  }

  return { client, calls }
}

// ── Environment stub ─────────────────────────────────────────────────────────

function stubEnv() {
  const original = Deno.env.get.bind(Deno.env)
  // @ts-ignore Deno global
  Deno.env.get = (key: string) => {
    if (key === 'SUPABASE_URL') return 'http://localhost:54321'
    if (key === 'SUPABASE_SERVICE_ROLE_KEY') return 'service-role-key'
    if (key === 'ALLOW_TEST_SUPABASE_CLIENT') return 'true'
    return original(key)
  }
}

function restoreEnv() {
  Deno.env.get = Deno.env.get.bind(Deno.env)
}

function makeRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/functions/v1/reset-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer service-role-key',
    },
    body: JSON.stringify(body),
  })
}

/** The request the reset page sends: the token of the reset link and the new password. */
function resetRequest(token: string, newPassword: string) {
  return makeRequest({ token, new_password: newPassword })
}

async function withMock<T>(
  opts: MockOptions,
  run: (mock: ReturnType<typeof makeMockSupabase>) => Promise<T>,
) {
  stubEnv()
  try {
    const mock = makeMockSupabase(opts)
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = mock.client
    return await run(mock)
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

Deno.test('reset-password: successfully resets password with valid token', async () => {
  await withMock({}, async () => {
    const resp = await handler(resetRequest('valid-token-abc123', 'SecurePass123!'))

    assertEquals(resp.status, 200)
    const body = await resp.json()
    assertEquals(body.success, true)
  })
})

Deno.test('reset-password: returns 400 for weak password - too short', async () => {
  await withMock({}, async () => {
    const resp = await handler(resetRequest('valid-token-abc123', 'Short1!'))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'WEAK_PASSWORD')
  })
})

Deno.test('reset-password: returns 400 for weak password - no uppercase', async () => {
  await withMock({}, async () => {
    const resp = await handler(resetRequest('valid-token-abc123', 'lowercase123!'))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'WEAK_PASSWORD')
  })
})

Deno.test('reset-password: returns 400 for weak password - no number', async () => {
  await withMock({}, async () => {
    const resp = await handler(resetRequest('valid-token-abc123', 'NoDigitsHere!'))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'WEAK_PASSWORD')
  })
})

Deno.test('reset-password: returns 400 for weak password - no symbol', async () => {
  await withMock({}, async () => {
    const resp = await handler(resetRequest('valid-token-abc123', 'NoSymbol123'))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'WEAK_PASSWORD')
  })
})

Deno.test('reset-password: returns 400 for missing token', async () => {
  await withMock({}, async () => {
    const resp = await handler(makeRequest({ new_password: 'SecurePass123!' }))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'BAD_REQUEST')
  })
})

Deno.test('reset-password: returns 400 for missing new_password', async () => {
  await withMock({}, async () => {
    const resp = await handler(makeRequest({ token: 'valid-token-abc123' }))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'BAD_REQUEST')
  })
})

Deno.test('reset-password: returns 400 for invalid JSON body', async () => {
  await withMock({}, async () => {
    const req = new Request('http://localhost/functions/v1/reset-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer service-role-key',
      },
      body: 'not valid json',
    })

    const resp = await handler(req)

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'BAD_REQUEST')
  })
})

Deno.test('reset-password: returns 400 for invalid/expired token', async () => {
  await withMock({ verifyTokenError: true }, async ({ calls }) => {
    const resp = await handler(resetRequest('expired-or-invalid-token', 'SecurePass123!'))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'INVALID_TOKEN')
    // A token that resolves to no user sets no password.
    assertEquals(calls.updateUserById.length, 0)
  })
})

Deno.test('reset-password: returns 500 when updateUserById fails', async () => {
  await withMock({ updatePasswordError: true }, async () => {
    const resp = await handler(resetRequest('valid-token-abc123', 'SecurePass123!'))

    assertEquals(resp.status, 500)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'INTERNAL_ERROR')
  })
})

Deno.test('reset-password: handles CORS preflight (OPTIONS)', async () => {
  await withMock({}, async () => {
    const req = new Request('http://localhost/functions/v1/reset-password', {
      method: 'OPTIONS',
    })

    const resp = await handler(req)

    assertEquals(resp.status, 200)
    assertEquals(resp.headers.get('Access-Control-Allow-Origin'), '*')
  })
})

Deno.test('reset-password: rejects a request that is not a POST', async () => {
  await withMock({}, async () => {
    const req = new Request('http://localhost/functions/v1/reset-password', { method: 'GET' })

    const resp = await handler(req)

    assertEquals(resp.status, 405)
    const body = await resp.json()
    assertExists(body.error)
    assertEquals(body.error.code, 'METHOD_NOT_ALLOWED')
  })
})

Deno.test('reset-password: accepts various valid symbol characters', async () => {
  await withMock({}, async () => {
    const symbols = [
      '!',
      '@',
      '#',
      '$',
      '%',
      '^',
      '&',
      '*',
      '(',
      ')',
      ',',
      '.',
      '?',
      '"',
      ':',
      '{',
      '}',
      '|',
      '<',
      '>',
    ]

    for (const symbol of symbols) {
      const password = `SecurePass1${symbol}`

      const resp = await handler(resetRequest('valid-token-abc123', password))

      assertEquals(resp.status, 200, `Failed for symbol: ${symbol}`)
    }
  })
})

// ── The token resolution ─────────────────────────────────────────────────────

Deno.test('reset-password: resolves the token with auth.verifyOtp (recovery)', async () => {
  await withMock({}, async ({ calls }) => {
    const resp = await handler(resetRequest('valid-token-abc123', 'SecurePass123!'))

    assertEquals(resp.status, 200)
    assertEquals(calls.verifyOtp.length, 1)
    assertEquals(calls.verifyOtp[0].token_hash, 'valid-token-abc123')
    assertEquals(calls.verifyOtp[0].type, 'recovery')
  })
})

Deno.test('reset-password: sets the password on the user the token resolved to', async () => {
  await withMock({ userId: 'user-abc', userEmail: 'owner@example.com' }, async ({ calls }) => {
    const resp = await handler(resetRequest('valid-token-abc123', 'SecurePass123!'))

    assertEquals(resp.status, 200)
    assertEquals(calls.updateUserById.length, 1)
    // The token decides the user: the password is never set on anybody else.
    assertEquals(calls.updateUserById[0].id, 'user-abc')
    assertEquals(calls.updateUserById[0].attributes.password, 'SecurePass123!')
  })
})

Deno.test('reset-password: the installed client has no auth.admin.getUserByLink', async () => {
  await withMock({}, async ({ client, calls }) => {
    // `@supabase/auth-js` 2.106.2 has no `getUserByLink`: calling it threw a
    // TypeError and the browser got a plain-text 500 instead of the JSON
    // error shape of this function.
    assertEquals(typeof client.auth.admin.getUserByLink, 'undefined')

    const resp = await handler(resetRequest('valid-token-abc123', 'SecurePass123!'))

    assertEquals(resp.status, 200)
    assertEquals(calls.verifyOtp.length, 1)
  })
})
