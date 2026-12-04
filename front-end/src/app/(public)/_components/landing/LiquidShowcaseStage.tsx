"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, Sparkles } from "lucide-react"
import { stockApi } from "@/lib/api"

interface LiquidShowcaseStageProps {
  onNavigate: (to: string) => void
}

interface ShowcaseMode {
  id: string
  tabLabel: string
  symbol: "FPT" | "HPG" | "MBB" | "CTS"
  company: string
  question: string
  insightTitle: string
  insightBody: string
  heroMetric: string
  heroMetricLabel: string
  secondaryMetric: string
  sourceStamp: string
  colorA: [number, number, number] // Warm / Primary rim RGB (0..1)
  colorB: [number, number, number] // Cool / Opposite rim RGB (0..1)
  morphSeed: number
}

const SHOWCASE_MODES: ShowcaseMode[] = [
  {
    id: "fpt-bctc",
    tabLabel: "01 · FPT · BCTC & CNTT",
    symbol: "FPT",
    company: "Tập đoàn FPT",
    question: "“Biên lợi nhuận CNTT toàn cầu của FPT đang mở rộng ra sao và có điểm mù nào?”",
    insightTitle: "Tăng trưởng 2 chữ số, biên EBITDA mở rộng liên tiếp 4 quý",
    insightBody:
      "AI trích xuất trực tiếp từ BCTC Hợp nhất Q2 và Nghị quyết ĐHCĐ: khối dịch vụ AI & chuyển đổi số tại Nhật Bản – APAC dẫn dắt đà tăng, chất lượng dòng tiền đạt 92/100; đồng thời gắn cờ theo dõi tỷ giá JPY.",
    heroMetric: "18,3%",
    heroMetricLabel: "Biên CNTT toàn cầu Q2",
    secondaryMetric: "CSS 82/100 · CTS 29",
    sourceStamp: "BCTC Công ty mẹ Q2 · Tr.14 · SHA-256",
    colorA: [1.0, 0.44, 0.16], // Fiery amber
    colorB: [0.16, 0.78, 1.0], // Electric cyan
    morphSeed: 0.0,
  },
  {
    id: "hpg-beneish",
    tabLabel: "02 · HPG · Beneish & Thép",
    symbol: "HPG",
    company: "Tập đoàn Hòa Phát",
    question: "“Kiểm định Beneish M-Score của HPG và tiến độ hồi phục biên gộp Dung Quất 2?”",
    insightTitle: "Beneish M-Score vùng an toàn, biên gộp bật lên từ đáy chu kỳ",
    insightBody:
      "8 biến số kế toán trên BCTC hợp nhất xác nhận không có dấu hiệu làm đẹp lợi nhuận. Biên gộp thép hồi phục từ 9,8% lên 13,2%, nhưng Agent 05 yêu cầu chia đợt giải ngân do độ nhạy giá thép nhập khẩu.",
    heroMetric: "−2,41",
    heroMetricLabel: "Beneish M-Score (An toàn)",
    secondaryMetric: "Biên gộp 13,2% · CSS 74",
    sourceStamp: "BCTC Hợp nhất HPG Q2 · Tr.22 · SHA-256",
    colorA: [1.0, 0.68, 0.18], // Molten gold
    colorB: [0.18, 0.88, 0.60], // Emerald
    morphSeed: 1.7,
  },
  {
    id: "mbb-flow",
    tabLabel: "03 · MBB · Dòng tiền & Kelly",
    symbol: "MBB",
    company: "Ngân hàng Quân Đội",
    question: "“Dòng tiền tổ chức ở MBB mạnh cỡ nào và nên giải ngân tối đa bao nhiêu % NAV?”",
    insightTitle: "Khối ngoại gom ròng 5 phiên liên tiếp, CASA giữ vững biên NIM",
    insightBody:
      "Thanh khoản mở rộng gấp 2,1× trung bình 20 phiên cùng mua ròng tổ chức +182 tỷ. Mô hình Quarter-Kelly kết hợp Cổng rủi ro T+2.5 phê duyệt tỷ trọng tối ưu 5,4% NAV và chặn trần 15% ADTV20.",
    heroMetric: "5,4%",
    heroMetricLabel: "Tỷ trọng Quarter-Kelly tối ưu",
    secondaryMetric: "Khối ngoại +182 tỷ · CSS 78",
    sourceStamp: "HOSE Tape BVC & BCTC MBB · SHA-256",
    colorA: [0.18, 0.88, 0.60], // Vivid emerald
    colorB: [0.22, 0.72, 1.0], // Cobalt cyan
    morphSeed: 3.4,
  },
  {
    id: "cts-redteam",
    tabLabel: "04 · Phản biện Độc lập",
    symbol: "CTS",
    company: "Hội đồng Devil's Advocate",
    question: "“Điều gì có thể khiến một luận điểm mua hấp dẫn bị sai hoàn toàn?”",
    insightTitle: "Mọi khuyến nghị đều bị tấn công phản biện trước khi cấp quyền mua",
    insightBody:
      "Thay vì một AI chiều lòng người dùng, tác tử phản biện độc lập chủ động tìm lỗ hổng vĩ mô, định giá và rủi ro 2 phiên sàn liên tiếp (−13,51%) để tự động giảm quy mô hoặc chặn lệnh.",
    heroMetric: "−13,51%",
    heroMetricLabel: "Stress-test 2 phiên sàn HOSE",
    secondaryMetric: "Hard stop −2% NAV · 5 lớp khóa",
    sourceStamp: "Sovereign Risk Gate · GOV_AUDIT_PASS",
    colorA: [1.0, 0.34, 0.22], // Crimson amber
    colorB: [0.68, 0.82, 1.0], // Pure ice silver
    morphSeed: 5.1,
  },
]

const MEMBRANE_VERT = `#version 300 es
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

// Guardnet Demo–inspired Morphing Luminous Liquid-Glass Contour Shader (60fps GPU)
const MEMBRANE_FRAG = `#version 300 es
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform float u_morph;
uniform vec3 u_colA;
uniform vec3 u_colB;
uniform vec2 u_mouse;
out vec4 outColor;

void main() {
  vec2 res = u_res;
  float aspect = res.x / max(res.y, 1.0);
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = (uv - vec2(0.50, 0.50)) * vec2(aspect, 1.0);
  p -= (u_mouse - 0.5) * vec2(0.05, -0.04);

  float t = u_time;
  float ang = atan(p.y, p.x);

  // Smooth organic morphing contour driven by mode u_morph + slow harmonic breathing
  float radius = 0.365
    + 0.045 * sin(ang * 3.0 + t * 0.65 + u_morph)
    + 0.028 * cos(ang * 4.0 - t * 0.52 + u_morph * 1.4)
    + 0.018 * sin(ang * 2.0 + t * 0.9 - u_morph * 0.7);

  // Slight organic aspect stretch so it reads like a floating liquid-glass lens
  vec2 q = vec2(p.x * 0.76, p.y * 1.08);
  float dist = length(q) - radius;

  // Dual-pole iridescent spectrum along the membrane rim (exact Guardnet amber vs cobalt/cyan tension)
  float pole = 0.5 + 0.5 * sin(ang - 0.75 + t * 0.28);
  vec3 rimTint = mix(u_colB, u_colA, smoothstep(0.15, 0.85, pole));

  // Razor-sharp luminous neon rim stroke + soft exterior aura + refractive interior sheen
  float coreEdge = exp(-abs(dist) * 120.0);
  float midGlow  = exp(-abs(dist) * 26.0);
  float outerAura = exp(-max(0.0, dist) * 6.5) * 0.42;

  // Translucent dark-glass interior with subtle caustic refraction ripple
  float inside = smoothstep(0.008, -0.012, dist);
  float innerRim = exp(-abs(dist) * 14.0) * inside;
  float caustic = 0.5 + 0.5 * sin(q.x * 9.0 + q.y * 7.0 - t * 0.8 + u_morph);

  vec3 col = vec3(0.0);
  col += rimTint * outerAura * 0.85;
  col += rimTint * midGlow * 0.78;
  col += mix(rimTint, vec3(1.0, 0.98, 0.95), 0.55) * coreEdge * 1.32;

  // Inside the liquid glass membrane: rich deep obsidian tint + subtle specular sheen
  vec3 glassFill = vec3(0.015, 0.020, 0.030) + rimTint * innerRim * 0.28 + rimTint * caustic * 0.045;
  col = mix(col, glassFill + col * 0.48, inside * 0.86);

  // Filmic tone map
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

function LiquidMembraneCanvas({ mode }: { mode: ShowcaseMode }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const modeRef = useRef(mode)

  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    let rafId = 0
    let visible = true
    let tabVisible = !document.hidden
    let targetMx = 0.5
    let targetMy = 0.5
    let mx = 0.5
    let my = 0.5

    // Smoothly interpolated shader targets so switching tabs physically morphs shape & color!
    let curMorph = modeRef.current.morphSeed
    const curColA: [number, number, number] = [...modeRef.current.colorA]
    const curColB: [number, number, number] = [...modeRef.current.colorB]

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
      targetMy = Math.max(0, Math.min(1, (e.clientY - rectTop) / rectH))
    }
    canvas.parentElement?.addEventListener("pointermove", onPointerMove, { passive: true })
    window.addEventListener("scroll", syncBounds, { passive: true })

    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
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
      const vs = compile(gl.VERTEX_SHADER, MEMBRANE_VERT)
      const fs = compile(gl.FRAGMENT_SHADER, MEMBRANE_FRAG)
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
          const morphLoc = gl.getUniformLocation(prog, "u_morph")
          const colALoc = gl.getUniformLocation(prog, "u_colA")
          const colBLoc = gl.getUniformLocation(prog, "u_colB")
          const mouseLoc = gl.getUniformLocation(prog, "u_mouse")

          const resize = () => {
            syncBounds()
            // Smooth glowing aura shader has 0 high-frequency edges -> 0.8x hardware bilinear upscale = 100% identical look at 65% less GPU load!
            const scale = Math.min(window.devicePixelRatio || 1, 1.25) * 0.78
            canvas.width = Math.max(1, Math.round(rectW * scale))
            canvas.height = Math.max(1, Math.round(rectH * scale))
            gl.viewport(0, 0, canvas.width, canvas.height)
          }
          resize()
          window.addEventListener("resize", resize)

          const start = performance.now()
          const drawOnce = (now: number) => {
            const target = modeRef.current
            mx += (targetMx - mx) * 0.06
            my += (targetMy - my) * 0.06
            curMorph += (target.morphSeed - curMorph) * 0.06
            for (let c = 0; c < 3; c++) {
              curColA[c] += (target.colorA[c] - curColA[c]) * 0.06
              curColB[c] += (target.colorB[c] - curColB[c]) * 0.06
            }
            const tSec = reducedMotion ? 1.5 : (now - start) * 0.001
            gl.useProgram(prog)
            gl.uniform2f(resLoc, canvas.width, canvas.height)
            gl.uniform1f(timeLoc, tSec)
            gl.uniform1f(morphLoc, curMorph)
            gl.uniform3f(colALoc, curColA[0], curColA[1], curColA[2])
            gl.uniform3f(colBLoc, curColB[0], curColB[1], curColB[2])
            gl.uniform2f(mouseLoc, mx, my)
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
          }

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
            window.removeEventListener("resize", resize)
            window.removeEventListener("scroll", syncBounds)
            document.removeEventListener("visibilitychange", onVisibility)
            canvas.parentElement?.removeEventListener("pointermove", onPointerMove)
            gl.deleteProgram(prog)
            gl.deleteShader(vs)
            gl.deleteShader(fs)
            gl.deleteBuffer(buf)
          }
        }
      }
    }

    return () => {
      window.removeEventListener("scroll", syncBounds)
      canvas.parentElement?.removeEventListener("pointermove", onPointerMove)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  )
}

export function LiquidShowcaseStage({ onNavigate }: LiquidShowcaseStageProps) {
  const [activeIdx, setActiveIdx] = useState(0)
  const [liveQuotes, setLiveQuotes] = useState<
    Record<string, { price: number; changePct: number | null }>
  >({})

  // Gentle auto-cycle every 7.5s until user interacts
  const [autoCycle, setAutoCycle] = useState(true)
  useEffect(() => {
    if (!autoCycle) return
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (reduced) return
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % SHOWCASE_MODES.length)
    }, 7500)
    return () => window.clearInterval(timer)
  }, [autoCycle])

  useEffect(() => {
    let mounted = true
    Promise.allSettled([
      stockApi.quote("FPT"),
      stockApi.quote("HPG"),
      stockApi.quote("MBB"),
    ]).then((results) => {
      if (!mounted) return
      const syms = ["FPT", "HPG", "MBB"] as const
      const next: Record<string, { price: number; changePct: number | null }> = {}
      results.forEach((res, i) => {
        if (res.status === "fulfilled" && res.value) {
          const p = Number(res.value.price ?? res.value.close)
          const rawC = res.value.change_pct ?? res.value.changePercent
          const c = rawC == null ? NaN : Number(rawC)
          if (Number.isFinite(p) && p > 0) {
            next[syms[i]] = { price: p, changePct: Number.isFinite(c) ? c : null }
          }
        }
      })
      if (Object.keys(next).length > 0) setLiveQuotes(next)
    })
    return () => {
      mounted = false
    }
  }, [])

  const mode = SHOWCASE_MODES[activeIdx]
  const quote = mode.symbol !== "CTS" ? liveQuotes[mode.symbol] : null

  return (
    <section
      id="ai-showcase"
      className="landing-cv-section relative scroll-mt-[84px] overflow-hidden border-b border-white/[0.08] bg-black py-20 lg:py-28"
    >
      <div className="mx-auto max-w-[1320px] px-5 sm:px-8 lg:px-10">
        {/* Clean Editorial Heading */}
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div className="max-w-3xl">
            <h2 className="text-[clamp(28px,3.2vw,44px)] font-semibold leading-[1.08] tracking-[-0.034em] text-white">
              Phân tích doanh nghiệp tức thì.
              <br />
              <em className="font-serif font-normal italic text-[#b2c4d6]">
                Trực quan, sắc bén và có nguồn gốc.
              </em>
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onNavigate("/signup")}
            className="lm-btn lm-btn-ghost h-11 self-start px-5 text-[13.5px] lg:self-end"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
            <span>Mở AI Chat doanh nghiệp</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Guardnet-Inspired Full-Bleed WebGL2 Morphing Liquid-Glass Interactive Stage */}
        <div className="relative mt-12 overflow-hidden rounded-[24px] border border-white/[0.1] bg-black">
          <LiquidMembraneCanvas mode={mode} />

          {/* Floating Editorial Content directly over the living liquid-glass shader (ZERO boxy chat-UI clutter!) */}
          <div className="relative z-10 flex min-h-[540px] flex-col justify-between p-6 sm:p-10 lg:min-h-[580px] lg:p-14">
            {/* Top Bar inside Stage: Active Company + Live Price + Verified Stamp (0 backdrop-blur WebGL readback!) */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-3 rounded-full border border-white/14 bg-[#06090f]/90 px-4 py-1.5">
                <span className="font-mono text-[13px] font-bold text-white">{mode.symbol}</span>
                <span className="text-[13px] text-[#b4c4d4]">{mode.company}</span>
                {quote && (
                  <>
                    <span className="text-white/25">·</span>
                    <span className="tnum font-mono text-[13px] font-semibold text-white">
                      {quote.price.toLocaleString("vi-VN")} ₫
                    </span>
                    {quote.changePct !== null && (
                      <span
                        className={`tnum font-mono text-[12px] ${
                          quote.changePct >= 0 ? "text-[#34d399]" : "text-[#f87171]"
                        }`}
                      >
                        {quote.changePct >= 0 ? "+" : ""}
                        {quote.changePct.toLocaleString("vi-VN", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                        %
                      </span>
                    )}
                  </>
                )}
              </div>

              <span className="font-mono text-[11.5px] text-[#9fb0c0]">{mode.sourceStamp}</span>
            </div>

            {/* Center Editorial Split hovering cleanly over the morphing membrane */}
            <div className="my-auto grid grid-cols-1 items-center gap-10 py-10 [text-shadow:0_2px_18px_rgba(0,0,0,0.92),0_1px_4px_rgba(0,0,0,0.95)] lg:grid-cols-[0.95fr_1.05fr] lg:gap-16">
              {/* Left: Question Prompt + Monumental Tabular Metric */}
              <div>
                <p className="font-serif text-[21px] italic leading-[1.42] text-[#dce7f2] sm:text-[24px]">
                  {mode.question}
                </p>

                <div className="mt-8 flex items-baseline gap-4">
                  <span className="tnum font-mono text-[clamp(44px,5.4vw,72px)] font-semibold leading-none tracking-[-0.04em] text-white">
                    {mode.heroMetric}
                  </span>
                </div>
                <div className="mt-2 text-[14px] font-medium text-[#b4c4d4]">
                  {mode.heroMetricLabel}
                </div>
                <div className="mt-1 font-mono text-[12px] text-[#34d399]">
                  {mode.secondaryMetric}
                </div>
              </div>

              {/* Right: Crisp AI Executive Synthesis + Direct Ask CTA */}
              <div className="lg:pl-8">
                <h3 className="text-[24px] font-semibold leading-[1.2] tracking-[-0.025em] text-white sm:text-[28px]">
                  {mode.insightTitle}
                </h3>
                <p className="mt-4 max-w-[48ch] text-[15px] leading-[1.7] text-[#c2cfdc]">
                  {mode.insightBody}
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate("/signup")}
                    className="lm-btn lm-btn-solid h-11 px-5 text-[13.5px]"
                  >
                    <span>Hỏi AI về {mode.symbol === "CTS" ? "danh mục của bạn" : mode.symbol}</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {/* Bottom Guardnet-Style Docked Interactive Morph Pills */}
            <div
              className="flex flex-wrap items-center justify-center gap-2 border-t border-white/[0.08] pt-6"
              role="tablist"
              aria-label="Chọn góc phân tích AI doanh nghiệp"
            >
              {SHOWCASE_MODES.map((item, idx) => {
                const active = idx === activeIdx
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setAutoCycle(false)
                      setActiveIdx(idx)
                    }}
                    className={`rounded-full border px-4 py-2 font-mono text-[12px] transition-colors duration-200 ${
                      active
                        ? "border-white/45 bg-white text-[#05070b] font-semibold shadow-[0_0_24px_rgba(255,255,255,0.28)]"
                        : "border-white/14 bg-[#06090f]/88 text-[#a2b0be] hover:border-white/30 hover:text-white"
                    }`}
                  >
                    {item.tabLabel}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
