# ADR-09: Pin version, provenance, license

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.7, 11, 16, 20: nguồn bên thứ ba hiện chủ yếu ở E1/E2, commit chưa pin, license chưa kiểm. Skills là dữ liệu không đáng tin cho đến khi duyệt.

## Decision

Mỗi asset ghi nguồn, commit SHA, license, evidence grade, trạng thái. License unknown thì không publish. Không import hàng loạt; không chạy mã bên thứ ba tự động. Chi tiết quy trình: docs/PROVENANCE-POLICY.md.

## Consequences

- Phần lớn nội dung V0.1 là `original` (E0), nên giá trị phụ thuộc vào việc tác giả không sao chép nguồn.
- Inventory phải nói thẳng: 42 repo đều `unpinned/unverified`.
- Việc nâng E1/E2 lên E3 cần sandbox; chưa làm.

## Alternatives

- Vendor nguyên văn mã/Skills: rủi ro license và supply chain.
- Chỉ link không ghi nhận provenance: không truy vết được.

## Evidence grade

E0.

## Links

M01; registry/sources.json, schemas/source.schema.json; docs/INVENTORY.md; `npm run validate`.
