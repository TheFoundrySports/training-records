import { Navigate } from 'react-router'
import { useAuth } from './AuthContext'

interface AdminRouteProps {
  children: React.ReactNode
}

export function AdminRoute({ children }: AdminRouteProps) {
  const { role, isRoleResolved } = useAuth()

  // The role comes from the database, so it can arrive after the session. Wait
  // for it instead of redirecting a user whose role is not known yet.
  if (!isRoleResolved) return null

  if (role !== 'admin') {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
