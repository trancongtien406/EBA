# SOP 06 - Từ chối nhận tin (opt-out)

1. Nhận diện: "dừng", "STOP", "không nhận tin nữa", "unsubscribe"...
2. Ghi opt-out vào CRM (`crm.contact_upsert`, consent=opted_out) ngay.
3. Xác nhận một lần duy nhất; không gửi thêm tin marketing/follow-up.
4. Tin giao dịch cho booking đang hiệu lực (xác nhận, thay đổi) vẫn được gửi nếu chính sách cho phép; không dùng cho quảng bá.
5. Mọi bước gửi tin kiểm tra consent trước (`before_send_message`).
