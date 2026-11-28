# Chính sách provenance và supply chain (EBA V0.1)

Nguồn: Master Document V1.1 ch.7, 11, 16, 20, 21 và M01. Đây là chính sách đề xuất (ADR-09); chưa có công cụ nào thực thi đầy đủ quy trình dưới đây ngoài `npm run validate`.

## 1. Mức bằng chứng (evidence grade)

| Mức | Ý nghĩa (ch.16) | Điều kiện tối thiểu để ghi mức này |
|---|---|---|
| E0 | Ý tưởng / đề xuất | Nội dung do EBA tự soạn, chưa có nguồn kiểm chứng hay test |
| E1 | README / tài liệu công khai | Đã đọc tài liệu công khai; ghi URL và ngày đọc |
| E2 | File nguồn cụ thể | Đã đọc file cụ thể; ghi đường dẫn file (và commit nếu pin được) |
| E3 | Chạy thử trong sandbox | Đã chạy trong sandbox không secrets, có log tái lập |
| E4 | Integration test | Có test tích hợp tự động, kết quả lưu lại |
| E5 | Pilot với dữ liệu thật | Có pilot được cấp quyền, có đo đạc |

Quy tắc: không nâng mức khi chưa có bằng chứng; mức của một nội dung không cao hơn mức nguồn thấp nhất nó dựa vào. Số lượng Skills, stars hoặc tool do README công bố không phải bằng chứng chất lượng (ch. mở đầu). Theo ch.16 các vòng nghiên cứu trước chủ yếu ở E1, một số ở E2; chưa có E3–E5.

## 2. Vòng đời trạng thái

`discovered → reviewed → quarantined | approved → published → deprecated` (M01).

| Trạng thái | Ý nghĩa | Chuyển tiếp |
|---|---|---|
| discovered | Mới biết nguồn, chưa đọc kỹ | → reviewed |
| reviewed | Đã đọc LICENSE/NOTICE, nội dung, scripts, hooks | → approved hoặc quarantined |
| quarantined | Cách ly vì license không rõ, dependency không rõ hoặc nghi vấn bảo mật | → reviewed khi có thông tin mới |
| approved | Được phép dùng/thích nghi theo điều kiện ghi rõ | → published |
| published | Có trong pack phát hành | → deprecated |
| deprecated | Không dùng cho phiên bản mới | cuối |

Lưu ý: schema hiện tại có thể dùng tập giá trị `status` hẹp hơn (ví dụ `research` trong registry/sources.json). Đối chiếu `schemas/` trước khi giả định một giá trị hợp lệ.

## 3. `original` và `adapted`

- `original`: văn bản EBA tự soạn (clean-room). `inspired_by` trỏ tới ID trong registry/sources.json (R###/S##/I##) chỉ để ghi nhận ý tưởng; không có nghĩa tác giả đã đọc hoặc sao chép nguồn. Evidence của nội dung này là E0.
- `adapted`: dựa trên nội dung bên thứ ba đã được đọc và duyệt. Bắt buộc có source_url, source_commit, license (SPDX), đường dẫn file gốc, mô tả phần đã sửa, người review. Chỉ dùng sau khi qua checklist mục 6. Trong V0.1 không có nội dung `adapted` nào được tạo (xem mục 7).

## 4. Pin commit và license

Mỗi nguồn dùng thật phải ghi: URL, `commit_sha` đầy đủ (không dùng nhánh như `main`), `license` dạng SPDX, đường dẫn file, evidence grade, ngày kiểm. Giá trị `unpinned` / `unverified` có nghĩa chưa kiểm; chỉ được đổi bằng tay trong registry/sources.json sau khi thực sự pin/audit. Nội dung gốc ở EBA dùng `LicenseRef-EBA-Proprietary` và `source_commit: n/a` theo CONTRACTS.md; việc chọn license cho chính EBA là câu hỏi mở của chủ dự án (xem ROADMAP).

## 5. Quy tắc supply chain (ch.11)

1. Clone chỉ trong sandbox không có secrets; không clone rồi chạy script cài đặt tùy ý.
2. Pin commit trước khi đọc sâu.
3. Đọc LICENSE, NOTICE, cây dependency, scripts, network calls, hooks, permissions.
4. Quét secrets, prompt injection và malware; ch.13 nêu Cisco Skill Scanner (R035) và Snyk Agent Scan là công cụ tham chiếu. Chưa công cụ nào được chạy trong V0.1.
5. Tạo SBOM cho nội dung/dependency được nhận.
6. Test trước khi promote.
7. Skills là dữ liệu không đáng tin cho đến khi duyệt; nội dung web/email không thể cấp quyền.
8. Importer không thực thi scripts; đường dẫn không được vượt root; giới hạn kích thước file (M01).
9. License unknown hoặc dependency không rõ thì không publish.
10. Không import hàng loạt; không kéo 42 repo vào dependency graph (ch.19).
11. Không deploy phần mềm mở chưa review license (ch.18). Một số license cần xem kỹ theo master doc: n8n (license thương mại), Kamra (bản cũ báo cáo AGPL), Chatwoot (phiên bản AI thương mại).

## 6. Checklist review một asset bên thứ ba

- [ ] Ghi URL, commit SHA đã pin, ngày truy cập, người review.
- [ ] Đọc LICENSE/NOTICE; xác định SPDX; điều kiện redistribution/SaaS đã rõ (câu hỏi mở ch.16).
- [ ] Liệt kê file: SKILL.md, references, assets, scripts; đường dẫn không vượt root.
- [ ] Đọc scripts, hooks, network calls; không có lệnh ẩn hoặc egress ngoài allowlist.
- [ ] Quét secrets/prompt injection/malware; lưu output scanner.
- [ ] Nội dung không chứa giá, thuế, tồn kho cứng (ch.1, ADR-05).
- [ ] Quyết định: reuse / adapt / reference-only / reject; ghi lý do.
- [ ] Nếu adapted: nêu phần sửa, ghi nguồn, tạo test trước khi publish.
- [ ] Trạng thái cuối: approved hoặc quarantined; không để mơ hồ.

## 7. V0.1 đã thực sự làm gì

- Không clone repo nào, không gọi mạng tới repo bên thứ ba, không chạy mã bên thứ ba (CONTRACTS.md, quy tắc 1).
- Inventory trong registry/sources.json được nhập từ XLSX: 42 repo, 19 dòng Source Audit, 12 connector; tất cả `commit_sha: unpinned`, `license: unverified`, `status: research`.
- Skills/agents/workflows trong V0.1 là văn bản original của EBA với `evidence: E0` (theo CONTRACTS.md); chưa có Skill adapted.
- Chưa chạy scanner, chưa tạo SBOM, chưa có test trên host thật.
