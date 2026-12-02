import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { UserRole } from './auth.types'

interface SessionContextValue {
  session: Session | null
  user: User | null
  role: UserRole | null
  /** True while the session is being read. The role does not block it. */
  isLoading: boolean
  /**
   * True once the role has been resolved (or failed to resolve). The role
   * arrives after the session, because it comes from the database.
   */
  isRoleResolved: boolean
}

const SessionContext = createContext<SessionContextValue>({
  session: null,
  user: null,
  role: null,
  isLoading: true,
  isRoleResolved: false,
})

/** Narrows the answer of the database to the roles the app knows. */
function toUserRole(value: unknown): UserRole | null {
  return value === 'athlete' || value === 'admin' ? value : null
}

interface RoleLookup {
  role: UserRole | null
  /** False when the lookup failed: the caller decides whether to keep what it has. */
  ok: boolean
}

/** A stalled request must not keep the app in its loading state for ever. */
const ROLE_LOOKUP_TIMEOUT_MS = 5000

/**
 * Resolves the role of the signed-in user from the database.
 *
 * `public.current_user_role()` is the single source of truth for the role:
 * the JWT claim (`user_metadata.role`) is not read anymore. The lookup is
 * bounded: a request that never answers is treated as a failure, so the app
 * always leaves its loading state.
 */
async function fetchCurrentUserRole(): Promise<RoleLookup> {
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<{ data: unknown; error: { message: string } }>((resolve) => {
    timer = setTimeout(
      () => resolve({ data: null, error: { message: 'timeout' } }),
      ROLE_LOOKUP_TIMEOUT_MS,
    )
  })

  try {
    const { data, error } = await Promise.race([supabase.rpc('current_user_role'), timeout])

    if (error) {
      console.error('Could not resolve the user role from the database:', error.message)
      return { role: null, ok: false }
    }

    return { role: toUserRole(data as unknown), ok: true }
  } catch (error) {
    console.error('Could not resolve the user role from the database:', error)
    return { role: null, ok: false }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** A transient failure must not cost the user their role until the next token refresh. */
const RETRY_DELAY_MS = 250

/**
 * A role lookup that belongs to one session.
 *
 * The lookup is shared: every effect run that sees the same access token
 * waits for the same answer, so the database is asked once per token even
 * when React runs the effect twice (StrictMode, in development).
 */
interface RoleLookupTask {
  /** The access token the lookup belongs to. */
  token: string
  /** The user the lookup was started for. */
  userId: string
  /** True when the role that is applied right now belongs to that same user. */
  isSameUser: boolean
  /** The lookup itself. It never rejects: a failure is part of the answer. */
  promise: Promise<RoleLookup>
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [role, setRole] = useState<UserRole | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isRoleResolved, setIsRoleResolved] = useState(false)
  const roleRef = useRef<UserRole | null>(null)
  const sessionRef = useRef<Session | null>(null)
  const lookedUpTokenRef = useRef<string | null>(null)
  const userIdRef = useRef<string | null>(null)
  const roleLookupRef = useRef<RoleLookupTask | null>(null)
  // The mount flag lives in a ref, not in the body of the effect: React
  // StrictMode runs the effect twice, and a flag that belongs to one run is
  // false by the time its awaited lookup answers.
  const mountedRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true

    let pendingLookup: ReturnType<typeof setTimeout> | undefined
    let pendingRetry: ReturnType<typeof setTimeout> | undefined
    let resolveRetry: (() => void) | undefined
    let latestRefresh = 0
    let authEvents = 0

    const applyRole = (nextRole: UserRole | null) => {
      roleRef.current = nextRole
      setRole(nextRole)
    }

    /**
     * Starts the role lookup for a session and shares it.
     *
     * The answer is waited for by whoever holds the task, so the run of the
     * effect that started the lookup is not the only one that can apply it.
     */
    const startRoleLookup = (nextSession: Session): RoleLookupTask => {
      const token = nextSession.access_token
      const userId = nextSession.user.id

      // A refreshed token for the SAME user must not lose the role when the
      // lookup fails (a transient error would hide the admin menu), but a
      // DIFFERENT user must never inherit the role of the previous one.
      const isSameUser = userIdRef.current === userId

      const promise = (async () => {
        let lookup = await fetchCurrentUserRole()

        // One retry: a transient network error must not leave the user without
        // a role until the next token refresh.
        if (!lookup.ok && mountedRef.current && sessionRef.current?.access_token === token) {
          await new Promise<void>((resolve) => {
            resolveRetry = resolve
            pendingRetry = setTimeout(() => {
              pendingRetry = undefined
              resolveRetry = undefined
              resolve()
            }, RETRY_DELAY_MS)
          })

          // The session moved on while the retry waited: this answer is not
          // wanted any more.
          if (!mountedRef.current || sessionRef.current?.access_token !== token) return lookup

          lookup = await fetchCurrentUserRole()
        }

        return lookup
      })()

      const task: RoleLookupTask = { token, userId, isSameUser, promise }
      roleLookupRef.current = task
      return task
    }

    /**
     * Applies the answer of a lookup, when it still belongs to the session
     * that is current.
     */
    const applyLookup = async (task: RoleLookupTask) => {
      const lookup = await task.promise

      // The provider is gone, or the session moved on to another token: the
      // answer belongs to a session that is no longer the current one.
      if (!mountedRef.current) return
      if (sessionRef.current?.access_token !== task.token) return

      applyRole(lookup.ok ? lookup.role : task.isSameUser ? roleRef.current : null)
      userIdRef.current = task.userId
      setIsRoleResolved(true)
    }

    const applySession = async (nextSession: Session | null) => {
      if (!mountedRef.current) return

      if (!nextSession) {
        roleRef.current = null
        sessionRef.current = null
        lookedUpTokenRef.current = null
        userIdRef.current = null
        roleLookupRef.current = null
        setSession(null)
        setRole(null)
        setIsRoleResolved(false)
        setIsLoading(false)
        return
      }

      // The same session was already looked up (the initial session arrives
      // twice: once from getSession, once from the INITIAL_SESSION event).
      // The lookup that is already in flight must not be invalidated, or the
      // role would never resolve.
      if (nextSession.access_token === lookedUpTokenRef.current) {
        setSession(nextSession)

        // The answer of the running lookup is applied by whoever waits for it.
        // The run of the effect that started it can be gone already (React
        // StrictMode runs the effect twice), and the role must not be lost
        // with it.
        const task = roleLookupRef.current
        if (task && task.token === nextSession.access_token) {
          void applyLookup(task)
        }
        return
      }

      // The session is published before the role is resolved: the lookup is
      // bounded by its timeout, and the session must never wait behind it. The
      // loading state is about the session alone.
      sessionRef.current = nextSession
      setSession(nextSession)
      setIsLoading(false)

      const task = startRoleLookup(nextSession)
      lookedUpTokenRef.current = nextSession.access_token
      void applyLookup(task)
    }

    // The database decides the role, so a promotion or a demotion must not wait
    // for the access token to expire: re-read it when the window comes back.
    const refreshRole = async () => {
      // Only a signed-in user has a role: focusing a logged-out window must not
      // ask the database for one.
      if (!sessionRef.current) return

      const refreshId = ++latestRefresh
      const token = sessionRef.current.access_token
      const lookup = await fetchCurrentUserRole()

      // A newer refresh won, the session changed while the lookup was in
      // flight, or the lookup failed: keep what we have rather than applying a
      // role that belongs to another session.
      if (!mountedRef.current || !lookup.ok || refreshId !== latestRefresh) return
      if (sessionRef.current?.access_token !== token) return
      applyRole(lookup.role)
    }

    const onFocus = () => {
      void refreshRole()
    }

    // Get initial session
    void supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        // An auth event that arrived first knows better than this snapshot.
        if (authEvents > 0) return
        return applySession(session)
      })
      .catch(() => {
        if (mountedRef.current) setIsLoading(false)
      })

    // Listen to auth state changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      authEvents += 1
      // The lookup runs outside the callback: it reads the session again
      // internally, which would deadlock with the lock the callback holds.
      pendingLookup = setTimeout(() => {
        pendingLookup = undefined
        void applySession(nextSession)
      }, 0)
    })

    window.addEventListener('focus', onFocus)

    return () => {
      mountedRef.current = false
      if (pendingLookup !== undefined) clearTimeout(pendingLookup)
      if (pendingRetry !== undefined) {
        clearTimeout(pendingRetry)
        pendingRetry = undefined
      }
      // The retry must not wait for a timer that will never fire: the lookup
      // that waits for it has to end with the provider.
      if (resolveRetry !== undefined) {
        resolveRetry()
        resolveRetry = undefined
      }
      window.removeEventListener('focus', onFocus)
      subscription.unsubscribe()
    }
  }, [])

  const user = session?.user ?? null

  return (
    <SessionContext.Provider value={{ session, user, role, isLoading, isRoleResolved }}>
      {children}
    </SessionContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  return useContext(SessionContext)
}
