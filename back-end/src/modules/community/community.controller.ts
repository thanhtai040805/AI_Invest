import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { config } from '../../config';
import { AuthRequest } from '../../middleware/auth';
import { xkiroCommunityLlmService } from '../../services/xkiroCommunityLlm.service';
import { z } from 'zod';
import { notificationsService } from '../notifications/notifications.service';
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
  deleteMemberPost,
  getCommunityStream,
  getLiveNewsWire,
  getThreadedPostComments,
  hideAiReplyOnPost,
  isUserAdminRole,
  POST_REACTION_TYPES,
  reviewCommunityPost,
  searchCommunitySymbols,
  togglePostBookmark,
  togglePostReaction,
  updateMemberPost,
  voteOnPostPoll,
  type MemberPostKindType,
  type StreamTabType,
  type WireFilterType,
} from './communityStream.service';
import { readCommunityImage, saveCommunityImage } from './communityMedia.service';
import { computeComposerNumericHints } from './memberModeration';
import { adminSessionService } from '../admin/adminSession.service';
import { hashClientIp, hashUserAgent } from '../admin/admin.crypto';

/**
 * Zero-Trust MFA guard for privileged community moderation on public routes:
 * If the admin account has enrolled active MFA credentials (all production admins),
 * require a live, IP/UA-verified admin MFA session cookie matching `userId`.
 */
async function assertAdminMfaIfEnrolled(req: AuthRequest, userId: string): Promise<void> {
  if (typeof (prisma as any).adminCredential?.count !== 'function') return;
  const activeCreds = await prisma.adminCredential.count({
    where: { userId, isActive: true },
  });
  if (activeCreds === 0) return;

  const sid = adminSessionService.readSessionIdFromRequest(req);
  if (!sid) {
    throw new CommunityError(
      401,
      'ADMIN_MFA_REQUIRED',
      'Thao tác quản trị yêu cầu phiên xác thực MFA đang hoạt động tại /admin.',
    );
  }
  const session = await adminSessionService.getAndTouchSession(
    sid,
    hashClientIp(req.ip),
    hashUserAgent(req.headers['user-agent']),
  );
  if (!session || session.userId !== userId) {
    throw new CommunityError(
      401,
      'ADMIN_MFA_REQUIRED',
      'Phiên quản trị MFA đã hết hạn hoặc không khớp. Vui lòng xác thực lại tại /admin.',
    );
  }
}

const PostImageInputSchema = z.object({
  key: z.string().trim().min(8).max(140),
  url: z.string().trim().min(8).max(240),
  width: z.coerce.number().int().min(1).max(10000).nullable().optional(),
  height: z.coerce.number().int().min(1).max(10000).nullable().optional(),
  alt: z.string().trim().max(200).nullable().optional(),
});

const PostPollInputSchema = z.object({
  options: z.array(z.string().trim().min(1).max(80)).min(2).max(4),
  durationDays: z.coerce.number().int().min(1).max(7).optional().default(3),
});

const CreatePostSchema = z.object({
  content: z.string().trim().max(5000).default(''),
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
  images: z.array(PostImageInputSchema).max(4).optional(),
  poll: PostPollInputSchema.optional().nullable(),
  attachVerifiedPosition: z.boolean().optional(),
});

const UpdatePostSchema = z.object({
  content: z.string().trim().max(5000),
  stanceTag: z.enum(['ACCUMULATE', 'WATCH', 'OVERVALUED']).optional().nullable(),
  images: z.array(PostImageInputSchema).max(4).optional(),
});

const UploadMediaSchema = z.object({
  dataUrl: z.string().min(32).max(6_500_000),
  width: z.coerce.number().int().min(1).max(10000).nullable().optional(),
  height: z.coerce.number().int().min(1).max(10000).nullable().optional(),
});

const ReactPostSchema = z.object({
  type: z.enum(POST_REACTION_TYPES).optional().default('LIKE'),
});

const VotePollSchema = z.object({
  optionId: z.string().trim().min(1).max(32),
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
  tab: z.enum(['hot', 'new', 'following', 'needs_view', 'saved']).optional().default('hot'),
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

  async searchSymbols(req: Request, res: Response, next: NextFunction) {
    try {
      const q = String(req.query.q ?? '').trim().slice(0, 32);
      const limit = Number(req.query.limit ?? 8) || 8;
      const symbols = await searchCommunitySymbols(q, limit);
      res.json({ symbols });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async uploadMedia(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const parsed = UploadMediaSchema.parse(req.body);
      const saved = await saveCommunityImage({
        dataUrl: parsed.dataUrl,
        width: parsed.width ?? null,
        height: parsed.height ?? null,
      });
      res.status(201).json(saved);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async serveMedia(req: Request, res: Response, next: NextFunction) {
    try {
      const ym = String(req.params.ym || '');
      const filename = String(req.params.filename || '');
      const key = `${ym}/${filename}`;
      const hit = await readCommunityImage(key);
      if (!hit) {
        return res.status(404).json({ error: 'Media not found' });
      }
      res.setHeader('Content-Type', hit.contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.send(hit.buffer);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async reviewPost(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id || '').trim();
      const parsed = ReviewPostSchema.parse(req.body);
      await assertAdminMfaIfEnrolled(req, req.userId!);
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
      const rawComments = thread?.comments ?? [];
      const commentAuthorIds = Array.from(new Set(rawComments.map((c) => c.authorId)));
      const commentSubs =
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
      const commentPlanMap = new Map(commentSubs.map((s) => [s.userId, s.planCode]));
      const comments = rawComments.map((c) => ({
        ...c,
        author: {
          ...c.author,
          planCode: commentPlanMap.get(c.authorId) ?? 'FREE',
        },
      }));
      res.json({
        docId,
        postId: thread?.id ?? null,
        commentsCount: thread?.commentsCount ?? 0,
        comments,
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

      let resolvedParentId: string | null = null;
      let parentCommentAuthorId: string | null = null;
      if (data.parentCommentId) {
        const parent = await prisma.comment.findUnique({
          where: { id: data.parentCommentId },
          select: { id: true, postId: true, parentCommentId: true, authorId: true },
        });
        if (!parent || parent.postId !== thread.id) {
          return res.status(404).json({ error: 'Parent comment not found' });
        }
        resolvedParentId = parent.parentCommentId ?? parent.id;
        parentCommentAuthorId = parent.authorId;
      }

      const comment = await prisma.$transaction(async (tx: any) => {
        const created = await tx.comment.create({
          data: {
            postId: thread.id,
            authorId: req.userId!,
            content: data.content,
            parentCommentId: resolvedParentId,
          },
          include: { author: { select: { id: true, displayName: true } } },
        });
        await tx.post.update({
          where: { id: thread.id },
          data: { commentsCount: { increment: 1 } },
        });
        return created;
      });

      const activeSub =
        typeof (prisma as any).userSubscription?.findFirst === 'function'
          ? await prisma.userSubscription
              .findFirst({
                where: { userId: req.userId!, status: 'ACTIVE', currentPeriodEnd: { gt: new Date() } },
                orderBy: { currentPeriodEnd: 'desc' },
                select: { planCode: true },
              })
              .catch(() => null)
          : null;

      if (parentCommentAuthorId && parentCommentAuthorId !== req.userId!) {
        const actorName = comment.author?.displayName?.trim() || 'Một thành viên';
        const snippet = String(data.content || '').trim().slice(0, 140);
        notificationsService.notifyAsync({
          userId: parentCommentAuthorId,
          category: 'COMMUNITY',
          type: 'NEWS_COMMENT_REPLY',
          title: `${actorName} đã trả lời bình luận tin tức của bạn`,
          body: snippet || `Có phản hồi mới trong mục thảo luận tin ${doc.symbol.toUpperCase()}.`,
          link: '/community',
          symbol: doc.symbol.toUpperCase(),
          dedupeKey: `news_reply:${comment.id}`,
        });
      }

      res.status(201).json({
        comment: {
          ...comment,
          author: { ...comment.author, planCode: activeSub?.planCode ?? 'FREE' },
        },
        postId: thread.id,
      });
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
        where: { postKind: 'USER_THESIS', status: 'PUBLISHED' },
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor as string } } : {}),
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          authorId: true,
          content: true,
          taggedSymbols: true,
          stanceTag: true,
          postKind: true,
          likesCount: true,
          commentsCount: true,
          createdAt: true,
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
      if (!content || !content.trim()) {
        return res.status(400).json({ error: 'Nội dung bài viết bot không được để trống.' });
      }

      const aiBot = await prisma.user.findFirst({ where: { email: config.communityDesk.botEmail } });
      if (!aiBot) {
        console.error('AI-Bot user not found');
        return res.status(500).json({ error: 'Internal server error: AI-Bot user not found. Please contact admin.' });
      }

      const post = await prisma.post.create({
        data: {
          authorId: aiBot.id,
          content: content.trim(),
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

  async getPost(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const post = await prisma.post.findUnique({
        where: { id },
        select: {
          id: true,
          authorId: true,
          content: true,
          taggedSymbols: true,
          stanceTag: true,
          postKind: true,
          status: true,
          metadata: true,
          likesCount: true,
          commentsCount: true,
          createdAt: true,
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
      if (post.status && post.status !== 'PUBLISHED') {
        const isAdmin = await isUserAdminRole(req.userId ?? null);
        if (!isAdmin) {
          return res.status(404).json({ error: 'Post not found' });
        }
      }

      // Omit raw internal moderation metadata and filter out author-hidden AI replies
      const meta = (post.metadata as Record<string, unknown> | null) ?? {};
      const aiReplyMeta = (meta.aiReply as Record<string, unknown> | null) ?? null;
      const aiReplyCommentId = typeof aiReplyMeta?.commentId === 'string' ? aiReplyMeta.commentId : null;
      const aiReplyHidden = Boolean(aiReplyMeta?.hiddenByAuthor);
      const visibleComments = post.comments.filter(
        (c) => !(aiReplyHidden && aiReplyCommentId && c.id === aiReplyCommentId),
      );
      const { metadata: _omittedMetadata, ...safePost } = post;
      const safeImages = Array.isArray(meta.images) ? meta.images : [];
      res.json({
        ...safePost,
        headline: typeof meta.headline === 'string' ? meta.headline : null,
        coverImage: typeof meta.coverImage === 'string' ? meta.coverImage : null,
        digestType: typeof meta.digestType === 'string' ? meta.digestType : null,
        periodLabel: typeof meta.periodLabel === 'string' ? meta.periodLabel : null,
        sourceNote: typeof meta.sourceNote === 'string' ? meta.sourceNote : null,
        images: safeImages,
        authorIsAi: post.postKind === 'AI_BRIEF' || post.postKind === 'AI_DIGEST',
        aiReplyHidden,
        canHideAiReply: Boolean(req.userId && req.userId === post.authorId && aiReplyCommentId && !aiReplyHidden),
        comments: visibleComments,
      });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async getPostComments(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id);
      const sort = String(req.query.sort ?? 'top') === 'new' ? 'new' : 'top';
      const data = await getThreadedPostComments({
        postId,
        userId: req.userId ?? null,
        sort,
      });
      res.json(data);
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
        images: data.images?.map((img) => ({
          key: img.key,
          url: img.url,
          width: img.width ?? null,
          height: img.height ?? null,
          alt: img.alt ?? null,
        })),
        poll: data.poll ?? null,
        attachVerifiedPosition: data.attachVerifiedPosition === true,
      });
      res.status(201).json(post);
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async updatePost(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id || '').trim();
      const data = UpdatePostSchema.parse(req.body);
      const updated = await updateMemberPost({
        userId: req.userId!,
        postId,
        content: data.content,
        stanceTag: data.stanceTag,
        images: data.images?.map((img) => ({
          key: img.key,
          url: img.url,
          width: img.width ?? null,
          height: img.height ?? null,
          alt: img.alt ?? null,
        })),
      });
      res.json({ success: true, post: updated });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async deletePost(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id || '').trim();
      const result = await deleteMemberPost({
        userId: req.userId!,
        postId,
        requireAdminOverrideCheck: () => assertAdminMfaIfEnrolled(req, req.userId!),
      });
      res.json({ success: true, ...result });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async toggleBookmark(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id || '').trim();
      const result = await togglePostBookmark({ userId: req.userId!, postId });
      res.json({ success: true, ...result });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async votePoll(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const postId = String(req.params.id || '').trim();
      const { optionId } = VotePollSchema.parse(req.body);
      const poll = await voteOnPostPoll({ userId: req.userId!, postId, optionId });
      res.json({ success: true, postId, poll });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async addComment(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.userId!;
      const { id: postId } = req.params;
      const data = AddCommentSchema.parse(req.body);

      const post = await prisma.post.findUnique({
        where: { id: postId },
        select: { id: true, status: true, authorId: true, taggedSymbols: true },
      });
      if (!post || (post.status && post.status !== 'PUBLISHED')) {
        return res.status(404).json({ error: 'Post not found' });
      }

      let resolvedParentId: string | null = null;
      let parentAuthorId: string | null = null;
      if (data.parentCommentId) {
        const parent = await prisma.comment.findUnique({
          where: { id: data.parentCommentId },
          select: { id: true, postId: true, parentCommentId: true, authorId: true },
        });
        if (!parent || parent.postId !== postId) {
          return res.status(404).json({ error: 'Parent comment not found' });
        }
        // Keep clean IG/FB 2-level nesting: replying to a reply attaches under its root comment
        resolvedParentId = parent.parentCommentId ?? parent.id;
        parentAuthorId = parent.authorId ?? null;
      }

      const comment = await prisma.$transaction(async (tx: any) => {
        const newComment = await tx.comment.create({
          data: {
            postId,
            authorId: userId,
            content: data.content,
            parentCommentId: resolvedParentId,
          },
          include: { author: { select: { id: true, displayName: true } } },
        });

        await tx.post.update({
          where: { id: postId },
          data: { commentsCount: { increment: 1 } },
        });

        return newComment;
      });

      const activeSub =
        typeof (prisma as any).userSubscription?.findFirst === 'function'
          ? await prisma.userSubscription
              .findFirst({
                where: { userId, status: 'ACTIVE', currentPeriodEnd: { gt: new Date() } },
                orderBy: { currentPeriodEnd: 'desc' },
                select: { planCode: true },
              })
              .catch(() => null)
          : null;

      const actorName = comment.author?.displayName?.trim() || 'Thành viên cộng đồng';
      const commentSnippet = data.content.trim().slice(0, 140);
      const primarySym = Array.isArray(post.taggedSymbols) && post.taggedSymbols[0] ? post.taggedSymbols[0] : null;
      if (post.authorId && post.authorId !== userId) {
        notificationsService.notifyAsync({
          userId: post.authorId,
          category: 'COMMUNITY',
          type: 'POST_COMMENT',
          title: `${actorName} đã bình luận bài viết của bạn`,
          body: commentSnippet,
          link: `/community?post=${encodeURIComponent(postId)}`,
          symbol: primarySym,
          dedupeKey: `post_comment:${comment.id}`,
        });
      }
      if (parentAuthorId && parentAuthorId !== userId && parentAuthorId !== post.authorId) {
        notificationsService.notifyAsync({
          userId: parentAuthorId,
          category: 'COMMUNITY',
          type: 'COMMENT_REPLY',
          title: `${actorName} đã trả lời bình luận của bạn`,
          body: commentSnippet,
          link: `/community?post=${encodeURIComponent(postId)}`,
          symbol: primarySym,
          dedupeKey: `comment_reply:${comment.id}`,
        });
      }

      res.status(201).json({
        ...comment,
        authorIsAi: false,
        verdicts: null,
        likesCount: 0,
        likedByMe: false,
        replies: [],
        author: {
          ...comment.author,
          planCode: activeSub?.planCode ?? 'FREE',
        },
      });
    } catch (error) {
      handleCommunityError(error, res, next);
    }
  },

  async toggleReaction(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.userId!;
      const postId = String(req.params.id || '').trim();
      const { type } = ReactPostSchema.parse(req.body ?? {});
      const result = await togglePostReaction({ userId, postId, type });
      res.json(result);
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

      let action: 'added' | 'removed' = 'added';
      try {
        const existingReaction = await prisma.reaction.findUnique({
          where: { userId_commentId: { userId, commentId } },
        });

        if (existingReaction) {
          await prisma.reaction.delete({ where: { id: existingReaction.id } });
          action = 'removed';
        } else {
          await prisma.reaction.create({
            data: { userId, commentId },
          });
          action = 'added';
        }
      } catch (err: any) {
        if (err?.code !== 'P2002' && err?.code !== 'P2025') throw err;
        const latest = await prisma.reaction.findUnique({
          where: { userId_commentId: { userId, commentId } },
        });
        action = latest ? 'added' : 'removed';
      }

      const likesCount = await prisma.reaction.count({ where: { commentId } });
      if (action === 'added' && comment.authorId && comment.authorId !== userId) {
        void prisma.user
          .findUnique({ where: { id: userId }, select: { displayName: true, email: true } })
          .then((actor) => {
            const actorName = actor?.displayName?.trim() || actor?.email?.split('@')[0] || 'Một thành viên';
            notificationsService.notifyAsync({
              userId: comment.authorId,
              category: 'COMMUNITY',
              type: 'COMMENT_REACTION',
              title: `${actorName} đã thích bình luận của bạn`,
              body: String(comment.content || '').trim().slice(0, 140) || 'Bình luận của bạn vừa nhận thêm lượt đồng tình.',
              link: '/community',
              dedupeKey: `comment_react:${commentId}:${userId}`,
            });
          })
          .catch(() => {});
      }
      res.json({ success: true, action, likesCount });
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
