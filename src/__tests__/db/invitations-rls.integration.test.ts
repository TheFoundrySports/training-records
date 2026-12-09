// @vitest-environment node
/**
 * Real-database test for the `public.invitations` RLS (go-live P0, S2).
 *
 * The unit tests cannot catch an RLS mistake: they mock the Supabase client.
 * This test runs against a real database and proves that
 *
 *   1. a client with only the public anon key reads zero rows from
 *      `invitations` — the token and the invited e-mail address are
 *      capabilities, not public data,
 *   2. an admin still reads the invitation rows it created, because the
 *      policy "Admins have full access to invitations" is untouched.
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

const stackIsUp = await isStackReachable()

if (!stackIsUp && isCI) {
  throw new Error(
    `The local Supabase stack is not reachable at ${SUPABASE_URL}. These tests must run against a real database in CI.`,
  )
}

const createdUserIds: string[] = []
const createdInvitationIds: string[] = []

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

/**
 * The trigger creates every profile as 'athlete'; promoting the admin is
 * what the admin-only `update-user-role` function does.
 */
async function promoteToAdmin(userId: string): Promise<void> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
    method: 'PATCH',
    headers: restHeaders(SERVICE_KEY),
    body: JSON.stringify({ role: 'admin' }),
  })
  expect(response.ok, 'could not promote the admin').toBe(true)
}

type Invitation = { id: string; email: string; status: string }

/**
 * An admin creates an invitation with its own session, exactly like the
 * browser does: the admin policy is "for all", so the admin may write and
 * read the invitation rows it owns.
 */
async function createInvitationAsAdmin(email: string): Promise<{
  adminId: string
  adminToken: string
  invitation: Invitation
}> {
  const admin = await createUser(email, 'admin')
  await promoteToAdmin(admin.id)
  const adminToken = await login(email)

  const response = await fetch(`${SUPABASE_URL}/rest/v1/invitations`, {
    method: 'POST',
    headers: { ...restHeaders(adminToken), Prefer: 'return=representation' },
    body: JSON.stringify({
      email,
      invited_by: admin.id,
      expires_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
    }),
  })
  const body = (await response.json()) as Invitation[]
  expect(response.ok, `could not create the invitation: ${JSON.stringify(body)}`).toBe(true)
  expect(Array.isArray(body)).toBe(true)
  createdInvitationIds.push(body[0].id)

  return { adminId: admin.id, adminToken, invitation: body[0] }
}

describe.skipIf(!stackIsUp)('invitations RLS (go-live P0, S2)', () => {
  const uniqueEmail = (prefix: string) =>
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`

  it('reads zero rows from invitations with the public anon key', async () => {
    // The row has to exist, otherwise "zero rows" would prove nothing: the
    // admin creates one invitation the anon client must not be able to see.
    const email = uniqueEmail('inv-anon')
    await createInvitationAsAdmin(email)

    const response = await fetch(`${SUPABASE_URL}/rest/v1/invitations?select=id,email,token`, {
      headers: restHeaders(ANON_KEY),
    })
    expect(response.ok, 'the anon read must not error').toBe(true)

    const rows = (await response.json()) as unknown[]
    expect(Array.isArray(rows)).toBe(true)
    expect(rows, 'the anon key must not read a single invitation row').toEqual([])
  })

  it('still lets an admin read the invitation rows it created', async () => {
    const email = uniqueEmail('inv-admin')
    const { adminId, adminToken, invitation } = await createInvitationAsAdmin(email)

    // The read the admin list does (src/features/admin/registration-settings/
    // hooks/useInvitations.ts): every row, no filter, with the admin's JWT.
    const response = await fetch(`${SUPABASE_URL}/rest/v1/invitations?select=id,email,status`, {
      headers: restHeaders(adminToken),
    })
    expect(response.ok, 'the admin read must not error').toBe(true)

    const rows = (await response.json()) as Invitation[]
    expect(rows.some((row) => row.id === invitation.id)).toBe(true)

    // And the row it owns is readable, with its own status.
    const own = await fetch(
      `${SUPABASE_URL}/rest/v1/invitations?invited_by=eq.${adminId}&select=id,email,status`,
      { headers: restHeaders(adminToken) },
    )
    const ownRows = (await own.json()) as Invitation[]
    expect(ownRows.length).toBe(1)
    expect(ownRows[0].id).toBe(invitation.id)
    expect(ownRows[0].email).toBe(email)
    expect(ownRows[0].status).toBe('pending')
  })

  afterAll(async () => {
    // The invitations reference the auth user, so the rows have to go first:
    // the foreign key has no ON DELETE CASCADE.
    await Promise.all(
      createdInvitationIds.map((id) =>
        fetch(`${SUPABASE_URL}/rest/v1/invitations?id=eq.${id}`, {
          method: 'DELETE',
          headers: restHeaders(SERVICE_KEY),
        }),
      ),
    )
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
