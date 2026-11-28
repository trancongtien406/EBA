# ADR-12: Hospitality Pack làm vertical slice đầu tiên

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.12, 16, M07: khách sạn có workflow xuyên phòng ban rõ (marketing, lễ tân/đặt phòng, quản lý) và dữ liệu có cấu trúc để mô phỏng. Ch.16 ghi chủ doanh nghiệp thực sự cần workflow nào nhất vẫn là câu hỏi mở.

## Decision

Xây Hospitality Pack trước (industry-packs/hospitality) với 8 capability (room-consultation, availability-check, quote-confirmation, reservation-create/modify/cancel, guest-retention, occupancy-analysis) và ba workflow A/B/C. Chỉ mở rộng ngành khác sau khi chứng minh giá trị; không tạo Skill trùng chỉ để đổi tên ngành.

## Consequences

- Rủi ro thiên lệch thiết kế theo khách sạn; cần giữ lớp core độc lập ngành.
- Không áp dụng logic thuế Ấn Độ của Kamra cho Việt Nam (ch.12).
- Lựa chọn PMS (Kamra hay PMS nội địa) vẫn mở.

## Alternatives

- Bắt đầu bằng đa ngành: loãng nguồn lực.
- Chọn spa/travel trước: backlog B08 xếp các pack này ở V0.8, sau khi V0.4 có demo khách sạn.

## Evidence grade

E0 (pack tự soạn; Kamra/Apaleo ở E1).

## Links

M07; T01–T07 và T14, T18; workflows hospitality.*; industry-packs/hospitality.
