---
description: Chuyển hội thoại cho con người
argument-hint: "<conversation_id> <reason>"
capability: meta.agent-ops
agent: supervisor
risk: R2
---
# /eba-handoff

Entrypoint gọi capability `meta.agent-ops` (agent đề xuất: `supervisor`, rủi ro tối đa R2).

## Tham số
<conversation_id> <reason>. Bắt buộc: conversation_id, reason.

## Thực hiện
1. Tải capability `meta.agent-ops` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Tóm tắt chuyển giao và người nhận (inbox.conversation_assign).

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
