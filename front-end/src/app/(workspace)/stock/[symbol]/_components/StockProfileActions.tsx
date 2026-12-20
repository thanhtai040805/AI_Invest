"use client"

import { useState } from "react"
import {
  ArrowUpRight,
  BarChart3,
  Check,
  FileText,
  MessageSquareText,
  Share2,
} from "lucide-react"
import { Link, openStockModal } from "@/lib/router"
import { useAuth } from "@/lib/auth"
import { openSoftAuthModal } from "@/components/SoftAuthModal"

export function StockProfileActions({ symbol, companyName }: { symbol: string; companyName: string }) {
  const { authed } = useAuth()
  const [copied, setCopied] = useState(false)

  const handleCopyShare = async () => {
    try {
      const url = typeof window !== "undefined" ? window.location.href : ""
      if (!url) return
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Ignore clipboard permission errors
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {authed ? (
        <Link
          to={`/research-chat?ticker=${encodeURIComponent(symbol)}`}
          className="btn-primary-tone inline-flex h-9 items-center gap-1.5 rounded-[7px] px-3.5 text-[12.5px] font-semibold whitespace-nowrap"
        >
          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Hỏi AI BCTC {symbol}</span>
        </Link>
      ) : (
        <button
          type="button"
          onClick={() =>
            openSoftAuthModal({
              title: `Hỏi AI Research phân tích sâu BCTC ${symbol}`,
              description: `Tạo tài khoản miễn phí để nhận 750.000 token AI/tháng hỏi đáp trực tiếp trên báo cáo tài chính ${companyName} (${symbol}) có trích dẫn nguồn.`,
              nextPath: `/research-chat?ticker=${encodeURIComponent(symbol)}`,
            })
          }
          className="btn-primary-tone inline-flex h-9 items-center gap-1.5 rounded-[7px] px-3.5 text-[12.5px] font-semibold whitespace-nowrap"
        >
          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Hỏi AI BCTC {symbol}</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => openStockModal(symbol)}
        className="inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-soft transition-colors whitespace-nowrap"
      >
        <BarChart3 className="h-3.5 w-3.5 text-mineral" aria-hidden="true" />
        <span>Biểu đồ kỹ thuật</span>
      </button>

      {authed ? (
        <Link
          to={`/trade?symbol=${encodeURIComponent(symbol)}`}
          className="inline-flex h-9 items-center gap-1 rounded-[7px] border border-line bg-paper px-3 text-[12.5px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors whitespace-nowrap"
        >
          <span>Đặt lệnh 1 tỷ</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ) : (
        <button
          type="button"
          onClick={() =>
            openSoftAuthModal({
              title: `Thực hành đặt lệnh ${symbol} với vốn giả lập 1 tỷ ₫`,
              description: `Mở tài khoản miễn phí để giao dịch mô phỏng ${symbol} theo giá HOSE thực tế và so kè hiệu suất với Quỹ 12 AI Agents.`,
              nextPath: `/trade?symbol=${encodeURIComponent(symbol)}`,
            })
          }
          className="inline-flex h-9 items-center gap-1 rounded-[7px] border border-line bg-paper px-3 text-[12.5px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors whitespace-nowrap"
        >
          <span>Đặt lệnh 1 tỷ</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      <button
        type="button"
        onClick={() => void handleCopyShare()}
        aria-label="Sao chép đường dẫn hồ sơ cổ phiếu"
        className="inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-2.5 text-[12px] font-medium text-secondary hover:border-line-strong hover:text-ink transition-colors whitespace-nowrap"
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
            <span className="text-gain">Đã chép</span>
          </>
        ) : (
          <>
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Chia sẻ</span>
          </>
        )}
      </button>

      <a
        href={`/stock/${encodeURIComponent(symbol)}/md`}
        title="Xem bản Markdown chuẩn hóa cho AI Agents & LLM"
        className="inline-flex h-9 items-center gap-1 rounded-[7px] border border-line bg-surface px-2.5 font-mono text-[11.5px] text-secondary hover:border-line-strong hover:text-ink transition-colors whitespace-nowrap"
      >
        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
        <span>.md</span>
      </a>
    </div>
  )
}
