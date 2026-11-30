// @ts-nocheck — Deno global types not available in editor
/**
 * Unit tests for the update-user-role Edge Function.
 *
 * They pin the rollback contract: when the `user_metadata` write fails, the
 * response says what actually happened to `profiles.role`, and never claims a
 * rollback that did not occur.
 *
 * Run with:
 *   cd supabase/functions/update-user-role
 *   deno test --allow-all index.test.ts
 */

import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts'
import handler from './index.ts'

interface MockOptions {
  previousRole?: 'athlete' | 'admin'
  /** False simulates a change that happened underneath: the rollback matches no row. */
  rollbackMatches?: boolean
  rollbackError?: { message: string } | null
  metadataError?: { message: string } | null
}

function makeMockSupabase(opts: MockOptions = {}) {
  const {
    previousRole = 'athlete',
    rollbackMatches = true,
    rollbackError = null,
    metadataError = { message: 'metadata write failed' },
  } = opts

  const calls = {
    roleWrites: [] as Array<Record<string, unknown>>,
  }

  // The role the row holds right now.
  let roleNow = previousRole

  const builder = (result: { data: unknown; error: unknown }) => {
    const b: Record<string, unknown> = {
      eq: () => builder(result),
      maybeSingle: () => Promise.resolve(result),
      select: () => builder({ data: { role: roleNow }, error: null }),
      update: (values: Record<string, unknown>) => {
        calls.roleWrites.push(values)
        const isRollback = calls.roleWrites.length > 1
        if (!isRollback) {
          // The role this request wrote.
          roleNow = values.role as string
        } else if (rollbackMatches) {
          // The rollback fired: the row held the role this request wrote.
          roleNow = values.role as string
        }
        return builder({ data: null, error: isRollback ? rollbackError : null })
      },
    }
    b.then = (resolve: (value: unknown) => void, reject: (reason: unknown) => void) =>
      Promise.resolve(result).then(resolve, reject)
    return b
  }

  const client = {
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: 'caller-1' } }, error: null }),
      admin: {
        getUserById: (id: string) =>
          Promise.resolve({
            data: { user: { id, user_metadata: { role: previousRole } } },
            error: null,
          }),
        updateUserById: () => Promise.resolve({ data: null, error: metadataError }),
      },
    },
    rpc: () => Promise.resolve({ data: 'admin', error: null }),
    from: () => builder({ data: { role: roleNow }, error: null }),
  }

  return { client, calls }
}

function stubEnv(allowTestClient = 'true') {
  const original = Deno.env.get.bind(Deno.env)
  // @ts-ignore Deno global
  Deno.env.get = (key: string) => {
    if (key === 'SUPABASE_URL') return 'http://localhost:54321'
    if (key === 'SUPABASE_SERVICE_ROLE_KEY') return 'service-role-key'
    if (key === 'ALLOW_TEST_SUPABASE_CLIENT') return allowTestClient
    return original(key)
  }
}

function restoreEnv() {
  Deno.env.get = Deno.env.get.bind(Deno.env)
}

function makeRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/functions/v1/update-user-role', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer caller-token' },
    body: JSON.stringify(body),
  })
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

Deno.test('update-user-role: reports the rollback when it really happened', async () => {
  await withMock({}, async ({ calls }) => {
    const resp = await handler(makeRequest({ user_id: 'target-1', role: 'admin' }))

    assertEquals(resp.status, 500)
    const body = await resp.json()
    assertEquals(body.error.code, 'INTERNAL_ERROR')
    assertEquals(body.error.message, 'Failed to update user_metadata, rolled back profiles.role')

    // The role was written and then put back.
    assertEquals(calls.roleWrites.length, 2)
    assertEquals(calls.roleWrites[0], { role: 'admin' })
    assertEquals(calls.roleWrites[1], { role: 'athlete' })
  })
})

Deno.test('update-user-role: does not claim a rollback when the row changed underneath', async () => {
  await withMock({ previousRole: 'athlete', rollbackMatches: false }, async ({ calls }) => {
    const resp = await handler(makeRequest({ user_id: 'target-1', role: 'admin' }))

    assertEquals(resp.status, 500)
    const body = await resp.json()
    assertEquals(
      body.error.message,
      'Failed to update user_metadata; the role was changed by someone else and was left as it is',
    )
    // The rollback was attempted, it just matched no row.
    assertEquals(calls.roleWrites.length, 2)
  })
})

Deno.test('update-user-role: reports a rollback that failed', async () => {
  await withMock({ rollbackError: { message: 'connection reset' } }, async () => {
    const resp = await handler(makeRequest({ user_id: 'target-1', role: 'admin' }))

    assertEquals(resp.status, 500)
    const body = await resp.json()
    assertEquals(
      body.error.message,
      'Failed to update user_metadata and the rollback failed: connection reset',
    )
  })
})

Deno.test('update-user-role: the test double is only used when it is enabled explicitly', async () => {
  // The seam must be behind an explicit flag: the mere presence of the global
  // must not be able to swap the client that performs the privileged writes.
  const source = await Deno.readTextFile(new URL('./index.ts', import.meta.url))

  assertEquals(source.includes("Deno.env.get('ALLOW_TEST_SUPABASE_CLIENT') === 'true'"), true)
  assertEquals(
    source.includes("typeof globalThis.__TEST_SUPABASE__ !== 'undefined'") &&
      source.indexOf('ALLOW_TEST_SUPABASE_CLIENT') < source.indexOf('__TEST_SUPABASE__'),
    true,
  )
})
