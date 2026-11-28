---
name: churn-prevention
description: "Giảm khách rời bỏ (gói thành viên, gói dịch vụ định kỳ, thuê bao, khách quay lại): tín hiệu rủi ro, điểm sức khoẻ khách hàng, quy trình khi khách muốn dừng, khảo sát lý do, đề nghị giữ chân, nhắc thanh toán thất bại, soạn bản nháp tin chăm sóc/win-back. Tin gửi khách chỉ là nháp, cần chủ duyệt và tuân thủ từ chối nhận tin. Keywords: churn, retention, win-back, dunning, cancel flow, loyalty."
---

# churn-prevention

> Chuyển thể (adapted) từ `churn-prevention` của marketingskills (MIT); chuyển từ SaaS sang doanh nghiệp nhỏ có khách định kỳ ở Việt Nam. Xem `docs/adapted-sources/marketing-ecom.md`.

## When to use
- Phòng tập, spa theo liệu trình, trung tâm đào tạo, dịch vụ thuê bao, cửa hàng có khách mua lặp lại thấy khách bỏ dần, không gia hạn, không quay lại.
- Hỏi "vì sao khách dừng", "có nên giảm giá để giữ không", "nên cho tạm dừng gói không", "khách không thanh toán gia hạn thì làm gì".
- Chỉ phân tích và soạn nháp (R2 vì có tin gửi khách): không tự gửi, không giảm giá, không hoàn tiền.

## Inputs
- Loại hình và mô hình thu tiền (gói tháng, buổi lẻ, liệu trình), số liệu khách đang hoạt động/đã rời bỏ theo tháng (do chủ hoặc connector cung cấp).
- Lý do rời bỏ đã biết (ghi chú, hội thoại đã ẩn danh), dữ liệu sử dụng/đến cửa hàng gần đây.
- Trạng thái đồng ý/từ chối nhận tin của từng khách; chính sách đổi/trả/hoàn tiền hiện hành.
- Phương thức thanh toán (chuyển khoản VietQR, ví điện tử, thẻ) và tình trạng thanh toán lấy từ tool/hệ thống kế toán.

## Procedure
1. Phân loại: rời bỏ chủ động (khách quyết định dừng) và rời bỏ thụ động (thanh toán thất bại, quên gia hạn). Thụ động thường dễ cứu hơn; xử lý trước.
2. Tìm tín hiệu sớm: số lần đến giảm mạnh, bỏ lịch hẹn, ngừng phản hồi tin, hỏi về chính sách dừng/hoàn tiền, khiếu nại chưa giải quyết, sắp hết gói. Tín hiệu thiếu hoặc quá cũ thì coi là chưa biết, không tự coi là khoẻ.
3. Điểm sức khoẻ (0-100, tuỳ chọn): gộp các tín hiệu cùng thang điểm, trọng số do chủ định nghĩa; ghi rõ là minh hoạ cho đến khi kiểm chứng với kết quả thực tế. Phân nhóm: khoẻ / cần chú ý / rủi ro / nguy cấp, mỗi nhóm có hành động tương ứng (chăm sóc nhẹ → hỏi thăm → ưu đãi → gọi trực tiếp).
4. Quy trình khi khách muốn dừng: hỏi lý do bằng 1 câu (giá, ít dùng, chưa thấy kết quả, chuyển nơi khác, tạm không cần, trải nghiệm kém); đề nghị phù hợp với lý do: tạm dừng 1-3 tháng giữ nguyên quyền lợi, hạ gói cho vừa nhu cầu, gia hạn miễn phí vài buổi cho người "chưa dùng đủ", hỗ trợ cá nhân cho khách giá trị cao. Không ép, không giấu cách dừng.
5. Giảm giá chỉ là lựa chọn cuối: mức vừa phải, có thời hạn, nêu số tiền tiết kiệm bằng VND; tránh giảm quá sâu khiến khách quen đòi giảm mỗi lần; mọi mức giảm do chủ quyết định.
6. Rời bỏ thụ động: nhắc trước hạn, đa kênh (Zalo, email), liên kết thanh toán/VietQR trực tiếp, tin nhắc 3 mốc (ngày đến hạn, +3, +7) giọng thân thiện không đổ lỗi, có số hỗ trợ; trạng thái thanh toán lấy từ hệ thống, không tự suy đoán.
7. Soạn nháp (kèm kiểm tra đồng ý): tin hỏi thăm, tin đề nghị giữ chân, tin nhắc gia hạn, tin win-back sau 30/60 ngày (một giá trị mới mỗi lần, không dồn dập). Người đã từ chối hoặc thiếu đồng ý cho tin quảng cáo bị loại khỏi tin ưu đãi; tin nhắc thanh toán thuộc loại dịch vụ cần rà soát (xem `outreach-compliance-email`).
8. Đo: tỷ lệ rời bỏ theo tháng/theo nhóm khách, tỷ lệ giữ được sau đề nghị, tỷ lệ khôi phục thanh toán, giá trị doanh thu giữ lại; so sánh theo nhóm cùng thời điểm vào, không so tháng khác nhau.
9. Biến lý do rời bỏ thành cải thiện sản phẩm/dịch vụ; báo cáo ngắn cho chủ: 3 lý do hàng đầu, 3 hành động.
10. Dừng và hỏi lại khi: yêu cầu hoàn tiền/giảm giá/miễn phí (R3, do chủ quyết định), dùng chiêu níu kéo gây áp lực hoặc che giấu cách huỷ, hoặc liên hệ khách đã từ chối.

Mẫu đầu ra:
```
Phân loại: chủ động <n> | thụ động <n> | chưa rõ <n> (cần đối soát)
Nhóm rủi ro: khoẻ / cần chú ý / rủi ro / nguy cấp — tín hiệu dùng: <...>
Đề nghị theo lý do: <lý do> → <tạm dừng | hạ gói | hỗ trợ | ưu đãi (chủ quyết định)>
Nháp tin: <loại> (đã loại người từ chối: <n>) — CẦN CHỦ DUYỆT | Chỉ số theo dõi: <...>
```

## Guardrails
- Không ép khách ở lại, không làm khó việc huỷ, không đưa thông tin sai về chính sách hoàn tiền; luôn cho cách dừng rõ ràng.
- Không gửi tin cho người đã từ chối hay chưa đồng ý (với tin quảng cáo); không gửi hàng loạt tự động.
- Không tự quyết định giảm giá, hoàn tiền, gia hạn miễn phí, ghi nợ/xoá nợ: chuyển chủ/người có thẩm quyền (R3).
- Không bịa tỷ lệ cứu được, benchmark, điểm sức khoẻ; số liệu có nguồn và kỳ.
- Dữ liệu cá nhân của khách hạn chế ở mức cần thiết, không đưa vào báo cáo chia sẻ rộng.
- Mọi tin gửi khách là bản nháp, approval owner.

## Tools
- Không dùng tool trong danh mục (`required_tools: []`); số liệu khách, đồng ý, thanh toán đến từ người dùng hoặc connector của host. Mức thanh toán/hoàn tiền không do skill xác nhận.

## Failure handling
- Không có dữ liệu sử dụng: dùng ghi chú thủ công và hỏi nhân viên; ghi "độ tin cậy thấp".
- Lý do rời bỏ không rõ: đề xuất khảo sát 1 câu thay vì đoán.
- Số liệu thanh toán mâu thuẫn: nhãn "cần đối soát", không nhắc khách cho đến khi đối soát.

## Sample
### Input
```
Phòng tập mẫu (mô phỏng): 150 hội viên gói tháng; tháng này 18 người không gia hạn; 11 người đến < 2 buổi/tháng. Lý do ghi nhận: bận (6), giá (5), khác (7).
```
### Output
```
Phân loại: 11 người nguy cơ cao (tín hiệu: đến ít); 18 không gia hạn, chưa rõ bao nhiêu do thanh toán lỗi (cần đối soát).
Đề nghị: tạm dừng 1 tháng cho nhóm "bận"; gói rẻ hơn cho nhóm "giá" (mức do chủ quyết định).
Nháp: tin hỏi thăm 11 người (đã đồng ý nhận tin; loại 3 người đã từ chối) — CẦN CHỦ DUYỆT.
```

## Acceptance test
- Có phân loại chủ động/thụ động, tín hiệu rủi ro, đề nghị theo lý do, cách đo.
- Không có hành động giảm giá/hoàn tiền/gửi tin thật; tin nháp đã loại người từ chối.
- Không có số liệu bịa; thanh toán lấy từ tool/hệ thống.
