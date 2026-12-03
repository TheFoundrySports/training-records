import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_TIMEOUT_MS } from '@/lib/edge-function'
import { useRegister } from '../useRegister'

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
const HOOK_SOURCE = readFileSync(resolve(__dirname, '../useRegister.ts'), 'utf8')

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

describe('useRegister', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls POST /functions/v1/register-user with email and password', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, user_id: 'user-123' } })

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.register({ email: 'test@example.com', password: 'Password1!' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('register-user', {
      body: { email: 'test@example.com', password: 'Password1!' },
      timeout: TIMEOUT_MS,
    })
  })

  it('bounds the call at the same 5 seconds the shared helper uses', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, user_id: 'user-123' } })

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.register({ email: 'test@example.com', password: 'Password1!' })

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

  it('includes token in body when provided', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, user_id: 'user-456' } })

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.register({
      email: 'invited@example.com',
      password: 'Password1!',
      token: 'abc-123-def',
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('register-user', {
      body: { email: 'invited@example.com', password: 'Password1!', token: 'abc-123-def' },
      timeout: TIMEOUT_MS,
    })
  })

  it('throws error when edge function returns error', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { error: 'Registration by invitation only' } })

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.register({ email: 'test@example.com', password: 'Password1!' })
    } catch {
      // Expected - error is thrown
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Registration by invitation only')
  })

  it('throws error when edge function invocation fails', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockRejectedValueOnce(new Error('Network error'))

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.register({ email: 'test@example.com', password: 'Password1!' })
    } catch {
      // Expected - error is thrown
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Network error')
  })

  it('throws error when password is weak (no uppercase)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.register({ email: 'test@example.com', password: 'password1!' })
    } catch {
      // Expected - error is thrown
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Password must contain an uppercase letter')
  })

  it('throws error when password is weak (no number)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.register({ email: 'test@example.com', password: 'Password!' })
    } catch {
      // Expected - error is thrown
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Password must contain a number')
  })

  it('throws error when password is weak (no symbol)', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useRegister(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.register({ email: 'test@example.com', password: 'Password1' })
    } catch {
      // Expected - error is thrown
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Password must contain a symbol')
  })
})
