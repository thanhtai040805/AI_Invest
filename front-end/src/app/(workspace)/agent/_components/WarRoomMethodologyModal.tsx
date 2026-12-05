"use client"

import React, { useEffect, useRef } from "react"
import { X } from "lucide-react"

const GLOSSARY_ITEMS = [
  {
    term: "1. Đánh giá sức khỏe thị trường & Mức tiền mặt nên giữ",
    desc: "Mỗi phiên, AI đo tỷ lệ cổ phiếu đang giữ đà tăng trên toàn sàn và mức độ biến động thị trường (mô hình HMM & GARCH). Khi thị trường yếu (< 50% cổ phiếu tăng), AI ưu tiên đứng ngoài giữ tiền mặt thay vì ép mua mới.",
  },
  {
    term: "2. Bộ lọc an toàn cổ phiếu",
    desc: "Tự động loại các cổ phiếu thanh khoản quá thấp (< 15 tỷ/phiên), mới niêm yết dưới 12 tháng, hoặc có dấu hiệu bất thường trên báo cáo tài chính (chỉ số Beneish M-Score > −1,78).",
  },
  {
    term: "3. Chấm điểm chất lượng cổ phiếu (thang 0–100)",
    desc: "Mỗi cổ phiếu vượt qua bộ lọc an toàn được chấm trên 6 tiêu chí rõ ràng: Định giá hấp dẫn, Sức khỏe tài chính, Đà tăng giá, Tăng trưởng lợi nhuận, Dòng tiền lớn và Tín hiệu kỹ thuật.",
  },
  {
    term: "4. Phản biện độc lập & Điểm rủi ro phản biện (CTS)",
    desc: "Trước khi khuyến nghị, AI phản biện độc lập sẽ tìm mọi điểm yếu, chốt giá mua tối đa (không mua đuổi), điều kiện hủy kèo và chấm điểm rủi ro 0–100 (càng thấp càng an toàn: ≤ 30 thấp, 31–60 duyệt có điều kiện, > 60 tự động chặn đầu tư).",
  },
  {
    term: "5. Tỷ trọng gợi ý & Giới hạn lỗ tối đa 2% tài sản",
    desc: "AI tính tỷ trọng phân bổ vốn (theo phương pháp Quarter Kelly) sao cho ngay cả khi cổ phiếu chạm giá cắt lỗ, mức lỗ tối đa của một thương vụ không bao giờ vượt quá 2,0% tổng tài sản.",
  },
  {
    term: "6. Quỹ mẫu AI 1 tỷ ₫",
    desc: "Tài khoản giả lập giao dịch hoàn toàn tự động theo đúng khuyến nghị của AI để bạn kiểm chứng hiệu quả thực tế — độc lập 100% với số dư và vị thế trong Danh mục cá nhân của bạn.",
  },
] as const

export function WarRoomMethodologyModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isOpen) return
    const prevFocused = document.activeElement as HTMLElement | null
    closeBtnRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
        )
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      prevFocused?.focus?.()
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="war-room-methodology-title"
        className="w-full max-w-[540px] max-h-[85dvh] overflow-hidden rounded-[10px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line)] px-5 py-4">
          <div>
            <h2
              id="war-room-methodology-title"
              className="text-[15px] font-semibold text-[var(--color-ink)]"
            >
              AI phân tích và khuyến nghị cổ phiếu như thế nào?
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--color-muted)]">
              Quy trình 6 bước tự động giúp lọc cổ phiếu chất lượng và kiểm soát rủi ro thua lỗ mỗi phiên.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ phương pháp"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--color-line)]/70 px-5 py-2">
          {GLOSSARY_ITEMS.map((item) => (
            <div key={item.term} className="py-3">
              <div className="text-[12.5px] font-semibold text-[var(--color-ink)]">{item.term}</div>
              <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
                {item.desc}
              </p>
            </div>
          ))}
        </div>

        <div className="flex justify-end border-t border-[var(--color-line)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[6px] bg-[var(--color-ink)] px-4 text-[12px] font-semibold text-[var(--color-paper)] hover:opacity-90"
          >
            Đã hiểu (Esc)
          </button>
        </div>
      </div>
    </div>
  )
}
