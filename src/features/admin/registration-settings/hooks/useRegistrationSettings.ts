import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { RegistrationSettings } from '../registration-settings.types'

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

interface RegistrationSettingsResponse {
  registration_mode: 'open' | 'invite_only'
  invite_expiry_hours: number
}

interface UpdateSettingsInput {
  registration_mode?: 'open' | 'invite_only'
  invite_expiry_hours?: number
}

interface UpdateSettingsResponse {
  success: boolean
  registration_mode?: 'open' | 'invite_only'
  invite_expiry_hours?: number
  error?: string
}

async function fetchSettings(): Promise<RegistrationSettings> {
  // The read is a GET: the function's GET returns the settings, while its
  // POST is the admin-only update. Without the method the functions client
  // sends a POST, and the page could not load at all.
  const { data, error } = await supabase.functions.invoke<RegistrationSettingsResponse>(
    'registration-settings',
    { method: 'GET', timeout: EDGE_FUNCTION_TIMEOUT_MS },
  )

  if (error) {
    throw new Error(error.message ?? 'Failed to fetch settings')
  }

  if (!data) {
    throw new Error('No settings returned')
  }

  return data
}

export function useRegistrationSettings() {
  return useQuery({
    queryKey: ['registration-settings'],
    queryFn: fetchSettings,
    staleTime: 60_000,
  })
}

export function useUpdateRegistrationSettings() {
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async (input: UpdateSettingsInput) => {
      const { data, error } = await supabase.functions.invoke<UpdateSettingsResponse>(
        'registration-settings',
        {
          body: input,
          timeout: EDGE_FUNCTION_TIMEOUT_MS,
        },
      )

      if (error) {
        throw new Error(error.message ?? 'Failed to update settings')
      }

      if (data?.error) {
        throw new Error(data.error)
      }

      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['registration-settings'] })
    },
  })

  return {
    updateSettings: mutation.mutateAsync,
    isLoading: mutation.isPending,
    isSuccess: mutation.isSuccess,
    isError: mutation.isError,
    error: mutation.error?.message ?? null,
  }
}
