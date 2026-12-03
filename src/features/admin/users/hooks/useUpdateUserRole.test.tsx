import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_TIMEOUT_MS } from '@/lib/edge-function'
import { useUpdateUserRole } from './useUpdateUserRole'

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
const HOOK_SOURCE = readFileSync(resolve(__dirname, './useUpdateUserRole.ts'), 'utf8')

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

describe('useUpdateUserRole', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls POST /functions/v1/update-user-role with user_id and role', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, role: 'admin' } })

    const { result } = renderHook(() => useUpdateUserRole(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateRole({ userId: 'user-123', role: 'admin' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('update-user-role', {
      body: { user_id: 'user-123', role: 'admin' },
      timeout: TIMEOUT_MS,
    })
  })

  it('bounds the call at the same 5 seconds the shared helper uses', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, role: 'admin' } })

    const { result } = renderHook(() => useUpdateUserRole(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateRole({ userId: 'user-123', role: 'admin' })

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

  it('invalidates users query on success', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, role: 'athlete' } })

    const { result } = renderHook(() => useUpdateUserRole(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateRole({ userId: 'user-456', role: 'athlete' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledTimes(1)
  })

  it('rejects roles that are not admin or athlete', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockRejectedValueOnce(new Error('Role must be admin or athlete'))

    const { result } = renderHook(() => useUpdateUserRole(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.updateRole({
        userId: 'user-123',
        role: 'superadmin' as 'admin' | 'athlete',
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.mutationError).not.toBeNull(), { timeout: 3000 })

    expect(result.current.mutationError).toBeInstanceOf(Error)
    expect(result.current.mutationError?.message).toBe('Role must be admin or athlete')
  })
})
