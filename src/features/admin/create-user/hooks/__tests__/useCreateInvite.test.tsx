import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS } from '@/lib/edge-function'
import { useCreateInvite } from '../useCreateInvite'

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
// and every call site imports it. This call does NOT only touch the database:
// the function creates the invitation row and then sends the mail through the
// relay, which talks to a provider over the network. So it gets the bound a
// provider call gets - the repository's own server-side convention for an
// outbound provider call (`supabase/functions/workout-notes-ai/index.ts`).
const TIMEOUT_MS = 30000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, '../useCreateInvite.ts'), 'utf8')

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

describe('useCreateInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls create-invite edge function with email', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: {
        success: true,
        invite_url: 'https://app.example.com/accept-invite?token=abc',
        expires_at: '2026-05-30T00:00:00Z',
      },
    })

    const { result } = renderHook(() => useCreateInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.createInvite({ email: 'invite@example.com' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockInvoke).toHaveBeenCalledWith('create-invite', {
      body: { email: 'invite@example.com' },
      timeout: TIMEOUT_MS,
    })
  })

  it('bounds the call at the 30 seconds a provider call gets', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { success: true, invite_url: 'https://app.example.com/accept-invite?token=abc' },
    })

    const { result } = renderHook(() => useCreateInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.createInvite({ email: 'invite@example.com' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // The function sends the invitation through the mail relay, so the call
    // waits on a provider: it gets the bound a provider call gets, not the
    // one a database call gets. A five-second bound would cut the call off
    // with the invitation row already created and the URL never delivered.
    const [, options] = mockInvoke.mock.calls[0]
    expect(options).toMatchObject({ timeout: TIMEOUT_MS })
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

  it('reports that the email was not sent when the function says so', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: {
        success: true,
        invite_url: 'https://app.example.com/accept-invite?token=xyz-789',
        expires_at: '2026-05-30T00:00:00Z',
        notification_sent: false,
      },
    })

    const { result } = renderHook(() => useCreateInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.createInvite({ email: 'invite@example.com' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // The invitation exists, but the mail did not go out.
    expect(result.current.inviteUrl).toBe('https://app.example.com/accept-invite?token=xyz-789')
    expect(result.current.notificationSent).toBe(false)
  })

  it('returns invite_url and expires_at on success', async () => {
    const queryClient = makeQueryClient()
    const expiresAt = '2026-05-30T12:00:00Z'
    mockInvoke.mockResolvedValueOnce({
      data: {
        success: true,
        invite_url: 'https://app.example.com/accept-invite?token=xyz-789',
        expires_at: expiresAt,
      },
    })

    const { result } = renderHook(() => useCreateInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.createInvite({ email: 'invite2@example.com' })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.inviteUrl).toBe('https://app.example.com/accept-invite?token=xyz-789')
    expect(result.current.expiresAt).toBe(expiresAt)
  })

  it('throws error when invite already pending for email', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({
      data: { error: 'Invitation already pending for this email' },
    })

    const { result } = renderHook(() => useCreateInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.createInvite({ email: 'pending@example.com' })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Invitation already pending for this email')
  })

  it('throws error when caller is not admin', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: { error: 'Admin access required' } })

    const { result } = renderHook(() => useCreateInvite(), {
      wrapper: makeWrapper(queryClient),
    })

    try {
      await result.current.createInvite({ email: 'test@example.com' })
    } catch {
      // Expected
    }

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toBe('Admin access required')
  })
})
