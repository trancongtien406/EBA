# Chính sách của gói travel

`pack-policies.yaml` tham chiếu các chính sách mặc định ở `policies/` (default-deny, risk-levels, approval-rules, consent-optout) và chỉ **siết chặt**: `auto_publish=false`, `auto_refund=false`, `verify_price=true`, `require_booking_confirmation=true`, `live_writes=false`. Workspace (`businesses/<id>/policies/`) chỉ được siết thêm, không được nới.
