import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { StrictMode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { AuthProvider, useAuth } from './AuthContext'

// ── Mock supabase client ────────────────────────────────────────────────────

const { mockGetSession, mockOnAuthStateChange, mockRpc, mockUnsubscribe } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockRpc: vi.fn(),
  mockUnsubscribe: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      onAuthStateChange: (...args: unknown[]) => mockOnAuthStateChange(...args),
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}))

// ── Helpers ────────────────────────────────────────────────────────────────

type AuthState = ReturnType<typeof useAuth>

type AuthStateCallback = (event: string, session: Session | null) => void

function makeSession(jwtRole?: string): Session {
  return {
    access_token: 'access-token',
    user: {
      id: 'user-1',
      email: 'athlete@example.com',
      user_metadata: jwtRole ? { role: jwtRole } : {},
    },
  } as unknown as Session
}

let authStateCallback: AuthStateCallback | null = null

async function renderAuth(
  options: { strict?: boolean } = {},
): Promise<{ state: { current: AuthState | null } } & RenderResult> {
  const state: { current: AuthState | null } = { current: null }

  function Probe() {
    state.current = useAuth()
    return null
  }

  const tree = (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  )

  let utils!: RenderResult
  await act(async () => {
    utils = render(options.strict ? <StrictMode>{tree}</StrictMode> : tree)
  })

  return { state, ...utils }
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('AuthProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authStateCallback = null
    mockGetSession.mockResolvedValue({ data: { session: null } })
    mockOnAuthStateChange.mockImplementation((callback: AuthStateCallback) => {
      authStateCallback = callback
      return { data: { subscription: { unsubscribe: mockUnsubscribe } } }
    })
    mockRpc.mockResolvedValue({ data: null, error: null })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('resolves the role from the database, not from the JWT claim', async () => {
    const session = makeSession('athlete')
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth()

    await waitFor(() => expect(state.current?.isLoading).toBe(false))

    expect(mockRpc).toHaveBeenCalledWith('current_user_role')
    expect(state.current?.role).toBe('admin')
    expect(state.current?.user).toBe(session.user)
  })

  it('resolves the role in StrictMode, where React runs the effect twice', async () => {
    const session = makeSession('athlete')
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    // React StrictMode runs the effect of the provider twice in development.
    // The lookup that the first run started must not be lost with it: the
    // role has to be resolved all the same.
    const { state } = await renderAuth({ strict: true })

    await waitFor(() => expect(state.current?.isRoleResolved).toBe(true))

    expect(state.current?.role).toBe('admin')
    // The database is asked once for the token: the second run waits for the
    // lookup of the first one instead of starting a second one.
    expect(mockRpc).toHaveBeenCalledTimes(1)
  })

  it('never gives a different user the role of the previous one in StrictMode', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth({ strict: true })
    await waitFor(() => expect(state.current?.role).toBe('admin'))

    const otherUser = {
      ...session,
      access_token: 'other-token',
      user: { ...session.user, id: 'user-2', email: 'other@example.com' },
    } as Session

    mockRpc.mockResolvedValue({ data: null, error: { message: 'network down' } })
    await act(async () => {
      authStateCallback?.('SIGNED_IN', otherUser)
    })

    // The second run of the effect must not hand the role of the first user
    // to the second one either.
    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(3))
    expect(state.current?.role).toBeNull()
    expect(consoleError).toHaveBeenCalled()
  })

  it('publishes the session without waiting for the role', async () => {
    let resolveRpc: (value: { data: string; error: null }) => void = () => {}
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockReturnValue(
      new Promise((resolve) => {
        resolveRpc = resolve
      }),
    )

    const { state } = await renderAuth()

    await waitFor(() => expect(mockRpc).toHaveBeenCalled())
    // The session must never wait behind the role lookup: a lookup that stalls
    // cannot hold the app in its loading state, and the app stays usable.
    expect(state.current?.session).not.toBeNull()
    expect(state.current?.isLoading).toBe(false)
    expect(state.current?.isRoleResolved).toBe(false)
    expect(state.current?.role).toBeNull()

    await act(async () => {
      resolveRpc({ data: 'athlete', error: null })
    })

    expect(state.current?.isRoleResolved).toBe(true)
    expect(state.current?.role).toBe('athlete')
  })

  it('finishes loading with a null role when the lookup fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } })

    const { state } = await renderAuth()

    await waitFor(() => expect(state.current?.isLoading).toBe(false))

    expect(state.current?.role).toBeNull()
    expect(consoleError).toHaveBeenCalled()
  })

  it('finishes loading with a null role when the lookup throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockRejectedValue(new Error('network down'))

    const { state } = await renderAuth()

    await waitFor(() => expect(state.current?.isLoading).toBe(false))

    expect(state.current?.role).toBeNull()
    expect(consoleError).toHaveBeenCalled()
  })

  it('re-reads the role when the window regains focus', async () => {
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(state.current?.role).toBe('admin')

    // The database decides: a demotion must not wait for the token to expire.
    mockRpc.mockResolvedValue({ data: 'athlete', error: null })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(2))
    expect(state.current?.role).toBe('athlete')
  })

  it('keeps the role it has when the focus refresh fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))
    expect(state.current?.role).toBe('admin')

    mockRpc.mockResolvedValue({ data: null, error: { message: 'network down' } })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(2))
    expect(state.current?.role).toBe('admin')
    expect(consoleError).toHaveBeenCalled()
  })

  it('retries the role lookup when the first attempt fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'network down' } })
    mockRpc.mockResolvedValueOnce({ data: 'athlete', error: null })

    const { state } = await renderAuth()

    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(state.current?.role).toBe('athlete'))
    expect(consoleError).toHaveBeenCalled()
  })

  it('resolves the role when the initial session arrives twice', async () => {
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'athlete', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isRoleResolved).toBe(true))

    // The INITIAL_SESSION event repeats the session that getSession already
    // returned. The lookup that is in flight must not be invalidated by it, or
    // the role would never resolve.
    await act(async () => {
      authStateCallback?.('INITIAL_SESSION', session)
    })

    await waitFor(() => expect(state.current?.role).toBe('athlete'))
    expect(state.current?.isRoleResolved).toBe(true)
  })

  it('keeps the role of the same user when a refreshed session cannot be read', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))
    expect(state.current?.role).toBe('admin')

    // A token refresh of the same user that the database cannot answer must
    // not hide the admin menu.
    mockRpc.mockResolvedValue({ data: null, error: { message: 'network down' } })
    await act(async () => {
      authStateCallback?.('TOKEN_REFRESHED', { ...session, access_token: 'refreshed-token' })
    })

    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(3))
    expect(state.current?.role).toBe('admin')
    expect(consoleError).toHaveBeenCalled()
  })

  it('never gives a different user the role of the previous one', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))
    expect(state.current?.role).toBe('admin')

    const otherUser = {
      ...session,
      access_token: 'other-token',
      user: { ...session.user, id: 'user-2', email: 'other@example.com' },
    } as Session

    mockRpc.mockResolvedValue({ data: null, error: { message: 'network down' } })
    await act(async () => {
      authStateCallback?.('SIGNED_IN', otherUser)
    })

    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(3))
    expect(state.current?.role).toBeNull()
    expect(consoleError).toHaveBeenCalled()
  })

  it('does not look the role up without a session', async () => {
    const { state } = await renderAuth()

    await waitFor(() => expect(state.current?.isLoading).toBe(false))

    expect(mockRpc).not.toHaveBeenCalled()
    expect(state.current?.role).toBeNull()
    expect(state.current?.session).toBeNull()
  })

  it('looks the role up again when the session changes', async () => {
    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))

    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    await act(async () => {
      authStateCallback?.('SIGNED_IN', makeSession())
    })

    await waitFor(() => expect(state.current?.role).toBe('admin'))
    expect(mockRpc).toHaveBeenCalledTimes(1)
  })

  it('looks the role up once per session', async () => {
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'athlete', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))
    expect(mockRpc).toHaveBeenCalledTimes(1)

    // The initial session arrives twice: once from getSession, once from the
    // INITIAL_SESSION event. The database is asked only once for it.
    await act(async () => {
      authStateCallback?.('INITIAL_SESSION', session)
    })

    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(state.current?.role).toBe('athlete')
  })

  it('looks the role up again for a refreshed session', async () => {
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'athlete', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))
    expect(mockRpc).toHaveBeenCalledTimes(1)

    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    await act(async () => {
      authStateCallback?.('TOKEN_REFRESHED', { ...session, access_token: 'refreshed-token' })
    })

    await waitFor(() => expect(state.current?.role).toBe('admin'))
    expect(mockRpc).toHaveBeenCalledTimes(2)
  })

  it('does not look the role up on every render', async () => {
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValue({ data: 'athlete', error: null })

    const { state, rerender } = await renderAuth()
    await waitFor(() => expect(state.current?.isLoading).toBe(false))
    expect(mockRpc).toHaveBeenCalledTimes(1)

    rerender(
      <AuthProvider>
        <div />
      </AuthProvider>,
    )

    expect(mockRpc).toHaveBeenCalledTimes(1)
  })

  it('unsubscribes and stops updating after unmount', async () => {
    let resolveRpc: (value: { data: string; error: null }) => void = () => {}
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockReturnValue(
      new Promise((resolve) => {
        resolveRpc = resolve
      }),
    )

    const { state, unmount } = await renderAuth()
    await waitFor(() => expect(mockRpc).toHaveBeenCalled())

    unmount()

    expect(mockUnsubscribe).toHaveBeenCalled()

    await act(async () => {
      resolveRpc({ data: 'admin', error: null })
    })

    expect(state.current?.role).toBeNull()
  })

  // ── The invariants of the role lookup ──────────────────────────────────────

  // A state update of React has to settle before the assertions read it.
  const settle = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
  }

  it('resolves the role after a failed lookup in StrictMode, and asks the database twice', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'network down' } })
    mockRpc.mockResolvedValueOnce({ data: 'athlete', error: null })

    const { state } = await renderAuth({ strict: true })

    await waitFor(() => expect(state.current?.isRoleResolved).toBe(true))

    expect(state.current?.role).toBe('athlete')
    // The lookup that failed is retried once, and the retry belongs to the
    // lookup that is shared by both runs of the effect: the database is
    // asked exactly twice, not once per run of the effect.
    expect(mockRpc).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenCalled()
  })

  it('clears the session and the role when the user signs out while the lookup is in flight', async () => {
    let resolveRpc: (value: { data: string; error: null }) => void = () => {}
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockReturnValue(
      new Promise((resolve) => {
        resolveRpc = resolve
      }),
    )

    const { state } = await renderAuth({ strict: true })
    await waitFor(() => expect(mockRpc).toHaveBeenCalled())

    await act(async () => {
      authStateCallback?.('SIGNED_OUT', null)
    })
    await act(async () => {
      resolveRpc({ data: 'admin', error: null })
    })
    await settle()

    // The answer of the lookup belongs to the session that was signed out:
    // it must not bring the role back.
    expect(state.current?.session).toBeNull()
    expect(state.current?.user).toBeNull()
    expect(state.current?.role).toBeNull()
    expect(state.current?.isRoleResolved).toBe(false)
  })

  it('clears the session, the user and the role when the user signs out', async () => {
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.role).toBe('admin'))
    expect(state.current?.session).not.toBeNull()

    await act(async () => {
      authStateCallback?.('SIGNED_OUT', null)
    })
    await settle()

    expect(state.current?.session).toBeNull()
    expect(state.current?.user).toBeNull()
    expect(state.current?.role).toBeNull()
    expect(state.current?.isRoleResolved).toBe(false)
  })

  it('clears the session, the user and the role when the user signs out in StrictMode', async () => {
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth({ strict: true })
    await waitFor(() => expect(state.current?.role).toBe('admin'))
    expect(state.current?.session).not.toBeNull()

    await act(async () => {
      authStateCallback?.('SIGNED_OUT', null)
    })
    await settle()

    expect(state.current?.session).toBeNull()
    expect(state.current?.user).toBeNull()
    expect(state.current?.role).toBeNull()
    expect(state.current?.isRoleResolved).toBe(false)
  })

  it('never gives a different user the role of the previous one after a sign-out', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth()
    await waitFor(() => expect(state.current?.role).toBe('admin'))

    await act(async () => {
      authStateCallback?.('SIGNED_OUT', null)
    })
    await settle()
    expect(state.current?.role).toBeNull()

    const otherUser = {
      ...session,
      access_token: 'other-token',
      user: { ...session.user, id: 'user-2', email: 'other@example.com' },
    } as Session

    // The database cannot answer for the second user: the role of the first
    // one must not be handed over to it.
    mockRpc.mockResolvedValue({ data: null, error: { message: 'network down' } })
    await act(async () => {
      authStateCallback?.('SIGNED_IN', otherUser)
    })

    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(3))
    expect(state.current?.role).toBeNull()
    expect(state.current?.user?.id).toBe('user-2')
    expect(consoleError).toHaveBeenCalled()
  })

  it('never gives a different user the role of the previous one after a sign-out in StrictMode', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth({ strict: true })
    await waitFor(() => expect(state.current?.role).toBe('admin'))

    await act(async () => {
      authStateCallback?.('SIGNED_OUT', null)
    })
    await settle()
    expect(state.current?.role).toBeNull()

    const otherUser = {
      ...session,
      access_token: 'other-token',
      user: { ...session.user, id: 'user-2', email: 'other@example.com' },
    } as Session

    // The database cannot answer for the second user: the role of the first
    // one must not be handed over to it, not even by the run of the effect
    // that the sign-out started.
    mockRpc.mockResolvedValue({ data: null, error: { message: 'network down' } })
    await act(async () => {
      authStateCallback?.('SIGNED_IN', otherUser)
    })

    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(3))
    expect(state.current?.role).toBeNull()
    expect(state.current?.user?.id).toBe('user-2')
    expect(consoleError).toHaveBeenCalled()
  })

  it('exposes exactly the session, the user, the role, the loading flag and the role-resolved flag', async () => {
    const { state } = await renderAuth({ strict: true })

    await waitFor(() => expect(state.current?.isLoading).toBe(false))

    expect(Object.keys(state.current as object).sort()).toEqual([
      'isLoading',
      'isRoleResolved',
      'role',
      'session',
      'user',
    ])
  })

  it('re-reads the role when the window regains focus in StrictMode', async () => {
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockResolvedValue({ data: 'admin', error: null })

    const { state } = await renderAuth({ strict: true })
    await waitFor(() => expect(state.current?.role).toBe('admin'))
    expect(mockRpc).toHaveBeenCalledTimes(1)

    // The database decides: a demotion must not wait for the token to expire.
    mockRpc.mockResolvedValue({ data: 'athlete', error: null })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(state.current?.role).toBe('athlete'))
    expect(mockRpc).toHaveBeenCalledTimes(2)
  })

  it('drops the answer of a lookup whose token is no longer the current one', async () => {
    const resolvers: ((value: { data: string; error: null }) => void)[] = []
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve)
        }),
    )

    const { state } = await renderAuth({ strict: true })
    await waitFor(() => expect(resolvers).toHaveLength(1))

    // A refreshed token of the same user arrives and answers first.
    await act(async () => {
      authStateCallback?.('TOKEN_REFRESHED', { ...session, access_token: 'refreshed-token' })
    })
    await waitFor(() => expect(resolvers).toHaveLength(2))
    await act(async () => {
      resolvers[1]({ data: 'athlete', error: null })
    })
    await waitFor(() => expect(state.current?.role).toBe('athlete'))

    // The answer of the stale token arrives late and must be dropped: it
    // belongs to a session that is no longer the current one.
    await act(async () => {
      resolvers[0]({ data: 'admin', error: null })
    })
    await settle()

    expect(state.current?.role).toBe('athlete')
  })

  it('finishes with a null role when the lookup never answers', async () => {
    vi.useFakeTimers()
    mockGetSession.mockResolvedValue({ data: { session: makeSession() } })
    mockRpc.mockReturnValue(new Promise(() => {})) // never settles

    const { state } = await renderAuth({ strict: true })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })

    // The session is published while the role is still unknown.
    expect(state.current?.session).not.toBeNull()
    expect(state.current?.isLoading).toBe(false)
    expect(state.current?.isRoleResolved).toBe(false)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000) // the first attempt times out
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000) // the retry times out too
    })

    // A lookup that never answers must not keep the app waiting for ever.
    expect(state.current?.isRoleResolved).toBe(true)
    expect(state.current?.role).toBeNull()
  })

  it('resolves the role from the database in StrictMode, not from the JWT claim', async () => {
    const session = makeSession('admin')
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockResolvedValue({ data: 'athlete', error: null })

    const { state } = await renderAuth({ strict: true })

    await waitFor(() => expect(state.current?.isRoleResolved).toBe(true))

    // The token claims admin, the database says athlete: the database wins.
    expect(state.current?.role).toBe('athlete')
  })

  it('never gives a different user the role of the previous one while a lookup is in flight', async () => {
    const resolvers: ((value: { data: string; error: null }) => void)[] = []
    const session = makeSession()
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRpc.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve)
        }),
    )

    const { state } = await renderAuth({ strict: true })
    await waitFor(() => expect(resolvers).toHaveLength(1))

    const otherUser = {
      ...session,
      access_token: 'other-token',
      user: { ...session.user, id: 'user-2', email: 'other@example.com' },
    } as Session

    await act(async () => {
      authStateCallback?.('SIGNED_IN', otherUser)
    })
    await waitFor(() => expect(resolvers).toHaveLength(2))
    await act(async () => {
      resolvers[1]({ data: 'athlete', error: null })
    })
    await waitFor(() => expect(state.current?.role).toBe('athlete'))

    // The answer of the first user arrives late and must be dropped.
    await act(async () => {
      resolvers[0]({ data: 'admin', error: null })
    })
    await settle()

    expect(state.current?.role).toBe('athlete')
    expect(state.current?.user?.id).toBe('user-2')
  })

  afterEach(() => {
    vi.useRealTimers()
  })
})
