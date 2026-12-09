import crypto from 'crypto';
import { config } from '../../config';
import { buildVietQrEmvcoPayload, extractOrderCodeFromTransferContent } from './billing.math';

export interface CreateVietQrRequest {
  orderCode: string;
  numericOrderRef: number;
  amountVnd: number;
  description: string;
  expiresAt: Date;
}

export interface CreateVietQrResult {
  gatewayProvider: 'PAYOS' | 'SEPAY' | 'DIRECT_EMVCO';
  gatewayPaymentId: string | null;
  bankBin: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  emvcoQrPayload: string;
  degradedFromPrimary: boolean;
}

export interface NormalizedWebhookPayment {
  provider: 'PAYOS' | 'SEPAY';
  gatewayTxId: string;
  orderCode: string | null;
  amountVnd: number;
  rawTransferContent: string;
  rawPayload: Record<string, unknown>;
}

export interface ActivePullTransactionResult {
  foundPaid: boolean;
  provider: 'PAYOS' | 'SEPAY';
  gatewayTxId?: string;
  amountVnd?: number;
  rawTransferContent?: string;
  rawPayload?: Record<string, unknown>;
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
export function computePayOsDataSignature(data: Record<string, unknown>, checksumKey: string): string {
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

export class VietQrGatewayManager {
  private readonly fetchImpl: typeof fetch;
  private consecutivePrimaryFailures = 0;
  private circuitOpenedUntilMs = 0;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
  }

  private buildLocalEmvcoFallback(
    req: CreateVietQrRequest,
    providerLabel: 'SEPAY' | 'DIRECT_EMVCO',
    degradedFromPrimary: boolean,
  ): CreateVietQrResult {
    const bankBin = config.billing.bankBin;
    const bankName = config.billing.bankName;
    const bankAccountNumber = config.billing.bankAccountNo;
    const bankAccountName = config.billing.bankAccountName;
    const emvcoQrPayload = buildVietQrEmvcoPayload({
      bankBin,
      accountNumber: bankAccountNumber,
      amountVnd: req.amountVnd,
      transferContent: req.orderCode,
    });
    return {
      gatewayProvider: providerLabel,
      gatewayPaymentId: null,
      bankBin,
      bankName,
      bankAccountNumber,
      bankAccountName,
      emvcoQrPayload,
      degradedFromPrimary,
    };
  }

  async createVietQrOrder(req: CreateVietQrRequest): Promise<CreateVietQrResult> {
    const configured = config.billing.gatewayProvider;
    const payosReady = Boolean(
      config.billing.payos.clientId &&
        config.billing.payos.apiKey &&
        config.billing.payos.checksumKey,
    );

    if (configured === 'SEPAY') {
      return this.buildLocalEmvcoFallback(req, 'SEPAY', false);
    }

    if (configured !== 'PAYOS' || !payosReady) {
      return this.buildLocalEmvcoFallback(
        req,
        config.billing.sepay.webhookSecret || config.billing.sepay.apiToken ? 'SEPAY' : 'DIRECT_EMVCO',
        false,
      );
    }

    // Circuit Breaker check for PayOS primary gateway
    if (Date.now() < this.circuitOpenedUntilMs) {
      console.warn('[BillingGateway] PayOS circuit open — failing over to instant local EMVCo VietQR');
      return this.buildLocalEmvcoFallback(req, 'SEPAY', true);
    }

    const cancelUrl = `${config.corsOrigin.split(',')[0]}/billing?cancelled=1`;
    const returnUrl = `${config.corsOrigin.split(',')[0]}/billing?paid=1`;
    const description = req.orderCode.slice(0, 25);
    const signature = computePayOsCreateSignature(
      {
        amount: req.amountVnd,
        cancelUrl,
        description,
        orderCode: req.numericOrderRef,
        returnUrl,
      },
      config.billing.payos.checksumKey,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const res = await this.fetchImpl(`${config.billing.payos.baseUrl}/v2/payment-requests`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': config.billing.payos.clientId,
          'x-api-key': config.billing.payos.apiKey,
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
        throw new Error(`PayOS HTTP ${res.status}`);
      }

      const json = (await res.json()) as {
        code?: string;
        data?: {
          paymentLinkId?: string;
          qrCode?: string;
          bin?: string;
          accountNumber?: string;
          accountName?: string;
        };
      };

      if (json.code !== '00' || !json.data?.qrCode) {
        throw new Error(`PayOS rejected link creation (${json.code ?? 'UNKNOWN'})`);
      }

      this.consecutivePrimaryFailures = 0;
      return {
        gatewayProvider: 'PAYOS',
        gatewayPaymentId: json.data.paymentLinkId ?? String(req.numericOrderRef),
        bankBin: json.data.bin || config.billing.bankBin,
        bankName: config.billing.bankName,
        bankAccountNumber: json.data.accountNumber || config.billing.bankAccountNo,
        bankAccountName: json.data.accountName || config.billing.bankAccountName,
        emvcoQrPayload: json.data.qrCode,
        degradedFromPrimary: false,
      };
    } catch (err) {
      this.consecutivePrimaryFailures += 1;
      if (this.consecutivePrimaryFailures >= 3) {
        this.circuitOpenedUntilMs = Date.now() + 60_000;
      }
      console.warn(
        '[BillingGateway] PayOS link failed, degrading gracefully to local EMVCo VietQR:',
        (err as Error).message,
      );
      return this.buildLocalEmvcoFallback(req, 'SEPAY', true);
    } finally {
      clearTimeout(timer);
    }
  }

  verifyAndParsePayOsWebhook(
    body: Record<string, unknown>,
    checksumKeyOverride?: string,
  ): NormalizedWebhookPayment {
    const checksumKey = checksumKeyOverride ?? config.billing.payos.checksumKey;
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
      throw new BillingWebhookAuthError('INVALID_PAYOS_SIGNATURE', 'PayOS HMAC-SHA256 signature mismatch');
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

  verifyAndParseSePayWebhook(params: {
    headers: Record<string, string | string[] | undefined>;
    rawBody?: Buffer;
    body: Record<string, unknown>;
    secretOverride?: string;
  }): NormalizedWebhookPayment {
    const secret = params.secretOverride ?? config.billing.sepay.webhookSecret;
    if (!secret) {
      throw new BillingWebhookAuthError('SEPAY_NOT_CONFIGURED', 'SePay webhook secret is not configured');
    }

    const authHeader = String(params.headers.authorization ?? params.headers['x-sepay-apikey'] ?? '').trim();
    const hmacHeader = String(params.headers['x-sepay-signature'] ?? '').trim().toLowerCase();

    let authenticated = false;
    if (authHeader) {
      const extractedKey = authHeader.replace(/^Apikey\s+/i, '').replace(/^Bearer\s+/i, '').trim();
      authenticated = timingSafeHexOrStringEqual(extractedKey, secret);
    } else if (hmacHeader && params.rawBody) {
      const expectedHmac = crypto.createHmac('sha256', secret).update(params.rawBody).digest('hex').toLowerCase();
      authenticated = timingSafeHexOrStringEqual(hmacHeader, expectedHmac);
    }

    if (!authenticated) {
      throw new BillingWebhookAuthError('INVALID_SEPAY_SIGNATURE', 'SePay webhook authentication failed');
    }

    const transferType = String(params.body.transferType ?? 'in').toLowerCase();
    if (transferType !== 'in') {
      throw new BillingWebhookIgnoredError('OUTBOUND_TRANSFER_IGNORED');
    }

    const txId = String(params.body.id ?? params.body.referenceCode ?? '').trim();
    if (!txId) {
      throw new BillingWebhookAuthError('MISSING_SEPAY_TX_ID', 'Missing SePay transaction id');
    }

    const amountVnd = Math.max(0, Math.round(Number(params.body.transferAmount ?? params.body.amount ?? 0)));
    const content = String(params.body.content ?? params.body.description ?? '');
    const codeField = typeof params.body.code === 'string' ? params.body.code : '';

    return {
      provider: 'SEPAY',
      gatewayTxId: txId,
      orderCode:
        extractOrderCodeFromTransferContent(content) ?? extractOrderCodeFromTransferContent(codeField),
      amountVnd,
      rawTransferContent: content || codeField,
      rawPayload: params.body,
    };
  }

  /**
   * Active Pull Reconciliation (Spec v2.1 Case #2):
   * Queries PayOS or SePay directly when customer clicks "Tôi đã chuyển khoản" or via background worker,
   * succeeding even when inbound webhooks are delayed or completely down.
   */
  async pullTransactionForOrder(params: {
    orderCode: string;
    gatewayProvider: string;
    gatewayPaymentId: string | null;
    expectedAmountVnd: number;
  }): Promise<ActivePullTransactionResult> {
    if (
      params.gatewayProvider === 'PAYOS' &&
      params.gatewayPaymentId &&
      config.billing.payos.clientId &&
      config.billing.payos.apiKey
    ) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await this.fetchImpl(
          `${config.billing.payos.baseUrl}/v2/payment-requests/${encodeURIComponent(params.gatewayPaymentId)}`,
          {
            method: 'GET',
            headers: {
              'x-client-id': config.billing.payos.clientId,
              'x-api-key': config.billing.payos.apiKey,
            },
            signal: controller.signal,
          },
        );
        if (res.ok) {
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
            const firstTx = json.data.transactions?.[0];
            return {
              foundPaid: true,
              provider: 'PAYOS',
              gatewayTxId: firstTx?.reference || `payos-pull-${params.gatewayPaymentId}`,
              amountVnd: Math.round(Number(firstTx?.amount ?? json.data.amountPaid ?? 0)),
              rawTransferContent: firstTx?.description || params.orderCode,
              rawPayload: json as unknown as Record<string, unknown>,
            };
          }
        }
      } catch {
        // Non-fatal on active pull
      } finally {
        clearTimeout(timer);
      }
    }

    if (config.billing.sepay.apiToken) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const url = `${config.billing.sepay.baseUrl}/transactions/list?account_number=${encodeURIComponent(
          config.billing.bankAccountNo,
        )}&limit=25`;
        const res = await this.fetchImpl(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${config.billing.sepay.apiToken}`,
          },
          signal: controller.signal,
        });
        if (res.ok) {
          const json = (await res.json()) as {
            transactions?: Array<{
              id?: string | number;
              amount_in?: string | number;
              transaction_content?: string;
              reference_number?: string;
            }>;
          };
          const matched = (json.transactions ?? []).find((tx) => {
            const code = extractOrderCodeFromTransferContent(tx.transaction_content ?? '');
            return code === params.orderCode && Number(tx.amount_in ?? 0) > 0;
          });
          if (matched) {
            return {
              foundPaid: true,
              provider: 'SEPAY',
              gatewayTxId: String(matched.id ?? matched.reference_number ?? `sepay-pull-${params.orderCode}`),
              amountVnd: Math.round(Number(matched.amount_in ?? 0)),
              rawTransferContent: matched.transaction_content ?? params.orderCode,
              rawPayload: matched as unknown as Record<string, unknown>,
            };
          }
        }
      } catch {
        // Non-fatal on active pull
      } finally {
        clearTimeout(timer);
      }
    }

    return { foundPaid: false, provider: params.gatewayProvider === 'PAYOS' ? 'PAYOS' : 'SEPAY' };
  }
}

export class BillingWebhookAuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class BillingWebhookIgnoredError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

interface CachedRegionWeather {
  isRainy: boolean;
  temperatureC: number | null;
  fetchedAtMs: number;
}

const REGION_COORDS: Record<'TP.HCM' | 'Hà Nội', { lat: number; lon: number }> = {
  'TP.HCM': { lat: 10.8231, lon: 106.6297 },
  'Hà Nội': { lat: 21.0285, lon: 105.8542 },
};

const WEATHER_TTL_MS = 30 * 60_000;

/**
 * Zero-Latency RAM Weather Cache for Optical Liquid-Glass CTA:
 * Never blocks user HTTP requests (refreshes asynchronously in background, 0ms added latency).
 */
export class AtmosphereWeatherCache {
  private readonly cache = new Map<'TP.HCM' | 'Hà Nội', CachedRegionWeather>();
  private readonly inFlight = new Set<'TP.HCM' | 'Hà Nội'>();
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
  }

  inferRegionFromHeaders(headers: Record<string, string | string[] | undefined>): 'TP.HCM' | 'Hà Nội' {
    const cityRaw = String(headers['cf-ipcity'] ?? headers['x-vercel-ip-city'] ?? headers['x-geo-city'] ?? '')
      .trim()
      .toLowerCase();
    if (
      cityRaw.includes('hanoi') ||
      cityRaw.includes('ha noi') ||
      cityRaw.includes('hai phong') ||
      cityRaw.includes('quang ninh') ||
      cityRaw.includes('bac ninh')
    ) {
      return 'Hà Nội';
    }
    return 'TP.HCM';
  }

  getSnapshot(region: 'TP.HCM' | 'Hà Nội'): { isRainy: boolean; temperatureC: number | null } {
    const entry = this.cache.get(region);
    const nowMs = Date.now();
    if (!entry || nowMs - entry.fetchedAtMs > WEATHER_TTL_MS) {
      void this.refreshInBackground(region);
    }
    return entry
      ? { isRainy: entry.isRainy, temperatureC: entry.temperatureC }
      : { isRainy: false, temperatureC: null };
  }

  private async refreshInBackground(region: 'TP.HCM' | 'Hà Nội'): Promise<void> {
    if (this.inFlight.has(region)) return;
    this.inFlight.add(region);
    const coords = REGION_COORDS[region];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,weather_code`;
      const res = await this.fetchImpl(url, { signal: controller.signal });
      if (res.ok) {
        const json = (await res.json()) as {
          current?: { temperature_2m?: number; weather_code?: number };
        };
        const code = Number(json.current?.weather_code ?? 0);
        // WMO codes 51..67 (drizzle/rain), 80..82 (rain showers), 95..99 (thunderstorm)
        const isRainy = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || (code >= 95 && code <= 99);
        const temp =
          typeof json.current?.temperature_2m === 'number'
            ? Math.round(json.current.temperature_2m * 10) / 10
            : null;
        this.cache.set(region, {
          isRainy,
          temperatureC: temp,
          fetchedAtMs: Date.now(),
        });
      }
    } catch {
      // Silent background refresh failure — CTA seamlessly renders time-of-day sky scenes
    } finally {
      clearTimeout(timer);
      this.inFlight.delete(region);
    }
  }
}

export const atmosphereWeatherCache = new AtmosphereWeatherCache();
