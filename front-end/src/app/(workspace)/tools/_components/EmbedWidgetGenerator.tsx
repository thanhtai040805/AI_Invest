"use client"

import { useState } from "react"
import { Check, Copy } from "lucide-react"

const SAMPLE_SYMBOLS = ["FPT", "HPG", "VCB", "PTB", "MBB", "MWG", "SSI"] as const

const WIDTH_PRESETS = [
  { id: "standard", label: "380 × 196", width: 380, height: 196 },
  { id: "wide", label: "460 × 196", width: 460, height: 196 },
] as const

export function EmbedWidgetGenerator({ siteUrl }: { siteUrl: string }) {
  const [symbol, setSymbol] = useState("FPT")
  const [presetId, setPresetId] = useState<"standard" | "wide">("standard")
  const [copied, setCopied] = useState(false)

  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5) || "FPT"
  const dims = WIDTH_PRESETS.find((p) => p.id === presetId) ?? WIDTH_PRESETS[0]
  const embedSrc = `${siteUrl}/embed/stock/${encodeURIComponent(clean)}`
  const snippet = `<iframe src="${embedSrc}" width="${dims.width}" height="${dims.height}" style="border:0;border-radius:10px;overflow:hidden;" loading="lazy" title="Thẻ giá cổ phiếu ${clean} — AIInvest"></iframe>`

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Ignore clipboard errors in non-secure contexts
    }
  }

  return (
    <section
      aria-labelledby="embed-generator-heading"
      className="grid grid-cols-1 lg:grid-cols-[440px_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-line"
    >
      {/* Left: Selector + Live iframe preview */}
      <div className="p-5 space-y-4">
        <div>
          <h2 id="embed-generator-heading" className="text-[15px] font-semibold text-ink">
            Nhúng thẻ giá cổ phiếu HOSE cho Blog &amp; Substack
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-secondary">
            Chọn mã cổ phiếu để xem trước trực tiếp. Thẻ tự cập nhật giá, P/E, P/B, ROE và điểm 7-Factor theo từng phiên HOSE, không cần API key.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {SAMPLE_SYMBOLS.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => setSymbol(sym)}
              className={`h-7 rounded-[6px] border px-2 font-mono text-[11.5px] font-semibold transition-colors ${
                clean === sym
                  ? "border-ink bg-ink text-surface"
                  : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink"
              }`}
            >
              {sym}
            </button>
          ))}
          <input
            aria-label="Nhập mã cổ phiếu HOSE"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            maxLength={5}
            placeholder="Mã CP"
            className="h-7 w-20 rounded-[6px] border border-line-strong bg-paper px-2 font-mono text-[12px] font-semibold text-ink outline-none focus:border-mineral"
          />
        </div>

        <div className="rounded-[10px] border border-line bg-paper/50 p-3">
          <iframe
            src={`/embed/stock/${encodeURIComponent(clean)}`}
            width="100%"
            height={dims.height}
            className="w-full border-0 rounded-[8px]"
            title={`Xem trước thẻ giá ${clean}`}
          />
        </div>
      </div>

      {/* Right: Snippet + dimension controls + specs */}
      <div className="p-5 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[12.5px] font-semibold text-ink">Mã nhúng HTML (iframe)</span>
              <div className="inline-flex rounded-[6px] border border-line bg-paper p-0.5">
                {WIDTH_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPresetId(p.id)}
                    className={`rounded-[4px] px-2 py-0.5 font-mono text-[11px] transition-colors ${
                      presetId === p.id
                        ? "bg-surface text-ink font-semibold shadow-xs"
                        : "text-secondary hover:text-ink"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-soft transition-colors"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
                  <span className="text-gain">Đã chép mã</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sao chép iframe</span>
                </>
              )}
            </button>
          </div>

          <pre className="overflow-x-auto rounded-[8px] border border-line bg-paper/70 p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2">
            <code>{snippet}</code>
          </pre>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-line pt-4 text-[12px]">
          <div>
            <dt className="text-muted">Phạm vi</dt>
            <dd className="mt-0.5 font-mono font-semibold text-ink">400+ mã HOSE</dd>
          </div>
          <div>
            <dt className="text-muted">Cập nhật</dt>
            <dd className="mt-0.5 font-mono font-semibold text-ink">Theo phiên (15p)</dd>
          </div>
          <div>
            <dt className="text-muted">Tương thích</dt>
            <dd className="mt-0.5 font-medium text-ink">Substack · Ghost · WP</dd>
          </div>
          <div>
            <dt className="text-muted">Chi phí</dt>
            <dd className="mt-0.5 font-medium text-gain">Miễn phí mở</dd>
          </div>
        </dl>
      </div>
    </section>
  )
}
