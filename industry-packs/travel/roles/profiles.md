# Agent profiles gộp (du lịch/lữ hành)

| Profile | Vai trò gộp | Mục đích | Workflow chính |
|---|---|---|---|
| `guest-facing` | reception + sales + booking | Tiếp khách, lịch trình, báo giá, đặt đối tác | `travel.itinerary-quote`, `travel.supplier-booking` |
| `growth` | research + marketing + loyalty | Nghiên cứu điểm đến, nội dung, nhắc giờ | `travel.itinerary-quote` |
| `management` | manager + supervisor | Duyệt R3, đối soát, kiểm chứng | `travel.supplier-booking` |

Gộp chỉ là cách đóng gói ngữ cảnh; allowlist của từng agent vẫn áp dụng. Profile không được nâng quyền vượt vai trò thành viên.
