# ADR-05: Domain logic xác định; quyền độc lập với model

- **Status:** proposed — design recommendation, not yet validated by tests
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Ch.1 và ch.3: giá, tồn kho, thanh toán, đặt chỗ không được do LLM suy đoán; quyền và giới hạn phải thực thi độc lập model.

## Decision

Giá, thuế, tồn, trạng thái thanh toán, số liệu báo cáo đến từ tool/domain service. Skill phải ghi rõ điều này. Quyết định cho phép/chặn nằm ở policy (default deny), không phụ thuộc lời nhắc cho model. Model chỉ phân loại ý định và soạn văn bản; không cấp quyền.

## Consequences

- Test critical dùng assertion xác định trên trạng thái, không dùng model chấm điểm (M10).
- Skill thiếu dữ liệu phải trả incomplete/handoff thay vì ước lượng.
- Cần fixture và fake clock để tái lập.

## Alternatives

- Để model tự tính giá/tồn: vi phạm ch.1.
- Chỉ dựa prompt để cấm hành vi: không thực thi độc lập.

## Evidence grade

E0.

## Links

M03, M07, M10; T01, T02, T05, T06, T15, T16; policies/default-deny.yaml.
