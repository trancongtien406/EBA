# ADR-01: Library First — một canonical codebase

- **Status:** accepted-by-owner
- **Date:** 2026-11-28 (theo master doc V1.1)
- **Nguồn:** Master Document V1.1 ch.10

## Context

Master doc ch.1 và ch.10 ghi phương án "Library First, Hybrid Later" đã được chủ dự án đồng ý, ADR-01 "đã chốt về định hướng". Cần một nguồn duy nhất cho Agents, Skills, Commands, Rules, Hooks, MCP, Workflows, Industry Packs và Evaluations để nhiều host AI (Claude Code, Codex, Cursor...) dùng chung, thay vì mỗi host một bản sao lệch nhau.

## Decision

Duy trì một repository Git, một canonical codebase kiểu ECC cho nghiệp vụ doanh nghiệp. Mọi cấu hình host là đầu ra sinh từ canonical (xem ADR-03), không phải nguồn sự thật. Runtime tự động và Control Center chỉ bổ sung sau, khi đạt gate (ADR-02, ROADMAP).

## Consequences

- Chỉ có một nơi sửa nội dung; mọi thay đổi đi qua validate/registry.
- Phải giữ canonical độc lập host; tính năng chỉ có ở một host bị đánh dấu degraded thay vì đưa vào core.
- Chưa có runtime thì chưa có tác vụ 24/7; đó là giới hạn có chủ đích của V0.1–V0.4 (ch.21.6).

## Alternatives

- Server-first / Business OS ngay từ đầu: bị loại cho V0.1–V0.4 (ch.21.7: áp dụng Library First nếu mâu thuẫn với đặc tả platform cũ).
- Mỗi host một repo riêng: dễ lệch nội dung, khó audit.

## Evidence grade

E0 (quyết định định hướng của chủ dự án; không cần bằng chứng kỹ thuật bên thứ ba). Tham chiếu ECC ở mức E1/E2 chỉ để học cấu trúc.

## Links

M01 (registry), D01–D02; kiểm chứng bằng `npm run validate`. Không có test T01–T20 riêng.
