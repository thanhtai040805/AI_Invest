"use client"

import { useState } from "react"
import NextLink from "next/link"
import { ArrowUpRight, Calculator, Check, MessageSquareText, Share2 } from "lucide-react"
import { Link } from "@/lib/router"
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
      // Ignore clipboard errors
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {authed ? (
        <Link
          to={`/research-chat?ticker=${encodeURIComponent(symbol)}`}
          className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold whitespace-nowrap"
        >
          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Hỏi AI BCTC</span>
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
          className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold whitespace-nowrap"
        >
          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Hỏi AI BCTC</span>
        </button>
      )}

      <NextLink
        href={`/tools/valuation?symbol=${encodeURIComponent(symbol)}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors whitespace-nowrap"
      >
        <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Định giá</span>
      </NextLink>

      {authed ? (
        <Link
          to={`/trade?symbol=${encodeURIComponent(symbol)}`}
          className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors whitespace-nowrap"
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
          className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors whitespace-nowrap"
        >
          <span>Đặt lệnh 1 tỷ</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      <button
        type="button"
        onClick={() => void handleCopyShare()}
        aria-label="Sao chép đường dẫn hồ sơ cổ phiếu"
        className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-secondary hover:border-line-strong hover:text-ink transition-colors whitespace-nowrap"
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
    </div>
  )
}
