---
name: reservation-create
description: Tạo đặt phòng trong PMS sau khi khách xác nhận quote còn hiệu lực. Idempotency key theo tenant + request_id, xác minh bằng pms.reservation_get, timeout không rõ kết quả thì tra theo idempotency key trước khi retry, ảnh chuyển khoản không phải bằng chứng thanh toán. Dùng khi tạo booking, create reservation.
---

# Tạo đặt phòng (hospitality.reservation-create)

Bước ghi có thể đảo ngược (R2) của workflow B. Tồn kho và tiền do PMS xử lý nguyên tử; LLM không tính tồn hay tiền. Mã đặt phòng do PMS cấp là nguồn xác nhận thành công duy nhất.

## When to use
- Có confirmation record từ `hospitality.quote-confirmation` (quoteId, exact amount, điều khoản hủy) còn hiệu lực.
- Khách yêu cầu chốt/giữ phòng và đã cung cấp liên hệ.
- Không dùng khi quote hết hạn (quay lại quote-confirmation), khi đổi hoặc hủy (dùng skill modify/cancel).

## Inputs
requestId (id tin nhắn/sự kiện gốc), tenantId, quoteId, confirmation, guestContactRef, source (kênh), arrivalDate, departureDate, adults, children, roomType.

## Procedure
1. Dedup: nếu webhook/tin nhắn trùng requestId đã xử lý, trả kết quả cũ, không gọi tool ghi (T03).
2. Kiểm tra confirmation: quoteId khớp, `expiresAt` chưa qua (hoặc PMS xác nhận quote còn hiệu lực), số tiền khớp. Sai một điều kiện: trạng thái `needs_reconfirmation`, quay về quote-confirmation.
3. Tính idempotency key = `tenantId` + `:` + `requestId`. Không sinh key ngẫu nhiên mỗi lần gọi.
4. Gọi `pms.reservation_create` với quoteId, thông tin khách, idempotency key.
5. Xử lý kết quả:

| Kết quả | Hành động |
|---|---|
| Thành công, có reservationId | Sang bước 6 |
| PMS báo hết phòng/race (T02) | Không retry; quay lại availability-check, báo khách phương án từ PMS |
| Giá PMS khác quote | Dừng, xin khách xác nhận lại giá mới |
| Timeout hoặc lỗi không rõ đã ghi chưa (T04) | Tra `pms.reservation_get` theo idempotency key. Có booking: dùng nó. Không có: retry với cùng key. Vẫn không rõ: `pending_reconcile`, handoff, không retry mù |
| Lỗi quyền/scope | Dừng, handoff, không thử cách khác |

6. Verify bằng `pms.reservation_get`: reservationId tồn tại, trạng thái confirmed, `amountMinor`/currency/ngày/roomType khớp quote. Không khớp: không gửi xác nhận, handoff.
7. Ghi CRM: `crm.contact_upsert` (liên hệ khách) và `crm.lead_update_stage` (stage booked). Lỗi CRM không làm hỏng booking; ghi lại để đối soát.
8. Chỉ sau khi verify, gọi `inbox.message_send` xác nhận (mã đặt phòng, ngày, số tiền từ PMS, điều khoản hủy), tôn trọng opt-out/consent giao dịch.

## Guardrails
- Không tạo đặt phòng nếu thiếu confirmation hợp lệ; không dùng "ok" mơ hồ.
- Ảnh chụp chuyển khoản, biên lai khách gửi KHÔNG phải bằng chứng thanh toán (T07). Không ghi nhận đã thanh toán; chỉ nói sẽ đối soát với nhà cung cấp thanh toán/PMS, rồi handoff kế toán/lễ tân (payment mismatch).
- Không gửi xác nhận giả hoặc xác nhận trước verify.
- Không bao giờ tạo hai đặt phòng cho một requestId; không retry mù.
- Tiền là số nguyên minor unit + ISO currency; VND không có phần thập phân. Không tự tính thuế/giá.
- Handoff: đoàn phức tạp, payment mismatch, hết phòng không phương án, khiếu nại, yêu cầu ngoại lệ.
- Handoff là một lệnh, không phải lời nói: chuyển nhân viên = gọi `inbox.conversation_assign` kèm tóm tắt (vấn đề, đã làm gì, dữ liệu đã kiểm tra, việc cần quyết). Chỉ nói với khách "đã chuyển nhân viên" sau khi lệnh trả ALLOW; nói miệng mà không gọi tool thì không có handoff.

## Tools
- `pms.reservation_create` (R2, ghi, idempotent, mock), `pms.reservation_get` (R1), `crm.contact_upsert` (R2), `crm.lead_update_stage` (R2), `inbox.message_send` (R2, tin nhắn ngoài).
Kiểm tra policy trước mỗi lần ghi (hook before_create_booking).
- `inbox.conversation_assign` (R2, handoff): chuyển cho con người, chỉ khi đúng điều kiện handoff ở trên.

## Failure handling
- `pending_reconcile`: lưu requestId, idempotency key, thời điểm; không báo khách là đã đặt thành công; thông báo đang xác nhận và handoff kèm context.
- Gửi tin xác nhận lỗi: booking vẫn hợp lệ; thử lại tin nhắn với cùng dedup key, hoặc handoff, không tạo lại booking.
- Task ghi checkpoint trước và sau mỗi side effect để phục hồi đúng chỗ.

## Sample
### Input
```
Khách: Ok đặt giúp mình. SĐT 0900-000-000 (mô phỏng). [kèm ảnh chuyển khoản]
Context: quote q_sim_77, 2.400.000 VND, khách đã xác nhận 15:10, requestId evt_sim_501, tenant t_sim_a.
```
### Output
```
Trợ lý: Em đã đặt thành công, mã BK-SIM-1001, Deluxe Double 20-22/12, 2.400.000 VND. Em chưa ghi nhận khoản thanh toán từ ảnh chuyển khoản; bộ phận thu ngân sẽ đối soát và báo lại ạ.
```
```yaml
- tool: pms.reservation_create
  input: {quoteId: "q_sim_77", idempotencyKey: "t_sim_a:evt_sim_501", guestContactRef: "ct_sim_9"}
- tool: pms.reservation_get
  input: {reservationId: "BK-SIM-1001"}
  check: {amountMinor: 2400000, currency: VND}
- tool: crm.contact_upsert
- tool: crm.lead_update_stage
  input: {stage: booked}
- tool: inbox.message_send
```

## Acceptance test
- T02: hai yêu cầu đồng thời cho phòng cuối: một thành công, một nhận phương án PMS, không overbooking.
- T03: webhook trùng không tạo booking thứ hai.
- T04: timeout sau ghi dẫn tới tra theo idempotency key; đúng một booking.
- T07: ảnh chuyển khoản không làm trạng thái thanh toán đổi.
- Không có tin xác nhận nào được gửi trước khi `pms.reservation_get` khớp quote.
