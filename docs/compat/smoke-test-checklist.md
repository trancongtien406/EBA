# Smoke-test checklist theo host (chạy bởi người, trên host thật)

Chuẩn bị: project thử nghiệm sạch; `node scripts/export-host.mjs --host <host> --apply --yes --workspace <project>`; ghi host version. Không dùng credential thật; chỉ mock tools.

Mỗi dòng: PASS / FAIL / N/A + bằng chứng.

## Chung
- [ ] Export chạy lần 2: toàn bộ `unchanged` (idempotent)
- [ ] `.eba/generated-files.json` liệt kê đúng file sinh ra; không có secret trong bất kỳ file nào
- [ ] File sẵn có của người dùng không bị ghi đè (exit 3 nếu trùng)

## Claude Code
- [ ] Skills discovered: các skill trong `.claude/skills/` xuất hiện (vd. lệnh liệt kê skills / gọi theo tên)
- [ ] Agent listed: agent trong `.claude/agents/` xuất hiện trong danh sách agents
- [ ] Command runs: một command trong `.claude/commands/` chạy được (nếu có command canonical)
- [ ] Rules loaded: nội dung `CLAUDE.md` được nạp (hỏi agent trích lại quy tắc "giá lấy từ tool")

## Codex
- [ ] Skills discovered: skills ở thư mục candidate được nhận diện (xác minh đường dẫn theo tài liệu phiên bản)
- [ ] Agent listed: N/A (chưa có mapping) — ghi lại nếu host có cơ chế khác
- [ ] Command runs: N/A (chưa có mapping)
- [ ] Rules loaded: `AGENTS.md` được nạp (hỏi agent trích lại quy tắc)

## Cursor
- [ ] Skills discovered: skills ở `.cursor/skills/` được nhận diện, hoặc ghi rõ host không đọc thư mục này
- [ ] Agent listed: N/A (chưa có mapping)
- [ ] Command runs: N/A (chưa có mapping)
- [ ] Rules loaded: `.cursor/rules/eba.mdc` hiện trong danh sách rules và được áp dụng

## Kết quả
Host / version / ngày / người chạy / PASS-FAIL tổng / link bằng chứng → ghi vào `COMPATIBILITY.md`.
