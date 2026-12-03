import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS, invokeFunction } from '@/lib/edge-function'
import { useForgotPassword } from '../useForgotPassword'

// ── Mock supabase client ─────────────────────────────────────────────────────
// The hook reaches the Edge Function through the real `invokeFunction`
// (src/lib/edge-function.ts), so the test drives the boundary the helper
// uses: the client reports NO session (the Forgot Password page is a public
// route) and `fetch` stands in for the gateway.

const mockGetSession = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  },
}))

const fetchMock = vi.fn()

// ── The bound ────────────────────────────────────────────────────────────────
// The bound is defined ONCE, in the shared module (`src/lib/edge-function.ts`),
// and every call site imports it. This call does NOT only touch the database:
// the function sends the reset mail through the relay, which talks to a
// provider over the network. So it gets the bound a provider call gets - the
// repository's own server-side convention for an outbound provider call
// (`supabase/functions/workout-notes-ai/index.ts`).
const TIMEOUT_MS = 30000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, '../useForgotPassword.ts'), 'utf8')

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

describe('useForgotPassword', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key')
    vi.stubGlobal('fetch', fetchMock)
    // A signed-out visitor: there is no session to send.
    mockGetSession.mockResolvedValue({ data: { session: null } })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('calls request-password-reset with the email', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    const { result } = renderHook(() => useForgotPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.requestReset('test@example.com')

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:54321/functions/v1/request-password-reset',
    )
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST')
    expect(bodyOf(fetchMock.mock.calls[0])).toEqual({ email: 'test@example.com' })
  })

  it('reaches the function without a session (a signed-out visitor)', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    const { result } = renderHook(() => useForgotPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.requestReset('test@example.com')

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

  it('bounds the request at the 30 seconds a provider call gets', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))
    // The bound the helper applies to the request, recorded as it is made.
    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => new AbortController().signal)

    const { result } = renderHook(() => useForgotPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.requestReset('test@example.com')

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // The function sends the reset mail through the mail relay, so the call
    // waits on a provider: it gets the bound a provider call gets, not the
    // one a database call gets.
    expect(timeoutSpy).toHaveBeenCalledWith(TIMEOUT_MS)
    // The bound this call uses is the one the shared module defines.
    expect(TIMEOUT_MS).toBe(EDGE_FUNCTION_PROVIDER_TIMEOUT_MS)
  })

  it('takes the bound from the shared module instead of declaring its own', () => {
    // Why a structural check: the bound is a value, so a hook that declared
    // its own copy would behave the same. The rule that keeps ONE
    // definition is a structural one, and it is the rule that matters the
    // day the shared bound changes.
    expect(HOOK_SOURCE).not.toMatch(
      /const\s+(EDGE_FUNCTION_TIMEOUT_MS|EDGE_FUNCTION_PROVIDER_TIMEOUT_MS)\s*=/,
    )
    expect(HOOK_SOURCE).toMatch(
      /import\s*\{[^}]*EDGE_FUNCTION_PROVIDER_TIMEOUT_MS[^}]*\}\s*from\s*'@\/lib\/edge-function'/,
    )
  })

  it('returns isSuccess true on successful request', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    const { result } = renderHook(() => useForgotPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.requestReset('test@example.com')

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.isError).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('throws error and sets isError when edge function returns error', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'BAD_REQUEST', message: 'Invalid email address' } }),
    )

    const { result } = renderHook(() => useForgotPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.requestReset('invalid-email')
    } catch {
      // Expected - error is thrown
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Invalid email address')
  })

  it('throws error when edge function invocation fails', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockRejectedValueOnce(new Error('Network error'))

    const { result } = renderHook(() => useForgotPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.requestReset('test@example.com')
    } catch {
      // Expected - error is thrown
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

    const { result } = renderHook(() => useForgotPassword(), {
      wrapper: makeWrapper(queryClient),
    })

    // Start the request
    const requestPromise = result.current.requestReset('test@example.com')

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

    const { result } = renderHook(() => useForgotPassword({ onSuccess }), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.requestReset('test@example.com')

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
  })

  it('calls onError callback when provided', async () => {
    const queryClient = makeQueryClient()
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'ERROR', message: 'Something went wrong' } }),
    )
    const onError = vi.fn()

    const { result } = renderHook(() => useForgotPassword({ onError }), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.requestReset('test@example.com')
    } catch {
      // Expected
    }

    await waitFor(() => expect(onError).toHaveBeenCalledWith('Something went wrong'))
  })

  // ── The shared helper keeps its guard for the functions that need one ──
  it('invokeFunction still refuses a function that needs a session', async () => {
    await expect(
      invokeFunction({ name: 'request-password-reset', body: { email: 'test@example.com' } }),
    ).rejects.toThrow('Not authenticated')

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
