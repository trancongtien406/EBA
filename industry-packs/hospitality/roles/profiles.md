# Agent profiles gộp (3 profile, không cần 8 tiến trình)

| Profile | Vai trò gộp | Mục đích | Workflow chính |
|---|---|---|---|
| `guest-facing` | reception + booking + sales | Tiếp khách, tư vấn, báo giá, đặt/sửa/hủy | B (`hospitality.reception-booking`) |
| `growth` | research + marketing + loyalty | Nghiên cứu, nội dung, chăm sóc/giữ chân | A (`hospitality.marketing-revenue`) |
| `management` | manager + supervisor | Báo cáo ngày, kiểm chứng, cảnh báo | C (`hospitality.manager-daily`) |

Gộp chỉ là cách đóng gói ngữ cảnh: mỗi bước workflow vẫn khai báo `actor` là business agent id cụ thể và tool allowlist của agent đó áp dụng. Một profile không được nâng quyền vượt tập quyền của vai trò thành viên.
