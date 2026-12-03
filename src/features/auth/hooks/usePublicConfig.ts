import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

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

export type RegistrationMode = 'open' | 'invite_only'

interface PublicConfig {
  registration_mode: RegistrationMode
}

export function usePublicConfig() {
  const query = useQuery({
    queryKey: ['public-config'],
    queryFn: async (): Promise<PublicConfig> => {
      // The function answers GET only (supabase/functions/public-config/index.ts:27-29)
      // and the functions client sends a POST when no method is given.
      const { data, error } = await supabase.functions.invoke<PublicConfig>('public-config', {
        method: 'GET',
        timeout: EDGE_FUNCTION_TIMEOUT_MS,
      })

      if (error) {
        throw new Error(error.message ?? 'Failed to fetch public config')
      }

      if (!data) {
        throw new Error('No public config returned')
      }

      return data
    },
    staleTime: 1000 * 60 * 5, // 5 minutes
    retry: false,
  })

  return {
    registrationMode: query.data?.registration_mode ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
  }
}
