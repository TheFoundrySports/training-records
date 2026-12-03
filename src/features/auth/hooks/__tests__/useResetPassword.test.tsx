import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useResetPassword } from '../useResetPassword'

// ── Mock supabase client ─────────────────────────────────────────────────────
// The hook reaches the Edge Function through the real `invokeFunction`
// (src/lib/edge-function.ts), so the test drives the boundary the helper
// uses: the client reports NO session (the reset page is a public route, the
// visitor is signed out) and `fetch` stands in for the gateway.

const mockGetSession = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  },
}))

const fetchMock = vi.fn()

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function makeWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }
}

/** The parts of a `Response` that `invokeFunction` reads. */
function jsonResponse(body: unknown, ok = true, statusText = 'OK') {
  return {
    ok,
    status: ok ? 200 : 400,
    statusText,
    json: async () => body,
  } as unknown as Response
}

function headersOf(call: unknown): Record<string, string> {
  const init = (call as [string, RequestInit])[1]
  return init.headers as Record<string, string>
}

function bodyOf(call: unknown): unknown {
  const init = (call as [string, RequestInit])[1]
  return JSON.parse(init.body as string)
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('useResetPassword', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key')
    vi.stubGlobal('fetch', fetchMock)
    // A signed-out visitor: there is no session to send.
    mockGetSession.mockResolvedValue({ data: { session: null } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('calls reset-password with the token and the password', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.resetPassword({
      token: 'reset-token-123',
      new_password: 'NewPassword1!',
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:54321/functions/v1/reset-password')
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST')
    expect(bodyOf(fetchMock.mock.calls[0])).toEqual({
      token: 'reset-token-123',
      new_password: 'NewPassword1!',
    })
  })

  it('reaches the function without a session (a signed-out visitor)', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.resetPassword({
      token: 'reset-token-123',
      new_password: 'NewPassword1!',
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // There is no session: the request still goes out, and the gateway
    // identifies it by the anon key - the very headers supabase-js sends
    // when nobody is signed in.
    expect(mockGetSession).toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(headersOf(fetchMock.mock.calls[0]).apikey).toBe('test-anon-key')
    expect(headersOf(fetchMock.mock.calls[0]).Authorization).toBe('Bearer test-anon-key')
    expect(result.current.error).toBeNull()
  })

  it('returns isSuccess true on successful reset', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.resetPassword({
      token: 'reset-token-123',
      new_password: 'NewPassword1!',
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.isError).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('throws error for weak password (too short)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.resetPassword({
        token: 'reset-token-123',
        new_password: 'Pass1!',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBe('Password must be at least 8 characters')
    // Should not call the edge function for weak passwords
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws error for weak password (no uppercase)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.resetPassword({
        token: 'reset-token-123',
        new_password: 'password1!',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBe('Password must contain an uppercase letter')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws error for weak password (no number)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.resetPassword({
        token: 'reset-token-123',
        new_password: 'Password!',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBe('Password must contain a number')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws error for weak password (no symbol)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.resetPassword({
        token: 'reset-token-123',
        new_password: 'Password1',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBe('Password must contain a symbol')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws error when edge function returns error', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        error: { code: 'INVALID_TOKEN', message: 'Reset link is invalid or has expired' },
      }),
    )

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.resetPassword({
        token: 'invalid-token',
        new_password: 'NewPassword1!',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBe('Reset link is invalid or has expired')
  })

  it('throws error when edge function invocation fails', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockRejectedValueOnce(new Error('Network error'))

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.resetPassword({
        token: 'reset-token-123',
        new_password: 'NewPassword1!',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBe('Network error')
  })

  it('sets isLoading during the request', async () => {
    const queryClient = makeQueryClient()
    let resolvePromise: (value: Response) => void
    const promise = new Promise<Response>((resolve) => {
      resolvePromise = resolve
    })
    fetchMock.mockReturnValue(promise)

    const { result } = renderHook(() => useResetPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    // Start the request
    const requestPromise = result.current.resetPassword({
      token: 'reset-token-123',
      new_password: 'NewPassword1!',
    })

    // Wait for loading state to be true
    await waitFor(() => expect(result.current.isLoading).toBe(true))

    // Resolve the promise
    resolvePromise!(jsonResponse({ success: true }))
    await requestPromise

    await waitFor(() => expect(result.current.isLoading).toBe(false))
  })

  it('calls onSuccess callback when provided', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))
    const onSuccess = vi.fn()

    const { result } = renderHook(() => useResetPassword({ onSuccess }), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.resetPassword({
      token: 'reset-token-123',
      new_password: 'NewPassword1!',
    })

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
  })

  it('calls onError callback when provided', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'ERROR', message: 'Something went wrong' } }),
    )
    const onError = vi.fn()

    const { result } = renderHook(() => useResetPassword({ onError }), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.resetPassword({
        token: 'reset-token-123',
        new_password: 'NewPassword1!',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(onError).toHaveBeenCalledWith('Something went wrong'))
  })
})
