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
 * Invoke a Supabase Edge Function using fetch, returning parsed JSON data.
 *
 * Unlike `supabase.functions.invoke`, this gives full control over response
 * body parsing on non-2xx status codes — the actual `{ error: { code, message } }`
 * shape is preserved instead of being wrapped in a generic Error.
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

  const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${token ?? anonKey}`,
    },
    body: JSON.stringify(body),
  })

  const data = await response.json()

  if (!response.ok) {
    const message = data?.error?.message ?? response.statusText
    throw new Error(message)
  }

  return data as T
}
