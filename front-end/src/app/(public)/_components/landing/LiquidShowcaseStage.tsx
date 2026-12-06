"use client"

import { useState } from "react"
import { ArrowUpRight, Sparkles, Pause, Play } from "lucide-react"
import { LiquidMembraneCanvas, type LiquidMembraneMode } from "./LiquidMembraneCanvas"

interface LiquidShowcaseStageProps {
  onNavigate: (to: string) => void
}

const FPT_SOURCE = "https://fpt.com/en/news/fpt-recorded-profit-before-tax-of-vnd-6-166-billion-representing-year-on-year-growth-of-18-5"

const QUESTIONS = [
  {
    label: "Đọc tăng trưởng",
    title: "Doanh thu tăng. Lợi nhuận có theo kịp?",
    answer: "Trong 6 tháng đầu năm 2025, doanh thu FPT tăng 11,4% so với cùng kỳ, đạt 32.683 tỷ đồng. Lợi nhuận trước thuế tăng nhanh hơn, ở mức 18,5%, đạt 6.166 tỷ đồng. Lợi nhuận đang tăng tốt hơn quy mô doanh thu trong kỳ này.",
    caveat: "Một kỳ báo cáo chưa đủ để xác nhận xu hướng dài hạn. Cần xem cơ cấu lợi nhuận và so sánh nhiều kỳ để đánh giá tính bền vững.",
  },
  {
    label: "Nhìn về cổ đông",
    title: "Phần lợi nhuận thuộc về cổ đông tăng ra sao?",
    answer: "Lợi nhuận sau thuế thuộc cổ đông công ty mẹ đạt 4.432 tỷ đồng, tăng 20,7% so với cùng kỳ. Chỉ tiêu này giúp tách phần lợi nhuận thuộc về cổ đông FPT khỏi tổng lợi nhuận trước thuế 6.166 tỷ đồng của tập đoàn.",
    caveat: "Lợi nhuận kế toán không đồng nghĩa với tiền mặt hay cổ tức. Cần đối chiếu lưu chuyển tiền tệ và chính sách phân phối lợi nhuận.",
  },
  {
    label: "Đặt câu hỏi tiếp",
    title: "Số liệu tích cực. Còn điều gì chưa biết?",
    answer: "Kết quả 6 tháng giúp hiểu doanh nghiệp đã tăng trưởng thế nào. Để đánh giá cổ phiếu ở một mức giá cụ thể, cần thêm giả định về tăng trưởng tương lai, chất lượng dòng tiền và mức định giá.",
    caveat: "Điều gì có thể làm tăng trưởng chậm lại? Lợi nhuận có chuyển thành tiền? Mức giá đang phản ánh kỳ vọng nào?",
  },
]

const METRICS: Array<LiquidMembraneMode & { value: string; label: string; context: string; heading: string }> = [
  { value: "+18,5%", label: "Lợi nhuận trước thuế so với cùng kỳ", context: "6.166 tỷ đồng · 6 tháng đầu năm 2025", heading: "Lợi nhuận tăng nhanh hơn doanh thu.", colorA: [1, 0.44, 0.16], colorB: [0.16, 0.78, 1], morphSeed: 0 },
  { value: "+20,7%", label: "LNST thuộc cổ đông công ty mẹ", context: "4.432 tỷ đồng · 6 tháng đầu năm 2025", heading: "Đọc phần lợi nhuận thuộc về cổ đông.", colorA: [1, 0.68, 0.18], colorB: [0.18, 0.88, 0.6], morphSeed: 1.7 },
  { value: "3", label: "Câu hỏi cần kiểm tra tiếp", context: "Tăng trưởng · Dòng tiền · Định giá", heading: "Một kỳ báo cáo là điểm khởi đầu.", colorA: [0.18, 0.88, 0.6], colorB: [0.22, 0.72, 1], morphSeed: 3.4 },
]

export function LiquidShowcaseStage({ onNavigate }: LiquidShowcaseStageProps) {
  const [selected, setSelected] = useState(0)
  const [paused, setPaused] = useState(false)
  const question = QUESTIONS[selected]
  const metric = METRICS[selected]

  return (
    <section id="ai-showcase" className="relative scroll-mt-[84px] overflow-hidden border-b border-white/[0.08] bg-black py-16 lg:py-28" aria-labelledby="research-heading">
      <div className="mx-auto max-w-[1320px] px-5 sm:px-8 lg:px-10">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <h2 id="research-heading" className="max-w-3xl text-[clamp(28px,3.2vw,44px)] font-semibold leading-[1.15] tracking-[-0.034em] text-white">
            Đọc doanh nghiệp qua từng câu hỏi.<br />
            <em className="font-serif font-normal italic text-[#b2c4d6]">Có lập luận. Có nguồn để đối chiếu.</em>
          </h2>
          <button type="button" onClick={() => onNavigate("/signup")} className="lm-btn lm-btn-ghost h-11 self-start px-5 text-[13.5px] lg:self-end">
            <Sparkles className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
            Tạo tài khoản <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="relative mt-10 overflow-hidden rounded-[24px] border border-white/[0.1] bg-black">
          <LiquidMembraneCanvas mode={metric} paused={paused} />
          <div className="relative z-10 flex flex-col p-5 sm:p-10 lg:min-h-[620px] lg:p-14">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-3 rounded-full border border-white/14 bg-[#06090f]/90 px-4 py-2">
                <span className="font-mono text-[13px] font-bold text-white">FPT</span>
                <span className="text-[13px] text-[#b4c4d4]">Tập đoàn FPT</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="rounded-full border border-white/10 bg-[#06090f]/90 px-3 py-2 text-[12px] text-[#c2cfdc]">Mẫu biên soạn · 6T/2025</span>
                <button type="button" onClick={() => setPaused((value) => !value)} aria-pressed={paused} aria-label={paused ? "Tiếp tục hiệu ứng liquid" : "Tạm dừng hiệu ứng liquid"} className="grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-black/60 text-[#c2cfdc] hover:text-white motion-reduce:hidden">
                  {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
                </button>
              </div>
            </div>

            <div role="group" aria-label="Chọn câu hỏi phân tích mẫu" className="order-1 mt-6 flex flex-wrap gap-2 border-t border-white/10 pt-5 lg:order-3 lg:mt-auto lg:justify-center">
              {QUESTIONS.map((item, index) => (
                <button key={item.label} type="button" aria-pressed={selected === index} aria-controls="research-answer" onClick={() => setSelected(index)}
                  className={`min-h-11 rounded-full border px-4 py-2 font-mono text-[12px] transition-colors ${selected === index ? "border-white/45 bg-white font-semibold text-[#05070b] shadow-[0_0_24px_rgba(255,255,255,0.28)]" : "border-white/14 bg-[#06090f]/90 text-[#b4c4d4] hover:border-white/30 hover:text-white"}`}>
                  {item.label}
                </button>
              ))}
            </div>

            <div id="research-answer" aria-live="polite" aria-atomic="true" className="order-2 grid grid-cols-1 items-center gap-8 py-8 [text-shadow:0_2px_18px_rgba(0,0,0,0.92),0_1px_4px_rgba(0,0,0,0.95)] lg:grid-cols-[0.95fr_1.05fr] lg:gap-16 lg:py-12">
              <div>
                <p className="max-w-[30ch] font-serif text-[22px] italic leading-[1.4] text-[#dce7f2] sm:text-[25px]">{question.title}</p>
                <p className="tnum mt-7 font-mono text-[clamp(48px,5.4vw,72px)] font-semibold leading-none tracking-[-0.04em] text-white">{metric.value}</p>
                <p className="mt-3 text-[14px] font-medium text-[#c2cfdc]">{metric.label}</p>
                <p className="mt-2 font-mono text-[12px] leading-relaxed text-[#6ee7b7]">{metric.context}</p>
              </div>
              <div className="lg:pl-6">
                <h3 className="text-[24px] font-semibold leading-[1.25] tracking-[-0.025em] text-white sm:text-[27px]">{metric.heading}</h3>
                <p className="mt-4 text-[15px] leading-[1.75] text-[#c2cfdc]">{question.answer}</p>
                <p className="mt-5 border-l-2 border-[#ff9a6b]/60 pl-4 text-[13px] leading-[1.7] text-[#b4c4d4]">
                  <span className="font-medium text-[#ffbc99]">Đọc tiếp: </span>{question.caveat}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-col justify-between gap-4 text-[12px] leading-[1.7] text-[#9fb0c0] sm:flex-row sm:items-start">
          <p className="max-w-[76ch]">
            Ví dụ biên soạn từ công bố FPT ngày 17/07/2025. Dữ liệu lịch sử, không phải kết quả AI trực tiếp hay khuyến nghị mua bán.
          </p>
          <a href={FPT_SOURCE} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 shrink-0 items-center gap-2 text-[#dce7f2] underline decoration-white/30 underline-offset-4 hover:decoration-white">
            Đọc công bố gốc <ArrowUpRight size={15} aria-hidden="true" /><span className="sr-only"> (mở trong tab mới)</span>
          </a>
        </div>
      </div>
    </section>
  )
}
