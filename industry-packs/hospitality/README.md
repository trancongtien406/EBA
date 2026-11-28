# Hospitality Pack (EBA V0.1)

Gói ngành khách sạn/lưu trú. **Mô phỏng**: mọi công cụ là `mock`, dữ liệu là giả lập, `live_writes` bị khóa. Gói không thay thế PMS; giá, thuế, tồn phòng, trạng thái thanh toán luôn lấy từ công cụ, không từ LLM hay từ văn bản Skill.

## Nội dung
| Thư mục | Mục đích |
|---|---|
| `manifest.yaml` | Khai báo phụ thuộc Skill (id + range), vai trò, capability, tool, workflow, fixture, eval |
| `roles/` | Vai trò nghiệp vụ -> business agent -> capability; `profiles.md` gộp 8 vai trò thành 3 profile |
| `sop/` | Quy trình chuẩn: availability -> quote -> confirm -> create -> verify; sửa; hủy; handoff; chứng từ thanh toán; opt-out |
| `policies/` | Ghi đè chính sách của gói (chỉ siết chặt), handoff triggers |
| `knowledge/` | Mẫu giọng thương hiệu, FAQ, mô tả loại phòng (KHÔNG có giá) - dữ liệu giả lập |
| `../../workflows/` | Workflow A/B/C (`hospitality.marketing-revenue`, `hospitality.reception-booking`, `hospitality.manager-daily`) |

## Chạy
V0.1-V0.4 chạy tương tác (người mở IDE/host, chọn workspace `businesses/hotel-001`, yêu cầu tác vụ). Không có trực inbox 24/7, webhook hay lịch đăng bài.

## Mặc định an toàn
`auto_publish=false`, `auto_refund=false`, `verify_price=true`, `require_booking_confirmation=true`, `live_writes=false`.
Thông tin riêng của từng khách sạn nằm ở workspace (`businesses/<id>/`), không nằm trong pack.
