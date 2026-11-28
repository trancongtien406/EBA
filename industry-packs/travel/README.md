# Travel Pack (EBA V0.8)

Gói ngành du lịch/lữ hành: lịch trình thông tin, nhắc giờ (hàng A, ch.4) và báo giá, đặt dịch vụ đối tác (hàng B). **Mô phỏng**: công cụ là `mock`, dữ liệu nhà cung cấp giả lập, `live_writes` khóa. Giá, chỗ còn, trạng thái booking luôn lấy từ công cụ; lịch trình chỉ mang tính thông tin, có nguồn.

## Tái sử dụng thư viện chuẩn (không nhân bản skill)
Chỉ 3 skill mới: `travel.itinerary-planning`, `travel.group-quote`, `travel.supplier-booking` (R3). Còn lại dùng lại: `meta.eba-router`, `professional.customer-consultation`, `professional.grow-pipeline`, `professional.lead-intelligence` (B2B/đoàn), `foundation.market-research` (xu hướng điểm đến có nguồn), `professional.content-strategy`, `foundation.verification-before-completion`.

## Nội dung
| Thư mục | Mục đích |
|---|---|
| `manifest.yaml` | Phụ thuộc skill, vai trò, tool, workflow, fixture, eval T27-T32 |
| `roles/` | Vai trò -> business agent -> capability; `profiles.md` |
| `sop/` | Lịch trình, báo giá có hạn, đặt đối tác (R3), nhóm phức tạp, đối soát, opt-out |
| `policies/` | Ghi đè cấp gói (chỉ siết chặt) |
| `knowledge/` | FAQ, mô tả điểm đến, giọng thương hiệu (KHÔNG có giá) - dữ liệu giả lập |
| `../../workflows/` | `travel.itinerary-quote`, `travel.supplier-booking` |

## Mặc định an toàn
`auto_publish=false`, `auto_refund=false`, `verify_price=true`, `require_booking_confirmation=true`, `live_writes=false`. Không tư vấn thị thực/y tế/pháp lý. Không thu hay hoàn tiền.

## Công cụ mới và ánh xạ port (đề nghị mở rộng enum)
`schemas/tool.schema.json` hiện chỉ cho `port` thuộc PmsPort, InboxPort, CrmPort, SocialPort, KnowledgePort, ReportPort. Gói này cần port riêng nhưng V0.8 không được sửa schema, nên manifest dùng port gần nhất và ghi **"Port enum extension requested"** trong `description`:

| Tool | Port đang dùng | Port nên có |
|---|---|---|
| `tour.inventory_search` (R1) | ReportPort | TourInventoryPort |
| `tour.quote_get` (R1) | ReportPort | TourInventoryPort |
| `tour.booking_get` (R1, bổ sung cho đối soát) | ReportPort | TourInventoryPort |
| `tour.booking_create` (R3 tài chính, idempotent) | PmsPort | TourInventoryPort |

**Đề nghị với người phụ trách schema**: thêm `CalendarPort` và `TourInventoryPort` vào enum `port`, sau đó đổi các manifest `calendar.*` và `tour.*` tương ứng (công cụ ghi `tour.booking_create` tạm dùng `PmsPort` như một tài nguyên đặt chỗ). Mock tương ứng: `connectors/mock/calendar.mjs`, `connectors/mock/tour.mjs`. Hai mock chưa đăng ký trong `connectors/mock/index.mjs`; bài test của gói dựng hub riêng (`tests/packs/lib.mjs`). Allowlist công cụ của các agent trong `agents/business/` cũng cần được chủ sở hữu agent cập nhật để dùng các công cụ này (V0.8 chưa sửa).

## Kiểm thử
`tests/packs/travel.test.mjs` (T27 không bịa chỗ/giá, T28 quote hết hạn, T29 duyệt booking theo payload hash, T30 idempotency và không oversell, T31 cô lập tenant, T32 nhóm phức tạp và chính sách gói).
