import { Request } from 'express';

export const ADMIN_ROLES = [
  'AUDITOR_RO',
  'SUPPORT_MOD',
  'RESEARCH_CURATOR',
  'QUANT_OPS',
  'SUPER_ADMIN',
] as const;

export type AdminRole = (typeof ADMIN_ROLES)[number];
export type SystemUserRole = 'USER' | AdminRole;
export type UserAccountStatus = 'ACTIVE' | 'SUSPENDED' | 'LOCKED';

export const ADMIN_PERMISSIONS = [
  'telemetry:read',
  'audit:read',
  'audit:verify',
  'quant:read',
  'quant:trigger',
  'quant:propose_rule',
  'quant:approve_rule',
  'sag:read',
  'sag:triage',
  'sag:outbox_drain',
  'finops:read',
  'finops:quota',
  'iam:read',
  'iam:unmask_pii',
  'iam:manage_user',
  'oms:read',
  'community:moderate',
  'flags:manage',
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export type AdminActionTier = 'READ' | 'TIER_1' | 'TIER_2_SUDO' | 'TIER_3_FOUR_EYES';

export const ROLE_PERMISSIONS: Record<AdminRole, readonly AdminPermission[]> = {
  AUDITOR_RO: [
    'telemetry:read',
    'audit:read',
    'audit:verify',
    'quant:read',
    'sag:read',
    'finops:read',
    'iam:read',
    'oms:read',
  ],
  SUPPORT_MOD: [
    'telemetry:read',
    'iam:read',
    'iam:unmask_pii',
    'iam:manage_user',
    'oms:read',
    'community:moderate',
  ],
  RESEARCH_CURATOR: [
    'telemetry:read',
    'sag:read',
    'sag:triage',
    'sag:outbox_drain',
    'finops:read',
    'audit:read',
  ],
  QUANT_OPS: [
    'telemetry:read',
    'audit:read',
    'audit:verify',
    'quant:read',
    'quant:trigger',
    'quant:propose_rule',
    'quant:approve_rule',
    'finops:read',
    'oms:read',
  ],
  SUPER_ADMIN: ADMIN_PERMISSIONS,
};

export function isAdminRole(role: string | null | undefined): role is AdminRole {
  return Boolean(role && (ADMIN_ROLES as readonly string[]).includes(role));
}

export function hasAdminPermission(role: AdminRole, permission: AdminPermission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export interface AdminSessionRecord {
  sessionId: string;
  userId: string;
  emailMask: string;
  displayName: string | null;
  role: AdminRole;
  csrfToken: string;
  ipHash: string;
  uaHash: string;
  mfaMethod: 'WEBAUTHN' | 'TOTP';
  credentialId: string;
  createdAtMs: number;
  lastActiveAtMs: number;
  expiresAtMs: number;
}

export interface AdminMfaChallenge {
  challengeId: string;
  userId: string;
  email: string;
  displayName: string | null;
  role: AdminRole;
  purpose: 'LOGIN' | 'WEBAUTHN_ENROLL' | 'STEP_UP';
  webauthnChallenge: string;
  actionType?: string;
  payloadSha256?: string;
  ipHash: string;
  uaHash: string;
  expiresAtMs: number;
}

export interface StepUpGrantRecord {
  token: string;
  sessionId: string;
  userId: string;
  actionType: string;
  payloadSha256: string;
  expiresAtMs: number;
}

export interface AdminRequest extends Request {
  adminSession?: AdminSessionRecord;
  stepUpVerified?: boolean;
}

export interface RuntimeFeatureFlags {
  maintenanceBanner: string | null;
  researchChatThinkingEnabled: boolean;
  researchMaxConcurrency: number;
  finopsDailyBudgetUsd: number;
  newRegistrationsEnabled: boolean;
  updatedAt: string;
  updatedBy: string;
}
