# Capability matrix (V0.1) — host x feature

Nguồn dữ liệu: `capability-matrix.yaml`. Evidence **E0**: chưa host nào được kiểm tra. Không ô nào là `verified`.

| Host | skills | agents | rules | commands | hooks | mcp |
|---|---|---|---|---|---|---|
| claude-code | candidate | candidate | pending-spike | candidate | pending-spike | candidate |
| codex | candidate | pending-spike | pending-spike | pending-spike | pending-spike | candidate |
| cursor | candidate | pending-spike | candidate | pending-spike | pending-spike | candidate |
| opencode | pending-spike | pending-spike | pending-spike | pending-spike | pending-spike | pending-spike |
| hermes | pending-spike | pending-spike | pending-spike | pending-spike | pending-spike | pending-spike |
| openclaw | pending-spike | pending-spike | pending-spike | pending-spike | pending-spike | pending-spike |

- `candidate`: EBA có export/mapping nhưng layout chưa đối chiếu tài liệu chính thức/phiên bản.
- `pending-spike`: cần spike (đọc tài liệu chính thức + smoke test) trước khi có mapping; exporter bỏ qua và cảnh báo.
- `unsupported`: không map / cố ý không xuất.
- `verified`: đã đọc tài liệu chính thức VÀ smoke test đạt trên phiên bản host có tên. Hiện chưa có.

Để nâng một ô lên `verified`: điền báo cáo trong `docs/compat/COMPATIBILITY.md` theo `docs/compat/smoke-test-checklist.md`, kèm host version và người chạy.
