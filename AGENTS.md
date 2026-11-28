# AGENTS.md — hướng dẫn cho coding agent phát triển EBA

Nguồn quyết định chung: `Everything Business Agent (EBA) — Master Document V1.1 — Library First.md` (ưu tiên chương 1, 10, 15, 19, 21). Hợp đồng chia sẻ: `docs/CONTRACTS.md`. Nếu đặc tả platform cũ mâu thuẫn chương 21 → áp dụng Library First cho V0.1–V0.4.

## Quy trình
1. Đọc repo hiện hữu trước khi tạo file; không reset/ghi đè.
2. Thay đổi → ADR nếu là quyết định kiến trúc (`docs/adr/`), cập nhật inventory/provenance nếu có nguồn mới.
3. Viết test trước mọi action ghi; chạy `npm run verify` (registry:check + validate + test) trước khi báo xong.
4. `registry/skills.json|agents.json|tools.json` là **sinh tự động** (`npm run registry:build`), không sửa tay.
5. Mỗi PR: mục tiêu, scope, test evidence, migration/rollback, security impact, known limitations.

## Cấm
- Clone rồi chạy script cài đặt bên thứ ba; import hàng loạt repo; copy nguyên văn Skill bên ngoài (nếu cần → `provenance.kind: adapted` + pin commit + license, nếu không → `quarantined`).
- Secrets/PII thật trong repo, fixture, log. Dữ liệu giả lập phải ghi `simulated: true`.
- Dựng Next.js/NestJS/dashboard/DB server; dùng API thật khi chưa có quyền; tự nhận "supported" cho host chưa kiểm thử.
- Development agent truy cập credentials khách hàng.
- Đánh dấu Done khi mới đọc README nguồn; mọi nhận định phải có evidence grade (E0–E5).

## Lệnh
`npm run validate` · `npm run registry:build` · `npm run registry:check` · `npm test` · `npm run verify` · `node scripts/export-host.mjs --host <claude-code|codex|cursor> --dry-run`
