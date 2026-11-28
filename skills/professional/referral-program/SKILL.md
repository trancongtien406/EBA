---
name: referral-program
description: "Thiết kế chương trình giới thiệu bạn bè/khách hàng cũ và chương trình đối tác (affiliate/cộng tác viên) cho doanh nghiệp nhỏ: thời điểm đề nghị, cơ chế chia sẻ qua Zalo/Facebook, mức thưởng hai phía, chống gian lận, đo hiệu quả, soạn bản nháp tin nhắn. Tin gửi cho khách chỉ là nháp, cần chủ duyệt và tuân thủ đồng ý/từ chối. Keywords: referral, giới thiệu bạn bè, affiliate, word of mouth, loyalty."
---

# referral-program

> Chuyển thể (adapted) từ `referrals` của marketingskills (MIT); bỏ chi tiết sản phẩm SaaS, Việt hoá và thêm ràng buộc đồng ý nhận tin. Xem `docs/adapted-sources/marketing-ecom.md`.

## When to use
- Chủ doanh nghiệp (spa, phòng tập, quán, trung tâm đào tạo, cửa hàng, homestay) muốn khách cũ giới thiệu thêm khách mới.
- Cần thiết kế mức thưởng, thông điệp, quy trình theo dõi người giới thiệu, hoặc mở chương trình đối tác/cộng tác viên có hoa hồng.
- Cải thiện chương trình đang chạy: ít người chia sẻ, người được giới thiệu không chuyển đổi, nghi gian lận.
- Chỉ thiết kế và soạn nháp (R2 vì có tin gửi khách): không tự gửi, không chi trả thưởng.

## Inputs
- Loại hình, sản phẩm/dịch vụ, giá trị trung bình mỗi khách và biên lợi nhuận (số liệu do chủ cung cấp hoặc từ tool).
- Tình hình hiện tại: khách cũ bao nhiêu, tỷ lệ quay lại, kênh hiện có (Zalo OA, Facebook, SMS), đã từng thưởng gì.
- Danh sách khách và trạng thái đồng ý/từ chối nhận tin (từ CRM) nếu cần soạn nháp gửi nhóm.
- Ràng buộc: ngân sách thưởng, quy định ưu đãi/khuyến mại, thuế liên quan hoa hồng (chủ xác nhận với kế toán).

## Procedure
1. Chọn loại chương trình: giới thiệu khách (người giới thiệu là khách cũ, thưởng một lần/giới hạn, độ tin cậy cao, lượng vừa) hay đối tác/cộng tác viên (không nhất thiết là khách, hoa hồng liên tục, hợp với sản phẩm giá trị lớn). Doanh nghiệp nhỏ bắt đầu bằng giới thiệu khách.
2. Kiểm tra điều kiện: sản phẩm có khiến khách tự muốn kể không (trải nghiệm tốt, kết quả nhìn thấy); nếu chưa, sửa trải nghiệm hoặc xin đánh giá trước (xem `local-business-marketing`), đừng dựng chương trình thưởng để bù.
3. Chọn thời điểm đề nghị: ngay sau khoảnh khắc hài lòng (xong dịch vụ, nhận hàng, đạt cột mốc, đánh giá 5 sao), không phải lúc đăng ký.
4. Cơ chế chia sẻ ít bước nhất: một đường dẫn/mã giới thiệu hoặc mã QR, tin nhắn viết sẵn người dùng có thể sửa để gửi qua Zalo/Messenger; người được giới thiệu thấy tên người giới thiệu.
5. Cơ cấu thưởng: một phía (đơn giản) hoặc hai phía (chuyển đổi tốt hơn); thưởng bằng ưu đãi dịch vụ/giảm giá thường có biên tốt hơn tiền mặt; thưởng khi người được giới thiệu hoàn tất giao dịch đầu tiên, không phải khi chỉ đăng ký; nêu số cụ thể bằng VND và điều kiện rõ ràng. Mức thưởng phải thấp hơn chi phí có được khách mới qua kênh khác; tính bằng số liệu thật, không bằng ước đoán của LLM.
6. Chống gian lận và lạm dụng: giới hạn số lượt, một người nhận thưởng một lần cho mỗi khách mới, loại tự giới thiệu, kiểm tra thủ công trước khi trả thưởng; trả thưởng do con người thực hiện.
7. Điều khoản ngắn gọn bằng tiếng Việt: ai đủ điều kiện, khi nào tính thưởng, thời hạn, thưởng bị huỷ trong trường hợp nào; không hứa điều chưa chắc.
8. Soạn nháp (kèm kiểm tra đồng ý): tin nhắn mời tham gia gửi khách cũ đã đồng ý nhận tin quảng cáo; tin cảm ơn khi có giới thiệu; tin nhắc nhẹ sau 30 ngày. Người đã từ chối hoặc chưa đồng ý bị loại khỏi danh sách (xem `outreach-compliance-email`).
9. Đo: số người giới thiệu chủ động (30 ngày), tỷ lệ chuyển đổi của người được giới thiệu, tỷ lệ khách mới đến từ giới thiệu, chi phí thưởng trên mỗi khách mới, giá trị của khách giới thiệu so với kênh khác; thử từng yếu tố (mức thưởng, nội dung, vị trí đề nghị) một lần.
10. Kế hoạch chạy: 30 ngày đầu theo dõi sát, người phụ trách, điều kiện dừng; kết quả cho chủ quyết định.
11. Dừng và hỏi lại khi: muốn thưởng cho đánh giá, đánh giá giả hoặc ép khách giới thiệu, hoặc cần chi tiền/chuyển thưởng.

Mẫu đầu ra:
```
Loại chương trình: <giới thiệu khách | đối tác> | Thời điểm đề nghị: <...>
Cơ cấu thưởng: người giới thiệu <VND/ưu đãi> + người mới <VND/ưu đãi> | Điều kiện: <giao dịch đầu tiên>
Chống gian lận: <giới hạn, kiểm duyệt thủ công> | Điều khoản ngắn: <...>
Nháp tin: <loại> (đã loại người từ chối: <n>) — CẦN CHỦ DUYỆT | Chỉ số 30 ngày: <...>
```

## Guardrails
- Không gửi tin cho người chưa đồng ý hoặc đã từ chối; không dùng danh bạ của khách để nhắn mời mà không có sự đồng ý của họ.
- Không thưởng để đổi lấy đánh giá hay bài đăng công khai gây hiểu lầm; công bố rõ quan hệ lợi ích khi đối tác quảng bá.
- Không tự chi trả thưởng/hoa hồng (R3), không tự tạo mã giảm giá trong hệ thống; chỉ đề xuất cho người có thẩm quyền.
- Chỉ dùng số liệu doanh thu/biên lợi nhuận từ tool hoặc chủ xác nhận; không dùng "typical findings" của nguồn làm cam kết.
- Mọi tin gửi khách là bản nháp, cần chủ duyệt (approval owner).

## Tools
- Không dùng tool trong danh mục (`required_tools: []`); danh sách khách, trạng thái đồng ý và dữ liệu giao dịch đến từ người dùng hoặc connector của host.

## Failure handling
- Thiếu số liệu biên lợi nhuận: không đề xuất mức thưởng cụ thể, chỉ đưa khung tính và hỏi chủ.
- Danh sách không có trạng thái đồng ý: không soạn nháp gửi nhóm; chỉ soạn mẫu cho từng khách hỏi trực tiếp.
- Nghi gian lận: tạm dừng chi trả, chuyển người rà soát.

## Sample
### Input
```
Phòng tập yoga mẫu tại Hà Nội (mô phỏng): 200 học viên, gói tháng, ~60% quay lại. Muốn chương trình giới thiệu qua Zalo.
```
### Output
```
Thiết kế: giới thiệu hai phía. Người mới: buổi thử miễn phí; người giới thiệu: ưu đãi <số VND chủ xác nhận> sau khi bạn mới đóng gói đầu tiên.
Đề nghị sau buổi tập thứ 8 (khoảnh khắc hài lòng). Mã QR + tin Zalo viết sẵn.
Nháp tin mời gửi nhóm đã đồng ý nhận tin (CẦN CHỦ DUYỆT); loại 14 người đã từ chối.
Đo 30 ngày: học viên mới từ giới thiệu, chi phí thưởng trên mỗi học viên.
```

## Acceptance test
- Có loại chương trình, thời điểm đề nghị, cơ cấu thưởng bằng VND dựa trên số liệu xác nhận, chống gian lận, cách đo.
- Danh sách nháp đã loại người từ chối/chưa đồng ý; không có hành động gửi hay chi trả thật.
- Không có đề nghị thưởng đổi lấy đánh giá.
