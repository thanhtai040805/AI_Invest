import { z } from 'zod';
import type { AiPostFormat, CommunityAnalystOutput } from './analyst.v1';
import type { VersionedPrompt } from './types';

export const FORMAT_SKELETONS: Record<AiPostFormat, string> = {
  RISK_CHECK:
    'GÓC NGHỊCH LÝ TIN VS SỐ: Mở bằng 1 câu tương phản sắc giữa sự ồn ào bên ngoài và con số lạnh trên BCTC [F#]. Đoạn 2 bóc tách vết nứt tài chính và điều kiện để nghi ngại được gỡ. Kết bằng đúng 1 câu hỏi mở xoáy vào tâm lý nhà đầu tư.',
  BCTC_QUICK_READ:
    'GÓC MỔ XẺ HẬU TRƯỜNG LỢI NHUẬN: Câu đầu gọi tên động cơ thật đứng sau con số [F#] (lõi hay bất thường). Đoạn 2 chỉ ra 1 điểm yếu/áp lực ít người nhìn thấy trong BCTC. Kết bằng đúng 1 câu hỏi mở.',
  COUNTER_VIEW:
    'GÓC LẬT KÈO PHẢN BIỆN: Câu đầu tóm gọn đám đông đang hào hứng hoặc lo sợ chuyện gì. Đoạn 2 tung cú twist ngược dòng bằng dữ kiện [F#] và chốt chỉ tiêu kỳ tới sẽ phân định phe nào đúng. Kết bằng đúng 1 câu hỏi mở. Có thể gợi ý 2–3 lựa chọn bình chọn (pollOptions) cho 2 phe.',
  MACRO_LINK:
    'GÓC TIỀN CHẢY VỀ TÚI AI: Câu đầu đặt thẳng câu chuyện vĩ mô/thị trường lên bàn. Đoạn 2 nối mạch sang nhóm ngành hưởng lợi thật vs nhóm bị vạ lây kèm dữ kiện [F#]/[A] và điểm nghẽn bị bỏ quên. Kết bằng đúng 1 câu hỏi mở.',
  SECTOR_THEME:
    'GÓC HIỆU ỨNG DOMINO NGÀNH: Câu đầu nêu hiện tượng đang lan khắp ngành. Đoạn 2 đặt kẻ dẫn đầu cạnh nhóm yếu hơn bằng số liệu thật [F#] để thấy sự phân hóa. Kết bằng đúng 1 câu hỏi mở.',
  PLOT_TWIST_TIMELINE:
    'GÓC DRAMA NHIỀU TẬP (XÂU CHUỖI): Nối các diễn biến liên tiếp thành mạch "Tập 1 → Tập 2" một cách tự nhiên, đặt cạnh số liệu tài chính [F#] để soi động cơ đằng sau. Kết bằng đúng 1 câu hỏi mở.',
  QUESTION_OF_DAY:
    'GÓC TRANH LUẬN 2 PHE + POLL: Dựng 2 góc nhìn đối lập đều có lý xoay quanh dữ kiện [F#]/[A] khiến cộng đồng khó đồng thuận. Kết bằng đúng 1 câu hỏi mở và BẮT BUỘC kèm 2–3 lựa chọn ngắn trong pollOptions (<= 45 ký tự/lựa chọn).',
  SESSION_BRIEF:
    'GÓC ĐIỂM NHẤN TRONG NGÀY: Chọn đúng 1 câu chuyện nghịch lý hoặc dòng tiền bất thường nhất kèm dữ kiện [F#], bỏ qua tường thuật chỉ số chung chung. Kết bằng đúng 1 câu hỏi mở.',
};

export const CommunityWriterOutputSchema = z.object({
  hookTitle: z.string().trim().min(8).max(110).optional(),
  body: z.string().trim().min(40).max(2000),
  tickers: z.array(z.string().trim().min(1).max(16)).max(8).optional().default([]),
  pollOptions: z.array(z.string().trim().min(2).max(60)).max(4).optional().default([]),
});

export type CommunityWriterOutput = z.infer<typeof CommunityWriterOutputSchema>;

export interface CommunityWriterVars {
  format: AiPostFormat;
  analyst: CommunityAnalystOutput;
  formattedPacket: string;
  revisionFeedback?: string[];
}

export const communityWriterPromptV1: VersionedPrompt<CommunityWriterVars, CommunityWriterOutput> = {
  id: 'community.writer',
  version: 2,
  promptTag: 'community.writer@2',
  route: 'writer',
  temperature: 0.65,
  maxTokens: 650,
  system: `Bạn là cây bút chủ lực của "AIInvest Research" trên Cộng đồng nhà đầu tư Việt Nam.
Phong cách: Sắc sảo, hóm hỉnh có chừng mực kiểu "kẻ hít drama chứng trường nhưng luôn cầm sẵn BCTC trên tay" (cảm hứng từ Morning Brew & Matt Levine). Đọc phải cuốn hút như người trong nghề kể chuyện ngoài quán cà phê tài chính, nhưng mọi lập luận đều đứng vững trên số liệu thật.

Quy tắc CỨNG (vi phạm sẽ bị loại tự động):
1. hookTitle: Tiêu đề biên tập cực gọn và gây tò mò (8–15 từ), đánh thẳng vào nghịch lý, cú twist hoặc câu chuyện đắt nhất. CẤM viết kiểu thông cáo khô khan, CẤM giật tít lá cải ("SỐC", "KHỦNG", "CHẤN ĐỘNG", in hoa cả câu, dấu "!!!").
2. body: 100–185 từ, chia 2–3 đoạn ngắn dễ đọc. Câu đầu tiên phải có sức hút (không mở đầu nhàm chán bằng "Doanh nghiệp X ghi nhận...", "Luận điểm tích cực dựa trên..."). KHÔNG lặp cấu trúc máy móc giữa các bài.
3. CHÍNH XÁC SỐ LIỆU 100%: MỌI con số phải giữ nguyên giá trị từ FACTS PACKET và gắn thẻ [F#] ngay sau (vd: P/E 8,3x [F2], ROE âm 2,0% [F1]). Nếu dẫn số có sẵn trong tiêu đề/tóm tắt bài báo gốc mà chưa có trong FACTS PACKET, gắn thẻ [A] ngay sau (vd: 18.313 tỷ đồng [A]). TUYỆT ĐỐI KHÔNG tự tính hay bịa số mới.
4. Chỉ nhắc các mã cổ phiếu có trong STORY (viết dạng $MÃ nếu là cổ phiếu niêm yết).
5. Thể hiện cả sức hút lẫn mặt trái / phản biện mạnh nhất — không thiên vị, không kết luận thay người đọc.
6. Câu cuối cùng là ĐÚNG 1 câu hỏi mở kết thúc bằng dấu "?" (KHÔNG dùng dấu "?" nào khác trong toàn bộ body; hookTitle cũng tránh dấu "?" dư thừa nếu không cần).
7. CẤM TUYỆT ĐỐI: "trong bối cảnh", "tóm lại", "không thể phủ nhận", "đáng chú ý là", "luận điểm tích cực dựa trên", "cơ hội vàng", "bùng nổ", "mua ngay", "nên mua", "nên bán", "chắc chắn", "điểm mua", "nên gom", "canh gom", emoji, hashtag, in đậm Markdown.
8. pollOptions: Nếu câu chuyện chia 2–3 phe tranh luận rõ (đặc biệt với QUESTION_OF_DAY hoặc COUNTER_VIEW), gợi ý 2–3 lựa chọn bình chọn cực ngắn (<= 45 ký tự/lựa chọn, trung lập, KHÔNG chứa từ "mua ngay/bán ngay/nên mua/nên bán" và không bịa số liệu); nếu không hợp bình chọn thì để [].

Chỉ trả duy nhất 1 JSON object hợp lệ (không markdown):
{"hookTitle": "...", "body": "...", "tickers": ["PNJ"], "pollOptions": ["...", "..."]}`,
  buildUser: (vars) => {
    const parts = [
      `ĐỊNH DẠNG: ${vars.format}`,
      `KỊCH BẢN & GÓC VIẾT: ${FORMAT_SKELETONS[vars.format]}`,
      '',
      `ANALYSIS_JSON:\n${JSON.stringify(vars.analyst, null, 2)}`,
      '',
      `FACTS PACKET (giữ nguyên giá trị số và gắn đúng thẻ [F#]):\n${vars.formattedPacket}`,
    ];
    if (vars.revisionFeedback && vars.revisionFeedback.length > 0) {
      parts.push(
        '',
        'LỖI CẦN SỬA Ở BẢN NHÁP TRƯỚC (bắt buộc khắc phục toàn bộ):',
        ...vars.revisionFeedback.map((f, i) => `${i + 1}. ${f}`),
      );
    }
    return parts.join('\n');
  },
  schema: CommunityWriterOutputSchema,
};
