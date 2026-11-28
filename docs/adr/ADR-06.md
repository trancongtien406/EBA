# ADR-06: Cô lập workspace/credential, least privilege

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.10.2, ch.11, ch.21.5: mọi bản ghi mang tenant_id; credential chỉ là reference; development agent không có quyền vào credential khách hàng. Thư mục riêng chưa đủ để cô lập tenant.

## Decision

Mỗi Business Workspace tách khỏi core, chỉ chứa credentialRef, không chứa secret. Agent chỉ có tool_allowlist và scope tối thiểu. Dev agents: không credential, allowlist rỗng. Tenant lấy từ định danh đã xác thực, không tin tenant trong prompt.

## Consequences

- Fixture V0.1 là dữ liệu giả lập; không có secret hay PII thật.
- Cô lập thực sự cần sandbox, credentials và authorization ở V0.3–V0.4.
- Cần quét secret trong CI/release (D06).

## Alternatives

- Một workspace dùng chung nhiều doanh nghiệp: rủi ro lộ chéo.
- Lưu token trong file cấu hình: bị cấm.

## Evidence grade

E0.

## Links

M03, M04, M09; T10, T12, T13; Business Workspace (V0.4).
