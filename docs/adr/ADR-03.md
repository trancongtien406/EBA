# ADR-03: Adapter generator theo từng host

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Các host khác nhau về agents, hooks, commands, MCP. Ch.10 và ch.21.4 yêu cầu không giả định parity; cấu trúc từng host hiện chỉ là candidate, chưa kiểm thử.

## Decision

Mỗi host có adapter khai báo version range, tính năng hỗ trợ, đường dẫn đầu ra, quyền cần thiết và hành vi degraded. Adapter sinh file từ canonical; tính năng không hỗ trợ thì cảnh báo và hướng dẫn thủ công, không tạo file giả. Đầu ra sinh ra không phải canonical source. V0.1 chỉ có mapping template và script export dry-run tối thiểu; CLI đầy đủ là V0.2.

## Consequences

- Có compatibility matrix trung thực; host chưa kiểm thử ghi `pending`, không ghi supported (ch.21.2 D06).
- Thêm host mới = thêm adapter, không đụng canonical.
- Chi phí bảo trì theo phiên bản host.

## Alternatives

- Viết tay cấu hình từng host: dễ lệch.
- Chỉ hỗ trợ một host: giảm giá trị Library First.

## Evidence grade

E0 (chưa có smoke test trên host nào).

## Links

D05; `npm run export:dry-run`; V0.2 exportPlan/applyPlan (ch.21.4). Chưa có test T liên quan.
