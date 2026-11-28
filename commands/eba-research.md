---
description: Nghiên cứu thị trường/đối thủ có nguồn
argument-hint: "<topic> [market] [timeframe]"
capability: foundation.market-research
agent: research
risk: R0
---
# /eba-research

Entrypoint gọi capability `foundation.market-research` (agent đề xuất: `research`, rủi ro tối đa R0).

## Tham số
<topic> [market] [timeframe]. Bắt buộc: topic.

## Thực hiện
1. Tải capability `foundation.market-research` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Brief nghiên cứu: phát hiện, nguồn + ngày truy xuất, mức bằng chứng, giả định.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
