# Chỉ mục ADR

Nguồn: Master Document V1.1 ch.10. Chi tiết kỹ thuật vẫn là đề xuất cần kiểm thử; chưa ADR nào được xác nhận bằng test. Dùng [ADR-template.md](ADR-template.md) cho ADR mới.

| ADR | Tiêu đề | Status |
|---|---|---|
| [ADR-01](ADR-01.md) | Library First — một canonical codebase | accepted-by-owner |
| [ADR-02](ADR-02.md) | V0.1 chạy trên local filesystem | proposed — design recommendation, not yet validated by tests |
| [ADR-03](ADR-03.md) | Adapter generator theo từng host | proposed — design recommendation, not yet validated by tests |
| [ADR-04](ADR-04.md) | API-first business tools; MCP/CLI là transport | proposed — design recommendation, not yet validated by tests |
| [ADR-05](ADR-05.md) | Domain logic xác định; quyền độc lập với model | proposed — design recommendation, not yet validated by tests |
| [ADR-06](ADR-06.md) | Cô lập workspace/credential, least privilege | proposed — design recommendation, not yet validated by tests |
| [ADR-07](ADR-07.md) | Approval và audit tại tool boundary | proposed — design recommendation, not yet validated by tests |
| [ADR-08](ADR-08.md) | Idempotency và xác minh khi ghi | proposed — design recommendation, not yet validated by tests |
| [ADR-09](ADR-09.md) | Pin version, provenance, license | proposed — design recommendation, not yet validated by tests |
| [ADR-10](ADR-10.md) | Learning chỉ đề xuất | proposed — design recommendation, not yet validated by tests |
| [ADR-11](ADR-11.md) | Mock/dry-run trước live | proposed — design recommendation, not yet validated by tests |
| [ADR-12](ADR-12.md) | Hospitality Pack làm vertical slice đầu tiên | proposed — design recommendation, not yet validated by tests |

Ghi chú: ADR-01 được ghi trong ch.10 là "đã chốt về định hướng". Ch.20 ghi phạm vi local-first, software-only, một codebase là đã chốt; ADR-02 vẫn để `proposed` vì cách thực thi chưa có test.
