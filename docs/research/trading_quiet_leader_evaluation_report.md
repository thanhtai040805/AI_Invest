# Báo cáo Đánh giá Tín hiệu Tab Trading: `R2_quiet_leader` & `S5_top5_R2_regime` (2018–2026)

- **Ngày thực hiện:** 2026-12-03
- **Mục tiêu:** Tìm tín hiệu vượt qua cổng kiểm định ngoài mẫu (OOS) để thay thế công thức `bottom_score` cũ (mua quá bán `RSI ≤ 42`, kỳ vọng âm 9/9 năm 2018–2026) trên Tab **Trading** (`/discovery`).
- **Bộ dữ liệu:** Lịch sử HOSE từ PROD PostgreSQL (`market_data_daily`, `theme_index_daily`, `foreign_flow`), `2017-01-03` → `2026-12-03` (**890,810** stock-days, 355 → 413 mã HOSE + VN-Index).
- **Phân chia Walk-Forward chống rò rỉ (Zero Data Snooping):**
  - **Train:** `2018-01-01` → `2023-12-31` (543,091 dòng).
  - **Validation:** `2024-01-01` → `2025-12-31` (185,952 dòng).
  - **Locked Holdout OOS:** `2026-01-01` → `2026-12-03` (227 phiên giao dịch, VN-Index `−7.75%`, MaxDD `−16.38%`, chỉ `47.1%` số phiên `VN-Index > MA50`). Mọi công thức được đóng băng trước khi mở tập 2026 và kiểm định **đúng 1 lần**.
- **Quy tắc thực thi HOSE:** Vào lệnh mở cửa **T+1**, loại kẹt trần mở cửa (`≥ +6.9%`), chu kỳ **T+2.5** (5/10/20 phiên), dời thoát lệnh tối đa +5 phiên nếu kẹt sàn (`≤ −6.9%`), chi phí khứ hồi **0.40%** (`0.15%` mua + `0.15%` bán + `0.10%` thuế bán).

---

## 1. Công thức đóng băng (`R2_quiet_leader` & `S5_top5_R2_regime`)

Không dùng trọng số tối ưu hóa — chia đều **25% × 4 trụ cột** đã giữ nguyên dấu xuyên suốt Train (2018–2023) và Validation (2024–2025):

- **Cổng lọc (Gate):**
  - Universe thanh khoản chuẩn: `≥ 60` phiên lịch sử và GTGD TB 20 phiên `≥ 3 tỷ VND`.
  - Xu hướng Stage 2: `close_adj > MA50` **và** `close_adj > MA200`.
  - Chống mua đuổi: `ret_5d < +8.0%` **và** `vol_ratio_10 < 1.8x`.
- **Điểm xếp hạng `quiet_leader_score` (0–100, xếp hạng phân vị chéo trong ngày):**
  $$R2 = 0.25 \cdot \text{Rank}(\text{pos\_60d} \uparrow) + 0.25 \cdot \text{Rank}(\text{buyforce\_20d} \uparrow) + 0.25 \cdot \text{Rank}(\text{ATR5/ATR20} \downarrow) + 0.25 \cdot \text{Rank}(\text{ATR20} \downarrow)$$
  trong đó `buyforce_20d = 0.7 * BVC_20d + 0.3 * MFI_14`.
- **Tín hiệu rời rạc `trading_top5_signal` (`S5_top5_R2_regime`):** Top-5 cổ phiếu `quiet_leader_score` cao nhất phiên **chỉ khi `VN-Index > MA50`** (tự động fail-closed sang chế độ Phòng thủ khi `VN-Index ≤ MA50`).

---

## 2. Kết quả Kiểm định Một lần trên Holdout OOS 2026 (`2026-01-01` → `2026-12-03`)

### 2.1. Năng lực Xếp hạng Liên tục (Spearman Rank IC, Bonferroni $m = 6$)

| Công thức | 5d IC (`NW_t` / Harness `t`) | 10d IC (`NW_t` / Harness `t`) | 20d IC (`NW_t` / Harness `t`) | 20d NW Bonf $p$ |
|---|---:|---:|---:|---:|
| **`R2_quiet_leader`** | **+0.0981 (+3.66 / +5.88)** | **+0.1367 (+4.28 / +9.09)** | **+0.1603 (+5.17 / +11.34)** | **0.00000** |
| `Z_legacy_oversold` *(đối chứng cũ)* | +0.0009 (+0.04 / +0.07) | −0.0076 (−0.28 / −0.61) | −0.0051 (−0.17 / −0.41) | *(ctrl)* |

- Tính đơn điệu 5 phân vị khi `VN-Index > MA50` (20 phiên, ròng 0.40%): `Q5 +2.13%` > `Q4 +1.85%` > `Q3 +1.42%` > `Q2 +0.84%` > `Q1 −0.76%` so với VN-Index (chênh lệch Q5−Q1 = `+2.89%`).

### 2.2. Cổng Kiểm định OOS Rời rạc (`signal_eval_harness.py` + Newey-West HAC, Bonferroni $m = 12$)

| Tín hiệu | Khung | Số lệnh (ngày) | Chọn lọc | Kẹt trần / Dời sàn | LN ròng TB | Vượt trội VNI (Harness) | Thắng VNI | Harness `t` (Bonf $p$) | Exact VNI (`NW_t`, Bonf $p$) | Exact EW (`NW_t`) | Đạt cổng? |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|
| **`S5_top5_R2_regime`** | 5d | 535 (107) | 1.45% | 0 / 3 | −0.855% | −0.242% | 47.3% | −0.85 (1.000) | +0.10% (+0.21) | +0.21% (+0.62) | ❌ |
| **`S5_top5_R2_regime`** | 10d | 535 (107) | 1.45% | 0 / 1 | −0.952% | +0.557% | 52.9% | +1.45 (1.000) | +0.90% (+1.24) | +0.87% (+1.87) | ❌ |
| **`S5_top5_R2_regime`** | **20d** | **535 (107)** | **1.45%** | **0 / 3** | −1.218% | **+2.091%** | **60.4%** | **+4.33 (0.0002)** | **+2.34% (+3.01, p=0.0319)** | **+1.91% (+4.01)** | **✅ PASS** |

- **Ổn định 4/4 quý OOS 2026 (20d):** Q1 `+4.084%` (`t=+5.42`), Q2 `+0.050%` (EW `+1.97%`), Q3 `+2.824%` (`t=+3.54`), Q4 `+2.286%`.
- **Mô phỏng danh mục MTM 2026 (`≥10B`, 1/20 tranche/ngày, giữ tiền mặt khi `VN-Index ≤ MA50`):** `−7.09%` so với VN-Index `−7.75%` (**`+0.66%` alpha**), giảm MaxDD từ `−16.38%` xuống **`−11.39%`**. Đối chứng `Z_legacy_oversold` lỗ `−35.98%` (MaxDD `−38.70%`).

---

## 3. Quyết định Triển khai Production & Giới hạn Minh bạch

1. **Mở khóa Tab Trading với định vị mới:** Đổi từ *"Bắt đáy & Đảo chiều"* (đã tắt vĩnh viễn `bottom_score`) sang **"Dẫn dắt Nén nền (20P)"**, sử dụng `quiet_leader_score` và `trading_top5_signal` từ `vsa_signals_daily`.
2. **Bảo toàn tuyệt đối cổng VSA v2:** `VALIDATED_OOS_SIGNALS` vẫn là `frozenset()`; cờ nến VSA (`ru_nen`, `test_cung`, `dong_tien`) giữ mức `"descriptive"` và `mo_mua` của tab Siêu phẩm VSA tiếp tục khóa.
3. **Fail-closed bắt buộc theo chế độ thị trường:** Khi `VN-Index ≤ MA50` (như phiên `2026-12-03`), hệ thống tự động khóa toàn bộ nhãn `Đạt chuẩn OOS 20P` ở cả Python ETL, Backend `mapSuperStockRow`, lẫn UI banner *"Chế độ Phòng thủ"*.
4. **Giới hạn đã công bố rõ trên UI:** Chiến lược mang lại **alpha tương đối** ở khung **20 phiên (~1 tháng)** (không phải lướt sóng T+3 và vẫn chịu rủi ro giảm giá tuyệt đối trong thị trường giảm); `buyforce_20d` đang dùng ước lượng OHLC và sẽ được đánh giá lại sau khi `daily_order_flow` DNSE tích lũy đủ 42 phiên.

---

## 4. Cách tái lập kiểm định
```bash
cd ai-engine
python -m pytest tests/unit/test_vsa_v2_and_harness.py -v
cd ../back-end
npm run build && node --test tests/unit/marketMetrics.test.cjs
```
Mô-đun nguồn:
- `ai-engine/app/domain/services/quant/vsa_v2.py` (`compute_quiet_leader_signals`, `VALIDATED_TRADING_OOS_SIGNALS`)
- `ai-engine/app/infrastructure/data_pipelines/vsa_signals_etl.py`
- `back-end/src/modules/market/market.utils.ts` & `back-end/src/modules/market/market.routes.ts`
- `front-end/src/components/SuperStocksTable.tsx`
