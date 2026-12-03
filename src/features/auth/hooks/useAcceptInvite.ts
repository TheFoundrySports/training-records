import { useMutation } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { AcceptInviteInput, AcceptInviteResponse } from '../auth.types'
import { validateStrongPassword } from '../lib/password-validation'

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

export function useAcceptInvite() {
  const mutation = useMutation({
    mutationFn: async (input: AcceptInviteInput) => {
      // Validate password strength client-side before API call
      const validation = validateStrongPassword(input.password)
      if (!validation.valid) {
        throw new Error(validation.message)
      }

      const { data, error } = await supabase.functions.invoke<AcceptInviteResponse>(
        'accept-invite',
        {
          body: input,
          timeout: EDGE_FUNCTION_TIMEOUT_MS,
        },
      )

      if (error) {
        throw new Error(error.message ?? 'Failed to accept invitation')
      }

      if (data?.error) {
        throw new Error(data.error)
      }

      return data
    },
  })

  return {
    acceptInvite: mutation.mutateAsync,
    isLoading: mutation.isPending,
    isSuccess: mutation.isSuccess,
    isError: mutation.isError,
    error: mutation.error?.message ?? null,
    warning: mutation.data?.warning ?? null,
  }
}
