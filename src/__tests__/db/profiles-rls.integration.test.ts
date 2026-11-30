// @vitest-environment node
/**
 * Real-database test for the `public.profiles` RLS (issue #120).
 *
 * The unit tests cannot catch an RLS mistake: they mock the Supabase client.
 * This test runs against a real database and proves that
 *
 *   1. an athlete cannot promote itself to admin (the regression of #120),
 *   2. an athlete reads only its own profile row,
 *   3. an admin still reads every profile row,
 *   4. `public.current_user_role()` resolves the caller's role for the browser,
 *   5. registration still produces the athlete role and a working login.
 *
 * It talks to the local Supabase stack with the same well-known development
 * keys that `scripts/seed-users.sh` already uses. In CI the stack is started
 * by the workflow, so these tests run there; on a machine without the stack
 * they are skipped — unless CI is set, where a missing stack is an error
 * rather than a silent pass.
 */

import { afterAll, describe, expect, it } from 'vitest'

const SUPABASE_URL = process.env.SUPABASE_TEST_URL ?? 'http://127.0.0.1:54321'
const ANON_KEY =
  process.env.SUPABASE_TEST_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE_KEY =
  process.env.SUPABASE_TEST_SERVICE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const PASSWORD = 'Password123!'

// Any CI value counts as CI, not only the string 'true': a self-hosted runner
// with CI=1 must not skip the proof.
const isCI = (() => {
  const value = process.env.CI
  if (value === undefined || value === '') return false
  return value !== 'false' && value !== '0'
})()

async function isStackReachable(): Promise<boolean> {
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: ANON_KEY } })
    return response.ok
  } catch {
    return false
  }
}

/**
 * Is the edge runtime serving `register-user`? The function only answers POST,
 * so a GET that comes back as "method not allowed" means it is served.
 */
async function isRegisterUserServed(): Promise<boolean> {
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/register-user`, {
      method: 'GET',
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
    })
    return response.status === 405
  } catch {
    return false
  }
}

const stackIsUp = await isStackReachable()
const edgeRuntimeIsServed = stackIsUp ? await isRegisterUserServed() : false

if (!stackIsUp && isCI) {
  throw new Error(
    `The local Supabase stack is not reachable at ${SUPABASE_URL}. These tests must run against a real database in CI.`,
  )
}

const createdUserIds: string[] = []

function restHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: ANON_KEY,
    'Content-Type': 'application/json',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

/** Mirrors what the `register-user` Edge Function does. */
async function createUser(
  email: string,
  role: 'athlete' | 'admin',
): Promise<{ id: string; user_metadata: Record<string, unknown> }> {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { role },
    }),
  })
  const body = await response.json()
  expect(response.ok, `could not create ${email}: ${JSON.stringify(body)}`).toBe(true)
  createdUserIds.push(body.id)
  return body
}

async function login(email: string): Promise<string> {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  })
  const body = await response.json()
  expect(response.ok, `could not log in as ${email}: ${JSON.stringify(body)}`).toBe(true)
  return body.access_token as string
}

async function readProfileRole(userId: string): Promise<string | null> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=role`, {
    headers: restHeaders(SERVICE_KEY),
  })
  const rows = await response.json()
  return rows[0]?.role ?? null
}

describe.skipIf(!stackIsUp)('profiles RLS (issue #120)', () => {
  const uniqueEmail = (prefix: string) =>
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`

  it('refuses an athlete that tries to promote itself to admin', async () => {
    const email = uniqueEmail('rls-athlete')
    const athlete = await createUser(email, 'athlete')
    const token = await login(email)

    const response = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${athlete.id}`, {
      method: 'PATCH',
      headers: restHeaders(token),
      body: JSON.stringify({ role: 'admin' }),
    })

    expect(response.ok, 'the write must be rejected').toBe(false)
    expect(await readProfileRole(athlete.id)).toBe('athlete')
  })

  it('lets an athlete read only its own profile row', async () => {
    const email = uniqueEmail('rls-athlete')
    const athlete = await createUser(email, 'athlete')
    const token = await login(email)

    const response = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=id,role`, {
      headers: restHeaders(token),
    })
    const rows = await response.json()

    expect(Array.isArray(rows)).toBe(true)
    expect(rows.map((row: { id: string }) => row.id)).toEqual([athlete.id])
  })

  it('still lets an admin read every profile row', async () => {
    const email = uniqueEmail('rls-admin')
    const admin = await createUser(email, 'admin')
    // The trigger creates every profile as 'athlete'; promoting the admin is
    // what the admin-only `update-user-role` function does.
    const promote = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${admin.id}`, {
      method: 'PATCH',
      headers: restHeaders(SERVICE_KEY),
      body: JSON.stringify({ role: 'admin' }),
    })
    expect(promote.ok).toBe(true)

    const token = await login(email)
    const response = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=id,role`, {
      headers: restHeaders(token),
    })
    const rows = await response.json()

    // Compared with the service-role count, so the test does not depend on the
    // rows the other cases leave behind.
    const total = (await (
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=id`, { headers: restHeaders(SERVICE_KEY) })
    ).json()) as unknown[]

    expect(rows.length).toBe(total.length)
    expect(rows.some((row: { id: string }) => row.id === admin.id)).toBe(true)
  })

  it('leaves no write privilege on profiles for the client roles', async () => {
    const email = uniqueEmail('rls-athlete')
    const athlete = await createUser(email, 'athlete')
    const token = await login(email)

    const attempts: Array<[string, string, unknown]> = [
      ['PATCH', `${SUPABASE_URL}/rest/v1/profiles?id=eq.${athlete.id}`, { role: 'admin' }],
      ['POST', `${SUPABASE_URL}/rest/v1/profiles`, { id: athlete.id, role: 'admin' }],
      ['DELETE', `${SUPABASE_URL}/rest/v1/profiles?id=eq.${athlete.id}`, undefined],
    ]

    for (const [method, url, body] of attempts) {
      const response = await fetch(url, {
        method,
        headers: restHeaders(token),
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      expect(response.status, `${method} must be rejected`).toBe(403)
    }

    expect(await readProfileRole(athlete.id)).toBe('athlete')
  })

  it('resolves the caller role through current_user_role()', async () => {
    const athleteEmail = uniqueEmail('rls-athlete')
    const adminEmail = uniqueEmail('rls-admin')
    const athlete = await createUser(athleteEmail, 'athlete')
    const admin = await createUser(adminEmail, 'admin')
    await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${admin.id}`, {
      method: 'PATCH',
      headers: restHeaders(SERVICE_KEY),
      body: JSON.stringify({ role: 'admin' }),
    })

    const athleteToken = await login(athleteEmail)
    const athleteRole = await fetch(`${SUPABASE_URL}/rest/v1/rpc/current_user_role`, {
      headers: restHeaders(athleteToken),
    })
    expect(await athleteRole.json()).toBe('athlete')

    const adminToken = await login(adminEmail)
    const adminRole = await fetch(`${SUPABASE_URL}/rest/v1/rpc/current_user_role`, {
      headers: restHeaders(adminToken),
    })
    expect(await adminRole.json()).toBe('admin')
    expect(athlete.id).not.toBe(admin.id)
  })

  it('creates the athlete role on registration and allows the login', async () => {
    const email = uniqueEmail('rls-athlete')
    const user = await createUser(email, 'athlete')

    expect(await readProfileRole(user.id)).toBe('athlete')

    const token = await login(email)
    expect(token).toBeTruthy()

    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    ) as { user_metadata?: { role?: string } }
    expect(payload.user_metadata?.role).toBe('athlete')
  })

  it('registers through the register-user Edge Function and lands on the athlete role', async (ctx) => {
    if (!edgeRuntimeIsServed) {
      // In CI the runtime has to be serving the function: a silent skip would
      // leave the registration path unproved.
      if (isCI) {
        throw new Error(
          'The edge runtime is not serving register-user. The CI job has to start it before the tests.',
        )
      }
      ctx.skip()
      return
    }

    const email = uniqueEmail('fn-register')

    // The call the app makes: the register-user Edge Function, with the anon
    // key, exactly like supabase.functions.invoke does.
    const response = await fetch(`${SUPABASE_URL}/functions/v1/register-user`, {
      method: 'POST',
      headers: restHeaders(ANON_KEY),
      body: JSON.stringify({ email, password: PASSWORD }),
    })
    const body = (await response.json()) as { success?: boolean; user_id?: string; error?: unknown }

    expect(response.ok, `register-user failed: ${JSON.stringify(body)}`).toBe(true)
    expect(body.success).toBe(true)

    const userId = body.user_id ?? ''
    expect(userId).toBeTruthy()
    createdUserIds.push(userId)

    // The trigger gave the new user the athlete role...
    expect(await readProfileRole(userId)).toBe('athlete')

    // ...and the user can log in with it.
    const token = await login(email)
    expect(token).toBeTruthy()
  })

  afterAll(async () => {
    await Promise.all(
      createdUserIds.map((id) =>
        fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
          method: 'DELETE',
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
        }),
      ),
    )
  })
})
