# Báo cáo đánh giá tín hiệu VSA (P3): Baseline PROD vs VSA v2

- **Ngày thực hiện:** 2026-12-02
- **Bộ dữ liệu:** Lịch sử HOSE từ PROD PostgreSQL (`market_data_daily`, `2024-06-03` → `2026-12-02`), tổng **233,486** stock-days, trong đó **100,243** stock-days đạt chuẩn universe thanh khoản dùng chung (GTGD trung bình 20 phiên ≥ 3 tỷ VND và ≥ 60 phiên lịch sử).
- **Quy tắc thực thi mô phỏng (chuẩn HOSE):**
  - Vào lệnh tại **giá mở cửa T+1** (`open_adj[t+1]`), loại bỏ các lệnh bị **kẹt trần mở cửa** (`open[t+1] >= close[t] * 1.069`).
  - Chu kỳ thanh toán **T+2.5** (khung đánh giá tối thiểu ≥ 3 phiên: 5 / 10 / 20 phiên); nếu phiên thoát lệnh bị **kẹt sàn** (`<= -6.9%`), dời thoát lệnh tối đa +5 phiên cho tới khi khớp được.
  - Chi phí giao dịch khứ hồi: **0.40%** (0.15% phí mua + 0.15% phí bán + 0.10% thuế bán).
  - Lợi suất vượt trội (Excess Return) tính so với **VN-Index** trên cùng khung phiên.
  - Kiểm định thống kê: **date-clustered t-stat** (gom theo ngày giao dịch để tránh tương quan chéo cùng ngày làm phồng t-stat) + hiệu chỉnh **Bonferroni** cho kiểm định nhiều phép thử ($m = 21$).
- **Phân chia Walk-Forward (chống rò rỉ / data snooping):**
  - **Huấn luyện / Đăng ký tham số trước (Train):** `2024-06-03` → `2025-12-31`.
  - **Kiểm định một lần (Holdout OOS):** `2026-01-01` → `2026-12-02` (không chỉnh bất kỳ ngưỡng nào sau khi xem kết quả holdout).
- **Cổng nghiệm thu hiển thị (Display Gate):** Chỉ tín hiệu đạt đồng thời trên Holdout: `mean_excess_return > 0`, `t_stat > 2.0`, `bonferroni_p < 0.05` và `n >= 20` mới được gắn `signal_tier = "validated"` và tham gia kích hoạt `mo_mua`. Ngược lại giữ ở mức `signal_tier = "descriptive"` (mô tả đặc điểm nến).

---

## 1. So sánh Baseline PROD vs VSA v2 — Giai đoạn Train (`≤ 2025-12-31`, khung 10 phiên)

| Tín hiệu | Số lệnh | Tỷ lệ bật nền | LN ròng TB | Vượt trội VN-Index | Tỷ lệ thắng | t-stat (clustered) | Bonferroni p | Đạt cổng? |
|---|---:|---:|---:|---:|---:|---:|---:|:---:|
| `base_ru_nen` (PROD cũ) | 38,497 | 60.84% | +0.270% | −1.056% | 38.23% | −7.84 | 0.0000 | ❌ |
| `base_test_cung` (PROD cũ) | 38,480 | 60.80% | −0.192% | −1.302% | 36.68% | −8.68 | 0.0000 | ❌ |
| `base_dong_tien` (PROD cũ) | 34,064 | 53.85% | +0.165% | −1.128% | 37.28% | −8.45 | 0.0000 | ❌ |
| `base_mo_mua` (PROD cũ) | 10,075 | 15.93% | +0.455% | −0.983% | 37.41% | −5.72 | 0.0000 | ❌ |
| `ru_nen_v2` (Spring nền ≥ 20p) | 923 | **1.45%** | −0.702% | −1.416% | 37.81% | −6.84 | 0.0000 | ❌ |
| `test_cung_v2` (Cạn cung sau bối cảnh) | 1,560 | **2.46%** | −0.443% | −1.376% | 35.77% | −4.66 | 0.0001 | ❌ |
| `dong_tien_v2` (Pocket Pivot > MA50) | 2,382 | **3.76%** | +0.023% | −1.304% | 35.89% | −4.91 | 0.0000 | ❌ |

---

## 2. Kiểm định một lần trên Holdout OOS (`2026-01-01` → `2026-12-02`)

| Tín hiệu | Khung | Số lệnh | Tỷ lệ bật nền | LN ròng TB | Vượt trội VN-Index | Tỷ lệ thắng | t-stat (clustered) | Bonferroni p | Đạt cổng OOS? |
|---|---:|---:|---:|---:|---:|---:|---:|---:|:---:|
| `base_ru_nen` | 5d / 10d / 20d | 21,955 / 21,546 / 20,542 | 61.14% | −0.93% / −1.37% / −2.02% | −0.63% / −0.79% / −1.20% | 41.7% / 43.2% / 42.5% | −5.42 / −5.30 / −5.45 | 0.0000 | ❌ |
| `base_test_cung` | 5d / 10d / 20d | 21,452 / 20,975 / 20,130 | 60.22% | −1.00% / −1.50% / −2.61% | −0.91% / −1.34% / −2.14% | 39.3% / 38.9% / 37.7% | −5.96 / −6.00 / −6.32 | 0.0000 | ❌ |
| `base_dong_tien` | 5d / 10d / 20d | 18,072 / 17,789 / 17,075 | 50.00% | −1.10% / −1.60% / −2.62% | −0.84% / −1.07% / −1.70% | 39.6% / 41.0% / 40.3% | −5.39 / −5.46 / −5.85 | 0.0000 | ❌ |
| `base_mo_mua` | 5d / 10d / 20d | 4,813 / 4,773 / 4,577 | 13.29% | −1.72% / −2.25% / −3.37% | −1.33% / −1.42% / −1.71% | 36.9% / 39.4% / 40.2% | −6.06 / −6.77 / −6.37 | 0.0000 | ❌ |
| `ru_nen_v2` | 5d | 750 | **2.10%** | −1.552% | −0.649% | 42.80% | −2.34 | 0.4046 | ❌ |
| `ru_nen_v2` | 10d | 714 | **2.10%** | −1.888% | −0.777% | 42.30% | −2.45 | 0.3010 | ❌ |
| `ru_nen_v2` | 20d | 702 | **2.10%** | −1.965% | **+0.178%** | **50.14%** | −0.94 | 1.0000 | ❌ |
| `test_cung_v2` | 5d | 782 | **2.22%** | −1.125% | −0.774% | 42.71% | −3.09 | 0.0419 | ❌ |
| `test_cung_v2` | 10d | 748 | **2.22%** | −1.872% | −1.122% | 44.12% | −3.06 | 0.0466 | ❌ |
| `test_cung_v2` | 20d | 713 | **2.22%** | −2.450% | −1.414% | 43.06% | −2.44 | 0.3085 | ❌ |
| `dong_tien_v2` | 5d | 926 | **2.56%** | −1.551% | −0.966% | 38.34% | −3.46 | 0.0115 | ❌ |
| `dong_tien_v2` | 10d | 905 | **2.56%** | −2.195% | −0.979% | 40.55% | −3.45 | 0.0116 | ❌ |
| `dong_tien_v2` | 20d | 848 | **2.56%** | −3.066% | −0.585% | 44.81% | −2.65 | 0.1703 | ❌ |

---

## 3. Đánh giá Rank IC cho điểm số liên tục (Cross-sectional Spearman IC)

| Chỉ số | Giai đoạn | Khung 5 phiên (IC / t-stat) | Khung 10 phiên (IC / t-stat) | Khung 20 phiên (IC / t-stat) | Nhận xét |
|---|---|---:|---:|---:|---|
| `buyforce_ohlc` (20d) | Train (340 ngày) | **+0.0156** (`t = +2.19`) | +0.0136 (`t = +1.88`) | +0.0149 (`t = +1.99`) | Dương ổn định trên toàn bộ mẫu |
| `buyforce_ohlc` (20d) | **Holdout OOS (220 ngày)** | **+0.0330** (`t = +2.80`) | +0.0224 (`t = +1.90`) | +0.0106 (`t = +0.96`) | **Dương có ý nghĩa thống kê OOS ở khung 5 phiên** |
| `vsa_score` (VSA v2) | Train (339 ngày) | −0.0102 (`t = −2.10`) | −0.0080 (`t = −1.71`) | +0.0001 (`t = +0.02`) | Không có năng lực xếp hạng dương |
| `vsa_score` (VSA v2) | **Holdout OOS (219 ngày)** | −0.0010 (`t = −0.15`) | −0.0045 (`t = −0.74`) | +0.0031 (`t = +0.49`) | Không có năng lực dự báo OOS |

---

## 4. Quyết định áp dụng cho hệ thống Production (tuân thủ nghiêm cổng kiểm định)

1. **Độ chọn lọc đạt mục tiêu ≤ 5%/phiên:** VSA v2 đã loại bỏ hoàn toàn tình trạng gắn cờ tràn lan của PROD cũ (giảm từ 50–61% xuống còn **2.1%–2.6%**).
2. **Không gắn nhãn sai tín hiệu mua:** Do chưa có mẫu hình nến VSA đơn lẻ nào vượt cổng OOS (`excess > 0`, `t > 2`, `bonferroni_p < 0.05`) trên giai đoạn 2026, `VALIDATED_OOS_SIGNALS` trong `ai-engine/app/domain/services/quant/vsa_v2.py` được giữ ở `frozenset()`:
   - Cả 3 cờ `ru_nen`, `test_cung`, `dong_tien` hiển thị ở mức **`signal_tier = "descriptive"`** (*Đặc điểm nến VSA — mô tả kỹ thuật, chưa qua cổng dự báo OOS*).
   - `mo_mua` bị **khóa `false`** thay vì bật 13.3%/ngày với kỳ vọng âm (−1.42% / 10 phiên) như bản cũ.
   - `bottom_score` (bản cũ ngược chiều với Lavender và không có giá trị dự báo) được **vô hiệu hóa (`null`)** ở chế độ VSA v2.
3. **Hướng nâng cấp có cơ sở thực nghiệm mạnh nhất (P4):** Chỉ số lực mua tích lũy (`buyforce_ohlc`) cho Rank IC dương bền vững cả Train lẫn Holdout OOS (`+0.033`, `t = +2.80`, 5d). Việc nâng cấp lên **lực mua/bán chủ động thật từ sổ khớp lệnh DNSE `TradeExtra.side`** (P4, tích lũy 42 phiên) là bước có tiềm năng cải thiện giá trị dự báo thực chất nhất.

---

## 5. Cách tái lập kiểm định
```bash
cd ai-engine
python -m pytest tests/unit/test_vsa_v2_and_harness.py -v
```
Mô-đun nguồn:
- `ai-engine/app/domain/services/quant/signal_eval_harness.py`
- `ai-engine/app/domain/services/quant/vsa_v2.py`
- `ai-engine/app/infrastructure/data_pipelines/vsa_signals_etl.py`
