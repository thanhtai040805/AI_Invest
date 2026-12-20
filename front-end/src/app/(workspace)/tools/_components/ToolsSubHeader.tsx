import NextLink from "next/link"

export type ToolsTabId = "valuation" | "backtest" | "rankings" | "integrations"

const TABS: Array<{ id: ToolsTabId; label: string; href: string }> = [
  { id: "valuation", label: "Định giá Cổ phiếu", href: "/tools/valuation" },
  { id: "backtest", label: "Mô phỏng 1 Tỷ & Tích sản", href: "/tools/backtest-compare" },
  { id: "rankings", label: "Quét Cơ hội Định giá", href: "/tools/top-factors" },
  { id: "integrations", label: "Tích hợp & Nhúng", href: "/tools/integrations" },
]

export function ToolsSubHeader({
  activeTab,
  metaText,
}: {
  activeTab: ToolsTabId
  metaText?: string
}) {
  return (
    <header className="min-h-[48px] px-5 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-6 gap-y-1 shrink-0">
      <div className="flex items-baseline gap-2.5 py-1.5 min-w-0">
        <h1 className="text-[15px] font-semibold tracking-tight text-ink whitespace-nowrap">
          Công cụ Định giá HOSE
        </h1>
        {metaText && (
          <span className="hidden lg:inline font-mono text-[11.5px] text-muted tnum whitespace-nowrap truncate">
            {metaText}
          </span>
        )}
      </div>

      <nav
        aria-label="Phân hệ công cụ định giá"
        className="flex items-center gap-5 sm:gap-6 h-12 overflow-x-auto no-scrollbar shrink-0"
      >
        {TABS.map((tab) => {
          const active = tab.id === activeTab
          return (
            <NextLink
              key={tab.id}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`relative h-full inline-flex items-center text-[12.5px] whitespace-nowrap transition-colors ${
                active
                  ? "font-semibold text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-ink"
                  : "font-medium text-muted hover:text-ink"
              }`}
            >
              {tab.label}
            </NextLink>
          )
        })}
      </nav>
    </header>
  )
}
