# SOP 03 - Hủy đặt phòng

1. Xác minh chủ booking; `pms.reservation_get` để đọc điều khoản.
2. `pms.cancel_preview`: phí hủy/hoàn tiền do PMS tính. Không tự tính.
3. Nói rõ cho khách hậu quả (phí, hoàn tiền nếu có) và xin xác nhận.
4. `pms.cancel_apply` - nếu có phí hoặc hoàn tiền: R3, cần duyệt cụ thể của owner trên đúng payload (hash). Không tự hoàn tiền (`auto_refund=false`); hoàn tiền thực hiện ngoài EBA bởi người có quyền.
5. Hủy ngoài chính sách (quá hạn miễn phí, đặt cọc không hoàn) -> handoff.
6. Verify trạng thái "cancelled" qua `pms.reservation_get`. Audit được giữ nguyên, không xóa.
