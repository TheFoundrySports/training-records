import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_TIMEOUT_MS } from '@/lib/edge-function'
import { useAcceptInvite } from '../useAcceptInvite'

// ── Mock supabase client ────────────────────────────────────────────────────

const mockInvoke = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}))

// ── The bound ──────────────────────────────────────────────────────────────────
// The bound is defined ONCE, in the shared module (`src/lib/edge-function.ts`),
// and every call site imports it. This call only touches the database, so it
// gets the database bound - the same one the role lookup uses
// (`ROLE_LOOKUP_TIMEOUT_MS`, `src/features/auth/AuthContext.tsx`).
const TIMEOUT_MS = 5000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, '../useAcceptInvite.ts'), 'utf8')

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

describe('useAcceptInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls POST /functions/v1/accept-invite with token and password', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, user_id: 'user-123' } })

    const { result } = renderHook(() => useAcceptInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.acceptInvite({ token: 'abc-123-def', password: 'Newpassword1!' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('accept-invite', {
      body: { token: 'abc-123-def', password: 'Newpassword1!' },
      timeout: TIMEOUT_MS,
    })
  })

  it('bounds the call at the same 5 seconds the shared helper uses', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, user_id: 'user-123' } })

    const { result } = renderHook(() => useAcceptInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.acceptInvite({ token: 'abc-123-def', password: 'Newpassword1!' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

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

  it('throws error when token is invalid', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { error: 'Invalid or expired token' } })

    const { result } = renderHook(() => useAcceptInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.acceptInvite({ token: 'bad-token', password: 'Newpassword1!' })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Invalid or expired token')
  })

  it('throws error when token is already used', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { error: 'Invitation already used' } })

    const { result } = renderHook(() => useAcceptInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.acceptInvite({ token: 'used-token', password: 'Newpassword1!' })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Invitation already used')
  })

  it('throws error when password is weak (no uppercase)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useAcceptInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.acceptInvite({ token: 'abc-123-def', password: 'newpassword1!' })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Password must contain an uppercase letter')
  })

  it('throws error when password is weak (no number)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useAcceptInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.acceptInvite({ token: 'abc-123-def', password: 'Newpassword!' })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Password must contain a number')
  })

  it('throws error when password is weak (no symbol)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useAcceptInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.acceptInvite({ token: 'abc-123-def', password: 'Newpassword1' })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Password must contain a symbol')
  })
})
