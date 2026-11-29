import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useCreateUser } from '../useCreateUser'

// ── Mock supabase client ────────────────────────────────────────────────────

const mockInvoke = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}))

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

/** A password that satisfies the server rules: 8+ chars, upper, lower, digit, symbol. */
const VALID_PASSWORD = 'Password1!'

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('useCreateUser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls the admin-create-user edge function with email and password', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, user_id: 'user-new' } })

    const { result } = renderHook(() => useCreateUser(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.createUser({
      email: 'newuser@example.com',
      password: VALID_PASSWORD,
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('admin-create-user', {
      body: { email: 'newuser@example.com', password: VALID_PASSWORD },
    })
  })

  it('returns the created user_id on success', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { success: true, user_id: 'user-abc-123' } })

    const { result } = renderHook(() => useCreateUser(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.createUser({
      email: 'another@example.com',
      password: VALID_PASSWORD,
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.userId).toBe('user-abc-123')
  })

  it('rejects a password that is too short without calling the edge function', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useCreateUser(), {
      wrapper: makeWrapper(queryClient),
    })

    await expect(
      result.current.createUser({ email: 'newuser@example.com', password: 'short1!' }),
    ).rejects.toThrow(/at least 8 characters/i)

    expect(mockInvoke).not.toHaveBeenCalled()
  })

  it('rejects a password without a lowercase letter without calling the edge function', async () => {
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useCreateUser(), {
      wrapper: makeWrapper(queryClient),
    })

    await expect(
      result.current.createUser({ email: 'newuser@example.com', password: 'PASSWORD1!' }),
    ).rejects.toThrow(/lowercase/i)

    expect(mockInvoke).not.toHaveBeenCalled()
  })

  it('throws error when email is already registered', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { error: 'User already exists' } })

    const { result } = renderHook(() => useCreateUser(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.createUser({
        email: 'existing@example.com',
        password: VALID_PASSWORD,
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('User already exists')
  })

  it('surfaces the message returned by the edge function when the call fails', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: {
          json: async () => ({
            error: { code: 'EMAIL_ALREADY_EXISTS', message: 'A user with this email already exists' },
          }),
        },
      },
    })

    const { result } = renderHook(() => useCreateUser(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.createUser({
        email: 'existing@example.com',
        password: VALID_PASSWORD,
      })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('A user with this email already exists')
  })
})
