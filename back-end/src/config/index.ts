import dotenv from 'dotenv';
import path from 'path';

dotenv.config();
// Non-overriding fallback to repo-root .env so shared local keys (e.g. PAYOS_*) work from either location.
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

function requireEnv(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function requireEnvProduction(key: string): string {
  const value = process.env[key];
  if (!value) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`Missing required environment variable in production: ${key}`);
    }
    return `dev-${key.toLowerCase()}-fallback`;
  }
  return value;
}

function parseFeatureMode(
  raw: string | undefined,
  fallback: 'off' | 'shadow' | 'live',
): 'off' | 'shadow' | 'live' {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === 'off' || clean === 'shadow' || clean === 'live') return clean;
  return fallback;
}

const isProduction = process.env.NODE_ENV === 'production';

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3001', 10),
  corsOrigin: isProduction
    ? requireEnv('CORS_ORIGIN')
    : process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  databaseUrl: requireEnv('DATABASE_URL', 'postgresql://postgres:password@localhost:5432/aiinvest'),
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  aiEngineUrl: process.env.AI_ENGINE_URL ?? 'http://localhost:8000',
  internalServiceToken: requireEnvProduction('INTERNAL_SERVICE_TOKEN'),
  aiEngineAdminToken: requireEnvProduction('AI_ENGINE_ADMIN_TOKEN'),
  adminMfaEncryptionKey: requireEnvProduction('ADMIN_MFA_ENCRYPTION_KEY'),
  adminWebauthnRpId: process.env.ADMIN_WEBAUTHN_RP_ID ?? 'localhost',
  sagApiUrl: process.env.SAG_API_URL || 'http://localhost:8000',
  sagBffServiceToken: process.env.SAG_BFF_SERVICE_TOKEN || '',
  sagResearchOrgId: process.env.SAG_RESEARCH_ORG_ID || 'aiinvest-default',
  communityXkiro: {
    baseUrl: (process.env.COMMUNITY_XKIRO_BASE_URL || 'https://api.xkiro.com/v1').replace(/\/+$/, ''),
    apiKeys: Array.from(
      new Set(
        (process.env.COMMUNITY_XKIRO_API_KEYS || '')
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      ),
    ),
  },
  communityDesk: {
    triageMode: parseFeatureMode(process.env.COMMUNITY_AI_TRIAGE_MODE, 'off'),
    postsMode: parseFeatureMode(process.env.COMMUNITY_AI_POSTS_MODE, 'off'),
    replyMode: parseFeatureMode(process.env.COMMUNITY_AI_REPLY_MODE, 'off'),
    deepAnalysisMode: parseFeatureMode(process.env.COMMUNITY_DEEP_ANALYSIS_MODE, 'live'),
    retentionMode: (process.env.COMMUNITY_RETENTION_MODE === 'apply' ? 'apply' : 'dry_run') as
      | 'dry_run'
      | 'apply',
    dailyTokenCap: Math.max(
      100_000,
      parseInt(process.env.COMMUNITY_LLM_DAILY_TOKEN_CAP ?? '1600000', 10) || 1_600_000,
    ),
    botEmail: (process.env.COMMUNITY_BOT_EMAIL || 'bot@aiinvest.com').trim(),
    botDisplayName: 'AIInvest Research',
  },
  billing: {
    usdVndRate: Math.max(20000, parseInt(process.env.BILLING_USD_VND_RATE ?? '26500', 10) || 26500),
    orderTtlMinutes: Math.max(5, parseInt(process.env.BILLING_ORDER_TTL_MINUTES ?? '15', 10) || 15),
    payos: {
      baseUrl: (process.env.PAYOS_BASE_URL || 'https://api-merchant.payos.vn').replace(/\/+$/, ''),
      clientId: (process.env.PAYOS_CLIENT_ID || '').trim(),
      apiKey: (process.env.PAYOS_API_KEY || '').trim(),
      checksumKey: (process.env.PAYOS_CHECKSUM_KEY || '').trim(),
    },
  },
  dnse: {
    enabled: process.env.DNSE_ENABLED === 'true',
    redisChannelPrefix: process.env.DNSE_REDIS_CHANNEL_PREFIX ?? 'dnse:event',
  },
  rateLimit: {
    mode: (process.env.RATE_LIMIT_MODE === 'shadow' ? 'shadow' : 'enforce') as 'enforce' | 'shadow',
  },
  jwt: {
    accessSecret: requireEnvProduction('JWT_ACCESS_SECRET') || requireEnvProduction('JWT_SECRET'),
    refreshSecret: requireEnvProduction('JWT_REFRESH_SECRET') || requireEnvProduction('JWT_SECRET'),
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '30m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
  },
  cacheTtl: {
    indices: 2,
    breadth: 5,
    snapshot: 3,
    orderbook: 1,
    ohlcv: 60,
    profile: 3600,
    fundamentals: 21600,
    screener: 30,
    consensus: 300,
  },
} as const;
