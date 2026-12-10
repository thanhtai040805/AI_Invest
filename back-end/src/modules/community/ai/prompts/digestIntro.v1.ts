import { z } from 'zod';
import type { VersionedPrompt } from './types';

export type DigestKind = 'INSIDER_DIGEST' | 'DIVIDEND_CALENDAR' | 'FOREIGN_FLOW';

export const CommunityDigestIntroOutputSchema = z.object({
  intro: z.string().trim().min(20).max(420),
  question: z.string().trim().min(10).max(200),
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
  version: 1,
  promptTag: 'community.digestIntro@1',
  route: 'digest_intro',
  temperature: 0.45,
  maxTokens: 280,
  system: `Bạn viết 2 câu dẫn ngắn và 1 câu hỏi mở cho bảng tổng hợp định kỳ của AIInvest Research.
Bảng bên dưới do hệ thống tính từ cơ sở dữ liệu; KHÔNG được thêm, sửa, làm tròn hay lặp lại nhiều số trong bảng.
Nếu nhắc tới con số (tối đa 2 con số), PHẢI giữ nguyên giá trị và gắn thẻ [F#] đúng theo BẢNG DỮ KIỆN.
Nêu 1 quan sát mang tính mô hình (ví dụ: nhóm ngành nào mua/bán nổi bật), không đánh giá đúng sai giao dịch của ai,
không khuyến nghị mua/bán, không emoji, không hashtag, không văn mẫu ("trong bối cảnh", "tóm lại").
Câu hỏi kết thúc bằng đúng 1 dấu "?".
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
