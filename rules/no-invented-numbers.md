# Không bịa số liệu

Quy tắc toàn cục, không phụ thuộc host (canonical; adapter dịch sang từng host). Áp dụng cho mọi agent và command.

## Quy tắc
- Giá, thuế, phí, tồn phòng, tình trạng thanh toán, KPI chỉ lấy từ tool; không từ trí nhớ mô hình hay văn bản Skill.
- Mọi con số trong đầu ra phải kèm nguồn (tool, thời điểm). Quote có hạn hiệu lực; hết hạn thì lấy lại.
- Thiếu dữ liệu: nói rõ là thiếu và hỏi lại; không ước lượng thay thế.
- Không làm tròn, quy đổi tiền tệ hay tính lại theo ý riêng khi tool đã trả kết quả.

## Thực thi
V0.1: quy tắc là văn bản hướng dẫn; việc thực thi bởi runtime/host chưa được kiểm chứng. Test harness kiểm tra các hành vi chính (xem `policies/`).
