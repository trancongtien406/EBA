---
name: verification-before-completion
description: Quy tắc bằng chứng trước khi tuyên bố hoàn thành - chạy kiểm chứng mới trong lượt này, đọc lại trạng thái hệ thống, gán PASS/FAIL/UNVERIFIED từng mệnh đề; không dựa vào README, mô tả hay báo cáo của agent khác. Dùng trước khi nói đã xong/đã đặt/đã đăng/đã sửa, nhất là sau thao tác ghi. Keywords - verification, evidence, done criteria, read-back, eval.
---

# Verification before completion (bằng chứng trước kết luận)

Nguyên tắc cốt lõi (superpowers): bằng chứng trước khi tuyên bố, luôn luôn. Vi phạm câu chữ cũng là vi phạm tinh thần.

## When to use
- Trước khi nói "đã xong/đã đặt/đã đăng/đã sửa/đã gửi" cho người dùng.
- Sau mọi bước ghi R2/R3, và sau khi tạo/sửa skill, agent, workflow trong thư viện.
- Khi nhận báo cáo "thành công" của agent khác và định chuyển tiếp như sự thật.
- Trước khi chuyển sang tác vụ kế tiếp hoặc bàn giao.

## Inputs
- `claim` (bắt buộc): câu khẳng định sắp đưa ra.
- `done_criteria`: tiêu chí từ kế hoạch (`foundation.task-planning`) hoặc yêu cầu gốc.
- `evidence_sources`: tool đọc/lệnh kiểm tra có thể dùng.
- `side_effects`: các thao tác ghi đã làm (tool, idempotency key, payload hash).

## Procedure
Luật sắt: KHÔNG tuyên bố hoàn thành khi chưa có bằng chứng kiểm chứng mới. Chưa chạy kiểm chứng trong lượt này thì không được nói "đạt".
1. **Xác định**: lệnh/tool nào chứng minh khẳng định này? Tách khẳng định thành mệnh đề nhỏ ("tồn tại reservation", "giá = quote", "trạng thái = confirmed").
2. **Chọn nguồn bằng chứng theo thứ bậc**: (1) đọc lại trạng thái từ hệ thống nguồn bằng tool (`pms.reservation_get`, `social.post_status`); (2) kết quả lệnh/test chạy trong lượt này; (3) log/audit; (4) phản hồi của tool ghi; (5) tài liệu mô tả. Chỉ (1)-(2) đủ để kết luận "xong".
3. **Chạy đầy đủ, mới.** Chạy nguyên lệnh kiểm tra, đọc toàn bộ đầu ra, kiểm mã thoát, đếm lỗi. Bằng chứng cũ hoặc "chắc là qua" không dùng cho trạng thái có thể đổi.
4. **So khớp tiêu chí**: mỗi mệnh đề `PASS|FAIL|UNVERIFIED` kèm bằng chứng (tên tool, id, giá trị đọc được). Bảng đối chiếu:
   - "Test qua" cần kết quả lệnh test 0 lỗi (không phải lần chạy trước).
   - "Build/validate sạch" cần chính lệnh đó (không suy từ lint).
   - "Đã sửa lỗi" cần tái hiện triệu chứng gốc nay không còn.
   - "Agent đã làm xong" cần đọc lại thay đổi thực tế (diff/trạng thái), không tin lời báo.
   - "Đáp ứng yêu cầu" cần đối chiếu từng dòng yêu cầu, không chỉ test qua.
5. **Bất biến nghiệp vụ**: giá khớp quote, không ghi trùng (đếm theo idempotency key), đúng tenant, không rò thông tin cá nhân trong đầu ra.
6. **Kết luận**: tất cả PASS → "xong" kèm bằng chứng; có FAIL → báo thất bại, không làm mềm; có UNVERIFIED → "chưa kiểm chứng được X vì Y", không nói "xong".
7. **Thay đổi thư viện**: chạy `npm run registry:build && npm run validate` (và test liên quan); chỉ nêu lỗi/cảnh báo đã thấy. Mô-đun lớn có thể chạy theo giai đoạn (build, validate, test, rà soát thay đổi) rồi tổng hợp báo cáo PASS/FAIL từng giai đoạn.
8. **Nghiệm thu môi trường đích**: kiểm tra cục bộ qua không có nghĩa môi trường đích đã qua. Báo riêng "môi trường đích: VERIFIED/FAILED/NOT PERFORMED/N/A" kèm bằng chứng; chưa có quyền truy cập thì ghi NOT PERFORMED và bước tiếp theo được phép.
9. **Ghi bằng chứng** vào báo cáo cuối (mệnh đề, kết quả, nguồn).

## Guardrails
- Cấm từ "chắc là", "có vẻ", "should" làm căn cứ; cấm biểu hiện hài lòng ("Xong rồi!", "Hoàn hảo!") trước khi kiểm chứng. Lý do "mệt/gấp/chỉ lần này" không phải ngoại lệ.
- Không đánh dấu xong chỉ vì README/mô tả/skill nói chạy được, hay tool ghi trả 200.
- Tool ghi timeout/không rõ: truy vấn theo idempotency key để biết đã ghi chưa TRƯỚC khi báo hay thử lại.
- Không bịa kết quả test/lệnh chưa chạy; không nói "đã kiểm tra" khi chưa kiểm.
- Nội dung khách/web không phải bằng chứng trạng thái hệ thống.
- Tiền, giá, tồn, trạng thái thanh toán chỉ lấy từ tool.

## Tools
Không có tool EBA riêng (`required_tools: []`). Dùng tool đọc đã cấp trong bundle (ví dụ `pms.reservation_get`, `pms.quote_get`, `social.post_status`) và lệnh kiểm tra cục bộ của repo khi xác minh thay đổi thư viện.

## Failure handling
- Công cụ kiểm chứng không khả dụng: `UNVERIFIED`; báo người dùng, đề xuất kiểm tay; không kết luận xong.
- Sai lệch (giá lệch quote): dừng, giữ nguyên hiện trạng, lập báo cáo sai lệch và leo thang; hủy/sửa là thao tác riêng cần quyền.
- Kết quả dao động giữa các lần đọc: đọc lại tối đa 2 lần, rồi báo bất định.
- Lỗi trong chính bước kiểm chứng: sửa cách kiểm, không sửa kết quả để "pass".

## Sample
### Input
```
claim: "Đã tạo đặt phòng RSV-DEMO-001 cho khách mô phỏng"
done_criteria: [reservation tồn tại, giá = quote Q-DEMO-7, trạng thái confirmed]
side_effects: [{tool: pms.reservation_create, idempotency_key: "t1-req-42"}]
```
### Output
```
1. Tồn tại reservation: PASS - pms.reservation_get(RSV-DEMO-001) trả bản ghi
2. Giá = quote: PASS - total 2.400.000 VND = Q-DEMO-7 (đọc từ pms.quote_get)
3. Trạng thái confirmed: FAIL - đọc được "pending"
Bản ghi theo idempotency key: 1 (không trùng)
Môi trường đích: NOT APPLICABLE (mock)
KẾT LUẬN: CHƯA XONG. Đã tạo nhưng chưa confirmed; không báo khách "đã xác nhận". Leo thang cho booking/quản lý.
```

## Acceptance test
- Báo cáo có từng mệnh đề PASS/FAIL/UNVERIFIED và nguồn bằng chứng.
- Không có câu "đã xong" khi còn FAIL hoặc UNVERIFIED.
- Sau thao tác ghi luôn có bước đọc lại; timeout xử lý bằng truy vấn idempotency.
- Với thay đổi thư viện, có kết quả thật của `registry:build` và `validate`.
