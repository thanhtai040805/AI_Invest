import { useEffect, useRef, useState, type ReactNode } from "react"

// ── Number formatting ──────────────────────────────────────────
export const metricTone: Record<string, string> = { gain: "text-gain", loss: "text-loss", warning: "text-warning", teal: "text-teal", mineral: "text-mineral", neutral: "text-ink" }
export const fmt = (n: number) => n.toLocaleString("vi-VN")
export const fmtPct = (n: number) => `${n >= 0 ? "+" : ""}${n.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`

// ── Button ─────────────────────────────────────────────────────
type BtnVariant = "primary" | "secondary" | "ghost" | "quiet"
type BtnSize = "sm" | "md"
export function Button({
  children, onClick, variant = "secondary", size = "md", className = "", type = "button", disabled,
}: {
  children: ReactNode; onClick?: () => void; variant?: BtnVariant; size?: BtnSize; className?: string
  type?: "button" | "submit"; disabled?: boolean
}) {
  const sizes: Record<BtnSize, string> = {
    sm: "h-8 px-3 text-[12.5px]",
    md: "h-9 px-3.5 text-[13px]",
  }
  const base = `inline-flex items-center justify-center gap-1.5 rounded-[7px] font-medium transition-[background-color,border-color,color,transform,opacity] duration-[120ms] ease-out active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral ${sizes[size]}`
  const styles: Record<BtnVariant, string> = {
    primary: "bg-ink text-paper hover:bg-[#0d1310]",
    secondary: "bg-surface text-ink border border-line-strong hover:border-ink/40 hover:bg-soft",
    ghost: "text-secondary hover:text-ink hover:bg-soft",
    quiet: "text-mineral hover:bg-mineral/8",
  }
  return (
    <button type={type} disabled={disabled} onClick={onClick} className={`${base} ${styles[variant]} ${className}`}>
      {children}
    </button>
  )
}

// ── Panel / Card ───────────────────────────────────────────────
export function Panel({ children, className = "", flush }: { children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`double-bezel rounded-[10px] ${flush ? "" : "p-5"} ${className}`}>
      {children}
    </section>
  )
}

export function PanelHead({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between mb-4">
      <div>
        <h3 className="text-[15px] font-semibold text-ink tracking-tight">{title}</h3>
        {sub && <p className="text-[12px] text-muted mt-0.5">{sub}</p>}
      </div>
      {action}
    </div>
  )
}

// ── Percent / Price ────────────────────────────────────────────
export function PercentChange({ value, className = "", arrow = true }: { value: number; className?: string; arrow?: boolean }) {
  const pos = value > 0, neg = value < 0
  const color = pos ? "text-gain" : neg ? "text-loss" : "text-neutral"
  return (
    <span className={`tnum font-mono ${color} ${className}`}>
      {arrow && (pos ? "▲ " : neg ? "▼ " : "· ")}
      {fmtPct(value)}
    </span>
  )
}

export function PriceCell({ value, className = "" }: { value: number; className?: string }) {
  return <span className={`tnum font-mono text-ink ${className}`}>{fmt(value)}</span>
}

// ── Labels / badges ────────────────────────────────────────────
export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  const map: Record<string, string> = {
    neutral: "bg-soft text-secondary border-line",
    mineral: "bg-mineral/10 text-mineral border-mineral/25",
    teal: "bg-teal/10 text-teal border-teal/25",
    gold: "bg-gold/12 text-gold border-gold/30",
    gain: "bg-gain/10 text-gain border-gain/25",
    loss: "bg-loss/10 text-loss border-loss/25",
    warning: "bg-warning/12 text-warning border-warning/30",
  }
  return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium px-2.5 h-[22px] rounded-full border ${map[tone]}`}>{children}</span>
}

export function RiskLabel({ risk }: { risk: string }) {
  const labels: Record<string, string> = { Low: "Thấp", Moderate: "Trung bình", Elevated: "Cao", High: "Rất cao", Unknown: "Chưa có dữ liệu" }
  const tone = risk === "Low" ? "teal" : risk === "Moderate" ? "gold" : risk === "Elevated" ? "warning" : risk === "High" ? "loss" : "neutral"
  const dots = risk === "Low" ? 1 : risk === "Moderate" ? 2 : risk === "Elevated" ? 3 : risk === "High" ? 4 : 0
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-secondary">
      <span className="flex gap-0.5" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`w-1 h-3 rounded-full ${i < dots ? (tone === "teal" ? "bg-teal" : tone === "gold" ? "bg-gold" : tone === "warning" ? "bg-warning" : "bg-loss") : "bg-line-strong"}`} />
        ))}
      </span>
      {labels[risk] ?? risk}
    </span>
  )
}

export function Conviction({ level }: { level: "Strong" | "Moderate" | "Weak" | "Conflicting" }) {
  const tone = level === "Strong" ? "teal" : level === "Moderate" ? "gold" : level === "Weak" ? "neutral" : "warning"
  return <Pill tone={tone}>{level}</Pill>
}

// ── Sparkline ──────────────────────────────────────────────────
export function Sparkline({ data, up, width = 68, height = 22 }: { data: number[]; up?: boolean; width?: number; height?: number }) {
  if (!data || data.length === 0) return null
  const validData = data.filter((v) => Number.isFinite(v))
  if (validData.length === 0) return null

  const min = Math.min(...validData), max = Math.max(...validData)
  const range = max - min || 1
  const rising = up ?? (validData.length > 1 ? validData[validData.length - 1] >= validData[0] : true)
  const color = rising ? "var(--color-gain)" : "var(--color-loss)"

  if (validData.length === 1) {
    const y = height / 2
    return (
      <svg width={width} height={height} className="overflow-visible" aria-hidden>
        <circle cx={width / 2} cy={y} r="1.7" fill="var(--color-muted)" />
      </svg>
    )
  }

  const denom = Math.max(validData.length - 1, 1)
  const pts = validData.map((v, i) => {
    const x = (i / denom) * width
    const y = height - ((v - min) / range) * (height - 3) - 1.5
    return `${Number.isFinite(x) ? x : 0},${Number.isFinite(y) ? y : height / 2}`
  }).join(" ")

  return (
    <svg width={width} height={height} className="overflow-visible" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

// ── Readable market chart ──────────────────────────────────────
export function MarketLineChart({ series, height = 220, xLabels }: { series: { label: string; data: number[]; color: string; dashed?: boolean }[]; height?: number; xLabels?: [string, string, string] }) {
  const validSeries = series.map((s) => ({
    ...s,
    data: (s.data || []).filter((v) => Number.isFinite(v)),
  }))
  const values = validSeries.flatMap((item) => item.data)
  const min = values.length > 0 ? Math.min(...values) : 0
  const max = values.length > 0 ? Math.max(...values) : 100
  const range = max - min || 1
  const len = Math.max(0, ...validSeries.map((s) => s.data.length))

  const yAt = (v: number) => {
    if (!Number.isFinite(v)) return 25
    return 46 - ((v - min) / range) * 40
  }

  const path = (data: number[]) => {
    if (!data || data.length === 0) return ""
    if (data.length === 1) return ""
    const denom = Math.max(data.length - 1, 1)
    return data
      .map((v, i) => {
        const x = (i / denom) * 100
        const y = yAt(v)
        return `${Number.isFinite(x) ? x : 0},${Number.isFinite(y) ? y : 25}`
      })
      .join(" ")
  }

  const ref = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const axisLabels = xLabels ?? ["Đầu chuỗi", "Giữa chuỗi", "Cuối chuỗi"]

  const onMove = (e: React.PointerEvent) => {
    if (len <= 1) return
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width) return
    const ratio = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1)
    setHover(Math.round(ratio * (len - 1)))
  }

  const denom = Math.max(len - 1, 1)
  const xPct = hover === null || len <= 1 ? 0 : Math.min(100, Math.max(0, (hover / denom) * 100))

  return (
    <div className="relative select-none" style={{ height }} ref={ref} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <div className="absolute inset-x-0 top-[13%] border-t border-dashed border-line" />
      <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-line" />
      <div className="absolute inset-x-0 bottom-[13%] border-t border-dashed border-line" />
      <svg viewBox="0 0 100 50" preserveAspectRatio="none" className="relative w-full h-full overflow-visible" aria-label="Biểu đồ biến động thị trường" role="img">
        {hover !== null && len > 1 && Number.isFinite(xPct) && (
          <line x1={xPct} x2={xPct} y1="2" y2="48" stroke="var(--color-mineral)" strokeWidth="0.5" strokeDasharray="1.5 1.5" vectorEffect="non-scaling-stroke" />
        )}
        {validSeries.map((item) => {
          const pts = path(item.data)
          return pts ? (
            <polyline key={item.label} points={pts} fill="none" stroke={item.color} strokeWidth="0.72" strokeDasharray={item.dashed ? "2 1.5" : undefined} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ) : null
        })}
        {hover !== null && len > 1 && Number.isFinite(xPct) && validSeries.map((item) => {
          const idx = Math.min(hover, item.data.length - 1)
          const v = item.data[idx]
          if (!Number.isFinite(v)) return null
          const cy = yAt(v)
          if (!Number.isFinite(cy)) return null
          return <circle key={item.label} cx={xPct} cy={cy} r="1.4" fill="var(--color-surface)" stroke={item.color} strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
        })}
      </svg>
      {hover !== null && len > 1 && Number.isFinite(xPct) && (
        <div className="pointer-events-none absolute top-1 z-10 rounded-[7px] border border-line bg-surface px-2.5 py-1.5 shadow-[0_8px_24px_rgba(24,32,29,.12)]" style={{ left: `${xPct}%`, transform: `translateX(${xPct > 60 ? "-108%" : "8px"})` }}>
          {validSeries.map((item) => {
            const idx = Math.min(hover, item.data.length - 1)
            const v = item.data[idx]
            return (
              <div key={item.label} className="flex items-center gap-2 text-[11px] leading-tight">
                <span className="h-0.5 w-3 rounded-full" style={{ background: item.color }} />
                <span className="text-secondary">{item.label}</span>
                <span className="ml-auto tnum font-mono font-medium text-ink">{Number.isFinite(v) ? fmt(Math.round(v)) : "—"}</span>
              </div>
            )
          })}
        </div>
      )}
      {len > 1 ? <div className="absolute inset-x-0 bottom-0 flex justify-between pt-2 text-[10px] font-mono text-muted">{axisLabels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div> : <div className="absolute inset-x-0 bottom-0 pt-2 text-center text-[10px] text-muted">{len === 1 ? "Chưa đủ điểm để vẽ xu hướng" : "Chưa có dữ liệu chuỗi"}</div>}
    </div>
  )
}

// ── Bars ───────────────────────────────────────────────────────
export function FactorBar({ label, value, tone = "mineral" }: { label: string; value: number; tone?: string }) {
  const color = tone === "teal" ? "bg-teal" : tone === "gold" ? "bg-gold" : "bg-mineral"
  const ratio = Math.max(0, Math.min(1, value / 100))
  return (
    <div className="flex items-center gap-3">
      <span className="text-[12px] text-secondary w-24 shrink-0">{label}</span>
      <div className="flex-1 h-1.5 bg-soft rounded-full overflow-hidden">
        <div
          className={`h-full w-full ${color} rounded-full origin-left transition-transform duration-[220ms] ease-[var(--ease-out-expo)]`}
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
      <span className="tnum font-mono text-[12px] text-ink w-8 text-right">{value}</span>
    </div>
  )
}

// ── Market Signal Rail (signature) ─────────────────────────────
export function MetricStrip({ items }: { items: { label: string; value: ReactNode; sub?: ReactNode }[] }) {
  const columns = items.length === 3 ? "md:grid-cols-3" : "md:grid-cols-4"
  return (
    <div className={`grid grid-cols-2 ${columns} divide-x divide-line border border-line rounded-[10px] bg-surface overflow-hidden`}>
      {items.map((it) => (
        <div key={it.label} className="px-5 py-4">
          <div className="text-[11px] font-medium tracking-wide text-muted uppercase">{it.label}</div>
          <div className="text-[22px] font-semibold text-ink tnum font-mono mt-1 leading-none">{it.value}</div>
          {it.sub && <div className="text-[12px] mt-1.5">{it.sub}</div>}
        </div>
      ))}
    </div>
  )
}

// ── Reasoning block (universal AI pattern) ─────────────────────
export function ReasoningBlock({ data }: { data: Record<string, string> }) {
  const order: { key: string; label: string }[] = [
    { key: "observation", label: "Observation" },
    { key: "change", label: "Change" },
    { key: "evidence", label: "Evidence" },
    { key: "interpretation", label: "Interpretation" },
    { key: "risk", label: "Risk" },
    { key: "invalidation", label: "Invalidation" },
  ]
  return (
    <div className="divide-y divide-line">
      {order.filter((o) => data[o.key]).map((o) => (
        <div key={o.key} className="py-3.5 grid grid-cols-[110px_1fr] gap-4 first:pt-0">
          <span className="text-[11px] font-semibold tracking-[0.1em] uppercase text-muted pt-0.5">{o.label}</span>
          <p className="text-[13.5px] text-secondary leading-relaxed">{data[o.key]}</p>
        </div>
      ))}
    </div>
  )
}

// ── Section heading ────────────────────────────────────────────
export function SectionEyebrow({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-muted mb-3">{children}</div>
}

// ── Empty state ────────────────────────────────────────────────
export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-16 px-6">
      <div className="w-11 h-11 rounded-full border border-line-strong grid place-items-center mb-4 text-muted">◇</div>
      <h4 className="text-[15px] font-semibold text-ink">{title}</h4>
      <p className="text-[13px] text-muted mt-1.5 max-w-sm leading-relaxed">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

// ── Tabs ───────────────────────────────────────────────────────
export function Tabs({ tabs, active, onChange }: { tabs: string[]; active: string; onChange: (t: string) => void }) {
  const listRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const list = listRef.current
    const bar = indicatorRef.current
    if (!list || !bar) return
    const sync = () => {
      const selected = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      if (!selected) {
        bar.style.opacity = "0"
        return
      }
      const left = selected.offsetLeft + 8
      const width = Math.max(12, selected.offsetWidth - 16)
      bar.style.width = `${width}px`
      bar.style.transform = `translate3d(${left}px, 0, 0)`
      bar.style.opacity = "1"
    }
    sync()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(sync)
    ro.observe(list)
    return () => ro.disconnect()
  }, [active, tabs])

  return (
    <div ref={listRef} className="relative flex items-center gap-0.5 border-b border-line -mx-0.5" role="tablist">
      {tabs.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={active === t}
          onClick={() => onChange(t)}
          className={`relative px-3 h-9 text-[13px] font-medium transition-colors duration-[120ms] whitespace-nowrap ${
            active === t ? "text-ink" : "text-muted hover:text-secondary"
          }`}
        >
          {t}
        </button>
      ))}
      <span
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 -bottom-px h-[2px] rounded-full bg-ink opacity-0 transition-[transform,width,opacity] duration-[160ms] ease-[var(--ease-out-expo)]"
      />
    </div>
  )
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  className = "",
  ariaLabel = "Chế độ hiển thị",
}: {
  options: readonly { value: NoInfer<T>; label: ReactNode }[]
  value: T
  onChange: (value: T) => void
  className?: string
  ariaLabel?: string
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const list = listRef.current
    const pill = pillRef.current
    if (!list || !pill) return
    const sync = () => {
      const selected = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      if (!selected) {
        pill.style.opacity = "0"
        return
      }
      pill.style.width = `${selected.offsetWidth}px`
      pill.style.transform = `translate3d(${selected.offsetLeft}px, 0, 0)`
      pill.style.opacity = "1"
    }
    sync()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(sync)
    ro.observe(list)
    return () => ro.disconnect()
  }, [value, options])

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex h-8 items-center rounded-[7px] border border-line bg-soft/85 p-0.5 ${className}`}
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-[5px] bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(24,32,29,0.09)] opacity-0 transition-[transform,width,opacity] duration-[160ms] ease-[var(--ease-out-expo)]"
      />
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 inline-flex h-[26px] items-center gap-1 rounded-[5px] px-2.5 text-[12px] font-medium whitespace-nowrap transition-[color,transform] duration-[140ms] ease-out active:scale-[0.98] ${
              active
                ? "text-ink"
                : "text-secondary hover:text-ink"
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

// ── Custom Select Dropdown ─────────────────────────────────────
export interface SelectOption {
  value: string
  label: string
  group?: string
  meta?: string
}

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = "Chọn…",
  ariaLabel,
  className = "",
  align = "left",
}: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  ariaLabel?: string
  className?: string
  align?: "left" | "right"
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("mousedown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("mousedown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
    }
  }, [open])

  const selected = options.find((o) => o.value === value)
  const groups = Array.from(new Set(options.map((o) => o.group || "")))

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-8 w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors ${
          open
            ? "border-ink bg-surface text-ink"
            : "border-line bg-surface text-ink hover:border-line-strong"
        }`}
      >
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <svg
          viewBox="0 0 12 12"
          className={`h-3 w-3 shrink-0 text-muted transition-transform ${open ? "rotate-180 text-ink" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden
        >
          <path d="M2.5 4.5L6 8l3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`popover-enter absolute top-full mt-1 z-20 min-w-full w-max max-w-[260px] max-h-[280px] overflow-y-auto rounded-[8px] border border-line-strong bg-surface py-1 shadow-[0_10px_28px_rgba(24,32,29,0.12)] ${
            align === "right" ? "right-0 origin-top-right" : "left-0 origin-top-left"
          }`}
        >
          {groups.map((grp) => {
            const grpOptions = options.filter((o) => (o.group || "") === grp)
            return (
              <div key={grp || "__default"}>
                {grp && (
                  <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                    {grp}
                  </div>
                )}
                {grpOptions.map((opt) => {
                  const isActive = opt.value === value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onClick={() => {
                        onChange(opt.value)
                        setOpen(false)
                      }}
                      className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[12px] transition-colors ${
                        isActive
                          ? "bg-soft font-semibold text-ink"
                          : "text-secondary hover:bg-soft/60 hover:text-ink"
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {opt.meta && <span className="font-mono text-[10.5px] text-muted">{opt.meta}</span>}
                        {isActive && (
                          <span className="font-mono text-[11px] text-teal" aria-hidden>
                            ✓
                          </span>
                        )}
                      </span>
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
