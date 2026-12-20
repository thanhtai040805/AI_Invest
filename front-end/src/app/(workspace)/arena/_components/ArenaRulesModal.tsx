"use client"

import { useEffect, useRef } from "react"
import { ShieldCheck, Trophy, X } from "lucide-react"

interface ArenaRulesModalProps {
  isOpen: boolean
  onClose: () => void
}

const TIER_ROWS = [
  {
    name: "Chuẩn 12 AI Agents",
    cls: "border-mineral/40 bg-mineral/12 text-mineral",
    cond: "Mốc chuẩn Quỹ mẫu AIInvest (12 AI Agents vận hành thực chiến T+2.5)",
  },
  {
    name: "Chinh phục AI",
    cls: "border-gold/45 bg-gold/12 text-gold",
    cond: "Đủ ≥ 3 lệnh trong kỳ, vượt Quỹ AI và tỷ suất kỳ ≥ +10%",
  },
  {
    name: "Vượt Quỹ AI",
    cls: "border-gain/40 bg-gain/12 text-gain",
    cond: "Đủ ≥ 3 lệnh trong kỳ và tỷ suất kỳ cao hơn Quỹ mẫu 12 AI Agents",
  },
  {
    name: "Kỷ luật Vàng",
    cls: "border-line-strong bg-soft text-ink",
    cond: "Đủ ≥ 3 lệnh trong kỳ và đạt tỷ suất kỳ ≥ +5%",
  },
  {
    name: "Ổn định",
    cls: "border-line bg-paper text-ink-2",
    cond: "Đủ ≥ 3 lệnh trong kỳ và giữ vốn dương (≥ 0%)",
  },
  {
    name: "Tân binh",
    cls: "border-line bg-paper text-muted",
    cond: "Chưa đủ 3 lệnh khớp trong kỳ — tự động xếp dưới nhóm Đủ điều kiện",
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
      className="backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="arena-rules-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-enter w-full max-w-[650px] rounded-[12px] border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[86dvh]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id="arena-rules-title" className="text-[15px] font-semibold text-ink">
              Thể lệ Đấu trường 1 Tỷ &amp; Hệ thống Danh hiệu
            </h2>
            <p className="mt-0.5 text-[12px] text-secondary">
              Mọi tài khoản đều thi đấu công bằng trên giá thực sàn HOSE, không reset vốn và miễn phí tham gia 100%.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng thể lệ Đấu trường"
            className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-[6px] text-muted hover:bg-soft hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto overscroll-contain space-y-5 flex-1 text-[12.5px]">
          <section className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-mineral" aria-hidden="true" />
              <span>1. Quy tắc tính điểm công bằng theo kỳ</span>
            </div>
            <ul className="space-y-1.5 text-ink-2 leading-relaxed">
              <li>
                <strong className="text-ink">Vốn gốc 1 tỷ ₫ vĩnh viễn (không cho Reset):</strong> Mỗi tài khoản khởi đầu đúng{" "}
                <span className="font-mono tnum text-ink">1.000.000.000 ₫</span>, khớp theo giá HOSE và luật T+2.5 để thành tích trên BXH và huy hiệu Cộng đồng mang giá trị thực chứng.
              </li>
              <li>
                <strong className="text-ink">Lợi nhuận theo mùa (30 ngày / 90 ngày):</strong> Tính theo công thức{" "}
                <span className="font-mono text-ink">(NAV hiện tại − NAV đầu kỳ) / NAV đầu kỳ</span> — giúp nhà đầu tư mới tham gia vẫn đua Top 30 ngày / Top Quý sòng phẳng mà không cần làm mới tài khoản.
              </li>
              <li>
                <strong className="text-ink">Điều kiện đủ chuẩn xếp hạng:</strong> Cần tối thiểu{" "}
                <strong className="text-ink">3 lệnh khớp</strong> trong kỳ đang chọn. Nhóm đủ điều kiện luôn được xếp trên nhóm Tân binh.
              </li>
              <li>
                <strong className="text-ink">3 góc xếp hạng:</strong>{" "}
                <span className="text-ink font-medium">Lợi nhuận %</span> (tốc độ tăng trưởng),{" "}
                <span className="text-ink font-medium">Hiệu quả rủi ro</span> (<span className="font-mono">Return / max(3%, |Max DD|)</span> — thưởng người đánh chắc tay, phạt người đánh liều tụt sâu), và{" "}
                <span className="text-ink font-medium">Ít sụt giảm nhất (Max DD)</span>.
              </li>
              <li>
                <strong className="text-ink">So kè 1–1 &amp; Soi danh mục:</strong> Bấm <span className="font-mono">So kè</span> trên bất kỳ nhà đầu tư công khai nào để đưa đường cong NAV của họ lên biểu đồ đối chiếu (miễn phí). Bấm <span className="font-mono">Soi</span> để xem cơ cấu tỷ trọng &amp; lệnh gần đây (miễn phí cho Quỹ 12 AI Agents; đặc quyền Pro+ với cao thủ khác).
              </li>
            </ul>
          </section>

          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <Trophy className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
              <span>2. Bảng tiêu chí 6 danh hiệu Đấu trường</span>
            </div>
            <div className="rounded-[9px] border border-line overflow-hidden divide-y divide-line">
              {TIER_ROWS.map((row) => (
                <div key={row.name} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-paper/45">
                  <span
                    className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${row.cls}`}
                  >
                    {row.name}
                  </span>
                  <span className="text-[11.5px] text-secondary text-right">{row.cond}</span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="flex items-center justify-end border-t border-line px-5 py-3 bg-paper/55">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[7px] border border-line-strong bg-surface px-4 text-[12px] font-medium text-ink hover:bg-soft transition-colors"
          >
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  )
}
