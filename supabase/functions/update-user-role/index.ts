// @ts-nocheck — Deno global types not available in editor
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function errorResponse(code: string, message: string, status: number) {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// ── Admin check ─────────────────────────────────────────────────────────────

/**
 * The caller's role is resolved in one place: `public.current_user_role()`
 * reads `public.profiles.role` for the caller (see
 * supabase/migrations/20261129000000_profiles_rls_hardening.sql). The client
 * carries the caller's own JWT, so the function runs as the caller.
 */
async function isAdmin(supabaseUser: ReturnType<typeof createClient>): Promise<boolean> {
  const { data, error } = await supabaseUser.rpc('current_user_role')

  if (error) {
    console.error('Could not resolve the caller role:', error.message)
    return false
  }

  return (data as string | null) === 'admin'
}

// ── Main handler ─────────────────────────────────────────────────────────────

/**
 * Creates a Supabase client. The test double can only be used when it is
 * enabled explicitly: the mere presence of a global must not be able to swap
 * the client that performs the privileged reads and writes of this function.
 */
function createSupabaseClient(
  supabaseUrl: string,
  serviceRoleKey: string,
  headers?: Record<string, string>,
) {
  const allowTestClient = Deno.env.get('ALLOW_TEST_SUPABASE_CLIENT') === 'true'
  if (allowTestClient && typeof globalThis.__TEST_SUPABASE__ !== 'undefined') {
    // @ts-ignore
    return globalThis.__TEST_SUPABASE__
  }
  return createClient(supabaseUrl, serviceRoleKey, headers ? { global: { headers } } : undefined)
}

// Handler function for testing - exported as default
export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return errorResponse('METHOD_NOT_ALLOWED', `Method ${req.method} not allowed`, 405)
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return errorResponse('UNAUTHORIZED', 'Missing auth token', 401)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  // Service-role client bypasses RLS for writes
  const supabaseAdmin = createSupabaseClient(supabaseUrl, serviceRoleKey)

  // Client with user's token to verify identity
  const supabaseUser = createSupabaseClient(supabaseUrl, serviceRoleKey, {
    Authorization: authHeader,
  })

  // Validate calling user
  const {
    data: { user },
    error: authError,
  } = await supabaseUser.auth.getUser()
  if (authError || !user) {
    return errorResponse('UNAUTHORIZED', 'Invalid or expired token', 401)
  }

  // Verify caller is admin
  const callerIsAdmin = await isAdmin(supabaseUser)
  if (!callerIsAdmin) {
    return errorResponse('FORBIDDEN', 'Admin only', 403)
  }

  // Parse body
  let userId: string
  let role: string
  try {
    const body = (await req.json()) as { user_id?: string; role?: string }
    userId = body.user_id ?? ''
    role = body.role ?? ''
  } catch {
    return errorResponse('BAD_REQUEST', 'Invalid JSON body', 400)
  }

  if (!userId) {
    return errorResponse('BAD_REQUEST', 'user_id is required', 400)
  }

  if (role !== 'admin' && role !== 'athlete') {
    return errorResponse('INVALID_ROLE', 'Role must be admin or athlete', 400)
  }

  // Verify target user exists
  const { data: targetUser, error: targetError } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (targetError || !targetUser) {
    return errorResponse('USER_NOT_FOUND', 'Target user not found', 404)
  }

  // Step 1: Update profiles.role
  // The rollback value is the role the database holds right now, not the JWT
  // claim: the database is the source of truth and the claim can be stale.
  const { data: previousProfile, error: previousProfileError } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle()

  if (previousProfileError) {
    return errorResponse('INTERNAL_ERROR', 'Failed to read the current profiles.role', 500)
  }

  const previousRole: 'athlete' | 'admin' = previousProfile?.role === 'admin' ? 'admin' : 'athlete'

  const { error: profileError } = await supabaseAdmin
    .from('profiles')
    .update({ role })
    .eq('id', userId)

  if (profileError) {
    return errorResponse('INTERNAL_ERROR', 'Failed to update profiles.role', 500)
  }

  // Step 2: Update auth.users.user_metadata via Admin API
  const currentMetadata = (targetUser.user?.user_metadata ?? {}) as Record<string, unknown>
  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    data: { ...currentMetadata, role },
  })

  if (metaError) {
    // Rollback: revert profiles.role to the role it had in the database, but
    // only if the row still holds the role this request wrote, so a change that
    // happened in the meantime is never overwritten.
    const { error: rollbackError } = await supabaseAdmin
      .from('profiles')
      .update({ role: previousRole })
      .eq('id', userId)
      .eq('role', role)

    if (rollbackError) {
      return errorResponse(
        'INTERNAL_ERROR',
        `Failed to update user_metadata and the rollback failed: ${rollbackError.message}`,
        500,
      )
    }

    // The rollback is conditional, so it can match no row: when the role was
    // changed by someone else in the meantime it must be left as it is. Report
    // what actually happened instead of claiming a rollback that did not occur.
    const { data: currentProfile } = await supabaseAdmin
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle()

    if (currentProfile && currentProfile.role !== previousRole) {
      return errorResponse(
        'INTERNAL_ERROR',
        'Failed to update user_metadata; the role was changed by someone else and was left as it is',
        500,
      )
    }

    return errorResponse('INTERNAL_ERROR', 'Failed to update user_metadata, rolled back profiles.role', 500)
  }

  return jsonResponse({ success: true, role })
}

// Only start server if this is the main module
if (typeof Deno !== 'undefined' && Deno.serve) {
  Deno.serve(async (req) => {
    return handler(req)
  })
}