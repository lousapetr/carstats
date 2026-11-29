import { createContext, useContext } from 'react'

export interface AuthContextValue {
  email: string | null
  isPending: boolean
  // /auth/me failed for a reason other than 401 (a 5xx, the network) — shown
  // as an error rather than the login screen, since the session may be fine.
  isError: boolean
  retry: () => void
  login: () => void
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
