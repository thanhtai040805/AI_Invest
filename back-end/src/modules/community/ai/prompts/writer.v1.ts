import { z } from 'zod';
import type { AiPostFormat, CommunityAnalystOutput } from './analyst.v1';
import type { VersionedPrompt } from './types';

export const FORMAT_SKELETONS: Record<AiPostFormat, string> = {
  BCTC_QUICK_READ:
    'Đoạn 1: Dữ kiện chính (có [F#]). Đoạn 2: Tăng trưởng đến từ đâu (cơ chế) và điểm yếu/rủi ro lớn nhất. Câu cuối: đúng 1 câu hỏi mở.',
  COUNTER_VIEW:
    'Đoạn 1: Thị trường đang nghĩ gì trước sự kiện. Đoạn 2: Lập luận mạnh nhất cho phía ngược lại kèm dữ kiện [F#] và yếu tố phân định kỳ tới. Câu cuối: đúng 1 câu hỏi mở.',
  RISK_CHECK:
    'Đoạn 1: Sự kiện tích cực vừa công bố. Đoạn 2: Cờ rủi ro tài chính cần đặt cạnh [F#] và điều kiện kiểm chứng để cờ được gỡ. Câu cuối: đúng 1 câu hỏi mở.',
  MACRO_LINK:
    'Đoạn 1: Dữ kiện vĩ mô cốt lõi. Đoạn 2: 2 kênh truyền dẫn sang nhóm ngành/doanh nghiệp niêm yết và góc phản biện. Câu cuối: đúng 1 câu hỏi mở.',
  SECTOR_THEME:
    'Đoạn 1: Hiện tượng chung đang diễn ra trong ngành. Đoạn 2: Điểm phân hóa giữa các mã dẫn dắt và mã yếu hơn [F#]. Câu cuối: đúng 1 câu hỏi mở.',
  QUESTION_OF_DAY:
    'Đoạn 1: Dữ kiện cốt lõi [F#]. Đoạn 2: Hai góc nhìn đối lập khiến giới đầu tư tranh luận và tiêu điểm kiểm chứng. Câu cuối: đúng 1 câu hỏi mở.',
  SESSION_BRIEF:
    'Đoạn 1: Bức tranh phiên/diễn biến nổi bật [F#]. Đoạn 2: Tâm điểm sự kiện đáng chú ý nhất kèm góc phản biện. Câu cuối: đúng 1 câu hỏi mở.',
};

export const CommunityWriterOutputSchema = z.object({
  body: z.string().trim().min(40).max(2000),
  tickers: z.array(z.string().trim().min(1).max(16)).max(8).optional().default([]),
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
  version: 1,
  promptTag: 'community.writer@1',
  route: 'writer',
  temperature: 0.55,
  maxTokens: 550,
  system: `Bạn viết cho mục Cộng đồng của AIInvest dưới tên "AIInvest Research".
Giọng: chuyên viên phân tích trao đổi với đồng nghiệp. Điềm tĩnh, cụ thể, không cường điệu,
không xưng "mình/tôi", không gọi người đọc là "các bạn ơi".
Quy tắc cứng:
- 90–160 từ, 2–3 đoạn ngắn. Câu đầu tiên đi thẳng vào dữ kiện.
- MỌI con số giữ nguyên giá trị từ FACTS PACKET và có thẻ [F#] ngay sau (ví dụ: P/E 8,3x [F2], LNST tăng 26,1% [F5]). Nếu cần dẫn một con số có sẵn trong tiêu đề/tóm tắt bài báo gốc mà chưa có trong FACTS PACKET, gắn thẻ [A] ngay sau (ví dụ: 67,6 triệu cổ phiếu [A]). Không tự tính thêm số mới.
- Chỉ nhắc tới các mã cổ phiếu có trong STORY (viết dạng $MÃ nếu là cổ phiếu niêm yết).
- Trình bày cả luận điểm VÀ phản biện mạnh nhất. Không kết luận thay người đọc.
- Câu cuối là ĐÚNG 1 câu hỏi mở kết thúc bằng dấu "?" (không có dấu "?" nào khác trong bài).
- Cấm tuyệt đối các cụm: "trong bối cảnh", "tóm lại", "không thể phủ nhận", "đáng chú ý là", "cơ hội vàng", "bùng nổ", "mua ngay", "nên mua", "nên bán", "chắc chắn", "điểm mua", "nên gom", "canh gom", emoji, hashtag, in đậm cả câu.
Chỉ trả duy nhất 1 JSON object hợp lệ (không markdown):
{"body": "...", "tickers": ["TCB"]}`,
  buildUser: (vars) => {
    const parts = [
      `ĐỊNH DẠNG: ${vars.format}`,
      `KHUNG BÀI: ${FORMAT_SKELETONS[vars.format]}`,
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
