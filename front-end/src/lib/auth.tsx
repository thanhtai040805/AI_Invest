"use client"
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react"
import { authApi, clearAllClientCache } from "./api"
import { tokenStore } from "./api/client"
import { trackUserActivity } from "./analytics-beacon"

type User = { id: string; email: string; displayName?: string | null; role?: string }

const AUTH_SNAPSHOT_KEY = "aiinvest:auth_user"
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect

function readCachedUser(): User | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(AUTH_SNAPSHOT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<User>
    if (parsed && typeof parsed.id === "string" && typeof parsed.email === "string") {
      return {
        id: parsed.id,
        email: parsed.email,
        displayName: parsed.displayName ?? null,
        role: parsed.role,
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return null
}

function writeCachedUser(user: User | null): void {
  if (typeof window === "undefined") return
  try {
    if (!user) {
      window.sessionStorage.removeItem(AUTH_SNAPSHOT_KEY)
    } else {
      window.sessionStorage.setItem(
        AUTH_SNAPSHOT_KEY,
        JSON.stringify({
          id: user.id,
          email: user.email,
          displayName: user.displayName ?? null,
          role: user.role,
        })
      )
    }
  } catch {
    // Ignore storage access errors
  }
}

export type OtpChallengeResponse = {
  message: string
  verificationToken?: string
  resetToken?: string
  expiresInSeconds: number
  devCode?: string
}

type Auth = {
  authed: boolean
  loading: boolean
  name: string
  user: User | null
  login: (email: string, password: string) => Promise<void>
  sendRegisterCode: (name: string, email: string) => Promise<OtpChallengeResponse>
  register: (
    name: string,
    email: string,
    password: string,
    verificationCode?: string,
    verificationToken?: string
  ) => Promise<void>
  forgotPassword: (email: string) => Promise<OtpChallengeResponse>
  verifyResetCode: (email: string, code: string, resetToken: string) => Promise<void>
  resetPassword: (
    email: string,
    code: string,
    resetToken: string,
    newPassword: string
  ) => Promise<void>
  loginWithGoogle: (payload: {
    credential?: string
    accessToken?: string
    email?: string
    displayName?: string
  }) => Promise<void>
  logout: () => Promise<void>
}

const Ctx = createContext<Auth | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  // Hydrate cached session snapshot before first paint so <Shell> & page hooks mount in parallel with /auth/me
  useIsomorphicLayoutEffect(() => {
    if (!tokenStore.get()) {
      writeCachedUser(null)
      setLoading(false)
      return
    }
    const cached = readCachedUser()
    if (cached) {
      setUser(cached)
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!tokenStore.get()) {
      return
    }
    let active = true
    authApi
      .me()
      .then((value) => {
        if (active) {
          setUser(value)
          writeCachedUser(value)
        }
      })
      .catch(() => {
        if (active) {
          writeCachedUser(null)
          setUser(null)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const applyAuthenticatedUser = (accessToken: string, nextUser: User) => {
    clearAllClientCache()
    tokenStore.set(accessToken)
    writeCachedUser(nextUser)
    setUser(nextUser)
  }

  const login = async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase()
    const result = await authApi.login(cleanEmail, password)
    applyAuthenticatedUser(result.accessToken, result.user)
    trackUserActivity({ eventType: "LOGIN", route: "/login", label: "Đăng nhập tài khoản" })
  }

  const sendRegisterCode = async (name: string, email: string) => {
    const cleanEmail = email.trim().toLowerCase()
    const cleanName = name.trim().replace(/\s+/g, " ")
    return authApi.sendRegisterCode(cleanEmail, cleanName)
  }

  const register = async (
    name: string,
    email: string,
    password: string,
    verificationCode?: string,
    verificationToken?: string
  ) => {
    const cleanEmail = email.trim().toLowerCase()
    const cleanName = name.trim().replace(/\s+/g, " ")
    const result = await authApi.register(
      cleanEmail,
      password,
      cleanName,
      verificationCode?.trim(),
      verificationToken
    )
    applyAuthenticatedUser(result.accessToken, result.user)
    trackUserActivity({ eventType: "SIGNUP", route: "/signup", label: "Đăng ký tài khoản mới" })
  }

  const forgotPassword = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase()
    return authApi.forgotPassword(cleanEmail)
  }

  const verifyResetCode = async (email: string, code: string, resetToken: string) => {
    const cleanEmail = email.trim().toLowerCase()
    await authApi.verifyResetCode(cleanEmail, code.trim(), resetToken)
  }

  const resetPassword = async (
    email: string,
    code: string,
    resetToken: string,
    newPassword: string
  ) => {
    const cleanEmail = email.trim().toLowerCase()
    const result = await authApi.resetPassword(
      cleanEmail,
      code.trim(),
      resetToken,
      newPassword
    )
    applyAuthenticatedUser(result.accessToken, result.user)
  }

  const loginWithGoogle = async (payload: {
    credential?: string
    accessToken?: string
    email?: string
    displayName?: string
  }) => {
    const result = await authApi.googleLogin(payload)
    applyAuthenticatedUser(result.accessToken, result.user)
    trackUserActivity({ eventType: "LOGIN", route: "/login", label: "Đăng nhập Google" })
  }

  const logout = async () => {
    try {
      await authApi.logout()
    } finally {
      clearAllClientCache()
      writeCachedUser(null)
      tokenStore.clear()
      setUser(null)
      window.location.assign("/")
    }
  }

  return (
    <Ctx.Provider
      value={{
        authed: !!user,
        loading,
        name: user?.displayName || user?.email?.split("@")[0] || "",
        user,
        login,
        sendRegisterCode,
        register,
        forgotPassword,
        verifyResetCode,
        resetPassword,
        loginWithGoogle,
        logout,
      }}
    >
      {children}
    </Ctx.Provider>
  )
}

export const useAuth = () => {
  const value = useContext(Ctx)
  if (!value) throw new Error("AuthProvider is missing")
  return value
}
