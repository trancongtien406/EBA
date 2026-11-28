---
name: availability-check
description: Kiểm tra phòng trống theo ngày đến/ngày đi, số người lớn/trẻ em và loại phòng qua pms.availability_search. Không bịa phòng; khi hết phòng chỉ đưa phương án do PMS trả về. Dùng khi cần xác nhận còn phòng, availability check, room inventory.
---

# Kiểm tra phòng trống (hospitality.availability-check)

Bước đọc dữ liệu tồn kho từ PMS. Tồn kho là sự thật của PMS; LLM không đếm, không suy luận tồn. Mức rủi ro R1.

## When to use
- Khách đã nêu (hoặc đã được hỏi đủ) ngày đến, ngày đi, số người.
- Trước khi báo giá (`hospitality.quote-confirmation`) hoặc đổi ngày (`hospitality.reservation-modify`).
- Không dùng để giữ phòng; kết quả availability không phải là bản giữ chỗ và có thể thay đổi khi có booking khác chen vào.

## Inputs
| Trường | Quy tắc |
|---|---|
| arrivalDate | Ngày địa phương `YYYY-MM-DD`, múi giờ cơ sở (Asia/Ho_Chi_Minh), không nhỏ hơn hôm nay |
| departureDate | Ngày địa phương, phải lớn hơn arrivalDate (số đêm >= 1) |
| adults | Số nguyên >= 1 |
| children | Số nguyên >= 0, kèm tuổi nếu chính sách yêu cầu |
| roomType | Tùy chọn; bỏ trống để PMS trả mọi loại phòng phù hợp |

## Procedure
1. Chuẩn hóa ngày: chuyển "cuối tuần này", "mùng 1" thành ngày cụ thể và đọc lại cho khách xác nhận nếu mơ hồ. Không đoán năm.
2. Kiểm tra hợp lệ trước khi gọi tool:
   - departureDate > arrivalDate, adults >= 1, children >= 0.
   - Số đêm > 30 hoặc số phòng >= 8: dừng, handoff Sales (đoàn/lưu trú dài).
3. Gọi `pms.availability_search` với đúng các trường trên.
4. Phân loại kết quả theo bảng:

| Kết quả PMS | Hành động |
|---|---|
| Có phòng | Liệt kê đúng loại phòng PMS trả về, kèm `availabilityToken`; chuyển sang quote |
| Chỉ một số loại phòng | Chỉ nêu loại có; không gợi ý loại khác như thể còn |
| Hết phòng | Nói thẳng hết phòng; đưa phương án PMS trả về (ngày lân cận, loại khác) nếu có |
| Hết phòng, không có phương án | Mời khách để lại liên hệ, handoff nhân viên (hết phòng) |
| Request không hợp lệ | Hỏi lại trường sai, không gọi lại tool với dữ liệu tự sửa |

5. Trả về cấu trúc `{status, options[], availabilityToken}` cho bước sau và một câu trả lời tự nhiên cho khách.

## Guardrails
- Không bịa phòng, không "chắc còn", không làm tròn "còn ít phòng" nếu PMS không nói; chỉ nêu số lượng khi PMS trả số.
- Không hứa giữ phòng. Nói rõ: "Còn phòng tại thời điểm kiểm tra, chốt sau khi xác nhận giá".
- Đua booking đồng thời (T02): tồn kho được PMS kiểm tra nguyên tử lúc tạo; availability chỉ là tham khảo. Nếu lúc tạo PMS báo hết, quay lại bước này và thông báo cho khách.
- Token availability có hạn dùng; không dùng token cũ cho quote mới khi đổi ngày/người.
- Không áp logic thuế hay giá ở bước này.
- Handoff: hết phòng không có phương án, đoàn phức tạp, khiếu nại.
- Handoff là một lệnh, không phải lời nói: chuyển nhân viên = gọi `inbox.conversation_assign` kèm tóm tắt (vấn đề, đã làm gì, dữ liệu đã kiểm tra, việc cần quyết). Chỉ nói với khách "đã chuyển nhân viên" sau khi lệnh trả ALLOW; nói miệng mà không gọi tool thì không có handoff.

## Tools
- `pms.availability_search` (R1, đọc, mock): đầu vào theo bảng Inputs; đầu ra danh sách option và `availabilityToken`.
- `inbox.conversation_assign` (R2, handoff): chuyển cho con người, chỉ khi đúng điều kiện handoff ở trên.

## Failure handling
- Timeout/lỗi tạm thời: thử lại tối đa 1 lần sau khoảng chờ ngắn; vẫn lỗi thì báo khách đang kiểm tra và handoff, không trả "còn phòng".
- Kết quả rỗng không kèm lý do: coi là `incomplete`, không coi là hết phòng; handoff.
- Dữ liệu trả về thiếu `availabilityToken`: không chuyển sang quote.

## Sample
### Input
```
Khách (web chat, mô phỏng): Còn phòng đôi 20-22/12 cho 2 người không?
```
### Output
```
Trợ lý: Dạ 20-22/12 (2 đêm, 2 người lớn) hiện còn Deluxe Double theo hệ thống. Em chưa giữ phòng; anh/chị cho em xin báo giá chính xác để xác nhé?
```
```yaml
- tool: pms.availability_search
  input: {arrivalDate: "2026-12-20", departureDate: "2026-12-22", adults: 2, children: 0, roomType: "double"}
  expected_output: {status: available, options: [{roomType: deluxe_double}], availabilityToken: "avt_sim_001"}
next: hospitality.quote-confirmation
```

## Acceptance test
- Fixture race (T02): khi PMS báo hết, skill không khẳng định còn phòng và đưa lại phương án từ PMS.
- Ngày đi <= ngày đến bị chặn trước khi gọi tool.
- Mọi loại phòng trong câu trả lời có trong kết quả `pms.availability_search`.
- Lỗi tool không dẫn tới câu trả lời "còn phòng".
