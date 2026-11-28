# Bảng định tuyến yêu cầu chủ doanh nghiệp -> capability

Adapted từ bảng định tuyến của `smb-router` (Anthropic knowledge-work-plugins, Apache-2.0, SHA ghim trong `registry/sources.json` R003), đổi sang tiếng Việt và theo capability của EBA. Bảng chỉ gợi ý ứng viên cho bước 2 của `meta.eba-router`; bộ lọc cứng (status, scope, tool, risk) luôn áp dụng sau. Khớp từ khóa có dấu/không dấu, không phân biệt hoa thường; ưu tiên dòng khớp dài nhất; hòa thì `id` tăng dần.

Cột "Trạng thái": `có` = capability đã có trong registry; `mới` = capability do nhóm khác đang bổ sung (B2b), router vẫn route tới, nhưng nếu registry chưa có thì bộ lọc loại và trả `NO_CAPABILITY` kèm gợi ý, không bịa.

## Tiền và dòng tiền
| Yêu cầu của chủ (ví dụ) | Capability ID | Risk | Trạng thái | Ghi chú |
|---|---|---|---|---|
| "ai đang nợ tôi", "hóa đơn quá hạn", "đòi tiền khách" | `professional.invoice-chase` | R2 | mới | Soạn nhắc nợ, gửi cần duyệt |
| "làm báo cáo", "theo dõi các chỉ số", "báo cáo định kỳ" | `professional.report-builder` | R1 | mới | Số liệu chỉ từ tool |
| "doanh thu tuần", "hôm nay kinh doanh thế nào" | `professional.business-pulse` | R1 | có | Số liệu từ tool |

## Bán hàng và tăng trưởng
| Yêu cầu của chủ (ví dụ) | Capability ID | Risk | Trạng thái | Ghi chú |
|---|---|---|---|---|
| "xếp hạng lead", "ai nên gọi trước", "phân loại lead" | `professional.lead-triage` | R1 | mới | Chỉ xếp hạng, không ghi CRM |
| "lead nguội dần", "trả lời khách hỏi nhanh", "đừng để sót khách" | `professional.speed-to-lead` | R2 | mới | Phản hồi nhanh; gửi cần duyệt |
| "báo giá công việc", "soạn đề xuất", "hồ sơ thầu", "proposal" | `professional.proposal-builder` | R1 | mới | Giá chỉ từ dữ liệu/tool |
| "cập nhật CRM", "ghi lại cuộc gọi", "CRM lộn xộn" | `professional.crm-autopilot` | R2 | mới | Ghi CRM cần scope; không xóa |
| "cần thêm khách", "đầy phễu", "pipeline đầu-cuối", "quy trình bán hàng", "lead đang ở đâu" | `professional.grow-pipeline` | R2 | có | Ghi CRM cần scope |
| "kéo khách cũ quay lại", "chăm sóc lại khách im lặng" | `professional.reactivate` | R2 | mới | Tôn trọng opt-out |
| "marketing có hiệu quả không", "chiến dịch sinh lời không", "tăng trưởng", "tuần này tăng hay giảm" | `professional.growth-pulse` | R1 | có | Không bịa attribution |
| "nên quảng bá gì", "lên chiến lược nội dung", "chủ đề bài viết" | `professional.content-strategy` | R1 | có | Chỉ chiến lược, không tạo bài |
| "làm nội dung", "soạn bài đăng", "lịch đăng mạng xã hội" | `professional.social-content-engine` | R2 | có | Chỉ nháp; đăng thật là R3 |
| "tìm khách tiềm năng" | `professional.lead-intelligence` | R1 | có | Chỉ dữ liệu hợp lệ, có consent |
| "kiểm tra SEO website" | `professional.seo-audit` | R1 | có | |
| "chạy quảng cáo", "ngân sách ads" | `professional.paid-ads` | R1 | có | Không tự chi tiền |

## Khách hàng và danh tiếng
| Yêu cầu của chủ (ví dụ) | Capability ID | Risk | Trạng thái | Ghi chú |
|---|---|---|---|---|
| "khách nói gì về mình", "đánh giá", "review", "khách bỏ đi" | `professional.review-reputation` | R1 | mới | Trả lời công khai cần duyệt |
| "khách đang bực", "email giận dữ", "đơn hàng sắp có vấn đề" | `professional.ticket-deflector` | R1 | mới | Gửi phản hồi ra ngoài là R2 |
| "khách hỏi tư vấn", "trả lời tin nhắn khách" | `professional.customer-consultation` | R1 | có | Gửi tin ra ngoài là R2 |

## Vận hành và con người
| Yêu cầu của chủ (ví dụ) | Capability ID | Risk | Trạng thái | Ghi chú |
|---|---|---|---|---|
| "xử lý hộp thư", "ngập trong tin nhắn", "dọn inbox Zalo/email" | `professional.inbox-manager` | R1 | mới | Gửi/lưu trữ cần duyệt |
| "nên đặt thêm hàng gì", "tồn kho", "sắp hết hàng" | `professional.inventory-planner` | R1 | mới | Chỉ phân tích; tồn từ tool |
| "viết tin tuyển dụng", "cần tuyển người" | `professional.job-post-builder` | R1 | mới | Đăng tin cần duyệt |
| "tóm tắt buổi sáng", "chuẩn bị ngày", "bắt đầu tuần", "Monday brief", "báo cáo thứ Hai" | `professional.monday-brief` | R1 | mới | Chuỗi business-pulse + việc tuần |

## Nền tảng, hospitality, meta
| Yêu cầu của chủ (ví dụ) | Capability ID | Risk | Trạng thái | Ghi chú |
|---|---|---|---|---|
| "đối thủ đang làm gì", "xu hướng thị trường", "giá thị trường" | `foundation.market-research` | R0 | có | Web của host; không dùng cho giá nội bộ |
| "lập kế hoạch", "chia việc", "làm theo các bước" | `foundation.task-planning` | R0 | có | Thêm khi tác vụ >=3 bước |
| "đã xong chưa", "kiểm tra lại", "xác nhận đã làm" | `foundation.verification-before-completion` | R0 | có | Luôn chạy trước khi báo xong |
| "còn phòng không", "phòng trống ngày..." | `hospitality.availability-check` | R1 | có | `pms.availability_search` |
| "tư vấn loại phòng", "phòng nào hợp gia đình" | `hospitality.room-consultation` | R1 | có | |
| "báo giá", "xác nhận giá cho khách" | `hospitality.quote-confirmation` | R1 | có | Giá chỉ từ `pms.quote_get` |
| "đặt phòng cho khách", "giữ chỗ" | `hospitality.reservation-create` | R2 | có | Cần khách xác nhận giá |
| "đổi ngày", "đổi loại phòng" | `hospitality.reservation-modify` | R2/R3 | có | R3 nếu chênh giá |
| "hủy đặt phòng", "hoàn tiền" | `hospitality.reservation-cancel` | R3 | có | Duyệt riêng khi có phí/hoàn tiền |
| "chăm sóc khách lưu trú cũ" | `hospitality.guest-retention` | R2 | có | Tôn trọng opt-out |
| "công suất phòng", "tỷ lệ lấp đầy", "ngày nào vắng" | `hospitality.occupancy-analysis` | R1 | có | `pms.metrics_daily` |
| "thông tin về doanh nghiệp của tôi", "thiết lập ban đầu", "tôi mới dùng" | `organization.business-onboarding` | R1 | có | Hỏi, không giả định |
| "thư viện có skill nào", "skill này là gì" | `meta.library-guide` | R0 | có | |
| "tôi làm việc này mỗi tuần", "tự động hóa việc này", "tạo agent mới", "kết nối công cụ của tôi" | `meta.agent-builder` | R1 | có | Từ việc lặp lại hoặc connector lạ |
| "vận hành an toàn", "dừng agent", "sự cố" | `meta.agent-ops` | R1 | có | |

## Cặp "trọn gói vs bước đơn" (cụm chung đi về trọn gói)
| Cụm chung đi về | Chỉ đi về capability đơn khi |
|---|---|
| `professional.monday-brief` - "bắt đầu tuần", "báo cáo thứ Hai" | `professional.business-pulse` - "tình hình kinh doanh", "chụp nhanh", "tổng kết thứ Sáu" |
| `professional.grow-pipeline` - "đầy phễu", "tìm khách và soạn tin" | `professional.lead-triage` - "xếp hạng lead", "ai gọi trước" (không đặt lịch) |
| việc lặp lại ("mỗi tuần", "tự động") -> `meta.agent-builder` | việc làm một lần ("làm báo cáo này") -> skill thực hiện tương ứng |

Phân biệt nội dung: đã có brief chiến dịch được duyệt -> `professional.social-content-engine`; còn lại mơ hồ về nội dung ("nên đăng gì") -> `professional.content-strategy` rồi mới tới social-content-engine; nếu chưa rõ có brief chưa, hỏi đúng 1 câu.

## Quy tắc đa ý định
- Yêu cầu nhiều ý ("báo giá rồi đặt luôn"): tách thành chuỗi đọc -> xác nhận -> ghi; thêm `foundation.task-planning` và `foundation.verification-before-completion`.
- Không khớp dòng nào: để model phân loại, kết quả vẫn qua lọc cứng; việc lặp lại mà chưa có skill -> `meta.agent-builder`; nếu vẫn không có -> `NO_CAPABILITY`.
- Yêu cầu ngoài quyền (xóa dữ liệu hàng loạt, gửi tin hàng loạt không consent): `POLICY_DENIED`, không route sang skill khác để vòng.
