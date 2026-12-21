import NextLink from "next/link"
import { ArrowUpRight } from "lucide-react"
import { formatSectorName } from "@/lib/sector-weights"
import { fetchStockUniverse, formatDateVi, isIndexableStock } from "@/lib/seo/stock-data"
import { generateTopSectorComparisonPairs, pickDiverseQuickPairs } from "@/lib/seo/compare-pure"
import { SITE_URL } from "@/lib/seo/site"
import { ToolsSubHeader } from "../../tools/_components/ToolsSubHeader"
import { ToolsGeoSection } from "../../tools/_components/ToolsGeoSection"
import { ComparePairPicker } from "./ComparePairPicker"

const CANONICAL = `${SITE_URL}/tools/compare`

export async function CompareHubView() {
  const universe = await fetchStockUniverse()
  const qualified = universe.stocks.filter((s) => isIndexableStock(s))
  const pairs = generateTopSectorComparisonPairs(qualified, 72)
  const asOfLabel = universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"

  const bySector = new Map<string, typeof pairs>()
  for (const p of pairs) {
    const arr = bySector.get(p.sector)
    if (arr) arr.push(p)
    else bySector.set(p.sector, [p])
  }
  const sectorGroups = Array.from(bySector.entries())

  const defaultA = pairs[0]?.symbolA || qualified[0]?.symbol || ""
  const defaultB = pairs[0]?.symbolB || qualified[1]?.symbol || ""

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader
        activeTab="compare"
        metaText={`${pairs.length} cặp cùng ngành nổi bật · Phiên ${asOfLabel}`}
      />

      <ComparePairPicker
        initialA={defaultA}
        initialB={defaultB}
        quickPairs={pickDiverseQuickPairs(pairs, 6)}
      />

      <div className="flex-1 divide-y divide-line">
        {sectorGroups.map(([sectorCode, sectorPairs]) => (
          <section key={sectorCode} className="px-5 py-4 lg:px-6 space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-ink">
                So sánh cổ phiếu ngành {formatSectorName(sectorCode)}
              </h2>
              <span className="font-mono text-[11px] text-muted tnum">
                {sectorPairs.length} cặp tiêu biểu
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
              {sectorPairs.map((pair) => (
                <NextLink
                  key={pair.slug}
                  href={`/compare/${encodeURIComponent(pair.slug)}`}
                  className="group flex items-center justify-between gap-2 rounded-[6px] border border-line bg-paper/35 px-3 py-2 text-[12.5px] font-mono font-semibold text-ink hover:border-mineral hover:bg-soft/50 transition-colors"
                >
                  <span>
                    <span className="text-mineral">{pair.symbolA}</span>{" "}
                    <span className="text-muted font-sans font-normal text-[11px]">vs</span>{" "}
                    <span className="text-gold">{pair.symbolB}</span>
                  </span>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 text-muted group-hover:text-mineral transition-colors shrink-0"
                    aria-hidden="true"
                  />
                </NextLink>
              ))}
            </div>
          </section>
        ))}
      </div>

      <ToolsGeoSection
        appName="Công cụ So sánh 2 Cổ phiếu HOSE — AIInvest Việt Nam"
        appDescription={`So sánh trực diện bất kỳ hai mã cổ phiếu nào trên sàn HOSE (${qualified.length} doanh nghiệp đạt chuẩn phiên ${asOfLabel}) theo định giá P/E, P/B, ROE, BCTC, điểm 7-Factor và hiệu suất 1 năm.`}
        canonicalUrl={CANONICAL}
        heading="So sánh Cổ phiếu Cùng ngành trên sàn HOSE (AIInvest Việt Nam)"
        answerFirstSummary={`Công cụ So sánh 2 Cổ phiếu của AIInvest Việt Nam (aiinvest.cloud) tự động đối chiếu trực tiếp ${qualified.length} mã HOSE cập nhật phiên ${asOfLabel} trên các tiêu chí định giá P/E, P/B, ROE, chất lượng BCTC, điểm 7-Factor và đường cong hiệu suất tương đối 1 năm.`}
        faqs={[
          {
            question: "Vì sao nên so sánh hai cổ phiếu trong cùng một nhóm ngành trên HOSE?",
            answer:
              "Mỗi nhóm ngành có cấu trúc vốn và biên lợi nhuận rất khác nhau (ví dụ Ngân hàng có đòn bẩy tiền gửi cao nên so P/B & ROE, trong khi Công nghệ và Bán lẻ ưu tiên P/E, tăng trưởng doanh thu và biên lợi nhuận gộp).",
          },
          {
            question: "Có thể so sánh hai mã HOSE bất kỳ không có trong danh sách gợi ý không?",
            answer:
              "Có — chỉ cần nhập trực tiếp hai mã cổ phiếu vào thanh tìm kiếm phía trên hoặc truy cập URL dạng aiinvest.cloud/compare/MÃ1-vs-MÃ2 để hệ thống tự dựng bảng đối chiếu và biểu đồ ngay lập tức.",
          },
          {
            question: "Dữ liệu so sánh có thể tải thành ảnh chia sẻ không?",
            answer:
              "Có — bên trong mỗi trang so sánh chi tiết đều có nút Tải ảnh PNG (1200×630) tổng hợp nhanh P/E, ROE và hiệu suất để bạn gửi thảo luận nhanh trên Zalo, Facebook hoặc diễn đàn đầu tư.",
          },
        ]}
        relatedLinks={[
          { label: "Máy tính Định giá Cổ phiếu & Ma trận 5×5", href: "/tools/valuation" },
          { label: "Quét Cơ hội Định giá (Magic Formula & Justified P/B)", href: "/tools/top-factors" },
          { label: "Mô phỏng Đầu tư 1 Tỷ & Tích sản DCA", href: "/tools/backtest-compare" },
        ]}
      />
    </article>
  )
}
