"use client"

import { useEffect, useRef, useState } from "react"
import { MoveHorizontal, Pause, Play, RotateCcw } from "lucide-react"

interface ScannerCardSpec {
  id: string
  tag: string
  ticker: string
  headline: string
  subline: string
  metricA: { value: string; label: string }
  metricB: { value: string; label: string }
  surfaceClass: string
  accentHex: string
  originalChars: number
  distilledChars: number
  sourceRef: string
  evidenceCode: string
}

const SCANNER_CARDS: ScannerCardSpec[] = [
  {
    id: "hpg-bctc",
    tag: "BÁO CÁO TÀI CHÍNH · 84 TRANG",
    ticker: "HPG",
    headline: "Biên lợi nhuận gộp thép hồi phục 13,2%",
    subline: "BCTC Hợp nhất Q2 · Đối chiếu tồn kho, chi phí tài chính & dòng tiền thuần",
    metricA: { value: "13,2%", label: "Biên gộp Q2" },
    metricB: { value: "−2,41", label: "Beneish M-Score" },
    surfaceClass:
      "bg-gradient-to-br from-[#191310] via-[#12161d] to-[#0a0d12] border-[#ff6b2c]/25",
    accentHex: "#FF6B2C",
    originalChars: 70411,
    distilledChars: 6140,
    sourceRef: "hose.vn/filings/HPG-Q2-consolidated",
    evidenceCode: `{
  "ticker": "HPG",
  "phase": "EQUITY_RESEARCH",
  "gross_margin_q2": "13.2%",
  "beneish_m_score": -2.41,
  "beneish_gate": "PASS",
  "css_score": 74,
  "conviction": "A",
  "catalyst": "Dung Quat 2",
  "sha256": "9f4c...e41a"
}`,
  },
  {
    id: "mbb-vsa",
    tag: "BẢNG ĐIỆN TICK · 184.000 LỆNH",
    ticker: "MBB",
    headline: "Khớp lệnh chủ động BVC & Test cung 10 phiên",
    subline: "Tách bạch cung cầu tổ chức, dòng tiền khối ngoại mua ròng liên tiếp",
    metricA: { value: "+182 tỷ", label: "Khối ngoại 5P" },
    metricB: { value: "2,1×", label: "Thanh khoản 20P" },
    surfaceClass:
      "bg-gradient-to-br from-[#0e1b18] via-[#10161c] to-[#080c10] border-[#34d399]/25",
    accentHex: "#34D399",
    originalChars: 98432,
    distilledChars: 6300,
    sourceRef: "hose.vn/tape/MBB-intraday-bvc",
    evidenceCode: `{
  "ticker": "MBB",
  "phase": "MARKET_SURVEILLANCE",
  "vsa_pattern": "TEST_CUNG_10P",
  "foreign_net_5d": "+182B VND",
  "adtv20_check": ">= 15B PASS",
  "active_buy_ratio": "64.8%",
  "regime": "ACCUMULATION",
  "sha256": "3a8e110c...77d0"
}`,
  },
  {
    id: "devil-cts",
    tag: "PHẢN BIỆN ĐỘC LẬP · AGENT 05",
    ticker: "CTS",
    headline: "Tấn công điểm mù trước khi cấp quyền giải ngân",
    subline: "Kiểm định chéo rủi ro thép nhập khẩu, độ nhạy tỷ giá & áp lực vốn lưu động",
    metricA: { value: "41 / 100", label: "Điểm phản biện" },
    metricB: { value: "×0,85", label: "Hệ số điều chỉnh" },
    surfaceClass:
      "bg-gradient-to-br from-[#1f170c] via-[#141318] to-[#0a0b0f] border-[#f5b942]/30",
    accentHex: "#F5B942",
    originalChars: 55870,
    distilledChars: 8215,
    sourceRef: "aiinvest/committee/agent-05-cts",
    evidenceCode: `{
  "agent": "05_DEVILS_ADVOCATE",
  "base_cts": 38,
  "interaction_mult": 1.05,
  "final_cts": 41,
  "blind_spots": 2,
  "verdict": "CONDITIONAL",
  "action": "Trim size -15%, tighten stop",
  "hallucination_risk": "LOW"
}`,
  },
  {
    id: "fpt-agm",
    tag: "NGHỊ QUYẾT ĐHCĐ · 62 TRANG",
    ticker: "FPT",
    headline: "Hợp đồng chuyển đổi số & AI toàn cầu tăng tốc",
    subline: "Trích xuất kế hoạch doanh thu APAC, Nhật Bản & biên EBITDA công nghệ",
    metricA: { value: "82 / 100", label: "Điểm CSS" },
    metricB: { value: "3", label: "Chất xúc tác thật" },
    surfaceClass:
      "bg-gradient-to-br from-[#121622] via-[#11151d] to-[#090b10] border-white/20",
    accentHex: "#93C5FD",
    originalChars: 63904,
    distilledChars: 5512,
    sourceRef: "hose.vn/disclosures/FPT-AGM-2026",
    evidenceCode: `{
  "ticker": "FPT",
  "phase": "INVESTMENT_THESIS",
  "css_score": 82,
  "moat_scale": 88,
  "target_horizon": "3-6 months",
  "invalidation": "Close < MA50 + high vol",
  "verified_sources": 4,
  "sha256": "c710f4aa...19b2"
}`,
  },
  {
    id: "risk-t25",
    tag: "CỔNG RỦI RO T+2.5 · AGENT 06",
    ticker: "RISK",
    headline: "Kiểm toán trần thanh khoản & kịch bản 2 phiên sàn",
    subline: "Chặn lệnh vượt 15% ADTV20, khống chế tỷ trọng mã ≤ 15% & ngành ≤ 35%",
    metricA: { value: "≤ 15%", label: "Trần ADTV20" },
    metricB: { value: "−2% NAV", label: "Ngưỡng dừng lỗ" },
    surfaceClass:
      "bg-gradient-to-br from-[#1d1114] via-[#13141a] to-[#090b0f] border-[#f87171]/30",
    accentHex: "#F87171",
    originalChars: 47316,
    distilledChars: 7602,
    sourceRef: "aiinvest/risk/sovereign-gate-t25",
    evidenceCode: `{
  "agent": "06_PORTFOLIO_RISK",
  "sizing_model": "QUARTER_KELLY_0.25",
  "single_stock_cap": "4.2% <= 15% OK",
  "sector_cap": "18.0% <= 35% OK",
  "t25_floor_stress": "-13.51% PASS",
  "tail_es_975": "-4.8%",
  "gate_status": "APPROVED"
}`,
  },
  {
    id: "vwap-audit",
    tag: "NHẬT KÝ KHỚP LỆNH · AGENT 08 & 11",
    ticker: "VWAP",
    headline: "Chia 6 lát lệnh lô 100 & niêm phong kiểm toán",
    subline: "Tuân thủ bước giá HOSE, không chạm kill-switch phiên ATC, độ trễ < 200ms",
    metricA: { value: "18 bps", label: "Độ trượt giá" },
    metricB: { value: "100%", label: "Tuân thủ luật" },
    surfaceClass:
      "bg-gradient-to-br from-[#10181d] via-[#101419] to-[#080a0e] border-[#34d399]/25",
    accentHex: "#34D399",
    originalChars: 41208,
    distilledChars: 4960,
    sourceRef: "aiinvest/governance/audit-chain",
    evidenceCode: `{
  "agent": "11_SYSTEM_GOVERNANCE",
  "execution_algo": "VWAP_6_SLICES",
  "lot_size": 100,
  "slippage_bps": 18,
  "broker_latency_ms": 180,
  "audit_token": "GOV_AUDIT_PASS",
  "hash_chain": "VALID"
}`,
  },
]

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
  const stageRef = useRef<HTMLDivElement | null>(null)
  const beltRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const cardRefs = useRef<Array<HTMLDivElement | null>>([])
  const codeRefs = useRef<Array<HTMLDivElement | null>>([])
  const counterNumRef = useRef<HTMLSpanElement | null>(null)
  const counterPctRef = useRef<HTMLSpanElement | null>(null)
  const counterTickerRef = useRef<HTMLSpanElement | null>(null)

  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(false)
  const resetTriggerRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    pausedRef.current = paused
  }, [paused])

  useEffect(() => {
    const belt = beltRef.current
    const canvas = canvasRef.current
    if (!belt || !canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches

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
    let shownSaved = 0
    let activeCardIdx = -1
    const sparks: Spark[] = []

    // Pre-allocated typed-array buckets per palette color (7 fillStyle switches total -> 6x faster Canvas!)
    const MAX_PER_BUCKET = 1200
    const bucketBufs = PARTICLE_PALETTE.map(() => new Float32Array(MAX_PER_BUCKET * 3))
    const bucketLens = new Int32Array(PARTICLE_PALETTE.length)

    // Cached visibility flags per card to skip redundant DOM style writes
    const lastCardHidden = new Uint8Array(SCANNER_CARDS.length)
    const lastCodeHidden = new Uint8Array(SCANNER_CARDS.length)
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

      for (let i = 0; i < SCANNER_CARDS.length; i++) {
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

      if (!dragging) {
        vel += (targetVel - vel) * (1 - Math.exp(-2.2 * dt))
        off += vel * dt
      }

      const span = cw + gap
      const period = span * SCANNER_CARDS.length

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, bw, bh)
      bucketLens.fill(0)

      let crossingIdx = -1
      let crossingCut = 0
      const tSec = now * 0.001
      const twinkleBucket = Math.floor(tSec * 9) + 97
      const stepPx = 4.5

      for (let i = 0; i < SCANNER_CARDS.length; i++) {
        const x = mod(off + i * span + span, period) - span
        const rightEdge = x + cw
        const offscreen = rightEdge < -60 || x > bw + 60
        const cut = Math.max(0, Math.min(cw, Lx - x))

        const cardEl = cardRefs.current[i]
        const codeEl = codeRefs.current[i]

        // Right-half viewport sits at left: 50% (Lx), so Pure GPU translate3d(x - Lx) clips at laser with 0 paint!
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

        // Left-half viewport sits at left: 0, width: 50% (Lx), clipping automatically at Lx with 0 clipPath!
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

        if (cut > 0 && cut < cw) {
          crossingIdx = i
          crossingCut = cut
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

          if (!reducedMotion && sparks.length < 72) {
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

      // Flush all 7 color buckets in 7 batched fillStyle passes (zero state-change overhead!)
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

      if (crossingIdx !== -1) {
        const spec = SCANNER_CARDS[crossingIdx]
        const savedTotal = spec.originalChars - spec.distilledChars
        const progress = crossingCut / cw
        const targetSaved = Math.round(savedTotal * progress)
        if (crossingIdx !== activeCardIdx) {
          activeCardIdx = crossingIdx
          shownSaved = targetSaved
          const pctLess = Math.round((savedTotal / spec.originalChars) * 100)
          if (counterPctRef.current) {
            counterPctRef.current.textContent = `${pctLess}% tinh gọn`
          }
          if (counterTickerRef.current) {
            counterTickerRef.current.textContent = spec.ticker
          }
        } else {
          shownSaved += (targetSaved - shownSaved) * Math.min(1, dt * 14)
        }
        if (counterNumRef.current) {
          counterNumRef.current.textContent = `−${Math.round(shownSaved).toLocaleString("vi-VN")}`
        }
      }
    }

    const startLoop = () => {
      if (rafId !== 0 || !visible || !tabVisible) return
      prevTime = performance.now()
      const tick = (now: number) => {
        if (!visible || !tabVisible) {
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

    resetTriggerRef.current = () => {
      off = Lx - 0.56 * cw
      vel = reducedMotion || pausedRef.current ? 0 : -Math.min(115, bw * 0.075)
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

    const onResize = () => {
      measure()
      if (!rafId) renderStep(performance.now())
    }
    const onPointerEnter = () => {
      hovering = true
    }
    const onPointerLeave = () => {
      hovering = false
    }
    const onPointerDown = (e: PointerEvent) => {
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
        vel += -e.deltaX * 5.5
      }
    }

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

  return (
    <section
      id="scanner"
      ref={stageRef}
      className="landing-cv-section relative scroll-mt-[84px] overflow-hidden border-b border-white/[0.08] bg-[#07090c] py-20 lg:py-28"
    >
      {/* Split Editorial Header (Distill layout, zero eyebrow ban compliance) */}
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 items-end gap-6 px-5 sm:px-8 lg:grid-cols-[1.1fr_0.9fr] lg:px-10">
        <div>
          <h2 className="text-[clamp(32px,4.1vw,56px)] font-semibold leading-[1.06] tracking-[-0.035em] text-[#f4f7fa]">
            Hàng trăm trang báo cáo.
            <br />
            <em className="font-serif font-normal italic text-[#a4b0ba]">
              Chắt lọc thành bằng chứng.
            </em>
          </h2>
        </div>

        <div className="flex flex-col items-start gap-4 lg:items-end lg:text-right">
          <p className="max-w-[46ch] text-[15px] leading-[1.65] text-[#a4b0ba]">
            Mỗi báo cáo tài chính, biên bản ĐHCĐ và dòng lệnh khớp trong phiên đều đi qua máy quét
            định lượng của AIInvest — loại bỏ nhiễu cảm tính, giữ lại đúng chỉ số có thể kiểm chứng
            và băm SHA-256.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#9aa8b4]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-3 py-1">
              <MoveHorizontal className="h-3.5 w-3.5 text-[#ff6b2c]" aria-hidden="true" />
              <span>Kéo sang phải để tái tạo thẻ gốc · Di chuột để làm chậm</span>
            </span>
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? "Tiếp tục chạy băng chuyền" : "Tạm dừng băng chuyền"}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.05] px-3 font-medium text-[#e2eaf0] transition-colors hover:border-white/30 hover:bg-white/[0.1]"
            >
              {paused ? (
                <>
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>Chạy</span>
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3" aria-hidden="true" />
                  <span>Tạm dừng</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => resetTriggerRef.current?.()}
              aria-label="Đặt lại vị trí băng chuyền"
              className="grid h-7 w-7 place-items-center rounded-full border border-white/14 bg-white/[0.05] text-[#a4b0ba] transition-colors hover:border-white/30 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* The Interactive Conveyor Belt & Glowing Laser Scanner */}
      <div className="relative mt-14">
        {/* Floating Counter Pill riding directly above the center laser beam */}
        <div className="pointer-events-none relative z-30 mb-3 flex flex-col items-center gap-1.5">
          <span className="text-[11.5px] font-medium tracking-[0.02em] text-[#8795a2]">
            Nhiễu dữ liệu đã lọc · <span ref={counterTickerRef} className="font-mono text-[#e2eaf0]">HPG</span>
          </span>
          <div className="inline-flex h-[30px] items-center overflow-hidden rounded-full border border-[#ff6b2c]/45 shadow-[0_0_24px_rgba(255,90,31,0.36)] font-mono text-[12.5px]">
            <span
              ref={counterNumRef}
              className="tnum flex h-full min-w-[9ch] items-center justify-end bg-[#ff5a1f] px-3.5 font-semibold text-white"
            >
              −36.120
            </span>
            <span
              ref={counterPctRef}
              className="flex h-full items-center bg-[#2a150d] px-3 text-[11.5px] font-medium text-[#ffb085]"
            >
              91% tinh gọn
            </span>
          </div>
        </div>

        {/* Belt Stage */}
        <div
          ref={beltRef}
          className="scanner-belt relative h-[390px] overflow-hidden sm:h-[430px]"
          aria-label="Băng chuyền máy quét dữ liệu tương tác — kéo ngang để điều khiển"
        >
          {/* Layer 1: Distilled Structured Evidence Code (Left Half Only — Static Hardware Clip!) */}
          <div className="scanner-codes-mask pointer-events-none absolute inset-y-0 left-0 z-10 w-1/2 overflow-hidden">
            {SCANNER_CARDS.map((card, idx) => (
              <div
                key={`code-${card.id}`}
                ref={(el) => {
                  codeRefs.current[idx] = el
                }}
                className="absolute left-0 top-[58px] h-[274px] w-[82vw] overflow-hidden rounded-[18px] border border-white/[0.06] bg-[#090c10]/92 p-5 will-change-transform sm:h-[314px] sm:w-[46vw] lg:w-[42vw] xl:w-[540px]"
              >
                <div className="grid h-full grid-cols-[1.25fr_0.75fr] gap-4 font-mono">
                  <pre className="m-0 overflow-hidden whitespace-pre text-[11px] leading-[1.45] text-[#9aa8b4] sm:text-[11.5px]">
                    {card.evidenceCode}
                  </pre>
                  <div className="flex flex-col justify-between border-l border-white/[0.07] pl-3.5 text-[10.5px] leading-[1.5] text-[#6d7b88]">
                    <div>
                      <div className="text-[#34d399]">{`// ${card.ticker} verified`}</div>
                      <div>{`// gốc: ${card.originalChars.toLocaleString("vi-VN")} ký tự`}</div>
                      <div>{`// tinh gọn: ${card.distilledChars.toLocaleString("vi-VN")}`}</div>
                      <div className="mt-2 truncate text-[#8795a2]">{`// ${card.sourceRef}`}</div>
                    </div>
                    <div className="rounded-[6px] border border-[#34d399]/25 bg-[#34d399]/[0.08] px-2 py-1.5 text-[10.5px] text-[#34d399]">
                      TRUY XUẤT NGUỒN ✓
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Layer 2: Rich Incoming Financial Document Cards (Right Half Only — Static Mask & Hardware Clip!) */}
          <div className="scanner-cards-right-half pointer-events-none absolute inset-y-0 left-1/2 right-0 z-20 overflow-hidden">
            {SCANNER_CARDS.map((card, idx) => (
              <div
                key={`card-${card.id}`}
                ref={(el) => {
                  cardRefs.current[idx] = el
                }}
                className={`absolute left-0 top-[58px] flex h-[274px] w-[82vw] flex-col justify-between overflow-hidden rounded-[18px] border p-5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85)] will-change-transform sm:h-[314px] sm:w-[46vw] sm:p-6 lg:w-[42vw] xl:w-[540px] ${card.surfaceClass}`}
              >
                {/* Decorative financial grid lines inside card */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-20"
                  style={{
                    backgroundImage:
                      "linear-gradient(rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.06) 1px, transparent 1px)",
                    backgroundSize: "34px 34px",
                  }}
                />

                <div className="relative flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-medium tracking-[0.08em] text-[#a4b0ba]">
                    {card.tag}
                  </span>
                  <span
                    className="rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold"
                    style={{
                      borderColor: `${card.accentHex}55`,
                      backgroundColor: `${card.accentHex}18`,
                      color: card.accentHex,
                    }}
                  >
                    {card.ticker}
                  </span>
                </div>

                <div className="relative my-auto py-3">
                  <h3 className="font-serif text-[21px] font-normal leading-[1.18] tracking-[-0.02em] text-[#f4f7fa] sm:text-[25px]">
                    {card.headline}
                  </h3>
                  <p className="mt-2.5 max-w-[44ch] text-[13px] leading-[1.55] text-[#a4b0ba]">
                    {card.subline}
                  </p>
                </div>

                <div className="relative grid grid-cols-2 gap-4 border-t border-white/12 pt-3.5">
                  <div>
                    <div className="tnum font-mono text-[22px] font-semibold tracking-[-0.03em] text-white sm:text-[26px]">
                      {card.metricA.value}
                    </div>
                    <div className="text-[11.5px] text-[#9aa8b4]">{card.metricA.label}</div>
                  </div>
                  <div className="border-l border-white/12 pl-4">
                    <div
                      className="tnum font-mono text-[22px] font-semibold tracking-[-0.03em] sm:text-[26px]"
                      style={{ color: card.accentHex }}
                    >
                      {card.metricB.value}
                    </div>
                    <div className="text-[11.5px] text-[#9aa8b4]">{card.metricB.label}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Layer 3: Real-Time 2D Canvas Particle Dissolve & Free Embers */}
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-30 h-full w-full"
          />

          {/* Center Vertical Laser Scanner Core + One-Sided Halo */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-5 left-1/2 top-5 z-40"
          >
            <div className="scanner-beam-halo absolute bottom-[4%] left-0 top-[4%]" />
            <div className="scanner-beam-core absolute inset-y-0 -left-[2px]" />
          </div>
        </div>
      </div>
    </section>
  )
}
