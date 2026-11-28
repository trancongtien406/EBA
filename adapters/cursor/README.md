# Adapter Cursor — hướng dẫn cài thủ công (V0.1, E0)

> **Cảnh báo trung thực:** mọi đường dẫn và định dạng dưới đây là **candidate, must be verified against official docs/version before claiming support**. Chưa được kiểm tra trên Cursor thật. `hostVersionRange: unverified`.

## Cách 1 — sinh tự động (dry-run mặc định)
```
node scripts/export-host.mjs --host cursor --dry-run
node scripts/export-host.mjs --host cursor --apply --yes      # ghi vào out/cursor/ (đã gitignore)
```
Chỉ capability có status reviewed/approved/published được xuất. File không do EBA sinh sẽ không bị ghi đè (exit 3). Danh sách file sinh ra nằm ở `out/cursor/.eba/generated-files.json`.

## Cách 2 — copy thủ công
1. Rules: `.cursor/rules/<name>.mdc` với frontmatter (`description`, `alwaysApply`). Xem `templates/eba.mdc.template`. _candidate_
2. Skills: `.cursor/skills/<name>/SKILL.md` (+ references/assets). _candidate — cần xác minh Cursor phiên bản đang dùng có đọc thư mục skills này không; nếu không, dùng rule `.mdc` trỏ tới file._
3. MCP: `templates/mcp.json.template` (candidate; thường `.cursor/mcp.json`). Chỉ tham chiếu env.

## Chưa hỗ trợ / việc phải làm tay
- Agents, commands, hooks: pending-spike, không xuất file.

## MCP
Xem `templates/`. Chỉ dùng **tham chiếu** biến môi trường (`${ENV_VAR}`), không bao giờ dán giá trị token/khóa vào file hay Git. V0.1 chỉ có tool mock; live writes bị khóa.

## Kiểm tra
Sau khi copy vào project thật, chạy `docs/compat/smoke-test-checklist.md` và ghi kết quả vào `docs/compat/COMPATIBILITY.md`.
