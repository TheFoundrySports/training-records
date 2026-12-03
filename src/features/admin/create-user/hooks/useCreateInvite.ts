import { useMutation } from '@tanstack/react-query'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS } from '@/lib/edge-function'
import { supabase } from '@/lib/supabase'
import type { CreateInviteInput } from '../create-user.types'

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
          // The function sends the invitation through the mail relay, which
          // talks to a provider over the network: the bound a provider call
          // gets, not the one a database call gets.
          timeout: EDGE_FUNCTION_PROVIDER_TIMEOUT_MS,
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
