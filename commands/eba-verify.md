---
description: Xác minh trước khi báo hoàn thành
argument-hint: "[scope]"
capability: foundation.verification-before-completion
agent: qa
risk: R0
---
# /eba-verify

Entrypoint gọi capability `foundation.verification-before-completion` (agent đề xuất: `qa`, rủi ro tối đa R0).

## Tham số
[scope]. Bắt buộc: không.

## Thực hiện
1. Tải capability `foundation.verification-before-completion` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Danh sách lệnh đã chạy, kết quả thật, phần chưa xác minh.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
