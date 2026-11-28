# ADR-07: Approval và audit tại tool boundary

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.11 và M03: chỉ chặn ở prompt là không đủ. Mọi tool call phải qua gateway kiểm tra schema, scope, consent, rủi ro, giới hạn và approval trước khi chạy.

## Decision

Quyết định ALLOW/DENY/REQUIRE_APPROVAL/DRY_RUN_ONLY với reasonCode và policyVersion. Approval gắn hash payload, tool, actor, phạm vi và thời hạn; dùng một lần, không tái dùng cho nội dung khác. R3 cần duyệt cụ thể, R4 bị cấm. Audit append-only, redact secret; huỷ/bù trừ không xoá audit.

## Consequences

- Thêm độ trễ do duyệt cho thao tác R3.
- Gateway local ở V0.3; V0.1 chỉ có policy files và mô phỏng trong test.
- Audit ứng dụng không thay thế lưu trữ tuân thủ theo luật.

## Alternatives

- Kiểm tra trong từng Skill: dễ bỏ sót.
- Duyệt chung một lần cho nhiều payload: cho phép sửa sau duyệt.

## Evidence grade

E0; tham chiếu ECC enterprise-agent-ops, ToolHive ở E1/E2 (S01, S18).

## Links

M03; policies/approval-rules.yaml, policies/risk-levels.yaml; T08, T09, T11, T19.
