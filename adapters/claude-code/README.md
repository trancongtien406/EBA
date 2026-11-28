# Adapter Claude Code — hướng dẫn cài thủ công (V0.1, E0)

> **Cảnh báo trung thực:** mọi đường dẫn và định dạng dưới đây là **candidate, must be verified against official docs/version before claiming support**. Chưa được kiểm tra trên Claude Code thật. `hostVersionRange: unverified`.

## Cách 1 — sinh tự động (dry-run mặc định)
```
node scripts/export-host.mjs --host claude-code --dry-run
node scripts/export-host.mjs --host claude-code --apply --yes      # ghi vào out/claude-code/ (đã gitignore)
```
Chỉ capability có status reviewed/approved/published được xuất. File không do EBA sinh sẽ không bị ghi đè (exit 3). Danh sách file sinh ra nằm ở `out/claude-code/.eba/generated-files.json`.

## Cách 2 — copy thủ công
1. Mỗi skill canonical `skills/<layer>/<name>/` → `.claude/skills/<name>/` (giữ `SKILL.md`, `references/`, `assets/`; bỏ `capability.yaml`). _candidate_
2. Agent canonical `agents/{development,business}/<id>.md` → `.claude/agents/<id>.md` với frontmatter `name`, `description` (không thêm trường `tools` khi chưa xác minh). _candidate_
3. Command canonical `commands/<name>.md` → `.claude/commands/<name>.md`. _candidate_
4. `CLAUDE.md` ở gốc project: giữ ngắn, xem `templates/CLAUDE.md.template`. _candidate_

## Chưa hỗ trợ / việc phải làm tay
- Rules: chưa có mapping xác minh (pending-spike) — dán tay các nguyên tắc cốt lõi vào CLAUDE.md.
- Hooks: pending-spike. Không sinh hook. Hook là event handler theo host; tự viết và kiểm tra theo tài liệu phiên bản đang dùng.

## MCP
Xem `templates/`. Chỉ dùng **tham chiếu** biến môi trường (`${ENV_VAR}`), không bao giờ dán giá trị token/khóa vào file hay Git. V0.1 chỉ có tool mock; live writes bị khóa.

## Kiểm tra
Sau khi copy vào project thật, chạy `docs/compat/smoke-test-checklist.md` và ghi kết quả vào `docs/compat/COMPATIBILITY.md`.
