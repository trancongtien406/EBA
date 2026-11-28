# Adapter Codex — hướng dẫn cài thủ công (V0.1, E0)

> **Cảnh báo trung thực:** mọi đường dẫn và định dạng dưới đây là **candidate, must be verified against official docs/version before claiming support**. Chưa được kiểm tra trên Codex thật. `hostVersionRange: unverified`.

## Cách 1 — sinh tự động (dry-run mặc định)
```
node scripts/export-host.mjs --host codex --dry-run
node scripts/export-host.mjs --host codex --apply --yes      # ghi vào out/codex/ (đã gitignore)
```
Chỉ capability có status reviewed/approved/published được xuất. File không do EBA sinh sẽ không bị ghi đè (exit 3). Danh sách file sinh ra nằm ở `out/codex/.eba/generated-files.json`.

## Cách 2 — copy thủ công
1. Skill canonical → `.agents/skills/<name>/` (SKILL.md + references/assets). _candidate — thư mục skills của Codex phải được xác minh theo tài liệu phiên bản đang dùng._
2. `AGENTS.md` ở gốc project: xem `templates/AGENTS.md.template`. _candidate_
3. MCP: `templates/mcp.config.toml.template` (TOML, candidate). Chỉ tên biến môi trường.

## Chưa hỗ trợ / việc phải làm tay
- Agents, commands, rules, hooks: pending-spike. Không ép hook/command kiểu Claude vào Codex (master doc 21.4). Nếu cần vai trò agent, mô tả bằng văn bản trong AGENTS.md.

## MCP
Xem `templates/`. Chỉ dùng **tham chiếu** biến môi trường (`${ENV_VAR}`), không bao giờ dán giá trị token/khóa vào file hay Git. V0.1 chỉ có tool mock; live writes bị khóa.

## Kiểm tra
Sau khi copy vào project thật, chạy `docs/compat/smoke-test-checklist.md` và ghi kết quả vào `docs/compat/COMPATIBILITY.md`.
