"use client"

import { useEffect, useRef } from "react"
import { X } from "lucide-react"

interface ArenaRulesModalProps {
  isOpen: boolean
  onClose: () => void
}

const RULE_ITEMS = [
  {
    title: "Vốn gốc 1 tỷ ₫ cố định",
    desc: "Mỗi tài khoản khởi đầu đúng 1.000.000.000 ₫, khớp theo giá HOSE thực và quy tắc thanh toán T+2.5. Hệ thống không hỗ trợ reset tài khoản để giữ nguyên tính xác thực của bảng xếp hạng và huy hiệu Cộng đồng.",
  },
  {
    title: "Lợi nhuận tính đúng theo kỳ (30 ngày / 90 ngày)",
    desc: "Kỳ Toàn kỳ tính từ mốc 1 tỷ ₫. Kỳ 30 ngày và 90 ngày tính bằng (NAV hiện tại − NAV đầu kỳ) / NAV đầu kỳ, giúp nhà đầu tư mới tham gia vẫn đua thứ hạng theo mùa sòng phẳng.",
  },
  {
    title: "Điều kiện đủ chuẩn và 3 tiêu chí xếp hạng",
    desc: "Cần tối thiểu 3 lệnh khớp trong kỳ để vào nhóm Đủ điều kiện (luôn xếp trên nhóm Tân binh). BXH hỗ trợ xếp theo Lợi nhuận %, Hiệu quả rủi ro R/DD = Return / max(3%, |Max DD|), hoặc Ít sụt giảm nhất.",
  },
  {
    title: "So kè 1–1 và Soi danh mục",
    desc: "Mọi tài khoản đều được đưa bất kỳ nhà đầu tư công khai nào lên biểu đồ So kè 1–1 và xem đầy đủ giao dịch của Quỹ mẫu 12 AI Agents miễn phí. Chi tiết tỷ trọng và 8 lệnh gần nhất của cao thủ khác thuộc gói Pro trở lên.",
  },
] as const

const TIER_ROWS = [
  {
    name: "Chuẩn 12 AI Agents",
    tone: "text-mineral",
    cond: "Mốc chuẩn Quỹ mẫu AIInvest vận hành tự động theo luật T+2.5",
  },
  {
    name: "Chinh phục AI",
    tone: "text-gold",
    cond: "Đủ ≥ 3 lệnh trong kỳ, vượt Quỹ AI và tỷ suất kỳ ≥ +10%",
  },
  {
    name: "Vượt Quỹ AI",
    tone: "text-gain",
    cond: "Đủ ≥ 3 lệnh trong kỳ và tỷ suất kỳ cao hơn Quỹ mẫu 12 AI Agents",
  },
  {
    name: "Kỷ luật Vàng",
    tone: "text-ink",
    cond: "Đủ ≥ 3 lệnh trong kỳ và tỷ suất kỳ ≥ +5%",
  },
  {
    name: "Ổn định",
    tone: "text-ink-2",
    cond: "Đủ ≥ 3 lệnh trong kỳ và giữ hiệu suất dương (≥ 0%)",
  },
  {
    name: "Tân binh",
    tone: "text-muted",
    cond: "Chưa đủ 3 lệnh khớp trong kỳ — xếp sau nhóm Đủ điều kiện",
  },
] as const

export function ArenaRulesModal({ isOpen, onClose }: ArenaRulesModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isOpen) return
    closeBtnRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div
      className="backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="arena-rules-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-enter w-full max-w-[580px] rounded-[10px] border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[86dvh]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
          <div>
            <h2
              id="arena-rules-title"
              className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink"
            >
              Thể lệ Đấu trường 1 Tỷ
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">
              Quy tắc tính điểm theo mùa và tiêu chí 6 danh hiệu trên bảng xếp hạng.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng thể lệ Đấu trường"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-muted hover:bg-soft hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain flex-1">
          <div className="divide-y divide-line px-6">
            {RULE_ITEMS.map((item) => (
              <div key={item.title} className="py-3.5">
                <div className="text-[12.5px] font-semibold text-ink">{item.title}</div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{item.desc}</p>
              </div>
            ))}
          </div>

          <div className="border-t border-line">
            <div className="px-6 pt-4 pb-2 text-[12px] font-semibold text-ink">
              Hệ thống 6 danh hiệu
            </div>
            <table className="w-full text-[12px]">
              <tbody className="divide-y divide-line">
                {TIER_ROWS.map((row) => (
                  <tr key={row.name}>
                    <td className={`py-2.5 pl-6 pr-3 font-semibold whitespace-nowrap ${row.tone}`}>
                      {row.name}
                    </td>
                    <td className="py-2.5 pr-6 pl-3 text-secondary text-right">
                      {row.cond}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-line px-6 py-3 bg-surface">
          <button
            type="button"
            onClick={onClose}
            className="btn-primary-tone h-8 rounded-[6px] px-4 text-[12px] font-semibold"
          >
            Đã hiểu (Esc)
          </button>
        </div>
      </div>
    </div>
  )
}
