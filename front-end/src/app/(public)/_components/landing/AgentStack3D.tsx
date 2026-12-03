"use client"

import { useState } from "react"
import { CheckCircle2, Network, ShieldAlert, ArrowRight } from "lucide-react"

interface AgentTier {
  id: string
  index: string
  phaseVn: string
  title: string
  summary: string
  accent: string
  accentBg: string
  slabGradient: string
  agents: Array<{
    code: string
    name: string
    role: string
    metricLabel: string
    metricValue: string
  }>
}

const AGENT_TIERS: AgentTier[] = [
  {
    id: "detection",
    index: "01",
    phaseVn: "Phát hiện & Lọc vũ trụ",
    title: "Quét toàn sàn HOSE và loại bỏ cổ phiếu rủi ro ngay từ vòng ngoài",
    summary:
      "Hệ thống đo chế độ thị trường, độ rộng tăng/giảm, hiệu chuẩn trọng số theo P&L thực tế và loại cứng các mã thiếu thanh khoản hoặc có dấu hiệu bất thường báo cáo tài chính.",
    accent: "#34D399",
    accentBg: "rgba(52, 211, 153, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(52,211,153,0.34), rgba(16,185,129,0.08) 58%, rgba(12,16,22,0.88))",
    agents: [
      {
        code: "01",
        name: "Giám sát thị trường",
        role: "Đo chế độ thị trường, độ rộng > MA50 và dị thường phiên ATC",
        metricLabel: "Độ rộng >MA50",
        metricValue: "62%",
      },
      {
        code: "02",
        name: "Tự học & Hiệu chuẩn",
        role: "Điều chỉnh trọng số yếu tố F1–F6 theo Rolling IC 20 phiên",
        metricLabel: "Rolling IC 20P",
        metricValue: "0,08",
      },
      {
        code: "03",
        name: "Lọc vũ trụ HOSE",
        role: "Loại ADTV20 < 15 tỷ & kiểm định Beneish M-Score trên 406 mã",
        metricLabel: "Hợp lệ / Quét",
        metricValue: "87 / 406",
      },
    ],
  },
  {
    id: "analysis",
    index: "02",
    phaseVn: "Chấm điểm & Phản biện",
    title: "Mọi luận điểm mua đều phải vượt qua vòng phản biện độc lập",
    summary:
      "Không dừng ở khuyến nghị một chiều: sau khi chấm 6 nhân tố định lượng và lập luận điểm đầu tư, tác tử phản biện tấn công trực diện mọi điểm mù định giá, chu kỳ ngành và rủi ro vĩ mô.",
    accent: "#F5B942",
    accentBg: "rgba(245, 185, 66, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(245,185,66,0.34), rgba(255,107,44,0.10) 58%, rgba(12,16,22,0.88))",
    agents: [
      {
        code: "04",
        name: "Nghiên cứu định lượng",
        role: "Chấm điểm tổng hợp CSS (Value, Quality, Momentum, Growth, Flow, Tech)",
        metricLabel: "Điểm CSS mẫu",
        metricValue: "74 / 100",
      },
      {
        code: "05",
        name: "Xây dựng luận điểm",
        role: "Xác lập chất xúc tác, vùng giá mục tiêu và điều kiện vi phạm",
        metricLabel: "Tín hiệu độc lập",
        metricValue: "3 xác nhận",
      },
      {
        code: "06",
        name: "Phản biện độc lập (CTS)",
        role: "Tìm lỗ hổng luận điểm, chấm điểm phản biện và áp hệ số phạt nếu cần",
        metricLabel: "Điểm CTS",
        metricValue: "41 · Thận trọng",
      },
    ],
  },
  {
    id: "decision",
    index: "03",
    phaseVn: "Phán quyết & Cổng rủi ro",
    title: "Trọng tài CIO phân xử và chặn mọi lệnh vượt ngưỡng T+2.5",
    summary:
      "Xung đột giữa luận điểm và phản biện được đưa lên Trọng tài tối cao, quy đổi sang tỷ trọng Quarter-Kelly và đi qua 5 lớp kiểm toán rủi ro thanh khoản trước khi cấp quyền thực thi.",
    accent: "#FF6B2C",
    accentBg: "rgba(255, 107, 44, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(255,107,44,0.36), rgba(245,185,66,0.09) 58%, rgba(12,16,22,0.88))",
    agents: [
      {
        code: "07",
        name: "Trọng tài CIO",
        role: "Ban hành chỉ thị tỷ trọng tiền mặt và thiên lệch ngành theo bối cảnh",
        metricLabel: "Tiền mặt mục tiêu",
        metricValue: "20% NAV",
      },
      {
        code: "08",
        name: "Phân bổ Quarter-Kelly",
        role: "Tính quy mô vị thế theo xác suất thắng và tỷ lệ lợi nhuận/rủi ro",
        metricLabel: "Hệ số Kelly",
        metricValue: "0,25×",
      },
      {
        code: "09",
        name: "Cổng rủi ro T+2.5",
        role: "Kiểm tra trần 15% ADTV20, trần 35% ngành và kịch bản 2 phiên sàn",
        metricLabel: "Kịch bản 2 sàn",
        metricValue: "−13,51% Đạt",
      },
    ],
  },
  {
    id: "action",
    index: "04",
    phaseVn: "Thực thi & Kiểm toán SHA-256",
    title: "Chia lệnh VWAP chuẩn sàn HOSE và niêm phong dấu vết kiểm toán",
    summary:
      "Quyết định được chia lát lệnh lô 100 tránh trượt giá, giám sát vị thế mỗi 5 phút với 6 lớp cắt lỗ và lưu toàn bộ chuỗi quyết định bằng mã băm SHA-256 không thể sửa ngược.",
    accent: "#93C5FD",
    accentBg: "rgba(147, 197, 253, 0.14)",
    slabGradient: "linear-gradient(135deg, rgba(147,197,253,0.32), rgba(52,211,153,0.10) 58%, rgba(12,16,22,0.88))",
    agents: [
      {
        code: "10",
        name: "Thực thi VWAP HOSE",
        role: "Chia lát lệnh lô 100 theo bước giá sàn, không chạm kill-switch ATC",
        metricLabel: "Độ trượt giá",
        metricValue: "18 bps",
      },
      {
        code: "11",
        name: "Giám sát vị thế 5'",
        role: "Bảo vệ vị thế với hard stop −2% NAV và rà soát luận điểm trước 14:00",
        metricLabel: "Cắt lỗ cứng",
        metricValue: "−2% NAV",
      },
      {
        code: "12",
        name: "Kiểm toán SHA-256",
        role: "Niêm phong toàn bộ chuỗi chuyển giao tác tử và độ trễ kết nối sàn",
        metricLabel: "Tính toàn vẹn",
        metricValue: "Hợp lệ 100%",
      },
    ],
  },
]

export function AgentStack3D() {
  const [activeIdx, setActiveIdx] = useState(1)
  const current = AGENT_TIERS[activeIdx]

  return (
    <section
      id="agents"
      className="landing-cv-section relative scroll-mt-[84px] overflow-hidden border-b border-white/[0.08] bg-[#060709] py-20 lg:py-28"
    >
      {/* Faint structural grid background (Strata AI subtle backdrop) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)",
          backgroundSize: "64px 64px",
          maskImage: "radial-gradient(ellipse 75% 65% at 50% 45%, #000, transparent)",
          WebkitMaskImage: "radial-gradient(ellipse 75% 65% at 50% 45%, #000, transparent)",
        }}
      />

      <div className="relative z-10 mx-auto max-w-[1360px] px-5 sm:px-8 lg:px-10">
        {/* Heading + Phase Tabs */}
        <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <h2 className="text-[clamp(32px,4vw,54px)] font-semibold leading-[1.06] tracking-[-0.035em] text-[#f4f7fa]">
              Kiến trúc 12 tác tử xếp tầng.{" "}
              <em className="font-serif font-normal italic text-[#a4b0ba]">
                Không hộp đen.
              </em>
            </h2>
            <p className="mt-4 max-w-[58ch] text-[15.5px] leading-[1.65] text-[#a4b0ba]">
              Thay vì một điểm số mơ hồ, mỗi cơ hội đầu tư đi tuần tự qua 4 tầng kiểm định độc lập
              — bấm vào từng tầng kính để xem chuyển giao và tiêu chí chặn rủi ro bên trong.
            </p>
          </div>

          {/* 4-tier sequential selector (sequence carries true domain order 01→04) */}
          <div
            className="flex flex-wrap gap-2"
            role="tablist"
            aria-label="Chọn tầng kiến trúc 12 tác tử"
          >
            {AGENT_TIERS.map((tier, idx) => {
              const active = idx === activeIdx
              return (
                <button
                  key={tier.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveIdx(idx)}
                  className={`inline-flex items-center gap-2 rounded-[8px] border px-3.5 py-2 text-[13px] font-medium transition-all ${
                    active
                      ? "border-white/35 bg-white/[0.1] text-white shadow-[0_0_24px_rgba(255,255,255,0.08)]"
                      : "border-white/[0.1] bg-white/[0.025] text-[#9aa8b4] hover:border-white/25 hover:text-white"
                  }`}
                >
                  <span
                    className="font-mono text-[11.5px] font-semibold"
                    style={{ color: active ? tier.accent : "#8795a2" }}
                  >
                    {tier.index}
                  </span>
                  <span>{tier.phaseVn}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Main Split: 3D Isometric Glass Stack (Left) + Active Tier Dossier (Right) */}
        <div className="mt-14 grid grid-cols-1 items-center gap-12 lg:grid-cols-[1.02fr_0.98fr] lg:gap-14">
          {/* Strata AI 4-Tier 3D Isometric Stack */}
          <div className="strata-stage relative mx-auto flex min-h-[430px] w-full max-w-[580px] items-center justify-center sm:min-h-[490px]">
            {/* Ambient radial glow beneath stack synced to active tier (pure radial-gradient, 0px CSS blur pass!) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[460px] -translate-x-1/2 -translate-y-1/2"
              style={{
                background: `radial-gradient(closest-side, ${current.accent}2b 0%, ${current.accent}10 48%, transparent 100%)`,
              }}
            />

            {/* Floating Glass Callout 1: Benchmarking (Upper-Left, Strata AI spec) */}
            <div className="obs-glass-card pointer-events-none absolute left-0 top-3 z-30 hidden max-w-[248px] rounded-[13px] p-3.5 sm:block">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] border border-[#34d399]/35 bg-[#34d399]/12 text-[#34d399]">
                  <Network className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <div className="font-mono text-[11px] font-medium text-[#9ff0ec]">
                    Định chuẩn CSS
                  </div>
                  <div className="mt-0.5 text-[12.5px] font-medium leading-snug text-[#f4f7fa]">
                    Chấm 6 nhân tố định lượng &amp; hào kinh tế MOAT
                  </div>
                </div>
              </div>
            </div>

            {/* Floating Glass Callout 2: Red-Team Devil's Advocate (Lower-Right, Strata AI spec) */}
            <div className="obs-glass-card pointer-events-none absolute bottom-3 right-0 z-30 hidden max-w-[258px] rounded-[13px] p-3.5 sm:block">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] border border-[#f5b942]/35 bg-[#f5b942]/12 text-[#f5b942]">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <div className="font-mono text-[11px] font-medium text-[#fde68a]">
                    Phản biện Red-Team
                  </div>
                  <div className="mt-0.5 text-[12.5px] font-medium leading-snug text-[#f4f7fa]">
                    Devil&apos;s Advocate tấn công điểm mù trước khi duyệt lệnh
                  </div>
                </div>
              </div>
            </div>

            {/* Vertical optical data spine + animated luminous data packets running through all 4 slabs */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-12 bottom-12 z-10 w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-[#38bdf8]/55 to-transparent"
            >
              <span className="strata-spine-dot absolute -left-[2.5px] top-0 h-2.5 w-1.5 rounded-full bg-[#34d399] shadow-[0_0_12px_#34d399]" />
              <span
                className="strata-spine-dot absolute -left-[2.5px] top-0 h-2.5 w-1.5 rounded-full bg-[#ff6b2c] shadow-[0_0_12px_#ff6b2c]"
                style={{ animationDelay: "1.3s" }}
              />
            </div>

            {/* Four Isometric Translucent Glass Slabs — Fixed coordinates (0px shift on hover!) */}
            <div className="relative h-[366px] w-[260px] sm:h-[396px] sm:w-[320px]">
              {AGENT_TIERS.map((tier, idx) => {
                const isActive = idx === activeIdx
                const fixedTop = idx * 68 + 18

                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    onMouseEnter={() => setActiveIdx(idx)}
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
                    {/* Internal geometric micro-surface unique per slab */}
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

                    {/* Sweeping light shimmer on active slab */}
                    {isActive && (
                      <div
                        aria-hidden="true"
                        className="strata-shimmer-line pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent"
                      />
                    )}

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

          {/* Right Active Tier Dossier Inspector — CSS Grid 1/1 stack locks exact height across all 4 tiers (0px shift!) */}
          <div className="obs-glass-card rounded-[16px] p-6 sm:p-8">
            <div className="grid grid-cols-1 grid-rows-1">
              {AGENT_TIERS.map((tier, idx) => {
                const isActive = idx === activeIdx
                return (
                  <div
                    key={tier.id}
                    aria-hidden={!isActive}
                    className={`col-start-1 row-start-1 flex flex-col justify-between transition-opacity duration-200 ${
                      isActive
                        ? "visible z-10 opacity-100"
                        : "invisible pointer-events-none z-0 opacity-0 select-none"
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="inline-flex items-center gap-2 rounded-full border border-white/14 bg-white/[0.04] px-3 py-1 font-mono text-[12px]">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: tier.accent }}
                          />
                          <span style={{ color: tier.accent }}>Tầng {tier.index} / 04</span>
                          <span className="text-[#a4b0ba]">· {tier.phaseVn}</span>
                        </div>
                        <span className="font-mono text-[12px] text-[#8795a2]">
                          3 tác tử chuyên trách
                        </span>
                      </div>

                      <h3 className="mt-5 text-[23px] font-semibold leading-[1.22] tracking-[-0.025em] text-[#f4f7fa] sm:text-[26px]">
                        {tier.title}
                      </h3>
                      <p className="mt-3 text-[14.5px] leading-[1.68] text-[#a4b0ba]">
                        {tier.summary}
                      </p>

                      {/* 3 Agents in Tier — clean ruled rows */}
                      <div className="mt-6 divide-y divide-white/[0.08] border-y border-white/[0.08]">
                        {tier.agents.map((agent) => (
                          <div
                            key={agent.code}
                            className="flex flex-col justify-between gap-2.5 py-4 sm:flex-row sm:items-center sm:gap-4"
                          >
                            <div className="flex items-start gap-3">
                              <span
                                className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-[6px] font-mono text-[11.5px] font-semibold"
                                style={{
                                  backgroundColor: tier.accentBg,
                                  color: tier.accent,
                                }}
                              >
                                {agent.code}
                              </span>
                              <div>
                                <div className="text-[14.5px] font-semibold text-[#f4f7fa]">
                                  {agent.name}
                                </div>
                                <div className="mt-0.5 text-[13px] leading-snug text-[#9aa8b4]">
                                  {agent.role}
                                </div>
                              </div>
                            </div>
                            <div className="shrink-0 pl-10 text-left sm:pl-0 sm:text-right">
                              <div className="text-[11px] text-[#8795a2]">{agent.metricLabel}</div>
                              <div className="tnum font-mono text-[13.5px] font-semibold text-[#f4f7fa]">
                                {agent.metricValue}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-[#9aa8b4]">
                      <span className="inline-flex items-center gap-1.5 text-[#34d399]">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Chuyển giao có dấu vết · Minh họa luồng chuẩn</span>
                      </span>
                      <button
                        type="button"
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => setActiveIdx((prev) => (prev + 1) % AGENT_TIERS.length)}
                        className="inline-flex items-center gap-1.5 font-medium text-[#f4f7fa] transition-colors hover:text-[#34d399]"
                      >
                        <span>Xem tầng kế tiếp</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
