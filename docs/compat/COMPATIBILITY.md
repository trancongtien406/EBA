# Báo cáo tương thích host — EBA V0.1

Ngày: 2026-11-28. Evidence: **E0** (chưa host nào được kiểm tra). Theo master doc 21.2 D06 và 21.7: chưa kiểm tra thì ghi **pending**, không tự nhận supported.

## Trạng thái

| Host | Phiên bản đã test | Trạng thái | Ghi chú |
|---|---|---|---|
| Claude Code | — | **pending — not tested on a real host** | Layout là candidate (xem `adapters/claude-code/`) |
| Codex | — | **pending — not tested on a real host** | Layout là candidate |
| Cursor | — | **pending — not tested on a real host** | Layout là candidate |
| OpenCode / Hermes / OpenClaw | — | **pending spike** | Chưa có adapter |

## Đã test cục bộ (không phải test trên host)

Chỉ kiểm tra tính **xác định của export**, bằng `node --test tests/export/export.test.mjs` (fixture canonical tạm trong `os.tmpdir()`):
idempotent sync, diff ổn định/sắp xếp, giữ file của người dùng (conflict exit 3), từ chối symlink escape và path traversal, rollback khi ghi lỗi, không có secret trong output (nguồn chứa secret bị từ chối, exit 4), dry-run không ghi gì, skill quarantined/discovered bị loại.

Những thứ **chưa** được chứng minh: host có phát hiện skill không, agent có hiện không, command có chạy không, rule có được nạp không, định dạng frontmatter có đúng phiên bản không.

## Cách điền báo cáo sau khi người thật chạy host

1. Chọn một host và ghi phiên bản chính xác (`claude --version`, v.v.).
2. Đọc tài liệu chính thức của phiên bản đó; đối chiếu từng đường dẫn/định dạng trong `adapters/<host>/adapter.yaml`. Sửa adapter nếu khác.
3. `node scripts/export-host.mjs --host <host> --apply --yes --workspace <project thử nghiệm>`.
4. Làm theo `smoke-test-checklist.md`; ghi PASS/FAIL kèm bằng chứng (ảnh chụp/log).
5. Cập nhật bảng trên (phiên bản, trạng thái, ngày, người chạy) và ô tương ứng trong `adapters/capability-matrix.yaml/.md`. Chỉ ô đã PASS mới được đổi `candidate` → `verified`.
6. Nếu có FAIL: để `candidate`/`pending-spike`, ghi lỗi vào mục "Known issues" bên dưới.

## Known issues

- Mọi layout host là E0. `hostVersionRange` đều `unverified`.
- Hooks và MCP config không được sinh tự động ở V0.1 (chỉ template, tham chiếu env).
- `npm test` dùng `node --test tests/` (thư mục); trên Node 24 cách này có thể không tìm test — chạy `node --test tests/export/export.test.mjs` hoặc dùng glob.
