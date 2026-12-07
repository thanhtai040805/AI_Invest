"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, Menu, X } from "lucide-react"

interface LandingHeaderProps {
  onNavigate: (to: string) => void
}

const NAV_ITEMS = [
  { label: "Phân tích mẫu", href: "#ai-showcase" },
  { label: "Bằng chứng", href: "#scanner" },
  { label: "Cách hoạt động", href: "#agents" },
  { label: "Giải đáp", href: "#faq" },
] as const

export function BrandMark({ onClick }: { onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group inline-flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#38bdf8]"
      aria-label="AIInvest — Trang chủ"
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="transition-transform duration-300 group-hover:scale-[1.06]"
      >
        <path
          d="M3.5 19.5L10.8 4.2L15.4 13.8"
          stroke="#FFFFFF"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M9.4 14.8H20"
          stroke="#38BDF8"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <circle cx="20" cy="19.2" r="2.1" fill="#FF6B2C" />
      </svg>
      <span className="text-[16px] font-semibold tracking-[-0.03em] text-white">
        AI<span className="font-normal text-[#94a3b8]">Invest</span>
      </span>
    </button>
  )
}

export function LandingHeader({ onNavigate }: LandingHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 28)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!menuOpen || !dialog) return
    const menuTrigger = menuTriggerRef.current
    const previousOverflow = document.body.style.overflow
    const onResize = () => {
      if (window.innerWidth >= 1024) setMenuOpen(false)
    }
    document.body.style.overflow = "hidden"
    dialog.showModal()
    window.addEventListener("resize", onResize)
    return () => {
      dialog.close()
      document.body.style.overflow = previousOverflow
      menuTrigger?.focus({ preventScroll: true })
      window.removeEventListener("resize", onResize)
    }
  }, [menuOpen])

  return (
    <>
      <a
        href="#landing-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-5 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-5 focus:py-3 focus:text-sm focus:font-medium focus:text-black"
      >
        Đi tới nội dung chính
      </a>
      <header className="sticky top-0 z-50 px-4 pt-3 sm:px-6">
        <div
          className={`mx-auto flex h-[56px] max-w-[1280px] items-center justify-between rounded-full px-3 transition-colors duration-200 sm:px-6 ${
            scrolled
              ? "border border-white/[0.12] bg-[#070a10]/94 shadow-[0_14px_36px_-14px_rgba(0,0,0,0.92)]"
              : "border border-transparent bg-transparent"
          }`}
        >
          <BrandMark onClick={() => onNavigate("/")} />

          <nav
            aria-label="Điều hướng chính"
            className="hidden items-center gap-1 rounded-full border border-white/[0.09] bg-[#0a0e16]/88 px-1.5 py-1 lg:flex"
          >
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="rounded-full px-4 py-1.5 text-[13px] font-medium text-[#b4c2d0] transition-colors duration-200 hover:bg-white/[0.07] hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => onNavigate("/login")}
              className="hidden rounded-full px-3 py-1.5 text-[13px] font-medium text-[#b4c2d0] transition-colors hover:text-white sm:inline-flex"
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => onNavigate("/signup")}
              className="lm-btn lm-btn-solid h-9 px-4 text-[13px] max-[359px]:!hidden"
            >
              <span>Tạo tài khoản</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              ref={menuTriggerRef}
              onClick={() => setMenuOpen(true)}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-nav"
              aria-label={menuOpen ? "Đóng menu" : "Mở menu điều hướng"}
              className="grid h-11 w-11 place-items-center rounded-full border border-white/14 bg-white/[0.04] text-white transition-colors hover:bg-white/[0.1] lg:hidden"
            >
              {menuOpen ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Menu className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

        <dialog
          ref={dialogRef}
          id="landing-mobile-nav"
          aria-label="Menu điều hướng"
          onCancel={() => setMenuOpen(false)}
          className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none flex-col border-0 bg-[#070a10] px-6 pb-8 pt-6 text-white open:flex backdrop:bg-black/80"
        >
          <div className="flex items-center justify-between">
            <BrandMark onClick={() => {
              setMenuOpen(false)
              onNavigate("/")
            }} />
            <button type="button" onClick={() => setMenuOpen(false)} aria-label="Đóng menu" className="grid h-11 w-11 place-items-center rounded-full border border-white/15">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <nav aria-label="Điều hướng di động" className="mt-12 flex flex-col divide-y divide-white/[0.1]">
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className="flex items-center justify-between py-5 text-[22px] font-medium text-[#e4edf6] transition-colors hover:text-white"
              >
                <span>{item.label}</span>
                <ArrowUpRight className="h-4.5 w-4.5 text-[#7c8b9a]" aria-hidden="true" />
              </a>
            ))}
          </nav>

          <div className="mt-auto flex flex-col gap-3 pt-10">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                onNavigate("/signup")
              }}
              className="lm-btn lm-btn-solid h-12 w-full text-[15px]"
            >
              Tạo tài khoản
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                onNavigate("/login")
              }}
              className="lm-btn lm-btn-ghost h-12 w-full text-[15px]"
            >
              Đăng nhập
            </button>
          </div>
        </dialog>
    </>
  )
}
