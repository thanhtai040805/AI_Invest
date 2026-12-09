import crypto from 'crypto';
import { config } from '../../config';
import { extractOrderCodeFromTransferContent } from './billing.math';

export interface PayOsCredentialsConfig {
  baseUrl: string;
  clientId: string;
  apiKey: string;
  checksumKey: string;
}

export interface CreateVietQrRequest {
  orderCode: string;
  numericOrderRef: number;
  amountVnd: number;
  description: string;
  expiresAt: Date;
}

export interface CreateVietQrResult {
  gatewayProvider: 'PAYOS';
  gatewayPaymentId: string;
  bankBin: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  emvcoQrPayload: string;
}

export interface NormalizedWebhookPayment {
  provider: 'PAYOS';
  gatewayTxId: string;
  orderCode: string | null;
  amountVnd: number;
  rawTransferContent: string;
  rawPayload: Record<string, unknown>;
}

export interface ActivePullTransactionItem {
  gatewayTxId: string;
  amountVnd: number;
  rawTransferContent: string;
}

export interface ActivePullTransactionResult {
  foundPaid: boolean;
  provider: 'PAYOS';
  gatewayTxId?: string;
  amountVnd?: number;
  rawTransferContent?: string;
  transactions?: ActivePullTransactionItem[];
  rawPayload?: Record<string, unknown>;
}

const NAPAS_BIN_TO_BANK_NAME: Record<string, string> = {
  '970422': 'MB Bank',
  '970426': 'MSB',
  '970416': 'ACB',
  '970418': 'BIDV',
  '970448': 'OCB',
  '970452': 'KienlongBank',
  '970446': 'Co-opBank',
  '970436': 'Vietcombank',
  '970415': 'VietinBank',
  '970407': 'Techcombank',
  '970432': 'VPBank',
  '970423': 'TPBank',
  '970403': 'Sacombank',
  '970437': 'HDBank',
  '970441': 'VIB',
  '970443': 'SHB',
  '970440': 'SeABank',
  '970449': 'LPBank',
  '970431': 'Eximbank',
  '970428': 'Nam A Bank',
  '970425': 'ABBANK',
  '970405': 'Agribank',
  '546034': 'Cake by VPBank',
  '963388': 'Timo',
};

export function resolveBankNameFromBin(
  bin: string | null | undefined,
  fallbackName = 'Ngân hàng thụ hưởng',
): string {
  const clean = String(bin ?? '').trim();
  if (clean && NAPAS_BIN_TO_BANK_NAME[clean]) {
    return NAPAS_BIN_TO_BANK_NAME[clean];
  }
  return fallbackName;
}

function timingSafeHexOrStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a.trim(), 'utf8');
  const bufB = Buffer.from(b.trim(), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * PayOS canonical signature string: alphabetical keys `key1=val1&key2=val2...`
 */
export function computePayOsDataSignature(
  data: Record<string, unknown>,
  checksumKey: string,
): string {
  const sortedKeys = Object.keys(data).sort();
  const queryParts = sortedKeys.map((key) => {
    let val = data[key];
    if (val === null || val === undefined) {
      val = '';
    } else if (Array.isArray(val)) {
      val = JSON.stringify(
        val.map((item) =>
          item && typeof item === 'object' && !Array.isArray(item)
            ? Object.keys(item as Record<string, unknown>)
                .sort()
                .reduce<Record<string, unknown>>((acc, k) => {
                  acc[k] = (item as Record<string, unknown>)[k];
                  return acc;
                }, {})
            : item,
        ),
      );
    } else if (typeof val === 'object') {
      val = JSON.stringify(val);
    }
    return `${key}=${String(val)}`;
  });
  return crypto.createHmac('sha256', checksumKey).update(queryParts.join('&')).digest('hex');
}

export function computePayOsCreateSignature(
  params: {
    amount: number;
    cancelUrl: string;
    description: string;
    orderCode: number;
    returnUrl: string;
  },
  checksumKey: string,
): string {
  const raw = `amount=${params.amount}&cancelUrl=${params.cancelUrl}&description=${params.description}&orderCode=${params.orderCode}&returnUrl=${params.returnUrl}`;
  return crypto.createHmac('sha256', checksumKey).update(raw).digest('hex');
}

export class PayOsGatewayError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class BillingWebhookAuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class VietQrGatewayManager {
  private readonly fetchImpl: typeof fetch;
  private readonly payosConfig: PayOsCredentialsConfig;

  constructor(
    fetchImpl: typeof fetch = fetch,
    payosConfig: PayOsCredentialsConfig = config.billing.payos,
  ) {
    this.fetchImpl = fetchImpl;
    this.payosConfig = payosConfig;
  }

  private assertPayOsConfigured(): void {
    if (
      !this.payosConfig.clientId ||
      !this.payosConfig.apiKey ||
      !this.payosConfig.checksumKey
    ) {
      throw new PayOsGatewayError(
        'PAYOS_NOT_CONFIGURED',
        'Cổng thanh toán PayOS chưa được cấu hình đủ PAYOS_CLIENT_ID, PAYOS_API_KEY và PAYOS_CHECKSUM_KEY.',
      );
    }
  }

  async createVietQrOrder(req: CreateVietQrRequest): Promise<CreateVietQrResult> {
    this.assertPayOsConfigured();

    const origin = config.corsOrigin.split(',')[0].trim();
    const cancelUrl = `${origin}/billing?cancelled=1`;
    const returnUrl = `${origin}/billing?paid=1`;
    const description = req.orderCode.slice(0, 25);
    const signature = computePayOsCreateSignature(
      {
        amount: req.amountVnd,
        cancelUrl,
        description,
        orderCode: req.numericOrderRef,
        returnUrl,
      },
      this.payosConfig.checksumKey,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await this.fetchImpl(`${this.payosConfig.baseUrl}/v2/payment-requests`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': this.payosConfig.clientId,
          'x-api-key': this.payosConfig.apiKey,
        },
        body: JSON.stringify({
          orderCode: req.numericOrderRef,
          amount: req.amountVnd,
          description,
          cancelUrl,
          returnUrl,
          expiredAt: Math.floor(req.expiresAt.getTime() / 1000),
          signature,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new PayOsGatewayError(
          'PAYOS_HTTP_ERROR',
          `PayOS trả về HTTP ${res.status} khi tạo mã VietQR.`,
        );
      }

      const json = (await res.json()) as {
        code?: string;
        desc?: string;
        data?: {
          paymentLinkId?: string;
          qrCode?: string;
          bin?: string;
          accountNumber?: string;
          accountName?: string;
        };
      };

      if (json.code !== '00' || !json.data?.qrCode || !json.data?.accountNumber) {
        throw new PayOsGatewayError(
          'PAYOS_REJECTED',
          `PayOS từ chối khởi tạo giao dịch (${json.code ?? 'UNKNOWN'}${json.desc ? `: ${json.desc}` : ''}).`,
        );
      }

      const resolvedBin = (json.data.bin ?? '').trim();
      return {
        gatewayProvider: 'PAYOS',
        gatewayPaymentId: json.data.paymentLinkId ?? String(req.numericOrderRef),
        bankBin: resolvedBin,
        bankName: resolveBankNameFromBin(resolvedBin),
        bankAccountNumber: json.data.accountNumber.trim(),
        bankAccountName: (json.data.accountName ?? '').trim(),
        emvcoQrPayload: json.data.qrCode,
      };
    } catch (err) {
      if (err instanceof PayOsGatewayError) throw err;
      throw new PayOsGatewayError(
        'PAYOS_NETWORK_ERROR',
        `Không thể kết nối tới cổng thanh toán PayOS: ${(err as Error).message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  verifyAndParsePayOsWebhook(
    body: Record<string, unknown>,
    checksumKeyOverride?: string,
  ): NormalizedWebhookPayment {
    const checksumKey = checksumKeyOverride ?? this.payosConfig.checksumKey;
    if (!checksumKey) {
      throw new BillingWebhookAuthError('PAYOS_NOT_CONFIGURED', 'PayOS checksum key is not configured');
    }
    const providedSig = typeof body.signature === 'string' ? body.signature.toLowerCase() : '';
    const data =
      body.data && typeof body.data === 'object' && !Array.isArray(body.data)
        ? (body.data as Record<string, unknown>)
        : null;
    if (!providedSig || !data) {
      throw new BillingWebhookAuthError('INVALID_PAYOS_PAYLOAD', 'Missing PayOS data or signature');
    }

    const expectedSig = computePayOsDataSignature(data, checksumKey).toLowerCase();
    if (!timingSafeHexOrStringEqual(providedSig, expectedSig)) {
      throw new BillingWebhookAuthError(
        'INVALID_PAYOS_SIGNATURE',
        'PayOS HMAC-SHA256 signature mismatch',
      );
    }

    const amountVnd = Math.max(0, Math.round(Number(data.amount ?? 0)));
    const description = String(data.description ?? '');
    const reference = String(data.reference ?? data.paymentLinkId ?? data.orderCode ?? '');
    if (!reference) {
      throw new BillingWebhookAuthError('MISSING_TX_REFERENCE', 'Missing PayOS transaction reference');
    }

    return {
      provider: 'PAYOS',
      gatewayTxId: reference,
      orderCode: extractOrderCodeFromTransferContent(description),
      amountVnd,
      rawTransferContent: description,
      rawPayload: body,
    };
  }

  /**
   * Active Pull Reconciliation against PayOS API:
   * Queries PayOS directly during automatic polling or when the customer clicks "Tôi đã chuyển khoản",
   * ensuring instant unlock even when inbound webhooks are delayed or unavailable (e.g., localhost).
   */
  async pullTransactionForOrder(params: {
    orderCode: string;
    gatewayPaymentId: string | null;
  }): Promise<ActivePullTransactionResult> {
    if (
      !params.gatewayPaymentId ||
      !this.payosConfig.clientId ||
      !this.payosConfig.apiKey
    ) {
      return { foundPaid: false, provider: 'PAYOS' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await this.fetchImpl(
        `${this.payosConfig.baseUrl}/v2/payment-requests/${encodeURIComponent(params.gatewayPaymentId)}`,
        {
          method: 'GET',
          headers: {
            'x-client-id': this.payosConfig.clientId,
            'x-api-key': this.payosConfig.apiKey,
          },
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        return { foundPaid: false, provider: 'PAYOS' };
      }

      const json = (await res.json()) as {
        code?: string;
        data?: {
          id?: string;
          status?: string;
          amountPaid?: number;
          transactions?: Array<{ reference?: string; amount?: number; description?: string }>;
        };
      };

      if (json.code === '00' && json.data && (json.data.amountPaid ?? 0) > 0) {
        const rawTxs = (json.data.transactions ?? [])
          .filter((tx) => Number(tx.amount ?? 0) > 0)
          .map((tx, idx) => ({
            gatewayTxId:
              (tx.reference ?? '').trim() || `payos-pull-${params.gatewayPaymentId}-${idx + 1}`,
            amountVnd: Math.round(Number(tx.amount ?? 0)),
            rawTransferContent: (tx.description ?? '').trim() || params.orderCode,
          }));

        const transactions =
          rawTxs.length > 0
            ? rawTxs
            : [
                {
                  gatewayTxId: `payos-pull-${params.gatewayPaymentId}`,
                  amountVnd: Math.round(Number(json.data.amountPaid ?? 0)),
                  rawTransferContent: params.orderCode,
                },
              ];

        const latest = transactions[transactions.length - 1];
        return {
          foundPaid: true,
          provider: 'PAYOS',
          gatewayTxId: latest.gatewayTxId,
          amountVnd: latest.amountVnd,
          rawTransferContent: latest.rawTransferContent,
          transactions,
          rawPayload: json as unknown as Record<string, unknown>,
        };
      }
    } catch {
      // Non-fatal on active pull; next poll cycle retries cleanly
    } finally {
      clearTimeout(timer);
    }

    return { foundPaid: false, provider: 'PAYOS' };
  }
}
