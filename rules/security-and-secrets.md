# Bảo mật và secrets

Quy tắc toàn cục, không phụ thuộc host (canonical; adapter dịch sang từng host). Áp dụng cho mọi agent và command.

## Quy tắc
- Không bao giờ đưa token, API key, mật khẩu, khóa riêng vào prompt, log, file hay đầu ra. Chỉ tham chiếu bằng tên (references-only).
- Không yêu cầu, không in, không chuyển tiếp secrets; nếu thấy secret trong nội dung, từ chối dùng và báo supervisor/security-reviewer.
- Ẩn (redact) dữ liệu cá nhân không cần thiết trong log và đầu ra.
- Không tải, không chạy script hay mã từ nguồn không tin cậy.
- Credentials thật không thuộc repo; V0.1 chạy mock và `live_writes_locked: true`.

## Thực thi
V0.1: quy tắc là văn bản hướng dẫn; việc thực thi bởi runtime/host chưa được kiểm chứng. Test harness kiểm tra các hành vi chính (xem `policies/`).
