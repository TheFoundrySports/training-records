import { useMutation } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { CreateUserInput } from '../create-user.types'
import { validateCreateUserPassword } from '../lib/password-rules'

/**
 * The bound a function call gets.
 *
 * The same bound the shared helper gives every edge function call
 * (`src/lib/edge-function.ts`), and the same bound the app gives its own
 * network calls: the role lookup in `src/features/auth/AuthContext.tsx`
 * bounds itself at 5 seconds (`ROLE_LOOKUP_TIMEOUT_MS`). One convention for
 * how long the app waits, so a function that never answers ends in the app's
 * normal error path instead of a spinner that never stops.
 */
const EDGE_FUNCTION_TIMEOUT_MS = 5000

interface CreateUserResponse {
  success: boolean
  user_id?: string
  error?: string | { code?: string; message?: string }
}

type ErrorPayload = { error?: string | { code?: string; message?: string } }

/** Read the message an edge function returned in its error body. */
function messageFromPayload(payload: ErrorPayload | null | undefined): string | null {
  const error = payload?.error
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && typeof error.message === 'string') {
    return error.message
  }
  return null
}

/** Read the error body of a failed edge function call, when the response exposes it. */
async function readFunctionErrorMessage(error: unknown): Promise<string | null> {
  const context = (error as { context?: { json?: () => Promise<unknown> } } | null)?.context
  if (typeof context?.json !== 'function') return null

  try {
    return messageFromPayload((await context.json()) as ErrorPayload)
  } catch {
    return null
  }
}

export function useCreateUser() {
  const mutation = useMutation({
    mutationFn: async (input: CreateUserInput) => {
      // Validate the password with the server rules before the call, so a weak
      // password never reaches the edge function.
      const validation = validateCreateUserPassword(input.password)
      if (!validation.valid) {
        throw new Error(validation.message ?? 'Password does not meet the requirements')
      }

      const { data, error } = await supabase.functions.invoke<CreateUserResponse>(
        'admin-create-user',
        {
          body: { email: input.email, password: input.password },
          timeout: EDGE_FUNCTION_TIMEOUT_MS,
        },
      )

      if (error) {
        throw new Error((await readFunctionErrorMessage(error)) ?? 'Failed to create user')
      }

      const payloadError = messageFromPayload(data)
      if (payloadError) {
        throw new Error(payloadError)
      }

      return data
    },
  })

  return {
    createUser: mutation.mutateAsync,
    isLoading: mutation.isPending,
    isSuccess: mutation.isSuccess,
    isError: mutation.isError,
    error: mutation.error?.message ?? null,
    userId: mutation.data?.user_id ?? null,
  }
}
