import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { UserRole } from './auth.types'

interface SessionContextValue {
  session: Session | null
  user: User | null
  role: UserRole | null
  isLoading: boolean
}

const SessionContext = createContext<SessionContextValue>({
  session: null,
  user: null,
  role: null,
  isLoading: true,
})

/** Narrows the answer of the database to the roles the app knows. */
function toUserRole(value: unknown): UserRole | null {
  return value === 'athlete' || value === 'admin' ? value : null
}

/**
 * Resolves the role of the signed-in user from the database.
 *
 * `public.current_user_role()` is the single source of truth for the role:
 * the JWT claim (`user_metadata.role`) is not read anymore.
 */
async function fetchCurrentUserRole(): Promise<UserRole | null> {
  try {
    const { data, error } = await supabase.rpc('current_user_role')
    if (error) {
      console.error('Could not resolve the user role from the database:', error.message)
      return null
    }
    return toUserRole(data as unknown)
  } catch (error) {
    console.error('Could not resolve the user role from the database:', error)
    return null
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [role, setRole] = useState<UserRole | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const roleRef = useRef<UserRole | null>(null)
  const lookedUpTokenRef = useRef<string | null>(null)

  useEffect(() => {
    let isMounted = true
    let pendingLookup: ReturnType<typeof setTimeout> | undefined
    let latestLookup = 0
    let authEvents = 0

    const applySession = async (nextSession: Session | null) => {
      const lookupId = ++latestLookup

      if (!nextSession) {
        if (!isMounted) return
        roleRef.current = null
        lookedUpTokenRef.current = null
        setSession(null)
        setRole(null)
        setIsLoading(false)
        return
      }

      // The same session was already looked up (the initial session arrives
      // twice: once from getSession, once from the INITIAL_SESSION event).
      if (nextSession.access_token === lookedUpTokenRef.current) {
        if (!isMounted) return
        setSession(nextSession)
        return
      }

      lookedUpTokenRef.current = nextSession.access_token

      // The role is only known once the database answered: `isLoading` stays on
      // until then, so no consumer mistakes "not resolved yet" for "not admin".
      if (roleRef.current === null) setIsLoading(true)

      const nextRole = await fetchCurrentUserRole()

      // A newer session (or a newer lookup) already won: drop this answer.
      if (!isMounted || lookupId !== latestLookup) return

      roleRef.current = nextRole
      setSession(nextSession)
      setRole(nextRole)
      setIsLoading(false)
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
        if (isMounted) setIsLoading(false)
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

    return () => {
      isMounted = false
      if (pendingLookup !== undefined) clearTimeout(pendingLookup)
      subscription.unsubscribe()
    }
  }, [])

  const user = session?.user ?? null

  return (
    <SessionContext.Provider value={{ session, user, role, isLoading }}>
      {children}
    </SessionContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  return useContext(SessionContext)
}
