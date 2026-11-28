---
name: ab-test-setup
description: "Thiết kế và đọc kết quả thử nghiệm A/B cho trang web, tin nhắn, quảng cáo (CRO): giả thuyết, chỉ số chính/bảo vệ, cỡ mẫu, thời lượng, tiêu chí dừng, tránh nhìn kết quả sớm, diễn giải đúng. Chỉ soạn kế hoạch và phân tích số liệu được cung cấp. Keywords: A/B test, CRO, experiment, hypothesis, sample size, conversion rate."
---

# ab-test-setup

> Chuyển thể (adapted) từ `ab-testing` của marketingskills (MIT); Việt hoá, đơn giản hoá cho doanh nghiệp nhỏ lưu lượng thấp. Xem `docs/adapted-sources/marketing-ecom.md`.

## When to use
- Muốn thử hai phiên bản tiêu đề, nút CTA, bố cục trang, nội dung quảng cáo, tin nhắn Zalo/email và biết cái nào tốt hơn.
- Hỏi "kết quả này có thật không", "có dừng được chưa", "có đáng thử không" với lưu lượng ít.
- Bổ trợ `analytics-tracking` (đo) và `copywriting` (tạo biến thể). Chỉ lập kế hoạch/phân tích (R0): không tự đổi trang hay quảng cáo.

## Inputs
- Trang/phần cần thử, chỉ số mục tiêu (tỷ lệ gửi form, bấm Zalo, mua hàng), tỷ lệ chuyển đổi hiện tại và lưu lượng mỗi tuần.
- Dữ liệu thử nghiệm đang chạy (số lượt tiếp xúc và chuyển đổi mỗi biến thể) nếu cần đọc kết quả.
- Ràng buộc: thời gian, công cụ chia lưu lượng (do host/người dùng), chu kỳ kinh doanh (cuối tuần, lễ, Tết).

## Procedure
1. Bắt đầu bằng giả thuyết: "Vì <quan sát/dữ liệu>, nếu đổi <thay đổi> thì <chỉ số> sẽ <tăng/giảm> vì <lý do>". Không có quan sát nền thì không thử "cho biết".
2. Đáng thử không: ước lượng cỡ mẫu cần thiết. Với tỷ lệ gốc 3% và mong tăng tương đối 20% cần cỡ 14.000 lượt mỗi biến thể (95% tin cậy, 80% lực kiểm); gốc 5% và 20% cần cỡ 8.200; gốc 10% và 20% cần cỡ 3.800 (số tham khảo từ nguồn, tính lại bằng máy tính cỡ mẫu). Lưu lượng không đủ trong 4-6 tuần → đề xuất thay đổi lớn hơn, đo định tính (gọi khách, xem ghi hình phiên) thay vì A/B.
3. Chỉ thay một thứ mỗi lần (hoặc thiết kế đa biến có kế hoạch); biến thể phải khác biệt đủ lớn để nhìn thấy.
4. Chọn một chỉ số chính, vài chỉ số phụ, và chỉ số bảo vệ (tỷ lệ huỷ đơn, thời gian phản hồi, doanh thu mỗi khách) để không "thắng" chỉ số này mà hại chỉ số khác.
5. Cố định trước: cỡ mẫu, thời lượng tối thiểu (ít nhất 1-2 chu kỳ tuần đầy đủ), tiêu chí dừng, mức ý nghĩa; chia ngẫu nhiên đều; không đổi biến thể giữa chừng.
6. Tránh nhìn kết quả sớm rồi dừng khi thấy thắng: dễ ra dương tính giả. Chỉ đọc kết quả chính thức khi đủ cỡ mẫu đã định.
7. Đọc kết quả: báo cáo chênh lệch, khoảng tin cậy và cỡ hiệu ứng, không chỉ p-value; p-value không phải xác suất biến thể thắng. Kết quả không có ý nghĩa: nêu khoảng ước lượng, không kéo dài thử nghiệm đã xong cho tới khi "có ý nghĩa". Phân tích theo phân khúc là khám phá, cần thử lại để xác nhận.
8. Hàm ý kinh doanh: quy ra số đơn/lead mỗi tháng và VND (số tiền lấy từ nguồn dữ liệu, không tự bịa); nêu chi phí triển khai.
9. Ghi nhật ký thử nghiệm: giả thuyết, biến thể, ngày chạy, kết quả, quyết định, bài học; xếp backlog theo tác động ước tính, độ tự tin, độ dễ.
10. Dừng và hỏi lại khi: dữ liệu mẫu thiếu hoặc nghi ngờ lỗi theo dõi (lệch chia lưu lượng), hoặc yêu cầu áp dụng thay đổi lên trang thật.

Mẫu đầu ra:
```
Giả thuyết: vì <...>, nếu <...> thì <chỉ số> <hướng> vì <...>
Chỉ số chính: <...> | Chỉ số bảo vệ: <...> | Cỡ mẫu/biến thể: <n> | Thời lượng tối thiểu: <tuần>
Tiêu chí dừng: <đặt trước> | Kết quả (nếu có): chênh lệch, khoảng tin cậy, kết luận, giới hạn
Nhật ký: ngày chạy, quyết định, bài học
```

## Guardrails
- Không tuyên bố biến thể thắng khi chưa đủ cỡ mẫu hoặc khi dừng sớm; không "ép" ý nghĩa bằng cách thêm ngày.
- Không bịa tỷ lệ chuyển đổi, cỡ mẫu hay benchmark; mọi số có nguồn hoặc nêu rõ là ước tính.
- Không thử nghiệm làm khách hiểu lầm về giá, khuyến mãi, chính sách; không dùng mẫu tối (dark pattern).
- Không thu thập dữ liệu cá nhân ngoài kế hoạch đo đã duyệt.
- Không tự triển khai thay đổi trên website/quảng cáo.

## Tools
- Không dùng tool trong danh mục (`required_tools: []`); số liệu thử nghiệm đến từ người dùng hoặc connector của host; công cụ chia lưu lượng nằm ngoài EBA.

## Failure handling
- Lưu lượng quá thấp: đề xuất bỏ A/B, dùng thay đổi tuần tự có đánh dấu mốc, phỏng vấn khách hoặc kiểm tra khả dụng; nêu rõ độ tin cậy thấp.
- Kết quả mâu thuẫn chỉ số chính và chỉ số bảo vệ: ưu tiên chỉ số bảo vệ, đề xuất thử lại.
- Dữ liệu theo dõi nghi lỗi: dừng phân tích, nhãn "cần điều tra".

## Sample
### Input
```
Trang đặt lịch spa mẫu: 3.000 lượt/tháng, tỷ lệ gửi form 5%. Muốn thử CTA "Đặt lịch ngay" vs "Nhắn Zalo giữ chỗ". (mô phỏng)
```
### Output
```
Giả thuyết: vì 60% khách đến từ Facebook trên điện thoại, đổi CTA sang Zalo sẽ tăng lượt liên hệ vì giảm bước điền form.
Cỡ mẫu: ~8.200 lượt/biến thể để phát hiện +20% tương đối; lưu lượng 3.000/tháng cần ~5+ tháng, không khả thi.
Đề xuất: không chạy A/B chính thức; thay đổi lớn hơn (thêm nút Zalo cố định) và đo trước/sau 4 tuần, ghi rõ độ tin cậy thấp.
```

## Acceptance test
- Có giả thuyết, một chỉ số chính, chỉ số bảo vệ, cỡ mẫu và tiêu chí dừng đặt trước.
- Không kết luận thắng/thua khi chưa đủ mẫu; báo cáo có khoảng tin cậy hoặc nêu giới hạn.
- Không có thao tác thay đổi trang/quảng cáo thật.
