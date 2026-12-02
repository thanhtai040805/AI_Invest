"""Vietnamese Investment Theme Classification (22 VN themes) for /sectors.

Maps Vietcap IQ `icbCodeLv4` + curated symbol overrides into 22 actionable
Vietnamese equity investment themes (separating KCN from residential real estate,
seafood from agriculture, rubber from chemicals, steel from mining, brokerage
from banking/insurance, etc.).

Existing ICB 17-sector classification in `sector_groups.py` stays untouched for
factor models, risk parity, and legacy consumers.
"""

from __future__ import annotations

# ── 22 Vietnamese Investment Themes (target range: 19–22) ────────────────
THEME_LABELS_VI: dict[str, str] = {
    "NGAN_HANG": "Ngân hàng",
    "CHUNG_KHOAN": "Chứng khoán",
    "BAO_HIEM": "Bảo hiểm",
    "BDS_DAN_CU": "BĐS Dân cư",
    "BDS_KCN": "BĐS Khu công nghiệp",
    "THEP": "Thép",
    "PHAN_BON_HOA_CHAT": "Phân bón & Hóa chất",
    "CAO_SU": "Cao su & Săm lốp",
    "XAY_DUNG": "Xây dựng & Hạ tầng",
    "VAT_LIEU_XD": "Vật liệu XD & Khoáng sản",
    "DAU_KHI": "Dầu khí",
    "DIEN_NUOC": "Điện & Nước",
    "VAN_TAI_CANG_BIEN": "Vận tải & Cảng biển",
    "HANG_KHONG_DU_LICH": "Hàng không & Du lịch",
    "BAN_LE": "Bán lẻ",
    "THUC_PHAM_DO_UONG": "Thực phẩm & Đồ uống",
    "THUY_SAN": "Thủy sản",
    "NONG_NGHIEP": "Nông nghiệp",
    "DET_MAY": "Dệt may",
    "CONG_NGHE_TRUYEN_THONG": "Công nghệ & Truyền thông",
    "Y_TE_DUOC": "Y tế & Dược phẩm",
    "CONG_NGHIEP_THIET_BI": "Công nghiệp, Thiết bị & Bao bì",
}

DEFAULT_THEME = "CONG_NGHIEP_THIET_BI"

# ── Symbol-level overrides (pure-play VN theme separation) ───────────────
SYMBOL_THEME_OVERRIDES: dict[str, str] = {
    # BĐS Khu công nghiệp (separated from 8633 residential real estate)
    "BCM": "BDS_KCN",
    "D2D": "BDS_KCN",
    "IDC": "BDS_KCN",
    "ITA": "BDS_KCN",
    "KBC": "BDS_KCN",
    "LHG": "BDS_KCN",
    "NTC": "BDS_KCN",
    "SIP": "BDS_KCN",
    "SNZ": "BDS_KCN",
    "SZC": "BDS_KCN",
    "SZL": "BDS_KCN",
    "TIP": "BDS_KCN",
    "TIX": "BDS_KCN",
    # Thủy sản (separated from 3573 Farming & Fishing)
    "AAM": "THUY_SAN",
    "ABT": "THUY_SAN",
    "ACL": "THUY_SAN",
    "ANV": "THUY_SAN",
    "ASM": "THUY_SAN",
    "CMX": "THUY_SAN",
    "DAT": "THUY_SAN",
    "FMC": "THUY_SAN",
    "IDI": "THUY_SAN",
    "VHC": "THUY_SAN",
    # Cao su tự nhiên (separated from 1353 Specialty Chemicals / Plastics)
    "BRC": "CAO_SU",
    "DPR": "CAO_SU",
    "GVR": "CAO_SU",
    "HRC": "CAO_SU",
    "PHR": "CAO_SU",
    "TNC": "CAO_SU",
    "TRC": "CAO_SU",
    # Bán lẻ overrides (jewelry / fuel retail / tech distribution)
    "PNJ": "BAN_LE",
    # Xây dựng & Hạ tầng overrides
    "HTN": "XAY_DUNG",
    "TV2": "XAY_DUNG",
    # Ngân hàng / Tài chính tiêu dùng
    "EVF": "NGAN_HANG",
    # Thép overrides
    "HPG": "THEP",
    "HSG": "THEP",
    "NKG": "THEP",
    "SMC": "THEP",
    "TLH": "THEP",
    "VGS": "THEP",
    # Dầu khí overrides
    "BSR": "DAU_KHI",
    "GAS": "DAU_KHI",
    "PLX": "DAU_KHI",
    "PVD": "DAU_KHI",
    "PVS": "DAU_KHI",
    # Vận tải & Cảng biển overrides
    "PVT": "VAN_TAI_CANG_BIEN",
}

# ── Complete 61-code HSX Vietcap IQ `icbCodeLv4` → VN theme map ──────────
ICB_LV4_TO_THEME: dict[str, str] = {
    # 0500 Oil & Gas
    "0533": "DAU_KHI",
    "0537": "DAU_KHI",
    "0573": "DAU_KHI",
    "0577": "DAU_KHI",
    # 1300 Chemicals (rubber tickers split out via SYMBOL_THEME_OVERRIDES)
    "1353": "PHAN_BON_HOA_CHAT",
    "1357": "PHAN_BON_HOA_CHAT",
    # 1700 Basic Resources
    "1733": "VAT_LIEU_XD",       # Forestry & Wood products (ACG, PTB, TTF)
    "1737": "CONG_NGHIEP_THIET_BI",  # Paper & Packaging (DHC, HHP, MZG)
    "1753": "VAT_LIEU_XD",       # Aluminum / Nonferrous
    "1755": "VAT_LIEU_XD",       # Nonferrous Metals
    "1757": "THEP",              # Iron & Steel (HPG, HSG, NKG...)
    "1771": "VAT_LIEU_XD",       # Coal
    "1775": "VAT_LIEU_XD",       # General Mining (BMC, DHM, YBM, VPG)
    # 2300 Construction & Materials
    "2353": "VAT_LIEU_XD",       # Building Materials & Fixtures (VGC, BMP, HT1, KSB)
    "2357": "XAY_DUNG",          # Heavy Construction (VCG, CII, PC1, CTD, HHV)
    # 2700 Industrial Goods & Services
    "2723": "CONG_NGHIEP_THIET_BI",  # Containers & Packaging (TDP, APH, MCP)
    "2727": "CONG_NGHIEP_THIET_BI",  # Diversified Industrials (SBG)
    "2733": "CONG_NGHIEP_THIET_BI",  # Electrical Components (PAC, TYA, VTB)
    "2737": "CONG_NGHIEP_THIET_BI",  # Electronic & Electrical Equipment (GEE, GEX)
    "2753": "CONG_NGHIEP_THIET_BI",  # Commercial Vehicles & Trucks
    "2757": "CONG_NGHIEP_THIET_BI",  # Industrial Machinery (L10, SRF, NO1)
    "2771": "VAN_TAI_CANG_BIEN",     # Delivery Services (VTP)
    "2773": "VAN_TAI_CANG_BIEN",     # Marine Transportation (PVT, VOS, VTO...)
    "2775": "VAN_TAI_CANG_BIEN",     # Railroads
    "2777": "VAN_TAI_CANG_BIEN",     # Transportation Services / Ports (GMD, HAH, VSC...)
    "2779": "VAN_TAI_CANG_BIEN",     # Trucking & Logistics (PVP, TCL, VNL, MHC)
    "2791": "XAY_DUNG",              # Business Support / Engineering (TV2, ABR)
    # 3300 Automobiles & Parts
    "3353": "BAN_LE",                # Auto Dealers & Distributors (HAX, CTF, SVC, HHS)
    "3355": "CONG_NGHIEP_THIET_BI",  # Auto Parts
    "3357": "CAO_SU",                # Tires (DRC, CSM, SRC)
    # 3500 Food & Beverage
    "3533": "THUC_PHAM_DO_UONG",     # Brewers (SAB, BHN, SMB)
    "3535": "THUC_PHAM_DO_UONG",     # Distillers
    "3537": "THUC_PHAM_DO_UONG",     # Soft Drinks / Coffee (VCF, NAF)
    "3573": "NONG_NGHIEP",           # Farming & Fishing (seafood split out via overrides)
    "3577": "THUC_PHAM_DO_UONG",     # Food Products (VNM, MSN, MCH, SBT, KDC)
    # 3700 Personal & Household Goods
    "3722": "CONG_NGHIEP_THIET_BI",  # Durable Household Products
    "3724": "CONG_NGHIEP_THIET_BI",  # Nondurable Household Products (TLG)
    "3726": "CONG_NGHIEP_THIET_BI",  # Furnishings & Lighting (RAL, GDT, DQC)
    "3747": "DET_MAY",               # Toys / Footwear / Light consumer manufacturing (NHT)
    "3763": "DET_MAY",               # Clothing & Accessories (MSH, TCM, STK, GIL)
    "3765": "DET_MAY",               # Footwear
    "3767": "CONG_NGHIEP_THIET_BI",  # Personal Products (LIX; PNJ overridden -> BAN_LE)
    "3785": "THUC_PHAM_DO_UONG",     # Tobacco & Consumer Packaging (CLC)
    # 4500 Healthcare
    "4533": "Y_TE_DUOC",             # Health Care Providers (TNH)
    "4535": "Y_TE_DUOC",             # Medical Equipment (JVC)
    "4537": "Y_TE_DUOC",             # Medical Supplies
    "4573": "Y_TE_DUOC",             # Biotechnology
    "4577": "Y_TE_DUOC",             # Pharmaceuticals (DHG, IMP, DBD, TRA...)
    # 5300 Retail
    "5333": "BAN_LE",                # Drug Retailers
    "5337": "BAN_LE",                # Food Retailers & Wholesalers (AFX)
    "5371": "BAN_LE",                # Apparel Retailers
    "5373": "BAN_LE",                # Broadline Retailers (DMX, BTT, CMV, PIT)
    "5375": "BAN_LE",                # Home Improvement Retailers
    "5377": "BAN_LE",                # Specialized Consumer Services (SVT)
    "5379": "BAN_LE",                # Specialty Retailers (MWG, FRT, DGW, PET...)
    # 5500 Media
    "5553": "CONG_NGHE_TRUYEN_THONG",  # Broadcasting & Entertainment (DVV, YEG)
    "5555": "CONG_NGHE_TRUYEN_THONG",  # Media Agencies (ADG)
    "5557": "CONG_NGHE_TRUYEN_THONG",  # Publishing (PNC)
    # 5700 Travel & Leisure
    "5751": "HANG_KHONG_DU_LICH",    # Airlines & Aviation Services (VJC, HVN, SCS)
    "5753": "HANG_KHONG_DU_LICH",    # Hotels (VNG, DAH)
    "5755": "HANG_KHONG_DU_LICH",    # Recreational Services (VPL, DSN)
    "5757": "HANG_KHONG_DU_LICH",    # Restaurants & Bars
    "5759": "HANG_KHONG_DU_LICH",    # Travel & Tourism (SKG, VNS, TCT)
    # 6500 Telecommunications
    "6535": "CONG_NGHE_TRUYEN_THONG",
    "6575": "CONG_NGHE_TRUYEN_THONG",
    # 7500 Utilities
    "7535": "DIEN_NUOC",             # Conventional Electricity (POW, REE, PGV, VSH, NT2, GEG)
    "7537": "DIEN_NUOC",             # Alternative Electricity
    "7573": "DAU_KHI",               # Gas Distribution (GAS, PGD, PGC, CNG, ASP)
    "7575": "DIEN_NUOC",             # Multiutilities
    "7577": "DIEN_NUOC",             # Water (BWE, TDM, CLW, TDW)
    # 8300 Banks
    "8355": "NGAN_HANG",             # Banks (VCB, CTG, BID, TCB, MBB...)
    # 8500 Insurance
    "8532": "BAO_HIEM",              # Full Line Insurance
    "8534": "BAO_HIEM",              # Insurance Brokers
    "8536": "BAO_HIEM",              # Property & Casualty Insurance (BIC, MIG, PGI, BMI)
    "8538": "BAO_HIEM",              # Reinsurance
    "8575": "BAO_HIEM",              # Life Insurance (BVH)
    # 8600 Real Estate (KCN split out via SYMBOL_THEME_OVERRIDES)
    "8633": "BDS_DAN_CU",            # Real Estate Holding & Development
    "8637": "BDS_DAN_CU",            # Real Estate Services (DXS, TDC)
    # 8700 Financial Services
    "8771": "CHUNG_KHOAN",           # Asset Managers
    "8773": "NGAN_HANG",             # Consumer / Specialty Finance (EVF)
    "8775": "CHUNG_KHOAN",           # Specialty Finance
    "8777": "CHUNG_KHOAN",           # Investment Services / Brokerages (SSI, VCI, HCM, VND...)
    "8779": "CHUNG_KHOAN",           # Mortgage Finance
    # 9500 Technology
    "9533": "CONG_NGHE_TRUYEN_THONG",  # Computer Services (CMG)
    "9535": "CONG_NGHE_TRUYEN_THONG",  # Internet (SGT)
    "9537": "CONG_NGHE_TRUYEN_THONG",  # Software (FPT, ICT, ITD)
    "9572": "CONG_NGHE_TRUYEN_THONG",  # Computer Hardware
    "9574": "CONG_NGHE_TRUYEN_THONG",  # Electronic Office Equipment (ST8)
    "9576": "CONG_NGHE_TRUYEN_THONG",  # Semiconductors
    "9578": "CONG_NGHE_TRUYEN_THONG",  # Telecommunications Equipment (SAM, ELC)
}

_INDUSTRY_KEYWORDS: list[tuple[str, str]] = [
    ("ngân hàng", "NGAN_HANG"),
    ("chứng khoán", "CHUNG_KHOAN"),
    ("bảo hiểm", "BAO_HIEM"),
    ("khu công nghiệp", "BDS_KCN"),
    ("bất động sản", "BDS_DAN_CU"),
    ("thép", "THEP"),
    ("cao su", "CAO_SU"),
    ("phân bón", "PHAN_BON_HOA_CHAT"),
    ("hóa chất", "PHAN_BON_HOA_CHAT"),
    ("vật liệu xây dựng", "VAT_LIEU_XD"),
    ("xây dựng", "XAY_DUNG"),
    ("dầu khí", "DAU_KHI"),
    ("điện", "DIEN_NUOC"),
    ("nước", "DIEN_NUOC"),
    ("cảng", "VAN_TAI_CANG_BIEN"),
    ("vận tải", "VAN_TAI_CANG_BIEN"),
    ("hàng không", "HANG_KHONG_DU_LICH"),
    ("du lịch", "HANG_KHONG_DU_LICH"),
    ("bán lẻ", "BAN_LE"),
    ("thủy sản", "THUY_SAN"),
    ("nông nghiệp", "NONG_NGHIEP"),
    ("thực phẩm", "THUC_PHAM_DO_UONG"),
    ("đồ uống", "THUC_PHAM_DO_UONG"),
    ("dệt may", "DET_MAY"),
    ("công nghệ", "CONG_NGHE_TRUYEN_THONG"),
    ("truyền thông", "CONG_NGHE_TRUYEN_THONG"),
    ("dược", "Y_TE_DUOC"),
    ("y tế", "Y_TE_DUOC"),
]


def theme_label_vi(theme_code: str) -> str:
    """Return Vietnamese display label for a theme code."""
    return THEME_LABELS_VI.get(theme_code, THEME_LABELS_VI[DEFAULT_THEME])


def classify_theme(
    symbol: str,
    icb_code_lv4: str | None = None,
    industry: str | None = None,
) -> str:
    """Classify a HOSE stock into one of the 22 Vietnamese investment themes.

    Priority:
      1. Curated symbol override (`SYMBOL_THEME_OVERRIDES`)
      2. Exact Vietcap IQ `icbCodeLv4` map (`ICB_LV4_TO_THEME`)
      3. Vietnamese industry keyword fallback
      4. `DEFAULT_THEME` (`CONG_NGHIEP_THIET_BI`)
    """
    sym = str(symbol or "").strip().upper()
    if sym in SYMBOL_THEME_OVERRIDES:
        return SYMBOL_THEME_OVERRIDES[sym]

    code = str(icb_code_lv4 or "").strip()
    if code in ICB_LV4_TO_THEME:
        return ICB_LV4_TO_THEME[code]

    if industry:
        low = industry.strip().lower()
        for kw, theme in _INDUSTRY_KEYWORDS:
            if kw in low:
                return theme

    return DEFAULT_THEME
