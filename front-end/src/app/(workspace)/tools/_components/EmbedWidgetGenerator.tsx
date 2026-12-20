"use client"

import { useState } from "react"
import { Check, Copy } from "lucide-react"

const WIDTH_PRESETS = [
  { id: "standard", label: "380 × 196", width: 380, height: 196 },
  { id: "wide", label: "460 × 196", width: 460, height: 196 },
] as const

export function EmbedWidgetGenerator({
  siteUrl,
  quickSymbols,
  universeCount,
  asOfLabel,
}: {
  siteUrl: string
  quickSymbols: string[]
  universeCount: number
  asOfLabel: string
}) {
  const fallbackSym = quickSymbols[0] || ""
  const [symbol, setSymbol] = useState(fallbackSym)
  const [presetId, setPresetId] = useState<"standard" | "wide">("standard")
  const [widgetTheme, setWidgetTheme] = useState<"dark" | "light">("dark")
  const [copied, setCopied] = useState(false)

  const clean =
    symbol
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 5) || fallbackSym
  const dims = WIDTH_PRESETS.find((p) => p.id === presetId) ?? WIDTH_PRESETS[0]
  const themeQuery = widgetTheme === "light" ? "?theme=light" : "?theme=dark"
  const embedSrc = `${siteUrl}/embed/stock/${encodeURIComponent(clean)}${themeQuery}`
  const snippet = [
    `<iframe`,
    `  src="${embedSrc}"`,
    `  width="${dims.width}"`,
    `  height="${dims.height}"`,
    `  style="border:0;border-radius:10px;overflow:hidden;"`,
    `  loading="lazy"`,
    `  title="Thẻ giá cổ phiếu ${clean} — AIInvest"`,
    `></iframe>`,
  ].join("\n")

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
      className="grid grid-cols-1 lg:grid-cols-[480px_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-line"
    >
      {/* Left: Live DB Quick-Pick + Theme/Size Controls + Centered Preview Stage */}
      <div className="p-5 lg:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="embed-generator-heading" className="text-[15px] font-semibold text-ink">
              Thẻ giá cổ phiếu nhúng trực tiếp (Widget)
            </h2>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-secondary">
              Tự đồng bộ giá, P/E, P/B, ROE và điểm 7-Factor theo phiên cho Blog, Substack hoặc Notion.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {quickSymbols.map((sym) => {
            const active = clean === sym
            return (
              <button
                key={sym}
                type="button"
                onClick={() => setSymbol(sym)}
                className={`h-7.5 rounded-[5px] border px-2 font-mono text-[11.5px] font-semibold transition-colors ${
                  active
                    ? "border-ink bg-raised text-ink"
                    : "border-line bg-paper/50 text-secondary hover:border-line-strong hover:text-ink"
                }`}
              >
                {sym}
              </button>
            )
          })}
          <input
            aria-label="Nhập mã cổ phiếu HOSE"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            maxLength={5}
            placeholder="Mã CP"
            className="h-7.5 w-20 rounded-[5px] border border-line-strong bg-paper px-2 font-mono text-[12px] font-semibold text-ink outline-none focus:border-mineral"
          />
        </div>

        {/* Live Iframe Preview Stage */}
        <div className="rounded-[8px] border border-line bg-paper/45 p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <span className="font-mono text-muted">
              Xem trước trực tiếp · {clean || "HOSE"}
            </span>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-[5px] border border-line bg-surface p-0.5">
                <button
                  type="button"
                  onClick={() => setWidgetTheme("dark")}
                  className={`rounded-[4px] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    widgetTheme === "dark"
                      ? "bg-raised text-ink font-semibold"
                      : "text-secondary hover:text-ink"
                  }`}
                >
                  Nền tối
                </button>
                <button
                  type="button"
                  onClick={() => setWidgetTheme("light")}
                  className={`rounded-[4px] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    widgetTheme === "light"
                      ? "bg-raised text-ink font-semibold"
                      : "text-secondary hover:text-ink"
                  }`}
                >
                  Nền sáng
                </button>
              </div>
              <div className="inline-flex rounded-[5px] border border-line bg-surface p-0.5">
                {WIDTH_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPresetId(p.id)}
                    className={`rounded-[4px] px-2 py-0.5 font-mono text-[10.5px] transition-colors ${
                      presetId === p.id
                        ? "bg-raised text-ink font-semibold"
                        : "text-secondary hover:text-ink"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex justify-center overflow-x-auto">
            {clean ? (
              <iframe
                key={`${clean}-${widgetTheme}`}
                src={`/embed/stock/${encodeURIComponent(clean)}${themeQuery}`}
                width={dims.width}
                height={dims.height}
                className="max-w-full border-0 rounded-[10px]"
                title={`Xem trước thẻ giá ${clean}`}
              />
            ) : (
              <div className="h-[196px] w-full flex items-center justify-center text-[12.5px] text-secondary">
                Nhập mã cổ phiếu HOSE để xem trước thẻ giá.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right: Clean Wrapped HTML Snippet + Live DB Specs + Platform Embed Guide */}
      <div className="p-5 lg:p-6 flex flex-col justify-between gap-5">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13.5px] font-semibold text-ink">Mã nhúng HTML (iframe)</h3>
              <p className="text-[12px] text-secondary">
                Dán trực tiếp vào trình soạn thảo bài viết, tự co giãn theo độ rộng khung chứa.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Đã sao chép</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sao chép iframe</span>
                </>
              )}
            </button>
          </div>

          <pre className="rounded-[8px] border border-line bg-paper/65 p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2 whitespace-pre-wrap break-all">
            <code>{snippet}</code>
          </pre>
        </div>

        {/* Live DB Specs + Embed Platform Compatibility (balanced right-column density) */}
        <div className="space-y-4">
          <dl className="grid grid-cols-2 sm:grid-cols-4 border border-line rounded-[8px] divide-x divide-y sm:divide-y-0 divide-line bg-paper/30 text-[12px]">
            <div className="px-3.5 py-2.5">
              <dt className="text-[10.5px] uppercase tracking-wider text-muted">Dữ liệu HOSE</dt>
              <dd className="mt-0.5 font-mono font-semibold text-ink tnum">
                {universeCount > 0 ? `${universeCount} mã` : "Đang đồng bộ"}
              </dd>
            </div>
            <div className="px-3.5 py-2.5">
              <dt className="text-[10.5px] uppercase tracking-wider text-muted">Phiên mới nhất</dt>
              <dd className="mt-0.5 font-mono font-semibold text-ink tnum">{asOfLabel}</dd>
            </div>
            <div className="px-3.5 py-2.5">
              <dt className="text-[10.5px] uppercase tracking-wider text-muted">Tần suất</dt>
              <dd className="mt-0.5 font-mono font-semibold text-ink">15 phút / phiên</dd>
            </div>
            <div className="px-3.5 py-2.5">
              <dt className="text-[10.5px] uppercase tracking-wider text-muted">Xác thực</dt>
              <dd className="mt-0.5 font-medium text-gain">Miễn phí · Mở</dd>
            </div>
          </dl>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
            <div className="border-l-2 border-line-strong pl-3 py-0.5">
              <div className="font-medium text-ink">WordPress / Ghost</div>
              <div className="text-secondary">Chọn khối Custom HTML rồi dán trực tiếp mã iframe.</div>
            </div>
            <div className="border-l-2 border-line-strong pl-3 py-0.5">
              <div className="font-medium text-ink">Notion / Coda</div>
              <div className="text-secondary">Gõ <code className="font-mono text-ink">/embed</code> và dán URL <code className="font-mono text-ink">/embed/stock/{clean}</code>.</div>
            </div>
            <div className="border-l-2 border-line-strong pl-3 py-0.5">
              <div className="font-medium text-ink">Web / Blog cá nhân</div>
              <div className="text-secondary">Đổi tham số <code className="font-mono text-ink">?theme=light</code> hoặc <code className="font-mono text-ink">dark</code> theo giao diện web.</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
