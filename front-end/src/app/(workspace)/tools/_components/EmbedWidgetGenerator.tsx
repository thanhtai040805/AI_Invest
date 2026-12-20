"use client"

import { useState } from "react"
import { Check, Code2, Copy } from "lucide-react"

const SAMPLE_SYMBOLS = ["FPT", "HPG", "VCB", "PTB", "MBB", "MWG", "SSI"] as const

export function EmbedWidgetGenerator({ siteUrl }: { siteUrl: string }) {
  const [symbol, setSymbol] = useState("FPT")
  const [copied, setCopied] = useState(false)

  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5) || "FPT"
  const embedSrc = `${siteUrl}/embed/stock/${encodeURIComponent(clean)}`
  const snippet = `<iframe src="${embedSrc}" width="380" height="196" style="border:0;border-radius:12px;overflow:hidden;" loading="lazy" title="Thẻ giá cổ phiếu ${clean} — AIInvest"></iframe>`

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Ignore clipboard errors
    }
  }

  return (
    <section
      aria-labelledby="embed-generator-heading"
      className="rounded-[12px] border border-line bg-surface p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-mineral">
            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Widget Nhúng Miễn phí cho Blog / Substack / Website</span>
          </div>
          <h2 id="embed-generator-heading" className="mt-1 text-[16px] font-semibold text-ink">
            Nhúng thẻ giá &amp; điểm 7-Factor cổ phiếu HOSE
          </h2>
          <p className="mt-0.5 text-[13px] text-secondary">
            Chọn bất kỳ mã HOSE nào, xem trước trực tiếp và dán đoạn mã HTML vào bài viết của bạn.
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
                  ? "border-mineral bg-mineral/15 text-mineral"
                  : "border-line bg-paper text-secondary hover:text-ink"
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
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[390px_minmax(0,1fr)] items-start">
        <div className="overflow-hidden rounded-[12px] border border-line bg-paper p-2">
          <iframe
            src={`/embed/stock/${encodeURIComponent(clean)}`}
            width="100%"
            height="196"
            className="w-full border-0 rounded-[10px]"
            title={`Xem trước thẻ giá ${clean}`}
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-secondary">Mã nhúng HTML (iframe)</span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line-strong bg-paper px-3 text-[12px] font-medium text-ink hover:bg-soft transition-colors"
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
          <pre className="overflow-x-auto rounded-[8px] border border-line bg-paper p-3 font-mono text-[11.5px] leading-relaxed text-ink-2">
            <code>{snippet}</code>
          </pre>
          <p className="text-[12px] text-muted">
            Thẻ tự động cập nhật giá EOD/Live, P/E, P/B, ROE và điểm 7-Factor theo từng phiên HOSE, không cần API key.
          </p>
        </div>
      </div>
    </section>
  )
}
