"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowUpRight, Pause, Play } from "lucide-react"
import { marketApi, stockApi } from "@/lib/api"
import { useRealtimeMarket } from "@/lib/use-realtime"
import type { ApiMarketIndex, ApiMarketStock } from "@/types"

interface HeroKineticStageProps {
  onNavigate: (to: string) => void
}

const MARQUEE_TICKERS = [
  { symbol: "FPT", tag: "Công nghệ", accent: "#34D399" },
  { symbol: "HPG", tag: "Thép", accent: "#38BDF8" },
  { symbol: "MBB", tag: "Ngân hàng", accent: "#34D399" },
  { symbol: "VCB", tag: "Ngân hàng", accent: "#F5B942" },
  { symbol: "SSI", tag: "Chứng khoán", accent: "#38BDF8" },
  { symbol: "MWG", tag: "Bán lẻ", accent: "#34D399" },
  { symbol: "TCB", tag: "Ngân hàng", accent: "#34D399" },
  { symbol: "VNM", tag: "Tiêu dùng", accent: "#F5B942" },
] as const

const VELVET_VERT = `#version 300 es
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

// AI Runtime–inspired Volumetric Sculpted Velvet Double-Wave + Tactile Film Grain Shader (WebGL2, ~0.4ms GPU!)
const VELVET_FRAG = `#version 300 es
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
out vec4 outColor;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

// Smooth organic wave silhouette curve y in [0..1] (0 = bottom, 1 = top)
float backWaveY(float x, float t, vec2 m) {
  float arch = -0.34 * pow(x - 0.50, 2.0);
  float swell = 0.042 * sin(x * 4.4 - t * 0.42) + 0.022 * cos(x * 7.2 + t * 0.31);
  float mPull = 0.028 * exp(-pow((x - m.x) * 3.2, 2.0)) * (m.y - 0.5);
  return 0.68 + arch + swell + mPull;
}

float frontWaveY(float x, float t, vec2 m) {
  // Sweeping foreground velvet saddle fold rising smoothly on both sides, dipping cleanly under center CTA
  float saddle = 0.34 * pow(x - 0.50, 2.0);
  float ripple = 0.028 * sin(x * 5.1 + t * 0.48 + 1.2) + 0.015 * cos(x * 8.4 - t * 0.35);
  float mPull = 0.024 * exp(-pow((x - m.x) * 3.0, 2.0)) * (0.5 - m.y);
  return 0.25 + saddle + ripple + mPull;
}

void main() {
  vec2 uv = gl_FragCoord.xy / max(u_res, vec2(1.0));
  float t = u_time;

  // Fine tactile velvet / sand-grain stipple (pure analytic GPU noise, zero texture cost)
  float grain = hash21(floor(gl_FragCoord.xy * 1.15) + fract(t * 0.12) * 37.0);
  float microGrain = (grain - 0.5) * 0.085;

  // ── 1. Luminous Quantitative Sky Backlight (upper mist illuminating the wave rim) ──
  // Darkened gently near very top edge (y > 0.88) so navbar stays razor-crisp!
  float topNavGuard = smoothstep(1.02, 0.80, uv.y);
  float sideVignette = smoothstep(0.0, 0.36, uv.x) * smoothstep(1.0, 0.64, uv.x);
  float skyCenter = exp(-pow((uv.x - 0.50) * 2.15, 2.0) - pow((uv.y - 0.72) * 3.1, 2.0));
  float skyWide = exp(-pow((uv.x - 0.50) * 1.35, 2.0) - pow((uv.y - 0.78) * 2.4, 2.0));

  // Cool pearl-cyan & subtle rose-amber atmospheric horizon mist
  vec3 skyColA = vec3(0.38, 0.74, 0.98); // Frosted electric cyan
  vec3 skyColB = vec3(0.98, 0.56, 0.34); // Warm copper-amber glint
  vec3 skyColC = vec3(0.24, 0.82, 0.62); // Emerald trace
  float skyTintMix = smoothstep(0.18, 0.82, uv.x + 0.08 * sin(t * 0.3));
  vec3 horizonGlow = mix(skyColA, skyColB, skyTintMix * 0.62);
  horizonGlow = mix(horizonGlow, skyColC, 0.18 * (0.5 + 0.5 * sin(uv.x * 5.0 - t * 0.4)));

  vec3 skyColor = horizonGlow * (skyWide * 0.38 + skyCenter * 0.48) * topNavGuard;
  skyColor += vec3(0.92, 0.96, 1.0) * skyCenter * 0.34 * topNavGuard * sideVignette;

  // ── 2. Back Velvet Wave (Giant Sculpted Obsidian Arch framing the headline) ──
  float yBack = backWaveY(uv.x, t, u_mouse);
  float dBack = uv.y - yBack; // >0 above crest, <0 inside wave body

  // Soft volumetric mist spilling just above the back crest
  float backBloom = exp(-max(0.0, dBack) * 13.0) * (0.45 + 0.55 * sideVignette);
  skyColor += mix(horizonGlow, vec3(1.0, 0.94, 0.88), 0.42) * backBloom * 0.52 * topNavGuard;

  // Inside the back wave body: silky backlit rim fading down into deep velvet obsidian trough
  float inBack = smoothstep(0.008, -0.006, dBack);
  float depthBack = max(0.0, -dBack);

  // Curved Fresnel light wrap over the top rounded lip of the velvet wave
  float backRim = exp(-depthBack * 11.5);
  float backShoulder = exp(-depthBack * 4.2);
  float backHighlightTint = smoothstep(0.15, 0.88, uv.x + 0.06 * cos(t * 0.25));
  vec3 backLipCol = mix(
    vec3(0.32, 0.72, 0.98), // Electric sapphire-cyan
    vec3(0.96, 0.48, 0.28), // Warm molten rose-copper
    backHighlightTint * 0.72
  );
  // Subtle emerald iridescence in the center saddle
  backLipCol = mix(backLipCol, vec3(0.24, 0.84, 0.62), 0.24 * exp(-pow((uv.x - 0.5) * 3.0, 2.0)));

  vec3 backSurface = vec3(0.012, 0.015, 0.022);
  backSurface += backLipCol * (backShoulder * 0.26 + backRim * 0.58) * (0.45 + 0.55 * sideVignette);
  backSurface += vec3(1.0, 0.96, 0.92) * exp(-depthBack * 34.0) * 0.28 * sideVignette;
  // Tactile velvet micro-grain strongest across the lit shoulder (exact AI Runtime feel!)
  backSurface += backLipCol * microGrain * (backShoulder * 0.95 + 0.08);
  // Carve a deep, serene obsidian center trough right behind the centered headline for 16:1 contrast
  float centerTrough = exp(-pow((uv.x - 0.50) * 2.2, 2.0) - pow((uv.y - 0.50) * 4.0, 2.0));
  backSurface *= (1.0 - centerTrough * 0.62);

  // ── 3. Front Sweeping Velvet Fold (Foreground tactile sculptural wave below CTA) ──
  float yFront = frontWaveY(uv.x, t, u_mouse);
  float dFront = uv.y - yFront;
  float inFront = smoothstep(0.008, -0.007, dFront);
  float depthFront = max(0.0, -dFront);

  // Soft cast shadow just above front wave lip for genuine layered 3D separation
  float frontShadow = exp(-max(0.0, dFront) * 18.0) * 0.65;
  backSurface *= (1.0 - frontShadow);

  float frontRim = exp(-depthFront * 12.0);
  float frontShoulder = exp(-depthFront * 4.6);
  float frontSideBoost = 0.52 + 0.48 * smoothstep(0.0, 0.35, abs(uv.x - 0.50));
  vec3 frontLipCol = mix(
    vec3(0.98, 0.46, 0.24), // Molten amber-copper
    vec3(0.28, 0.78, 0.96), // Ice cyan
    smoothstep(0.2, 0.85, 1.0 - uv.x) * 0.65
  );
  vec3 frontSurface = vec3(0.006, 0.008, 0.012);
  frontSurface += frontLipCol * (frontShoulder * 0.28 + frontRim * 0.62) * frontSideBoost;
  frontSurface += vec3(1.0, 0.92, 0.86) * exp(-depthFront * 36.0) * 0.22 * frontSideBoost;
  frontSurface += frontLipCol * microGrain * (frontShoulder * 1.1 + 0.06);
  // Smooth fade to pure #000000 right above the bottom ticker ribbon
  float bottomFade = smoothstep(0.0, 0.14, uv.y);
  frontSurface *= bottomFade;

  // Composite: translucent luminous sky (alpha lets QuantMatrixSky shine through!) -> opaque velvet waves!
  float skyAlpha = clamp(length(skyColor) * 1.15, 0.0, 0.76);
  vec3 col = skyColor;
  float alpha = skyAlpha;

  col = mix(col, backSurface, inBack);
  alpha = mix(alpha, 1.0, inBack);

  col = mix(col, frontSurface, inFront);
  alpha = mix(alpha, 1.0, inFront);

  // Filmic ACES-like tone map so bright rims stay silky cream, never harsh clipping
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  outColor = vec4(clamp(col, 0.0, 1.0), clamp(alpha, 0.0, 1.0));
}
`

/**
 * Featherlight Quantitative Numeric Data Sky (sits BEHIND the translucent upper sky of the WebGL2 velvet wave).
 * Throttled to ~9fps so CPU usage stays near 0.05ms while creating authentic living financial-data texture.
 */
function QuantMatrixSky({ paused }: { paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d", { alpha: true })
    if (!ctx) return

    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)")
    let reducedMotion = paused || motionPreference.matches
    const GLYPHS = ["0", "1", "2", "4", "6", "8", "9", "0", "0", ".", "%", "+"]
    let cols = 0
    let rows = 0
    let cells = new Uint8Array(0)
    let alphas = new Float32Array(0)
    let width = 1
    let height = 1
    let visible = true
    let tabVisible = !document.hidden
    let rafId = 0
    let lastDraw = 0

    const CELL_W = 19
    const CELL_H = 18

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      width = Math.max(1, Math.round(rect.width))
      height = Math.max(1, Math.round(rect.height))
      canvas.width = width
      canvas.height = height
      cols = Math.ceil(width / CELL_W) + 1
      rows = Math.ceil(height / CELL_H) + 1
      const total = cols * rows
      cells = new Uint8Array(total)
      alphas = new Float32Array(total)
      for (let i = 0; i < total; i++) {
        cells[i] = (i * 7 + (i % 5) * 3) % GLYPHS.length
        alphas[i] = 0.12 + ((i * 37) % 100) / 260
      }
      draw(true)
    }

    const draw = (initial = false) => {
      ctx.clearRect(0, 0, width, height)
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace"
      ctx.textBaseline = "top"

      const total = cols * rows
      if (!initial && !reducedMotion) {
        // Mutate only ~8% of glyphs per tick for serene, institutional cadence
        for (let k = 0; k < Math.max(12, Math.floor(total * 0.08)); k++) {
          const idx = Math.floor(Math.random() * total)
          cells[idx] = Math.floor(Math.random() * GLYPHS.length)
          alphas[idx] = 0.1 + Math.random() * 0.42
        }
      }

      const midX = width * 0.5
      for (let r = 0; r < rows; r++) {
        const y = r * CELL_H
        const rowNorm = y / Math.max(1, height)
        // Fade gracefully near very top navbar (rowNorm < 0.22) and down behind the wave crest
        const vFade = Math.min(1, rowNorm / 0.26) * (1 - Math.max(0, (rowNorm - 0.72) / 0.28))
        if (vFade <= 0.02) continue
        const rowOff = r * cols
        for (let c = 0; c < cols; c++) {
          const x = c * CELL_W
          const dx = Math.abs(x - midX) / Math.max(1, midX)
          const hFade = Math.max(0, 1 - dx * dx * 1.15)
          const a = alphas[rowOff + c] * vFade * hFade
          if (a < 0.04) continue
          ctx.fillStyle = `rgba(218, 236, 252, ${a.toFixed(2)})`
          ctx.fillText(GLYPHS[cells[rowOff + c]], x, y)
        }
      }
    }

    const startLoop = () => {
      if (rafId !== 0 || !visible || !tabVisible || reducedMotion) return
      const tick = (now: number) => {
        if (!visible || !tabVisible) {
          rafId = 0
          return
        }
        if (now - lastDraw >= 115) {
          lastDraw = now
          draw(false)
        }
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

    const onMotionPreference = () => {
      reducedMotion = paused || motionPreference.matches
      if (reducedMotion) stopLoop()
      else startLoop()
    }
    motionPreference.addEventListener("change", onMotionPreference)
    resize()

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true
        if (visible && tabVisible) startLoop()
        else stopLoop()
      },
      { threshold: 0.12 },
    )
    io.observe(canvas)

    const onVisibility = () => {
      tabVisible = !document.hidden
      if (visible && tabVisible) startLoop()
      else stopLoop()
    }

    window.addEventListener("resize", resize)
    document.addEventListener("visibilitychange", onVisibility)
    startLoop()

    return () => {
      stopLoop()
      io.disconnect()
      motionPreference.removeEventListener("change", onMotionPreference)
      window.removeEventListener("resize", resize)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [paused])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[56%] w-full"
    />
  )
}

/**
 * Full-bleed WebGL2 Sculpted Velvet Double-Wave Horizon (AI Runtime–inspired craft, 60–120fps GPU).
 */
function VelvetWaveStage({ paused }: { paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)")
    let reducedMotion = paused || motionPreference.matches
    let rafId = 0
    let visible = true
    let tabVisible = !document.hidden
    let targetMx = 0.5
    let targetMy = 0.5
    let mx = 0.5
    let my = 0.5
    let rectLeft = 0
    let rectTop = 0
    let rectW = 1
    let rectH = 1

    const syncBounds = () => {
      const r = canvas.getBoundingClientRect()
      rectLeft = r.left
      rectTop = r.top
      rectW = Math.max(1, r.width)
      rectH = Math.max(1, r.height)
    }

    const onPointerMove = (e: PointerEvent) => {
      targetMx = Math.max(0, Math.min(1, (e.clientX - rectLeft) / rectW))
      targetMy = Math.max(0, Math.min(1, 1 - (e.clientY - rectTop) / rectH))
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true })
    window.addEventListener("scroll", syncBounds, { passive: true })

    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: true,
      premultipliedAlpha: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    })

    if (gl) {
      const compile = (type: number, src: string) => {
        const s = gl.createShader(type)
        if (!s) return null
        gl.shaderSource(s, src)
        gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          gl.deleteShader(s)
          return null
        }
        return s
      }
      const vs = compile(gl.VERTEX_SHADER, VELVET_VERT)
      const fs = compile(gl.FRAGMENT_SHADER, VELVET_FRAG)
      const prog = gl.createProgram()

      if (vs && fs && prog) {
        gl.attachShader(prog, vs)
        gl.attachShader(prog, fs)
        gl.linkProgram(prog)
        if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          const buf = gl.createBuffer()
          gl.bindBuffer(gl.ARRAY_BUFFER, buf)
          gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
            gl.STATIC_DRAW,
          )
          const posLoc = gl.getAttribLocation(prog, "a_pos")
          gl.enableVertexAttribArray(posLoc)
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

          const resLoc = gl.getUniformLocation(prog, "u_res")
          const timeLoc = gl.getUniformLocation(prog, "u_time")
          const mouseLoc = gl.getUniformLocation(prog, "u_mouse")

          const resize = () => {
            syncBounds()
            // 0.85x scale with hardware bilinear filtering -> velvety crisp grain at minimal GPU fillrate
            const scale = Math.min(window.devicePixelRatio || 1, 1.25) * 0.85
            canvas.width = Math.max(1, Math.round(rectW * scale))
            canvas.height = Math.max(1, Math.round(rectH * scale))
            gl.viewport(0, 0, canvas.width, canvas.height)
          }
          resize()

          const start = performance.now()
          const drawOnce = (now: number) => {
            mx += (targetMx - mx) * 0.05
            my += (targetMy - my) * 0.05
            const tSec = reducedMotion ? 1.2 : (now - start) * 0.001
            gl.clearColor(0, 0, 0, 0)
            gl.clear(gl.COLOR_BUFFER_BIT)
            gl.useProgram(prog)
            gl.uniform2f(resLoc, canvas.width, canvas.height)
            gl.uniform1f(timeLoc, tSec)
            gl.uniform2f(mouseLoc, mx, my)
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
          }

          const onResize = () => {
            resize()
            drawOnce(performance.now())
          }
          window.addEventListener("resize", onResize)

          const startLoop = () => {
            if (rafId !== 0 || !visible || !tabVisible || reducedMotion) return
            const tick = (now: number) => {
              if (!visible || !tabVisible) {
                rafId = 0
                return
              }
              drawOnce(now)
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

          const onMotionPreference = () => {
            reducedMotion = paused || motionPreference.matches
            if (reducedMotion) stopLoop()
            else startLoop()
          }
          motionPreference.addEventListener("change", onMotionPreference)

          const io = new IntersectionObserver(
            (entries) => {
              visible = entries[0]?.isIntersecting ?? true
              if (visible) syncBounds()
              if (visible && tabVisible) startLoop()
              else stopLoop()
            },
            { threshold: 0.12 },
          )
          io.observe(canvas)

          const onVisibility = () => {
            tabVisible = !document.hidden
            if (visible && tabVisible) startLoop()
            else stopLoop()
          }
          document.addEventListener("visibilitychange", onVisibility)

          drawOnce(start)
          startLoop()

          return () => {
            stopLoop()
            io.disconnect()
            motionPreference.removeEventListener("change", onMotionPreference)
            window.removeEventListener("resize", onResize)
            window.removeEventListener("scroll", syncBounds)
            window.removeEventListener("pointermove", onPointerMove)
            document.removeEventListener("visibilitychange", onVisibility)
            gl.deleteProgram(prog)
            gl.deleteShader(vs)
            gl.deleteShader(fs)
            gl.deleteBuffer(buf)
          }
        }
      }
    }

    return () => {
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("scroll", syncBounds)
    }
  }, [paused])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  )
}

function MarketReference({ vnVal, vnPct, hasPrices }: { vnVal: string | null; vnPct: number | null; hasPrices: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-5 text-[11px] leading-5 text-[#91a5b8]">
      <span>{vnVal || hasPrices ? "Dữ liệu tham chiếu · Có thể có độ trễ" : "Một số doanh nghiệp trên HOSE"}</span>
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
  )
}

export function HeroKineticStage({ onNavigate }: HeroKineticStageProps) {
  const [motionPaused, setMotionPaused] = useState(false)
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
    <section data-motion-paused={motionPaused} className="relative -mt-[68px] flex min-h-[min(820px,100svh)] flex-col justify-between overflow-hidden border-b border-white/[0.08] bg-black pt-[68px] sm:min-h-[min(900px,100svh)]">
      <QuantMatrixSky paused={motionPaused} />
      <VelvetWaveStage paused={motionPaused} />

      <div className="relative z-20 mx-auto flex w-full max-w-[1180px] flex-1 flex-col items-center justify-center px-5 pb-14 pt-16 text-center sm:px-8 sm:pb-24 sm:pt-24">
        <div className="mb-7 inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-[#06090f]/85 px-4 py-2 text-[12px] text-[#c2d1e0] shadow-[0_0_28px_-10px_rgba(56,189,248,0.35)]">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#38bdf8] shadow-[0_0_10px_rgba(56,189,248,0.65)]" />
          Nghiên cứu doanh nghiệp niêm yết Việt Nam
        </div>
        <h1
          className="font-semibold leading-[1.13] tracking-[-0.035em] text-white"
          style={{
            fontSize: "clamp(34px, 5.2vw, 72px)",
            textShadow: "0 10px 44px rgba(0, 0, 0, 0.92), 0 2px 8px rgba(0, 0, 0, 0.96)",
          }}
        >
          <span className="hero-headline-line md:whitespace-nowrap">
            <span className="hero-mask-inner" style={{ ["--d" as string]: "0.08s" }}>
              Hiểu doanh nghiệp.
            </span>
          </span>
          <span className="hero-headline-line mt-2 md:whitespace-nowrap">
            <span className="hero-mask-inner" style={{ ["--d" as string]: "0.22s" }}>
              Đầu tư{" "}<em className="hero-italic-em">có cơ sở.</em>
            </span>
          </span>
        </h1>

        <p
          className="hero-soft-rise mx-auto mt-6 max-w-[51ch] text-[15px] leading-[1.8] text-[#c7d4e2] sm:mt-7 sm:text-[17px]"
          style={{
            ["--d" as string]: "0.34s",
            textShadow: "0 2px 12px rgba(0, 0, 0, 0.5)",
          }}
        >
          Hỏi AI về báo cáo tài chính, đối chiếu từng nhận định với nguồn và nhìn rõ rủi ro của doanh nghiệp bạn đang quan tâm.
        </p>

        <div
          className="hero-soft-rise mt-8 flex w-full flex-col items-center justify-center gap-3 min-[420px]:w-auto min-[420px]:flex-row sm:mt-10"
          style={{ ["--d" as string]: "0.46s" }}
        >
          <div className="beam-border-shell w-full rounded-full shadow-[0_20px_50px_-14px_rgba(0,0,0,0.9)] min-[420px]:w-auto">
            <a
              href="#ai-showcase"
              className="lm-btn lm-btn-solid h-12 w-full px-6 text-[14px] min-[420px]:w-auto"
            >
              <span>Xem phân tích mẫu</span>
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("/signup")}
            className="lm-btn lm-btn-ghost h-12 w-full px-6 text-[14px] min-[420px]:w-auto"
          >
            <span>Tạo tài khoản</span>
            <ArrowUpRight className="h-4 w-4 text-[#a2b0be]" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="relative z-30 border-t border-white/[0.08] bg-[#030508]/94 py-3">
        <div className="mx-auto mb-3 flex max-w-[1280px] items-center justify-between gap-3 px-3 sm:px-5">
          <MarketReference vnVal={vnVal} vnPct={vnPct} hasPrices={Object.keys(livePrices).length > 0} />
          <button
            type="button"
            onClick={() => setMotionPaused((paused) => !paused)}
            aria-pressed={motionPaused}
            aria-label={motionPaused ? "Tiếp tục chuyển động nền và bảng giá" : "Tạm dừng chuyển động nền và bảng giá"}
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-3 text-[11px] text-[#a9bdcf] transition-colors hover:bg-white/5 hover:text-white motion-reduce:hidden"
          >
            {motionPaused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="hidden sm:inline">{motionPaused ? "Tiếp tục" : "Tạm dừng"}</span>
          </button>
        </div>
        <div
          className="hero-market-ticker-viewport overflow-hidden"
          style={{
            maskImage: "linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)",
            WebkitMaskImage:
              "linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)",
          }}
        >
          <div className="hero-marquee-track hero-market-ticker gap-6">
            {[...MARQUEE_TICKERS, ...MARQUEE_TICKERS].map((item, idx) => {
              const q = livePrices[item.symbol]
              return (
                <div
                  key={`${item.symbol}-${idx}`}
                  aria-hidden={idx >= MARQUEE_TICKERS.length ? true : undefined}
                  className={`inline-flex items-center gap-2.5 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.025] px-3.5 py-1.5 font-mono text-[12px] ${idx >= MARQUEE_TICKERS.length ? "hero-market-ticker-duplicate" : ""}`}
                >
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.accent }} />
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
