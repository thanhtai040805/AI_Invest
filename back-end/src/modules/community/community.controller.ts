import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { config } from '../../config';
import { AuthRequest } from '../../middleware/auth';
import { xkiroCommunityLlmService } from '../../services/xkiroCommunityLlm.service';
import { z } from 'zod';
import {
  analyzeNewsDocument,
  CommunityError,
  ensureLinkedDiscussionPost,
  getAnalystProfile,
  getFundamentalLeaderboard,
  getNewsDetail,
  voteNewsReaction,
} from './communityEngagement.service';
import {
  createMemberPost,
  getCommunityStream,
  getLiveNewsWire,
  hideAiReplyOnPost,
  reviewCommunityPost,
  type MemberPostKindType,
  type StreamTabType,
  type WireFilterType,
} from './communityStream.service';
import { computeComposerNumericHints, type EvaluatedClaimVerdict } from './memberModeration';

const CreatePostSchema = z.object({
  content: z.string().trim().min(1).max(5000),
  taggedSymbols: z
    .array(z.string().trim().regex(/^[A-Za-z0-9.-]{1,16}$/))
    .max(10)
    .optional()
    .default([]),
  stanceTag: z.enum(['ACCUMULATE', 'WATCH', 'OVERVALUED']).optional().nullable(),
  kind: z.enum(['THESIS', 'QUESTION', 'COUNTER']).optional(),
  quotedDocId: z.coerce.number().int().positive().optional().nullable(),
  quotedPostId: z.string().uuid().optional().nullable(),
  allowAiReply: z.boolean().optional(),
});

const AddCommentSchema = z.object({
  content: z.string().trim().min(1).max(2000),
  parentCommentId: z.string().uuid().optional(),
});

const NewsItemSchema = z.object({
  symbol: z.string().trim().min(1).max(16).transform((value) => value.toUpperCase()),
  title: z.string().trim().min(1).max(1000),
  url: z.string().url().max(4096),
  content: z.string().optional(),
  articleContent: z.string().optional(),
  articlePdfText: z.string().optional(),
  publishDate: z.coerce.date(),
  sentimentScore: z.number().finite().min(-1).max(1).optional(),
});

const StreamQuerySchema = z.object({
  tab: z.enum(['hot', 'new', 'following', 'needs_view']).optional().default('hot'),
  symbol: z.string().trim().regex(/^[A-Za-z0-9.-]{1,16}$/).optional(),
  q: z.string().trim().max(80).optional(),
  offset: z.coerce.number().int().min(0).max(2000).optional().default(0),
  limit: z.coerce.number().int().min(5).max(30).optional().default(15),
});

const WireQuerySchema = z.object({
  filter: z.enum(['material', 'all']).optional().default('material'),
  symbol: z.string().trim().regex(/^[A-Za-z0-9.-]{1,16}$/).optional(),
  q: z.string().trim().max(80).optional(),
  offset: z.coerce.number().int().min(0).max(2000).optional().default(0),
  limit: z.coerce.number().int().min(5).max(40).optional().default(20),
});

const ComposerHintsQuerySchema = z.object({
  text: z.string().max(4000).optional().default(''),
  symbol: z.string().trim().regex(/^[A-Za-z0-9.-]{1,16}$/).optional(),
});

const ReviewPostSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().trim().max(300).optional(),
});

const NewsReactionSchema = z.object({
  vote: z.enum(['BULLISH_LONG_TERM', 'SHORT_TERM_NOISE', 'FUNDAMENTAL_RISK']),
});

function handleCommunityError(error: unknown, res: Response, next: NextFunction): void {
  if (error instanceof CommunityError) {
    res.status(error.statusCode).json({ code: error.code, error: error.message });
    return;
  }
  next(error);
}

function parseDocIdParam(raw: string): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new CommunityError(400, 'INVALID_DOC_ID', 'Mã bài tin tức không hợp lệ.');
  }
  return num;
}

export const communityController = {
  async ingestNews(req: Request, res: Response, next: NextFunction) {
    try {
      const data = z.array(NewsItemSchema).max(1000).parse(req.body);

      let inserted = 0;
      for (const item of data) {
        const bodyContent = item.articleContent ?? item.content ?? null;
        await prisma.$executeRawUnsafe(
          `INSERT INTO knowledge_documents (symbol, title, url, article_content, article_pdf_text, published_date, sentiment_score, source, doc_type)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'cafef', 'news')
           ON CONFLICT (symbol, url) DO UPDATE SET
             title = EXCLUDED.title,
             article_content = COALESCE(EXCLUDED.article_content, knowledge_documents.article_content),
             article_pdf_text = COALESCE(EXCLUDED.article_pdf_text, knowledge_documents.article_pdf_text)`,
          item.symbol,
          item.title,
          item.url,
          bodyContent,
          item.articlePdfText ?? null,
          item.publishDate,
          item.sentimentScore ?? null,
        );
        inserted++;
      }

      res.status(200).json({ success: true, message: `Inserted/updated ${inserted} items.`, count: inserted });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getStream(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const parsed = StreamQuerySchema.parse(req.query);
      const data = await getCommunityStream({
        userId: req.userId ?? null,
        tab: parsed.tab as StreamTabType,
        symbol: parsed.symbol ?? null,
        q: parsed.q ?? null,
        offset: parsed.offset,
        limit: parsed.limit,
      });
      res.json(data);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getWire(req: Request, res: Response, next: NextFunction) {
    try {
      const parsed = WireQuerySchema.parse(req.query);
      const data = await getLiveNewsWire({
        filter: parsed.filter as WireFilterType,
        symbol: parsed.symbol ?? null,
        q: parsed.q ?? null,
        offset: parsed.offset,
        limit: parsed.limit,
      });
      res.json(data);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getComposerHints(req: Request, res: Response, next: NextFunction) {
    try {
      const parsed = ComposerHintsQuerySchema.parse(req.query);
      const data = await computeComposerNumericHints(parsed.text, parsed.symbol ?? null);
      res.json(data);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async reviewPost(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id || '').trim();
      const parsed = ReviewPostSchema.parse(req.body);
      const result = await reviewCommunityPost({
        adminUserId: req.userId!,
        postId,
        action: parsed.action,
        reason: parsed.reason,
      });
      res.json({ success: true, post: result });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async hideAiReply(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id || '').trim();
      const result = await hideAiReplyOnPost({ userId: req.userId!, postId });
      res.json({ success: true, ...result });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getNewsDetail(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const docId = parseDocIdParam(String(req.params.docId));
      const detail = await getNewsDetail(docId, req.userId ?? null);
      res.json(detail);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async analyzeNews(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const docId = parseDocIdParam(String(req.params.docId));
      const result = await analyzeNewsDocument(
        docId,
        req.userId ?? null,
        xkiroCommunityLlmService,
        { enforcePlanGate: true },
      );
      res.json(result);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async voteNews(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const docId = parseDocIdParam(String(req.params.docId));
      const { vote } = NewsReactionSchema.parse(req.body);
      const result = await voteNewsReaction(docId, req.userId!, vote);
      res.json(result);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getNewsComments(req: Request, res: Response, next: NextFunction) {
    try {
      const docId = parseDocIdParam(String(req.params.docId));
      const thread = await prisma.post.findUnique({
        where: { knowledgeDocId: docId },
        select: {
          id: true,
          commentsCount: true,
          comments: {
            include: {
              author: { select: { id: true, displayName: true } },
              _count: { select: { reactions: true } },
            },
            orderBy: { createdAt: 'asc' },
            take: 100,
          },
        },
      });
      res.json({
        docId,
        postId: thread?.id ?? null,
        commentsCount: thread?.commentsCount ?? 0,
        comments: thread?.comments ?? [],
      });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async addNewsComment(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const docId = parseDocIdParam(String(req.params.docId));
      const data = AddCommentSchema.parse(req.body);

      const doc = await prisma.knowledge_documents.findUnique({
        where: { id: docId },
        select: { id: true, symbol: true, title: true },
      });
      if (!doc) {
        throw new CommunityError(404, 'NEWS_NOT_FOUND', 'Không tìm thấy bài tin tức để bình luận.');
      }

      const thread = await ensureLinkedDiscussionPost({
        authorId: req.userId!,
        docId: doc.id,
        symbol: doc.symbol.toUpperCase(),
        content: `[Thảo luận tin tức] ${doc.title}`,
      });

      const comment = await prisma.$transaction(async (tx: any) => {
        const created = await tx.comment.create({
          data: {
            postId: thread.id,
            authorId: req.userId!,
            content: data.content,
            parentCommentId: data.parentCommentId,
          },
          include: { author: { select: { id: true, displayName: true } } },
        });
        await tx.post.update({
          where: { id: thread.id },
          data: { commentsCount: { increment: 1 } },
        });
        return created;
      });

      res.status(201).json({ comment, postId: thread.id });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getLeaderboard(req: Request, res: Response, next: NextFunction) {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 30);
      const analysts = await getFundamentalLeaderboard(limit);
      res.json({ analysts });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getProfile(req: Request, res: Response, next: NextFunction) {
    try {
      const targetId = String(req.params.id || '').trim();
      const profile = await getAnalystProfile(targetId);
      res.json(profile);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getPosts(req: Request, res: Response, next: NextFunction) {
    try {
      const { limit = '20', cursor } = req.query;
      const take = Math.min(Math.max(parseInt(limit as string, 10) || 20, 1), 50);

      const posts = await prisma.post.findMany({
        where: { postKind: 'USER_THESIS' },
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor as string } } : {}),
        orderBy: { createdAt: 'desc' },
        include: {
          author: { select: { id: true, displayName: true } },
          _count: { select: { comments: true, reactions: true } },
        },
      });

      const authorIds = Array.from(new Set(posts.map((p) => p.authorId)));
      const activeSubs =
        authorIds.length > 0 && typeof (prisma as any).userSubscription?.findMany === 'function'
          ? await prisma.userSubscription
              .findMany({
                where: {
                  userId: { in: authorIds },
                  status: 'ACTIVE',
                  currentPeriodEnd: { gt: new Date() },
                },
                select: { userId: true, planCode: true },
              })
              .catch(() => [])
          : [];
      const planMap = new Map(activeSubs.map((s) => [s.userId, s.planCode]));
      const enrichedPosts = posts.map((p) => ({
        ...p,
        author: {
          ...p.author,
          planCode: planMap.get(p.authorId) ?? 'FREE',
        },
      }));

      res.json({ posts: enrichedPosts, nextCursor: posts.length === take ? posts[posts.length - 1].id : null });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async createBotPost(req: Request, res: Response, next: NextFunction) {
    try {
      const { content, taggedSymbols, stanceTag } = CreatePostSchema.parse(req.body);

      const aiBot = await prisma.user.findFirst({ where: { email: 'bot@aiinvest.com' } });
      if (!aiBot) {
        console.error('AI-Bot user not found');
        return res.status(500).json({ error: 'Internal server error: AI-Bot user not found. Please contact admin.' });
      }

      const post = await prisma.post.create({
        data: {
          authorId: aiBot.id,
          content,
          taggedSymbols: taggedSymbols.map((s) => s.toUpperCase()),
          stanceTag: stanceTag ?? null,
          postKind: 'USER_THESIS',
        },
        include: {
          author: {
            select: { id: true, displayName: true },
          },
        },
      });

      res.status(201).json(post);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getPost(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const post = await prisma.post.findUnique({
        where: { id },
        include: {
          author: { select: { id: true, displayName: true } },
          comments: {
            include: {
              author: { select: { id: true, displayName: true } },
              _count: { select: { reactions: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
          _count: { select: { reactions: true } },
        },
      });
      if (!post) {
        return res.status(404).json({ error: 'Post not found' });
      }
      res.json(post);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getPostComments(req: Request, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id);
      const post = await prisma.post.findUnique({
        where: { id: postId },
        select: {
          id: true,
          commentsCount: true,
          metadata: true,
          comments: {
            include: {
              author: { select: { id: true, displayName: true, email: true, role: true } },
              _count: { select: { reactions: true } },
            },
            orderBy: { createdAt: 'asc' },
            take: 100,
          },
        },
      });
      if (!post) return res.status(404).json({ error: 'Post not found' });

      const meta = (post.metadata as Record<string, unknown> | null) ?? {};
      const aiReplyMeta = (meta.aiReply as Record<string, unknown> | null) ?? null;
      const aiReplyCommentId = typeof aiReplyMeta?.commentId === 'string' ? aiReplyMeta.commentId : null;
      const aiReplyHidden = Boolean(aiReplyMeta?.hiddenByAuthor);
      const aiReplyVerdicts = Array.isArray(aiReplyMeta?.verdicts)
        ? (aiReplyMeta.verdicts as EvaluatedClaimVerdict[])
        : null;
      const botEmailLower = config.communityDesk.botEmail.toLowerCase();

      const visibleComments = post.comments.filter(
        (c) => !(aiReplyHidden && aiReplyCommentId && c.id === aiReplyCommentId),
      );
      const commentAuthorIds = Array.from(new Set(visibleComments.map((c) => c.authorId)));
      const activeSubs =
        commentAuthorIds.length > 0 && typeof (prisma as any).userSubscription?.findMany === 'function'
          ? await prisma.userSubscription
              .findMany({
                where: {
                  userId: { in: commentAuthorIds },
                  status: 'ACTIVE',
                  currentPeriodEnd: { gt: new Date() },
                },
                select: { userId: true, planCode: true },
              })
              .catch(() => [])
          : [];
      const planMap = new Map(activeSubs.map((s) => [s.userId, s.planCode]));
      const enrichedComments = visibleComments
        .map((c) => {
          const authorIsAi =
            c.id === aiReplyCommentId ||
            c.author.email.toLowerCase() === botEmailLower ||
            c.author.role.toUpperCase() === 'BOT';
          return {
            id: c.id,
            postId: c.postId,
            authorId: c.authorId,
            content: c.content,
            parentCommentId: c.parentCommentId,
            createdAt: c.createdAt,
            _count: c._count,
            authorIsAi,
            verdicts: c.id === aiReplyCommentId ? aiReplyVerdicts : null,
            author: {
              id: c.author.id,
              displayName: authorIsAi
                ? config.communityDesk.botDisplayName
                : c.author.displayName,
              planCode: authorIsAi ? null : planMap.get(c.authorId) ?? 'FREE',
            },
          };
        })
        // Human comments always appear above the AI data-check reply
        .sort((a, b) => Number(a.authorIsAi) - Number(b.authorIsAi));

      res.json({ postId: post.id, commentsCount: enrichedComments.length, comments: enrichedComments });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async createPost(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.userId!;
      const data = CreatePostSchema.parse(req.body);
      const post = await createMemberPost({
        userId,
        content: data.content,
        taggedSymbols: data.taggedSymbols,
        stanceTag: data.stanceTag ?? null,
        kind: data.kind as MemberPostKindType | undefined,
        quotedDocId: data.quotedDocId ?? null,
        quotedPostId: data.quotedPostId ?? null,
        allowAiReply: data.allowAiReply,
      });
      res.status(201).json(post);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async addComment(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.userId!;
      const { id: postId } = req.params;
      const data = AddCommentSchema.parse(req.body);

      const post = await prisma.post.findUnique({ where: { id: postId } });
      if (!post) return res.status(404).json({ error: 'Post not found' });

      const comment = await prisma.$transaction(async (tx: any) => {
        const newComment = await tx.comment.create({
          data: {
            postId,
            authorId: userId,
            content: data.content,
            parentCommentId: data.parentCommentId,
          },
          include: { author: { select: { id: true, displayName: true } } },
        });

        await tx.post.update({
          where: { id: postId },
          data: { commentsCount: { increment: 1 } },
        });

        return newComment;
      });

      res.status(201).json(comment);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async toggleReaction(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.userId!;
      const { id: postId } = req.params;

      const post = await prisma.post.findUnique({ where: { id: postId } });
      if (!post) return res.status(404).json({ error: 'Post not found' });

      const existingReaction = await prisma.reaction.findUnique({
        where: { userId_postId: { userId, postId } },
      });

      await prisma.$transaction(async (tx: any) => {
        if (existingReaction) {
          await tx.reaction.delete({ where: { id: existingReaction.id } });
          await tx.post.update({ where: { id: postId }, data: { likesCount: { decrement: 1 } } });
        } else {
          await tx.reaction.create({
            data: { userId, postId },
          });
          await tx.post.update({ where: { id: postId }, data: { likesCount: { increment: 1 } } });
        }
      });

      res.json({ success: true, action: existingReaction ? 'removed' : 'added' });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async toggleCommentReaction(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.userId!;
      const { id: commentId } = req.params;

      const comment = await prisma.comment.findUnique({ where: { id: commentId } });
      if (!comment) return res.status(404).json({ error: 'Comment not found' });

      const existingReaction = await prisma.reaction.findUnique({
        where: { userId_commentId: { userId, commentId } },
      });

      if (existingReaction) {
        await prisma.reaction.delete({ where: { id: existingReaction.id } });
      } else {
        await prisma.reaction.create({
          data: { userId, commentId },
        });
      }

      res.json({ success: true, action: existingReaction ? 'removed' : 'added' });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getInsights(_req: Request, res: Response, next: NextFunction) {
    try {
      const breadth = (await prisma.$queryRaw`
        SELECT 
          COUNT(*) FILTER (WHERE o.close > o.open) as advancers,
          COUNT(*) FILTER (WHERE o.close < o.open) as decliners,
          COUNT(*) FILTER (WHERE o.close = o.open) as unchanged
        FROM ohlcv o
        WHERE o.time >= NOW() - INTERVAL '1 day'
        AND o.time = (SELECT MAX(time) FROM ohlcv o2 WHERE o2.symbol = o.symbol AND o2.time >= NOW() - INTERVAL '1 day')
      `) as any[];

      const topSectors = (await prisma.$queryRaw`
        SELECT s.industry, AVG(s.ref_price) as avg_price, COUNT(*) as stock_count
        FROM stocks s
        WHERE s.industry IS NOT NULL
        GROUP BY s.industry
        ORDER BY stock_count DESC
        LIMIT 3
      `) as any[];

      const hotSector = topSectors[0]?.industry || 'Đa ngành';
      const advancers = Number(breadth[0]?.advancers || 0);
      const decliners = Number(breadth[0]?.decliners || 0);
      const total = advancers + decliners;
      const trend = advancers > decliners ? 'TĂNG' : decliners > advancers ? 'GIẢM' : 'ĐI NGANG';
      const volumeChange = total > 0 ? Math.round(((advancers - decliners) / total) * 1000) / 10 : 0;

      const content =
        advancers > decliners
          ? `Phe mua đang chiếm ưu thế với ${advancers} mã tăng so với ${decliners} mã giảm. Dòng tiền tập trung vào nhóm ${hotSector}.`
          : `Phe bán đang chiếm ưu thế với ${decliners} mã giảm so với ${advancers} mã tăng. Nhà đầu tư thận trọng với nhóm ${hotSector}.`;

      res.json({
        id: 'insight-live',
        title: 'AI Nhận Định Thị Trường',
        content,
        trend,
        hotSector,
        volumeChange,
      });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getTopExperts(_req: Request, res: Response, next: NextFunction) {
    try {
      const ranked = await getFundamentalLeaderboard(5);
      res.json(ranked);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },
};
