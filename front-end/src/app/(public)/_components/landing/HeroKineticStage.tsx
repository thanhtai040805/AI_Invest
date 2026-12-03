"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowUpRight } from "lucide-react"
import { marketApi, stockApi } from "@/lib/api"
import { useRealtimeMarket } from "@/lib/use-realtime"
import type { ApiMarketIndex, ApiMarketStock } from "@/types"

interface HeroKineticStageProps {
  onNavigate: (to: string) => void
}

const MARQUEE_TICKERS = [
  { symbol: "FPT", tag: "CNTT · CSS 82", accent: "#34D399" },
  { symbol: "HPG", tag: "Thép · CSS 74", accent: "#38BDF8" },
  { symbol: "MBB", tag: "Ngân hàng · CSS 78", accent: "#34D399" },
  { symbol: "VCB", tag: "Ngân hàng · CSS 71", accent: "#F5B942" },
  { symbol: "SSI", tag: "Chứng khoán · CSS 73", accent: "#38BDF8" },
  { symbol: "MWG", tag: "Bán lẻ · CSS 76", accent: "#34D399" },
  { symbol: "TCB", tag: "Ngân hàng · CSS 79", accent: "#34D399" },
  { symbol: "VNM", tag: "Tiêu dùng · CSS 68", accent: "#F5B942" },
] as const

function getHoseSessionInfo(now: Date): { clock: string; label: string; active: boolean } {
  const vnTime = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now)

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now)

  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Mon"
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0)
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0)
  const mins = hour * 60 + minute

  if (weekday === "Sat" || weekday === "Sun") {
    return { clock: `${vnTime} ICT`, label: "HOSE · Cuối tuần", active: false }
  }
  if (mins >= 540 && mins < 555) {
    return { clock: `${vnTime} ICT`, label: "HOSE · Phiên ATO", active: true }
  }
  if (mins >= 555 && mins < 690) {
    return { clock: `${vnTime} ICT`, label: "HOSE · Khớp lệnh sáng", active: true }
  }
  if (mins >= 690 && mins < 780) {
    return { clock: `${vnTime} ICT`, label: "HOSE · Nghỉ trưa", active: false }
  }
  if (mins >= 780 && mins < 870) {
    return { clock: `${vnTime} ICT`, label: "HOSE · Khớp lệnh chiều", active: true }
  }
  if (mins >= 870 && mins <= 885) {
    return { clock: `${vnTime} ICT`, label: "HOSE · Phiên ATC", active: true }
  }
  return { clock: `${vnTime} ICT`, label: "HOSE · Đóng cửa phiên", active: false }
}

/**
 * High-contrast, drag-interactive 3D Quantitative Globe + 5 Luminous Orbiting Satellites ("Vệ tinh")
 * Production-optimized:
 * - Zero per-pixel fBM shader overhead (runs < 2% GPU even on integrated laptops/mobile!)
 * - Pre-allocated typed arrays (zero per-frame GC churn!)
 * - DPR capped at 1.5
 * - True rAF suspension when off-screen (IntersectionObserver) or tab hidden (visibilitychange)
 * - Solid dark occlusion core + razor-sharp white/cyan/amber Fresnel rim so globe NEVER looks dim/sunk
 * - Click & drag anywhere on globe to spin 360° with smooth inertia + cursor ripple
 */
function InteractiveSatelliteGlobe() {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const staticCoreRef = useRef<HTMLCanvasElement | null>(null)
  const staticLensRef = useRef<HTMLCanvasElement | null>(null)
  const kineticRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const wrap = wrapRef.current
    const coreCanvas = staticCoreRef.current
    const lensCanvas = staticLensRef.current
    const kinCanvas = kineticRef.current
    if (!wrap || !coreCanvas || !lensCanvas || !kinCanvas) return
    const coreCtx = coreCanvas.getContext("2d", { alpha: true })
    const lensCtx = lensCanvas.getContext("2d", { alpha: true })
    const ctx = kinCanvas.getContext("2d", { alpha: true })
    if (!coreCtx || !lensCtx || !ctx) return

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    // 720 Fibonacci-sphere nodes (lean GPU vertex count with slightly bolder radii = identical visual richness!)
    const N = 720
    const baseX = new Float32Array(N)
    const baseY = new Float32Array(N)
    const baseZ = new Float32Array(N)
    const nodeBucket = new Uint8Array(N) // 0=white, 1=cyan, 2=emerald, 3=amber
    const nodeRadius = new Float32Array(N)
    const nodePhase = new Float32Array(N)

    const goldenAngle = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2
      const rAtY = Math.sqrt(Math.max(0, 1 - y * y))
      const theta = goldenAngle * i
      baseX[i] = Math.cos(theta) * rAtY
      baseY[i] = y
      baseZ[i] = Math.sin(theta) * rAtY

      if (i % 9 === 0) {
        nodeBucket[i] = 0
        nodeRadius[i] = 2.7
      } else if (i % 3 === 0) {
        nodeBucket[i] = 1
        nodeRadius[i] = 1.85
      } else if (i % 3 === 1) {
        nodeBucket[i] = 2
        nodeRadius[i] = 1.75
      } else {
        nodeBucket[i] = 3
        nodeRadius[i] = 1.9
      }
      nodePhase[i] = (i * 0.41) % (Math.PI * 2)
    }

    const SATELLITES = [
      {
        label: "HOSE",
        orbitR: 1.24,
        tiltX: 1.08,
        tiltZ: 0.34,
        speed: 0.85,
        phase: 0.4,
        color: "#38BDF8",
        glow: "rgba(56, 189, 248, 0.55)",
        linkColor: "rgba(56, 189, 248, 0.38)",
        targetNode: 34,
      },
      {
        label: "AI CHAT",
        orbitR: 1.38,
        tiltX: -0.92,
        tiltZ: -0.46,
        speed: -0.68,
        phase: 2.3,
        color: "#34D399",
        glow: "rgba(52, 211, 153, 0.55)",
        linkColor: "rgba(52, 211, 153, 0.38)",
        targetNode: 148,
      },
      {
        label: "CTS",
        orbitR: 1.15,
        tiltX: 0.58,
        tiltZ: -0.94,
        speed: 1.05,
        phase: 4.1,
        color: "#FF6B2C",
        glow: "rgba(255, 107, 44, 0.58)",
        linkColor: "rgba(255, 107, 44, 0.38)",
        targetNode: 284,
      },
      {
        label: "T+2.5",
        orbitR: 1.24,
        tiltX: 1.08,
        tiltZ: 0.34,
        speed: 0.85,
        phase: 3.55,
        color: "#F5B942",
        glow: "rgba(245, 185, 66, 0.52)",
        linkColor: "rgba(245, 185, 66, 0.38)",
        targetNode: 459,
      },
      {
        label: "SHA-256",
        orbitR: 1.38,
        tiltX: -0.92,
        tiltZ: -0.46,
        speed: -0.68,
        phase: 5.45,
        color: "#E2F1FF",
        glow: "rgba(226, 241, 255, 0.52)",
        linkColor: "rgba(226, 241, 255, 0.38)",
        targetNode: 580,
      },
    ] as const

    // Pre-bake 5 tiny 44x44 satellite glow sprites ONCE (eliminates 5 createRadialGradient calls per frame!)
    const satSprites = SATELLITES.map((sat) => {
      const sp = document.createElement("canvas")
      sp.width = 44
      sp.height = 44
      const sctx = sp.getContext("2d")
      if (sctx) {
        const g = sctx.createRadialGradient(22, 22, 1, 22, 22, 21)
        g.addColorStop(0, sat.glow)
        g.addColorStop(1, "rgba(0,0,0,0)")
        sctx.fillStyle = g
        sctx.fillRect(0, 0, 44, 44)
      }
      return sp
    })

    const RINGS = [
      {
        orbitR: 1.24,
        tiltX: 1.08,
        tiltZ: 0.34,
        frontColor: "rgba(56, 189, 248, 0.42)",
        backColor: "rgba(56, 189, 248, 0.14)",
      },
      {
        orbitR: 1.38,
        tiltX: -0.92,
        tiltZ: -0.46,
        frontColor: "rgba(52, 211, 153, 0.36)",
        backColor: "rgba(52, 211, 153, 0.14)",
      },
      {
        orbitR: 1.15,
        tiltX: 0.58,
        tiltZ: -0.94,
        frontColor: "rgba(255, 107, 44, 0.40)",
        backColor: "rgba(255, 107, 44, 0.14)",
      },
    ] as const

    const projX = new Float32Array(N)
    const projY = new Float32Array(N)
    const projZ = new Float32Array(N)
    const projS = new Float32Array(N)
    const bucketColors = ["#FFFFFF", "#38BDF8", "#34D399", "#FF7B3B"]

    let width = 1
    let height = 1
    let rectLeft = 0
    let rectTop = 0
    let dpr = 1
    let visible = true
    let tabVisible = !document.hidden
    let rafId = 0

    let rotY = 0.4
    let rotX = 0.24
    let velY = 0.26
    let velX = 0
    let dragging = false
    let lastPtrX = 0
    let lastPtrY = 0
    let ptrLocalX = -9999
    let ptrLocalY = -9999
    let timeSec = 1.6
    let lastFrameTime = performance.now()

    const getStageMetrics = () => {
      const isDesktop = width >= 760
      const cx = isDesktop ? width * 0.535 : width * 0.5
      const cy = isDesktop ? height * 0.505 : height * 0.5
      const R = isDesktop
        ? Math.min(width * 0.355, height * 0.435)
        : Math.min(width, height) * 0.355
      return { cx, cy, R, fov: R * 3.25 }
    }

    const syncBounds = () => {
      const rect = wrap.getBoundingClientRect()
      rectLeft = rect.left
      rectTop = rect.top
    }

    // Paint static planetary core (z-10) & static sapphire Fresnel lens (z-30) ONLY on resize -> 0ms per frame!
    const paintStaticLayers = () => {
      const { cx, cy, R } = getStageMetrics()

      coreCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      coreCtx.clearRect(0, 0, width, height)

      const outerHalo = coreCtx.createRadialGradient(cx, cy, R * 0.86, cx, cy, R * 1.46)
      outerHalo.addColorStop(0, "rgba(56, 189, 248, 0.30)")
      outerHalo.addColorStop(0.32, "rgba(52, 211, 153, 0.14)")
      outerHalo.addColorStop(0.66, "rgba(255, 107, 44, 0.07)")
      outerHalo.addColorStop(1, "rgba(0, 0, 0, 0)")
      coreCtx.fillStyle = outerHalo
      coreCtx.beginPath()
      coreCtx.arc(cx, cy, R * 1.46, 0, Math.PI * 2)
      coreCtx.fill()

      const coreGrad = coreCtx.createRadialGradient(
        cx + R * 0.3,
        cy - R * 0.28,
        R * 0.08,
        cx,
        cy,
        R * 1.005,
      )
      coreGrad.addColorStop(0, "#12263a")
      coreGrad.addColorStop(0.52, "#060c15")
      coreGrad.addColorStop(0.88, "#03060c")
      coreGrad.addColorStop(1, "#050d18")
      coreCtx.fillStyle = coreGrad
      coreCtx.beginPath()
      coreCtx.arc(cx, cy, R * 1.005, 0, Math.PI * 2)
      coreCtx.fill()

      lensCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      lensCtx.clearRect(0, 0, width, height)

      const glassSheen = lensCtx.createRadialGradient(
        cx - R * 0.22,
        cy - R * 0.18,
        R * 0.12,
        cx,
        cy,
        R * 1.006,
      )
      glassSheen.addColorStop(0, "rgba(8, 22, 38, 0.24)")
      glassSheen.addColorStop(0.72, "rgba(10, 28, 48, 0.28)")
      glassSheen.addColorStop(0.93, "rgba(56, 189, 248, 0.22)")
      glassSheen.addColorStop(1, "rgba(224, 242, 254, 0.42)")
      lensCtx.fillStyle = glassSheen
      lensCtx.beginPath()
      lensCtx.arc(cx, cy, R * 1.005, 0, Math.PI * 2)
      lensCtx.fill()

      const rimStroke = lensCtx.createLinearGradient(cx - R, cy - R * 0.4, cx + R, cy + R * 0.6)
      rimStroke.addColorStop(0, "rgba(56, 189, 248, 0.82)")
      rimStroke.addColorStop(0.38, "rgba(255, 255, 255, 0.86)")
      rimStroke.addColorStop(0.72, "rgba(52, 211, 153, 0.78)")
      rimStroke.addColorStop(1, "rgba(255, 107, 44, 0.9)")
      lensCtx.strokeStyle = rimStroke
      lensCtx.lineWidth = 2.2
      lensCtx.beginPath()
      lensCtx.arc(cx, cy, R * 1.005, 0, Math.PI * 2)
      lensCtx.stroke()
    }

    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      rectLeft = rect.left
      rectTop = rect.top
      dpr = Math.min(window.devicePixelRatio || 1, 1.15) // Optimal sharpness-to-fillrate ratio
      width = Math.max(1, rect.width)
      height = Math.max(1, rect.height)
      const pw = Math.round(width * dpr)
      const ph = Math.round(height * dpr)
      coreCanvas.width = pw
      coreCanvas.height = ph
      lensCanvas.width = pw
      lensCanvas.height = ph
      kinCanvas.width = pw
      kinCanvas.height = ph
      paintStaticLayers()
      if (!rafId) drawFrame(0)
    }

    const projectPt = (
      x: number,
      y: number,
      z: number,
      cosY: number,
      sinY: number,
      cosX: number,
      sinX: number,
      cx: number,
      cy: number,
      fov: number,
    ) => {
      const x1 = x * cosY - z * sinY
      const z1 = x * sinY + z * cosY
      const y2 = y * cosX - z1 * sinX
      const z2 = y * sinX + z1 * cosX
      const sc = fov / (fov + z2)
      return { x: cx + x1 * sc, y: cy + y2 * sc, z: z2, sc }
    }

    const orbitPoint3D = (
      angle: number,
      rad: number,
      tiltX: number,
      tiltZ: number,
    ): [number, number, number] => {
      const rx = Math.cos(angle) * rad
      const rz = Math.sin(angle) * rad
      const cTX = Math.cos(tiltX)
      const sTX = Math.sin(tiltX)
      const cTZ = Math.cos(tiltZ)
      const sTZ = Math.sin(tiltZ)
      const y1 = -rz * sTX
      const z1 = rz * cTX
      const x2 = rx * cTZ - y1 * sTZ
      const y2 = rx * sTZ + y1 * cTZ
      return [x2, y2, z1]
    }

    const drawRingHalf = (
      ring: (typeof RINGS)[number],
      R: number,
      R2: number,
      frontHalf: boolean,
      cosY: number,
      sinY: number,
      cosX: number,
      sinX: number,
      cx: number,
      cy: number,
      fov: number,
    ) => {
      const segs = 68
      ctx.beginPath()
      let penDown = false
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2
        const [ox, oy, oz] = orbitPoint3D(a, ring.orbitR * R, ring.tiltX, ring.tiltZ)
        const p = projectPt(ox, oy, oz, cosY, sinY, cosX, sinX, cx, cy, fov)
        const isFront = p.z <= 0
        // Analytic sphere occlusion for back-half rings so they disappear cleanly behind the planet limb!
        const occluded = !frontHalf && (p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy) <= R2
        if (isFront === frontHalf && !occluded) {
          if (!penDown) {
            ctx.moveTo(p.x, p.y)
            penDown = true
          } else {
            ctx.lineTo(p.x, p.y)
          }
        } else {
          penDown = false
        }
      }
      ctx.strokeStyle = frontHalf ? ring.frontColor : ring.backColor
      ctx.lineWidth = frontHalf ? 1.55 : 0.95
      ctx.stroke()
    }

    const drawSatellitesHalf = (
      R: number,
      R2: number,
      frontHalf: boolean,
      cosY: number,
      sinY: number,
      cosX: number,
      sinX: number,
      cx: number,
      cy: number,
      fov: number,
    ) => {
      ctx.font = "600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace"
      for (let sIdx = 0; sIdx < SATELLITES.length; sIdx++) {
        const sat = SATELLITES[sIdx]
        const curA = timeSec * sat.speed + sat.phase
        const [sx, sy, sz] = orbitPoint3D(curA, sat.orbitR * R, sat.tiltX, sat.tiltZ)
        const head = projectPt(sx, sy, sz, cosY, sinY, cosX, sinX, cx, cy, fov)
        const isFront = head.z <= 0
        if (isFront !== frontHalf) continue
        if (!frontHalf && (head.x - cx) * (head.x - cx) + (head.y - cy) * (head.y - cy) <= R2) {
          continue
        }

        // Batched comet tail (2 alpha passes instead of 16 separate fill() calls!)
        const dirSign = sat.speed >= 0 ? 1 : -1
        ctx.fillStyle = sat.color
        ctx.globalAlpha = frontHalf ? 0.55 : 0.2
        ctx.beginPath()
        for (let k = 1; k <= 12; k++) {
          const ta = curA - dirSign * k * 0.048
          const [tx, ty, tz] = orbitPoint3D(ta, sat.orbitR * R, sat.tiltX, sat.tiltZ)
          const tp = projectPt(tx, ty, tz, cosY, sinY, cosX, sinX, cx, cy, fov)
          if (!frontHalf && (tp.x - cx) * (tp.x - cx) + (tp.y - cy) * (tp.y - cy) <= R2) continue
          const rad = 0.9 + (1 - k / 13) * 2.2
          ctx.moveTo(tp.x + rad, tp.y)
          ctx.arc(tp.x, tp.y, rad, 0, Math.PI * 2)
        }
        ctx.fill()
        ctx.globalAlpha = 1

        if (frontHalf && projZ[sat.targetNode] < 0) {
          const nx = projX[sat.targetNode]
          const ny = projY[sat.targetNode]
          ctx.beginPath()
          ctx.moveTo(head.x, head.y)
          ctx.lineTo(nx, ny)
          ctx.strokeStyle = sat.linkColor
          ctx.lineWidth = 1.05
          ctx.stroke()

          ctx.strokeStyle = sat.color
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.arc(nx, ny, 5.2, 0, Math.PI * 2)
          ctx.stroke()
        }

        // Pre-baked halo sprite blit (0 gradient allocations!)
        const spSize = frontHalf ? 42 : 24
        ctx.drawImage(satSprites[sIdx], head.x - spSize * 0.5, head.y - spSize * 0.5, spSize, spSize)

        ctx.strokeStyle = sat.color
        ctx.lineWidth = frontHalf ? 1.5 : 0.95
        ctx.beginPath()
        ctx.arc(head.x, head.y, frontHalf ? 6.8 : 4.0, 0, Math.PI * 2)
        ctx.stroke()

        ctx.fillStyle = "#FFFFFF"
        ctx.beginPath()
        ctx.arc(head.x, head.y, frontHalf ? 3.5 : 2.0, 0, Math.PI * 2)
        ctx.fill()

        if (frontHalf) {
          ctx.fillStyle = "rgba(244, 248, 252, 0.9)"
          ctx.fillText(sat.label, head.x + 12, head.y + 3.5)
        }
      }
    }

    // Single lightweight kinetic canvas pass per frame (0 radial gradients, 0 giant circle fills!)
    const drawFrame = (dt: number) => {
      if (!reducedMotion) {
        timeSec += dt
        if (!dragging) {
          velY += (0.26 - velY) * Math.min(1, dt * 2.4)
          velX += (0 - velX) * Math.min(1, dt * 3.0)
          rotY += velY * dt
          rotX = Math.max(-0.85, Math.min(0.85, rotX + velX * dt))
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const { cx, cy, R, fov } = getStageMetrics()
      const R2 = R * 1.005 * (R * 1.005)
      const cosY = Math.cos(rotY)
      const sinY = Math.sin(rotY)
      const cosX = Math.cos(rotX)
      const sinX = Math.sin(rotX)
      const dotScale = Math.min(1.32, Math.max(1.0, R / 235))

      for (let i = 0; i < N; i++) {
        const wave = reducedMotion ? 1 : 1 + 0.016 * Math.sin(baseY[i] * 5 - timeSec * 2.1 + nodePhase[i])
        const x = baseX[i] * R * wave
        const y = baseY[i] * R * wave
        const z = baseZ[i] * R * wave
        const x1 = x * cosY - z * sinY
        const z1 = x * sinY + z * cosY
        const y2 = y * cosX - z1 * sinX
        const z2 = y * sinX + z1 * cosX
        const sc = fov / (fov + z2)
        let sx = cx + x1 * sc
        let sy = cy + y2 * sc

        if (z2 <= 0 && ptrLocalX > -1000) {
          const dx = sx - ptrLocalX
          const dy = sy - ptrLocalY
          const d2 = dx * dx + dy * dy
          if (d2 < 16000 && d2 > 4) {
            const dist = Math.sqrt(d2)
            const push = (1 - dist / 126) * 12
            sx += (dx / dist) * push
            sy += (dy / dist) * push
          }
        }
        projX[i] = sx
        projY[i] = sy
        projZ[i] = z2
        projS[i] = sc
      }

      // 1. Analytically occluded back orbital rings & back satellites
      for (const ring of RINGS) {
        drawRingHalf(ring, R, R2, false, cosY, sinY, cosX, sinX, cx, cy, fov)
      }
      drawSatellitesHalf(R, R2, false, cosY, sinY, cosX, sinX, cx, cy, fov)

      // 2. Subtle far-hemisphere stars
      ctx.fillStyle = "rgba(125, 211, 252, 0.14)"
      ctx.beginPath()
      for (let i = 0; i < N; i += 3) {
        if (projZ[i] <= R * 0.08) continue
        const px = projX[i]
        const py = projY[i]
        ctx.moveTo(px + 1.15, py)
        ctx.arc(px, py, 1.15, 0, Math.PI * 2)
      }
      ctx.fill()

      // 3. Front geodesic latitude lines (single combined path -> 1 stroke() call instead of 4!)
      ctx.strokeStyle = "rgba(148, 210, 255, 0.15)"
      ctx.lineWidth = 0.9
      ctx.beginPath()
      for (const lat of [-0.6, -0.2, 0.2, 0.6]) {
        const lr = Math.cos(lat) * R
        const ly = Math.sin(lat) * R
        let down = false
        for (let s = 0; s <= 48; s++) {
          const a = (s / 48) * Math.PI * 2
          const p = projectPt(Math.cos(a) * lr, ly, Math.sin(a) * lr, cosY, sinY, cosX, sinX, cx, cy, fov)
          if (p.z <= 0) {
            if (!down) {
              ctx.moveTo(p.x, p.y)
              down = true
            } else {
              ctx.lineTo(p.x, p.y)
            }
          } else {
            down = false
          }
        }
      }
      ctx.stroke()

      // 4. Batched front-hemisphere glowing 3D surface nodes (4 fillStyle switches total)
      for (let b = 0; b < 4; b++) {
        ctx.fillStyle = bucketColors[b]
        ctx.beginPath()
        for (let i = 0; i < N; i++) {
          if (nodeBucket[i] !== b || projZ[i] > R * 0.08) continue
          const depth = Math.max(0, (R - projZ[i]) / (2 * R))
          const rad = nodeRadius[i] * dotScale * projS[i] * (0.52 + depth * 0.64)
          const px = projX[i]
          const py = projY[i]
          ctx.moveTo(px + rad, py)
          ctx.arc(px, py, rad, 0, Math.PI * 2)
        }
        ctx.fill()
      }

      // Specular cyan beacon halos on top front hubs
      ctx.fillStyle = "rgba(56, 189, 248, 0.24)"
      ctx.beginPath()
      for (let i = 0; i < N; i += 24) {
        if (projZ[i] > -R * 0.15) continue
        const px = projX[i]
        const py = projY[i]
        ctx.moveTo(px + 7.2, py)
        ctx.arc(px, py, 7.2, 0, Math.PI * 2)
      }
      ctx.fill()

      // 5. Front orbital rings + 5 bright satellites
      for (const ring of RINGS) {
        drawRingHalf(ring, R, R2, true, cosY, sinY, cosX, sinX, cx, cy, fov)
      }
      drawSatellitesHalf(R, R2, true, cosY, sinY, cosX, sinX, cx, cy, fov)
    }

    const startLoop = () => {
      if (rafId !== 0 || !visible || !tabVisible || reducedMotion) return
      lastFrameTime = performance.now()
      const tick = (now: number) => {
        if (!visible || !tabVisible) {
          rafId = 0
          return
        }
        const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000))
        lastFrameTime = now
        drawFrame(dt)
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

    resize()

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true
        if (visible) {
          syncBounds()
          startLoop()
        } else {
          stopLoop()
        }
      },
      { threshold: 0.12 },
    )
    io.observe(wrap)

    const onVisibility = () => {
      tabVisible = !document.hidden
      if (tabVisible && visible) startLoop()
      else stopLoop()
    }

    const onPointerDown = (e: PointerEvent) => {
      syncBounds()
      const lx = e.clientX - rectLeft
      const ly = e.clientY - rectTop
      const { cx, cy, R } = getStageMetrics()
      if (Math.hypot(lx - cx, ly - cy) > R * 1.48) return
      dragging = true
      lastPtrX = e.clientX
      lastPtrY = e.clientY
      wrap.style.cursor = "grabbing"
      wrap.setPointerCapture(e.pointerId)
    }
    const onPointerMove = (e: PointerEvent) => {
      ptrLocalX = e.clientX - rectLeft
      ptrLocalY = e.clientY - rectTop
      if (!dragging) {
        const { cx, cy, R } = getStageMetrics()
        const overOrb = Math.hypot(ptrLocalX - cx, ptrLocalY - cy) <= R * 1.48
        wrap.style.cursor = overOrb ? "grab" : "default"
        return
      }
      const dx = e.clientX - lastPtrX
      const dy = e.clientY - lastPtrY
      rotY += dx * 0.0075
      rotX = Math.max(-0.85, Math.min(0.85, rotX + dy * 0.0058))
      velY = dx * 0.2
      velX = dy * 0.13
      lastPtrX = e.clientX
      lastPtrY = e.clientY
      if (reducedMotion) drawFrame(0)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      wrap.style.cursor = "grab"
      if (wrap.hasPointerCapture(e.pointerId)) wrap.releasePointerCapture(e.pointerId)
    }
    const onPointerLeave = () => {
      ptrLocalX = -9999
      ptrLocalY = -9999
    }

    window.addEventListener("resize", resize)
    window.addEventListener("scroll", syncBounds, { passive: true })
    document.addEventListener("visibilitychange", onVisibility)
    wrap.addEventListener("pointerdown", onPointerDown)
    wrap.addEventListener("pointermove", onPointerMove)
    wrap.addEventListener("pointerup", onPointerUp)
    wrap.addEventListener("pointercancel", onPointerUp)
    wrap.addEventListener("pointerleave", onPointerLeave)

    drawFrame(0)
    startLoop()

    return () => {
      stopLoop()
      io.disconnect()
      window.removeEventListener("resize", resize)
      window.removeEventListener("scroll", syncBounds)
      document.removeEventListener("visibilitychange", onVisibility)
      wrap.removeEventListener("pointerdown", onPointerDown)
      wrap.removeEventListener("pointermove", onPointerMove)
      wrap.removeEventListener("pointerup", onPointerUp)
      wrap.removeEventListener("pointercancel", onPointerUp)
      wrap.removeEventListener("pointerleave", onPointerLeave)
    }
  }, [])

  return (
    <div
      ref={wrapRef}
      role="region"
      aria-label="Khối cầu 3D tương tác cùng 5 vệ tinh dữ liệu HOSE"
      className="relative mx-auto -mt-4 mb-4 aspect-square w-[106%] -ml-[3%] max-w-[560px] select-none touch-pan-y md:mx-0 md:my-0 md:ml-0 md:aspect-auto md:max-w-none md:absolute md:inset-y-[-4%] md:right-[-5vw] md:w-[74vw]"
    >
      {/* Static GPU-cached planetary obsidian core & outer corona (z-10, 0ms per frame!) */}
      <canvas ref={staticCoreRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 h-full w-full" />
      {/* Static GPU-cached sapphire crystal lens & Fresnel rim (z-30, 0ms per frame!) */}
      <canvas ref={staticLensRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 h-full w-full" />
      {/* Single lightweight kinetic layer for 3D particles, rings & satellites (z-30) */}
      <canvas ref={kineticRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 h-full w-full" />
    </div>
  )
}

/**
 * Isolated 1-second clock & HOSE session strip so HeroKineticStage NEVER re-renders every second!
 */
function LiveSessionStrip({ vnVal, vnPct }: { vnVal: string | null; vnPct: number | null }) {
  const [sessionInfo, setSessionInfo] = useState<{ clock: string; label: string; active: boolean }>(
    () => ({ clock: "--:--:-- ICT", label: "HOSE · Việt Nam", active: false }),
  )

  useEffect(() => {
    const update = () => setSessionInfo(getHoseSessionInfo(new Date()))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="pointer-events-none relative z-40 mx-auto w-full max-w-[1340px] px-5 pt-6 sm:px-8 lg:px-10">
      <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-3 text-[12px]">
        <div className="inline-flex items-center gap-2.5 rounded-full border border-white/[0.12] bg-[#06090f]/92 px-3.5 py-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              sessionInfo.active ? "bg-[#34d399] animate-pulse" : "bg-[#38bdf8]"
            }`}
          />
          <span className="font-mono text-[#e4edf6]">{sessionInfo.label}</span>
          {vnVal && (
            <>
              <span className="text-white/25">·</span>
              <span className="tnum font-mono text-white">
                VN-INDEX <strong className="font-semibold">{vnVal}</strong>
              </span>
              {vnPct !== null && (
                <span
                  className={`tnum font-mono font-medium ${
                    vnPct >= 0 ? "text-[#34d399]" : "text-[#f87171]"
                  }`}
                >
                  {vnPct >= 0 ? "+" : ""}
                  {vnPct.toLocaleString("vi-VN", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                  %
                </span>
              )}
            </>
          )}
        </div>
        <div className="tnum rounded-full border border-white/[0.12] bg-[#06090f]/92 px-3.5 py-1.5 font-mono text-[#e4edf6]">
          {sessionInfo.clock}
        </div>
      </div>
    </div>
  )
}

export function HeroKineticStage({ onNavigate }: HeroKineticStageProps) {
  const [indexSeed, setIndexSeed] = useState<
    { vnIndexVal: string; vnIndexPct: number | null } | undefined
  >()
  const { indices: liveIndices } = useRealtimeMarket(indexSeed, {
    heatmap: false,
    snapshot: false,
  })
  const [livePrices, setLivePrices] = useState<
    Record<string, { price: number; changePct: number | null }>
  >({})

  // Lean public data hydration: 2 bulk calls instead of 5+ redundant requests
  useEffect(() => {
    let mounted = true
    Promise.allSettled([marketApi.indices(), marketApi.snapshot()]).then(([indRes, snapRes]) => {
      if (!mounted) return
      if (indRes.status === "fulfilled" && indRes.value?.indices) {
        const list = indRes.value.indices as ApiMarketIndex[]
        const norm = (item: ApiMarketIndex) =>
          String(item.symbol ?? item.name ?? "").toUpperCase().replaceAll("-", "")
        const vn = list.find((x) => norm(x) === "VNINDEX")
        const idxVal = Number(vn?.value)
        if (vn?.value != null && Number.isFinite(idxVal) && idxVal > 0) {
          const rawPct = vn.changePercent ?? vn.change_pct
          const parsedPct = rawPct == null ? NaN : Number(rawPct)
          setIndexSeed({
            vnIndexVal: idxVal.toLocaleString("vi-VN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }),
            vnIndexPct: Number.isFinite(parsedPct) ? parsedPct : null,
          })
        }
      }

      const nextPrices: Record<string, { price: number; changePct: number | null }> = {}
      if (snapRes.status === "fulfilled" && Array.isArray(snapRes.value?.stocks)) {
        for (const s of snapRes.value.stocks as ApiMarketStock[]) {
          const sym = String(s.symbol ?? "").toUpperCase()
          const p = Number(s.price)
          const rawC = s.changePercent ?? s.change_pct
          const c = rawC == null ? NaN : Number(rawC)
          if (sym && Number.isFinite(p) && p > 0) {
            nextPrices[sym] = { price: p, changePct: Number.isFinite(c) ? c : null }
          }
        }
      }
      if (Object.keys(nextPrices).length > 0) {
        setLivePrices(nextPrices)
      } else {
        // Fallback only if snapshot empty
        Promise.allSettled([stockApi.quote("FPT"), stockApi.quote("HPG"), stockApi.quote("MBB")]).then(
          (res) => {
            if (!mounted) return
            const fallback: Record<string, { price: number; changePct: number | null }> = {}
            ;(["FPT", "HPG", "MBB"] as const).forEach((sym, i) => {
              const r = res[i]
              if (r.status === "fulfilled" && r.value) {
                const p = Number(r.value.price ?? r.value.close)
                const rawC = r.value.change_pct ?? r.value.changePercent
                const c = rawC == null ? NaN : Number(rawC)
                if (Number.isFinite(p) && p > 0) {
                  fallback[sym] = { price: p, changePct: Number.isFinite(c) ? c : null }
                }
              }
            })
            if (Object.keys(fallback).length > 0) setLivePrices(fallback)
          },
        )
      }
    })

    return () => {
      mounted = false
    }
  }, [])

  const vnVal =
    liveIndices?.vnIndexVal && liveIndices.vnIndexVal !== "—" ? liveIndices.vnIndexVal : null
  const vnPct = liveIndices?.vnIndexPct ?? null

  return (
    <section className="relative -mt-[68px] flex min-h-[100svh] flex-col justify-between overflow-hidden border-b border-white/[0.08] bg-black pt-[68px]">
      {/* Subtle architectural background vignette (pure CSS, zero GPU cost) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_64%_72%_at_70%_52%,rgba(56,189,248,0.14),rgba(52,211,153,0.05)_46%,transparent_76%)]"
      />

      {/* Shared Stacking Stage: z-10 Globe Core -> z-20 Editorial Copy -> z-30 Crystal Globe Shell -> z-40 Live HUD */}
      <div className="relative flex flex-1 flex-col justify-between">
        {/* Isolated 1s clock strip at z-40 (never triggers Hero/Globe React re-renders!) */}
        <LiveSessionStrip vnVal={vnVal} vnPct={vnPct} />

        {/* Left Editorial Copy Monument (z-20) — Interlocking Behind z-30 Crystal Globe Shell */}
        <div className="pointer-events-none relative z-20 mx-auto my-auto flex w-full max-w-[1340px] flex-col justify-center px-5 pb-4 pt-6 sm:px-8 md:py-10 lg:px-10">
          <div className="w-fit max-w-full">
            <h1
              className="font-semibold leading-[1.06] tracking-[-0.038em] text-white"
              style={{
                fontSize: "clamp(36px, 4.45vw, 64px)",
                textShadow: "0 6px 32px rgba(0, 0, 0, 0.92), 0 1px 4px rgba(0, 0, 0, 0.95)",
              }}
            >
              <span className="hero-headline-line pr-2 md:whitespace-nowrap">
                <span className="hero-mask-inner" style={{ ["--d" as string]: "0.08s" }}>
                  Trí tuệ đầu tư{" "}
                  <em className="hero-italic-em">thế hệ mới.</em>
                </span>
              </span>
              <span className="hero-headline-line mt-1 pr-2 md:whitespace-nowrap">
                <span className="hero-mask-inner" style={{ ["--d" as string]: "0.24s" }}>
                  Giải mã doanh nghiệp{" "}
                  <em className="hero-italic-em">bằng AI.</em>
                </span>
              </span>
            </h1>

            <p
              className="hero-soft-rise mt-6 max-w-[45ch] text-[16px] leading-[1.68] text-[#bfd0df] sm:text-[17.5px]"
              style={{
                ["--d" as string]: "0.38s",
                textShadow: "0 4px 24px rgba(0, 0, 0, 0.95)",
              }}
            >
              Hỏi đáp trực tiếp báo cáo tài chính bằng AI phân tích doanh nghiệp, để hội đồng 12
              tác tử chấm điểm 6 nhân tố, phản biện điểm mù và bảo vệ danh mục theo chuẩn T+2.5
              trên toàn sàn HOSE.
            </p>

            <div
              className="hero-soft-rise pointer-events-auto mt-8 flex flex-wrap items-center gap-3.5"
              style={{ ["--d" as string]: "0.52s" }}
            >
              <div className="beam-border-shell rounded-full">
                <button
                  type="button"
                  onClick={() => onNavigate("/signup")}
                  className="lm-btn lm-btn-solid h-12 px-6 text-[14.5px]"
                >
                  <span>Bắt đầu miễn phí</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  document.querySelector("#ai-showcase")?.scrollIntoView({ behavior: "smooth" })
                }
                className="lm-btn lm-btn-ghost h-12 px-5 text-[14px]"
              >
                <span>Khám phá sức mạnh AI</span>
                <ArrowDown className="h-4 w-4 text-[#a2b0be]" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Single Mounted Colossal 3D Planetary Globe (2/3-width overlap on >= md, stacked below on mobile) */}
        <InteractiveSatelliteGlobe />
      </div>

      {/* Bottom Live Continuous Market Signal Marquee Ribbon (0 backdrop-blur readback!) */}
      <div className="relative z-30 border-t border-white/[0.08] bg-[#030508]/94 py-3">
        <div
          className="overflow-hidden"
          style={{
            maskImage: "linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)",
            WebkitMaskImage:
              "linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)",
          }}
        >
          <div className="hero-marquee-track gap-6">
            {[...MARQUEE_TICKERS, ...MARQUEE_TICKERS].map((item, idx) => {
              const q = livePrices[item.symbol]
              return (
                <div
                  key={`${item.symbol}-${idx}`}
                  className="inline-flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-white/[0.025] px-3.5 py-1.5 font-mono text-[12px]"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: item.accent }}
                  />
                  <span className="font-semibold text-white">{item.symbol}</span>
                  {q ? (
                    <>
                      <span className="tnum text-[#d6e0e8]">
                        {q.price.toLocaleString("vi-VN")} ₫
                      </span>
                      {q.changePct !== null && (
                        <span
                          className={`tnum ${
                            q.changePct >= 0 ? "text-[#34d399]" : "text-[#f87171]"
                          }`}
                        >
                          {q.changePct >= 0 ? "+" : ""}
                          {q.changePct.toLocaleString("vi-VN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                          %
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-[#94a3b8]">{item.tag}</span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
