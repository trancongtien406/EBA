# Agent profiles gộp (spa/salon/nail)

| Profile | Vai trò gộp | Mục đích | Workflow chính |
|---|---|---|---|
| `guest-facing` | reception + booking + sales | Tiếp khách, tư vấn, đặt/hủy lịch, gợi ý gói | `spa.appointment-booking` |
| `growth` | loyalty + marketing | Nhắc lịch, ưu đãi theo consent, nội dung | `spa.reminder-offers` |
| `management` | manager + supervisor | Duyệt ngoại lệ, kiểm chứng | cả hai |

Gộp chỉ là cách đóng gói ngữ cảnh: mỗi bước workflow vẫn khai báo `actor` là business agent id cụ thể và allowlist của agent đó áp dụng.
