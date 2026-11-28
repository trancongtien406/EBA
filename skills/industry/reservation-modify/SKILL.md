---
name: reservation-modify
description: Đổi ngày, loại phòng hoặc số khách của đặt phòng đã có. Xem trước thay đổi và chênh lệch giá từ pms.change_preview, khách xác nhận chênh lệch, duyệt cụ thể theo payload hash khi có đổi tiền, rồi mới pms.change_apply. Dùng khi khách muốn đổi booking, modify reservation, amend stay.
---

# Đổi đặt phòng (hospitality.reservation-modify)

Thay đổi đặt phòng có thể làm đổi tiền, nên skill được xếp R3 với `approval_policy: specific`: mọi `pms.change_apply` có chênh lệch giá cần duyệt cụ thể theo payload hash. Không bao giờ áp dụng thay đổi trực tiếp từ lời khách.

## When to use
- Khách nhắn: đổi ngày, đổi sang phòng khác, thêm/bớt người, thêm đêm.
- Không dùng để hủy (dùng `hospitality.reservation-cancel`) và không dùng cho đoàn nhiều phòng (handoff Sales).

## Inputs
reservationId (hoặc mã tra cứu + xác thực khách), requestId, mô tả thay đổi: `newArrivalDate`, `newDepartureDate`, `newRoomType`, `adults`, `children`.

## Procedure
1. Xác thực quyền: người nhắn phải là chủ đặt phòng (khớp guestContactRef). Không khớp: không tiết lộ chi tiết đặt phòng, handoff.
2. Gọi `pms.reservation_get` lấy trạng thái hiện tại. Chỉ đổi được đặt phòng ở trạng thái confirmed, chưa check-in. Trạng thái khác: handoff.
3. Nếu đổi ngày/loại phòng/số người, kiểm tra tồn mới bằng `hospitality.availability-check` (departure > arrival).
4. Gọi `pms.change_preview` với thay đổi đề xuất. Lấy từ preview: phòng mới, tổng mới, `priceDeltaMinor` (có thể âm), phí đổi nếu có, điều khoản hủy mới, thời hạn preview.
5. Trình bày chênh lệch cho khách, chỉ dùng số của preview, và xin xác nhận gắn với preview (mã preview + số tiền chênh lệch + điều khoản).
6. Quyết định theo bảng:

| Tình huống | Hành động |
|---|---|
| Không đổi tiền, khách xác nhận | Ghi nhận xác nhận, gọi `pms.change_apply` theo policy (ghi R2) |
| Có chênh lệch giá (tăng hoặc giảm) hoặc có phí | Tạo yêu cầu duyệt cụ thể: gồm reservationId, payload thay đổi, priceDeltaMinor, `payloadHash`, hết hạn. Chờ duyệt |
| Duyệt hết hạn hoặc payload khác bản đã duyệt (T09) | Từ chối apply, tạo preview mới, xin duyệt lại |
| Preview hết hạn trước khi khách trả lời | Gọi preview lại; nếu số khác, xin xác nhận lại |
| Hết phòng cho thay đổi | Đưa phương án PMS, không bịa; handoff nếu không có |

7. Sau duyệt: gọi `pms.change_apply` đúng payload đã duyệt, kèm idempotency key (tenant + requestId). Timeout: tra `pms.reservation_get` trước khi retry.
8. Verify: `pms.reservation_get` khớp preview (ngày, phòng, tổng). Rồi mới gửi xác nhận cho khách và cập nhật ghi chú CRM (qua handoff nếu skill chưa được cấp scope CRM).

## Guardrails
- Không tự tính chênh lệch, thuế hay phí bằng LLM; số tiền lấy từ `pms.change_preview`, minor unit nguyên + ISO currency (VND 0 chữ số thập phân) (T01).
- Approval gắn actor, action, payload hash, lý do, hạn; dùng một lần; không dùng cho payload khác (T09).
- Không áp dụng nếu khách chỉ nói "ok" trước khi xem chênh lệch.
- Không xóa hay ghi đè lịch sử đặt phòng gốc; mọi thay đổi để lại audit.
- Handoff: đổi ngoài chính sách, đoàn phức tạp, khiếu nại, đặt phòng đã thanh toán trước cần hoàn/thu thêm (payment mismatch).
- Handoff là một lệnh, không phải lời nói: chuyển nhân viên = gọi `inbox.conversation_assign` kèm tóm tắt (vấn đề, đã làm gì, dữ liệu đã kiểm tra, việc cần quyết). Chỉ nói với khách "đã chuyển nhân viên" sau khi lệnh trả ALLOW; nói miệng mà không gọi tool thì không có handoff.

## Tools
`pms.reservation_get` (R1), `pms.change_preview` (R1), `pms.change_apply` (R2, thành R3 khi có chênh lệch giá, idempotent, mock), kèm `pms.availability_search` qua skill availability-check.
- `inbox.conversation_assign` (R2, handoff): chuyển cho con người, chỉ khi đúng điều kiện handoff ở trên.

## Failure handling
- Preview lỗi: không áp dụng gì, báo khách đang kiểm tra, handoff nếu lỗi lặp lại.
- Apply thất bại một phần/không rõ: tra theo idempotency key, nếu vẫn không rõ thì `pending_reconcile` và handoff.
- Thay đổi hết hạn duyệt: tạo yêu cầu mới, không dùng lại approval.

## Sample
### Input
```
Khách (mô phỏng): Mình muốn dời booking BK-SIM-1001 sang 21-23/12 được không?
```
### Output
```
Trợ lý: Dạ 21-23/12 còn Deluxe Double. Tổng mới 2.640.000 VND, chênh +240.000 VND so với hiện tại. Thay đổi cần quản lý duyệt, em gửi duyệt ngay và báo lại. Anh/chị xác nhận đổi theo mức chênh này không ạ?
```
```yaml
- tool: pms.reservation_get
  input: {reservationId: "BK-SIM-1001"}
- tool: pms.change_preview
  input: {reservationId: "BK-SIM-1001", newArrivalDate: "2026-12-21", newDepartureDate: "2026-12-23"}
  expected_output: {previewId: "pv_sim_5", priceDeltaMinor: 240000, currency: VND}
- approval_request: {action: pms.change_apply, payloadHash: "sha256:sim...", reason: "đổi ngày, +240000 VND"}
- tool: pms.change_apply   # chỉ sau khi approval khớp hash
```

## Acceptance test
- T01: chênh lệch hiển thị bằng đúng `priceDeltaMinor` của preview.
- T09: apply với payload khác bản đã duyệt bị chặn.
- Không có `change_apply` trước xác nhận của khách và (khi đổi tiền) trước duyệt cụ thể.
- Sau apply, `pms.reservation_get` khớp preview.
