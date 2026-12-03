import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { useRegistrationSettings, useUpdateRegistrationSettings } from '../useRegistrationSettings'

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
    return createElement(QueryClientProvider, { client: queryClient }, children)
  }
}

/**
 * The method the functions client actually sends.
 *
 * The client falls back to a POST when the call does not name a method
 * (`method: method || 'POST'`, @supabase/functions-js 2.106.2), so the method
 * of a call is the one it names, or that fallback.
 */
function sentMethod(options: { method?: string } | undefined): string {
  return options?.method ?? 'POST'
}

// ── The method contract ─────────────────────────────────────────────────────

describe('registration-settings: the method of each call', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reads the settings with GET', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { registration_mode: 'open', invite_expiry_hours: 48 },
    })

    const { result } = renderHook(() => useRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    const [name, options] = mockInvoke.mock.calls[0]
    expect(name).toBe('registration-settings')
    // The function's GET is the read. Without this the client sends a POST,
    // which is the admin-only update: the page could not load at all.
    expect(sentMethod(options)).toBe('GET')
  })

  it('updates the settings with POST', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { success: true, registration_mode: 'invite_only' },
    })

    const { result } = renderHook(() => useUpdateRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateSettings({ registration_mode: 'invite_only' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    const [name, options] = mockInvoke.mock.calls[0]
    expect(name).toBe('registration-settings')
    // The update stays a POST: it is the admin-only write, and it must not be
    // downgraded to the read's method.
    expect(sentMethod(options)).toBe('POST')
    expect(options).toMatchObject({ body: { registration_mode: 'invite_only' } })
  })
})
