"use client"

import { useEffect, useRef } from "react"
import { ArrowUpRight, Check, Lock, ShieldCheck, X } from "lucide-react"
import { Link } from "@/lib/router"
import type { ReplayPlanTier } from "@/lib/api/replay"

interface ReplayRulesModalProps {
  isOpen: boolean
  planCode: ReplayPlanTier
  onClose: () => void
}

const GRADE_ROWS = [
  {
    grade: "S",
    badge: "border-gold/50 bg-gold/15 text-gold",
    rule: "Lợi nhuận ≥ +15%, Alpha hơn Mua & Giữ ≥ +5%, Max DD > −12%",
    desc: "Xuất sắc — đọc cấu trúc giá và kiểm soát rủi ro chuẩn tổ chức",
  },
  {
    grade: "A",
    badge: "border-gain/45 bg-gain/15 text-gain",
    rule: "Lợi nhuận ≥ +8%, Alpha ≥ 0%, Max DD > −18%",
    desc: "Rất tốt — vượt thị trường với kỷ luật ổn định",
  },
  {
    grade: "B",
    badge: "border-mineral/45 bg-mineral/15 text-mineral",
    rule: "Lợi nhuận ≥ 0% hoặc Alpha ≥ +3%",
    desc: "Đạt yêu cầu — giữ vốn tốt hoặc phòng thủ hiệu quả hơn cầm cổ phiếu",
  },
  {
    grade: "C",
    badge: "border-line-strong bg-soft text-ink-2",
    rule: "Lợi nhuận từ −8% đến < 0% (hoặc 0 lệnh khớp)",
    desc: "Cần rèn thêm điểm vào lệnh và nhịp cắt lỗ",
  },
  {
    grade: "D",
    badge: "border-loss/40 bg-loss/12 text-loss",
    rule: "Lợi nhuận < −8%",
    desc: "Rủi ro cao — cần siết chặt kỷ luật Cắt lỗ (SL)",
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
      className="backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="replay-rules-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-enter w-full max-w-[660px] rounded-[12px] border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[86dvh]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id="replay-rules-modal-title" className="text-[15px] font-semibold text-ink">
              Quy luật Phòng tập Nến &amp; Thang điểm S / A / B / C / D
            </h2>
            <p className="mt-0.5 text-[12px] text-secondary">
              Mô phỏng giao dịch ẩn danh theo dữ liệu lịch sử HOSE — server cấp nến từng bước để đảm bảo công bằng.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng hướng dẫn luật chơi"
            className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-[6px] text-muted hover:bg-soft hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto overscroll-contain space-y-5 flex-1 text-[12.5px]">
          {/* Section 1: Core HOSE Rules */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-mineral" aria-hidden="true" />
              <span>1. Quy tắc khớp lệnh &amp; chống gian lận</span>
            </div>
            <ul className="space-y-1.5 text-ink-2 leading-relaxed">
              <li>
                <strong className="text-ink">Vốn độc lập 1 tỷ ₫:</strong> Mỗi ván cấp riêng{" "}
                <span className="font-mono tnum text-ink">1.000.000.000 ₫</span>, hoàn toàn tách biệt với danh mục 1 tỷ ở Đấu trường.
              </li>
              <li>
                <strong className="text-ink">Ẩn mã &amp; cấp nến từng bước từ Server:</strong> Mã cổ phiếu (<span className="font-mono">HOSE-???</span>) và ngày thật được ẩn hoàn toàn; nến tương lai chỉ mở ra từng phiên khi bạn bấm <span className="font-mono">+1</span> / <span className="font-mono">+5</span>.
              </li>
              <li>
                <strong className="text-ink">Chuẩn luật sàn HOSE:</strong> Lô tối thiểu <span className="font-mono">100 CP</span>, khóa thanh toán <strong className="text-ink">T+2.5</strong> (mua phiên <span className="font-mono">T</span> → từ phiên <span className="font-mono">T+2</span> mới bán được), phí môi giới <span className="font-mono">0,15%</span> + thuế bán <span className="font-mono">0,10%</span>.
              </li>
              <li>
                <strong className="text-ink">Cắt lỗ (SL) &amp; Chốt lời (TP) tự động (Pro+):</strong> Quét <span className="font-mono">Thấp nhất / Cao nhất</span> từng phiên mới khi cổ phiếu đã hết khóa T+2 để khớp tự động (ưu tiên SL nếu nến chạm cả hai).
              </li>
              <li>
                <strong className="text-ink">Điều kiện vào Top điểm cao:</strong> Bắt buộc đi trọn vẹn{" "}
                <strong className="text-ink">100% số phiên</strong> của ván và có tối thiểu <strong className="text-ink">2 lệnh khớp</strong>. Nếu bấm <strong className="text-ink">Bỏ cuộc &amp; Lật bài</strong> giữa chừng, bạn vẫn được xem toàn bộ đáp án nhưng ván bị đánh dấu <span className="font-mono">Bỏ cuộc</span> và <strong className="text-loss">không tính vào BXH</strong>.
              </li>
            </ul>
          </section>

          {/* Section 2: Grade Table */}
          <section className="space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              2. Thang chấm điểm sau khi hoàn thành 100% ván
            </div>
            <div className="rounded-[9px] border border-line overflow-hidden divide-y divide-line">
              {GRADE_ROWS.map((r) => (
                <div key={r.grade} className="px-3.5 py-2.5 flex items-start gap-3 bg-paper/45">
                  <span
                    className={`inline-grid h-6.5 w-6.5 shrink-0 place-items-center rounded-[6px] border font-mono text-[12px] font-bold ${r.badge}`}
                  >
                    {r.grade}
                  </span>
                  <div className="min-w-0">
                    <div className="font-mono text-[11.5px] font-semibold text-ink tnum">{r.rule}</div>
                    <div className="text-[11.5px] text-secondary mt-0.5">{r.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 3: Plan Comparison */}
          <section className="space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              3. Quyền lợi theo gói tài khoản
            </div>
            <div className="rounded-[9px] border border-line overflow-hidden">
              <table className="w-full text-[11.5px]">
                <thead>
                  <tr className="bg-soft border-b border-line text-[10.5px] uppercase tracking-wider text-muted">
                    <th className="py-2 pl-3.5 pr-2 text-left">Tính năng</th>
                    <th className="py-2 px-2 text-center">Free</th>
                    <th className="py-2 px-2 text-center text-mineral">Pro</th>
                    <th className="py-2 pr-3.5 pl-2 text-center text-gold">Premium</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  <tr>
                    <td className="py-2 pl-3.5 pr-2 text-ink">Số ván thực tập / ngày</td>
                    <td className="py-2 px-2 text-center font-mono tnum text-secondary">3 ván</td>
                    <td className="py-2 px-2 text-center font-semibold text-ink">Không giới hạn</td>
                    <td className="py-2 pr-3.5 pl-2 text-center font-semibold text-ink">Không giới hạn</td>
                  </tr>
                  <tr>
                    <td className="py-2 pl-3.5 pr-2 text-ink">Kịch bản lịch sử</td>
                    <td className="py-2 px-2 text-center text-secondary">Ngẫu nhiên</td>
                    <td className="py-2 px-2 text-center text-ink">Toàn bộ sóng 22–24</td>
                    <td className="py-2 pr-3.5 pl-2 text-center text-ink">Toàn bộ + Lọc Ngành</td>
                  </tr>
                  <tr>
                    <td className="py-2 pl-3.5 pr-2 text-ink">Độ dài ván</td>
                    <td className="py-2 px-2 text-center font-mono text-secondary">40P</td>
                    <td className="py-2 px-2 text-center font-mono text-ink">40P · 60P · 90P</td>
                    <td className="py-2 pr-3.5 pl-2 text-center font-mono text-ink">40P · 60P · 90P</td>
                  </tr>
                  <tr>
                    <td className="py-2 pl-3.5 pr-2 text-ink">Cắt lỗ (SL) &amp; Chốt lời (TP) tự động</td>
                    <td className="py-2 px-2 text-center text-muted">
                      <Lock className="h-3.5 w-3.5 mx-auto" aria-hidden="true" />
                    </td>
                    <td className="py-2 px-2 text-center text-gain">
                      <Check className="h-3.5 w-3.5 mx-auto" aria-hidden="true" />
                    </td>
                    <td className="py-2 pr-3.5 pl-2 text-center text-gain">
                      <Check className="h-3.5 w-3.5 mx-auto" aria-hidden="true" />
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pl-3.5 pr-2 text-ink">Lưu lịch sử ván tập</td>
                    <td className="py-2 px-2 text-center font-mono text-secondary">5 ván gần nhất</td>
                    <td className="py-2 px-2 text-center font-mono text-ink">50 ván</td>
                    <td className="py-2 pr-3.5 pl-2 text-center font-mono text-ink">100 ván</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 bg-paper/55">
          <span className="text-[11.5px] text-secondary">
            Gói hiện tại:{" "}
            <strong className="font-mono text-ink">{planCode}</strong>
          </span>
          <div className="flex items-center gap-2">
            {planCode === "FREE" && (
              <Link
                to="/billing"
                onClick={onClose}
                className="btn-primary-tone inline-flex h-8 items-center gap-1 rounded-[7px] px-3 text-[12px] font-semibold"
              >
                <span>Nâng cấp Pro</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[7px] border border-line-strong bg-surface px-3.5 text-[12px] font-medium text-ink hover:bg-soft transition-colors"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
