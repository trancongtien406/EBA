---
description: Lập kế hoạch task có tiêu chí nghiệm thu
argument-hint: "<goal>"
capability: foundation.task-planning
agent: orchestrator
risk: R0
---
# /eba-plan

Entrypoint gọi capability `foundation.task-planning` (agent đề xuất: `orchestrator`, rủi ro tối đa R0).

## Tham số
<goal>. Bắt buộc: goal.

## Thực hiện
1. Tải capability `foundation.task-planning` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Kế hoạch: task, thứ tự, hợp đồng vào/ra, tiêu chí nghiệm thu.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
