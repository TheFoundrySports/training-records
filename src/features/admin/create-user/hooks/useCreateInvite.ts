import { useMutation } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { CreateInviteInput } from '../create-user.types'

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

interface CreateInviteResponse {
  success: boolean
  invite_url?: string
  expires_at?: string
  /** False when the invitation was created but the email could not be sent. */
  notification_sent?: boolean
  error?: string
}

export function useCreateInvite() {
  const mutation = useMutation({
    mutationFn: async (input: CreateInviteInput) => {
      const { data, error } = await supabase.functions.invoke<CreateInviteResponse>(
        'create-invite',
        {
          body: input,
          timeout: EDGE_FUNCTION_TIMEOUT_MS,
        },
      )

      if (error) {
        throw new Error(error.message ?? 'Failed to create invitation')
      }

      if (data?.error) {
        throw new Error(data.error)
      }

      return data
    },
  })

  return {
    createInvite: mutation.mutateAsync,
    isLoading: mutation.isPending,
    isSuccess: mutation.isSuccess,
    isError: mutation.isError,
    error: mutation.error?.message ?? null,
    inviteUrl: mutation.data?.invite_url ?? null,
    expiresAt: mutation.data?.expires_at ?? null,
    notificationSent: mutation.data?.notification_sent !== false,
  }
}
