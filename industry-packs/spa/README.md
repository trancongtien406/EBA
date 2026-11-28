# Spa/Salon/Nail Pack (EBA V0.8)

Gói ngành spa/salon/nail: đặt lịch, nhắc lịch, FAQ (hàng A, ch.4) và gợi ý gói theo nhu cầu/ưu đãi (hàng B). **Mô phỏng**: công cụ là `mock`, dữ liệu giả lập, `live_writes` khóa. Gói không thay thế phần mềm lịch; giá, giờ trống, nhân viên, phòng luôn lấy từ công cụ.

## Tái sử dụng thư viện chuẩn (không nhân bản skill)
Chỉ 4 skill mới, vì logic ngành khác thật sự: `spa.service-consultation`, `spa.appointment-booking` (nhân viên + phòng + thời lượng + buffer + cửa sổ hủy), `spa.appointment-reminder`, `spa.package-recommendation`. Phần còn lại dùng lại: `meta.eba-router` (định tuyến), `professional.customer-consultation` (tư vấn chung, handoff), `professional.grow-pipeline` (lead/follow-up), `professional.content-strategy` (kế hoạch nội dung ưu đãi), `foundation.verification-before-completion` (kiểm chứng). Không dùng skill `hospitality.*`.

## Nội dung
| Thư mục | Mục đích |
|---|---|
| `manifest.yaml` | Phụ thuộc skill, vai trò, tool, workflow, fixture, eval T21-T26 |
| `roles/` | Vai trò -> business agent -> capability; `profiles.md` |
| `sop/` | Đặt lịch, dời/hủy, nhắc lịch, gói/ưu đãi, ngoài phạm vi y tế, handoff |
| `policies/` | Ghi đè cấp gói (chỉ siết chặt) |
| `knowledge/` | FAQ, mô tả dịch vụ, giọng thương hiệu (KHÔNG có giá) - dữ liệu giả lập |
| `../../workflows/` | `spa.appointment-booking`, `spa.reminder-offers` |

## Mặc định an toàn
`auto_publish=false`, `auto_refund=false`, `verify_price=true`, `require_booking_confirmation=true`, `live_writes=false`. Không chẩn đoán/tư vấn y tế. Thông tin riêng của từng cơ sở nằm ở workspace (`businesses/<id>/`).

## Công cụ mới và ánh xạ port (đề nghị mở rộng enum)
`schemas/tool.schema.json` hiện chỉ cho `port` thuộc PmsPort, InboxPort, CrmPort, SocialPort, KnowledgePort, ReportPort. Gói này cần port riêng nhưng V0.8 không được sửa schema, nên manifest dùng port gần nhất và ghi **"Port enum extension requested"** trong `description`:

| Tool | Port đang dùng | Port nên có |
|---|---|---|
| `calendar.slot_search` (R1) | PmsPort | CalendarPort |
| `calendar.appointment_list` (R1, bổ sung cho nhắc lịch/xác minh) | PmsPort | CalendarPort |
| `calendar.appointment_create` (R2, idempotent) | PmsPort | CalendarPort |
| `calendar.appointment_cancel` (R2, idempotent) | PmsPort | CalendarPort |

**Đề nghị với người phụ trách schema**: thêm `CalendarPort` và `TourInventoryPort` vào enum `port`, sau đó đổi các manifest `calendar.*` và `tour.*` tương ứng (công cụ ghi `tour.booking_create` tạm dùng `PmsPort` như một tài nguyên đặt chỗ). Mock tương ứng: `connectors/mock/calendar.mjs`, `connectors/mock/tour.mjs`. Hai mock chưa đăng ký trong `connectors/mock/index.mjs`; bài test của gói dựng hub riêng (`tests/packs/lib.mjs`). Allowlist công cụ của các agent trong `agents/business/` cũng cần được chủ sở hữu agent cập nhật để dùng các công cụ này (V0.8 chưa sửa).

Ghi chú: enum `purpose` của `inbox.message_send` chưa có `reminder`; nhắc lịch dùng `followup` (bị kiểm tra consent/opt-out), tin xác nhận dùng `transactional`. Đề nghị bổ sung `reminder` vào enum.

## Kiểm thử
`tests/packs/spa.test.mjs` (T21 double booking, T22 nhắc lịch và opt-out, T23 idempotency/hủy, T24 giá không bịa, T25 cô lập tenant, T26 y tế và chính sách gói).
