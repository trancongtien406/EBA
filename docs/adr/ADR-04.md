# ADR-04: API-first business tools; MCP/CLI là transport

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.9/M04: MCP không thay thế xác thực hoặc quy tắc nghiệp vụ; MCP, CLI, API chỉ là cách chuyển tải cùng một contract. Không để Agent gọi URL hoặc SQL tùy ý.

## Decision

Định nghĩa tool theo canonical port (PmsPort, InboxPort, CrmPort, SocialPort) và manifest có schema, side_effect, idempotency, scopes. Provider adapter dịch sang API thật; MCP/CLI chỉ expose cùng schema. Trong V0.1 mọi tool dùng `transport: mock`.

## Consequences

- Đổi transport không đổi hành vi nghiệp vụ.
- Cần contract test cho mọi adapter (V0.3).
- Chưa kiểm chứng API thật nào (Kamra, Chatwoot, Postiz ở mức E1/E2).

## Alternatives

- Dùng thẳng MCP server bên thứ ba làm hợp đồng: phụ thuộc phiên bản và quyền, khó kiểm soát policy.
- Browser/RPA làm đường chính: chỉ là fallback được phép (ch.9.1).

## Evidence grade

E0; tham chiếu Chatwoot/Postiz/Kamra ở E1/E2 qua Source Audit (S09–S11).

## Links

M04; connectors/manifests/, schemas/tool.schema.json; `npm run validate`.
