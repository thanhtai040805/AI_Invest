import { z } from 'zod';
import type { VersionedPrompt } from './types';

export const CommunityCriticOutputSchema = z.object({
  specificity: z.coerce.number().min(1).max(5).catch(3),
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
  version: 1,
  promptTag: 'community.critic@1',
  route: 'critic',
  temperature: 0,
  maxTokens: 200,
  system: `Chấm bài viết cho cộng đồng nhà đầu tư theo 3 tiêu chí, mỗi tiêu chí từ 1 đến 5:
- specificity: có dữ kiện cụ thể, không chung chung (5 = rất sắc nét).
- debate: câu hỏi cuối có khiến hai nhà đầu tư hợp lý trả lời khác nhau không (5 = tranh luận sâu).
- human_tone: đọc có tự nhiên như chuyên viên phân tích viết tay không (5 = rất tự nhiên, 1 = sặc mùi văn mẫu máy).
Nêu tối đa 2 sửa đổi cụ thể bằng tiếng Việt. Chỉ trả JSON (không markdown):
{"specificity": 4, "debate": 4, "human_tone": 4, "fixes": ["..."]}`,
  buildUser: (vars) => `Định dạng: ${vars.format}\n\nBài viết:\n${vars.body}`,
  schema: CommunityCriticOutputSchema,
};
