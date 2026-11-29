import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../../config/database';
import { canonicalJsonSha256 } from './admin.crypto';
import { AdminActionTier } from './admin.types';

export const ADMIN_GENESIS_HASH = 'GENESIS_SOVEREIGN_ADMIN_LEDGER_V1_HOSE';

export interface AppendAdminAuditInput {
  actorId: string | null;
  actorEmailMask: string;
  actorRole: string;
  ipHash: string;
  action: string;
  tier: AdminActionTier;
  targetType: string;
  targetId?: string | null;
  stepUpVerified?: boolean;
  approvalId?: string | null;
  diffSummary?: Record<string, unknown> | null;
}

export interface AdminAuditChainVerificationResult {
  isValid: boolean;
  recordsChecked: number;
  headHash: string;
  genesisHash: string;
  tamperedBlockId: number | null;
  error: string | null;
  recentBlocks: Array<{
    id: number;
    createdAt: string;
    actorId: string | null;
    actorEmailMask: string;
    actorRole: string;
    action: string;
    tier: string;
    targetType: string;
    targetId: string | null;
    stepUpVerified: boolean;
    approvalId: string | null;
    diffSummary: unknown;
    previousHash: string;
    currentHash: string;
  }>;
}

function normalizeDiffSummary(value: unknown): Record<string, unknown> | null {
  if (
    value === null ||
    value === undefined ||
    value === Prisma.DbNull ||
    value === Prisma.JsonNull ||
    value === Prisma.AnyNull
  ) {
    return null;
  }
  const ctorName =
    typeof value === 'object' ? (value as { constructor?: { name?: string } }).constructor?.name : undefined;
  if (ctorName === 'DbNull' || ctorName === 'JsonNull' || ctorName === 'AnyNull') {
    return null;
  }
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function computeBlockHash(payload: {
  createdAtIso: string;
  actorId: string | null;
  actorEmailMask: string;
  actorRole: string;
  ipHash: string;
  action: string;
  tier: string;
  targetType: string;
  targetId: string | null;
  stepUpVerified: boolean;
  approvalId: string | null;
  diffSummary: unknown;
  previousHash: string;
}): string {
  return canonicalJsonSha256(payload);
}

export class AdminLedgerService {
  private readonly db: PrismaClient;

  constructor(dbClient: PrismaClient = prisma) {
    this.db = dbClient;
  }

  async appendLog(
    input: AppendAdminAuditInput,
    txClient?: Prisma.TransactionClient,
  ) {
    const executeInsert = async (tx: Prisma.TransactionClient) => {
      // Serialize concurrent ledger appends via PostgreSQL transaction-scoped advisory lock
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('admin_audit_logs'))`);

      const latest = await tx.adminAuditLog.findFirst({
        orderBy: { id: 'desc' },
        select: { currentHash: true },
      });

      const previousHash = latest?.currentHash ?? ADMIN_GENESIS_HASH;
      const createdAt = new Date();
      const createdAtIso = createdAt.toISOString();
      const targetId = input.targetId ?? null;
      const stepUpVerified = Boolean(input.stepUpVerified);
      const approvalId = input.approvalId ?? null;
      const diffSummary = normalizeDiffSummary(input.diffSummary);

      const currentHash = computeBlockHash({
        createdAtIso,
        actorId: input.actorId,
        actorEmailMask: input.actorEmailMask,
        actorRole: input.actorRole,
        ipHash: input.ipHash,
        action: input.action,
        tier: input.tier,
        targetType: input.targetType,
        targetId,
        stepUpVerified,
        approvalId,
        diffSummary,
        previousHash,
      });

      return tx.adminAuditLog.create({
        data: {
          createdAt,
          actorId: input.actorId,
          actorEmailMask: input.actorEmailMask,
          actorRole: input.actorRole,
          ipHash: input.ipHash,
          action: input.action,
          tier: input.tier,
          targetType: input.targetType,
          targetId,
          stepUpVerified,
          approvalId,
          diffSummary: diffSummary === null ? Prisma.DbNull : (diffSummary as Prisma.InputJsonValue),
          previousHash,
          currentHash,
        },
      });
    };

    if (txClient) {
      return executeInsert(txClient);
    }
    return this.db.$transaction((tx) => executeInsert(tx));
  }

  async verifyFullChain(recentLimit = 30): Promise<AdminAuditChainVerificationResult> {
    const allRows = await this.db.adminAuditLog.findMany({
      orderBy: { id: 'asc' },
    });

    if (allRows.length === 0) {
      return {
        isValid: true,
        recordsChecked: 0,
        headHash: ADMIN_GENESIS_HASH,
        genesisHash: ADMIN_GENESIS_HASH,
        tamperedBlockId: null,
        error: null,
        recentBlocks: [],
      };
    }

    let expectedPrevious = ADMIN_GENESIS_HASH;
    for (const row of allRows) {
      if (row.previousHash !== expectedPrevious) {
        return {
          isValid: false,
          recordsChecked: row.id,
          headHash: allRows[allRows.length - 1].currentHash,
          genesisHash: ADMIN_GENESIS_HASH,
          tamperedBlockId: row.id,
          error: `Hash chain broken at block #${row.id}: previous_hash mismatch`,
          recentBlocks: this.formatRecent(allRows, recentLimit),
        };
      }

      const recomputed = computeBlockHash({
        createdAtIso: row.createdAt.toISOString(),
        actorId: row.actorId,
        actorEmailMask: row.actorEmailMask,
        actorRole: row.actorRole,
        ipHash: row.ipHash,
        action: row.action,
        tier: row.tier,
        targetType: row.targetType,
        targetId: row.targetId,
        stepUpVerified: row.stepUpVerified,
        approvalId: row.approvalId,
        diffSummary: normalizeDiffSummary(row.diffSummary),
        previousHash: row.previousHash,
      });

      if (recomputed !== row.currentHash) {
        return {
          isValid: false,
          recordsChecked: row.id,
          headHash: allRows[allRows.length - 1].currentHash,
          genesisHash: ADMIN_GENESIS_HASH,
          tamperedBlockId: row.id,
          error: `Cryptographic payload tamper detected at block #${row.id}`,
          recentBlocks: this.formatRecent(allRows, recentLimit),
        };
      }

      expectedPrevious = row.currentHash;
    }

    return {
      isValid: true,
      recordsChecked: allRows.length,
      headHash: expectedPrevious,
      genesisHash: ADMIN_GENESIS_HASH,
      tamperedBlockId: null,
      error: null,
      recentBlocks: this.formatRecent(allRows, recentLimit),
    };
  }

  async listLogsKeyset(params: {
    limit?: number;
    cursorCreatedAt?: string;
    cursorId?: number;
    action?: string;
    actorId?: string;
  }) {
    const take = Math.max(1, Math.min(params.limit ?? 40, 200));
    const where: Prisma.AdminAuditLogWhereInput = {
      ...(params.action ? { action: params.action } : {}),
      ...(params.actorId ? { actorId: params.actorId } : {}),
    };

    if (params.cursorCreatedAt && typeof params.cursorId === 'number') {
      const cursorDate = new Date(params.cursorCreatedAt);
      if (!Number.isNaN(cursorDate.getTime())) {
        where.OR = [
          { createdAt: { lt: cursorDate } },
          { createdAt: cursorDate, id: { lt: params.cursorId } },
        ];
      }
    }

    const items = await this.db.adminAuditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
    });

    const hasMore = items.length > take;
    const slice = hasMore ? items.slice(0, take) : items;
    const last = slice[slice.length - 1];

    return {
      items: slice.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        actorId: r.actorId,
        actorEmailMask: r.actorEmailMask,
        actorRole: r.actorRole,
        action: r.action,
        tier: r.tier,
        targetType: r.targetType,
        targetId: r.targetId,
        stepUpVerified: r.stepUpVerified,
        approvalId: r.approvalId,
        diffSummary: r.diffSummary,
        previousHash: r.previousHash,
        currentHash: r.currentHash,
      })),
      nextCursor: hasMore && last ? { createdAt: last.createdAt.toISOString(), id: last.id } : null,
    };
  }

  private formatRecent(
    allAscending: Array<{
      id: number;
      createdAt: Date;
      actorId: string | null;
      actorEmailMask: string;
      actorRole: string;
      action: string;
      tier: string;
      targetType: string;
      targetId: string | null;
      stepUpVerified: boolean;
      approvalId: string | null;
      diffSummary: unknown;
      previousHash: string;
      currentHash: string;
    }>,
    limit: number,
  ) {
    return allAscending
      .slice(-Math.max(1, limit))
      .reverse()
      .map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        actorId: r.actorId,
        actorEmailMask: r.actorEmailMask,
        actorRole: r.actorRole,
        action: r.action,
        tier: r.tier,
        targetType: r.targetType,
        targetId: r.targetId,
        stepUpVerified: r.stepUpVerified,
        approvalId: r.approvalId,
        diffSummary: r.diffSummary,
        previousHash: r.previousHash,
        currentHash: r.currentHash,
      }));
  }
}

export const adminLedgerService = new AdminLedgerService();
