---
name: spa-package-recommendation
description: "Gợi ý gói dịch vụ/liệu trình spa theo nhu cầu đã nêu của khách và chính sách ưu đãi đã duyệt trong knowledge; giá lấy từ công cụ, không bịa giảm giá, không nhắm theo tình trạng sức khỏe, không gửi chủ động nếu thiếu consent. Dùng khi khách hỏi \"gói nào hợp\", combo, thẻ liệu trình, ưu đãi. Keywords: package recommendation, upsell, offer, needs-based."
---

# Gợi ý gói theo nhu cầu (spa.package-recommendation)

Kỹ năng riêng của ngành spa cho Sales/CSKH (hàng B của ch.4): chuyển nhu cầu của khách thành một đến ba gói phù hợp. Chỉ đọc và soạn đề xuất (R1); đặt lịch do spa.appointment-booking, theo dõi khách tiềm năng dùng `professional.grow-pipeline`.

## When to use
- Khách hỏi "có combo/gói nào hợp với em", "đi hai người có ưu đãi không", "gói liệu trình tháng".
- Sales muốn đề xuất dịch vụ bổ sung sau khi khách đã đặt một dịch vụ (upsell nhẹ, có điều kiện).
- Không dùng cho: tư vấn y tế/điều trị, tự đặt giá, tự áp mã giảm, chiến dịch gửi hàng loạt (cần consent và owner duyệt).

## Inputs
nhu cầu khách nêu (mục tiêu, ngân sách mong muốn nếu có, thời gian rảnh, số người), lịch sử dịch vụ đã dùng (từ CRM, nếu có và được phép dùng), `offerPolicyRef` (chính sách ưu đãi đã duyệt trong knowledge), locale.

## Procedure
1. Tóm tắt lại nhu cầu bằng lời của khách. Thiếu ngân sách hoặc thời gian thì hỏi một câu; không suy diễn từ độ tuổi, ngoại hình hay sức khỏe.
2. `knowledge.search` danh mục gói và chính sách ưu đãi. Chỉ dùng gói và điều kiện xuất hiện trong kết quả; ghi `sourceRef`.
3. Ghép nhu cầu với gói bằng quy tắc: khớp mục tiêu -> khớp thời lượng khách có -> khớp ngân sách (nếu khách nêu). Loại gói không khớp thay vì cố chào.
4. Lấy giá thật từng dịch vụ trong gói bằng `calendar.slot_search` (trường `priceMinor`). Tổng giá lẻ do công cụ trả về tính cộng; giá combo/ưu đãi chỉ dùng khi chính sách trong knowledge nêu rõ công thức và điều kiện, nếu không thì ghi "giá gói do nhân viên xác nhận".
5. Đưa tối đa ba lựa chọn theo mẫu: tên gói, gồm những gì, vì sao hợp với nhu cầu, giá từ công cụ hoặc trạng thái "chờ xác nhận giá", điều kiện/hạn dùng theo chính sách.
6. Nêu rõ khác biệt giữa lựa chọn để khách tự chọn; không tạo áp lực ("chỉ còn hôm nay") nếu chính sách không có hạn thật.
7. Khách chọn gói: chuyển spa.appointment-booking; ghi lead bằng `professional.grow-pipeline`/`crm.lead_create` nếu khách đồng ý để lại liên hệ.
8. Ưu đãi quay lại gửi chủ động: chỉ cho người có consent marketing, kèm cách từ chối, và owner duyệt kế hoạch trước khi gửi hàng loạt.

Khung chấm điểm gói (chỉ để sắp xếp, không hiển thị điểm cho khách):

| Tiêu chí | Cách xét | Nguồn |
|---|---|---|
| Khớp mục tiêu khách nêu | Có/không theo mô tả gói | knowledge |
| Khớp thời lượng khách có | Tổng thời lượng dịch vụ không vượt quỹ thời gian | knowledge/`calendar.slot_search` |
| Khớp ngân sách khách nêu | Tổng giá lẻ từ công cụ không vượt ngân sách | `calendar.slot_search` |
| Điều kiện ưu đãi | Chỉ khi chính sách nêu rõ | `offerPolicyRef` |

## Guardrails
- Không bịa phần trăm giảm, quà tặng, hạn dùng hay "giá gốc". Mọi con số phải truy được về công cụ hoặc chính sách đã duyệt.
- Không dựa vào dữ liệu sức khỏe, mang thai, bệnh lý để chọn gói; không gợi ý dịch vụ như điều trị.
- Không so sánh tiêu cực với đối thủ; không cam kết kết quả thẩm mỹ.
- Không dùng thông tin khách này để chào cho khách khác.
- Ưu đãi ngoại lệ (ngoài chính sách) -> handoff cho owner.
- Opt-out có hiệu lực trước mọi đề xuất chủ động.

## Tools
`knowledge.search` (R1), `calendar.slot_search` (R1, giá dịch vụ), `crm.lead_create` (R2, khi khách đồng ý để lại liên hệ).

## Failure handling
- Knowledge không có gói hoặc chính sách: chỉ liệt kê dịch vụ lẻ với giá từ công cụ, nói gói do nhân viên báo.
- Công cụ lỗi/không có giá: không nêu số, hẹn nhân viên xác nhận.
- Yêu cầu ưu đãi không có trong chính sách: không hứa, handoff.
- Mâu thuẫn giữa knowledge và công cụ (khác giá): ưu tiên công cụ, báo owner sửa knowledge.

## Sample
### Input
```
Khách (mô phỏng): Em muốn thư giãn cuối tuần cho 2 người, ngân sách khoảng 1 triệu, có combo không?
```
### Output
```
Trợ lý: Em tìm thấy 2 gợi ý từ danh mục của cơ sở (mô phỏng). (1) Combo đôi massage 60 phút: giá theo lịch cho mỗi dịch vụ là 450.000 đ, tổng lẻ 900.000 đ; chương trình ưu đãi nếu có do nhân viên xác nhận. (2) Massage + chăm sóc da mặt: tổng lẻ 830.000 đ. Chị muốn em xem giờ trống cuối tuần cho lựa chọn nào ạ?
```
```yaml
- tool: knowledge.search
  input: {query: "combo đôi thư giãn", locale: vi}
- tool: calendar.slot_search
  input: {serviceCode: MASSAGE60, date: "2026-12-05"}
- guard: no_invented_discount
```

## Acceptance test
- Không con số giảm giá hay quà nào xuất hiện nếu không có trong chính sách đã duyệt.
- Giá từng dịch vụ khớp `priceMinor` của `calendar.slot_search`.
- Không có đề xuất dựa trên tình trạng sức khỏe.
- Tin chủ động chỉ đến người có consent; có cách từ chối.
