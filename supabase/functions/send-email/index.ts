// @ts-nocheck — Deno global types not available in editor
/**
 * send-email Edge Function
 *
 * Sends emails via Resend API.
 * Used by other edge functions for password reset and notification emails.
 *
 * The relay belongs to the service role: only a caller that holds the
 * service-role key may send mail through it (S3 of odd/tasks/v1-go-live-p0.md).
 */

// Pinned to an exact version: this function runs with the service-role key
// and the mail provider key, so the code that executes in production must not
// depend on whatever is published at deploy time.
import { Resend } from 'npm:resend@6.41.0'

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

// ── Authorization ───────────────────────────────────────────────────────────

/**
 * Compares two secrets without leaking them through the comparison.
 *
 * Both values are hashed first, so the comparison runs over two digests of
 * the same length and cannot leak the length of the key either.
 */
async function secretsMatch(received: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const [receivedDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(received)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ])

  const receivedBytes = new Uint8Array(receivedDigest)
  const expectedBytes = new Uint8Array(expectedDigest)

  let difference = 0
  for (let i = 0; i < receivedBytes.length; i++) {
    difference |= receivedBytes[i] ^ expectedBytes[i]
  }

  return difference === 0
}

/**
 * Whether the caller is the service role, the only role that may use the
 * mail relay.
 *
 * The expected key is read from the environment at runtime, never hardcoded
 * and never matched by its shape: the hosted project may use a `sb_secret_…`
 * key while the local stack uses a legacy JWT.
 *
 * The check fails closed: without the key in the environment nobody can be
 * the service role, so every request is refused. Neither the expected nor
 * the received key is ever logged.
 */
async function isServiceRoleRequest(req: Request): Promise<boolean> {
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!serviceRoleKey) {
    console.error('SUPABASE_SERVICE_ROLE_KEY not configured')
    return false
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return false
  }

  const bearer = /^Bearer\s+(.+)$/i.exec(authHeader)
  if (!bearer) {
    return false
  }

  return await secretsMatch(bearer[1], serviceRoleKey)
}

// Handler function for testing - exported as default
export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return errorResponse('METHOD_NOT_ALLOWED', `Method ${req.method} not allowed`, 405)
  }

  // The relay belongs to the service role. The check comes after the method
  // check, because the readiness probe of the CI job sends only an `apikey`
  // header and expects the method error (`.github/workflows/ci.yml:173-190`),
  // and before the provider check, so that an unauthorized request never
  // reaches the mail provider.
  if (!(await isServiceRoleRequest(req))) {
    console.error('send-email: refused a request without the service-role key')
    return errorResponse('UNAUTHORIZED', 'Service role authorization required', 401)
  }

  const resendApiKey = Deno.env.get('RESEND_API_KEY')
  if (!resendApiKey) {
    console.error('RESEND_API_KEY not configured')
    return errorResponse('INTERNAL_ERROR', 'Resend API key not configured', 500)
  }

  let to: string
  let subject: string
  let html: string

  try {
    const body = (await req.json()) as { to?: string; subject?: string; html?: string }
    to = body.to ?? ''
    subject = body.subject ?? ''
    html = body.html ?? ''
  } catch {
    return errorResponse('BAD_REQUEST', 'Invalid JSON body', 400)
  }

  if (!to || !subject || !html) {
    return errorResponse('BAD_REQUEST', 'to, subject, and html are required', 400)
  }

  // Basic email format validation
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  if (!emailRegex.test(to)) {
    return errorResponse('BAD_REQUEST', 'Invalid email address format', 400)
  }

  try {
    const resend = new Resend(resendApiKey)
    const { error: resendError } = await resend.emails.send({
      from: 'Training Records <noreply@resend.dev>',
      to,
      subject,
      html,
    })

    if (resendError) {
      console.error('Resend API error:', resendError)
      return errorResponse('INTERNAL_ERROR', 'Failed to send email', 500)
    }

    return jsonResponse({ success: true })
  } catch (err) {
    console.error('Email sending error:', err)
    return errorResponse('INTERNAL_ERROR', 'Failed to send email', 500)
  }
}

// Only start server if this is the main module
// This allows the handler to be imported for testing
if (typeof Deno !== 'undefined' && Deno.serve) {
  Deno.serve(async (req) => {
    return handler(req)
  })
}
