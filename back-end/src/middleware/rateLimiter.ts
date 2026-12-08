import rateLimit from 'express-rate-limit';

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth attempts, please try again later' },
});

export const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    const cleanOrig = (req.originalUrl || '').split('?')[0];
    const cleanPath = (req.path || '').split('?')[0];
    const isResearchChat =
      cleanPath === '/research-chat/sessions' ||
      cleanPath.startsWith('/research-chat/') ||
      cleanOrig === '/api/v1/ai/research-chat/sessions' ||
      cleanOrig.startsWith('/api/v1/ai/research-chat/');
    if (!isResearchChat) return false;
    if (req.method === 'GET') return true;
    // Creating an empty chat session triggers 0 LLM calls and must never trip the 10/min AI stream quota
    const isBlankSessionCreate =
      req.method === 'POST' &&
      (cleanPath === '/research-chat/sessions' || cleanOrig === '/api/v1/ai/research-chat/sessions');
    if (isBlankSessionCreate) return true;
    // Lightweight non-LLM user CRUD (already governed by 120/min apiLimiter) must not consume LLM stream quota
    const isMemoryCrud =
      cleanPath.startsWith('/research-chat/memories') ||
      cleanOrig.startsWith('/api/v1/ai/research-chat/memories');
    if (isMemoryCrud && (req.method === 'PATCH' || req.method === 'DELETE' || req.method === 'POST')) {
      return true;
    }
    const isSessionDelete =
      req.method === 'DELETE' &&
      (cleanPath.startsWith('/research-chat/sessions/') ||
        cleanOrig.startsWith('/api/v1/ai/research-chat/sessions/'));
    return isSessionDelete;
  },
  message: { error: 'AI rate limit exceeded. Please wait before sending more requests.' },
});

export const marketLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Market data rate limit exceeded.' },
});

export const screenerLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Screener rate limit exceeded.' },
});

export const portfolioLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Portfolio rate limit exceeded.' },
});
