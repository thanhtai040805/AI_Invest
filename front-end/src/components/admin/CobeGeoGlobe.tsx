"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import createGlobe, { type Arc, type Globe, type Marker } from "cobe"
import type { TrafficGlobeMarker } from "@/lib/api/admin"

const VN_HUB: [number, number] = [16.0544, 108.2022]

const TONE_RGB: Record<TrafficGlobeMarker["tone"], [number, number, number]> = {
  cobalt: [0.12, 0.34, 0.85],
  emerald: [0.05, 0.52, 0.43],
  crimson: [0.86, 0.15, 0.15],
}

/** Official COBE spherical projection: [lat, lng] in degrees -> [phi, theta] in radians. */
function locationToAngles(lat: number, lng: number): [number, number] {
  return [Math.PI - ((lng * Math.PI) / 180 - Math.PI / 2), (lat * Math.PI) / 180]
}

export function CobeGeoGlobe({
  markers,
  focusCoords,
  selectedCode,
  onSelectCountry,
}: {
  markers: TrafficGlobeMarker[]
  focusCoords: [number, number] | null
  selectedCode: string
  onSelectCountry?: (code: string) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const globeRef = useRef<Globe | null>(null)
  const pointerDownXRef = useRef<number | null>(null)
  const dragOffsetRef = useRef(0)
  const currentPhiRef = useRef(locationToAngles(16.0544, 108.2022)[0])
  const currentThetaRef = useRef(locationToAngles(16.0544, 108.2022)[1])
  const targetRef = useRef<[number, number] | null>(null)
  const [webglFailed, setWebglFailed] = useState(false)
  const [dragging, setDragging] = useState(false)

  const cobeMarkers = useMemo<Marker[]>(
    () =>
      markers.map((m) => ({
        id: m.code,
        location: [m.lat, m.lng],
        size: m.code === selectedCode ? Math.min(0.16, m.size + 0.035) : m.size,
        color: TONE_RGB[m.tone] ?? TONE_RGB.cobalt,
      })),
    [markers, selectedCode],
  )

  const cobeArcs = useMemo<Arc[]>(
    () =>
      markers
        .filter((m) => m.code !== "VN" && m.hits > 0)
        .slice(0, 10)
        .map((m) => ({
          id: `arc-${m.code}`,
          from: [m.lat, m.lng],
          to: VN_HUB,
          color: m.tone === "crimson" ? TONE_RGB.crimson : [0.22, 0.45, 0.92],
        })),
    [markers],
  )

  const markersRef = useRef(cobeMarkers)
  const arcsRef = useRef(cobeArcs)
  useEffect(() => {
    markersRef.current = cobeMarkers
    arcsRef.current = cobeArcs
  }, [cobeMarkers, cobeArcs])

  useEffect(() => {
    if (focusCoords) {
      targetRef.current = locationToAngles(focusCoords[0], focusCoords[1])
      dragOffsetRef.current = 0
    } else {
      targetRef.current = null
    }
  }, [focusCoords])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    let width = Math.max(260, Math.min(430, container.clientWidth || 360))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false

    let rafId = 0
    let disposed = false

    const mountGlobe = (size: number) => {
      globeRef.current?.destroy()
      globeRef.current = null
      try {
        globeRef.current = createGlobe(canvas, {
          devicePixelRatio: dpr,
          width: size * dpr,
          height: size * dpr,
          phi: currentPhiRef.current,
          theta: currentThetaRef.current,
          dark: 0,
          diffuse: 1.15,
          mapSamples: 18000,
          mapBrightness: 3.4,
          mapBaseBrightness: 0.02,
          baseColor: [0.985, 0.992, 1.0],
          markerColor: TONE_RGB.cobalt,
          glowColor: [0.92, 0.955, 1.0],
          scale: 1.04,
          markerElevation: 0.03,
          arcColor: [0.22, 0.45, 0.92],
          arcWidth: 0.55,
          arcHeight: 0.26,
          markers: markersRef.current,
          arcs: arcsRef.current,
        })
      } catch {
        setWebglFailed(true)
      }
    }

    mountGlobe(width)

    const onResize = () => {
      if (!container || disposed) return
      const nextWidth = Math.max(260, Math.min(430, container.clientWidth || 360))
      if (Math.abs(nextWidth - width) >= 16) {
        width = nextWidth
        mountGlobe(width)
      }
    }
    window.addEventListener("resize", onResize)

    const animate = () => {
      if (disposed) return
      const globe = globeRef.current
      if (globe) {
        if (targetRef.current) {
          const [tPhi, tTheta] = targetRef.current
          // True positive Euclidean modulo so focus stays accurate past 2π revolutions or leftward drag
          const TAU = Math.PI * 2
          const distPositive = (((tPhi - currentPhiRef.current) % TAU) + TAU) % TAU
          const distNegative = TAU - distPositive
          if (distPositive < distNegative) {
            currentPhiRef.current += distPositive * 0.085
          } else {
            currentPhiRef.current -= distNegative * 0.085
          }
          currentThetaRef.current = currentThetaRef.current * 0.915 + tTheta * 0.085
        } else if (pointerDownXRef.current === null && !reducedMotion) {
          currentPhiRef.current += 0.0022
        }

        globe.update({
          phi: currentPhiRef.current + dragOffsetRef.current,
          theta: currentThetaRef.current,
          markers: markersRef.current,
          arcs: arcsRef.current,
        })
      }
      rafId = requestAnimationFrame(animate)
    }

    rafId = requestAnimationFrame(animate)

    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      window.removeEventListener("resize", onResize)
      globeRef.current?.destroy()
      globeRef.current = null
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className="relative w-full flex flex-col items-center justify-center select-none"
    >
      {/* Luminous Cloudflare-style ambient halo behind the white dotted sphere */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-4 rounded-full"
        style={{
          background:
            "radial-gradient(circle at 50% 48%, rgba(30,86,217,0.08) 0%, rgba(191,219,254,0.16) 44%, rgba(255,255,255,0) 72%)",
        }}
      />

      {webglFailed ? (
        <div className="relative w-[300px] h-[300px] rounded-full border border-[#CBD5E1] bg-gradient-to-br from-white via-[#F8FAFC] to-[#EFF4FF] grid place-items-center shadow-inner">
          <svg viewBox="0 0 240 240" className="w-60 h-60" role="img" aria-label="Bản đồ cầu truy cập toàn cầu">
            <circle cx="120" cy="120" r="98" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1" />
            <ellipse cx="120" cy="120" rx="98" ry="38" fill="none" stroke="#E2E8F0" strokeDasharray="3 4" />
            <ellipse cx="120" cy="120" rx="48" ry="98" fill="none" stroke="#E2E8F0" strokeDasharray="3 4" />
            <circle cx="144" cy="108" r="7" fill="#1E56D9" />
            <circle cx="144" cy="108" r="14" fill="#1E56D9" fillOpacity="0.18" />
          </svg>
        </div>
      ) : (
        <div className="relative w-full max-w-[380px] aspect-square flex items-center justify-center">
          <canvas
            ref={canvasRef}
            aria-label="Quả cầu 3D hiển thị vị trí truy cập toàn cầu theo thời gian thực"
            onPointerDown={(e) => {
              pointerDownXRef.current = e.clientX
              targetRef.current = null
              setDragging(true)
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (pointerDownXRef.current !== null) {
                const delta = e.clientX - pointerDownXRef.current
                dragOffsetRef.current = delta / 140
              }
            }}
            onPointerUp={(e) => {
              if (pointerDownXRef.current !== null) {
                currentPhiRef.current += dragOffsetRef.current
                dragOffsetRef.current = 0
                pointerDownXRef.current = null
                setDragging(false)
                e.currentTarget.releasePointerCapture(e.pointerId)
              }
            }}
            onPointerCancel={() => {
              pointerDownXRef.current = null
              dragOffsetRef.current = 0
              setDragging(false)
            }}
            className={`w-full h-full touch-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
            style={{
              filter: "drop-shadow(0 18px 34px rgba(15, 23, 42, 0.08))",
            }}
          />
        </div>
      )}

      {/* Interactive Micro Legend + Quick Reset to Vietnam */}
      <div className="mt-1 flex flex-wrap items-center justify-center gap-3 text-[11px] text-[#475569]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#1E56D9] ring-2 ring-[#1E56D9]/20" />
          Lưu lượng hợp lệ
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#0E856F] ring-2 ring-[#0E856F]/20" />
          Đang online live
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] ring-2 ring-[#DC2626]/20" />
          Bot / Dò quét / 429
        </span>
        {selectedCode !== "ALL" && onSelectCountry && (
          <button
            type="button"
            onClick={() => onSelectCountry("ALL")}
            className="text-[#1E56D9] font-semibold hover:underline"
          >
            Xem toàn cầu
          </button>
        )}
      </div>

      {/* WCAG Screen-Reader Data Table Twin */}
      <table className="sr-only">
        <caption>Phân bổ địa lý lưu lượng truy cập theo quốc gia</caption>
        <thead>
          <tr>
            <th>Quốc gia</th>
            <th>Điểm truy cập</th>
            <th>Số lượt</th>
            <th>Đang online</th>
            <th>Bot / Chặn</th>
          </tr>
        </thead>
        <tbody>
          {markers.map((m) => (
            <tr key={m.code}>
              <td>{m.name}</td>
              <td>{m.cityLabel}</td>
              <td>{m.hits}</td>
              <td>{m.onlineCount}</td>
              <td>{m.botHits}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
