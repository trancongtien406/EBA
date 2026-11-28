# ADR-10: Learning chỉ đề xuất

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.11 và M12: học liên tục có thể làm đổi hành vi nghiệp vụ ngoài tầm kiểm soát.

## Decision

Learning worker chỉ tạo SkillChangeProposal từ feedback đã ẩn thông tin; owner review, chạy regression, tạo version mới, canary, rollback. Không tự đổi policy, bảng giá hay phân quyền. Memory tách theo tenant, có TTL và provenance.

## Consequences

- Không có học tự động ở V0.1 (M12 là P2).
- Cần cơ chế rollback version (T20, chưa chạy).
- Tốc độ cải tiến bị giới hạn bởi review của người.

## Alternatives

- Tự cập nhật Skill khi có feedback: rủi ro hồi quy và injection.
- Không học: bỏ lỡ cải tiến.

## Evidence grade

E0.

## Links

M12; T20; ROADMAP (V0.4+ knowledge, learning về sau).
