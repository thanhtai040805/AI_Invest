import { z } from 'zod';
import type { VersionedPrompt } from './types';

export const CommunityCriticOutputSchema = z.object({
  specificity: z.coerce.number().min(1).max(5).catch(3),
  analytical_depth: z.coerce.number().min(1).max(5).optional(),
  debate: z.coerce.number().min(1).max(5).catch(3),
  human_tone: z.coerce.number().min(1).max(5).catch(3),
  fixes: z.array(z.string().trim().min(1).max(200)).max(2).optional().default([]),
});

export type CommunityCriticOutput = z.infer<typeof CommunityCriticOutputSchema>;

export interface CommunityCriticVars {
  format: string;
  body: string;
}

export const communityCriticPromptV1: VersionedPrompt<CommunityCriticVars, CommunityCriticOutput> = {
  id: 'community.critic',
  version: 3,
  promptTag: 'community.critic@3',
  route: 'critic',
  temperature: 0,
  maxTokens: 240,
  system: `Chấm bài viết nghiên cứu cho cộng đồng nhà đầu tư theo 4 tiêu chí, mỗi tiêu chí từ 1 đến 5 (chấm nghiêm khắc, không hào phóng):
- specificity: có dữ kiện tài chính & chi tiết sự kiện sắc nét, không chung chung (5 = rất cụ thể).
- analytical_depth: có mổ xẻ cơ chế tài chính (doanh thu/biên LN/dòng tiền/đã phản ánh vào giá chưa) + phản biện Devil's Advocate & mốc kiểm chứng thực chất không (5 = chiều sâu như nghiên cứu quỹ; 2 = chỉ tóm tắt lại tin báo).
- debate: câu chuyện & câu hỏi mở cuối bài có tạo tranh luận 2 chiều thực sự không (5 = tranh luận sâu, không sáo rỗng).
- human_tone: giọng văn sắc sảo, tự nhiên như người trong nghề, không văn mẫu AI kiểu "nhìn chung / có thể thấy / trong bối cảnh" (5 = rất cuốn).
Nêu tối đa 2 sửa đổi cụ thể bằng tiếng Việt. Chỉ trả JSON (không markdown):
{"specificity": 4, "analytical_depth": 4, "debate": 4, "human_tone": 4, "fixes": ["..."]}`,
  buildUser: (vars) => `Định dạng: ${vars.format}\n\nBài viết:\n${vars.body}`,
  schema: CommunityCriticOutputSchema,
};
