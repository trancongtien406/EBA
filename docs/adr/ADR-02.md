# ADR-02: V0.1 chạy trên local filesystem

- **Status:** proposed — design recommendation, not yet validated by tests (ch.20 ghi phạm vi local-first là đã chốt; chi tiết thực thi của ADR chưa được kiểm thử)
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.1 và ch.21 yêu cầu V0.1 dùng được từ thư mục local, không cần web server, PostgreSQL, Redis hoặc dashboard.

## Decision

Nội dung lưu dạng Markdown/YAML/JSON có schema trong repo; index (registry/skills.json, agents.json, tools.json) sinh từ manifest, không sửa tay. Không yêu cầu app server. Mô hình dữ liệu SQL (ch.10.2, M01) chỉ là thiết kế cho platform.

## Consequences

- Dễ clone, review và diff bằng Git.
- Không có truy vấn quan hệ, hàng đợi hay khóa phân tán trong V0.1; các hành vi cần chúng (M05) chỉ được mô phỏng bằng fixture.
- Tenant isolation thực sự không thể chỉ dựa vào thư mục (ch.21.5).

## Alternatives

- PostgreSQL + API ngay từ V0.1: tăng phạm vi, trái ch.21.
- SQLite nhúng: chưa cần ở V0.1, có thể xem lại ở V0.5.

## Evidence grade

E0.

## Links

M01, M10; D01, D02; `npm run registry:check`, `npm run validate`.
