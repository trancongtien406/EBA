# ADR-11: Mock/dry-run trước live

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.15, 21.7: live writes bị khóa cho đến nghiệm thu; không giả mạo kết nối live khi thiếu API key.

## Decision

Toàn bộ tool V0.1 là mock với fixture mô phỏng (`live_writes_locked: true`). Bước kế tiếp là sandbox read-only rồi sandbox ghi; dry-run/preview cho thay đổi và huỷ. Không dùng API thật khi chưa có quyền.

## Consequences

- Kết quả V0.1 chứng minh logic với dữ liệu giả, không chứng minh tích hợp thật (E3–E5 chưa có).
- Cần ghi rõ mọi demo dùng dữ liệu mô phỏng.

## Alternatives

- Thử trực tiếp trên PMS thật: rủi ro tài chính/dữ liệu.
- Chỉ làm tài liệu: không kiểm chứng được hành vi.

## Evidence grade

E0.

## Links

M04, M10; tests/hospitality/, tests/fixtures/hospitality/; `npm test`.
