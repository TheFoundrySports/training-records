import { supabase } from './supabase'

export interface EdgeFunctionOptions {
  name: string
  body: unknown
  accessToken?: string
  /**
   * A public function - a password reset, a sign-up - is called by a visitor
   * who is signed out, so it has no session to send. Such a call identifies
   * itself with the anon key instead of a session token.
   *
   * Defaults to `true`: a function that needs a session still refuses to run
   * without one.
   */
  requiresAuth?: boolean
}

/**
 * The bound a function call gets.
 *
 * The same bound the app gives its own network calls: the role lookup in
 * `src/features/auth/AuthContext.tsx` bounds itself at 5 seconds
 * (`ROLE_LOOKUP_TIMEOUT_MS`). It is long enough for a function that does real
 * work - the mail relay talks to a provider over the network - and short
 * enough that a visitor gets an answer instead of a spinner that never stops.
 */
const EDGE_FUNCTION_TIMEOUT_MS = 5000

/** The part of an answer the helper reads. */
interface EdgeFunctionBody {
  error?: { message?: string }
}

/**
 * Invoke a Supabase Edge Function using fetch, returning parsed JSON data.
 *
 * Unlike `supabase.functions.invoke`, this gives full control over response
 * body parsing on non-2xx status codes — the actual `{ error: { code, message } }`
 * shape is preserved instead of being wrapped in a generic Error.
 *
 * The call is bounded: a function that never answers is turned into an error
 * the caller can act on, instead of a request that hangs for ever.
 *
 * @throws Error with human-readable message extracted from the error body.
 */
export async function invokeFunction<T>({
  name,
  body,
  accessToken,
  requiresAuth = true,
}: EdgeFunctionOptions): Promise<T> {
  const token = accessToken ?? (await supabase.auth.getSession()).data.session?.access_token
  if (!token && requiresAuth) {
    throw new Error('Not authenticated')
  }

  // The gateway identifies a request that carries no session by the anon key:
  // it is the credential in the `apikey` header, and the bearer besides -
  // the very two headers supabase-js sends when nobody is signed in.
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

  // The gateway can kill the isolate that serves the function and never
  // answer - the edge runtime does exactly that under load. The request is
  // bounded, so such a call ends in the app's normal error path.
  const signal = AbortSignal.timeout(EDGE_FUNCTION_TIMEOUT_MS)

  let response: Response
  let data: EdgeFunctionBody

  try {
    response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${token ?? anonKey}`,
      },
      body: JSON.stringify(body),
      signal,
    })

    data = (await response.json()) as EdgeFunctionBody
  } catch (error) {
    // The bound was reached: the function never answered. The callers turn a
    // rejection into their own error state, so this has to be an error the
    // visitor can read - a silent `undefined` would leave the page spinning.
    if (signal.aborted) {
      throw new Error(
        `The ${name} function did not answer within ${EDGE_FUNCTION_TIMEOUT_MS / 1000} seconds. Please try again.`,
      )
    }

    throw error
  }

  if (!response.ok) {
    const message = data?.error?.message ?? response.statusText
    throw new Error(message)
  }

  return data as T
}
