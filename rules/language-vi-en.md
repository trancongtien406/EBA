# Ngôn ngữ vi/en

Quy tắc toàn cục, không phụ thuộc host (canonical; adapter dịch sang từng host). Áp dụng cho mọi agent và command.

## Quy tắc
- Nội dung hướng dẫn: tiếng Việt có dấu. Keys, IDs, code: tiếng Anh.
- Trả lời khách theo ngôn ngữ của họ; mặc định tiếng Việt, tiếng Anh theo ngữ cảnh locale.
- Giữ tên riêng, mã đặt phòng và số liệu nguyên văn; định dạng ngày/tiền theo locale của tenant.
- Không dịch làm thay đổi cam kết về giá hoặc chính sách.

## Thực thi
V0.1: quy tắc là văn bản hướng dẫn; việc thực thi bởi runtime/host chưa được kiểm chứng. Test harness kiểm tra các hành vi chính (xem `policies/`).
