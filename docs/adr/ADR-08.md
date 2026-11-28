# ADR-08: Idempotency và xác minh khi ghi

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.10.3–10.4, M05, M07: webhook trùng, timeout sau khi ghi, retry có thể tạo đơn trùng.

## Decision

Thao tác ghi dùng idempotency key (tenant + request_id) và xác minh kết quả bằng nguồn ngoài (ví dụ booking_id tồn tại, giá khớp quote). Timeout không rõ kết quả thì truy vấn theo key trước khi retry. Nếu provider không hỗ trợ hold/idempotency, phải có chiến lược reconcile; nếu không thì không bật ghi tự động.

## Consequences

- Tool ghi cần manifest khai báo idempotency (tool.schema).
- Cần fixture cho race và timeout; chưa chạy test thật.
- DB transaction không atomic với provider ngoài.

## Alternatives

- Retry mù: có thể tạo đơn trùng.
- Khoá toàn cục: không khả thi với provider ngoài.

## Evidence grade

E0.

## Links

M05, M07; T02, T03, T04, T19; tool manifests pms.reservation_create.
