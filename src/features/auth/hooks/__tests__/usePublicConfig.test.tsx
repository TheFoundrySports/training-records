import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_TIMEOUT_MS } from '@/lib/edge-function'
import { usePublicConfig } from '../usePublicConfig'

// ── Mock supabase client ────────────────────────────────────────────────────

const mockInvoke = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}))

// ── The bound ────────────────────────────────────────────────────────────────
// The bound is defined ONCE, in the shared module (`src/lib/edge-function.ts`),
// and every call site imports it. This call only reads the database, so it
// gets the database bound - the same one the role lookup uses
// (`ROLE_LOOKUP_TIMEOUT_MS`, `src/features/auth/AuthContext.tsx`).
const TIMEOUT_MS = 5000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, '../usePublicConfig.ts'), 'utf8')

// ── Helpers ────────────────────────────────────────────────────────────────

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

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('usePublicConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns registration_mode from public-config endpoint', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { registration_mode: 'open' } })

    const { result } = renderHook(() => usePublicConfig(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.registrationMode).toBe('open'))

    expect(mockInvoke).toHaveBeenCalledWith('public-config', {
      method: 'GET',
      timeout: TIMEOUT_MS,
    })
  })

  it('calls the function with GET, the only method it answers', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { registration_mode: 'open' } })

    const { result } = renderHook(() => usePublicConfig(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.registrationMode).toBe('open'))

    // `public-config` answers GET only
    // (supabase/functions/public-config/index.ts:27-29). The functions client
    // sends a POST when no method is given, and the function answers 405 -
    // which left `registrationMode` null and the login page without its
    // "Create one" and "Reset it" links (src/features/auth/LoginPage.tsx).
    const [, options] = mockInvoke.mock.calls[0]
    expect(options).toMatchObject({ method: 'GET' })
  })

  it('bounds the call at the same 5 seconds the shared helper uses', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { registration_mode: 'open' } })

    const { result } = renderHook(() => usePublicConfig(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.registrationMode).toBe('open'))

    // A function that never answers must end in the app's normal error path
    // instead of a spinner that never stops. The bound is the one the shared
    // helper uses, so the app has ONE convention for it.
    const [, options] = mockInvoke.mock.calls[0]
    expect(options).toMatchObject({ timeout: TIMEOUT_MS })
    // The bound this call uses is the one the shared module defines.
    expect(TIMEOUT_MS).toBe(EDGE_FUNCTION_TIMEOUT_MS)
  })

  it('takes the bound from the shared module instead of declaring its own', () => {
    // Why a structural check: the bound is a value, so a hook that declared
    // its own copy would behave the same. The rule that keeps ONE
    // definition is a structural one, and it is the rule that matters the
    // day the shared bound changes.
    expect(HOOK_SOURCE).not.toMatch(/const\s+EDGE_FUNCTION_TIMEOUT_MS\s*=/)
    expect(HOOK_SOURCE).toMatch(
      /import\s*\{[^}]*EDGE_FUNCTION_TIMEOUT_MS[^}]*\}\s*from\s*'@\/lib\/edge-function'/,
    )
  })

  it('returns invite_only when registration is restricted', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { registration_mode: 'invite_only' } })

    const { result } = renderHook(() => usePublicConfig(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.registrationMode).toBe('invite_only'))
  })

  it('returns null registrationMode when fetch fails', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockRejectedValueOnce(new Error('Network error'))

    const { result } = renderHook(() => usePublicConfig(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.registrationMode).toBeNull()
  })

  it('returns null registrationMode when endpoint returns error', async () => {
    const queryClient = makeQueryClient()
    // Hook checks for top-level `error` property, not inside `data`
    mockInvoke.mockResolvedValueOnce({ error: { message: 'Failed to fetch public config' } })

    const { result } = renderHook(() => usePublicConfig(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.registrationMode).toBeNull()
  })

  it('sets isLoading to true while fetching', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { registration_mode: 'open' } })

    const { result } = renderHook(() => usePublicConfig(), {
      wrapper: makeWrapper(queryClient),
    })

    expect(result.current.isLoading).toBe(true)

    await waitFor(() => expect(result.current.isLoading).toBe(false))
  })
})
