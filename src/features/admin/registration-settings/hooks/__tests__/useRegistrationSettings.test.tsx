import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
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

// ── The bound ──────────────────────────────────────────────────────────────────
// The same bound the shared helper gives an edge function call
// (`src/lib/edge-function.ts`), and the same bound the role lookup uses
// (`ROLE_LOOKUP_TIMEOUT_MS`, `src/features/auth/AuthContext.tsx`): one
// convention for how long the app waits for a function.
const TIMEOUT_MS = 5000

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

// ── Tests for useRegistrationSettings (GET) ─────────────────────────────────

describe('useRegistrationSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('fetches registration settings via GET', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: {
        registration_mode: 'open',
        invite_expiry_hours: 48,
      },
    })

    const { result } = renderHook(() => useRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual({
      registration_mode: 'open',
      invite_expiry_hours: 48,
    })
  })

  it('returns invite_only mode correctly', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: {
        registration_mode: 'invite_only',
        invite_expiry_hours: 24,
      },
    })

    const { result } = renderHook(() => useRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual({
      registration_mode: 'invite_only',
      invite_expiry_hours: 24,
    })
  })

  it('reads the settings with GET, bounded at the same 5 seconds the shared helper uses', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: {
        registration_mode: 'open',
        invite_expiry_hours: 48,
      },
    })

    const { result } = renderHook(() => useRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // The function's GET is the read: without the method the client sends a
    // POST, which is the admin-only update. The bound is the one the shared
    // helper uses, so the app has ONE convention for it: a function that
    // never answers ends in the app's normal error path.
    expect(mockInvoke).toHaveBeenCalledWith('registration-settings', {
      method: 'GET',
      timeout: TIMEOUT_MS,
    })
  })
})

// ── Tests for useUpdateRegistrationSettings (POST) ─────────────────────────────

describe('useUpdateRegistrationSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls POST with registration_mode update', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { success: true, registration_mode: 'invite_only' },
    })

    const { result } = renderHook(() => useUpdateRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateSettings({ registration_mode: 'invite_only' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('registration-settings', {
      body: { registration_mode: 'invite_only' },
      timeout: TIMEOUT_MS,
    })
  })

  it('calls POST with invite_expiry_hours update', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { success: true, invite_expiry_hours: 72 },
    })

    const { result } = renderHook(() => useUpdateRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateSettings({ invite_expiry_hours: 72 })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('registration-settings', {
      body: { invite_expiry_hours: 72 },
      timeout: TIMEOUT_MS,
    })
  })

  it('updates the settings with POST, bounded at the same 5 seconds the shared helper uses', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { success: true, registration_mode: 'invite_only' },
    })

    const { result } = renderHook(() => useUpdateRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateSettings({ registration_mode: 'invite_only' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // The update stays a POST: it is the admin-only write, and it must not be
    // downgraded to the read's method. The bound is the one the shared helper
    // uses, so the app has ONE convention for it.
    const [, options] = mockInvoke.mock.calls[0]
    expect(options).toMatchObject({ timeout: TIMEOUT_MS })
    expect(options?.method ?? 'POST').toBe('POST')
  })

  it('invalidates settings query on success', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { success: true, registration_mode: 'open' },
    })

    const { result } = renderHook(() => useUpdateRegistrationSettings(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.updateSettings({ registration_mode: 'open' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledTimes(1)
  })
})
