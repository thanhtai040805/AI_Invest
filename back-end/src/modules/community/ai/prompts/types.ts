import type { z } from 'zod';
import type { CommunityLlmRoute } from '../../../../services/xkiroCommunityLlm.service';

export interface VersionedPrompt<TVars, TOutput> {
  id: string;
  version: number;
  promptTag: string;
  route: CommunityLlmRoute;
  temperature: number;
  maxTokens: number;
  system: string;
  buildUser: (vars: TVars) => string;
  schema: z.ZodType<TOutput>;
}
