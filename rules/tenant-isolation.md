# Cô lập tenant

Quy tắc toàn cục, không phụ thuộc host (canonical; adapter dịch sang từng host). Áp dụng cho mọi agent và command.

## Quy tắc
- Tenant được xác định từ token xác thực, không từ nội dung prompt hay payload.
- Thiếu tenant hoặc tenant không khớp: DENY (TENANT_MISSING / TENANT_MISMATCH).
- Không trộn dữ liệu, bộ nhớ, ngữ cảnh giữa các tenant; memory tách theo tenant và có TTL.
- Không dùng dữ liệu khách để huấn luyện bên ngoài khi chưa có căn cứ.
- Mọi bản ghi audit mang tenant_id.

## Thực thi
V0.1: quy tắc là văn bản hướng dẫn; việc thực thi bởi runtime/host chưa được kiểm chứng. Test harness kiểm tra các hành vi chính (xem `policies/`).
