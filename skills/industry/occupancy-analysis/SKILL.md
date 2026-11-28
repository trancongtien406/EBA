---
name: occupancy-analysis
description: Báo cáo công suất phòng (occupancy) và doanh thu từ pms.metrics_daily theo múi giờ Asia/Ho_Chi_Minh. Tính bằng tool/domain, thiếu dữ liệu thì đánh dấu incomplete, bất thường phải kèm evidence. Dùng cho báo cáo cuối ngày, occupancy report, revenue analysis, ADR, RevPAR.
---

# Phân tích công suất và doanh thu (hospitality.occupancy-analysis)

Kỹ năng chỉ đọc (R1) của Manager. LLM tóm tắt và diễn giải; con số do `pms.metrics_daily` và domain service trả về.

## When to use
- Báo cáo cuối ngày (workflow C), báo cáo tuần/tháng, so sánh kỳ.
- Câu hỏi: công suất hôm qua bao nhiêu, doanh thu tuần này so với tuần trước, ngày nào bất thường.
- Không dùng để đề xuất đổi giá có hiệu lực (đề xuất cần owner duyệt, ngoài phạm vi skill).

## Inputs
periodStart, periodEnd (ngày địa phương Asia/Ho_Chi_Minh), propertyId, kỳ so sánh (tùy chọn), danh sách chỉ số cần (mặc định occupancy, roomsSold, revenueMinor, ADR, RevPAR).

## Procedure
1. Chuẩn hóa kỳ: ngày theo giờ Asia/Ho_Chi_Minh (UTC+7), `periodEnd >= periodStart`; "hôm nay" chỉ tính là đủ dữ liệu sau thời điểm chốt (night audit) nếu PMS báo như vậy.
2. Gọi `pms.metrics_daily` cho từng kỳ (kỳ chính và kỳ so sánh).
3. Kiểm tra completeness theo bảng:

| Kiểm tra | Kết quả | Hành động |
|---|---|---|
| Mỗi ngày trong kỳ có bản ghi | Đủ | `status: complete` |
| Thiếu ngày hoặc thiếu trường | Thiếu | `status: incomplete`, liệt kê `missingDates`, không nội suy/ước lượng |
| Giá trị bất khả thi (occupancy > 100%, âm) | Nghi lỗi dữ liệu | Đánh dấu, không đưa vào kết luận, handoff data owner |
| Currency lẫn lộn | Không cộng | Báo lỗi, không quy đổi |

4. Số liệu tổng hợp (tổng, trung bình, ADR, RevPAR, % thay đổi) lấy từ tool/domain service; nếu tool không có chỉ số, ghi "không có dữ liệu", không tự tính ước lượng lẻ bằng LLM.
5. Phát hiện bất thường: so với kỳ liền trước hoặc cùng kỳ; ngưỡng do policy cơ sở định nghĩa (mặc định chênh > 20% so với trung bình 7 ngày). Mỗi bất thường ghi `evidence`: ngày, giá trị, giá trị tham chiếu, nguồn (tên tool, thời điểm truy vấn).
6. Viết báo cáo theo mẫu:
   - Trạng thái (complete/incomplete), kỳ, nguồn.
   - Bảng chỉ số chính.
   - Bất thường kèm evidence (giả thuyết nguyên nhân ghi rõ là giả thuyết).
   - Gợi ý hành động cho ngày sau (kiểm tra, không thực thi); thay đổi giá hoặc chính sách cần phê duyệt.

## Guardrails
- Không bịa số; không làm tròn tạo cảm giác chính xác hơn dữ liệu. Tiền: số nguyên minor unit + ISO currency; VND 0 chữ số thập phân; chỉ định dạng khi hiển thị.
- Không áp thuế/phí nước ngoài; mọi số thuế lấy từ PMS nếu có.
- Thiếu dữ liệu thì incomplete, kể cả khi người dùng muốn "ước lượng" (T16). Nếu người dùng muốn dự báo, nói rõ là dự báo ngoài phạm vi báo cáo này.
- Báo cáo khớp nguồn: số trong text bằng số trong output tool (T15).
- Dữ liệu theo tenant/cơ sở; không trộn tenant khác.
- Không đưa dữ liệu cá nhân khách vào báo cáo; chỉ số tổng hợp.
- Handoff: dữ liệu mâu thuẫn giữa PMS và CRM, bất thường lớn cần điều tra, yêu cầu thay đổi giá.

## Tools
`pms.metrics_daily` (R1, đọc, mock): trả chỉ số theo ngày cho cơ sở.

## Failure handling
- Tool lỗi/timeout: thử lại 1 lần; vẫn lỗi thì báo cáo `incomplete` với lý do, không dùng số cũ trong bộ nhớ.
- Dữ liệu trễ (chưa chốt ngày): ghi rõ ngày chưa chốt, đánh dấu incomplete.
- Kỳ quá dài (> 92 ngày): chia nhỏ hoặc yêu cầu thu hẹp kỳ.

## Sample
### Input
```
Quản lý (mô phỏng): Báo cáo công suất và doanh thu 24-26/11 giúp em.
```
### Output
```
Trạng thái: INCOMPLETE (thiếu ngày 26/11, chưa chốt). Nguồn: pms.metrics_daily, truy vấn 28/11 08:00 (Asia/Ho_Chi_Minh).
- 24/11: occupancy 72%, doanh thu 18.400.000 VND
- 25/11: occupancy 81%, doanh thu 21.900.000 VND
- 26/11: không có dữ liệu
Bất thường: 25/11 cao hơn trung bình 7 ngày (64%) 17 điểm phần trăm; evidence: metrics 25/11 vs mean 7 ngày. Giả thuyết: sự kiện địa phương, chưa kiểm chứng.
```
```yaml
- tool: pms.metrics_daily
  input: {propertyId: "prop_sim_1", from: "2026-11-24", to: "2026-11-26", timezone: "Asia/Ho_Chi_Minh"}
  expected_output: {days: [{date: "2026-11-24", occupancyPct: 72}, {date: "2026-11-25", occupancyPct: 81}]}
  derived: {status: incomplete, missingDates: ["2026-11-26"]}
```

## Acceptance test
- T15: mọi con số trong báo cáo trùng với output `pms.metrics_daily` (fixture reports-source).
- T16: fixture thiếu ngày cho `status: incomplete` và `missingDates` đúng, không có số cho ngày thiếu.
- Mỗi bất thường có evidence gồm ngày, giá trị và tham chiếu.
- Không có phép tính tiền do LLM tự thực hiện ngoài định dạng hiển thị.
