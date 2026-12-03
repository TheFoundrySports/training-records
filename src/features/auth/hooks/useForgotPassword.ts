import { useMutation } from '@tanstack/react-query'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS, invokeFunction } from '@/lib/edge-function'

interface ForgotPasswordResponse {
  success: boolean
  error?: { code: string; message: string }
}

interface UseForgotPasswordOptions {
  onSuccess?: () => void
  onError?: (error: string) => void
}

export function useForgotPassword(options?: UseForgotPasswordOptions) {
  const mutation = useMutation({
    mutationFn: async (email: string) => {
      const data = await invokeFunction<ForgotPasswordResponse>({
        name: 'request-password-reset',
        body: { email },
        // The Forgot Password page is a public route: the visitor asking for
        // a reset is signed out, and the function needs no session.
        requiresAuth: false,
        // The function sends the reset mail through the mail relay, which
        // talks to a provider over the network: the bound a provider call
        // gets, not the one a database call gets.
        timeoutMs: EDGE_FUNCTION_PROVIDER_TIMEOUT_MS,
      })

      if (data.error) {
        throw new Error(data.error.message)
      }

      return data
    },
    onSuccess: () => {
      options?.onSuccess?.()
    },
    onError: (error: Error) => {
      options?.onError?.(error.message)
    },
  })

  return {
    requestReset: mutation.mutateAsync,
    isLoading: mutation.isPending,
    isSuccess: mutation.isSuccess,
    isError: mutation.isError,
    error: mutation.error?.message ?? null,
  }
}
