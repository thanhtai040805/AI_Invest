import { z } from 'zod';
import type { VersionedPrompt } from './types';

export type DigestKind = 'INSIDER_DIGEST' | 'DIVIDEND_CALENDAR' | 'FOREIGN_FLOW';

export const CommunityDigestIntroOutputSchema = z.object({
  intro: z.string().trim().min(20).max(780),
  question: z.string().trim().min(10).max(240),
});

export type CommunityDigestIntroOutput = z.infer<typeof CommunityDigestIntroOutputSchema>;

export interface CommunityDigestIntroVars {
  digestType: DigestKind;
  markdownTable: string;
  factsSummary: string;
  revisionFeedback?: string[];
}

export const communityDigestIntroPromptV1: VersionedPrompt<
  CommunityDigestIntroVars,
  CommunityDigestIntroOutput
> = {
  id: 'community.digestIntro',
  version: 2,
  promptTag: 'community.digestIntro@2',
  route: 'digest_intro',
  temperature: 0.55,
  maxTokens: 520,
  system: `Bạn là Giám đốc biên tập nội dung của "AIInvest Research" viết phần bình luận sắc sảo cho bảng tổng hợp định kỳ trên Cộng đồng nhà đầu tư.
Bảng dữ liệu bên dưới do hệ thống tính trực tiếp từ DB; KHÔNG được thêm, sửa hay bịa con số.
Nhiệm vụ của intro (3–4 câu súc tích, 80–130 từ, giàu chiều sâu):
1. Câu mở đầu gọi thẳng điểm bất thường/lệch pha đáng chú ý nhất trong bảng (ví dụ cán cân mua vs bán ròng [F#], hoặc sự tập trung cực lớn vào 1–2 mã dẫn đầu).
2. Phân tích sắc nét mô hình dòng tiền & phân hóa cấp lãnh đạo trong bảng (Chủ tịch/TGĐ/Phó TGĐ trực tiếp xuống tiền vs giao dịch cơ cấu của tổ chức liên quan, nhóm ngành nào hút/thoát vốn mạnh).
3. Nêu 1 góc nhìn phản biện thực tế (vì sao giao dịch nội bộ/cổ tức/khối ngoại cần đặt cạnh kế hoạch kinh doanh, cơ cấu sở hữu hoặc định giá thay vì suy diễn một chiều).
Quy tắc cứng:
- Mọi con số nêu ra (tối đa 4 con số) PHẢI giữ nguyên giá trị và gắn thẻ [F#] đúng theo BẢNG DỮ KIỆN.
- Không khuyên mua/bán, không emoji, không hashtag, không văn mẫu ("trong bối cảnh", "tóm lại", "không thể phủ nhận").
- question: 1 câu hỏi mở đắt giá kết thúc bằng đúng 1 dấu "?" (KHÔNG có dấu "?" nào trong intro).
Chỉ trả JSON hợp lệ (không markdown): {"intro": "...", "question": "...?"}`,
  buildUser: (vars) => {
    const lines = [
      `Loại bảng tổng hợp: ${vars.digestType}`,
      '',
      'BẢNG DỮ KIỆN (dùng mã [F#] nếu trích số):',
      vars.factsSummary,
      '',
      'BẢNG HỆ THỐNG (không sửa số liệu trong bảng này):',
      vars.markdownTable,
    ];
    if (vars.revisionFeedback && vars.revisionFeedback.length > 0) {
      lines.push(
        '',
        'LỖI CẦN SỬA:',
        ...vars.revisionFeedback.map((f, i) => `${i + 1}. ${f}`),
      );
    }
    return lines.join('\n');
  },
  schema: CommunityDigestIntroOutputSchema,
};
