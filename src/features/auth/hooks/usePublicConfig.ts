import { useQuery } from '@tanstack/react-query'
import { EDGE_FUNCTION_TIMEOUT_MS } from '@/lib/edge-function'
import { supabase } from '@/lib/supabase'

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
