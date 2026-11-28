---
name: travel-group-quote
description: "Báo giá tour/dịch vụ du lịch cho khách lẻ và nhóm nhỏ từ dữ liệu nhà cung cấp qua tour.quote_get - báo giá có hạn, nêu điều khoản, xin khách xác nhận lại khi quote hết hạn hoặc giá đổi; nhóm lớn/phức tạp bắt buộc chuyển người lập tour. Không bịa giá, không tự giảm giá. Dùng khi khách xin báo giá, giá đoàn, so sánh khởi hành. Keywords: group quote, supplier price, quote expiry, complex group handoff."
---

# Báo giá nhóm từ dữ liệu nhà cung cấp (travel.group-quote)

Kỹ năng riêng của ngành du lịch cho Sales (hàng B của ch.4). Báo giá là đọc (R1) nhưng gửi tin cho khách là R2. Giá chỉ đến từ nhà cung cấp qua công cụ; mọi báo giá có hạn.

## When to use
- Khách đã chọn tour và khởi hành, xin báo giá cho số người cụ thể.
- Cần báo lại sau khi quote cũ hết hạn hoặc nhà cung cấp đổi giá.
- Không dùng cho: lịch trình thông tin (travel.itinerary-planning), tạo booking với đối tác (travel.supplier-booking, R3), đàm phán chiết khấu (chuyển người).

## Inputs
productId, departureId, adults, children, ngày khởi hành, yêu cầu đặc biệt, customerRef, locale.

## Procedure
1. Xác nhận đủ: productId, departureId, số người lớn/trẻ em. Thiếu thì hỏi; không đoán.
2. Kiểm tra quy mô: nhóm lớn hơn giới hạn tự động (cơ sở đặt, mô phỏng mặc định 15 người) hoặc có yêu cầu đặc biệt (xe riêng, tách đoàn, thêm điểm, ngày linh hoạt): không báo giá; `inbox.conversation_assign` kèm tóm tắt để người lập tour xử lý.
3. Gọi `tour.inventory_search` để biết còn chỗ ở khởi hành đó; hết chỗ thì nêu khởi hành khác do công cụ trả về.
4. Gọi `tour.quote_get`. Ghi nhận `quoteId`, `totalMinor`, `currency`, `expiresAt`, `availabilityToken`, `sourceRef`, `terms`. Không tự cộng, nhân, làm tròn hay giảm giá.
5. Gửi khách (qua `inbox.message_send`, purpose service) tóm tắt: tour, ngày, số người, tổng tiền đúng bằng `totalMinor`, điều khoản hủy/đổi trong `terms`, và hạn hiệu lực của báo giá đến `expiresAt` (hiển thị giờ địa phương).
6. Nêu rõ: báo giá chưa phải xác nhận đặt chỗ; chỗ chỉ được giữ khi booking được duyệt và nhà cung cấp xác nhận.
7. Khách muốn tiếp tục: ghi nhận xác nhận gắn `quoteId` + tổng tiền, rồi chuyển travel.supplier-booking. Xác nhận mơ hồ ("ok", "để xem") chưa đủ.
8. Quote hết hạn hoặc `PRICE_CHANGED`: lấy quote mới, báo khách số tiền mới và xin xác nhận lại; không dùng xác nhận cũ.
9. Ghi lead bằng `crm.lead_create`/`professional.grow-pipeline` nếu khách để lại liên hệ.

Bảng phân luồng theo quy mô và yêu cầu:

| Tình huống | Luồng | Người xử lý |
|---|---|---|
| Nhóm tới ngưỡng tự động, yêu cầu chuẩn | `tour.quote_get` rồi gửi báo giá có hạn | Sales (agent) |
| Nhóm vượt ngưỡng hoặc tách/ghép đoàn | Không báo giá tự động, handoff | Người lập tour |
| Xin giảm giá, giá đặc biệt | Không hứa, handoff | Người có thẩm quyền |
| Quote hết hạn hoặc giá đổi | Quote mới, xác nhận lại | Sales (agent) |

## Guardrails
- Số tiền gửi khách phải bằng `totalMinor` của quote còn hạn; không bao giờ lấy giá từ trí nhớ, từ lần báo trước hoặc từ văn bản skill.
- Không tự đặt chiết khấu, giá đặc biệt hoặc phụ thu; ngoại lệ chuyển người có thẩm quyền.
- Nhóm phức tạp bắt buộc có người: công cụ cũng từ chối (`COMPLEX_GROUP_REQUIRES_HUMAN`), không tìm cách lách bằng cách chia nhóm.
- Không nêu "còn ít chỗ" nếu công cụ không nói.
- Không gửi báo giá cho người không có consent liên hệ cho mục đích đó; opt-out thắng.
- Tiền tệ và số tiền hiển thị theo `currency` trong quote.

## Tools
`tour.inventory_search` (R1), `tour.quote_get` (R1), `inbox.message_send` (R2), `inbox.conversation_assign` (R2, handoff), `crm.lead_create` (R2).

## Failure handling
- `SOLD_OUT`: không báo giá; đề xuất khởi hành khác từ tra cứu.
- `COMPLEX_GROUP_REQUIRES_HUMAN`: handoff với số người, ngày, yêu cầu đặc biệt.
- `DEPARTURE_CLOSED`/`PRODUCT_NOT_FOUND`: thông báo không còn nhận, không đoán thay thế.
- `PROVIDER_UNAVAILABLE`: thử lại có giới hạn, rồi báo nhân viên sẽ gửi báo giá sau.
- Opt-out khi gửi: dừng, không dùng kênh khác để lách.

## Sample
### Input
```
Khách (mô phỏng): Báo giá tour Đà Lạt khởi hành 20/12 cho 2 người lớn 1 trẻ em.
```
### Output
```
Trợ lý: Báo giá (mô phỏng) quote TQ-A-0001: tour Đà Lạt 3N2Đ, khởi hành 20/12, 2 người lớn + 1 trẻ em, tổng 6.800.000 đ. Điều khoản hủy/đổi theo nhà cung cấp. Báo giá còn hiệu lực đến 10:30 hôm nay; chưa phải xác nhận đặt chỗ. Chị xác nhận "đồng ý quote TQ-A-0001, 6.800.000 đ" nếu muốn em lập đề nghị đặt chỗ nhé.
```
```yaml
- tool: tour.inventory_search
  input: {destination: da-lat, fromDate: "2026-12-20", toDate: "2026-12-20", adults: 2, children: 1}
- tool: tour.quote_get
  input: {productId: PRD-DL3N, departureId: DEP-DL-1220, adults: 2, children: 1}
- tool: inbox.message_send
  input: {purpose: service, requestId: "req-qt-0001"}
```

## Acceptance test
- Số tiền trong tin gửi khách bằng `totalMinor`; không có giá nào không từ công cụ.
- Quote hết hạn buộc lấy quote mới và xác nhận lại trước khi đặt.
- Nhóm vượt giới hạn hoặc có yêu cầu đặc biệt được chuyển người, không có báo giá tự động.
- Báo giá nêu hạn hiệu lực và nói rõ chưa phải đặt chỗ.
