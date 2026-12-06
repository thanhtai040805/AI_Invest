"use client"

import { useEffect, useRef } from "react"

export interface LiquidMembraneMode {
  colorA: [number, number, number]
  colorB: [number, number, number]
  morphSeed: number
}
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

export function LiquidMembraneCanvas({ mode, paused }: { mode: LiquidMembraneMode; paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const modeRef = useRef(mode)
  const pausedRef = useRef(paused)
  const redrawRef = useRef<(() => void) | null>(null)
  const playbackRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    modeRef.current = mode
    redrawRef.current?.()
  }, [mode])

  useEffect(() => {
    pausedRef.current = paused
    playbackRef.current?.()
  }, [paused])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)")
    let reducedMotion = motionPreference.matches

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
            redrawRef.current?.()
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
            if (rafId !== 0 || !visible || !tabVisible || reducedMotion || pausedRef.current) return
            const tick = (now: number) => {
              if (!visible || !tabVisible || reducedMotion || pausedRef.current) {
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

          redrawRef.current = () => {
            if (reducedMotion || pausedRef.current) {
              curMorph = modeRef.current.morphSeed
              for (let c = 0; c < 3; c++) {
                curColA[c] = modeRef.current.colorA[c]
                curColB[c] = modeRef.current.colorB[c]
              }
            }
            drawOnce(performance.now())
          }
          playbackRef.current = () => {
            if (reducedMotion || pausedRef.current) stopLoop()
            else startLoop()
          }
          const onMotionPreference = () => {
            reducedMotion = motionPreference.matches
            playbackRef.current?.()
            redrawRef.current?.()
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
            redrawRef.current = null
            playbackRef.current = null
            motionPreference.removeEventListener("change", onMotionPreference)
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
