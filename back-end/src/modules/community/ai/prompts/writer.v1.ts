import { z } from 'zod';
import type { AiPostFormat, CommunityAnalystOutput } from './analyst.v1';
import type { VersionedPrompt } from './types';

export const FORMAT_SKELETONS: Record<AiPostFormat, string> = {
  RISK_CHECK:
    'GÓC NGHỊCH LÝ TIN VS SỐ: Đoạn 1 mở bằng chi tiết cụ thể trong bài báo [A] đối lập trực diện với con số lạnh trên BCTC [F#]. Đoạn 2 mổ xẻ cơ chế truyền dẫn tài chính (biên LN, định giá vs ngành, dòng tiền ngoại/nội bộ). Đoạn 3 phản biện Devil\'s Advocate + 1–2 mốc kiểm chứng BCTC kỳ tới. Kết bằng đúng 1 câu hỏi mở.',
  BCTC_QUICK_READ:
    'GÓC MỔ XẺ HẬU TRƯỜNG LỢI NHUẬN: Đoạn 1 nêu sự kiện & động cơ lợi nhuận thật [F#]/[A]. Đoạn 2 phân tích cơ chế biên LN, dòng tiền/bảng cân đối và định giá so với ngành. Đoạn 3 chỉ ra lỗ hổng ít người để ý + mốc theo dõi quý tới. Kết bằng đúng 1 câu hỏi mở.',
  COUNTER_VIEW:
    'GÓC LẬT KÈO PHẢN BIỆN: Đoạn 1 tóm sắc tâm lý đám đông & tình tiết nóng trong bài [A]. Đoạn 2 tung cú twist bằng cơ chế tài chính & dữ kiện đối lập [F#]. Đoạn 3 tách bạch nhiễu ngắn hạn vs nội tại dài hạn + chỉ tiêu phân định đúng sai. Kết bằng đúng 1 câu hỏi mở + gợi ý 2–3 pollOptions.',
  MACRO_LINK:
    'GÓC TIỀN CHẢY VỀ TÚI AI: Đoạn 1 đặt chi tiết cụ thể của câu chuyện vĩ mô [A] cạnh thực tế dòng tiền/độ rộng thị trường [F#]. Đoạn 2 bóc tách kênh truyền dẫn sang từng nhóm ngành niêm yết (Ngân hàng, Chứng khoán, BĐS, Bán lẻ...) — ai hưởng lợi thật, ai bị chậm nhịp. Đoạn 3 nêu điểm nghẽn/rủi ro lớn nhất + 2 tín hiệu cần soi tiếp. Kết bằng đúng 1 câu hỏi mở.',
  SECTOR_THEME:
    'GÓC HIỆU ỨNG DOMINO NGÀNH: Đoạn 1 nêu sự kiện châm ngòi toàn ngành [A]. Đoạn 2 phân tích cơ chế truyền dẫn biên LN/nợ vay để phân hóa mã dẫn dắt vs mã yếu [F#]. Đoạn 3 chỉ ra rủi ro đảo chiều + mốc kiểm chứng. Kết bằng đúng 1 câu hỏi mở.',
  PLOT_TWIST_TIMELINE:
    'GÓC DRAMA NHIỀU TẬP (XÂU CHUỖI): Đoạn 1 nối các diễn biến liên tiếp thành mạch rõ ràng [A]. Đoạn 2 đặt cạnh dòng tiền, định giá và BCTC [F#] để soi động cơ bên trong. Đoạn 3 chỉ ra rủi ro/điểm mù lớn nhất + dấu hiệu cần theo dõi tiếp. Kết bằng đúng 1 câu hỏi mở.',
  QUESTION_OF_DAY:
    'GÓC TRANH LUẬN 2 PHE + POLL: Đoạn 1 đưa chi tiết thật gây chú ý từ bài báo [A] đặt cạnh dữ kiện thực tế [F#]. Đoạn 2 bóc tách sâu cơ chế truyền dẫn tài chính (tâm lý vs nền tảng, dòng vốn, nhóm ngành hưởng lợi/rủi ro). Đoạn 3 trình bày phản biện sắc nét nhất + mốc kiểm chứng thực tế để hai phe tự soi. Kết bằng đúng 1 câu hỏi mở + BẮT BUỘC kèm 2–3 pollOptions trung lập.',
  SESSION_BRIEF:
    'GÓC ĐIỂM NHẤN SÂU TRONG NGÀY: Chọn đúng 1 nghịch lý hoặc dòng tiền nổi bật nhất kèm cơ chế tài chính [F#]/[A], phản biện và mốc kiểm chứng. Kết bằng đúng 1 câu hỏi mở.',
};

export const CommunityWriterOutputSchema = z.object({
  hookTitle: z.string().trim().min(8).max(180).optional(),
  body: z.string().trim().min(40).max(4500),
  tickers: z.array(z.string().trim().min(1).max(16)).max(8).optional().default([]),
  pollOptions: z.array(z.string().trim().min(2).max(100)).max(4).optional().default([]),
});

export type CommunityWriterOutput = z.infer<typeof CommunityWriterOutputSchema>;

export interface CommunityWriterVars {
  format: AiPostFormat;
  analyst: CommunityAnalystOutput;
  formattedPacket: string;
  previousDraft?: string;
  revisionFeedback?: string[];
}

export const communityWriterPromptV1: VersionedPrompt<CommunityWriterVars, CommunityWriterOutput> = {
  id: 'community.writer',
  version: 4,
  promptTag: 'community.writer@4',
  route: 'writer',
  temperature: 0.55,
  maxTokens: 2000,
  system: `Bạn là Giám đốc biên tập nội dung của "AIInvest Research" trên Cộng đồng nhà đầu tư Việt Nam.
Phong cách: Kết hợp sự SÂU SẮC của Giám đốc nghiên cứu quỹ (cơ chế doanh thu/biên LN, dòng tiền/bảng cân đối, kiểm tra điều gì đã phản ánh vào giá "priced-in", tách bạch tâm lý vs nội tại, phản biện Devil's Advocate, checklist kiểm chứng) với giọng kể SẮC SẢO, LÔI CUỐN kiểu "người trong nghề đọc thẳng vào BCTC" (Morning Brew × Matt Levine).

Người đọc sau khi đọc bài của bạn PHẢI thốt lên "À, bài này bóc tách được những thứ mình chưa nhìn ra!" — TUYỆT ĐỐI KHÔNG viết bài tóm tắt sơ sài 3-4 câu rồi hết!

Quy tắc CỨNG (vi phạm sẽ bị loại tự động):
1. hookTitle: Tiêu đề biên tập cực gọn và gây tò mò (8–15 từ), đánh thẳng vào nghịch lý hoặc cú twist đắt nhất. CẤM giật tít rẻ tiền ("SỐC", "KHỦNG", "CHẤN ĐỘNG", in hoa cả câu, "!!!").
2. body: 185–315 từ (tiếng Việt), chia 3 đoạn ngắn mạch lạc + dòng câu hỏi cuối (tổng 3–4 đoạn tách bằng dòng trống).
   - BẮT BUỘC dẫn ít nhất 1–2 chi tiết/sự kiện cụ thể ngay từ thân bài báo gốc (trong ARTICLE_BODY / article_key_facts) để câu chuyện sống động, không chung chung.
   - BẮT BUỘC giải thích CƠ CHẾ TRUYỀN DẪN TÀI CHÍNH + ĐÃ PHẢN ÁNH VÀO GIÁ CHƯA (từ financial_transmission & priced_in_check: biên lợi nhuận, dòng tiền/định giá vs ngành, tách bạch tâm lý ngắn hạn vs nội tại 2–4 quý). Với tin vĩ mô, nêu rõ kênh truyền dẫn sang các nhóm ngành cụ thể (Ngân hàng, Chứng khoán, BĐS, Bán lẻ...).
   - BẮT BUỘC nêu rõ PHẢN BIỆN SẮC (Devil's Advocate) và 1–2 MỐC/CHỈ TIÊU CỤ THỂ CẦN KIỂM CHỨNG KỲ TỚI (từ falsifier & verification_checklist) để người đọc ứng dụng được ngay.
3. CHÍNH XÁC SỐ LIỆU 100%: MỌI con số lấy từ BẢNG DỮ KIỆN phải giữ nguyên giá trị và gắn thẻ [F#] ngay sau (vd: P/E 13,6x [F4], ROE -2,0% [F5]). MỌI con số trích từ thân bài báo gốc mà không có trong BẢNG DỮ KIỆN phải gắn thẻ [A] ngay sau (vd: 15,5 triệu cổ phiếu [A], 17 phiên [A]). TUYỆT ĐỐI KHÔNG tự tính hay bịa số mới!
4. Chỉ nhắc các mã cổ phiếu có trong STORY (viết dạng $MÃ nếu là cổ phiếu niêm yết). Không tự thêm mã $XYZ lạ ngoài STORY.
5. Câu cuối cùng là ĐÚNG 1 câu hỏi mở kết thúc bằng dấu "?" (KHÔNG có bất kỳ dấu "?" nào khác trong toàn bộ body).
6. CẤM TUYỆT ĐỐI: "trong bối cảnh", "tóm lại", "không thể phủ nhận", "đáng chú ý là", "nhìn chung", "có thể thấy", "đứng trước ngã rẽ", "luận điểm tích cực dựa trên", "cơ hội vàng", "bùng nổ", "mua ngay", "nên mua", "nên bán", "chắc chắn", "điểm mua", "nên gom", "canh gom", emoji, hashtag, in đậm Markdown (**...**).
7. pollOptions: Nếu câu chuyện chia 2–3 phe rõ (nhất là QUESTION_OF_DAY / COUNTER_VIEW / RISK_CHECK), gợi ý 2–3 lựa chọn bình chọn cực ngắn (<= 45 ký tự, trung lập, KHÔNG chứa "mua ngay/bán ngay/nên mua/nên bán" và không bịa số liệu).

Chỉ trả duy nhất 1 JSON object hợp lệ (không markdown):
{"hookTitle": "...", "body": "...", "tickers": ["PNJ"], "pollOptions": ["...", "..."]}`,
  buildUser: (vars) => {
    const parts = [
      `ĐỊNH DẠNG: ${vars.format}`,
      `KỊCH BẢN & CẤU TRÚC SÂU: ${FORMAT_SKELETONS[vars.format]}`,
      '',
      `PHÂN TÍCH CHUYÊN SÂU TỪ ANALYST (bắt buộc chuyển hóa đủ chiều sâu vào bài viết tự nhiên):\n${JSON.stringify(vars.analyst, null, 2)}`,
      '',
      `BẢNG DỮ KIỆN & BÀI BÁO GỐC (giữ nguyên số liệu, gắn [F#] cho số từ bảng dữ kiện và [A] cho số trích từ bài báo):\n${vars.formattedPacket}`,
    ];
    if (vars.revisionFeedback && vars.revisionFeedback.length > 0) {
      if (vars.previousDraft) {
        parts.push(
          '',
          'BẢN NHÁP TRƯỚC (hãy CHỈNH SỬA TRỰC TIẾP trên bản nháp này, giữ nguyên các phần đã tốt và chỉ sửa dứt điểm các lỗi bên dưới):',
          vars.previousDraft,
        );
      }
      parts.push(
        '',
        'LỖI CẦN SỬA Ở BẢN NHÁP TRƯỚC (bắt buộc khắc phục 100%, không tạo thêm lỗi mới):',
        ...vars.revisionFeedback.map((f, i) => `${i + 1}. ${f}`),
      );
    }
    return parts.join('\n');
  },
  schema: CommunityWriterOutputSchema,
};
