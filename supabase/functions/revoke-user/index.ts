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

Deno.serve(async (req) => {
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

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey)

  // Client with user's token to verify identity
  const supabaseUser = createClient(supabaseUrl, serviceRoleKey, {
    global: { headers: { Authorization: authHeader } },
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
  let action: string
  try {
    const body = (await req.json()) as { user_id?: string; action?: string }
    userId = body.user_id ?? ''
    action = body.action ?? ''
  } catch {
    return errorResponse('BAD_REQUEST', 'Invalid JSON body', 400)
  }

  if (!userId) {
    return errorResponse('BAD_REQUEST', 'user_id is required', 400)
  }

  if (action !== 'ban' && action !== 'unban') {
    return errorResponse('BAD_REQUEST', 'action must be "ban" or "unban"', 400)
  }

  // Verify target user exists
  const { data: targetUser, error: targetError } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (targetError || !targetUser) {
    return errorResponse('USER_NOT_FOUND', 'Target user not found', 404)
  }

  // Perform ban/unban
  const banDuration = action === 'ban' ? '87600h' : 'none'

  const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    ban_duration: banDuration,
    data: action === 'ban'
      ? { ...targetUser.user?.user_metadata, banned: true, banned_at: new Date().toISOString() }
      : { ...targetUser.user?.user_metadata, banned: false, banned_at: null },
  })

  if (updateError) {
    return errorResponse('INTERNAL_ERROR', 'Failed to update user', 500)
  }

  return jsonResponse({ success: true, action })
})