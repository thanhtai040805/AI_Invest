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
  version: 2,
  promptTag: 'community.critic@2',
  route: 'critic',
  temperature: 0,
  maxTokens: 200,
  system: `Chấm bài viết cho cộng đồng nhà đầu tư theo 3 tiêu chí, mỗi tiêu chí từ 1 đến 5:
- specificity: có dữ kiện tài chính sắc nét, không chung chung (5 = rất cụ thể).
- debate: câu chuyện & câu hỏi cuối có khiến người đọc tò mò muốn vào tranh luận không (5 = tranh luận sâu, không sáo rỗng).
- human_tone: giọng văn có thú vị, sắc sảo, tự nhiên như người trong nghề kể chuyện không (5 = đọc rất cuốn, 1 = khô khan văn mẫu AI kiểu "Luận điểm tích cực dựa trên...").
Nêu tối đa 2 sửa đổi cụ thể bằng tiếng Việt. Chỉ trả JSON (không markdown):
{"specificity": 4, "debate": 4, "human_tone": 4, "fixes": ["..."]}`,
  buildUser: (vars) => `Định dạng: ${vars.format}\n\nBài viết:\n${vars.body}`,
  schema: CommunityCriticOutputSchema,
};
