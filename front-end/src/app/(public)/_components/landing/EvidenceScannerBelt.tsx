"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, MoveHorizontal, Pause, Play } from "lucide-react"

interface ScannerCardSpec {
  id: string
  tag: string
  headline: string
  subline: string
  inputs: [string, string]
  outputTitle: string
  evidence: [string, string, string]
  sourceNote: string
  surfaceClass: string
  accentHex: string
}

const SCANNER_CARDS: ScannerCardSpec[] = [
  {
    id: "cash-flow",
    tag: "Báo cáo tài chính",
    headline: "Lợi nhuận tăng. Tiền đã về chưa?",
    subline: "Đọc kết quả kinh doanh cùng lưu chuyển tiền tệ và thuyết minh các khoản phải thu.",
    inputs: ["Lợi nhuận kế toán", "Dòng tiền kinh doanh"],
    outputTitle: "Đặt lợi nhuận cạnh dòng tiền.",
    evidence: [
      "So sánh lợi nhuận và tiền thu từ hoạt động kinh doanh.",
      "Tìm biến động ở phải thu, tồn kho và vốn lưu động.",
      "Giữ lại kỳ báo cáo và vị trí của từng trích dẫn.",
    ],
    sourceNote: "Cần đối chiếu: lưu chuyển tiền tệ và thuyết minh báo cáo.",
    surfaceClass: "bg-gradient-to-br from-[#191310] via-[#12161d] to-[#0a0d12] border-[#ff6b2c]/25",
    accentHex: "#FF6B2C",
  },
  {
    id: "business-plan",
    tag: "Tài liệu đại hội cổ đông",
    headline: "Kế hoạch năm nay dựa vào điều gì?",
    subline: "Đọc mục tiêu doanh thu, kế hoạch đầu tư và các giả định ban lãnh đạo công bố.",
    inputs: ["Mục tiêu kinh doanh", "Giả định tăng trưởng"],
    outputTitle: "Tách kế hoạch khỏi kết quả.",
    evidence: [
      "Phân biệt mục tiêu công bố với kết quả đã thực hiện.",
      "Ghi rõ thời hạn và điều kiện của từng kế hoạch.",
      "Đánh dấu giả định cần theo dõi ở kỳ báo cáo tiếp theo.",
    ],
    sourceNote: "Cần đối chiếu: nghị quyết và tài liệu đại hội cổ đông.",
    surfaceClass: "bg-gradient-to-br from-[#121622] via-[#11151d] to-[#090b10] border-[#93c5fd]/25",
    accentHex: "#93C5FD",
  },
  {
    id: "disclosure",
    tag: "Công bố thông tin",
    headline: "Một thông báo mới thay đổi điều gì?",
    subline: "Đặt sự kiện vừa công bố vào bối cảnh hoạt động và những cam kết trước đó của doanh nghiệp.",
    inputs: ["Sự kiện công bố", "Bối cảnh doanh nghiệp"],
    outputTitle: "Biết điều gì cần kiểm tra lại.",
    evidence: [
      "Ghi nhận sự kiện, thời điểm và bên liên quan.",
      "Đối chiếu thông báo mới với thông tin đã công bố.",
      "Nêu phần chưa đủ dữ liệu trước khi đưa ra nhận định.",
    ],
    sourceNote: "Cần đối chiếu: văn bản công bố và tài liệu được dẫn chiếu.",
    surfaceClass: "bg-gradient-to-br from-[#0e1b18] via-[#10161c] to-[#080c10] border-[#34d399]/25",
    accentHex: "#34D399",
  },
]

const BELT_CARDS = [...SCANNER_CARDS, ...SCANNER_CARDS]

function DocumentFace({ card }: { card: ScannerCardSpec }) {
  return (
    <div className="relative flex h-full flex-col">
      <p className="text-[12px] font-medium" style={{ color: card.accentHex }}>
        {card.tag}
      </p>
      <h3 className="mt-5 max-w-[24ch] font-serif text-[25px] leading-[1.2] tracking-[-0.02em] text-[#f4f7fa] lg:text-[28px]">
        {card.headline}
      </h3>
      <p className="mt-3 text-[14px] leading-[1.65] text-[#b2bec8]">{card.subline}</p>
      <div className="mt-5 grid grid-cols-2 gap-4 border-t border-white/12 pt-4 lg:mt-auto">
        {card.inputs.map((input) => (
          <p key={input} className="text-[13px] font-medium leading-snug text-[#e2eaf0]">{input}</p>
        ))}
      </div>
    </div>
  )
}

function EvidenceFace({ card }: { card: ScannerCardSpec }) {
  return (
    <div className="flex h-full flex-col">
      <h3 className="text-[19px] font-semibold leading-[1.3] tracking-[-0.02em] text-[#f4f7fa]">
        {card.outputTitle}
      </h3>
      <ul className="mt-4 space-y-3 text-[14px] leading-[1.55] text-[#b2bec8]">
        {card.evidence.map((item) => (
          <li key={item} className="flex gap-3">
            <span aria-hidden="true" className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-[#ff9a6b]" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
      <p className="mt-5 border-t border-white/10 pt-3 text-[12px] leading-[1.5] text-[#9aa8b4] lg:mt-auto">
        {card.sourceNote}
      </p>
    </div>
  )
}

const PARTICLE_PALETTE = [
  "#FF4A12",
  "#FF5A1F",
  "#FF6B2C",
  "#FF8A3D",
  "#FFB06A",
  "#FFD9B5",
  "#FFF3E6",
]

function hash32(a: number, b: number, c: number): number {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 2147483647)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  life: number
}

export function EvidenceScannerBelt() {
  const beltRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const cardRefs = useRef<Array<HTMLDivElement | null>>([])
  const codeRefs = useRef<Array<HTMLDivElement | null>>([])

  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(false)
  const stepTriggerRef = useRef<((direction: number) => void) | null>(null)
  const syncPlaybackRef = useRef<(() => void) | null>(null)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const selectedCard = SCANNER_CARDS[selectedIdx]

  useEffect(() => {
    pausedRef.current = paused
    syncPlaybackRef.current?.()
  }, [paused])

  useEffect(() => {
    const belt = beltRef.current
    const canvas = canvasRef.current
    if (!belt || !canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)")
    let reducedMotion = motionPreference.matches
    const desktop = window.matchMedia("(min-width: 1024px)")

    let rafId = 0
    let visible = true
    let tabVisible = !document.hidden
    let bw = 0
    let bh = 0
    let cw = 520
    let ch = 310
    let gap = 52
    let cardTop = 58
    let Lx = 500
    let dpr = 1

    let off = 0
    let vel = 0
    let hoverAmt = 0
    let hovering = false
    let dragging = false
    let lastPtrX = 0
    let lastPtrTime = 0
    const sparks: Spark[] = []

    // Batch particles by color to limit canvas state changes.
    const MAX_PER_BUCKET = 1200
    const bucketBufs = PARTICLE_PALETTE.map(() => new Float32Array(MAX_PER_BUCKET * 3))
    const bucketLens = new Int32Array(PARTICLE_PALETTE.length)

    // Cached visibility flags per card to skip redundant DOM style writes
    const lastCardHidden = new Uint8Array(BELT_CARDS.length)
    const lastCodeHidden = new Uint8Array(BELT_CARDS.length)
    lastCardHidden.fill(2)
    lastCodeHidden.fill(2)
    let hazeGrad: CanvasGradient | null = null

    const measure = () => {
      const rect = belt.getBoundingClientRect()
      bw = Math.max(1, rect.width)
      bh = Math.max(1, rect.height)
      dpr = Math.min(window.devicePixelRatio || 1, 1.15)
      canvas.width = Math.round(bw * dpr)
      canvas.height = Math.round(bh * dpr)
      Lx = bw / 2
      hazeGrad = ctx.createLinearGradient(Lx, 0, Lx + 150, 0)
      hazeGrad.addColorStop(0, "rgba(255, 96, 40, 0.40)")
      hazeGrad.addColorStop(1, "rgba(255, 96, 40, 0)")

      const firstCard = cardRefs.current[0]
      if (firstCard) {
        const cr = firstCard.getBoundingClientRect()
        if (cr.width > 0 && cr.height > 0) {
          cw = cr.width
          ch = cr.height
        }
      }
      gap = bw < 768 ? Math.max(28, bw * 0.07) : Math.max(44, bw * 0.042)
      cardTop = Math.max(48, (bh - ch) / 2)

      for (let i = 0; i < BELT_CARDS.length; i++) {
        const cEl = cardRefs.current[i]
        const codeEl = codeRefs.current[i]
        if (cEl) cEl.style.top = `${cardTop}px`
        if (codeEl) codeEl.style.top = `${cardTop}px`
      }
    }

    measure()
    off = Lx - 0.56 * cw
    vel = reducedMotion ? 0 : -Math.min(115, bw * 0.075)

    let prevTime = performance.now()

    const renderStep = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000))
      prevTime = now

      const autoSpeed = reducedMotion || pausedRef.current ? 0 : -Math.min(115, bw * 0.072)
      const hoverTarget = hovering ? 1 : 0
      hoverAmt += (hoverTarget - hoverAmt) * Math.min(1, dt * 4)
      const targetVel = autoSpeed * (1 - 0.65 * hoverAmt)
      if (pausedRef.current && !dragging) vel = 0

      if (!dragging) {
        vel += (targetVel - vel) * (1 - Math.exp(-2.2 * dt))
        off += vel * dt
      }

      const span = cw + gap
      const period = span * BELT_CARDS.length

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, bw, bh)
      bucketLens.fill(0)

      const tSec = now * 0.001
      const twinkleBucket = Math.floor(tSec * 9) + 97
      const stepPx = 4.5

      for (let i = 0; i < BELT_CARDS.length; i++) {
        const x = mod(off + i * span + span, period) - span
        const rightEdge = x + cw
        const offscreen = rightEdge < -60 || x > bw + 60
        const cut = Math.max(0, Math.min(cw, Lx - x))

        const cardEl = cardRefs.current[i]
        const codeEl = codeRefs.current[i]

        // The right viewport clips incoming documents at the laser.
        if (cardEl) {
          const hideCard = offscreen || rightEdge <= Lx
          if (hideCard) {
            if (lastCardHidden[i] !== 1) {
              cardEl.style.visibility = "hidden"
              lastCardHidden[i] = 1
            }
          } else {
            if (lastCardHidden[i] !== 0) {
              cardEl.style.visibility = "visible"
              lastCardHidden[i] = 0
            }
            cardEl.style.transform = `translate3d(${(x - Lx).toFixed(1)}px, 0, 0)`
          }
        }

        // The left viewport reveals the corresponding evidence.
        if (codeEl) {
          const hideCode = offscreen || cut <= 0.5
          if (hideCode) {
            if (lastCodeHidden[i] !== 1) {
              codeEl.style.visibility = "hidden"
              lastCodeHidden[i] = 1
            }
          } else {
            if (lastCodeHidden[i] !== 0) {
              codeEl.style.visibility = "visible"
              lastCodeHidden[i] = 0
            }
            codeEl.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`
          }
        }

        if (cut > 0 && rightEdge > Lx && !offscreen) {
          const hazeW = Math.min(150, rightEdge - Lx)
          if (hazeW > 1 && hazeGrad) {
            ctx.fillStyle = hazeGrad
            ctx.fillRect(Lx, cardTop, hazeW, ch)
          }

          const R = Math.max(40, 0.28 * cw)
          const startGx = Math.max(0, Math.floor(cut / stepPx))
          const endGx = Math.min(Math.floor(cw / stepPx), Math.ceil((cut + R) / stepPx))
          const totalRows = Math.floor(ch / stepPx)

          for (let gx = startGx; gx <= endGx; gx++) {
            const sx = x + gx * stepPx
            const d = sx - Lx
            if (d < 0 || d > R) continue
            const p = Math.pow(1 - d / R, 1.7)

            for (let row = -4; row <= totalRows + 4; row++) {
              const inside = row >= 0 && row <= totalRows
              const threshold = inside
                ? p * 0.92
                : p * 0.16 * (1 - (row < 0 ? -row : row - totalRows) / 4.5)

              if (hash32(gx, row, i) >= threshold) continue
              if (!reducedMotion && hash32(gx, row, twinkleBucket) < 0.22) continue

              const h2 = hash32(row, gx, i + 31)
              const colorIdx = Math.min(
                6,
                Math.max(0, d <= 10 ? 4 + Math.floor(h2 * 3) : Math.floor(h2 * h2 * 7)),
              )
              const len = bucketLens[colorIdx]
              if (len >= MAX_PER_BUCKET) continue
              const buf = bucketBufs[colorIdx]
              const sz = 1.2 + h2 * 1.8
              const jx = reducedMotion ? 0 : (hash32(gx, row, i + 7) - 0.5) * 1.6
              const jy = reducedMotion ? 0 : (hash32(row, gx, i + 13) - 0.5) * 1.6
              const base = len * 3
              buf[base] = sx + jx
              buf[base + 1] = cardTop + row * stepPx + jy
              buf[base + 2] = sz
              bucketLens[colorIdx] = len + 1
            }
          }

          if (!reducedMotion && !pausedRef.current && !dragging && sparks.length < 72) {
            for (let s = 0; s < 3; s++) {
              if (Math.random() < 0.65) {
                sparks.push({
                  x: Lx + Math.random() * 28,
                  y: cardTop - 10 + Math.random() * (ch + 20),
                  vx: -35 + Math.random() * 70 + vel * 0.55,
                  vy: (Math.random() - 0.5) * 50,
                  size: 0.9 + Math.random() * 1.8,
                  color: PARTICLE_PALETTE[Math.floor(Math.random() * PARTICLE_PALETTE.length)],
                  life: 0.32 + Math.random() * 0.78,
                })
              }
            }
          }
        }
      }

      // Draw each particle color in one pass.
      for (let c = 0; c < PARTICLE_PALETTE.length; c++) {
        const count = bucketLens[c]
        if (count === 0) continue
        ctx.fillStyle = PARTICLE_PALETTE[c]
        const buf = bucketBufs[c]
        for (let k = 0; k < count; k++) {
          const base = k * 3
          const sz = buf[base + 2]
          ctx.fillRect(buf[base], buf[base + 1], sz, sz)
        }
      }

      for (let s = sparks.length - 1; s >= 0; s--) {
        const sp = sparks[s]
        sp.life -= dt
        if (sp.life <= 0) {
          sparks.splice(s, 1)
          continue
        }
        sp.x += sp.vx * dt
        sp.y += sp.vy * dt
        ctx.globalAlpha = Math.min(1, sp.life * 2.2)
        ctx.fillStyle = sp.color
        ctx.fillRect(sp.x, sp.y, sp.size, sp.size)
      }
      ctx.globalAlpha = 1

    }

    const startLoop = () => {
      if (rafId !== 0 || !visible || !tabVisible || !desktop.matches || reducedMotion || pausedRef.current) return
      prevTime = performance.now()
      const tick = (now: number) => {
        if (!visible || !tabVisible || !desktop.matches || reducedMotion || pausedRef.current) {
          rafId = 0
          return
        }
        renderStep(now)
        rafId = window.requestAnimationFrame(tick)
      }
      rafId = window.requestAnimationFrame(tick)
    }

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    syncPlaybackRef.current = () => {
      if (pausedRef.current || reducedMotion) {
        stopLoop()
        vel = 0
        renderStep(performance.now())
      } else {
        startLoop()
      }
    }

    stepTriggerRef.current = (direction) => {
      const span = cw + gap
      const readPosition = Lx - cw - gap / 2
      const currentIndex = Math.round((readPosition - off) / span)
      off = readPosition - (currentIndex + direction) * span
      vel = 0
      renderStep(performance.now())
    }

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true
        if (visible && tabVisible) startLoop()
        else stopLoop()
      },
      { threshold: 0.12 },
    )
    io.observe(belt)

    const onVisibility = () => {
      tabVisible = !document.hidden
      if (visible && tabVisible) startLoop()
      else stopLoop()
    }

    const onMotionPreference = () => {
      reducedMotion = motionPreference.matches
      syncPlaybackRef.current?.()
    }

    const onResize = () => {
      measure()
      if (desktop.matches) {
        renderStep(performance.now())
        startLoop()
      } else {
        stopLoop()
      }
    }
    const onPointerEnter = () => {
      hovering = true
    }
    const onPointerLeave = () => {
      hovering = false
    }
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      if ((e.target as HTMLElement)?.closest("button")) return
      dragging = true
      lastPtrX = e.clientX
      lastPtrTime = performance.now()
      belt.setPointerCapture(e.pointerId)
    }
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return
      const now = performance.now()
      const dx = e.clientX - lastPtrX
      const dtMs = Math.max(8, now - lastPtrTime)
      off += dx
      vel = (dx / dtMs) * 1000 * 0.8 + vel * 0.2
      lastPtrX = e.clientX
      lastPtrTime = now
      if (!rafId) renderStep(now)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      if (belt.hasPointerCapture(e.pointerId)) {
        belt.releasePointerCapture(e.pointerId)
      }
    }
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 2) {
        e.preventDefault()
        if (pausedRef.current || reducedMotion) {
          off -= e.deltaX
          vel = 0
          renderStep(performance.now())
        } else {
          vel += -e.deltaX * 5.5
        }
      }
    }

    motionPreference.addEventListener("change", onMotionPreference)
    window.addEventListener("resize", onResize)
    document.addEventListener("visibilitychange", onVisibility)
    belt.addEventListener("pointerenter", onPointerEnter)
    belt.addEventListener("pointerleave", onPointerLeave)
    belt.addEventListener("pointerdown", onPointerDown)
    belt.addEventListener("pointermove", onPointerMove)
    belt.addEventListener("pointerup", onPointerUp)
    belt.addEventListener("pointercancel", onPointerUp)
    belt.addEventListener("wheel", onWheel, { passive: false })

    renderStep(performance.now())
    startLoop()

    return () => {
      stopLoop()
      stepTriggerRef.current = null
      syncPlaybackRef.current = null
      motionPreference.removeEventListener("change", onMotionPreference)
      io.disconnect()
      window.removeEventListener("resize", onResize)
      document.removeEventListener("visibilitychange", onVisibility)
      belt.removeEventListener("pointerenter", onPointerEnter)
      belt.removeEventListener("pointerleave", onPointerLeave)
      belt.removeEventListener("pointerdown", onPointerDown)
      belt.removeEventListener("pointermove", onPointerMove)
      belt.removeEventListener("pointerup", onPointerUp)
      belt.removeEventListener("pointercancel", onPointerUp)
      belt.removeEventListener("wheel", onWheel)
    }
  }, [])

  const moveDesktop = (direction: number) => {
    pausedRef.current = true
    setPaused(true)
    stepTriggerRef.current?.(direction)
  }

  return (
    <section
      id="scanner"
      className="landing-cv-section relative scroll-mt-[84px] overflow-hidden border-b border-white/[0.08] bg-[#07090c] py-20 lg:py-28"
    >
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 items-end gap-6 px-5 sm:px-8 lg:grid-cols-[1.1fr_0.9fr] lg:px-10">
        <h2 className="text-[clamp(32px,4.1vw,56px)] font-semibold leading-[1.1] tracking-[-0.035em] text-[#f4f7fa]">
          Từ tài liệu dài.<br />
          <em className="font-serif font-normal italic text-[#a4b0ba]">Đến điều cần kiểm chứng.</em>
        </h2>
        <div className="lg:pb-1">
          <p className="max-w-[48ch] text-[15px] leading-[1.7] text-[#b2bec8]">
            Một con số chỉ có ý nghĩa khi đặt đúng bối cảnh. AIInvest tổ chức thông tin thành
            những điểm cần đối chiếu, để bạn biết nên đọc kỹ phần nào của tài liệu gốc.
          </p>
          <p className="mt-3 text-[12px] leading-[1.6] text-[#9aa8b4]">
            Các ví dụ dưới đây minh họa quy trình, không phải kết quả phân tích một doanh nghiệp.
          </p>
        </div>
      </div>

      <div className="mx-auto mt-8 max-w-2xl px-5 sm:px-8 lg:hidden">
        <div className="mb-5 flex items-center justify-between gap-4">
          <p aria-live="polite" aria-atomic="true" className="text-[13px] text-[#b2bec8]">
            Ví dụ {selectedIdx + 1} / {SCANNER_CARDS.length}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSelectedIdx((idx) => mod(idx - 1, SCANNER_CARDS.length))}
              aria-label="Xem ví dụ trước"
              className="grid h-11 w-11 place-items-center rounded-full border border-white/20 text-[#e2eaf0] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff9a6b]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedIdx((idx) => mod(idx + 1, SCANNER_CARDS.length))}
              aria-label="Xem ví dụ tiếp theo"
              className="grid h-11 w-11 place-items-center rounded-full border border-white/20 text-[#e2eaf0] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff9a6b]"
            >
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className={`rounded-[14px] border p-5 sm:p-6 ${selectedCard.surfaceClass}`}>
          <DocumentFace card={selectedCard} />
        </div>
        <div className="my-5 flex items-center gap-3 text-[12px] font-medium text-[#ffad84]">
          <span className="h-px flex-1 bg-[#ff6b2c]/35" />
          Điều cần kiểm chứng
          <span className="h-px flex-1 bg-[#ff6b2c]/35" />
        </div>
        <div className="px-1">
          <EvidenceFace card={selectedCard} />
        </div>
      </div>

      <div className="relative mt-10 hidden lg:block">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-5 px-10">
          <p className="flex items-center gap-2 text-[12px] text-[#9aa8b4]">
            <MoveHorizontal className="h-4 w-4 text-[#ff9a6b]" aria-hidden="true" />
            Kéo ngang để khám phá từng tài liệu
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => moveDesktop(-1)} aria-label="Lùi một tài liệu"
              className="grid h-10 w-10 place-items-center rounded-full border border-white/15 text-[#e2eaf0] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff9a6b]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setPaused((value) => !value)} aria-pressed={paused}
              aria-label={paused ? "Tiếp tục chạy băng chuyền" : "Tạm dừng băng chuyền"}
              className="inline-flex h-10 min-w-28 items-center justify-center gap-2 rounded-full border border-white/15 px-4 text-[12px] font-medium text-[#e2eaf0] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff9a6b]">
              {paused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
              {paused ? "Tiếp tục" : "Tạm dừng"}
            </button>
            <button type="button" onClick={() => moveDesktop(1)} aria-label="Tiến một tài liệu"
              className="grid h-10 w-10 place-items-center rounded-full border border-white/15 text-[#e2eaf0] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff9a6b]">
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="mx-auto mt-7 grid max-w-[1360px] grid-cols-2 px-10 text-[13px] font-medium">
          <p className="text-[#ffad84]">Bằng chứng cần đối chiếu</p>
          <p className="text-right text-[#b2bec8]">Tài liệu đầu vào</p>
        </div>
        <div className="sr-only">
          {SCANNER_CARDS.map((card) => (
            <article key={card.id}>
              <DocumentFace card={card} />
              <EvidenceFace card={card} />
            </article>
          ))}
        </div>
        <div ref={beltRef} className="scanner-belt relative h-[440px] overflow-hidden" aria-hidden="true">
          <div className="scanner-codes-mask pointer-events-none absolute inset-y-0 left-0 z-10 w-1/2 overflow-hidden">
            {BELT_CARDS.map((card, idx) => (
              <div key={`code-${card.id}-${idx}`} aria-hidden={idx >= SCANNER_CARDS.length} ref={(el) => { codeRefs.current[idx] = el }}
                className="absolute left-0 top-[58px] h-[324px] w-[42vw] overflow-hidden rounded-[16px] border border-white/10 bg-[#090c10]/95 p-6 will-change-transform xl:w-[520px]">
                <EvidenceFace card={card} />
              </div>
            ))}
          </div>
          <div className="scanner-cards-right-half pointer-events-none absolute inset-y-0 left-1/2 right-0 z-20 overflow-hidden">
            {BELT_CARDS.map((card, idx) => (
              <div key={`card-${card.id}-${idx}`} aria-hidden={idx >= SCANNER_CARDS.length} ref={(el) => { cardRefs.current[idx] = el }}
                className={`absolute left-0 top-[58px] h-[324px] w-[42vw] overflow-hidden rounded-[16px] border p-6 will-change-transform xl:w-[520px] ${card.surfaceClass}`}>
                <DocumentFace card={card} />
              </div>
            ))}
          </div>
          <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 h-full w-full" />
          <div aria-hidden="true" className="pointer-events-none absolute bottom-5 left-1/2 top-5 z-40">
            <div className="scanner-beam-halo absolute bottom-[4%] left-0 top-[4%]" />
            <div className="scanner-beam-core absolute inset-y-0 -left-[2px]" />
          </div>
        </div>
      </div>
    </section>
  )
}
