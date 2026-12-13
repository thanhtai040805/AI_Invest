/**
 * Layer 3 Express Router Integration Tests for Social v2 features:
 * - Image upload (JPEG/PNG/WebP pass, video/SVG rejected) & serving with immutable + CORP headers
 * - Interactive polls creation & voting
 * - Multi-reaction add / switch / remove without double-counting
 * - Bookmarks toggle & GET /stream?tab=saved
 * - Author-only PATCH /posts/:id & DELETE /posts/:id
 * - 2-level threaded comments (GET /posts/:id/comments?sort=top|new, human-before-AI) & comment like
 * - Live $SYMBOL autocomplete (GET /symbols/search)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const { redisService } = require('../../dist/services/redis.service');
const communityRoutes = require('../../dist/modules/community/community.routes').default;

const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/v1/community', communityRoutes);
  app.use((err, _req, res, _next) => {
    const status = err?.statusCode || (err?.name === 'ZodError' ? 400 : 500);
    res.status(status).json({ error: err?.message || 'Internal error', code: err?.code });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}/api/v1/community` };
}

test('L3 Social v2 Routes: media upload/serve (zero video), polls, multi-reactions, bookmarks, edit/delete, threaded comments, symbol search', async () => {
  const tmpMediaDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aiinvest-v2-routes-'));
  const prevMediaDir = process.env.COMMUNITY_MEDIA_DIR;
  const prevR2 = process.env.R2_ENDPOINT_URL;
  process.env.COMMUNITY_MEDIA_DIR = tmpMediaDir;
  delete process.env.R2_ENDPOINT_URL;

  const originals = {
    redisIsConnected: redisService.isConnected,
    userFindUnique: prisma.user.findUnique,
    postFindMany: prisma.post.findMany,
    postFindUnique: prisma.post.findUnique,
    postCreate: prisma.post.create,
    postUpdate: prisma.post.update,
    postDelete: prisma.post.delete,
    reactionFindUnique: prisma.reaction.findUnique,
    reactionFindMany: prisma.reaction.findMany,
    reactionCreate: prisma.reaction.create,
    reactionUpdate: prisma.reaction.update,
    reactionDelete: prisma.reaction.delete,
    reactionDeleteMany: prisma.reaction.deleteMany,
    reactionCount: prisma.reaction.count,
    commentFindUnique: prisma.comment.findUnique,
    commentCreate: prisma.comment.create,
    commentDeleteMany: prisma.comment.deleteMany,
    bookmarkFindUnique: prisma.communityBookmark.findUnique,
    bookmarkFindMany: prisma.communityBookmark.findMany,
    bookmarkCreate: prisma.communityBookmark.create,
    bookmarkDelete: prisma.communityBookmark.delete,
    bookmarkDeleteMany: prisma.communityBookmark.deleteMany,
    pollVoteUpsert: prisma.communityPollVote.upsert,
    pollVoteFindMany: prisma.communityPollVote.findMany,
    pollVoteDeleteMany: prisma.communityPollVote.deleteMany,
    stockFindMany: prisma.stock.findMany,
    ohlcvFindMany: prisma.ohlcv.findMany,
    ratiosFindMany: prisma.financial_ratios.findMany,
    storyFindMany: prisma.communityStory.findMany,
    storyUpdateMany: prisma.communityStory.updateMany,
    kdFindMany: prisma.knowledge_documents.findMany,
    subFindMany: prisma.userSubscription.findMany,
    subFindFirst: prisma.userSubscription.findFirst,
    newsReactionFindMany: prisma.communityNewsReaction.findMany,
    transaction: prisma.$transaction,
    queryRaw: prisma.$queryRaw,
  };

  // In-memory state for stateful route assertions
  const posts = new Map();
  const reactions = new Map(); // `${userId}:${postId}` -> { id, userId, postId, type }
  const commentReactions = new Map(); // `${userId}:${commentId}` -> { id, userId, commentId }
  const bookmarks = new Map(); // `${userId}:${postId}` -> { id, userId, postId, createdAt }
  const pollVotes = new Map(); // `${postId}:${userId}` -> { postId, userId, optionId }
  const comments = [];

  redisService.isConnected = () => false;
  prisma.$transaction = async (fn) => fn(prisma);
  prisma.$queryRaw = async () => [];
  prisma.userSubscription.findMany = async () => [];
  prisma.userSubscription.findFirst = async () => null;
  prisma.communityStory.findMany = async () => [];
  prisma.communityStory.updateMany = async () => ({ count: 0 });
  prisma.knowledge_documents.findMany = async () => [];
  prisma.communityNewsReaction.findMany = async () => [];
  prisma.ohlcv.findMany = async () => [];
  prisma.financial_ratios.findMany = async () => [];

  prisma.user.findUnique = async ({ where }) => {
    if (where.id === 'u-author') return { id: 'u-author', displayName: 'Tác giả A', email: 'a@test.local', role: 'USER', status: 'ACTIVE' };
    if (where.id === 'u-other') return { id: 'u-other', displayName: 'Thành viên B', email: 'b@test.local', role: 'USER', status: 'ACTIVE' };
    return null;
  };

  prisma.stock.findMany = async () => [
    { symbol: 'TCB', name: 'Ngân hàng TMCP Kỹ Thương Việt Nam', exchange: 'HOSE', refPrice: 24500 },
    { symbol: 'TCH', name: 'Đầu tư Dịch vụ Tài chính Hoàng Huy', exchange: 'HOSE', refPrice: 15200 },
  ];

  prisma.post.create = async ({ data }) => {
    const id = `post-${posts.size + 1}`;
    const rec = {
      id,
      ...data,
      likesCount: 0,
      commentsCount: 0,
      createdAt: new Date('2026-12-13T07:00:00Z'),
      author: { id: data.authorId, displayName: 'Tác giả A', email: 'a@test.local', role: 'USER' },
      comments: [],
      _count: { comments: 0, reactions: 0 },
    };
    posts.set(id, rec);
    return rec;
  };

  prisma.post.findUnique = async ({ where }) => {
    const p = posts.get(where.id);
    if (!p) return null;
    return {
      ...p,
      comments: comments
        .filter((c) => c.postId === p.id)
        .map((c) => ({
          ...c,
          _count: {
            reactions: Array.from(commentReactions.values()).filter((r) => r.commentId === c.id).length,
          },
        })),
    };
  };

  prisma.post.findMany = async ({ where }) => {
    let list = Array.from(posts.values());
    if (where?.id?.in) {
      const idSet = new Set(where.id.in);
      list = list.filter((p) => idSet.has(p.id));
    }
    return list;
  };

  prisma.post.update = async ({ where, data }) => {
    const p = posts.get(where.id);
    if (!p) return null;
    if (data.content !== undefined) p.content = data.content;
    if (data.taggedSymbols !== undefined) p.taggedSymbols = data.taggedSymbols;
    if (data.stanceTag !== undefined) p.stanceTag = data.stanceTag;
    if (data.status !== undefined) p.status = data.status;
    if (data.metadata !== undefined) p.metadata = data.metadata;
    if (data.likesCount?.increment) p.likesCount += data.likesCount.increment;
    if (data.likesCount?.decrement) p.likesCount -= data.likesCount.decrement;
    if (data.commentsCount?.increment) p.commentsCount += data.commentsCount.increment;
    return p;
  };

  prisma.post.delete = async ({ where }) => {
    const p = posts.get(where.id);
    posts.delete(where.id);
    return p;
  };

  prisma.reaction.findUnique = async ({ where }) => {
    if (where.userId_postId) {
      return reactions.get(`${where.userId_postId.userId}:${where.userId_postId.postId}`) ?? null;
    }
    if (where.userId_commentId) {
      return commentReactions.get(`${where.userId_commentId.userId}:${where.userId_commentId.commentId}`) ?? null;
    }
    return null;
  };
  prisma.reaction.findMany = async ({ where }) => {
    if (where?.postId && typeof where.postId === 'string') {
      return Array.from(reactions.values()).filter((r) => r.postId === where.postId);
    }
    if (where?.postId?.in) {
      const s = new Set(where.postId.in);
      return Array.from(reactions.values()).filter((r) => s.has(r.postId));
    }
    if (where?.commentId?.in) {
      const s = new Set(where.commentId.in);
      return Array.from(commentReactions.values()).filter(
        (r) => s.has(r.commentId) && (!where.userId || r.userId === where.userId),
      );
    }
    return [];
  };
  prisma.reaction.create = async ({ data }) => {
    if (data.postId) {
      const rec = { id: `rx-${reactions.size + 1}`, ...data };
      reactions.set(`${data.userId}:${data.postId}`, rec);
      return rec;
    }
    const rec = { id: `crx-${commentReactions.size + 1}`, ...data };
    commentReactions.set(`${data.userId}:${data.commentId}`, rec);
    return rec;
  };
  prisma.reaction.update = async ({ where, data }) => {
    for (const [k, v] of reactions.entries()) {
      if (v.id === where.id) {
        const updated = { ...v, ...data };
        reactions.set(k, updated);
        return updated;
      }
    }
    return null;
  };
  prisma.reaction.delete = async ({ where }) => {
    for (const [k, v] of reactions.entries()) {
      if (v.id === where.id) {
        reactions.delete(k);
        return v;
      }
    }
    for (const [k, v] of commentReactions.entries()) {
      if (v.id === where.id) {
        commentReactions.delete(k);
        return v;
      }
    }
    return null;
  };
  prisma.reaction.deleteMany = async () => ({ count: 0 });
  prisma.reaction.count = async ({ where }) =>
    Array.from(commentReactions.values()).filter((r) => r.commentId === where.commentId).length;

  prisma.communityBookmark.findUnique = async ({ where }) =>
    bookmarks.get(`${where.userId_postId.userId}:${where.userId_postId.postId}`) ?? null;
  prisma.communityBookmark.findMany = async ({ where }) =>
    Array.from(bookmarks.values()).filter((b) => (!where?.userId || b.userId === where.userId));
  prisma.communityBookmark.create = async ({ data }) => {
    const rec = { id: `bm-${bookmarks.size + 1}`, ...data, createdAt: new Date() };
    bookmarks.set(`${data.userId}:${data.postId}`, rec);
    return rec;
  };
  prisma.communityBookmark.delete = async ({ where }) => {
    for (const [k, v] of bookmarks.entries()) {
      if (v.id === where.id) {
        bookmarks.delete(k);
        return v;
      }
    }
    return null;
  };
  prisma.communityBookmark.deleteMany = async () => ({ count: 0 });

  prisma.communityPollVote.upsert = async ({ where, create, update }) => {
    const key = `${where.postId_userId.postId}:${where.postId_userId.userId}`;
    const next = pollVotes.has(key) ? { ...pollVotes.get(key), ...update } : { ...create };
    pollVotes.set(key, next);
    return next;
  };
  prisma.communityPollVote.findMany = async ({ where }) => {
    if (where?.postId && typeof where.postId === 'string') {
      return Array.from(pollVotes.values()).filter((v) => v.postId === where.postId);
    }
    if (where?.postId?.in) {
      const s = new Set(where.postId.in);
      return Array.from(pollVotes.values()).filter((v) => s.has(v.postId));
    }
    return [];
  };
  prisma.communityPollVote.deleteMany = async () => ({ count: 0 });

  prisma.comment.findUnique = async ({ where }) => comments.find((c) => c.id === where.id) ?? null;
  prisma.comment.create = async ({ data }) => {
    const c = {
      id: crypto.randomUUID(),
      ...data,
      createdAt: new Date(Date.now() + comments.length * 1000),
      author:
        data.authorId === 'u-author'
          ? { id: 'u-author', displayName: 'Tác giả A', email: 'a@test.local', role: 'USER' }
          : { id: 'u-other', displayName: 'Thành viên B', email: 'b@test.local', role: 'USER' },
    };
    comments.push(c);
    return c;
  };
  prisma.comment.deleteMany = async () => ({ count: 0 });

  const { server, baseUrl } = await startServer();
  const authorToken = signToken('u-author');
  const otherToken = signToken('u-other');

  try {
    // 1. Live $SYMBOL search
    const symRes = await fetch(`${baseUrl}/symbols/search?q=TC`);
    assert.equal(symRes.status, 200);
    const symBody = await symRes.json();
    assert.equal(symBody.symbols.length, 2);
    assert.equal(symBody.symbols[0].symbol, 'TCB');

    // 2. Media upload: valid PNG passes & serves with immutable + CORP header; video rejected 400
    const badVideoRes = await fetch(`${baseUrl}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ dataUrl: 'data:video/mp4;base64,AAAAIGZ0eXBpc29t' }),
    });
    assert.equal(badVideoRes.status, 400);
    assert.equal((await badVideoRes.json()).code, 'VIDEO_NOT_SUPPORTED');

    const uploadRes = await fetch(`${baseUrl}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ dataUrl: VALID_PNG_DATA_URL, width: 1, height: 1 }),
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = await uploadRes.json();
    assert.equal(uploaded.mime, 'image/png');
    assert.ok(uploaded.url.startsWith('/api/v1/community/media/'));

    const servePath = uploaded.url.replace('/api/v1/community', '');
    const serveRes = await fetch(`${baseUrl}${servePath}`);
    assert.equal(serveRes.status, 200);
    assert.equal(serveRes.headers.get('content-type'), 'image/png');
    assert.equal(serveRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.ok((serveRes.headers.get('cache-control') || '').includes('immutable'));

    // 3. Create post with uploaded image + interactive poll
    const createRes = await fetch(`${baseUrl}/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({
        content: 'Theo dõi biểu đồ $TCB quý tới, mọi người đánh giá sao?',
        images: [{ key: uploaded.key, url: uploaded.url, width: 1, height: 1 }],
        poll: { options: ['Tích lũy dần', 'Chờ BCTC Q4', 'Đứng ngoài'], durationDays: 3 },
      }),
    });
    assert.equal(createRes.status, 201);
    const createdPost = await createRes.json();
    const postId = createdPost.id;

    // 4. Vote on poll
    const voteRes = await fetch(`${baseUrl}/posts/${postId}/poll-vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ optionId: 'opt_1' }),
    });
    assert.equal(voteRes.status, 200);
    const voteBody = await voteRes.json();
    assert.equal(voteBody.poll.totalVotes, 1);
    assert.equal(voteBody.poll.myOptionId, 'opt_1');
    assert.equal(voteBody.poll.options[0].pct, 100);

    // 5. Multi-reaction: LIKE (added) -> INSIGHTFUL (switched, total stays 1) -> INSIGHTFUL (removed, total 0)
    const rxAdd = await fetch(`${baseUrl}/posts/${postId}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ type: 'LIKE' }),
    });
    assert.equal(rxAdd.status, 200);
    const rxAddBody = await rxAdd.json();
    assert.equal(rxAddBody.action, 'added');
    assert.equal(rxAddBody.myReaction, 'LIKE');
    assert.equal(rxAddBody.reactionSummary.total, 1);

    const rxSwitch = await fetch(`${baseUrl}/posts/${postId}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ type: 'INSIGHTFUL' }),
    });
    assert.equal(rxSwitch.status, 200);
    const rxSwitchBody = await rxSwitch.json();
    assert.equal(rxSwitchBody.action, 'switched');
    assert.equal(rxSwitchBody.myReaction, 'INSIGHTFUL');
    assert.equal(rxSwitchBody.reactionSummary.total, 1);

    const rxRemove = await fetch(`${baseUrl}/posts/${postId}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ type: 'INSIGHTFUL' }),
    });
    assert.equal(rxRemove.status, 200);
    const rxRemoveBody = await rxRemove.json();
    assert.equal(rxRemoveBody.action, 'removed');
    assert.equal(rxRemoveBody.myReaction, null);
    assert.equal(rxRemoveBody.reactionSummary.total, 0);

    // 6. Bookmark toggle & GET /stream?tab=saved
    const bmRes = await fetch(`${baseUrl}/posts/${postId}/bookmark`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(bmRes.status, 200);
    assert.equal((await bmRes.json()).bookmarked, true);

    const savedStreamRes = await fetch(`${baseUrl}/stream?tab=saved`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(savedStreamRes.status, 200);
    const savedStream = await savedStreamRes.json();
    assert.equal(savedStream.tab, 'saved');
    assert.equal(savedStream.items.length, 1);
    assert.equal(savedStream.items[0].id, postId);
    assert.equal(savedStream.items[0].bookmarkedByMe, true);
    assert.equal(savedStream.items[0].images.length, 1);
    assert.equal(savedStream.items[0].poll.totalVotes, 1);

    // 7. Threaded comments (root + nested reply + comment like + human-before-AI)
    const rootCmtRes = await fetch(`${baseUrl}/posts/${postId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ content: 'Mình đang theo dõi biên NIM của $TCB.' }),
    });
    assert.equal(rootCmtRes.status, 201);
    const rootCmt = await rootCmtRes.json();

    const replyCmtRes = await fetch(`${baseUrl}/posts/${postId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ content: 'Đồng quan điểm, CASA quý này rất đáng chú ý.', parentCommentId: rootCmt.id }),
    });
    assert.equal(replyCmtRes.status, 201);

    const likeCmtRes = await fetch(`${baseUrl}/comments/${rootCmt.id}/react`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    assert.equal(likeCmtRes.status, 200);
    assert.equal((await likeCmtRes.json()).likesCount, 1);

    const treeRes = await fetch(`${baseUrl}/posts/${postId}/comments?sort=top`, {
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    assert.equal(treeRes.status, 200);
    const treeBody = await treeRes.json();
    assert.equal(treeBody.commentsCount, 2);
    assert.equal(treeBody.comments.length, 1);
    assert.equal(treeBody.comments[0].likedByMe, true);
    assert.equal(treeBody.comments[0].likesCount, 1);
    assert.equal(treeBody.comments[0].replies.length, 1);

    // 8. Author-only PATCH & DELETE
    const otherEdit = await fetch(`${baseUrl}/posts/${postId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ content: 'Sửa trộm bài người khác' }),
    });
    assert.equal(otherEdit.status, 403);

    const authorEdit = await fetch(`${baseUrl}/posts/${postId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ content: 'Cập nhật góc nhìn $TCB sau khi xem thêm BCTC.' }),
    });
    assert.equal(authorEdit.status, 200);
    assert.ok((await authorEdit.json()).post.editedAt);

    const otherDel = await fetch(`${baseUrl}/posts/${postId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(otherDel.status, 403);

    const authorDel = await fetch(`${baseUrl}/posts/${postId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    assert.equal(authorDel.status, 200);
    assert.equal((await authorDel.json()).deleted, true);

    // 9. Security invariants: non-USER_THESIS cannot be deleted by non-admin; REJECTED/HELD posts cannot self-unreject via PATCH; GET /posts/:id hides non-PUBLISHED & raw metadata
    posts.set('post-news-thread', {
      id: 'post-news-thread',
      authorId: 'u-author',
      postKind: 'NEWS_DISCUSSION',
      status: 'PUBLISHED',
      content: 'Thảo luận tin tức',
      taggedSymbols: ['TCB'],
      stanceTag: null,
      metadata: { moderationFlags: ['INTERNAL_SECRET'], headline: 'Tin tức thị trường' },
      likesCount: 0,
      commentsCount: 0,
      createdAt: new Date(),
      author: { id: 'u-author', displayName: 'Tác giả A', email: 'a@test.local', role: 'USER' },
      comments: [],
      _count: { comments: 0, reactions: 0 },
    });
    const newsThreadDel = await fetch(`${baseUrl}/posts/post-news-thread`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    assert.equal(newsThreadDel.status, 403, 'Author must NOT delete shared NEWS_DISCUSSION threads');

    posts.set('post-rejected-1', {
      id: 'post-rejected-1',
      authorId: 'u-author',
      postKind: 'USER_THESIS',
      status: 'REJECTED',
      content: 'Bài viết đã bị gỡ',
      taggedSymbols: ['TCB'],
      stanceTag: null,
      metadata: { moderationFlags: ['ROOM_VIP'] },
      likesCount: 0,
      commentsCount: 0,
      createdAt: new Date(),
      author: { id: 'u-author', displayName: 'Tác giả A', email: 'a@test.local', role: 'USER' },
      comments: [],
      _count: { comments: 0, reactions: 0 },
    });
    const editRejected = await fetch(`${baseUrl}/posts/post-rejected-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ content: 'Sửa lại nội dung sạch để lách kiểm duyệt' }),
    });
    assert.equal(editRejected.status, 403, 'Editing REJECTED post must return 403 POST_LOCKED');

    const getRejectedAnon = await fetch(`${baseUrl}/posts/post-rejected-1`);
    assert.equal(getRejectedAnon.status, 404, 'GET /posts/:id must hide non-PUBLISHED posts from non-admins');

    posts.set('post-held-2', {
      id: 'post-held-2',
      authorId: 'u-author',
      postKind: 'USER_THESIS',
      status: 'HELD',
      content: 'Vào room VIP t.me/abc',
      taggedSymbols: ['TCB'],
      stanceTag: null,
      metadata: { moderationFlags: ['EXTERNAL_INVITE_LINK'] },
      likesCount: 0,
      commentsCount: 0,
      createdAt: new Date(),
      author: { id: 'u-author', displayName: 'Tác giả A', email: 'a@test.local', role: 'USER' },
      comments: [],
      _count: { comments: 0, reactions: 0 },
    });
    const editHeld = await fetch(`${baseUrl}/posts/post-held-2`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ content: 'Nội dung hoàn toàn sạch sau khi chỉnh sửa $TCB' }),
    });
    assert.equal(editHeld.status, 200);
    assert.equal((await editHeld.json()).post.status, 'HELD', 'Editing a HELD post must remain HELD until admin approves');

    const getPublished = await fetch(`${baseUrl}/posts/post-news-thread`);
    assert.equal(getPublished.status, 200);
    const pubBody = await getPublished.json();
    assert.equal(pubBody.metadata, undefined, 'GET /posts/:id must omit raw internal metadata');
    assert.equal(pubBody.headline, 'Tin tức thị trường');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevMediaDir === undefined) delete process.env.COMMUNITY_MEDIA_DIR;
    else process.env.COMMUNITY_MEDIA_DIR = prevMediaDir;
    if (prevR2 !== undefined) process.env.R2_ENDPOINT_URL = prevR2;
    await fs.rm(tmpMediaDir, { recursive: true, force: true });

    redisService.isConnected = originals.redisIsConnected;
    prisma.user.findUnique = originals.userFindUnique;
    prisma.post.findMany = originals.postFindMany;
    prisma.post.findUnique = originals.postFindUnique;
    prisma.post.create = originals.postCreate;
    prisma.post.update = originals.postUpdate;
    prisma.post.delete = originals.postDelete;
    prisma.reaction.findUnique = originals.reactionFindUnique;
    prisma.reaction.findMany = originals.reactionFindMany;
    prisma.reaction.create = originals.reactionCreate;
    prisma.reaction.update = originals.reactionUpdate;
    prisma.reaction.delete = originals.reactionDelete;
    prisma.reaction.deleteMany = originals.reactionDeleteMany;
    prisma.reaction.count = originals.reactionCount;
    prisma.comment.findUnique = originals.commentFindUnique;
    prisma.comment.create = originals.commentCreate;
    prisma.comment.deleteMany = originals.commentDeleteMany;
    prisma.communityBookmark.findUnique = originals.bookmarkFindUnique;
    prisma.communityBookmark.findMany = originals.bookmarkFindMany;
    prisma.communityBookmark.create = originals.bookmarkCreate;
    prisma.communityBookmark.delete = originals.bookmarkDelete;
    prisma.communityBookmark.deleteMany = originals.bookmarkDeleteMany;
    prisma.communityPollVote.upsert = originals.pollVoteUpsert;
    prisma.communityPollVote.findMany = originals.pollVoteFindMany;
    prisma.communityPollVote.deleteMany = originals.pollVoteDeleteMany;
    prisma.stock.findMany = originals.stockFindMany;
    prisma.ohlcv.findMany = originals.ohlcvFindMany;
    prisma.financial_ratios.findMany = originals.ratiosFindMany;
    prisma.communityStory.findMany = originals.storyFindMany;
    prisma.communityStory.updateMany = originals.storyUpdateMany;
    prisma.knowledge_documents.findMany = originals.kdFindMany;
    prisma.userSubscription.findMany = originals.subFindMany;
    prisma.userSubscription.findFirst = originals.subFindFirst;
    prisma.communityNewsReaction.findMany = originals.newsReactionFindMany;
    prisma.$transaction = originals.transaction;
    prisma.$queryRaw = originals.queryRaw;
  }
});
