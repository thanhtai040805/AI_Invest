import { Router } from 'express';
import { communityController } from './community.controller';
import { authMiddleware, optionalAuth } from '../../middleware/auth';
import { internalAuth } from '../../middleware/internalAuth';
import { communityAiLimiter } from '../../middleware/rateLimiter';

const router = Router();

// Writes performed by internal ingestion/AI/cron services.
router.post('/news/ingest', internalAuth, communityController.ingestNews);
router.post('/bot/posts', internalAuth, communityController.createBotPost);

// Unified News-First Community Feed & Live Refresh
router.get('/feed', optionalAuth, communityController.getFeed);
router.post('/news/sync', authMiddleware, communityController.syncNews);
router.get('/news/:docId', optionalAuth, communityController.getNewsDetail);

// News AI Deep Analysis (2-Key Xkiro Pool) + 3-Way Reaction + Inline Comments
router.post('/news/:docId/analyze', authMiddleware, communityAiLimiter, communityController.analyzeNews);
router.post('/news/:docId/vote', authMiddleware, communityController.voteNews);
router.get('/news/:docId/comments', communityController.getNewsComments);
router.post('/news/:docId/comments', authMiddleware, communityController.addNewsComment);

// Community Analyst Leaderboard & Profile
router.get('/leaderboard', optionalAuth, communityController.getLeaderboard);
router.get('/profile/:id', optionalAuth, communityController.getProfile);

// Member Posts / Comments / Reactions
router.get('/posts', communityController.getPosts);
router.post('/posts', authMiddleware, communityController.createPost);
router.get('/posts/:id', communityController.getPost);
router.get('/posts/:id/comments', communityController.getPostComments);
router.post('/posts/:id/comments', authMiddleware, communityController.addComment);
router.post('/posts/:id/react', authMiddleware, communityController.toggleReaction);
router.post('/comments/:id/react', authMiddleware, communityController.toggleCommentReaction);
router.get('/insights', communityController.getInsights);
router.get('/experts/top', communityController.getTopExperts);

export default router;
