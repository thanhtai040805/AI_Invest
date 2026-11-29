"use client"

import { useState } from "react"
import { ArrowLeft, KeyRound, Lock, ShieldCheck } from "lucide-react"
import {
  adminApi,
  signBrowserWebAuthnAssertion,
  type AdminSessionInfo,
  type LoginChallengeResponse,
} from "@/lib/api/admin"
import { CobaltButton, CobaltPanel, StatusBadge } from "./AdminPrimitives"

export function AdminAuthGate({
  onAuthenticated,
}: {
  onAuthenticated: (session: AdminSessionInfo) => void
}) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [challenge, setChallenge] = useState<LoginChallengeResponse | null>(null)
  const [totpCode, setTotpCode] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handlePasswordStep = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const chal = await adminApi.challengeLogin(email.trim().toLowerCase(), password)
      setChallenge(chal)
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message ?? "Đăng nhập thất bại."
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  const handleTotpStep = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!challenge) return
    setLoading(true)
    setError(null)
    try {
      const session = await adminApi.verifyTotpLogin(challenge.challengeId, totpCode.trim())
      onAuthenticated(session)
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message ?? "Mã xác thực TOTP không hợp lệ."
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  const handleWebAuthnStep = async () => {
    if (!challenge) return
    setLoading(true)
    setError(null)
    try {
      const assertion = await signBrowserWebAuthnAssertion({
        webauthnChallenge: challenge.webauthnChallenge,
        rpId: challenge.rpId,
        allowCredentials: challenge.allowCredentials,
      })
      const session = await adminApi.verifyWebAuthnLogin({
        challengeId: challenge.challengeId,
        ...assertion,
      })
      onAuthenticated(session)
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message ?? "Xác thực khóa WebAuthn thất bại."
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="min-h-dvh flex flex-col items-center justify-center px-4 py-12"
      style={{
        background:
          "radial-gradient(80% 55% at 50% 0%, rgba(30, 86, 217, 0.08), transparent 65%), #F5F7FB",
      }}
    >
      <div className="w-full max-w-[420px] space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-[6px] bg-[#1E56D9] text-white font-bold text-[13px] grid place-items-center shadow-sm">
              AI
            </span>
            <div>
              <div className="text-[15px] font-semibold text-[#0F172A] tracking-tight">
                AIInvest Sovereign Admin
              </div>
              <div className="text-[11.5px] text-[#64748B]">
                Zero-Trust Control Plane · Cookie HttpOnly
              </div>
            </div>
          </div>
          <StatusBadge tone="cobalt">FIDO2 / TOTP</StatusBadge>
        </div>

        <CobaltPanel className="p-6 space-y-5">
          {!challenge ? (
            <>
              <div className="space-y-1">
                <h1 className="text-[17px] font-semibold text-[#0F172A]">
                  Xác thực Quản trị viên (Bước 1 / 2)
                </h1>
                <p className="text-[12.5px] text-[#64748B]">
                  Phiên quản trị độc lập hoàn toàn với ví giao dịch người dùng, tự khóa sau 10 phút nhàn rỗi.
                </p>
              </div>

              {error && (
                <div className="px-3 py-2.5 rounded-[5px] bg-[#FFF1F2] border border-[#FECDD3] text-[12.5px] text-[#BE123C]">
                  {error}
                </div>
              )}

              <form onSubmit={handlePasswordStep} className="space-y-3.5">
                <label className="block space-y-1.5 text-[12.5px] font-medium text-[#334155]">
                  <span>Email quản trị</span>
                  <input
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@aiinvest.vn"
                    className="w-full h-9 px-3 rounded-[5px] border border-[#CBD5E1] bg-white text-[13.5px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E56D9]"
                  />
                </label>

                <label className="block space-y-1.5 text-[12.5px] font-medium text-[#334155]">
                  <span>Mật khẩu</span>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full h-9 px-3 rounded-[5px] border border-[#CBD5E1] bg-white text-[13.5px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E56D9]"
                  />
                </label>

                <CobaltButton
                  type="submit"
                  variant="cobalt"
                  disabled={loading}
                  className="w-full h-9"
                >
                  <Lock className="w-3.5 h-3.5" />
                  {loading ? "Đang kiểm tra…" : "Tiếp tục tới xác thực MFA"}
                </CobaltButton>
              </form>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <h1 className="text-[17px] font-semibold text-[#0F172A]">
                    Khóa Bảo Mật MFA (Bước 2 / 2)
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setChallenge(null)
                      setTotpCode("")
                      setError(null)
                    }}
                    className="inline-flex items-center gap-1 text-[12px] text-[#64748B] hover:text-[#0F172A]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Quay lại
                  </button>
                </div>
                <p className="text-[12.5px] text-[#64748B]">
                  Sử dụng khóa cứng Passkey / FIDO2 hoặc nhập mã 6 chữ số từ ứng dụng Authenticator.
                </p>
              </div>

              {error && (
                <div className="px-3 py-2.5 rounded-[5px] bg-[#FFF1F2] border border-[#FECDD3] text-[12.5px] text-[#BE123C]">
                  {error}
                </div>
              )}

              {challenge.availableMethods.includes("WEBAUTHN") && (
                <CobaltButton
                  variant="cobalt"
                  disabled={loading}
                  onClick={handleWebAuthnStep}
                  className="w-full h-9"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Xác thực bằng Passkey / YubiKey (FIDO2)
                </CobaltButton>
              )}

              {challenge.availableMethods.includes("TOTP") && (
                <form onSubmit={handleTotpStep} className="space-y-3">
                  <label className="block space-y-1.5 text-[12.5px] font-medium text-[#334155]">
                    <span>Mã TOTP 6 chữ số</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      autoFocus
                      required
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      className="w-full h-10 px-3 rounded-[5px] border border-[#CBD5E1] bg-white font-mono text-[16px] tracking-[0.3em] text-center text-[#0F172A] focus:outline-none focus:border-[#1E56D9]"
                    />
                  </label>

                  <CobaltButton
                    type="submit"
                    variant="cobalt"
                    disabled={loading || totpCode.length !== 6}
                    className="w-full h-9"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {loading ? "Đang mở phiên…" : "Mở phiên điều hành"}
                  </CobaltButton>
                </form>
              )}
            </>
          )}
        </CobaltPanel>

        <div className="text-center text-[11.5px] text-[#64748B]">
          Mọi lần đăng nhập và thao tác đều được ghi bất biến vào sổ cái băm SHA-256.
        </div>
      </div>
    </div>
  )
}
