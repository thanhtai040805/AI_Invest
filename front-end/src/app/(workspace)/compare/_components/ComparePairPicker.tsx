"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeftRight } from "lucide-react"

export function ComparePairPicker({
  initialA,
  initialB,
  quickPairs,
}: {
  initialA: string
  initialB: string
  quickPairs: Array<{ slug: string; symbolA: string; symbolB: string }>
}) {
  const router = useRouter()
  const [symA, setSymA] = useState(initialA)
  const [symB, setSymB] = useState(initialB)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const a = symA.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5)
    const b = symB.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5)
    if (a.length >= 3 && b.length >= 3 && a !== b) {
      router.push(`/compare/${encodeURIComponent(`${a}-vs-${b}`)}`)
    }
  }

  return (
    <div className="px-5 py-3 bg-paper/35 border-b border-line flex flex-wrap items-center justify-between gap-3">
      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
        <label htmlFor="compare-sym-a" className="sr-only">
          Mã cổ phiếu thứ nhất
        </label>
        <input
          id="compare-sym-a"
          value={symA}
          onChange={(e) => setSymA(e.target.value.toUpperCase())}
          maxLength={5}
          placeholder="Mã A"
          className="h-8 w-24 rounded-[6px] border border-line-strong bg-surface px-2.5 font-mono text-[12.5px] font-semibold text-ink outline-none focus:border-mineral"
        />
        <button
          type="button"
          onClick={() => {
            setSymA(symB)
            setSymB(symA)
          }}
          title="Đảo vị trí 2 mã"
          aria-label="Đảo vị trí hai mã cổ phiếu"
          className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-line bg-surface text-secondary hover:border-ink hover:text-ink transition-colors"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <label htmlFor="compare-sym-b" className="sr-only">
          Mã cổ phiếu thứ hai
        </label>
        <input
          id="compare-sym-b"
          value={symB}
          onChange={(e) => setSymB(e.target.value.toUpperCase())}
          maxLength={5}
          placeholder="Mã B"
          className="h-8 w-24 rounded-[6px] border border-line-strong bg-surface px-2.5 font-mono text-[12.5px] font-semibold text-ink outline-none focus:border-mineral"
        />
        <button
          type="submit"
          className="btn-primary-tone h-8 rounded-[6px] px-3 text-[12px] font-semibold"
        >
          So sánh
        </button>
      </form>

      {quickPairs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px] text-muted mr-0.5 hidden xl:inline">Cặp nổi bật:</span>
          {quickPairs.slice(0, 6).map((p) => {
            const active =
              (p.symbolA === initialA && p.symbolB === initialB) ||
              (p.symbolA === initialB && p.symbolB === initialA)
            return (
              <button
                key={p.slug}
                type="button"
                onClick={() => router.push(`/compare/${encodeURIComponent(p.slug)}`)}
                className={`h-7.5 rounded-[5px] border px-2 font-mono text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-ink bg-raised text-ink"
                    : "border-transparent bg-surface/70 text-secondary hover:border-line hover:text-ink"
                }`}
              >
                {p.symbolA} vs {p.symbolB}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
