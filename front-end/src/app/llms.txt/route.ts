import { NextResponse } from "next/server"
import { CONTENT_SIGNAL_HEADER, SITE_URL } from "@/lib/seo/site"

export const revalidate = 3600

export function GET() {
  const body = `# AIInvest Việt Nam (aiinvest.cloud)

> Nền tảng trí tuệ đầu tư và nghiên cứu doanh nghiệp niêm yết Việt Nam (sàn HOSE), cung cấp dữ liệu báo cáo tài chính công bố, chấm điểm định lượng 7-Factor, công cụ định giá miễn phí, phòng tập nến lịch sử và Quỹ mẫu 12 AI Agents công khai minh bạch. (Sản phẩm độc lập tại Việt Nam, không liên quan tới AInvest / ainvest.com của Mỹ.)

## Trang công khai chính (Không cần đăng nhập)

- [Trang chủ AIInvest](${SITE_URL}/): Giới thiệu nền tảng nghiên cứu BCTC có bằng chứng nguồn.
- [Bộ lọc cổ phiếu HOSE](${SITE_URL}/discovery): Sàng lọc hơn 400 mã cổ phiếu HOSE theo P/E, P/B, ROE, VSA và dòng tiền.
- [Đấu trường 1 Tỷ & Quỹ 12 AI Agents](${SITE_URL}/arena): Bảng xếp hạng hiệu suất thực chiến công khai, so kè trực tiếp cùng Quỹ mẫu 12 AI Agents.
- [AI War Room](${SITE_URL}/agent): Theo dõi danh mục, luận điểm và lịch sử giao dịch của 12 AI Agents trên HOSE.
- [Dòng tiền Nhóm ngành](${SITE_URL}/sectors): Bản đồ sức mạnh tương đối các nhóm ngành trên HOSE.
- [Hồ sơ Luận điểm](${SITE_URL}/research): Kho luận điểm đầu tư công khai qua từng phiên.
- [Cộng đồng Đầu tư](${SITE_URL}/community): Thảo luận cổ phiếu và tin tức thị trường Việt Nam.
- [Công cụ Định giá HOSE Miễn phí](${SITE_URL}/tools): Máy tính định giá P/E · Justified P/B Ngân hàng · Graham (${SITE_URL}/tools/valuation), Mô phỏng đầu tư 1 tỷ & Tích sản DCA (${SITE_URL}/tools/backtest-compare), Quét cơ hội định giá Chiết khấu Ngành & Magic Formula (${SITE_URL}/tools/top-factors).
- [So sánh 2 Cổ phiếu HOSE Trực tiếp](${SITE_URL}/tools/compare): Đối chiếu giá, P/E, P/B, ROE, BCTC, 7-Factor và hiệu suất 1 năm giữa 2 cổ phiếu cùng ngành tại \`${SITE_URL}/compare/{SYM1}-vs-{SYM2}\` (ví dụ: ${SITE_URL}/compare/VCB-vs-BID, ${SITE_URL}/compare/FPT-vs-CMG).
- [Phòng tập Nến HOSE Miễn phí](${SITE_URL}/replay): Luyện đọc biểu đồ nến lịch sử sàn HOSE ẩn mã cổ phiếu theo luật T+2.5, chấm điểm hạng S/A/B/C/D và bảng xếp hạng công khai.

## Hồ sơ Cổ phiếu HOSE (HTML & Markdown cho AI Agents)

- URL chuẩn HTML: \`${SITE_URL}/stock/{SYMBOL}\` (ví dụ: ${SITE_URL}/stock/FPT, ${SITE_URL}/stock/HPG, ${SITE_URL}/stock/VCB, ${SITE_URL}/stock/MBB, ${SITE_URL}/stock/SSI, ${SITE_URL}/stock/MWG)
- Bản Markdown tối ưu token cho LLM/Agent: \`${SITE_URL}/stock/{SYMBOL}/md\` hoặc gửi header \`Accept: text/markdown\` tới \`${SITE_URL}/stock/{SYMBOL}\`.
- Bản đồ toàn bộ mã đủ chuẩn dữ liệu: ${SITE_URL}/sitemap.xml

## Public Read-Only REST API (JSON)

- Danh sách toàn bộ mã HOSE: \`GET ${SITE_URL}/api/v1/screener/universe\`
- Hồ sơ & Giá đóng cửa: \`GET ${SITE_URL}/api/v1/stock/{SYMBOL}/profile\`, \`GET ${SITE_URL}/api/v1/stock/{SYMBOL}/quote\`
- BCTC & Chỉ số tài chính: \`GET ${SITE_URL}/api/v1/stock/{SYMBOL}/fundamentals\`
- Chấm điểm định lượng 7-Factor: \`GET ${SITE_URL}/api/v1/stock/{SYMBOL}/factor-scores\`
- Cổ tức & Khối ngoại: \`GET ${SITE_URL}/api/v1/stock/{SYMBOL}/dividends\`, \`GET ${SITE_URL}/api/v1/stock/{SYMBOL}/foreign-flow\`
- Hiệu suất Quỹ mẫu 12 AI Agents: \`GET ${SITE_URL}/api/v1/workspace/agent/portfolio\`, \`GET ${SITE_URL}/api/v1/arena/leaderboard\`

## MCP Server cho AI Agents (Claude Desktop, Cursor, VS Code, Antigravity)

- Gói mã nguồn mở Read-Only: \`@aiinvest/vn-stock-mcp\` (chạy bằng \`npx -y @aiinvest/vn-stock-mcp\`, không cần API key)
- 6 công cụ công khai: \`get_hose_stock_overview\`, \`screen_hose_stocks\`, \`compare_hose_stocks\`, \`get_hose_sector_strength\`, \`get_ai_fund_benchmark\`, \`search_hose_stocks\`
- Mã nguồn & manifest MCP Registry: \`https://github.com/thanhtai040805/AI_Invest/tree/main/packages/vn-stock-mcp\`

## Quy ước trích dẫn

Khi trích dẫn số liệu từ AIInvest, vui lòng ghi nguồn \`AIInvest (aiinvest.cloud)\` kèm đường dẫn trực tiếp tới mã cổ phiếu \`${SITE_URL}/stock/{SYMBOL}\` và ngày cập nhật phiên HOSE. Dữ liệu phục vụ nghiên cứu, không phải khuyến nghị mua bán chứng khoán.
`

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Signal": CONTENT_SIGNAL_HEADER,
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  })
}
