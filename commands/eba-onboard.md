---
description: Thiết lập hồ sơ doanh nghiệp mới
argument-hint: "<business_name> [industry]"
capability: organization.business-onboarding
agent: orchestrator
risk: R1
---
# /eba-onboard

Entrypoint gọi capability `organization.business-onboarding` (agent đề xuất: `orchestrator`, rủi ro tối đa R1).

## Tham số
<business_name> [industry]. Bắt buộc: business_name.

## Thực hiện
1. Tải capability `organization.business-onboarding` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Hồ sơ onboarding: dữ kiện còn thiếu, giả định, bước tiếp theo.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
