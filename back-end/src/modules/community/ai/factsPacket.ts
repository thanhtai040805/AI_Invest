/**
 * Canonical Facts Packet model, deterministic hash, and prompt renderer.
 * Every quantitative figure passed to an LLM carries a unique Fact ID (F1..Fn)
 * so the 0-token code verifier can enforce 100% grounding.
 */

import crypto from 'node:crypto';
import { fenceUntrusted } from './untrusted';

export type FactId = `F${number}`;

export interface FactItem {
  id: FactId;
  label: string;
  /** Numeric ground truth when available (used by verifier for rounding tolerance). */
  numericValue?: number | null;
  /** Vietnamese-formatted display string shown to LLM (e.g. "8,3x", "+26,1%", "21.000 đ"). */
  displayValue: string;
  unit?: string;
  source: string;
}

export interface PacketArticleLead {
  docId: number;
  title: string;
  source: string;
  lead: string;
  url?: string | null;
}

export interface FactsPacket {
  storyId: string;
  storyType: string;
  symbols: string[];
  industry?: string | null;
  headline: string;
  sourceCount: number;
  publishedLabel: string;
  facts: FactItem[];
  articleLeads: PacketArticleLead[];
}

export function formatVnDecimal(value: number, digits = 1): string {
  return new Intl.NumberFormat('vi-VN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatVnInteger(value: number): string {
  return Math.round(value).toLocaleString('vi-VN');
}

export function formatVnSignedPct(value: number, digits = 1): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${formatVnDecimal(value, digits)}%`;
}

export function createFactsBuilder() {
  const items: FactItem[] = [];

  return {
    add(entry: Omit<FactItem, 'id'>): FactId {
      const id: FactId = `F${items.length + 1}`;
      items.push({ id, ...entry });
      return id;
    },
    build(): FactItem[] {
      return items.slice();
    },
  };
}

export function formatFactsPacketForPrompt(packet: FactsPacket): string {
  const headerSymbols = packet.symbols.length > 0 ? packet.symbols.join(', ') : 'VĨ MÔ';
  const lines: string[] = [
    `STORY: ${headerSymbols} | Ngành: ${packet.industry || 'Thị trường chung'} | Loại: ${packet.storyType} | ${packet.sourceCount} nguồn | ${packet.publishedLabel}`,
    `TIÊU ĐỀ CHÍNH: ${packet.headline}`,
    '',
    'BẢNG DỮ KIỆN (nguồn số liệu duy nhất — trích đúng mã F#):',
  ];

  if (packet.facts.length === 0) {
    lines.push('(Không có dữ kiện định lượng bổ sung trong DB)');
  } else {
    for (const f of packet.facts) {
      lines.push(`${f.id} | ${f.label} | ${f.displayValue} | ${f.source}`);
    }
  }

  if (packet.articleLeads.length > 0) {
    const rawLeads = packet.articleLeads
      .map((a, idx) => `[Bài ${idx + 1} · ${a.source}] ${a.title}\n${a.lead}`)
      .join('\n\n');
    lines.push('', fenceUntrusted('ARTICLE_LEAD', rawLeads, 2200));
  }

  return lines.join('\n');
}

export function computeFactsHash(packet: FactsPacket): string {
  const canonical = JSON.stringify({
    storyId: packet.storyId,
    symbols: packet.symbols,
    facts: packet.facts.map((f) => [f.id, f.label, f.numericValue ?? null, f.displayValue, f.source]),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}
