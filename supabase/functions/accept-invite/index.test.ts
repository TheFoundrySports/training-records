// @ts-nocheck — Deno global types not available in editor
/**
 * Unit tests for accept-invite Edge Function.
 *
 * Run with:
 *   cd supabase/functions/accept-invite
 *   deno test --allow-all index.test.ts
 */

import { assertEquals, assertExists } from 'https://deno.land/std@0.208.0/assert/mod.ts'
import handler from './index.ts'

// ── Types for mock ─────────────────────────────────────────────────────────────

interface MockInvitation {
  id: string
  email: string
  status: string
  expires_at: string
}

interface MockUser {
  id: string
  email: string
  user_metadata: Record<string, unknown>
}

interface MockOptions {
  invitation?: MockInvitation | null
  invitationError?: boolean
  existingUser?: MockUser | null
  profileRole?: 'athlete' | 'admin' | null
  profileError?: boolean
  updateError?: boolean
  createError?: boolean
}

// ── Mock factory ─────────────────────────────────────────────────────────────

function makeMockSupabase(opts: MockOptions = {}) {
  const {
    invitation = {
      id: 'invitation-abc',
      email: 'invited@example.com',
      status: 'pending',
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    },
    invitationError = false,
    existingUser = null,
    profileRole = 'athlete',
    profileError = false,
    updateError = false,
    createError = false,
  } = opts

  const calls = {
    updateUserById: [] as Array<{ id: string; payload: Record<string, unknown> }>,
    createUser: [] as Array<Record<string, unknown>>,
    updateProfiles: [] as Array<{ role: string }>,
    profileReads: 0,
  }

  const client = {
    auth: {
      admin: {
        listUsers: () =>
          Promise.resolve({
            data: { users: existingUser ? [existingUser] : [] },
            error: null,
          }),
        updateUserById: (id: string, payload: Record<string, unknown>) => {
          calls.updateUserById.push({ id, payload })
          return updateError
            ? Promise.resolve({ data: null, error: { message: 'update failed' } })
            : Promise.resolve({ data: { id }, error: null })
        },
        createUser: (payload: Record<string, unknown>) => {
          calls.createUser.push(payload)
          return createError
            ? Promise.resolve({ data: null, error: { message: 'create failed' } })
            : Promise.resolve({ data: { id: 'new-user-abc' }, error: null })
        },
      },
    },
    from: (table: string) => {
      if (table === 'invitations') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: () =>
                  invitationError
                    ? Promise.resolve({ data: null, error: { message: 'query failed' } })
                    : Promise.resolve({ data: invitation, error: null }),
              }),
            }),
          }),
          update: () => ({
            eq: () => Promise.resolve({ data: null, error: null }),
          }),
        }
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => {
              calls.profileReads += 1
              return {
                maybeSingle: () =>
                  profileError
                    ? Promise.resolve({ data: null, error: { message: 'profile read failed' } })
                    : Promise.resolve({
                        data: profileRole ? { id: 'user-123', role: profileRole } : null,
                        error: null,
                      }),
              }
            },
          }),
          update: (values: { role: string }) => ({
            eq: () => {
              calls.updateProfiles.push(values)
              return Promise.resolve({ data: null, error: null })
            },
          }),
        }
      }
      return {}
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
  return new Request('http://localhost/functions/v1/accept-invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// ── Tests ──────────────────────────────────────────────────────────────────────

Deno.test('accept-invite: keeps the other metadata of an existing user', async () => {
  stubEnv()
  try {
    const { client, calls } = makeMockSupabase({
      existingUser: {
        id: 'user-123',
        email: 'invited@example.com',
        user_metadata: { role: 'admin', first_name: 'Ada', onboarding_step: 2 },
      },
    })
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({ token: 'valid-token', password: 'SecurePass123!' }))

    assertEquals(resp.status, 200)
    const body = await resp.json()
    assertEquals(body.success, true)
    assertEquals(body.user_id, 'user-123')

    assertEquals(calls.updateUserById.length, 1)
    assertEquals(calls.updateUserById[0].id, 'user-123')
    assertEquals(calls.updateUserById[0].payload.password, 'SecurePass123!')
    // Only the password is sent: the metadata (the role included) belongs to
    // the database and is left exactly as it is.
    assertEquals(calls.updateUserById[0].payload.user_metadata, undefined)
    assertEquals(calls.updateProfiles.length, 0)
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: does not touch the role of an existing user', async () => {
  stubEnv()
  try {
    const { client, calls } = makeMockSupabase({
      existingUser: {
        id: 'user-123',
        email: 'invited@example.com',
        user_metadata: {},
      },
    })
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({ token: 'valid-token', password: 'SecurePass123!' }))

    assertEquals(resp.status, 200)
    assertEquals(calls.updateUserById[0].payload.user_metadata, undefined)
    assertEquals(calls.updateProfiles.length, 0)
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: never demotes an admin who accepts an invitation', async () => {
  stubEnv()
  try {
    const { client, calls } = makeMockSupabase({
      existingUser: {
        id: 'user-123',
        email: 'invited@example.com',
        user_metadata: { role: 'admin' },
      },
      profileRole: 'admin',
    })
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({ token: 'valid-token', password: 'SecurePass123!' }))

    assertEquals(resp.status, 200)
    // Only the password is set: the role belongs to the database, so accepting
    // an invitation resolves no role, writes no role and keeps the metadata.
    assertEquals(calls.updateProfiles.length, 0)
    assertEquals(calls.updateUserById.length, 1)
    assertEquals(calls.updateUserById[0].payload.password, 'SecurePass123!')
    assertEquals(calls.updateUserById[0].payload.user_metadata, undefined)
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: does not read the role of the invited user', async () => {
  stubEnv()
  try {
    const { client, calls } = makeMockSupabase({
      existingUser: {
        id: 'user-123',
        email: 'invited@example.com',
        user_metadata: { role: 'admin', first_name: 'Ada' },
      },
    })
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({ token: 'valid-token', password: 'SecurePass123!' }))

    assertEquals(resp.status, 200)
    // The role is resolved in one place (public.current_user_role()), so this
    // function never reads profiles.role itself.
    assertEquals(calls.profileReads, 0)
    assertEquals(calls.updateProfiles.length, 0)
    assertEquals(calls.updateUserById[0].payload.user_metadata, undefined)
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: creates a new user with the athlete role', async () => {
  stubEnv()
  try {
    const { client, calls } = makeMockSupabase({})
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({ token: 'valid-token', password: 'SecurePass123!' }))

    assertEquals(resp.status, 200)
    const body = await resp.json()
    assertEquals(body.success, true)
    assertExists(body.user_id)

    assertEquals(calls.createUser.length, 1)
    assertEquals(calls.createUser[0].email, 'invited@example.com')
    assertEquals(calls.createUser[0].user_metadata, { role: 'athlete' })
    assertEquals(calls.updateUserById.length, 0)
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: rejects an invalid invitation token', async () => {
  stubEnv()
  try {
    const { client, calls } = makeMockSupabase({ invitation: null })
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({ token: 'unknown-token', password: 'SecurePass123!' }))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertEquals(body.error.code, 'INVALID_TOKEN')
    assertEquals(calls.createUser.length, 0)
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: rejects an expired invitation token', async () => {
  stubEnv()
  try {
    const { client } = makeMockSupabase({
      invitation: {
        id: 'invitation-abc',
        email: 'invited@example.com',
        status: 'pending',
        expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
      },
    })
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({ token: 'expired-token', password: 'SecurePass123!' }))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertEquals(body.error.code, 'TOKEN_EXPIRED')
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: rejects a request without token and password', async () => {
  stubEnv()
  try {
    const { client } = makeMockSupabase({})
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(makeRequest({}))

    assertEquals(resp.status, 400)
    const body = await resp.json()
    assertEquals(body.error.code, 'BAD_REQUEST')
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})

Deno.test('accept-invite: rejects a request that is not a POST', async () => {
  stubEnv()
  try {
    const { client } = makeMockSupabase({})
    // @ts-ignore - module-level injection for testing
    globalThis.__TEST_SUPABASE__ = client

    const resp = await handler(
      new Request('http://localhost/functions/v1/accept-invite', { method: 'GET' }),
    )

    assertEquals(resp.status, 405)
    const body = await resp.json()
    assertEquals(body.error.code, 'METHOD_NOT_ALLOWED')
  } finally {
    // @ts-ignore - module-level injection for testing
    delete globalThis.__TEST_SUPABASE__
    restoreEnv()
  }
})
