"use client"

import { useEffect, useState } from "react"
import { ArrowUpRight, Lock, Sparkles, X } from "lucide-react"
import { Link, useRouter } from "@/lib/router"
import { buildSafeNextHref } from "@/lib/public-routes"
import { acquireBodyScrollLock } from "@/lib/scroll-lock"

const SOFT_AUTH_EVENT = "aiinvest:open-soft-auth"

export interface SoftAuthPromptDetail {
  title?: string
  description?: string
  nextPath?: string
}

export function openSoftAuthModal(detail: SoftAuthPromptDetail = {}): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<SoftAuthPromptDetail>(SOFT_AUTH_EVENT, { detail }))
}

export function SoftAuthModalHost() {
  const { path } = useRouter()
  const [state, setState] = useState<{ open: boolean; detail: SoftAuthPromptDetail }>({
    open: false,
    detail: {},
  })

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<SoftAuthPromptDetail>).detail ?? {}
      setState({ open: true, detail })
    }
    window.addEventListener(SOFT_AUTH_EVENT, onOpen)
    return () => window.removeEventListener(SOFT_AUTH_EVENT, onOpen)
  }, [])

  useEffect(() => {
    if (!state.open) return
    const release = acquireBodyScrollLock()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setState((prev) => ({ ...prev, open: false }))
    }
    window.addEventListener("keydown", onKey)
    return () => {
      release()
      window.removeEventListener("keydown", onKey)
    }
  }, [state.open])

  if (!state.open) return null

  const close = () => setState((prev) => ({ ...prev, open: false }))
  const nextTarget = state.detail.nextPath || path || "/agent"
  const signupHref = buildSafeNextHref("/signup", nextTarget)
  const loginHref = buildSafeNextHref("/login", nextTarget)

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="soft-auth-modal-title"
    >
      <div
        className="backdrop-enter absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={close}
      />
      <div className="cmd-enter relative w-full max-w-md rounded-[14px] border border-line-strong bg-surface p-6 shadow-2xl shadow-black/40">
        <button
          type="button"
          onClick={close}
          aria-label="Đóng hộp thoại"
          className="absolute right-3.5 top-3.5 grid h-8 w-8 place-items-center rounded-[7px] text-secondary hover:bg-soft hover:text-ink transition-colors"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-mineral/30 bg-mineral/10 px-2.5 py-1 text-[11px] font-medium text-mineral">
          <Lock className="h-3 w-3" aria-hidden="true" />
          <span>Tài khoản miễn phí</span>
        </div>

        <h2
          id="soft-auth-modal-title"
          className="mt-3 text-[18px] font-semibold tracking-tight text-ink leading-snug"
        >
          {state.detail.title || "Đăng nhập để lưu dữ liệu và thực hành đầu tư"}
        </h2>

        <p className="mt-2 text-[13.5px] leading-relaxed text-secondary">
          {state.detail.description ||
            "Tạo tài khoản miễn phí trong 30 giây để mở khóa toàn bộ tính năng cá nhân hóa trên AIInvest."}
        </p>

        <ul className="mt-4 space-y-2 rounded-[10px] border border-line bg-paper/70 px-3.5 py-3 text-[12.5px] text-ink-2">
          <li className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-teal" aria-hidden="true" />
            <span>
              <strong className="font-semibold text-ink">750.000 token AI/tháng</strong> hỏi đáp BCTC doanh nghiệp HOSE
            </span>
          </li>
          <li className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-mineral" aria-hidden="true" />
            <span>
              <strong className="font-semibold text-ink">Quỹ thực hành 1 tỷ ₫</strong> thi đấu trực tiếp với 12 AI Agents
            </span>
          </li>
          <li className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
            <span>Lưu danh mục theo dõi, bộ lọc cá nhân &amp; tham gia cộng đồng</span>
          </li>
        </ul>

        <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <Link
            to={signupHref}
            onClick={close}
            className="btn-primary-tone inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-[8px] px-4 text-[13px] font-semibold"
          >
            <span>Tạo tài khoản miễn phí</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <Link
            to={loginHref}
            onClick={close}
            className="inline-flex h-10 items-center justify-center rounded-[8px] border border-line-strong bg-paper px-4 text-[13px] font-medium text-ink hover:bg-soft transition-colors"
          >
            Đăng nhập
          </Link>
        </div>
      </div>
    </div>
  )
}
