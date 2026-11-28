# Rà soát bảo mật V1.0 (B10) — EBA

Ngày: 2026-11-28. Phạm vi: repo local `EBA` (private, không phân phối). Nguồn yêu cầu: Master Document V1.1 ch.11 (supply chain, SSRF/XSS/injection, egress allowlist, redaction), ch.13 (security tests), ch.16 (mức bằng chứng). Đây là **rà soát kỹ thuật tĩnh + test cục bộ**, không phải pen-test, không phải ý kiến pháp lý. Mọi kết luận ở mức bằng chứng **E0–E2** (đọc mã, chạy test trên mock/fixture). Chưa có E3 (sandbox thật), E4, E5.

## 1. Cách đã kiểm tra (đo được bằng lệnh)

| Việc | Lệnh | Kết quả ngày 2026-11-28 |
|---|---|---|
| Quét tĩnh nội dung và mã | `node scripts/security-scan.mjs` | xem `GATES.md` (số liệu chạy lại mỗi lần) |
| Test từng luật quét (mẫu độc hại tổng hợp + mẫu sạch) | `node --test "tests/security/*.test.mjs"` | 103 test, mọi luật trong `RULES` có ít nhất một test làm nó nổ |
| SBOM CycloneDX 1.5 | `node scripts/sbom.mjs` | `dist/sbom.cdx.json`, 132 thành phần (npm, capability, agent, tool, workflow, pack, provider, nguồn upstream đã pin) |
| Bundle phát hành tái lập | `node scripts/release.mjs` | `dist/eba-<version>.tar` + `RELEASE-MANIFEST.json`; hai lần build cho cùng sha256 (có test) |
| Toàn bộ gate | `node scripts/verify-all.mjs` | bảng cuối, không sửa file (có kiểm digest trước/sau) |

Scanner (`scripts/security-scan.mjs`) là **bản tự viết**, lấy cảm hứng từ các *nhóm* phát hiện của Cisco `skill-scanner` (đọc `.sources/` ở mức E2: prompt injection, command injection, exfiltration, hardcoded secrets, obfuscation/ASCII smuggling, supply chain, unauthorized tool use, allowed-tools, file nhị phân/ẩn) và đối chiếu `snyk/agent-scan` về phạm vi (MCP/skills). Không chạy, không cài, không import mã của hai repo đó. Không có điểm số của scanner gốc để so sánh.

Phạm vi quét: `skills agents commands hooks rules industry-packs workflows connectors adapters businesses policies` cộng `packages bin scripts` (mã chạy được). Không quét `.sources/`, `node_modules/`, `dist/`, `tests/` (mẫu độc hại của test nằm trong `tests/security/fixtures/`, loại khỏi quét bằng file đánh dấu `.eba-scan-fixture` và bằng đường dẫn).

Luật (xem `node scripts/security-scan.mjs --list-rules`): INJ (injection, unicode ẩn, base64, HTML comment), NET (URL ngoài `policies/egress-allowlist.yaml`, curl/wget, credential trong URL, primitive mạng trong mã), EXEC (child_process, eval/Function, pipe-to-shell, lệnh phá hoại), FS (ghi ngoài workspace, đường dẫn nhạy cảm), SEC (secret dạng biết trước, entropy, file secret), SKILL (script đóng gói, binary, symlink, file ẩn, cài gói lúc chạy), PERM (tắt hook/phê duyệt, `live_writes_locked: false`, `credentials_access`), SSRF (fetch URL từ input, metadata/file URL, host dựng từ biến), PROV (adapted thiếu SHA/license), TOOLS (allowed-tools quá rộng). Mức: info/low/medium/high/critical; thoát mã 1 nếu còn high/critical chưa được miễn. Miễn trừ chỉ qua `policies/security-scan-ignore.yaml`, mỗi mục bắt buộc `rule`, `path`, `reason` (>=15 ký tự) và `expires` (không quá 1 năm); mục hết hạn/thiếu lý do trở thành finding `SCAN-001` (high).

## 2. Mô hình đe dọa (STRIDE rút gọn) theo thành phần

Ký hiệu: S giả mạo danh tính, T sửa dữ liệu, R chối bỏ, I lộ thông tin, D từ chối dịch vụ, E leo thang đặc quyền. "Đã kiểm" = có test hoặc đã đọc mã (nêu file). "Khoảng hở" xem mục 4.

### 2.1 Chuỗi cung ứng Skills / nội dung (skills, agents, commands, rules, packs)
| | Mối đe dọa | Biện pháp hiện có (đã kiểm) | Còn lại |
|---|---|---|---|
| T/E | Skill adapted chứa chỉ dẫn độc hại, ký tự ẩn, base64, HTML comment | Scanner INJ-001..007, INJ-003/004/005; test cho từng luật; 41/56 capability là `adapted` (19 MIT, 22 Apache-2.0), viết lại tiếng Việt, không chép khối lớn (`docs/adapted-sources/`) | Heuristic: kẻ tấn công có thể diễn đạt khác; chưa có review thủ công từng skill do người; trạng thái `reviewed` chưa phải `approved` |
| T | Nguồn bị đổi sau khi duyệt | PROV-001..004: `adapted` bắt buộc SHA 40 hex, `source_url` chứa SHA, SHA nằm trong `registry/sources.json`; SBOM ghi commit + license | Không tự động so với upstream (không mạng) |
| E | Skill đòi quyền rộng/tắt phê duyệt | TOOLS-001/002, PERM-001/002/003; policy gateway quyết định quyền, không phải văn bản skill (ch.11) | Văn bản skill vẫn có thể "thuyết phục" model; gateway mới là chốt chặn |
| I | Secret trong nội dung | SEC-001/002/003 (+ `validate.mjs`); evidence luôn bị che | Mẫu secret mới chưa biết |
| D | Skill khổng lồ/nhị phân | SKILL-002/004 (binary, file >2MB không quét) | — |
| R | Không biết ai đã duyệt | `provenance`, `status`, SBOM, manifest | Chưa có chữ ký/owner approval (`docs/ROADMAP.md` mục 3) |

### 2.2 Policy gateway (`packages/policy-gateway`)
| | Mối đe dọa | Biện pháp (đã kiểm) | Còn lại |
|---|---|---|---|
| S/E | Giả danh tenant/actor, vượt scope | Token phát bởi gateway, `claimedTenant` sai bị từ chối `TENANT_MISMATCH`, scope + ownership; 65 test gateway, T12/T25/T31 | Authenticator thật chưa có (token cục bộ) |
| E | Prompt injection khiến gọi tool | `origin: untrusted_content` luôn DENY (`gateway.mjs:198`), T11 | Cần model thật để biết agent có cố gọi hay không |
| T | Sửa payload sau khi duyệt | Approval buộc hash payload, TTL, dùng một lần (T09, 65 test) | — |
| R | Mất dấu vết | Audit chuỗi hash, kiểm bằng `Verify hash chain` (T19) | Audit nằm trên file local, không WORM |
| I | Secret trong log | `redact.mjs`, T13 | Redaction dựa mẫu |
| D | Spam tool/budget | Budget cap, rate limit, kill switch theo tenant/agent/tool (T17) | Chưa thử tải |

### 2.3 Connectors / providers (`connectors/`, 11 provider)
| | Mối đe dọa | Biện pháp (đã kiểm) | Còn lại |
|---|---|---|---|
| E/I | Gọi mạng ngoài ý muốn, ghi live | `HttpTransport._gate`: chỉ mode sandbox/live, cần `EBA_ALLOW_NETWORK=1`, cần credential ref, **mọi intent khác read bị từ chối khi `live_writes_locked`**, `redirect: 'manual'`; mặc định `RecordedTransport` fail-closed trên request chưa ghi | **R-01, R-02** |
| S | Webhook giả | HMAC + timestamp + dedupe (Kamra, Zalo, Meta...) theo test provider | Header một số provider là *suy luận* (ghi trong code), chưa kiểm thật |
| I | Secret trong URL/log | Auth qua header, `registerSecret`/`redactText` | — |
| T | Fixture bịa | Fixture có nhãn `source: <url>@<sha>`, loader từ chối nếu thiếu | Fixture là E2, không phải hành vi thật |

### 2.4 Runtime (`packages/runtime`, `packages/orchestration`)
| | Mối đe dọa | Biện pháp (đã kiểm) | Còn lại |
|---|---|---|---|
| E | Chạy CLI ngoài (`CommandAdapter`) | `spawn` args array, `shell:false`, danh sách `allowedCommands` (codex, claude), env bị lọc, cwd riêng, timeout + SIGKILL, giới hạn output (đọc mã, scanner EXEC-001 đã được miễn có lý do) | Chưa chạy với CLI thật (ghi trong file) |
| T | Chạy hai lần / mất trạng thái | Lease, checkpoint, idempotency, fault injection (test runtime/orchestration) | Chưa Temporal/durable thật |
| I | Dữ liệu khách rò vào model ngoài | Mock adapter mặc định | Khi dùng model thật: PDPL, mục 5 |
| D | Vòng lặp/chi phí | Budget, model-policy limits | Chưa đo thật |
| E | Nguồn orchestration bên ngoài | `docs/orchestration/security-notes.md`: Paperclip/AgentTeams có shell adapter, docker socket, telemetry mặc định — **chưa dùng, chỉ spike đọc mã (E2)** | Không được cài trước khi review riêng |

### 2.5 Control Center (`packages/control-center`)
| | Mối đe dọa | Biện pháp (đã kiểm) | Còn lại |
|---|---|---|---|
| S/E | Truy cập không phép | Chỉ bind loopback (`assertLoopbackHost`), token ngẫu nhiên mỗi lần chạy, so sánh hằng thời gian, RBAC theo vai trò | Máy nhiều người dùng: tiến trình khác trên máy đọc được port loopback; token nằm `sessionStorage` |
| T | CSRF / DNS rebinding | Kiểm `Origin` + `Host` theo danh sách (`server.mjs`), không CDN, không tài nguyên ngoài | — |
| I | Lộ secret/PII trên UI | `redactDeep` khi đọc; 22 test | Redaction dựa mẫu; XSS: UI thuần JS, đã có test, chưa fuzz |
| R | Điều khiển (kill switch, duyệt) không có dấu vết | Ghi `controls.jsonl`/audit | — |

### 2.6 CLI + exporter (`bin/eba.mjs`, `packages/cli`, `scripts/export-*.mjs`)
| | Mối đe dọa | Biện pháp (đã kiểm) | Còn lại |
|---|---|---|---|
| T/E | Ghi đè/thoát thư mục khi sync | Từ chối symlink escape và path traversal, conflict exit 3, rollback khi lỗi, có chế độ `--dry-run` (14 test export, 21 test CLI) | Chưa kiểm trên host thật (`docs/compat`) |
| E | Chạy script lạ | `runNode` chỉ chạy script trong repo; `doctor` chỉ `which`/`--version` | — |
| I | Secret vào file sinh ra | Test "không secret trong output"; credential chỉ là ref | — |
| D | Gói tải về | Importer không chạy script, giới hạn kích thước (M01) | Chưa có importer từ mạng (đúng thiết kế) |

## 3. Phát hiện đã xác nhận (chỉ ghi điều đã chứng minh bằng lệnh/đọc mã)

| ID | Mức | Nội dung | Trạng thái | Chủ file |
|---|---|---|---|---|
| R-01 | high | `connectors/providers/sapo/adapter.mjs:10` dựng `https://${store}.mysapo.net/` từ cấu hình mà không kiểm nhãn host. Giá trị như `evil.com/#` đổi đích request và gửi kèm credential (SSRF/credential leak). Chỉ ảnh hưởng khi chạy `sandbox/live` (mặc định chỉ đọc fixture). Scanner: `SSRF-003`. Cách sửa: kiểm `store` bằng `/^[a-z0-9][a-z0-9-]{0,62}$/` trước khi ghép, kèm test. | **Mở**, làm scan fail cho tới khi sửa | agent connectors |
| R-02 | medium | `policies/egress-allowlist.yaml` chỉ được dùng lúc quét (review-time). `HttpTransport` không kiểm host của `baseUrl` theo allowlist ở runtime. | Mở (defense-in-depth) | agent connectors |
| R-03 | info | 5 miễn trừ cho mã chạy lệnh/mạng hợp lệ + 1 mẫu injection mô phỏng (`hotel-demo.mjs`), đều có lý do và hạn 2027-05-28 (`policies/security-scan-ignore.yaml`) | Đã duyệt | — |
| R-04 | low | 5 finding mức low bị hạ vì văn cảnh phòng thủ ("không tắt audit", ví dụ tấn công trong dấu ngoặc). Kẻ viết skill có thể lợi dụng từ phòng thủ để hạ mức. | Chấp nhận, ghi rủi ro | — |

Không phát hiện: ký tự ẩn/bidi/tag, base64 đáng ngờ, secret dạng biết trước, file `.env/.pem/.key`, pipe-to-shell, `live_writes_locked: false`, symlink, binary, script đóng gói trong `skills/`, URL ngoài allowlist (lúc chạy lần cuối).

## 4. Rủi ro còn lại (không xóa được bằng review này)

1. **Heuristic**: scanner không chứng minh an toàn; model có thể bị thuyết phục bởi văn bản tự nhiên không khớp mẫu nào. Chốt chặn thật là policy gateway + approval, và chưa được thử với LLM thật (T11 là mô phỏng bằng luật).
2. **Hook không được host cưỡng chế**: `hooks/hooks.spec.yaml` chỉ là đặc tả; chưa host nào (Claude Code/Codex/Cursor) được thử. Cưỡng chế nằm ở gateway ở tool boundary, không ở hook host.
3. **Không có kiểm thử trên API thật**: mọi provider ở E2 (fixture ghi tay từ tài liệu/mã nguồn). Header/ chữ ký webhook suy luận có thể sai.
4. **Phụ thuộc npm** (`ajv`, `yaml`): không chạy `npm audit` (không có mạng trong quy trình này). SBOM liệt kê để audit sau.
5. **Audit/approval/state là file local** (không mã hóa at-rest, không chống sửa bởi chủ máy), không phù hợp đa người dùng.
6. **Không có pen-test, không fuzz**, không thử tải, không kiểm tra cross-tenant trên hạ tầng thật (chỉ test logic).
7. **Con người**: chưa chốt ai duyệt tài chính/nội dung/khiếu nại (`docs/ROADMAP.md` quyết định 10).

## 5. PDPL (Luật 91/2025/QH15) — mục cần xác nhận (checklist, KHÔNG phải kết luận pháp lý)

Cần luật sư/DPO của doanh nghiệp xác nhận văn bản và hướng dẫn áp dụng hiện hành trước khi dùng dữ liệu khách thật. Các ô dưới đây là câu hỏi cần trả lời, không phải khẳng định tuân thủ.

- [ ] Xác định vai trò (bên kiểm soát / bên xử lý dữ liệu) giữa chủ doanh nghiệp, nhà cung cấp PMS/CRM/kênh nhắn tin, và nhà cung cấp model.
- [ ] Danh mục dữ liệu cá nhân EBA chạm tới (tên, SĐT, email, CCCD/hộ chiếu khi check-in, lịch sử đặt phòng, ảnh chuyển khoản); loại nào là dữ liệu nhạy cảm theo luật.
- [ ] Cơ sở pháp lý và sự đồng ý cho từng mục đích (dịch vụ, marketing); cách ghi nhận/rút lại (xem `policies/consent-optout.yaml`, T18) có đủ không.
- [ ] Thông báo xử lý dữ liệu cho khách và nội dung cần có.
- [ ] Chuyển dữ liệu ra nước ngoài (model API, SaaS ngoài VN): có phải làm hồ sơ/đánh giá tác động không; có thể dùng model chạy trong nước/local không.
- [ ] Đánh giá tác động xử lý dữ liệu cá nhân: có bắt buộc cho quy mô pilot không; ai lập, lưu ở đâu.
- [ ] Thời hạn lưu trữ và xóa (audit, memory, state): đặt TTL, quy trình xóa theo yêu cầu chủ thể (ch.11: memory có TTL và deletion flow, chưa hiện thực đầy đủ).
- [ ] Quyền của chủ thể dữ liệu (truy cập, đính chính, xóa, phản đối) và quy trình phản hồi trong thời hạn luật định.
- [ ] Quy trình báo cáo sự cố rò rỉ dữ liệu (ai, thời hạn, cơ quan nào); đối chiếu `incidents.jsonl` và `docs/release/ROLLBACK.md`.
- [ ] Biện pháp bảo vệ kỹ thuật tối thiểu cần có (mã hóa, phân quyền, nhật ký) so với hiện trạng ở mục 4.
- [ ] Trẻ em/người chưa thành niên, dữ liệu vị trí, sinh trắc học: có xuất hiện trong luồng nào không (nếu có thì chặn trước pilot).
- [ ] Hợp đồng xử lý dữ liệu với từng nhà cung cấp (Zalo, Meta, KiotViet, ...): có điều khoản về mục đích, bảo mật, xóa dữ liệu.
- [ ] Dùng dữ liệu khách để cải thiện Skill/huấn luyện: mặc định **không**; muốn bật phải có căn cứ riêng (ch.11).

## 6. Điều kiện để rà soát này được nâng mức

Chạy lại scanner sau mỗi thay đổi nội dung; xử lý R-01/R-02; E3: chạy `docs/compat/smoke-test-checklist.md` trên host thật và một lần đọc-chỉ trên sandbox provider có credential riêng; E4: test tích hợp tự động sau đó; E5: pilot theo `PILOT-CHECKLIST.md`. Tới lúc đó, không ghi "an toàn" hay "sẵn sàng production".
