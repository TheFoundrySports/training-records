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
  /**
   * The bound for this call, in milliseconds.
   *
   * Defaults to `EDGE_FUNCTION_TIMEOUT_MS`, the bound for a function that
   * only touches the database. A call that waits on an external provider or
   * uploads a file passes `EDGE_FUNCTION_PROVIDER_TIMEOUT_MS`.
   */
  timeoutMs?: number
}

/**
 * The bound a function call gets when the function only touches the database.
 *
 * The same bound the app gives its own network calls: the role lookup in
 * `src/features/auth/AuthContext.tsx` bounds itself at 5 seconds
 * (`ROLE_LOOKUP_TIMEOUT_MS`). Short enough that a visitor gets an answer
 * instead of a spinner that never stops.
 */
export const EDGE_FUNCTION_TIMEOUT_MS = 5000

/**
 * The bound a function call gets when it waits on somebody else: an AI
 * provider, the mail relay, or a file on its way over the network.
 *
 * These calls do not finish in the time a database read takes, so the bound
 * above would cut them off. The repository's own server-side convention for
 * an outbound provider call is 30 seconds - the AI functions abort their own
 * provider call at 30 seconds (`supabase/functions/workout-notes-ai/index.ts`,
 * `supabase/functions/bjj-section-ai/index.ts`) - and the client waits no
 * longer than the server does, so a slow answer still arrives.
 */
export const EDGE_FUNCTION_PROVIDER_TIMEOUT_MS = 30000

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
  timeoutMs = EDGE_FUNCTION_TIMEOUT_MS,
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
  const signal = AbortSignal.timeout(timeoutMs)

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
        `The ${name} function did not answer within ${timeoutMs / 1000} seconds. Please try again.`,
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
