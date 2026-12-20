"use client"

import { useEffect, useRef } from "react"
import { ArrowUpRight, X } from "lucide-react"
import { Link } from "@/lib/router"
import type { ReplayPlanTier } from "@/lib/api/replay"

interface ReplayRulesModalProps {
  isOpen: boolean
  planCode: ReplayPlanTier
  onClose: () => void
}

const CORE_RULES = [
  {
    title: "Vốn độc lập 1 tỷ ₫",
    desc: "Mỗi ván cấp riêng 1.000.000.000 ₫, tách biệt hoàn toàn với danh mục Đấu trường.",
  },
  {
    title: "Ẩn mã và cấp nến từng phiên từ máy chủ",
    desc: "Mã cổ phiếu (HOSE-???) và ngày thật được ẩn đến khi kết thúc ván; dữ liệu phiên sau chỉ gửi khi bạn bấm +1 hoặc +5.",
  },
  {
    title: "Luật sàn HOSE thực tế",
    desc: "Lô tối thiểu 100 CP, khóa thanh toán T+2.5 (mua phiên T, từ phiên T+2 mới bán được), phí giao dịch 0,15% và thuế bán 0,10%.",
  },
  {
    title: "Cắt lỗ (SL) và Chốt lời (TP) tự động",
    desc: "Quét mức giá thấp nhất / cao nhất từng phiên mới sau khi hàng về T+2 để khớp tự động (ưu tiên SL nếu chạm cả hai trong cùng phiên). Thuộc gói Pro trở lên.",
  },
  {
    title: "Điều kiện ghi danh Top điểm cao",
    desc: "Cần đi trọn 100% số phiên của ván và có ít nhất 2 lệnh khớp. Bấm Bỏ cuộc & Lật bài vẫn xem được đáp án nhưng không tính vào BXH.",
  },
] as const

const GRADE_ROWS = [
  {
    grade: "S",
    tone: "text-gold",
    rule: "Lãi ≥ +15% · Alpha ≥ +5% · Max DD > −12%",
    desc: "Đọc cấu trúc giá và kiểm soát rủi ro chuẩn tổ chức",
  },
  {
    grade: "A",
    tone: "text-gain",
    rule: "Lãi ≥ +8% · Alpha ≥ 0% · Max DD > −18%",
    desc: "Vượt thị trường với kỷ luật ổn định",
  },
  {
    grade: "B",
    tone: "text-mineral",
    rule: "Lãi ≥ 0% hoặc Alpha ≥ +3%",
    desc: "Giữ vốn tốt hoặc phòng thủ hiệu quả hơn nắm giữ",
  },
  {
    grade: "C",
    tone: "text-ink-2",
    rule: "Lãi từ −8% đến < 0% (hoặc 0 lệnh khớp)",
    desc: "Cần cải thiện điểm vào lệnh và nhịp cắt lỗ",
  },
  {
    grade: "D",
    tone: "text-loss",
    rule: "Lãi < −8%",
    desc: "Rủi ro cao, cần siết kỷ luật cắt lỗ",
  },
] as const

export function ReplayRulesModal({ isOpen, planCode, onClose }: ReplayRulesModalProps) {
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
        aria-labelledby="replay-rules-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-enter w-full max-w-[620px] rounded-[10px] border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[86dvh]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
          <div>
            <h2
              id="replay-rules-modal-title"
              className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink"
            >
              Luật chơi Phòng tập Nến
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">
              Quy tắc khớp lệnh HOSE ẩn danh, thang điểm S–D và hạn mức theo gói tài khoản.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng hướng dẫn luật chơi"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-muted hover:bg-soft hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain flex-1">
          {/* Core Rules */}
          <div className="divide-y divide-line px-6">
            {CORE_RULES.map((item) => (
              <div key={item.title} className="py-3.5">
                <div className="text-[12.5px] font-semibold text-ink">{item.title}</div>
                <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{item.desc}</p>
              </div>
            ))}
          </div>

          {/* Grading Table */}
          <div className="border-t border-line">
            <div className="px-6 pt-4 pb-2 text-[12px] font-semibold text-ink">
              Thang điểm hoàn thành ván
            </div>
            <table className="w-full text-[12px]">
              <tbody className="divide-y divide-line">
                {GRADE_ROWS.map((r) => (
                  <tr key={r.grade}>
                    <td className={`py-2.5 pl-6 pr-3 font-mono font-bold w-12 ${r.tone}`}>
                      {r.grade}
                    </td>
                    <td className="py-2.5 px-2 font-mono text-[11.5px] text-ink tnum whitespace-nowrap">
                      {r.rule}
                    </td>
                    <td className="py-2.5 pr-6 pl-3 text-secondary text-right hidden sm:table-cell">
                      {r.desc}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Plan Comparison */}
          <div className="border-t border-line">
            <div className="px-6 pt-4 pb-2 text-[12px] font-semibold text-ink">
              Quyền lợi theo gói tài khoản
            </div>
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-y border-line bg-paper/55 text-[10.5px] text-muted">
                  <th className="py-1.5 pl-6 pr-2 text-left font-medium">Hạng mục</th>
                  <th className="py-1.5 px-2 text-center font-medium">Free</th>
                  <th className="py-1.5 px-2 text-center font-medium text-mineral">Pro</th>
                  <th className="py-1.5 pr-6 pl-2 text-center font-medium text-gold">Premium</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                <tr>
                  <td className="py-2 pl-6 pr-2 text-ink">Số ván / ngày</td>
                  <td className="py-2 px-2 text-center font-mono tnum text-secondary">3 ván</td>
                  <td className="py-2 px-2 text-center font-medium text-ink">Không giới hạn</td>
                  <td className="py-2 pr-6 pl-2 text-center font-medium text-ink">Không giới hạn</td>
                </tr>
                <tr>
                  <td className="py-2 pl-6 pr-2 text-ink">Kịch bản lịch sử</td>
                  <td className="py-2 px-2 text-center text-secondary">Ngẫu nhiên</td>
                  <td className="py-2 px-2 text-center text-ink">Sóng 2022–2024</td>
                  <td className="py-2 pr-6 pl-2 text-center text-ink">Toàn bộ</td>
                </tr>
                <tr>
                  <td className="py-2 pl-6 pr-2 text-ink">Độ dài ván</td>
                  <td className="py-2 px-2 text-center font-mono text-secondary">40P</td>
                  <td className="py-2 px-2 text-center font-mono text-ink">40P · 60P · 90P</td>
                  <td className="py-2 pr-6 pl-2 text-center font-mono text-ink">40P · 60P · 90P</td>
                </tr>
                <tr>
                  <td className="py-2 pl-6 pr-2 text-ink">SL / TP tự động</td>
                  <td className="py-2 px-2 text-center text-muted">—</td>
                  <td className="py-2 px-2 text-center text-gain font-medium">Có</td>
                  <td className="py-2 pr-6 pl-2 text-center text-gain font-medium">Có</td>
                </tr>
                <tr>
                  <td className="py-2 pl-6 pr-2 text-ink">Lưu lịch sử ván</td>
                  <td className="py-2 px-2 text-center font-mono text-secondary">5 ván</td>
                  <td className="py-2 px-2 text-center font-mono text-ink">50 ván</td>
                  <td className="py-2 pr-6 pl-2 text-center font-mono text-ink">100 ván</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line px-6 py-3 bg-surface">
          <span className="text-[12px] text-muted">
            Gói hiện tại: <strong className="font-mono text-ink">{planCode}</strong>
          </span>
          <div className="flex items-center gap-2">
            {planCode === "FREE" && (
              <Link
                to="/billing"
                onClick={onClose}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-mineral hover:underline mr-2"
              >
                <span>Nâng cấp Pro</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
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
    </div>
  )
}
