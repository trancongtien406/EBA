# Commands

Các file trong thư mục này là **đặc tả chuẩn (canonical spec)**: mỗi command là một entrypoint có frontmatter `description`, `argument-hint`, và gọi một capability theo ID. Chúng không phải file chạy được trực tiếp trên mọi host.

Adapter (`adapters/`) dịch các spec này sang định dạng từng host (ví dụ slash command của Claude Code, prompt của Codex/Cursor). Việc ánh xạ sang các host này **chưa được xác minh** trong V0.1.

| Command | Capability | Agent |
|---|---|---|
| eba-research | foundation.market-research | research |
| eba-plan | foundation.task-planning | orchestrator |
| eba-verify | foundation.verification-before-completion | qa |
| eba-quote | hospitality.quote-confirmation | sales |
| eba-book | hospitality.reservation-create | booking |
| eba-pulse | professional.business-pulse | manager |
| eba-content-plan | professional.content-strategy | marketing |
| eba-handoff | meta.agent-ops | supervisor |
| eba-onboard | organization.business-onboarding | orchestrator |
