export type TradeSide = "BUY" | "SELL"
export type HoseOrderType = "LO" | "MP" | "ATO" | "ATC"

export const VN_COMPANY_NAMES: Record<string, string> = {
  HPG: "Tập đoàn Hòa Phát",
  FPT: "CTCP FPT",
  VCB: "Ngân hàng Vietcombank",
  CTG: "Ngân hàng VietinBank",
  BID: "Ngân hàng BIDV",
  TCB: "Ngân hàng Techcombank",
  MBB: "Ngân hàng Quân Đội",
  ACB: "Ngân hàng Á Châu",
  STB: "Ngân hàng Sacombank",
  VPB: "Ngân hàng VPBank",
  NAB: "Ngân hàng Nam Á",
  HDB: "Ngân hàng HDBank",
  VIB: "Ngân hàng Quốc Tế",
  TPB: "Ngân hàng Tiên Phong",
  LPB: "Ngân hàng Lộc Phát",
  SHB: "Ngân hàng SHB",
  MSB: "Ngân hàng Hàng Hải",
  OCB: "Ngân hàng Phương Đông",
  SSI: "Chứng khoán SSI",
  VND: "Chứng khoán VNDIRECT",
  HCM: "Chứng khoán HSC",
  VCI: "Chứng khoán Vietcap",
  VIX: "Chứng khoán VIX",
  FTS: "Chứng khoán FPT",
  BSI: "Chứng khoán BIDV",
  VIC: "Tập đoàn Vingroup",
  VHM: "CTCP Vinhomes",
  VRE: "CTCP Vincom Retail",
  KDH: "Nhà Khang Điền",
  NLG: "Đầu tư Nam Long",
  DXG: "Tập đoàn Đất Xanh",
  PDR: "BĐS Phát Đạt",
  DIG: "Tổng Công ty DIC",
  KBC: "Đô thị Kinh Bắc",
  IDC: "Tổng Công ty IDICO",
  SZC: "Sonadezi Châu Đức",
  BCM: "Tổng Công ty Becamex",
  MWG: "Thế Giới Di Động",
  FRT: "Bán lẻ Kỹ thuật số FPT",
  DGW: "Thế Giới Số (Digiworld)",
  PNJ: "Vàng bạc Đá quý Phú Nhuận",
  MSN: "Tập đoàn Masan",
  VNM: "CTCP Sữa Việt Nam",
  SAB: "Bia – Rượu – NGK Sài Gòn",
  GAS: "Tổng Công ty Khí Việt Nam",
  PLX: "Tập đoàn Xăng dầu Petrolimex",
  PVD: "Khoan & Dịch vụ Dầu khí",
  BSR: "Lọc Hóa dầu Bình Sơn",
  DGC: "Tập đoàn Hóa chất Đức Giang",
  DCM: "Phân bón Dầu khí Cà Mau",
  DPM: "Phân bón & Hóa chất Dầu khí",
  HSG: "Tập đoàn Hoa Sen",
  NKG: "Thép Nam Kim",
  GMD: "CTCP Gemadept",
  HAH: "Vận tải & Xếp dỡ Hải An",
  VJC: "Hàng không Vietjet",
  HVN: "Hàng không Việt Nam",
  REE: "Cơ Điện Lạnh REE",
  PC1: "Tập đoàn PC1",
  POW: "Điện lực Dầu khí Việt Nam",
  CTD: "Xây dựng Coteccons",
  VCG: "Tổng Công ty Vinaconex",
  HHV: "Hạ tầng Giao thông Đèo Cả",
}

export function resolveStockDisplayName(symbol: string, rawName?: unknown): string {
  const sym = String(symbol ?? "").trim().toUpperCase()
  const candidate = String(rawName ?? "").trim()
  if (
    candidate &&
    candidate.toUpperCase() !== sym &&
    !candidate.toLowerCase().startsWith("cổ phiếu ")
  ) {
    return candidate
  }
  return VN_COMPANY_NAMES[sym] ?? ""
}

export function getHoseTickStepVnd(price: number): number {
  if (price < 10_000) return 10
  if (price < 50_000) return 50
  return 100
}

export function computeOrderFinancials(side: TradeSide, price: number, quantity: number) {
  const safePrice = Number.isFinite(price) && price > 0 ? price : 0
  const safeQty = Number.isFinite(quantity) && quantity > 0 ? Math.round(quantity) : 0
  const gross = Math.max(0, Math.round(safePrice * safeQty))
  const fee = gross > 0 ? Math.max(Math.round(gross * 0.001), 10_000) : 0
  const tax = side === "SELL" && gross > 0 ? Math.round(gross * 0.001) : 0
  const netCash = side === "BUY" ? -(gross + fee) : gross - fee - tax
  return { gross, fee, tax, netCash, totalCostOrProceeds: Math.abs(netCash) }
}

export interface OrderStatusMeta {
  label: string
  tone: "gain" | "mineral" | "ref" | "ink" | "muted" | "loss"
  isOpen: boolean
  isFilled: boolean
  isCancelled: boolean
}

export function resolveTradeOrderStatusMeta(status?: string | null, filledQty = 0): OrderStatusMeta {
  const s = String(status ?? "").trim().toUpperCase()
  if (s === "FILLED" || s === "EXECUTED") {
    return { label: "Đã khớp", tone: "gain", isOpen: false, isFilled: true, isCancelled: false }
  }
  if (s === "FILLED_REPLAY") {
    return {
      label: "Khớp lịch sử",
      tone: "mineral",
      isOpen: false,
      isFilled: true,
      isCancelled: false,
    }
  }
  if (s === "PARTIALLY_FILLED" || s === "PARTIALLY_EXECUTED") {
    return { label: "Khớp 1 phần", tone: "ref", isOpen: true, isFilled: false, isCancelled: false }
  }
  if (s === "PENDING" || s === "OPEN" || s === "NEW" || s === "PENDING_SHADOW" || s === "PENDING_REPLAY") {
    return { label: "Chờ khớp", tone: "ink", isOpen: true, isFilled: false, isCancelled: false }
  }
  if (s === "EXPIRED" || s === "EXPIRED_REPLAY") {
    return {
      label: "Hết hiệu lực",
      tone: "muted",
      isOpen: false,
      isFilled: false,
      isCancelled: true,
    }
  }
  if (s === "REJECTED") {
    return { label: "Từ chối", tone: "loss", isOpen: false, isFilled: false, isCancelled: true }
  }
  return {
    label: filledQty > 0 ? "Hủy phần dư" : "Đã hủy",
    tone: "muted",
    isOpen: false,
    isFilled: false,
    isCancelled: true,
  }
}

export function formatOrderTypeVi(rawType?: string | null): string {
  const t = String(rawType ?? "LO").trim().toUpperCase()
  if (t === "LO" || t === "LIMIT") return "LO"
  if (t === "MP" || t === "MARKET") return "MP"
  if (t === "ATO") return "ATO"
  if (t === "ATC") return "ATC"
  if (t === "REPLAY_MARKET") return "MP · Lịch sử"
  if (t === "REPLAY_LIMIT") return "LO · Lịch sử"
  return t.replace(/_/g, " ")
}

export function computeQuickLotQuantity(maxBaseShares: number, ratio: number): number | null {
  if (!Number.isFinite(maxBaseShares) || maxBaseShares < 100) return null
  const lotAligned = Math.floor((maxBaseShares * ratio) / 100) * 100
  return Math.max(100, lotAligned)
}

export function evaluateLotInput(qtyInput: string): {
  rawQuantity: number
  previewQuantity: number
  validLotQty: boolean
  lotLabel: string
} {
  const num = Number(qtyInput)
  if (!Number.isFinite(num) || num <= 0 || qtyInput.trim() === "") {
    return {
      rawQuantity: 0,
      previewQuantity: 0,
      validLotQty: false,
      lotLabel: "0 lô",
    }
  }
  const rounded = Math.round(num)
  const validLotQty = Number.isInteger(num) && num >= 100 && num % 100 === 0
  if (validLotQty) {
    return {
      rawQuantity: num,
      previewQuantity: num,
      validLotQty: true,
      lotLabel: `${num / 100} lô`,
    }
  }
  const exactLots = (num / 100).toLocaleString("vi-VN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })
  return {
    rawQuantity: num,
    previewQuantity: rounded,
    validLotQty: false,
    lotLabel: `${exactLots} lô · lẻ lô`,
  }
}

export function stripNonDigits(raw: string): string {
  return raw.replace(/[^\d]/g, "")
}

export function formatGroupedIntInput(raw: string): string {
  const digits = stripNonDigits(raw)
  if (!digits) return ""
  const num = Number(digits)
  if (!Number.isFinite(num)) return ""
  return Math.round(num).toLocaleString("vi-VN")
}
