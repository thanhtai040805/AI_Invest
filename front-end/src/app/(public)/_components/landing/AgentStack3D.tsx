"use client"

import { useState } from "react"
import { ArrowRight, Network, ShieldAlert, Pause, Play } from "lucide-react"

interface AgentTier {
  id: string
  index: string
  phaseVn: string
  title: string
  summary: string
  handoff: string
  accent: string
  accentBg: string
  slabGradient: string
  agents: Array<{ code: string; name: string; role: string }>
}

const AGENT_TIERS: AgentTier[] = [
  {
    id: "detection",
    index: "01",
    phaseVn: "Chọn điều cần đọc",
    title: "Biết nên bắt đầu từ đâu.",
    summary: "Bối cảnh thị trường và điều kiện sàng lọc giúp thu hẹp danh sách nghiên cứu. Mỗi mã cần có lý do để được đưa vào, cùng những giới hạn của dữ liệu đang có.",
    handoff: "Danh sách cần nghiên cứu, kèm bối cảnh và lý do sàng lọc.",
    accent: "#34D399",
    accentBg: "rgba(52, 211, 153, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(52,211,153,0.34), rgba(16,185,129,0.08) 58%, rgba(12,16,22,0.88))",
    agents: [
      { code: "01", name: "Giám sát thị trường", role: "Đọc xu hướng, thanh khoản và những biến động đáng chú ý." },
      { code: "02", name: "Hiệu chuẩn mô hình", role: "Rà soát trọng số phân tích theo kết quả đã quan sát." },
      { code: "03", name: "Sàng lọc cổ phiếu", role: "Đối chiếu điều kiện thanh khoản và chất lượng dữ liệu." },
    ],
  },
  {
    id: "analysis",
    index: "02",
    phaseVn: "Phân tích & phản biện",
    title: "Thấy cả lý do tin và lý do nghi ngờ.",
    summary: "Luận điểm đầu tư được đặt cạnh một góc nhìn phản biện: giả định nào còn yếu, bằng chứng nào chưa đủ và điều gì có thể khiến nhận định ban đầu sai.",
    handoff: "Luận điểm, bằng chứng hỗ trợ và những câu hỏi còn bỏ ngỏ.",
    accent: "#F5B942",
    accentBg: "rgba(245, 185, 66, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(245,185,66,0.34), rgba(255,107,44,0.10) 58%, rgba(12,16,22,0.88))",
    agents: [
      { code: "04", name: "Nghiên cứu định lượng", role: "Đọc định giá, chất lượng, tăng trưởng và diễn biến thị trường." },
      { code: "05", name: "Xây dựng luận điểm", role: "Kết nối dữ liệu thành lập luận, nêu giả định và điều kiện thay đổi." },
      { code: "06", name: "Phản biện độc lập", role: "Tìm bằng chứng trái chiều và thử thách những giả định chính." },
    ],
  },
  {
    id: "decision",
    index: "03",
    phaseVn: "Cân nhắc rủi ro",
    title: "Đặt rủi ro cạnh cơ hội.",
    summary: "Một luận điểm hấp dẫn vẫn cần được xem trong bối cảnh cả danh mục. Tầng này tổng hợp bất đồng và xem xét quy mô vị thế, thanh khoản cùng các kịch bản bất lợi.",
    handoff: "Các điều kiện cần cân nhắc trước khi đưa ra quyết định.",
    accent: "#FF6B2C",
    accentBg: "rgba(255, 107, 44, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(255,107,44,0.36), rgba(245,185,66,0.09) 58%, rgba(12,16,22,0.88))",
    agents: [
      { code: "07", name: "Tổng hợp quyết định", role: "Đặt luận điểm và phản biện trong cùng bối cảnh danh mục." },
      { code: "08", name: "Phân bổ vị thế", role: "Xem xét quy mô dự kiến và mức độ tập trung của danh mục." },
      { code: "09", name: "Kiểm tra rủi ro", role: "Rà soát thanh khoản và tác động của các kịch bản bất lợi." },
    ],
  },
  {
    id: "action",
    index: "04",
    phaseVn: "Theo dõi & lưu vết",
    title: "Xem lại vì sao nhận định thay đổi.",
    summary: "Phân tích không kết thúc ở một kết luận. Theo dõi các điều kiện đã đặt ra và giữ lịch sử lập luận giúp bạn quay lại xem điều gì đã thay đổi, vào lúc nào và vì sao.",
    handoff: "Lịch sử phân tích và các điều kiện cần tiếp tục theo dõi.",
    accent: "#93C5FD",
    accentBg: "rgba(147, 197, 253, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(147,197,253,0.32), rgba(52,211,153,0.10) 58%, rgba(12,16,22,0.88))",
    agents: [
      { code: "10", name: "Kế hoạch thực thi", role: "Xem xét cách chia lệnh và những ràng buộc cần đáp ứng." },
      { code: "11", name: "Giám sát vị thế", role: "Theo dõi điều kiện làm thay đổi luận điểm ban đầu." },
      { code: "12", name: "Lưu vết quyết định", role: "Ghi lại dữ liệu, phân tích và các lần chuyển giao." },
    ],
  },
]

export function AgentStack3D() {
  const [activeIdx, setActiveIdx] = useState(0)
  const [motionPaused, setMotionPaused] = useState(false)
  const current = AGENT_TIERS[activeIdx]

  return (
    <section
      id="agents"
      className="landing-cv-section relative scroll-mt-[84px] overflow-hidden border-b border-white/[0.08] bg-[#060709] py-20 lg:py-28"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-30"
        style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)", backgroundSize: "64px 64px", maskImage: "radial-gradient(ellipse 75% 65% at 50% 45%, #000, transparent)" }} />
      <div className="relative z-10 mx-auto max-w-[1360px] px-5 sm:px-8 lg:px-10">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <h2 className="text-[clamp(32px,4vw,54px)] font-semibold leading-[1.1] tracking-[-0.035em] text-[#f4f7fa]">
            Một luận điểm.<br />
            <em className="font-serif font-normal italic text-[#a4b0ba]">Nhiều góc nhìn kiểm tra.</em>
          </h2>
          <p className="max-w-[48ch] text-[15px] leading-[1.7] text-[#b2bec8]">
            12 tác tử, 4 tầng xử lý. Theo dõi cách thông tin đi từ sàng lọc đến phản biện,
            cân nhắc rủi ro và lưu vết. Chọn từng tầng để xem vai trò của mỗi tác tử.
          </p>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-2 lg:mt-10 lg:grid-cols-4" role="group" aria-label="Chọn tầng phân tích">
          {AGENT_TIERS.map((tier, idx) => {
            const active = idx === activeIdx
            return (
              <button
                key={tier.id}
                type="button"
                aria-pressed={active}
                aria-controls="agent-tier-detail"
                onClick={() => setActiveIdx(idx)}
                className={`flex min-h-[62px] items-center gap-3 rounded-[8px] border px-3 py-3 text-left text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff9a6b] sm:px-4 sm:text-[14px] ${active ? "border-white/35 bg-white/[0.08] text-white" : "border-white/10 bg-white/[0.02] text-[#a4b0ba] hover:border-white/25 hover:text-white"}`}
              >
                <span className="font-mono text-[12px]" style={{ color: active ? tier.accent : "#9aa8b4" }}>{tier.index}</span>
                <span>{tier.phaseVn}</span>
              </button>
            )
          })}
        </div>

        <div className="mt-6 grid grid-cols-1 items-center gap-8 lg:mt-10 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12">
          <div data-motion-paused={motionPaused} className="strata-stage relative order-2 mx-auto flex min-h-[430px] w-full max-w-[580px] items-center justify-center lg:order-none lg:min-h-[490px]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[460px] -translate-x-1/2 -translate-y-1/2"
              style={{
                background: `radial-gradient(closest-side, ${current.accent}2b 0%, ${current.accent}10 48%, transparent 100%)`,
              }}
            />

            <div className="obs-glass-card pointer-events-none absolute left-0 top-3 z-30 hidden max-w-[248px] rounded-[13px] p-3.5 sm:block">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] border border-[#34d399]/35 bg-[#34d399]/12 text-[#34d399]"><Network className="h-4 w-4" aria-hidden="true" /></span>
                <div><p className="font-mono text-[11px] font-medium text-[#9ff0ec]">Sàng lọc có bối cảnh</p><p className="mt-1 text-[12.5px] leading-snug text-[#f4f7fa]">Định giá, chất lượng và điều kiện thị trường</p></div>
              </div>
            </div>
            <div className="obs-glass-card pointer-events-none absolute bottom-10 right-0 z-30 hidden max-w-[258px] rounded-[13px] p-3.5 sm:block">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] border border-[#f5b942]/35 bg-[#f5b942]/12 text-[#f5b942]"><ShieldAlert className="h-4 w-4" aria-hidden="true" /></span>
                <div><p className="font-mono text-[11px] font-medium text-[#fde68a]">Phản biện độc lập</p><p className="mt-1 text-[12.5px] leading-snug text-[#f4f7fa]">Thử thách giả định và tìm bằng chứng trái chiều</p></div>
              </div>
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute bottom-12 left-1/2 top-12 z-10 w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-[#38bdf8]/55 to-transparent">
              <span className="strata-spine-dot absolute -left-[2.5px] top-0 h-2.5 w-1.5 rounded-full bg-[#34d399] shadow-[0_0_12px_#34d399]" />
              <span className="strata-spine-dot absolute -left-[2.5px] top-0 h-2.5 w-1.5 rounded-full bg-[#ff6b2c] shadow-[0_0_12px_#ff6b2c]" style={{ animationDelay: "1.3s" }} />
            </div>
            <div className="absolute bottom-0 left-0 right-0 flex items-center justify-center gap-3 text-[12px] text-[#9aa8b4]">
              <span>Chọn một tầng kính để xem bên trong</span>
              <button type="button" aria-pressed={motionPaused} onClick={() => setMotionPaused((value) => !value)} aria-label={motionPaused ? "Tiếp tục hiệu ứng kiến trúc" : "Tạm dừng hiệu ứng kiến trúc"} className="grid h-11 w-11 place-items-center rounded-full border border-white/15 hover:text-white motion-reduce:hidden">
                {motionPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              </button>
            </div>

            {/* Keep the four glass planes in place while the selected tier changes. */}
            <div className="relative h-[366px] w-[260px] sm:h-[396px] sm:w-[320px]">
              {AGENT_TIERS.map((tier, idx) => {
                const isActive = idx === activeIdx
                const fixedTop = idx * 68 + 18

                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    aria-pressed={isActive}
                    aria-controls="agent-tier-detail"
                    aria-label={`Tầng ${tier.index}: ${tier.phaseVn}`}
                    style={{
                      top: `${fixedTop}px`,
                      zIndex: 20 - idx,
                      transform: "rotateX(56deg) rotateZ(-36deg)",
                      opacity: isActive ? 1 : 0.62,
                      background: tier.slabGradient,
                      borderColor: isActive ? `${tier.accent}dd` : "rgba(255,255,255,0.14)",
                      boxShadow: isActive
                        ? `0 22px 44px -12px rgba(0,0,0,0.88), 0 0 34px -2px ${tier.accent}66, inset 0 1px 0 rgba(255,255,255,0.5)`
                        : "0 16px 30px -14px rgba(0,0,0,0.8), inset 0 1px 0 rgba(255,255,255,0.16)",
                    }}
                    className="strata-slab-plane absolute left-1/2 h-[178px] w-[210px] -translate-x-1/2 cursor-pointer overflow-hidden rounded-[18px] border focus-visible:outline-2 focus-visible:outline-[#34d399] sm:h-[202px] sm:w-[244px]"
                  >
                    {/* Surface patterns distinguish the four process layers. */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 opacity-60"
                      style={{
                        backgroundImage:
                          idx === 0
                            ? "radial-gradient(circle, rgba(255,255,255,0.45) 1px, transparent 1.2px)"
                            : idx === 1
                              ? "repeating-linear-gradient(120deg, rgba(255,255,255,0.14) 0 1px, transparent 1px 12px)"
                              : idx === 2
                                ? "linear-gradient(rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.12) 1px, transparent 1px)"
                                : "radial-gradient(circle at 50% 50%, rgba(255,255,255,0.28) 1px, transparent 2px)",
                        backgroundSize: idx === 2 ? "22px 22px" : "14px 14px",
                      }}
                    />

                    {isActive && <div aria-hidden="true" className="strata-shimmer-line pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent" />}

                    {/* Slab corner index + label */}
                    <div className="relative flex h-full flex-col justify-between p-4 text-left">
                      <div className="flex items-center justify-between">
                        <span
                          className="font-mono text-[13px] font-bold tracking-[0.06em]"
                          style={{ color: isActive ? "#FFFFFF" : "rgba(255,255,255,0.72)" }}
                        >
                          TẦNG {tier.index}
                        </span>
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{
                            backgroundColor: tier.accent,
                            boxShadow: isActive ? `0 0 12px ${tier.accent}` : "none",
                          }}
                        />
                      </div>
                      <div>
                        <div className="font-mono text-[11px] uppercase tracking-[0.08em] text-white/80">
                          {tier.agents.map((a) => `A${a.code}`).join(" · ")}
                        </div>
                        <div className="mt-1 text-[14px] font-semibold text-white">
                          {tier.phaseVn}
                        </div>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div id="agent-tier-detail" role="region" aria-labelledby="agent-tier-title" aria-live="polite" aria-atomic="true"
            className="order-1 rounded-[16px] border border-white/10 bg-[#0d1117] p-5 sm:p-7 lg:order-none lg:min-h-[535px]">
            <h3 id="agent-tier-title" className="max-w-[28ch] text-[25px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f4f7fa] sm:text-[29px]">
              {current.title}
            </h3>
            <p className="mt-4 text-[14px] leading-[1.7] text-[#b2bec8]">{current.summary}</p>
            <div className="mt-5 divide-y divide-white/10 border-y border-white/10">
              {current.agents.map((agent) => (
                <div key={agent.code} className="flex items-start gap-3 py-4">
                  <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-[6px] font-mono text-[11px]"
                    style={{ backgroundColor: current.accentBg, color: current.accent }}>
                    {agent.code}
                  </span>
                  <div>
                    <h4 className="text-[14px] font-semibold text-[#f4f7fa]">{agent.name}</h4>
                    <p className="mt-1 text-[13px] leading-[1.6] text-[#a4b0ba]">{agent.role}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-5 text-[13px] leading-[1.6] text-[#b2bec8]">
              <span className="font-medium text-[#e2eaf0]">Chuyển tiếp: </span>{current.handoff}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span className="text-[12px] text-[#9aa8b4]">Minh họa quy trình phân tích</span>
              <button type="button" onClick={() => setActiveIdx((idx) => (idx + 1) % AGENT_TIERS.length)}
                className="inline-flex min-h-11 items-center gap-2 rounded-sm text-[13px] font-medium text-[#e2eaf0] transition-colors hover:text-[#ffad84] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff9a6b]">
                {activeIdx === AGENT_TIERS.length - 1 ? "Về tầng đầu tiên" : "Xem tầng kế tiếp"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
