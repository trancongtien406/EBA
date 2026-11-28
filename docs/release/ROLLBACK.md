# Rollback (B10, V1.0)

Nguyên tắc: dừng trước, hoàn tác sau; mọi rollback giữ nguyên audit (T19). Mỗi mức dưới đây ghi rõ **đã có test** hay **chưa diễn tập**. Trước pilot phải diễn tập ít nhất mức 1–4 (`PILOT-CHECKLIST.md` mục D).

| Mức | Khi nào | Cách làm | Trạng thái kiểm chứng |
|---|---|---|---|
| 0 Dừng khẩn cấp | nghi sai giá, đặt trùng, rò dữ liệu | Control Center → Kill switch theo `tenant`/`agent`/`tool`; hoặc `gateway.setKillSwitch(scope,id)`; thu hồi/đổi credential ở provider | Có test gateway (kill switch, T17); **chưa** đo thời gian dừng trên môi trường thật |
| 1 Hạ xuống dry-run | muốn quan sát, không muốn ghi | `gateway.setDryRun(scope,id)`; đảm bảo `live_writes_locked: true` và `businesses/<id>/business.yaml: policy_overrides.live_writes: false` | Có test gateway; chưa diễn tập UI |
| 2 Tạm dừng agent/workflow | một agent lỗi | `gateway.pauseAgent` / `resumeAgent`; runtime: hủy run (lease, checkpoint) rồi chạy lại từ checkpoint | Có test runtime (cancel/retry không mất audit, T19); chưa diễn tập với run dài |
| 3 Quay lại phiên bản skill/tool | skill mới làm tệ | `node bin/eba.mjs update --rollback` (khôi phục `.eba/lock.prev.json`); hoặc `gateway.pinVersion(tool, version)` / `clearCanary` | Có test CLI/gateway và T20 (**mô phỏng**, registry tổng hợp); chưa thử trên workspace thật |
| 4 Gỡ nội dung đã đồng bộ vào host | host nạp skill sai | `node bin/eba.mjs uninstall <pack>` (xem trước) rồi `--yes`: chỉ xóa file đã ghi trong `.eba/generated-files.json` và chưa bị sửa; file bị sửa → exit 3 | Có test export/CLI; **chưa** thử trên host thật |
| 5 Quay lại bản phát hành trước | bản mới có lỗi nhưng không phải khẩn cấp | giữ lại `dist/eba-<ver>.tar` + `RELEASE-MANIFEST.json` của bản trước ở nơi tách biệt; giải nén; kiểm `sha256` từng file theo manifest; chạy `node scripts/verify-all.mjs` trong thư mục đó; `eba sync` lại | Bundle tái lập có test; quy trình khôi phục **chưa diễn tập** |
| 6 Khôi phục dữ liệu | state/audit hỏng | `.eba/state/*.jsonl` (audit, approvals, invocations, controls, budget, incidents, runs, events) chỉ thêm vào cuối; sao lưu thư mục `.eba/` trước pilot và mỗi ngày; `Verify hash chain` ở Control Center phát hiện audit bị sửa | Phát hiện hỏng có test; **không có** sao lưu tự động |
| 7 Sự cố dữ liệu cá nhân | rò rỉ/nghi rò | dừng (mức 0) → giữ nguyên bằng chứng (không xóa log) → thu hồi credential → đánh giá phạm vi theo audit → thông báo theo quy trình pháp lý của doanh nghiệp (xem PDPL checklist) | Chưa có quy trình đã duyệt; mẫu: `incidents.jsonl` |

## Quy trình gọn khi có sự cố trong pilot
1. Người trực bấm kill switch (mức 0) và ghi giờ.
2. Thu thập: `run id`, `correlation id`, ảnh chụp màn hình Control Center, đoạn audit liên quan (đã che PII).
3. Xác định bản đang chạy: sha256 bundle và `.eba/lock.json` (digest từng capability).
4. Quyết định mức rollback; người được chỉ định ở `PILOT-CHECKLIST.md` mục A duyệt.
5. Sau khi ổn: viết sự cố (nguyên nhân, tác động tiền/khách, đã sửa gì, test hồi quy nào được thêm); không tự đổi policy/bảng giá (ch.11).

## Không được làm khi rollback
Xóa audit; sửa tay `.eba/state/*.jsonl`; tắt hook/phê duyệt để "chạy cho xong"; đổi `live_writes_locked` mà không có biên bản; dùng credential production để "thử lại".
