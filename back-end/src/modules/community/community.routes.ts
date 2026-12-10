import { Router } from 'express';
import { communityController } from './community.controller';
import { authMiddleware, optionalAuth } from '../../middleware/auth';
import { internalAuth } from '../../middleware/internalAuth';
import {
  communityAiLimiter,
  communityCommentWriteLimiter,
  communityPostWriteLimiter,
} from '../../middleware/rateLimiter';

const router = Router();

// Writes performed by internal ingestion/AI/cron services.
router.post('/news/ingest', internalAuth, communityController.ingestNews);
router.post('/bot/posts', internalAuth, communityController.createBotPost);

// Community-First Social Stream + Parallel Live News Wire + Composer Hints
router.get('/stream', optionalAuth, communityController.getStream);
router.get('/wire', optionalAuth, communityController.getWire);
router.get('/composer/hints', optionalAuth, communityController.getComposerHints);
router.get('/news/:docId', optionalAuth, communityController.getNewsDetail);

// News AI Deep Analysis (Pro/Premium gated for uncached; cached free) + 3-Way Reaction + Inline Comments
router.post('/news/:docId/analyze', authMiddleware, communityAiLimiter, communityController.analyzeNews);
router.post('/news/:docId/vote', authMiddleware, communityController.voteNews);
router.get('/news/:docId/comments', communityController.getNewsComments);
router.post('/news/:docId/comments', authMiddleware, communityCommentWriteLimiter, communityController.addNewsComment);

// Community Analyst Leaderboard & Profile
router.get('/leaderboard', optionalAuth, communityController.getLeaderboard);
router.get('/profile/:id', optionalAuth, communityController.getProfile);

// Member Posts / Moderation Review / AI Reply Hide / Comments / Reactions
router.get('/posts', communityController.getPosts);
router.post('/posts', authMiddleware, communityPostWriteLimiter, communityController.createPost);
router.get('/posts/:id', communityController.getPost);
router.post('/posts/:id/review', authMiddleware, communityController.reviewPost);
router.post('/posts/:id/hide-ai-reply', authMiddleware, communityController.hideAiReply);
router.get('/posts/:id/comments', communityController.getPostComments);
router.post('/posts/:id/comments', authMiddleware, communityCommentWriteLimiter, communityController.addComment);
router.post('/posts/:id/react', authMiddleware, communityController.toggleReaction);
router.post('/comments/:id/react', authMiddleware, communityController.toggleCommentReaction);
router.get('/insights', communityController.getInsights);
router.get('/experts/top', communityController.getTopExperts);

export default router;
