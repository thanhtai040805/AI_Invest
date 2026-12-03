interface SectorWeightInput {
  weight?: unknown; marketWeight?: unknown; market_cap?: unknown; marketCap?: unknown;
  count?: unknown; marketCapCount?: unknown; market_cap_count?: unknown;
}

export const THEME_LABELS_VI: Record<string, string> = {
  NGAN_HANG: "Ngân hàng",
  CHUNG_KHOAN: "Chứng khoán",
  BAO_HIEM: "Bảo hiểm",
  BDS_DAN_CU: "BĐS Dân cư",
  BDS_KCN: "BĐS Khu công nghiệp",
  THEP: "Thép",
  PHAN_BON_HOA_CHAT: "Phân bón & Hóa chất",
  CAO_SU: "Cao su & Săm lốp",
  XAY_DUNG: "Xây dựng & Hạ tầng",
  VAT_LIEU_XD: "Vật liệu XD & Khoáng sản",
  DAU_KHI: "Dầu khí",
  DIEN_NUOC: "Điện & Nước",
  VAN_TAI_CANG_BIEN: "Vận tải & Cảng biển",
  HANG_KHONG_DU_LICH: "Hàng không & Du lịch",
  BAN_LE: "Bán lẻ",
  THUC_PHAM_DO_UONG: "Thực phẩm & Đồ uống",
  THUY_SAN: "Thủy sản",
  NONG_NGHIEP: "Nông nghiệp",
  DET_MAY: "Dệt may",
  CONG_NGHE_TRUYEN_THONG: "Công nghệ & Truyền thông",
  Y_TE_DUOC: "Y tế & Dược phẩm",
  CONG_NGHIEP_THIET_BI: "Công nghiệp, Thiết bị & Bao bì",
};

export const SECTOR_LABELS_VI: Record<string, string> = {
  ...THEME_LABELS_VI,
  BANKS: "Ngân hàng",
  FINANCIAL_SERVICES: "Chứng khoán",
  REAL_ESTATE: "Bất động sản",
  CONSTRUCTION: "Xây dựng",
  CONSTRUCTION_MATERIALS: "Vật liệu xây dựng",
  BASIC_RESOURCES: "Thép & Tài nguyên",
  CHEMICALS: "Phân đạm & Hóa chất",
  OIL_GAS: "Dầu khí",
  FOOD_BEVERAGE: "Thực phẩm & Đồ uống",
  TECHNOLOGY: "Công nghệ",
  INDUSTRIAL_GOODS: "Hàng công nghiệp",
  TRANSPORTATION: "Vận tải & Cảng biển",
  RETAIL_TRADE: "Bán lẻ",
  HEALTHCARE: "Y tế & Dược",
  UTILITIES: "Điện & Tiện ích",
  AGRICULTURE: "Nông - Thủy sản",
  CONSUMER_SERVICES: "Dịch vụ tiêu dùng",
  OTHER_INDUSTRIALS: "Công nghiệp khác",
  "Basic Materials": "Nguyên vật liệu",
  Industrials: "Công nghiệp",
  "Consumer Cyclical": "Tiêu dùng không thiết yếu",
  "Consumer Defensive": "Tiêu dùng thiết yếu",
  "Financial Services": "Dịch vụ tài chính",
  "Real Estate": "Bất động sản",
  Technology: "Công nghệ",
  "Communication Services": "Truyền thông",
  Energy: "Năng lượng",
  Utilities: "Tiện ích",
  Healthcare: "Y tế",
};

const SYMBOL_THEME_OVERRIDES: Record<string, string> = {
  BCM: "BDS_KCN", D2D: "BDS_KCN", IDC: "BDS_KCN", ITA: "BDS_KCN", KBC: "BDS_KCN",
  LHG: "BDS_KCN", NTC: "BDS_KCN", SIP: "BDS_KCN", SNZ: "BDS_KCN", SZC: "BDS_KCN",
  SZL: "BDS_KCN", TIP: "BDS_KCN", TIX: "BDS_KCN",
  AAM: "THUY_SAN", ABT: "THUY_SAN", ACL: "THUY_SAN", ANV: "THUY_SAN", ASM: "THUY_SAN",
  CMX: "THUY_SAN", DAT: "THUY_SAN", FMC: "THUY_SAN", IDI: "THUY_SAN", VHC: "THUY_SAN",
  BRC: "CAO_SU", DPR: "CAO_SU", GVR: "CAO_SU", HRC: "CAO_SU", PHR: "CAO_SU",
  TNC: "CAO_SU", TRC: "CAO_SU", DRC: "CAO_SU", CSM: "CAO_SU", SRC: "CAO_SU",
  PNJ: "BAN_LE", HAX: "BAN_LE", CTF: "BAN_LE", SVC: "BAN_LE", HHS: "BAN_LE",
  HTN: "XAY_DUNG", TV2: "XAY_DUNG",
  EVF: "NGAN_HANG",
  BVH: "BAO_HIEM", BIC: "BAO_HIEM", MIG: "BAO_HIEM", PGI: "BAO_HIEM", BMI: "BAO_HIEM",
  HPG: "THEP", HSG: "THEP", NKG: "THEP", SMC: "THEP", TLH: "THEP", VGS: "THEP",
  BSR: "DAU_KHI", GAS: "DAU_KHI", PLX: "DAU_KHI", PVD: "DAU_KHI", PVS: "DAU_KHI",
  PGD: "DAU_KHI", PGC: "DAU_KHI", CNG: "DAU_KHI", ASP: "DAU_KHI",
  PVT: "VAN_TAI_CANG_BIEN",
  VJC: "HANG_KHONG_DU_LICH", HVN: "HANG_KHONG_DU_LICH", SCS: "HANG_KHONG_DU_LICH",
  AST: "HANG_KHONG_DU_LICH", VPL: "HANG_KHONG_DU_LICH",
  MSH: "DET_MAY", TCM: "DET_MAY", STK: "DET_MAY", GIL: "DET_MAY", TNG: "DET_MAY", NHT: "DET_MAY",
};

const ICB_TO_THEME: Record<string, string> = {
  BANKS: "NGAN_HANG",
  FINANCIAL_SERVICES: "CHUNG_KHOAN",
  REAL_ESTATE: "BDS_DAN_CU",
  CONSTRUCTION: "XAY_DUNG",
  CONSTRUCTION_MATERIALS: "VAT_LIEU_XD",
  BASIC_RESOURCES: "VAT_LIEU_XD",
  CHEMICALS: "PHAN_BON_HOA_CHAT",
  OIL_GAS: "DAU_KHI",
  FOOD_BEVERAGE: "THUC_PHAM_DO_UONG",
  TECHNOLOGY: "CONG_NGHE_TRUYEN_THONG",
  INDUSTRIAL_GOODS: "CONG_NGHIEP_THIET_BI",
  OTHER_INDUSTRIALS: "CONG_NGHIEP_THIET_BI",
  TRANSPORTATION: "VAN_TAI_CANG_BIEN",
  RETAIL_TRADE: "BAN_LE",
  HEALTHCARE: "Y_TE_DUOC",
  UTILITIES: "DIEN_NUOC",
  AGRICULTURE: "NONG_NGHIEP",
  CONSUMER_SERVICES: "HANG_KHONG_DU_LICH",
};

/**
 * Editorial Mineral Palette (OKLCH-calibrated on #ffffff surface):
 * Slots 1-8 pass all 5 DataViz gates (L 0.43-0.77, C >= 0.10, CVD dE >= 8.3, Normal dE >= 15.5, Contrast >= 3:1).
 * Slots 9-22 provide muted institutional mineral companions, every slot >= 3.0:1 contrast on white.
 */
export const SECTOR_COLOR_PALETTE: string[] = [
  "#2B6CB0", "#C85A32", "#1F8A68", "#B87D14", "#7B4EA3", "#B83B5E", "#0E7C9E", "#557E22",
  "#466779", "#A8553A", "#2E6F5E", "#8F6824", "#5E548E", "#9E475B", "#2C6B82", "#5A6E3A",
  "#3B5978", "#9E5E24", "#356E62", "#7A5C38", "#6C4F7D", "#8A4B56",
];

export function classifyVnTheme(symbol?: string | null, rawSector?: string | null): string {
  const sym = String(symbol ?? "").trim().toUpperCase();
  if (sym && SYMBOL_THEME_OVERRIDES[sym]) {
    return SYMBOL_THEME_OVERRIDES[sym];
  }
  const sec = String(rawSector ?? "").trim();
  const upper = sec.toUpperCase();
  if (upper && THEME_LABELS_VI[upper]) {
    return upper;
  }
  if (upper && ICB_TO_THEME[upper]) {
    return ICB_TO_THEME[upper];
  }
  return "CONG_NGHIEP_THIET_BI";
}

export function resolveThemeParam(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  const upper = trimmed.toUpperCase();
  if (THEME_LABELS_VI[upper]) return upper;
  if (ICB_TO_THEME[upper]) return ICB_TO_THEME[upper];
  const byLabel = Object.entries(THEME_LABELS_VI).find(
    ([, label]) => label.toLowerCase() === trimmed.toLowerCase(),
  );
  return byLabel ? byLabel[0] : "";
}

export const THEME_SHORT_LABELS_VI: Record<string, string> = {
  NGAN_HANG: "Ngân hàng",
  CHUNG_KHOAN: "Chứng khoán",
  BAO_HIEM: "Bảo hiểm",
  BDS_DAN_CU: "BĐS Dân cư",
  BDS_KCN: "BĐS KCN",
  THEP: "Thép",
  PHAN_BON_HOA_CHAT: "Phân bón & HC",
  CAO_SU: "Cao su & Lốp",
  XAY_DUNG: "Xây dựng & HT",
  VAT_LIEU_XD: "Vật liệu XD",
  DAU_KHI: "Dầu khí",
  DIEN_NUOC: "Điện & Nước",
  VAN_TAI_CANG_BIEN: "Vận tải & Cảng",
  HANG_KHONG_DU_LICH: "Hàng không & DL",
  BAN_LE: "Bán lẻ",
  THUC_PHAM_DO_UONG: "Thực phẩm",
  THUY_SAN: "Thủy sản",
  NONG_NGHIEP: "Nông nghiệp",
  DET_MAY: "Dệt may",
  CONG_NGHE_TRUYEN_THONG: "Công nghệ & TT",
  Y_TE_DUOC: "Y tế & Dược",
  CONG_NGHIEP_THIET_BI: "Công nghiệp & TB",
};

const STABLE_THEME_CODES = Object.keys(THEME_LABELS_VI).sort();

export function getSectorColor(raw?: string | null): string {
  if (!raw) return SECTOR_COLOR_PALETTE[0];
  const upper = String(raw).trim().toUpperCase();
  const code = THEME_LABELS_VI[upper] ? upper : ICB_TO_THEME[upper] ?? "";
  const idx = STABLE_THEME_CODES.indexOf(code);
  return SECTOR_COLOR_PALETTE[(idx >= 0 ? idx : 0) % SECTOR_COLOR_PALETTE.length];
}

export function formatShortSectorName(raw?: string | null): string {
  if (!raw) return "Khác";
  const trimmed = String(raw).trim();
  const upper = trimmed.toUpperCase();
  if (THEME_SHORT_LABELS_VI[upper]) return THEME_SHORT_LABELS_VI[upper];
  const mapped = ICB_TO_THEME[upper];
  if (mapped && THEME_SHORT_LABELS_VI[mapped]) return THEME_SHORT_LABELS_VI[mapped];
  const full = formatSectorName(trimmed);
  return full.length > 16 ? `${full.slice(0, 15)}…` : full;
}

export function formatSectorName(raw?: string | null): string {
  if (!raw) return "Khác";
  const trimmed = String(raw).trim();
  return SECTOR_LABELS_VI[trimmed] || SECTOR_LABELS_VI[trimmed.toUpperCase()] || trimmed;
}

export function sectorWeights(sectors: SectorWeightInput[]) {
  const positive = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;
  const capitals = sectors.map((sector) => [sector.market_cap, sector.marketCap, sector.weight, sector.marketWeight]
    .map(positive).find((value) => value > 0) ?? 0);
  const weightByCount = !sectors.length || sectors.some((sector, index) => {
    const coverage = positive(sector.market_cap) > 0
      ? sector.market_cap_count ?? sector.marketCapCount : sector.marketCapCount ?? sector.market_cap_count;
    return capitals[index] <= 0 || positive(sector.count) <= 0
      || positive(coverage) !== positive(sector.count);
  });
  const values = weightByCount ? sectors.map((sector) => positive(sector.count)) : capitals;
  const total = values.reduce((sum, value) => sum + value, 0);
  return { weights: values.map((value) => total > 0 ? value / total * 100 : 0), weightByCount };
}
