# Hooks

`hooks.spec.yaml` là đặc tả host-neutral các sự kiện hook theo master doc chương 11: mục đích, đầu vào, và quyết định đầu ra (ALLOW, DENY, REQUIRE_APPROVAL, DRY_RUN_ONLY với reasonCode).

## Trạng thái V0.1
- Hook là cơ chế **riêng của từng host**. Repo này **không thực thi** hook nào ở V0.1, ngoài test harness (`tests/`) mô phỏng quyết định policy trên fixture.
- Việc ánh xạ sang Claude Code, Codex, Cursor **chưa được xác minh**; không được coi spec này là bằng chứng rằng host đã chặn được hành vi.
- Policy thực tế nằm ở `policies/` và sẽ do Policy Gateway (M03) enforce ở các giai đoạn sau.
