"use client"

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react"
import { Check, Copy, KeyRound, RefreshCw, ShieldAlert } from "lucide-react"
import { adminApi, signBrowserWebAuthnAssertion } from "@/lib/api/admin"
export {
  CobaltSelect,
  CobaltAccountSelector,
  type CobaltSelectOption,
  type CobaltTone,
  type OrderAccountPickerItem,
} from "./CobaltSelect"

// ── Crisp White & Cobalt 8px Panel (Zero Nested Card-in-Card, Cursor-Tracked Rim) ──

export function CobaltPanel({
  children,
  className = "",
  refreshing = false,
  style,
}: {
  children: ReactNode
  className?: string
  refreshing?: boolean
  style?: CSSProperties
}) {
  const ref = useRef<HTMLElement>(null)

  const handleMove = (e: ReactPointerEvent<HTMLElement>) => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    el.style.setProperty("--mx", `${e.clientX - rect.left}px`)
    el.style.setProperty("--my", `${e.clientY - rect.top}px`)
  }

  const handleLeave = () => {
    const el = ref.current
    if (!el) return
    el.style.setProperty("--mx", "-240px")
    el.style.setProperty("--my", "-240px")
  }

  return (
    <section
      ref={ref}
      style={style}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      data-refreshing={refreshing ? "true" : undefined}
      className={`admin-pro-panel bg-white border border-[#E2E8F0] rounded-[8px] transition-opacity duration-150 ${
        refreshing ? "opacity-55" : "opacity-100"
      } ${className}`}
    >
      {children}
    </section>
  )
}

export function CobaltButton({
  children,
  onClick,
  variant = "secondary",
  size = "md",
  disabled,
  type = "button",
  className = "",
  title,
  ariaLabel,
}: {
  children: ReactNode
  onClick?: () => void
  variant?: "cobalt" | "secondary" | "ghost" | "danger"
  size?: "sm" | "md"
  disabled?: boolean
  type?: "button" | "submit"
  className?: string
  title?: string
  ariaLabel?: string
}) {
  const sz = size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[12.5px]"
  const styles: Record<string, string> = {
    cobalt:
      "bg-[#1E56D9] text-white border border-[#1E56D9] hover:bg-[#1746B8] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]",
    secondary:
      "bg-white text-[#0F172A] border border-[#CBD5E1] hover:bg-[#F0F4FA] hover:border-[#94A3B8]",
    ghost: "bg-transparent text-[#475569] hover:bg-[#F0F4FA] hover:text-[#0F172A] border border-transparent",
    danger:
      "bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3] hover:bg-[#FFE4E6]",
  }

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      className={`inline-flex items-center justify-center gap-1.5 rounded-[5px] font-medium transition-[background-color,border-color,color,transform,opacity] duration-[120ms] active:scale-[0.985] disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E56D9] ${sz} ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  )
}

export function StatusBadge({
  tone,
  children,
}: {
  tone: "cobalt" | "good" | "warn" | "crit" | "neutral"
  children: ReactNode
}) {
  const map: Record<string, string> = {
    cobalt: "bg-[#EFF4FF] text-[#1E56D9] border-[#BFDBFE]",
    good: "bg-[#ECFDF5] text-[#0E856F] border-[#A7F3D0]",
    warn: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
    crit: "bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]",
    neutral: "bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]",
  }
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 h-[21px] rounded-[4px] border text-[11px] font-semibold whitespace-nowrap ${map[tone]}`}
    >
      {children}
    </span>
  )
}

// ── Smooth RAF Kinetic Counter (Clean Single-Node DOM, Thousand Separators) ──

export function OdometerValue({
  value,
  suffix = "",
  prefix = "",
  decimals = 0,
}: {
  value: number
  suffix?: string
  prefix?: string
  decimals?: number
}) {
  const safe = Number.isFinite(value) ? value : 0
  const [displayVal, setDisplayVal] = useState<number>(safe)
  const currentRef = useRef<number>(safe)

  useEffect(() => {
    const startVal = currentRef.current
    const targetVal = safe
    if (Math.abs(targetVal - startVal) < 1e-7) return

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

    if (reduceMotion) {
      let rafId = 0
      rafId = requestAnimationFrame(() => {
        currentRef.current = targetVal
        setDisplayVal(targetVal)
      })
      return () => cancelAnimationFrame(rafId)
    }

    const dur = 340
    const t0 = performance.now()
    let rafId = 0

    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / dur)
      const eased = 1 - Math.pow(1 - t, 3)
      const next = startVal + (targetVal - startVal) * eased
      currentRef.current = next
      setDisplayVal(next)
      if (t < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        currentRef.current = targetVal
        setDisplayVal(targetVal)
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [safe])

  const formatted =
    decimals === 0
      ? Math.round(displayVal).toLocaleString("vi-VN")
      : prefix === "$"
        ? displayVal.toLocaleString("en-US", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          })
        : displayVal.toFixed(decimals)

  return (
    <span className="inline-flex items-baseline font-mono tabular-nums tracking-tight">
      {prefix && <span>{prefix}</span>}
      <span>{formatted}</span>
      {suffix && (
        <span className="ml-1 text-[12px] font-sans font-normal text-[#64748B]">{suffix}</span>
      )}
    </span>
  )
}

// ── 1.4s Tactile Hold-to-Confirm Button ─────────────────────────────────────

export function HoldToConfirmButton({
  label,
  doneLabel = "Đã kích hoạt",
  onConfirm,
  variant = "secondary",
  disabled = false,
}: {
  label: string
  doneLabel?: string
  onConfirm: () => void | Promise<void>
  variant?: "cobalt" | "secondary" | "danger"
  disabled?: boolean
}) {
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const rafRef = useRef<number | null>(null)
  const HOLD_MS = 1400

  const stopHold = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    setProgress(0)
  }, [])

  useEffect(() => () => stopHold(), [stopHold])

  const startHold = useCallback(() => {
    if (disabled || busy || done) return
    const t0 = performance.now()
    const step = (now: number) => {
      const pct = Math.min(1, (now - t0) / HOLD_MS)
      setProgress(pct)
      if (pct >= 1) {
        rafRef.current = null
        setProgress(0)
        setBusy(true)
        Promise.resolve(onConfirm())
          .then(() => {
            setDone(true)
            window.setTimeout(() => setDone(false), 2400)
          })
          .finally(() => setBusy(false))
      } else {
        rafRef.current = requestAnimationFrame(step)
      }
    }
    rafRef.current = requestAnimationFrame(step)
  }, [busy, disabled, done, onConfirm])

  const r = 6.5
  const circ = 2 * Math.PI * r

  const palette =
    variant === "cobalt"
      ? "bg-[#1E56D9] text-white border-[#1E56D9]"
      : variant === "danger"
        ? "bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]"
        : "bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#94A3B8]"

  return (
    <button
      type="button"
      disabled={disabled || busy}
      onPointerDown={startHold}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && rafRef.current === null) startHold()
      }}
      onKeyUp={stopHold}
      title="Nhấn và giữ 1.4 giây để xác nhận thao tác"
      className={`relative h-8 px-3 rounded-[5px] border text-[12px] font-medium inline-flex items-center gap-2 overflow-hidden select-none transition-transform active:scale-[0.985] disabled:opacity-50 ${palette}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 origin-left pointer-events-none"
        style={{
          transform: `scaleX(${progress})`,
          background:
            variant === "cobalt" ? "rgba(255,255,255,0.24)" : "rgba(30,86,217,0.12)",
        }}
      />
      <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true" className="relative z-10 shrink-0">
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke={variant === "cobalt" ? "rgba(255,255,255,0.35)" : "#CBD5E1"}
          strokeWidth="2"
        />
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke={done ? "#0E856F" : variant === "cobalt" ? "#FFFFFF" : "#1E56D9"}
          strokeWidth="2.2"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - (done ? 1 : progress))}
          strokeLinecap="round"
          transform="rotate(-90 9 9)"
        />
      </svg>
      <span className="relative z-10 whitespace-nowrap">
        {busy
          ? "Đang thực thi…"
          : done
            ? `✓ ${doneLabel}`
            : progress > 0
              ? `Giữ… ${Math.round(progress * 100)}%`
              : label}
      </span>
    </button>
  )
}

// ── Copyable Cryptographic SHA-256 Badge ────────────────────────────────────

export function HashCopyBadge({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false)
  const short = hash.length > 16 ? `${hash.slice(0, 7)}…${hash.slice(-6)}` : hash

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        navigator.clipboard?.writeText(hash).catch(() => {})
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1400)
      }}
      title={`SHA-256: ${hash} (Bấm để chép)`}
      className={`inline-flex items-center gap-1 h-[22px] px-2 rounded-[4px] border font-mono text-[11px] tabular-nums transition-colors ${
        copied
          ? "bg-[#ECFDF5] text-[#0E856F] border-[#A7F3D0]"
          : "bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:border-[#CBD5E1] hover:text-[#0F172A]"
      }`}
    >
      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3 opacity-70" />}
      <span>{copied ? "Đã chép SHA-256" : short}</span>
    </button>
  )
}

// ── Complete 5-State Boundary (Loading CLS=0 / Empty / Error + Retry) ───────

export function PanelDataBoundary({
  loading,
  error,
  empty,
  emptyTitle = "Chưa có dữ liệu phát sinh",
  emptyBody = "Dữ liệu sẽ xuất hiện tự động ngay khi luồng nghiệp vụ ghi nhận bản ghi đầu tiên.",
  onRetry,
  minHeight = 180,
  children,
}: {
  loading: boolean
  error: string | null
  empty?: boolean
  emptyTitle?: string
  emptyBody?: string
  onRetry?: () => void
  minHeight?: number
  children: ReactNode
}) {
  if (loading) {
    return (
      <div
        style={{ minHeight }}
        className="p-4 flex flex-col justify-center gap-3 animate-pulse"
        aria-busy="true"
      >
        <div className="h-3.5 w-44 rounded bg-[#E2E8F0]" />
        <div className="h-24 w-full rounded-[6px] bg-[#F1F5F9]" />
        <div className="h-3 w-64 rounded bg-[#E2E8F0]" />
      </div>
    )
  }

  if (error) {
    return (
      <div
        style={{ minHeight }}
        className="p-5 flex flex-col items-center justify-center text-center gap-2.5"
      >
        <ShieldAlert className="w-6 h-6 text-[#BE123C]" />
        <div className="text-[13.5px] font-semibold text-[#0F172A]">Không tải được dữ liệu phân hệ</div>
        <p className="text-[12.5px] text-[#64748B] max-w-md">{error}</p>
        {onRetry && (
          <CobaltButton variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCw className="w-3.5 h-3.5" />
            Thử tải lại
          </CobaltButton>
        )}
      </div>
    )
  }

  if (empty) {
    return (
      <div
        style={{ minHeight }}
        className="p-6 flex flex-col items-center justify-center text-center gap-1.5"
      >
        <div className="text-[13.5px] font-semibold text-[#0F172A]">{emptyTitle}</div>
        <p className="text-[12.5px] text-[#64748B] max-w-sm">{emptyBody}</p>
      </div>
    )
  }

  return <>{children}</>
}

// ── Step-Up Cryptographic Sudo Modal (180s Single-Use Payload-Bound) ────────

export function StepUpSudoModal({
  open,
  actionType,
  actionSummary,
  payload,
  onClose,
  onVerified,
}: {
  open: boolean
  actionType: string
  actionSummary: string
  payload: unknown
  onClose: () => void
  onVerified: (stepUpToken: string) => Promise<void> | void
}) {
  if (!open) return null
  return (
    <StepUpDialogBody
      actionType={actionType}
      actionSummary={actionSummary}
      payload={payload}
      onClose={onClose}
      onVerified={onVerified}
    />
  )
}

function StepUpDialogBody({
  actionType,
  actionSummary,
  payload,
  onClose,
  onVerified,
}: {
  actionType: string
  actionSummary: string
  payload: unknown
  onClose: () => void
  onVerified: (stepUpToken: string) => Promise<void> | void
}) {
  const [challenge, setChallenge] = useState<{
    challengeId: string
    webauthnChallenge: string
    rpId: string
    payloadSha256: string
    availableMethods: Array<"WEBAUTHN" | "TOTP">
    allowCredentials: Array<{ id: string; type: "public-key"; transports?: string[] }>
  } | null>(null)
  const [totpCode, setTotpCode] = useState("")
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    adminApi
      .requestStepUpChallenge(actionType, payload)
      .then((res) => {
        if (active) setChallenge(res)
      })
      .catch((e: { message?: string }) => {
        if (active) setErr(e?.message ?? "Không thể khởi tạo thử thách Step-Up.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [actionType, payload])

  const submitTotp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!challenge) return
    setLoading(true)
    setErr(null)
    try {
      const grant = await adminApi.verifyStepUp({
        challengeId: challenge.challengeId,
        method: "TOTP",
        code: totpCode.trim(),
      })
      await onVerified(grant.stepUpToken)
      onClose()
    } catch (error: unknown) {
      const msg = (error as { message?: string })?.message ?? "Xác thực TOTP thất bại."
      setErr(msg)
    } finally {
      setLoading(false)
    }
  }

  const submitWebAuthn = async () => {
    if (!challenge) return
    setLoading(true)
    setErr(null)
    try {
      const assertion = await signBrowserWebAuthnAssertion({
        webauthnChallenge: challenge.webauthnChallenge,
        rpId: challenge.rpId,
        allowCredentials: challenge.allowCredentials,
      })
      const grant = await adminApi.verifyStepUp({
        challengeId: challenge.challengeId,
        method: "WEBAUTHN",
        ...assertion,
      })
      await onVerified(grant.stepUpToken)
      onClose()
    } catch (error: unknown) {
      const msg = (error as { message?: string })?.message ?? "Xác thực khóa bảo mật thất bại."
      setErr(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xác thực nâng quyền Step-Up Sudo"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/35 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-md bg-white border border-[#CBD5E1] rounded-[8px] shadow-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-[5px] bg-[#EFF4FF] text-[#1E56D9] grid place-items-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-[14.5px] font-semibold text-[#0F172A]">Xác thực Step-Up Sudo (180 giây)</h3>
              <p className="text-[12px] text-[#64748B]">{actionSummary}</p>
            </div>
          </div>
          <CobaltButton variant="ghost" size="sm" onClick={onClose}>
            ESC
          </CobaltButton>
        </div>

        {challenge && (
          <div className="px-3 py-2 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#475569] space-y-0.5">
            <div>Action : {actionType}</div>
            <div>SHA256 : {challenge.payloadSha256.slice(0, 24)}…</div>
          </div>
        )}

        {err && (
          <div className="px-3 py-2 rounded-[5px] bg-[#FFF1F2] border border-[#FECDD3] text-[12px] text-[#BE123C]">
            {err}
          </div>
        )}

        {challenge?.availableMethods.includes("WEBAUTHN") && (
          <CobaltButton
            variant="cobalt"
            className="w-full"
            disabled={loading}
            onClick={submitWebAuthn}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Chạm khóa bảo mật Passkey / FIDO2
          </CobaltButton>
        )}

        {challenge?.availableMethods.includes("TOTP") && (
          <form onSubmit={submitTotp} className="space-y-2.5">
            <label className="block text-[12px] font-medium text-[#334155]">
              Mã Authenticator TOTP (6 chữ số)
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                autoFocus
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="mt-1 w-full h-9 px-3 rounded-[5px] border border-[#CBD5E1] bg-white font-mono text-[14px] tracking-[0.25em] text-[#0F172A] focus:outline-none focus:border-[#1E56D9]"
              />
            </label>
            <div className="flex justify-end gap-2">
              <CobaltButton variant="secondary" onClick={onClose}>
                Hủy
              </CobaltButton>
              <CobaltButton
                type="submit"
                variant="cobalt"
                disabled={loading || totpCode.length !== 6}
              >
                Xác nhận & Thực thi
              </CobaltButton>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
