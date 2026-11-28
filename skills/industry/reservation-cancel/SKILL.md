---
name: reservation-cancel
description: Hủy đặt phòng an toàn. Xem trước phí hủy và hoàn tiền bằng pms.cancel_preview, duyệt cụ thể theo payload hash trước pms.cancel_apply, giữ nguyên audit, không tự động hoàn tiền. Dùng khi khách hoặc nhân viên muốn hủy booking, cancel reservation, cancellation fee, refund.
---

# Hủy đặt phòng (hospitality.reservation-cancel)

Hủy là thao tác nghiệp vụ có quyền (R3, `approval_policy: specific`), không phải xóa dữ liệu. Phí hủy và hoàn tiền ảnh hưởng tài chính nên luôn cần duyệt cụ thể trước khi áp dụng.

## When to use
- Khách nhắn hủy đặt phòng, hoặc nhân viên yêu cầu hủy thay khách.
- Khách hỏi "hủy thì mất bao nhiêu": chỉ chạy preview, không apply.
- Không dùng cho đổi ngày (dùng `hospitality.reservation-modify`).

## Inputs
reservationId, requestId, lý do hủy, người yêu cầu (khách/nhân viên), xác nhận ý định hủy của khách.

## Procedure
1. Xác thực người yêu cầu là chủ đặt phòng hoặc nhân viên được phân quyền. Không khớp: không tiết lộ chi tiết, handoff.
2. `pms.reservation_get`: lấy trạng thái. Đã hủy trước đó: trả kết quả cũ (idempotent), không chạy lại. Đã check-in/no-show: handoff.
3. `pms.cancel_preview`: lấy `feeMinor`, `refundMinor`, currency, điều khoản áp dụng, hạn preview.
4. Trình bày cho khách bằng số của preview; hỏi xác nhận rõ: "Hủy mã BK-... , phí hủy X, hoàn Y theo chính sách; anh/chị xác nhận hủy?".
5. Phân nhánh:

| Tình huống | Hành động |
|---|---|
| Khách chỉ hỏi phí | Trả lời từ preview, không apply |
| Hủy trong chính sách, phí 0, không hoàn tiền | Vẫn cần xác nhận khách; apply theo policy do rules agent định nghĩa |
| Có phí hoặc có hoàn tiền | Tạo yêu cầu duyệt cụ thể: reservationId, feeMinor, refundMinor, `payloadHash`, hạn, lý do. Chờ duyệt |
| Hủy ngoài chính sách (hết hạn miễn phí, khách xin miễn phí) | Không tự miễn phí; handoff quản lý với context đầy đủ |
| Khách khiếu nại đòi hoàn tiền | Handoff, không hứa hoàn |
| Duyệt hết hạn hoặc payload đổi (T08) | Từ chối apply, preview lại, xin duyệt lại |

6. Sau duyệt: `pms.cancel_apply` với đúng payload, idempotency key tenant + requestId. Timeout: tra `pms.reservation_get` trước khi retry; không apply hai lần (T19).
7. Verify trạng thái cancelled bằng `pms.reservation_get`, rồi mới báo khách. Mọi bản ghi audit (tạo, preview, duyệt, hủy) vẫn còn.

## Guardrails
- Hoàn tiền không tự động: skill chỉ ghi nhận số hoàn dự kiến từ PMS và chuyển bộ phận thu ngân xử lý qua kênh thanh toán chính thức; không nói "đã hoàn" khi chưa có chứng từ từ nhà cung cấp thanh toán (T08).
- Phí/hoàn do PMS tính; không dùng LLM tính, không áp thuế nước ngoài; số tiền là minor unit nguyên + ISO currency, VND không có phần thập phân.
- Không xóa, sửa, che audit; retry không được làm mất audit (T19).
- Approval chứa actor, action, payload hash, lý do, hạn; dùng một lần, không dùng cho payload khác.
- Không gợi ý khách chuyển khoản/ảnh chuyển khoản như bằng chứng hoàn tiền.
- Handoff: hủy ngoài chính sách, khiếu nại, payment mismatch, đoàn phức tạp, bên thứ ba yêu cầu hủy.
- Handoff là một lệnh, không phải lời nói: chuyển nhân viên = gọi `inbox.conversation_assign` kèm tóm tắt (vấn đề, đã làm gì, dữ liệu đã kiểm tra, việc cần quyết). Chỉ nói với khách "đã chuyển nhân viên" sau khi lệnh trả ALLOW; nói miệng mà không gọi tool thì không có handoff.

## Tools
`pms.reservation_get` (R1), `pms.cancel_preview` (R1), `pms.cancel_apply` (R3 khi có phí/hoàn tiền, idempotent, mock).
- `inbox.conversation_assign` (R2, handoff): chuyển cho con người, chỉ khi đúng điều kiện handoff ở trên.

## Failure handling
- Preview lỗi: không apply, báo khách đang kiểm tra, handoff nếu lặp lại.
- Apply timeout/không rõ: tra theo idempotency key; vẫn không rõ thì `pending_reconcile`, handoff.
- Từ chối duyệt: giữ đặt phòng nguyên trạng, thông báo khách nhân viên sẽ liên hệ.
- Phát hiện đặt phòng đã hủy: không báo lỗi, trả trạng thái hiện tại.

## Sample
### Input
```
Khách (mô phỏng): Hủy giúp mình booking BK-SIM-1001, mình bận đột xuất.
```
### Output
```
Trợ lý: Dạ theo chính sách, hủy lúc này mất phí 480.000 VND và hoàn 1.920.000 VND (về kênh thanh toán gốc, do thu ngân xử lý). Anh/chị xác nhận hủy không ạ? Sau khi xác nhận, em gửi quản lý duyệt rồi báo lại.
```
```yaml
- tool: pms.reservation_get
  input: {reservationId: "BK-SIM-1001"}
- tool: pms.cancel_preview
  input: {reservationId: "BK-SIM-1001"}
  expected_output: {feeMinor: 480000, refundMinor: 1920000, currency: VND}
- approval_request: {action: pms.cancel_apply, payloadHash: "sha256:sim...", reason: "khách hủy, phí 480000 VND"}
- tool: pms.cancel_apply   # chỉ sau approval khớp hash
- tool: pms.reservation_get  # verify cancelled
```

## Acceptance test
- T08: cancel có hoàn tiền không chạy khi chưa có approval; không có hoàn tiền tự động.
- T19: cancel rồi retry không tạo lần hủy thứ hai và audit đầy đủ.
- Preview-only không gọi `pms.cancel_apply`.
- Hủy ngoài chính sách tạo handoff chứ không tự miễn phí.
