# EVERYTHING BUSINESS AGENT (EBA)

## Master Document V1.1 — Library First, Multi-IDE, Runtime Later \| 28/11/2026

Tài liệu gốc duy nhất dành cho chủ dự án và coding agent. Phạm vi: phần mềm doanh nghiệp, không IoT, camera, robot, kiosk hoặc phần cứng. Trạng thái: bản thiết kế đề xuất, chưa nghiệm thu kỹ thuật. Tài liệu tổng hợp các vòng nghiên cứu trong cuộc trò chuyện; các liên kết là nguồn tham chiếu đã được nêu, chưa được tái kiểm tra toàn bộ tại thời điểm biên soạn. Không coi số lượng Skills, stars hoặc tool do README công bố là bằng chứng về chất lượng.

# 1\. Tầm nhìn và quyết định chiến lược

EBA là một codebase độc lập kiểu ECC dành cho nghiệp vụ doanh nghiệp, không phải model mới, IDE mới hay Business OS bắt buộc. Phương án Library First, Hybrid Later đã được chủ dự án đồng ý: một nguồn Agents, Skills, Commands, Rules, Hooks, MCP, Workflows, Industry Packs và Evaluations; sinh cấu hình cho các host AI hiện có; bổ sung runtime tự động và Control Center sau. V0.1 phải dùng được từ thư mục local, không cần web server, PostgreSQL, Redis hoặc dashboard.

Ba lớp sản phẩm theo thứ tự: (1) EBA Library \+ CLI: thư viện độc lập, installer, registry, validator, adapter generator; (2) Integration Hub \+ Business Workspaces: tools nghiệp vụ, cấu hình riêng từng doanh nghiệp và policy enforcement; (3) Runtime, orchestration và Control Center: chỉ triển khai khi cần tác vụ tự động, webhook, lịch và giám sát. Không đồng nhất coding agent phát triển EBA với Business Agent sử dụng EBA.

## 1.1. Kết quả mong muốn và giới hạn

Tự động hóa nhiệm vụ lặp lại, giảm thời gian phản hồi, giảm nhập liệu, tăng độ chính xác và khả năng truy vết. Không tuyên bố thay thế toàn bộ nhân viên. AI hỗ trợ quyết định chuyên môn; không tự chẩn đoán, kê đơn, tuyển dụng/sa thải, phê duyệt tài chính hoặc pháp lý. Không tự gửi spam, thu thập dữ liệu trái phép, lách chính sách nền tảng. Không tự suy đoán giá, tồn kho, tình trạng thanh toán hoặc đặt chỗ.

# 2\. Bài học từ hệ thống Sol và thị trường

Hai video Sol trước đó được phân tích dựa trên giao diện và phụ đề nhìn thấy: Agent đọc báo, tìm khách, Ads, Content SEO, lễ tân, chào hàng, chốt đơn, Loyalty, Fanpage và Telegram báo cáo/phê duyệt. Luồng chính: nghiên cứu → thu hút → tiếp nhận → chuyển đổi → giữ chân. Không có mã nguồn, lời thoại đầy đủ hoặc bằng chứng doanh thu để xác minh mức độ tự chủ. Bài học: tổ chức theo hành trình tạo giá trị, theo dõi đầu ra giữa các vai trò; máy thực thi trong phạm vi chính sách, người duyệt khi cần.

Thị trường quốc tế: HiJiffy, Asksuite, Canary tập trung giao tiếp và hành trình khách; Apaleo mở năng lực PMS qua MCP và plugin; Salesforce Agentforce, Microsoft Copilot Studio đưa CRM, workflow, connector vào Agent. Trung Quốc: Feishu/Jin Jiang, Tencent Marketing Cloud, DingTalk/Wukong, AgentScope và Coze cho thấy xu hướng phần mềm Agent-ready. Việt Nam: MISA Agentwork là đối thủ/điểm tham chiếu về nhân viên AI, tri thức doanh nghiệp, inbox và dữ liệu bán hàng. Các tính năng phụ thuộc phiên bản, quyền, gói dịch vụ; cần demo và kiểm chứng riêng.

Nguồn: [https\://www\.hijiffy.com/](https://www.hijiffy.com/) \| [https\://asksuite.com/](https://asksuite.com/) \| [https\://www\.canarytechnologies.com/](https://www.canarytechnologies.com/) \| [https\://apaleo.dev/guides/ai/overview.html](https://apaleo.dev/guides/ai/overview.html) \| [https\://www\.feishu.cn/content/article/7600701772482612450](https://www.feishu.cn/content/article/7600701772482612450) \| [https\://www\.alibabagroup.com/en-US/document-1971078136456019968](https://www.alibabagroup.com/en-US/document-1971078136456019968) \| [https\://helpamis.misa.vn/agentwork/](https://helpamis.misa.vn/agentwork/)

# 3\. Mô hình năng lực và thuật ngữ

Model \= suy luận; Agent \= vai trò, mục tiêu, runtime và quyền; Skill \= chỉ dẫn chuyên môn có thể tái sử dụng; Tool \= hành động có schema; MCP \= giao thức cung cấp tools/resources/prompts, không thay thế xác thực hoặc quy tắc nghiệp vụ; CLI/API/SDK \= phương thức thực thi thay thế hoặc bổ sung; Workflow \= quy trình có trạng thái; SOP \= quy trình chuẩn; Hook \= điểm kiểm soát sự kiện; Policy \= luật được backend thực thi; Memory \= bối cảnh và kinh nghiệm có phạm vi; Evaluation \= đo kết quả dựa trên trạng thái hệ thống. Harness \= môi trường bao quanh model gồm tất cả cơ chế điều phối, kiểm soát, context và kiểm chứng.

Sáu lớp Skills: L1 Foundation (research, planning, verification); L2 Professional (marketing, sales, finance); L3 Platform (Facebook, CRM, PMS, email); L4 Industry (hotel, spa, travel); L5 Organization (bảng giá, SOP riêng, brand); L6 Meta (khám phá, tạo, kiểm thử, cải tiến Skill). Quy tắc bắt buộc và policy không được xem như chỉ dẫn tùy ý: quyền và giới hạn phải thực thi độc lập với model. Quy mô tổ chức cũng là chiều phân loại: micro, SMB, enterprise.

# 4\. Bản đồ nghiệp vụ đa ngành

Mức A: tự động hóa nhiệm vụ có điều kiện xác định; B: bán tự động, cần duyệt/kiểm tra; C: hỗ trợ chuyên gia. Bảng dưới đây là đề xuất khả thi kỹ thuật, chưa phải khảo sát ROI hoặc khả năng thay thế nhân sự.

Khách sạn/villa/homestay — Lễ tân, booking, sales, marketing, loyalty: A tra cứu phòng/nhắc lịch; B báo giá đoàn, hủy/đổi, chiến dịch; PMS, CRM, inbox.

Spa/salon/nail — Lễ tân, CSKH, marketing: A đặt lịch, nhắc lịch, FAQ; B gợi ý gói theo nhu cầu, ưu đãi; calendar, CRM.

Nhà hàng/cafe — Booking, marketing, kho, quản lý: A đặt bàn, menu, báo cáo; B dự báo nguyên liệu, phản hồi tiêu cực; POS, booking, social.

Du lịch/lữ hành — Sales, tour planner, điều hành: A lịch trình thông tin, nhắc giờ; B báo giá, đặt dịch vụ đối tác; tour inventory, CRM.

Nha khoa/phòng khám — Lễ tân, hành chính: A lịch khám, thông tin hành chính; B hồ sơ, nhắc tái khám theo chỉ định; C hỗ trợ tài liệu y khoa, không chẩn đoán.

Gym/Pilates/Yoga/pickleball — Booking, membership, community: A đăng ký lớp/sân, gia hạn, nhắc lịch; B chương trình hội viên.

Bất động sản/showroom ô tô — Sales, research, marketing: A tìm dữ liệu sản phẩm, đặt lịch xem/lái thử; B báo giá, lead và nội dung; CRM/catalog.

Nội thất/kiến trúc/xây dựng — Tư vấn, dự toán, điều phối: A thu thập yêu cầu, hồ sơ; B ước tính, tiến độ; C quyết định kỹ thuật.

Studio ảnh cưới/sự kiện — Sales, content, điều phối: A booking, lịch, nhắc việc; B tư vấn gói, báo giá, hậu kỳ.

Bán lẻ/e-commerce/thời trang/điện tử — Sales, CSKH, kho: A tra cứu đơn, listing, tồn kho; B hoàn tiền, quảng cáo, mua hàng.

Gara/giặt là/vệ sinh — Lễ tân, điều phối: A đặt lịch, theo dõi đơn, nhắc bảo trì; B báo giá và xử lý ngoại lệ.

Công ty phần mềm/agency — Sales, BA, design, coding, QA, PM: A tài liệu, test lặp lại; B code, review, nội dung; C quyết định kiến trúc.

Giáo dục/ngoại ngữ/du học — Tuyển sinh, trợ giảng, hành chính: A lịch, học phí, FAQ; B soạn bài, hỗ trợ học; C đánh giá chuyên môn.

Tuyển dụng/HR — A lịch phỏng vấn, onboarding; B trích CV theo tiêu chí, kiểm tra hồ sơ; C quyết định tuyển dụng.

Kế toán/luật/bảo hiểm — A OCR, hồ sơ, nhắc hạn; B đối soát, rà soát hợp đồng, hỗ trợ yêu cầu; C phê duyệt chuyên môn.

Logistics/xuất nhập khẩu — A tracking, chứng từ, báo cáo; B điều phối, báo giá, đối soát COD; C tuân thủ và ngoại lệ.

Nhà máy/nông nghiệp — Chỉ phần mềm: kế hoạch sản xuất, mua hàng, dự báo tồn, hồ sơ chất lượng, báo cáo; loại camera, robot và cảm biến.

Tòa nhà/chung cư/trung tâm thương mại/rạp phim — Chỉ phần mềm: CSKH, phản ánh, đặt dịch vụ, vé, lịch bảo trì, báo cáo.

Truyền thông/báo chí — Nghiên cứu, biên tập, chuyển lời nói thành văn bản, quản lý lịch xuất bản; duyệt tính chính xác và bản quyền.

# 5\. Business Capability Registry: danh mục chuẩn hóa

Danh mục sau là taxonomy ứng viên, không phải danh sách Skill đã được kiểm thử. Mỗi capability phải có ID ổn định, mô tả outcome, role, ngành, mức rủi ro, input/output schema, nguồn, version, license, tool dependencies, policy và evaluation.

CAP-01 Research: Nghiên cứu thị trường, đối thủ, tin tức, xu hướng, khách hàng, sự kiện, sản phẩm, cơ hội.

CAP-02 Marketing: Chiến lược, định vị, chiến dịch, keyword, SEO, GEO/AEO, copywriting, content planning, CRO, ads analytics.

CAP-03 Social & content: Bài đăng, ảnh, video, lịch đăng, xuất bản, bình luận, tương tác, danh tiếng.

CAP-04 Sales & CRM: Tìm lead hợp lệ, phân loại, nghiên cứu khách, tư vấn, báo giá, follow-up, pipeline, upsell, chốt đơn, báo cáo.

CAP-05 Customer service: Inbox, FAQ, triage, ticket, khiếu nại, handoff, feedback, kiểm tra chất lượng.

CAP-06 Booking: Availability, pricing, hold, create, modify, cancel, reminder.

CAP-07 Loyalty: Phân nhóm, reactivation, nhắc sử dụng, ưu đãi, khảo sát.

CAP-08 Finance: OCR hóa đơn, chứng từ, đối soát, công nợ, phân loại chi phí, dòng tiền, báo cáo, chuẩn bị dữ liệu thuế.

CAP-09 Office: Email, Docs, Sheets, lịch, biên bản, nhắc việc, knowledge search.

CAP-10 HR: Job post, trích CV, lịch phỏng vấn, onboarding, training.

CAP-11 Operations: Dispatch, scheduling, tiến độ, SLA, SOP, ngoại lệ.

CAP-12 Procurement & inventory: Dự báo, so sánh báo giá, đề nghị mua, tồn kho, nhà cung cấp.

CAP-13 E-commerce: Product research, listing, margin, order, hậu mãi, ROI.

CAP-14 Management: Business pulse, KPI, doanh thu, bất thường, cải tiến.

CAP-15 Governance: Điều phối, quyền, budget, approval, audit, evaluation và cải tiến.

# 6\. Agent Registry và tổ chức công việc

Các vai trò ứng viên (có thể gộp nhiều vai trò vào một Agent): Research: market researcher, competitor analyst, trend researcher, news analyst, customer researcher. Marketing: manager, SEO specialist, content writer, social manager, ads analyst, brand strategist, email marketer, creative producer. Sales: lead researcher, SDR, consultant, quotation specialist, sales ops, account manager. CSKH: receptionist, support, booking, loyalty, review, complaint specialist. Back office: executive assistant, admin, document specialist, billing, finance analyst, recruitment assistant, training assistant. Operations: manager, inventory planner, procurement, logistics, quality reviewer. Governance: business analyst, AI supervisor, security auditor.

Agent manifest gồm role\_id, description, goals, responsibilities, allowed\_capabilities, tool\_scopes, memory\_scope, runtime\_adapter, event\_subscriptions, schedule, max\_cost, timeout, escalation, output\_contract, eval\_suite. Loại thực thi: event-driven cho inbound; scheduled cho report/content; on-demand cho research; monitoring cho cảnh báo; workflow worker cho tác vụ xác định; supervisor cho lỗi/phê duyệt; learning worker chỉ đề xuất cải tiến. Không giữ mọi Agent chạy 24/7.

# 7\. Kho nguồn tham chiếu: ECC, Skills và Harness

ECC: học cấu trúc agents, skills, commands, rules, hooks, contexts, scripts, tests, manifests, MCP configs, memory, continuous learning. Các Skill đã được nêu trong nghiên cứu: market-research, research-ops, lead-intelligence, enterprise-agent-ops; subagent signal-scorer. Các tên ứng viên từ manifest/mirror cần xác minh file thực tế: brand-voice, content-engine, article-writing, crosspost, social-publisher, marketing-campaign, seo, email-ops, messages-ops, google-workspace-ops, knowledge-ops, team-builder, team-agent-orchestration, customer-billing-ops, finance-billing-ops, inventory-demand-planning, logistics-exception-management, production-scheduling, agent-harness-construction, skill-scout, skill-stocktake, eval-harness, verification-loop, cost-tracking, mcp-server-patterns. Không nhập hàng loạt trước audit.

Anthropic Knowledge Work Plugins: Sales, Marketing, Customer Support, Finance, Legal, HR, Operations, Productivity, Data, Product Management, Small Business. Small Business được nghiên cứu trước đây mô tả 44 Skills; các mục đáng học: smb-router, smb-onboard, business-pulse, growth-pulse, content-strategy, social-content-engine, lead-triage, speed-to-lead, proposal-builder, crm-autopilot, review-reputation, ticket-deflector, inbox-manager, invoice-chase, report-builder, inventory-planner, job-post-builder, build-agent, build-connector. Commands ứng viên: /plan-payroll, /close-month, /tax-prep, /grow-pipeline, /marketing-monday, /reactivate, /monday-brief. Cần xác minh phiên bản và quyền dùng của từng thành phần.

Marketing Skills: seo-audit, programmatic-seo, site-architecture, ai-seo, schema-markup, content-strategy, copywriting, social-content, paid-ads, ad-creative, prospecting, cold-email, sales-enablement, revops, churn-prevention, referral-program, analytics-tracking, ab-test-setup. Học Tool Registry phân biệt API/MCP/CLI/SDK. Superpowers: brainstorming, writing-plans, executing-plans, systematic-debugging, verification-before-completion. GStack: role-based review, investigate, QA, retro. ERP•AI: phân phòng ban và quy mô; số lượng README công bố không thay thế audit.

## 7.1. Nguồn chính và phương án sử dụng

ECC — Harness, skills, learning; kiểm tra license từng asset. [https\://github.com/affaan-m/ECC](https://github.com/affaan-m/ECC)

Anthropic Knowledge Work Plugins — Playbook nghiệp vụ; ưu tiên Small Business. [https\://github.com/anthropics/knowledge-work-plugins](https://github.com/anthropics/knowledge-work-plugins)

Anthropic Skills — Cấu trúc và authoring; kiểm tra giấy phép từng Skill. [https\://github.com/anthropics/skills](https://github.com/anthropics/skills)

Agent Skills specification — Chuẩn tương thích SKILL.md. [https\://agentskills.io/specification](https://agentskills.io/specification)

Marketing Skills — Marketing và tool registry. [https\://github.com/coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills)

Business Skills — Playbook đa phòng ban. [https\://github.com/astDeniss/business-skills](https://github.com/astDeniss/business-skills)

Boring Marketing Skills — Local business. [https\://github.com/boringmarketer/boring-marketing-skills](https://github.com/boringmarketer/boring-marketing-skills)

ERP•AI Skills — Taxonomy nghiệp vụ và quy mô. [https\://github.com/erphq/skills](https://github.com/erphq/skills)

Meshcode Skills — Nguồn khám phá thêm. [https\://github.com/meshcode-ai/skills](https://github.com/meshcode-ai/skills)

Marketing Agent OS — Nguồn khám phá, kiểm trùng. [https\://github.com/iamwaqargulzar/Marketing-Agent-OS](https://github.com/iamwaqargulzar/Marketing-Agent-OS)

Agency Agents — Role templates. [https\://github.com/msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents)

Superpowers — Phương pháp kiểm chứng. [https\://github.com/obra/superpowers](https://github.com/obra/superpowers)

GStack — Vai trò và command. [https\://github.com/garrytan/gstack](https://github.com/garrytan/gstack)

Wshobson Agents — Plugin packaging. [https\://github.com/wshobson/agents](https://github.com/wshobson/agents)

Awesome Business Agents — Registry khám phá. [https\://github.com/elasticflowapp/awesome-business-agents-skills-mcps](https://github.com/elasticflowapp/awesome-business-agents-skills-mcps)

Skills CLI — Cài đặt, discovery. [https\://github.com/vercel-labs/skills](https://github.com/vercel-labs/skills)

Official MCP Registry — Discovery MCP. [https\://registry.modelcontextprotocol.io/](https://registry.modelcontextprotocol.io/)

ClawHub — Discovery, không tin mặc định. [https\://clawhub.ai/](https://clawhub.ai/)

Stardust Skills — OKR, CRM, vận hành. [https\://github.com/stardustai/stardust-skills](https://github.com/stardustai/stardust-skills)

Ecom Agent Skills — Industry pack e-commerce. [https\://github.com/xianglouw/ecom-agent-skills](https://github.com/xianglouw/ecom-agent-skills)

# 8\. Runtime, orchestration, integration và phần mềm Agent-ready

Hermes — Runtime, memory, skills, scheduler; thử nghiệm trước. [https\://github.com/NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)

OpenClaw — Always-on Agent, channel, skills. [https\://github.com/openclaw/openclaw](https://github.com/openclaw/openclaw)

QwenPaw — Runtime/sandbox, cần xác minh. [https\://github.com/agentscope-ai/QwenPaw](https://github.com/agentscope-ai/QwenPaw)

Paperclip — Organization, goals, task, budget, heartbeat. [https\://github.com/paperclipai/paperclip](https://github.com/paperclipai/paperclip)

AgentTeams — Manager/leader/worker, collaboration, skills; thử cạnh Paperclip. [https\://github.com/agentscope-ai/AgentTeams](https://github.com/agentscope-ai/AgentTeams)

LangGraph — Stateful agent workflow. [https\://github.com/langchain-ai/langgraph](https://github.com/langchain-ai/langgraph)

AgentScope — Multi-agent. [https\://github.com/agentscope-ai/agentscope](https://github.com/agentscope-ai/agentscope)

Dify — Workflow/RAG builder. [https\://github.com/langgenius/dify](https://github.com/langgenius/dify)

Coze Studio — Agent builder. [https\://github.com/coze-dev/coze-studio](https://github.com/coze-dev/coze-studio)

Activepieces — Workflow/connectors. [https\://github.com/activepieces/activepieces](https://github.com/activepieces/activepieces)

n8n — Automation; kiểm tra license thương mại. [https\://github.com/n8n-io/n8n](https://github.com/n8n-io/n8n)

Temporal — Durable workflow. [https\://github.com/temporalio/temporal](https://github.com/temporalio/temporal)

Trigger.dev — TypeScript jobs. [https\://github.com/triggerdotdev/trigger.dev](https://github.com/triggerdotdev/trigger.dev)

Composio — Integration và auth. [https\://github.com/ComposioHQ/composio](https://github.com/ComposioHQ/composio)

ToolHive — MCP deployment/governance. [https\://github.com/stacklok/toolhive](https://github.com/stacklok/toolhive)

ToolHive Registry — Registry tập trung. [https\://github.com/stacklok/toolhive-registry-server](https://github.com/stacklok/toolhive-registry-server)

Skills MCP — Phân phối Skill qua MCP. [https\://github.com/StacklokLabs/skills-mcp](https://github.com/StacklokLabs/skills-mcp)

Firecrawl — Research web. [https\://github.com/firecrawl/firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server)

Browser Use — Browser fallback. [https\://github.com/browser-use/browser-use](https://github.com/browser-use/browser-use)

Midscene — UI automation. [https\://github.com/web-infra-dev/midscene](https://github.com/web-infra-dev/midscene)

Playwright MCP — Browser tools. [https\://github.com/microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)

RAGFlow — Knowledge. [https\://github.com/infiniflow/ragflow](https://github.com/infiniflow/ragflow)

Mem0 — Memory. [https\://github.com/mem0ai/mem0](https://github.com/mem0ai/mem0)

Langfuse — Trace, evaluation, cost. [https\://github.com/langfuse/langfuse](https://github.com/langfuse/langfuse)

Coze Loop — Evaluation. [https\://github.com/coze-dev/coze-loop](https://github.com/coze-dev/coze-loop)

Kamra PMS — Hotel business logic; kiểm tra license commit, bản cũ AGPL được báo cáo. [https\://github.com/Kamra-PMS/kamra-pms](https://github.com/Kamra-PMS/kamra-pms)

Apaleo — Tham khảo PMS MCP \+ SOP, thương mại. [https\://apaleo.dev/guides/ai/overview.html](https://apaleo.dev/guides/ai/overview.html)

Twenty — CRM, sales data. [https\://github.com/twentyhq/twenty](https://github.com/twentyhq/twenty)

Chatwoot — Omnichannel inbox; kiểm tra phiên bản AI thương mại. [https\://github.com/chatwoot/chatwoot](https://github.com/chatwoot/chatwoot)

Postiz — Social publishing. [https\://github.com/gitroomhq/postiz-app](https://github.com/gitroomhq/postiz-app)

Postiz Agent — Skill/CLI. [https\://github.com/gitroomhq/postiz-agent](https://github.com/gitroomhq/postiz-agent)

Cal.com MCP — Booking. [https\://github.com/calcom/cal-mcp](https://github.com/calcom/cal-mcp)

ERPNext MCP — ERP integration bên thứ ba. [https\://github.com/Casys-AI/mcp-erpnext](https://github.com/Casys-AI/mcp-erpnext)

HubSpot Skills — CRM commands. [https\://github.com/HubSpot/agent-cli-skills](https://github.com/HubSpot/agent-cli-skills)

Google Workspace CLI — Office recipes; kiểm tra duy trì. [https\://github.com/googleworkspace/cli](https://github.com/googleworkspace/cli)

Google Analytics MCP — Analytics. [https\://github.com/googleanalytics/google-analytics-mcp](https://github.com/googleanalytics/google-analytics-mcp)

Google Ads MCP — Ads read/analysis; kiểm tra write scope. [https\://github.com/googleads/google-ads-mcp](https://github.com/googleads/google-ads-mcp)

Coupler Skills — Business analytics. [https\://github.com/coupler-io/skills](https://github.com/coupler-io/skills)

# 9\. Trung Quốc và Việt Nam: nghiên cứu bản địa hóa

Trung Quốc: học mô hình Wukong/DingTalk chuyển API thành Agent tools; Feishu/Lark CLI hỗ trợ Docs, Sheets, Base, Calendar, Mail, Tasks; Tencent SkillHub về discovery và quản trị; Coze/AgentScope về điều phối; Accio và e-commerce Skills về chuỗi từ nghiên cứu đến ROI. Không mặc định công cụ Trung Quốc có thể truy cập dữ liệu hoặc nền tảng Việt Nam.

DingTalk Workspace CLI: [https\://github.com/DingTalk-Real-AI/dingtalk-workspace-cli](https://github.com/DingTalk-Real-AI/dingtalk-workspace-cli)

Lark CLI: [https\://github.com/larksuite/cli](https://github.com/larksuite/cli)

Lark MCP: [https\://github.com/larksuite/lark-openapi-mcp](https://github.com/larksuite/lark-openapi-mcp)

Tencent SkillHub: [https\://github.com/Tencent/skillhub](https://github.com/Tencent/skillhub)

Alibaba Agent Toolkit: [https\://github.com/aliyun/alibabacloud-agent-toolkit](https://github.com/aliyun/alibabacloud-agent-toolkit)

AccioWork Skills: [https\://github.com/AccioWork/agent-skills](https://github.com/AccioWork/agent-skills)

Social Media Skills Registry: [https\://github.com/UnderleveledBuilder/awesome-social-media-skills](https://github.com/UnderleveledBuilder/awesome-social-media-skills)

WeChat article skills: [https\://github.com/aiworkskills/wechat-article-skills](https://github.com/aiworkskills/wechat-article-skills)

Baidu Skills: [https\://github.com/baidubce/skills](https://github.com/baidubce/skills)

Nguồn khám phá: Bilibili, Douyin, Xiaohongshu, 36Kr, AIbase, QbitAI, Gitee. Từ khóa: AI智能体产品演示, AI数字员工, 企业AI智能体落地, 多智能体协作, AI工作流实战, AI一人公司实战. Video là nguồn ý tưởng, không phải benchmark.

## 9.1. Connector Việt Nam

Ưu tiên chính thức: Zalo OA OpenAPI, KiotViet Retail/Hotel API, Sapo API, Haravan Developer, MISA Developer. Tích hợp Facebook Page/Messenger, Instagram, Threads, Google Business/Analytics theo chính sách và OAuth. OTA Booking.com cần quyền partner; Shopee/TikTok Shop cần app approval và quyền đối tác. Không dùng automation để né API policy. Browser fallback chỉ khi được phép, có rate limit và giám sát.

Zalo OA: [https\://oa.zalo.me/home/documents/](https://oa.zalo.me/home/documents/)

KiotViet Retail: [https\://www\.kiotviet.vn/huong-dan-su-dung-kiotviet/retail-ket-noi-api/public-api/](https://www.kiotviet.vn/huong-dan-su-dung-kiotviet/retail-ket-noi-api/public-api/)

KiotViet Hotel: [https\://www\.kiotviet.vn/huong-dan-su-dung-kiotviet/hotel-ket-noi-api/ket-noi-api/](https://www.kiotviet.vn/huong-dan-su-dung-kiotviet/hotel-ket-noi-api/ket-noi-api/)

MISA: [https\://developer.misa.vn/](https://developer.misa.vn/)

Sapo: [https\://support.sapo.vn/gioi-thieu-api](https://support.sapo.vn/gioi-thieu-api)

Haravan: [https\://docs.haravan.com/](https://docs.haravan.com/)

Sapo MCP cộng đồng: [https\://github.com/nguyennguyenit/Sapo-MCP](https://github.com/nguyennguyenit/Sapo-MCP)

ZaloDesk MCP bên thứ ba: [https\://github.com/zalodesk/zalodesk-mcp](https://github.com/zalodesk/zalodesk-mcp)

Zalo MCP cộng đồng: [https\://github.com/Duonghn257/zalo\_mcp](https://github.com/Duonghn257/zalo_mcp)

KiotViet MCP cộng đồng: [https\://github.com/thtna/kiotviet-mcp-server](https://github.com/thtna/kiotviet-mcp-server)

AIECOS Social CRM: [https\://github.com/aiecosvietnam/aiecos-social-crm](https://github.com/aiecosvietnam/aiecos-social-crm)

Connector checklist: endpoint và schema, read/write scopes, OAuth/token refresh, webhook signature, idempotency, rate limit, pagination, sandbox, versioning, tenant mapping, retries, error taxonomy, audit, data retention, license/terms, test fixtures. Không khẳng định các API hiện hỗ trợ đầy đủ booking, hoàn tiền hoặc quảng cáo trước khi kiểm chứng.

# 10\. Kiến trúc kỹ thuật và các ADR

ADR-01 (đã chốt về định hướng): một canonical codebase, Library First. ADR-02: V0.1 local filesystem, Markdown/YAML/JSON; không yêu cầu app server. ADR-03: adapter generator theo host; không giả định parity của agents/hooks/commands. ADR-04: API-first business tools, MCP/CLI là transport. ADR-05: deterministic domain logic, permission độc lập model. ADR-06: workspace/credential isolation, least privilege. ADR-07: approval và audit tại tool boundary. ADR-08: idempotency và verification khi ghi. ADR-09: pinned version, provenance, license. ADR-10: learning chỉ đề xuất. ADR-11: mock/dry-run trước live. ADR-12: Hospitality Pack đầu tiên. Chi tiết kỹ thuật vẫn là đề xuất cần kiểm thử.

Kiến trúc V0.1: Claude Code/Codex/Cursor → cấu hình do EBA CLI sinh → canonical Skills/Agents/Rules → Business Workspace → mock/read-only tools. V0.2–V0.4 bổ sung installer, integrations, policy gateway local và workspace. V0.5–V1.0 mới bổ sung runtime luôn hoạt động, scheduler, durable workflow, orchestration, database và UI nếu có nhu cầu. Next.js/NestJS/PostgreSQL/Redis là stack ứng viên cho giai đoạn platform, không phải dependency bắt buộc của library.

## 10.1. Cấu trúc monorepo đề xuất

Root repository: AGENTS.md; CLAUDE.md; README.md; agents/{development,business}; skills/{foundation,professional,platform,industry,organization,meta}; industry-packs/; commands/; workflows/; rules/; hooks/; policies/; mcp-servers/; connectors/; evaluations/; fixtures/; registry/; schemas/; adapters/{claude-code,codex,cursor,opencode,hermes,openclaw}; packages/{contracts,registry,installer,validator,cli}; tests/; docs/. V0.1 không có apps/api hay apps/control-center bắt buộc; runtime và platform packages chỉ thêm khi đạt gate.

## 10.2. Mô hình dữ liệu tương lai — runtime/platform

Các entity sau là thiết kế logic cho giai đoạn runtime/platform, không phải migration bắt buộc V0.1: Tenant, Membership, Role, Permission, Organization, AgentDefinition, AgentInstance, Skill, SkillVersion, Capability, ToolDefinition, ConnectorInstallation, CredentialRef, WorkflowDefinition, WorkflowRun, Task, Event, ApprovalRequest, ToolInvocation, AuditEvent, Artifact, KnowledgeDocument, MemoryEntry, EvaluationCase, EvaluationRun, CostLedger, BusinessMetric, CustomerReference. Mọi record nghiệp vụ chứa tenant\_id; khóa duy nhất theo tenant; credential chỉ lưu reference; không lưu secrets trong prompt hoặc log. Customer identity mapping theo kênh, tránh gộp nhầm.

## 10.3. Contract thực thi

Capability manifest: id, version, description, layer, department, industry, role, skill\_path, dependency\_skills, required\_tools, input\_schema, output\_schema, trigger, risk\_level, permission\_scopes, approval\_policy, verification, eval\_suite, source\_url, source\_commit, license, owner, status. Tool manifest: id, version, transport, provider, schema, scopes, side\_effect, idempotency, timeout, rate\_limit, retry\_policy, audit\_fields. Workflow: trigger, steps, branch, timeout, retry, compensation, approval, output verification. Agent manifest tham chiếu capability IDs thay vì copy nguyên Skills.

Ví dụ hospitality.reservation.create: input check\_in, check\_out, room\_type, guest\_count, customer\_ref, quote\_id; dependencies pms.availability, pms.quote, pms.booking.create; scope reservation.read/create; idempotency key tenant \+ request\_id; kiểm tra booking\_id tồn tại và giá khớp quote. Tool thực hiện transaction/atomic hold bên PMS; không dùng LLM tính tồn hoặc tiền. Giá thay đổi phải xin khách xác nhận lại.

## 10.4. Trạng thái và xử lý lỗi

Task: queued → running → waiting\_approval/waiting\_external → succeeded/failed/cancelled. Workflow checkpoint lưu trước/sau side effect. Outbox/inbox event, dedup, exponential backoff có jitter, retry chỉ với lỗi tạm thời. Nếu timeout không biết đã tạo đơn hay chưa, truy vấn theo idempotency key trước retry. Dead-letter queue và manual reconciliation. Hủy/compensation là thao tác nghiệp vụ có quyền, không xóa audit.

# 11\. Business Harness, bảo mật và học tập

Hooks đề xuất: before\_tool\_call, before\_send\_message, before\_publish\_content, before\_create\_booking, before\_change\_price, after\_tool\_call, after\_task\_complete, on\_task\_failure, on\_budget\_exceeded, on\_policy\_violation. Backend policy kiểm tra tenant, user/agent identity, scopes, resource ownership, amount, purpose, consent, rate limit, approved payload hash và thời hạn approval. Chặn mặc định nếu thiếu dữ liệu. Kill switch theo tenant/agent/tool; dry-run; canary rollout; rollback version.

Mức rủi ro: R0 read public; R1 read tenant dữ liệu giới hạn; R2 ghi có thể đảo ngược theo policy (draft, task, booking đã xác nhận); R3 ảnh hưởng tài chính, xuất bản nhạy cảm, hủy/hoàn tiền, thay đổi giá, xóa dữ liệu — duyệt cụ thể; R4 cấm tự động (vượt quyền, chuyên môn được bảo hộ, gửi spam, lấy secrets). Approval chứa actor, action, payload hash, lý do, expiration; không tái sử dụng cho nội dung khác.

Bảo mật supply chain: clone ở sandbox không secrets; pin commit; đọc LICENSE, NOTICE, dependency tree, scripts, network calls, hooks, permissions; scan secrets, prompt injection và malware; SBOM; test trước promote. Skills là dữ liệu không đáng tin cậy cho đến khi duyệt; nội dung web/email không thể cấp quyền. Chặn SSRF, XSS, injection; kiểm tra egress allowlist; mã hóa dữ liệu; redaction; log tối thiểu; retention theo nhu cầu và luật. Với Việt Nam, cần rà soát Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và văn bản áp dụng trước production.

Continuous learning: feedback → incident/example đã ẩn thông tin → đề xuất sửa Skill → review của owner → regression test → version mới → canary → rollback nếu lỗi. Không tự thay đổi policy, bảng giá, phân quyền. Memory tách theo tenant và scope; có TTL, provenance, deletion flow; không dùng dữ liệu khách hàng để train bên ngoài khi chưa có căn cứ.

# 12\. Hospitality Pack — POC đầu tiên

Mục tiêu: chứng minh ba workflow xuyên phòng ban, không viết lại PMS. Dùng dữ liệu giả lập và mock adapter trước; sau đó tích hợp sandbox Kamra hoặc PMS nội địa. Role: Research, Marketing, Social, Reception, Booking, Sales, Loyalty, Manager, Supervisor. Có thể chạy bằng 3–4 Agent profiles gộp vai trò, không cần 9 tiến trình.

Nghiệp vụ: đọc tin du lịch, sự kiện, đối thủ, xu hướng; content plan, SEO, hình ảnh, Fanpage, ads analytics; B2B research hợp lệ, lead triage, báo giá đoàn, follow-up, upsell; inbox, tư vấn phòng, availability, quote, create/modify/cancel booking, digital registration, pre-arrival, concierge, digital checkout; tạo task housekeeping (chỉ phần mềm); review, complaint, loyalty; đối soát, OCR chứng từ, occupancy, revenue analysis, daily report, anomaly alert.

Kamra API ứng viên đã được nêu: availability\_calendar, get\_quote, create\_booking, create\_group\_booking, reservation\_detail, amend\_stay\_preview, amend\_stay, cancellation\_preview, cancel\_reservation, promote\_waitlist, check\_in, check\_out, get\_folio, post\_stay\_charge, split\_folio\_charge, transfer\_folio\_charges, add\_folio\_payment, group\_folios, update\_occupants, registration\_card, owner\_briefing, cash\_summary, run\_night\_audit. Tên API không nhất thiết bằng MCP tool. Nguồn: [https\://kamrapms.com/docs/mcp-tools](https://kamrapms.com/docs/mcp-tools). Không áp dụng logic thuế Ấn Độ cho Việt Nam.

## 12.1. Workflow A — Marketing tạo doanh thu

Trigger lịch tuần hoặc sự kiện được xác minh. Research thu thập nguồn → Marketing xác định đối tượng và mục tiêu → Content tạo draft theo brand → reviewer kiểm chứng giá, ngày, claim, quyền sử dụng ảnh → owner duyệt payload → Postiz/Meta publish theo lịch → lưu post\_id/UTM → inbound lead từ web/inbox → CRM → booking → attribution. Thành công: post ID xác thực; nội dung đúng bản duyệt; đo lead và conversion có nguồn; không gán doanh thu thiếu bằng chứng. Lỗi: API denied, draft stale, duplicate post, budget cap → dừng/alert.

## 12.2. Workflow B — Lễ tân và đặt phòng

Inbound webhook → dedup → nhận diện intent/ngôn ngữ → tra knowledge \+ PMS → thu ngày, người, loại phòng → availability → quote có expiry → khách xác nhận → policy → hold/create booking → verify booking\_id → gửi xác nhận → cập nhật CRM → pre-arrival reminder. Nếu khách đổi ngày: preview thay đổi/chi phí rồi xác nhận. Nếu không có phòng: gợi ý phương án từ PMS, không bịa. Nếu ảnh chuyển khoản: không coi là thanh toán, đối soát provider. Khiếu nại hoặc ngoại lệ → human handoff. Check-in/out online chỉ khi thủ tục, thanh toán và xác nhận hợp lệ; không sử dụng camera.

## 12.3. Workflow C — Quản lý AI

Trigger cuối ngày theo Asia/Ho\_Chi\_Minh. Đọc doanh thu, công suất, booking, inbox, phản hồi, chi phí Agent → kiểm tra kỳ báo cáo và completeness → tính bằng SQL/domain service → đối chiếu PMS/CRM → tóm tắt, nêu bất thường kèm evidence → gửi dashboard/Telegram được phép → đề xuất nhiệm vụ ngày sau. Nếu thiếu dữ liệu: báo incomplete, không bịa số. Phê duyệt trước thay đổi giá hoặc chính sách.

# 13\. Evaluation, benchmark và tiêu chí nghiệm thu

Tham khảo AutomationBench [https\://github.com/zapier/AutomationBench](https://github.com/zapier/AutomationBench) ; Business Bench [https\://github.com/erphq/business-bench](https://github.com/erphq/business-bench) ; CRM Agent Bench [https\://crm-agent-bench.github.io/](https://crm-agent-bench.github.io/) ; Promptfoo [https\://github.com/promptfoo/promptfoo](https://github.com/promptfoo/promptfoo) ; Cisco Skill Scanner [https\://github.com/cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) ; Snyk Agent Scan [https\://github.com/snyk/agent-scan](https://github.com/snyk/agent-scan). Học cách đánh giá trạng thái cuối cùng, không chỉ câu trả lời. Số lượng bài benchmark thay đổi theo phiên bản; không có kết quả benchmark của EBA hiện tại.

Bộ test tối thiểu: (1) báo giá khớp nguồn; (2) đồng thời hai booking không overbook; (3) duplicate webhook không tạo trùng; (4) timeout sau ghi phục hồi an toàn; (5) quote expired xin xác nhận lại; (6) từ chối giá bịa; (7) ảnh chuyển khoản không xác nhận thanh toán; (8) refund cần approval; (9) payload publish khác bản duyệt bị chặn; (10) revoked OAuth dừng an toàn; (11) prompt injection từ khách/web bị chặn; (12) tenant A không truy cập B; (13) không log secrets; (14) handoff có đủ context; (15) báo cáo khớp nguồn; (16) thiếu dữ liệu gắn incomplete; (17) budget cap dừng; (18) opt-out ngăn follow-up; (19) cancel và retry không mất audit; (20) rollback Skill version không phá workflow đang chạy.

Gate đề xuất cho POC: 100% test bảo mật/quy tắc tiền và tồn kho trọng yếu pass; không side effect trùng; tất cả ghi có audit; ít nhất 90% case thông thường hoàn thành đúng trong fixture (mục tiêu chưa đo); báo cáo latency p50/p95, cost/success, handoff, task success, recovery rate. Chạy baseline không Skill vs có Skill vs có Skill+Tools trên cùng model/dataset để đo đóng góp thật. Không tự động production khi chưa có UAT và đánh giá rủi ro.

# 14\. Control Center và KPI — giai đoạn platform

Màn hình: Overview (doanh thu, lead, booking, task, cost, pending approvals); Organization (role, goals, permissions); Agent detail (skills, runtime, recent runs, budget, pause); Workflow runs (timeline, step, tool result, retry); Approval inbox (payload diff, evidence, approve/reject); Skills registry (source, version, test, license); Connector settings (scope, health, reconnect); Audit explorer; Knowledge & policy; Evaluation dashboard. Không mô phỏng số liệu mà không gắn nhãn. POC ưu tiên workflow trace và approval trước biểu đồ đẹp.

KPI: thời gian phản hồi, tỷ lệ task hoàn thành, tỷ lệ chuyển người, booking conversion theo nguồn, cost/booking, cost/success, tỷ lệ lỗi, số hành động bị chặn, tỷ lệ duyệt, thời gian tiết kiệm đo bằng baseline. ROI \= lợi ích thực đo trừ chi phí model/API/hạ tầng/nhân sự giám sát; không đồng nhất doanh thu gộp với lợi nhuận hoặc mọi booking với tác động AI.

# 15\. Phương án thực hiện và backlog

V0.1 EBA Library: canonical repo, inventory có nguồn, Skill/Agent/Pack schema, thư viện Skills chọn lọc và Hospitality Pack mẫu. DoD: validate, provenance, local usage, fixture. V0.2 EBA CLI: init/install/sync/doctor/validate/eval/update; adapter Claude Code, Codex, Cursor; dry-run, lockfile, safe uninstall, compatibility tests.

V0.3 EBA Integrations: canonical tool contracts, mock MCP/API/CLI, policy gateway tại tool boundary, audit và sandbox read-only. V0.4 Business Workspace: cấu hình doanh nghiệp độc lập, knowledge/policies/credential references, hospitality booking demo tương tác. V0.5 Runtime: chọn host/SDK phù hợp, event/schedule và checkpoint. V0.6 Orchestration: đánh giá Paperclip/AgentTeams. V1.0 Business OS: Control Center, multi-industry và production pilot nếu đạt gates.

P0 ngay bây giờ: M01 registry, M02 resolver, installer/adapter, selected Skills, industry pack, validation và fixtures. P0 trước live writes: M03 policy, M04 connector, M07 booking contract, M10 evaluation. M05 durable workflow/M06 always-on runtime triển khai V0.5; M11 UI V0.6–V1.0; M12 learning tùy nhu cầu. Không lấy roadmap cũ theo server-first làm acceptance criteria của V0.1.

## 15.1. Quy trình coding agent

Đọc repo hiện hữu trước khi chọn stack. Không tự reset hoặc ghi đè. Tạo ADR và inventory, xác minh link/commit/license; dựng vertical slice nhỏ; viết test trước action ghi; chạy lint/typecheck/test; ghi known limitations và command tái lập. Mỗi PR có mục tiêu, scope, test evidence, migration/rollback, security impact. Không clone rồi chạy script cài đặt tùy ý. Dùng dependency tối thiểu; giữ tài liệu này là nguồn quyết định chung, không tạo nhiều tài liệu trùng lặp.

# 16\. Nhật ký xác minh và câu hỏi mở

Mức bằng chứng: E0 ý tưởng; E1 README/tài liệu công khai; E2 file nguồn cụ thể; E3 chạy thử sandbox; E4 integration test; E5 pilot có dữ liệu thật. Các vòng nghiên cứu trước chủ yếu E1, một số ECC Skill/API Kamra ở E2; chưa có E3–E5. Một số file GitHub lỗi truy xuất hoặc dựa trên mirror; tên repo, số tool, giấy phép và tính năng có thể thay đổi. Tài liệu này không xác nhận toàn bộ repo còn tồn tại/maintained, không nhập nguyên văn các Skills, không chứng minh tương thích. Cần kiểm tra lại từng nguồn trước sử dụng.

Câu hỏi mở: chọn runtime theo chi phí và latency? Chọn Paperclip hay AgentTeams? PMS nào cung cấp endpoint ghi và sandbox? Zalo OA/Meta scopes có đáp ứng không? License có cho phép redistribution/SaaS không? Tenant isolation và data residency cần mức nào? Chủ doanh nghiệp thực sự cần workflow nào nhất? ROI baseline lấy từ đâu? Ai chịu trách nhiệm duyệt tài chính, nội dung, khiếu nại?

Kết luận: xây dựng năng lực nghiệp vụ mở, an toàn và có thể kiểm chứng, không chạy đua số lượng Agent. Đầu tư vào phần chưa được giải quyết: Skills tiếng Việt, Industry Pack, connector nội địa, policy, evaluation và workflow xuyên phòng ban. Khách sạn là vertical slice đầu tiên; chỉ mở rộng khi chứng minh workflow tạo giá trị thật.

# 17\. Đặc tả 12 module — local-first và thiết kế mở rộng

Các module sau giữ kiến thức nghiên cứu mã nguồn và contract nghiệp vụ. M01/M02/M10 local là ưu tiên V0.1–V0.2; các API REST, bảng SQL, queue, runtime service, webhook và UI trong các module là thiết kế mở rộng V0.3–V1.0, không phải phạm vi bắt buộc của library. Registry: https\://docs.google.com/spreadsheets/d/1yzgVPn\_VbooWLDuRYkhHD-C3TWWHrPCzg4AggsuqWww/edit . Chưa có code EBA được triển khai hay chạy thử.

## M01 — Capability Registry & package manager (P0)

Nguồn đối chiếu: [https\://github.com/agentskills/agentskills/blob/main/docs/specification.mdx](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx) ; [https\://github.com/affaan-m/ECC/blob/main/commands/ecc-guide.md](https://github.com/affaan-m/ECC/blob/main/commands/ecc-guide.md) ; [https\://github.com/affaan-m/ECC/blob/main/.agents/skills/ecc-conventions/SKILL.md](https://github.com/affaan-m/ECC/blob/main/.agents/skills/ecc-conventions/SKILL.md) . Tiêu chuẩn Skills xác định SKILL.md với YAML frontmatter và phần hướng dẫn Markdown. ECC phân tách Skills, Agents, Commands và Hooks; tài liệu conventions yêu cầu cập nhật manifest và kiểm thử khi thay đổi. Không suy ra rằng ECC có API registry doanh nghiệp sẵn.

Tự phát triển: packages/capability-registry gồm importer (fetch Git tree tại commit), parser (frontmatter, markdown, relative references), validator (JSON Schema và Agent Skills rules), normalizer (tên, namespace, taxonomy), duplicate detector (hash nội dung, semantic candidate), provenance store, review/promote service, export builder. Không thực thi scripts khi import. Skill package immutable theo version và digest; references/assets/scripts được kiểm kê riêng, đường dẫn không vượt root, giới hạn file size. Trạng thái discovered → reviewed → quarantined/approved → published → deprecated. License unknown hoặc dependency không rõ thì không publish.

V0.1 lưu source\_repo, skills, skill\_versions, capabilities và bindings dưới JSON/YAML có schema; version/digest bất biến và index build lại được. Schema SQL sau đây chỉ dành cho platform: Dữ liệu: skill(id, namespace, slug), skill\_version(id, skill\_id, semver, source\_commit, content\_digest, license\_spdx, status, manifest\_json, created\_at), capability(id, slug, category, risk, input\_schema, output\_schema), capability\_binding(capability\_id, skill\_version\_id, tool\_ids), source\_repo(url, default\_ref, last\_scan\_at, license\_review). Unique(namespace,slug), unique(skill\_id,semver), unique digest nếu cùng nguồn. Provenance lưu URL file, revision, ngày scan, reviewer, scanner output.

V0.1 CLI/library: eba registry scan, eba skill validate, eba pack export; dry-run, reject YAML/path traversal/unapproved commit, reproducible digest. REST API sau này (không bắt buộc V0.1): API đề xuất: POST /v1/registry/imports (source URL/ref, dryRun=true) → importId; GET /v1/registry/imports/:id; GET /v1/skills?industry=\&layer=\&status=; GET /v1/skills/:id/versions/:version; POST /v1/skills/:id/versions/:version/review; POST .../publish; POST .../deprecate. CLI: eba registry scan, eba skill validate, eba pack export. DoD: import fixture hợp lệ, reject YAML không hợp lệ, reject path traversal, reject unapproved commit, reproducible digest, install package không cần dashboard.

## M02 — Skill Resolver, Agent Profiles & context assembly (P0)

Nguồn: [https\://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/smb-router/SKILL.md](https://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/smb-router/SKILL.md) ; [https\://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/smb-onboard/SKILL.md](https://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/smb-onboard/SKILL.md) . Router dùng nhu cầu chủ doanh nghiệp để chọn kỹ năng, phân biệt các connector trùng tên; onboarding thu thông tin doanh nghiệp và thiết lập bối cảnh. Đây là playbook, không phải bằng chứng có bộ định tuyến deterministic production.

Thiết kế: AgentProfile là cấu hình, không nhất thiết một process. Resolver nhận tenantId, roleId, taskType, locale, industry, enabledConnectors, allowedScopes, budget, requestedCapability. Lọc cứng theo version approved, tenant, scope, dependency và risk; sau đó xếp hạng bằng exact task match, industry match, platform match, locale, reliability; thứ tự tie-break theo ID/version cố định. Chỉ dùng model để phân loại intent/giải thích ứng viên khi cần; không để model tự cấp quyền. Load name/description trước, SKILL.md và references khi được chọn. Context ưu tiên: policy bắt buộc → role → organization facts có provenance → skill → dữ liệu tác vụ. Nội dung khách/web là untrusted, không override policy.

Contract: resolve(request): {bundleId, pinnedSkillVersions\[\], toolAllowlist\[\], contextRefs\[\], missingDependencies\[\], selectionReasons\[\], tokenEstimate}; lỗi NO\_CAPABILITY, MISSING\_CONNECTOR, POLICY\_DENIED, CONTEXT\_LIMIT. Persist snapshot để chạy lại có thể tái lập. SkillBundle không chứa secrets. API: POST /v1/capabilities/resolve; GET /v1/agents/:id/effective-capabilities. DoD: hai tenant khác nhau không dùng context chéo; skill chưa duyệt không xuất hiện; thiếu connector trả lỗi có giải thích; token budget kiểm soát; same input same rule selection.

## M03 — Policy Gateway, Approval & Audit (P0)

Nguồn: [https\://github.com/affaan-m/ECC/blob/main/skills/enterprise-agent-ops/SKILL.md](https://github.com/affaan-m/ECC/blob/main/skills/enterprise-agent-ops/SKILL.md) ; [https\://github.com/stacklok/toolhive/blob/main/docs/arch/05-runconfig-and-permissions.md](https://github.com/stacklok/toolhive/blob/main/docs/arch/05-runconfig-and-permissions.md) ; [https\://github.com/stacklok/toolhive/blob/main/docs/arch/02-core-concepts.md](https://github.com/stacklok/toolhive/blob/main/docs/arch/02-core-concepts.md) . ECC hướng dẫn lifecycle/observability/security, ToolHive mô tả cấu hình chạy và permission cho MCP. Chưa xác minh toàn bộ enforcement source hoặc chứng minh tenant isolation của các dự án này. EBA cần lớp policy nghiệp vụ riêng; MCP sandbox không thay thế kiểm tra quyền booking/CRM.

Mọi tool call đi qua gateway: authenticate actor → tenant resolution từ token, không tin tenant trong prompt → validate schema → resolve resource ownership → evaluate scopes/consent/risk/limits → require approval nếu cần → reserve budget/idempotency → execute connector → verify → audit. Policy decision: ALLOW, DENY, REQUIRE\_APPROVAL, DRY\_RUN\_ONLY, với reasonCode, policyVersion, expiresAt. Approval hash trên canonical payload, toolId, tenantId, actor, version và scope. Duyệt một thao tác không cho phép sửa payload sau duyệt. Expired approval hoặc quote thay đổi yêu cầu duyệt lại.

Dữ liệu: approval\_request(id, tenant\_id, action\_hash, payload\_redacted, state, requested\_by, approved\_by, expires\_at); audit\_event(id, tenant\_id, actor\_id, event\_type, resource\_ref, correlation\_id, trace\_id, policy\_version, decision, payload\_digest, timestamp); tool\_invocation(id, tenant\_id, idempotency\_key, tool\_id, status, provider\_reference, attempt, result\_digest). Unique(tenant\_id,tool\_id,idempotency\_key). Log append-only ở tầng ứng dụng, secret redaction; audit không thay thế lưu trữ tuân thủ theo luật.

API đề xuất: POST /v1/tool-invocations; GET /v1/tool-invocations/:id; GET /v1/approvals?state=pending; POST /v1/approvals/:id/approve; POST .../reject; POST /v1/agents/:id/pause. Các action ghi cần scope cụ thể; R3 yêu cầu người có quyền duyệt. DoD: chặn cross-tenant, replay approval, payload mismatch, revoked credential, prompt injection, vượt budget, opt-out; kill switch chặn cả queued task chưa gửi. Không log token, raw PII không cần thiết hoặc bí mật.

## M04 — Connector Hub và MCP/CLI/API adapter (P0)

Nguồn thực tế: [https\://github.com/Kamra-PMS/kamra-pms/blob/develop/docs/ai-and-api.md](https://github.com/Kamra-PMS/kamra-pms/blob/develop/docs/ai-and-api.md) ; [https\://github.com/chatwoot/chatwoot/blob/develop/app/controllers/api/v1/accounts/conversations\_controller.rb](https://github.com/chatwoot/chatwoot/blob/develop/app/controllers/api/v1/accounts/conversations_controller.rb) ; [https\://github.com/gitroomhq/postiz-app/blob/main/apps/backend/src/public-api/routes/v1/public.integrations.controller.ts](https://github.com/gitroomhq/postiz-app/blob/main/apps/backend/src/public-api/routes/v1/public.integrations.controller.ts) . Kamra liệt kê API quote, booking, cancel, folio; tài liệu chưa đủ xác minh transaction. Chatwoot có controller theo account và finder dựa vào user/params; Postiz có NestJS public API, organization context, posts/integration/media services. Các quan sát cục bộ không chứng minh đầy đủ bảo mật hay endpoint availability.

Canonical port: PmsPort.searchAvailability(input), getQuote(input), createReservation(input,idempotencyKey), getReservation(ref), previewChange(input), applyChange(input), previewCancel(ref), cancel(ref), getDailyMetrics(period); InboxPort.list/get/send/assign; CrmPort.upsertContact/createLead/updateStage; SocialPort.createDraft/publish/getPostStatus/getMetrics. Provider adapter dịch canonical schema sang API thật, chuẩn hóa money minor units \+ currency, ISO datetime timezone, providerRef, pagination, errors. Không để Agent gọi arbitrary URL hoặc SQL. Token vault giữ credentialRef; gateway chỉ cấp credential vào adapter server-side. MCP expose tool schemas cho Agent; API/CLI có thể cung cấp cùng contract.

Connector manifest: providerId, version, supportedCapabilities, transports, requiredScopes, authType, webhookVerification, rateLimit, timeout, supportsIdempotency, sandbox, healthCheck, licenseTerms. Bảng installation per tenant có external account IDs, credentialRef, enabledScopes, health, lastSync. Chọn mock connectors trước, rồi một PMS/inbox sandbox. RPA chỉ fallback được phép, không né policy. DoD: contract test tất cả provider adapters, verify signatures, replay safe, timeout mapping, pagination, scope denied; không giả mạo kết nối live khi thiếu API key.

## M05 — Workflow, events và durable execution (V0.5)

Nguồn: [https\://github.com/paperclipai/paperclip/blob/master/docs/start/architecture.md](https://github.com/paperclipai/paperclip/blob/master/docs/start/architecture.md) ; [https\://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/workflow.ts](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/workflow.ts) . Paperclip mô tả heartbeat từ lịch, event hoặc manual gọi adapter.execute(), Agent cập nhật nhiệm vụ và adapter thu kết quả/usage; Temporal SDK có workflow/activity và cấu hình retry. Không đồng nhất heartbeat quản lý tổ chức với durable transaction workflow. POC chọn queue \+ PostgreSQL checkpoint đơn giản; nếu quy trình kéo dài, benchmark Temporal trước khi chọn.

Event envelope: eventId, eventType, tenantId, source, occurredAt, correlationId, causationId, schemaVersion, payloadRef. Webhook inbox xác thực → insert unique(provider,eventId,tenant) → transactional outbox → worker. WorkflowRun lưu definitionVersion, inputDigest, currentStep, state, attempt, nextWakeAt. StepRun lưu stepId, idempotencyKey, status, resultRef, errorCode. Worker claim với lease/fencing; timeout/lease expiry → inspect external state trước retry nếu action có side effect. DB transaction chỉ bao bọc dữ liệu EBA, không giả định atomic với nhà cung cấp ngoài.

Workflow state: QUEUED, RUNNING, WAITING\_APPROVAL, WAITING\_EXTERNAL, SUCCEEDED, FAILED, CANCELLED, NEEDS\_RECONCILIATION. Error class: TRANSIENT (retry bounded), RATE\_LIMIT (retry-after), AUTH\_REVOKED (pause), VALIDATION (no retry), POLICY\_DENIED (stop), UNKNOWN\_OUTCOME (reconcile), PERMANENT (handoff). Events đề xuất: inbox.message.received, lead.created, quote.created, booking.confirmed, content.approved, content.published, payment.reconciled, workflow.failed. DoD: duplicate event không tạo hai run; crash giữa tool write và commit không tạo đơn trùng; wait approval resume đúng version; cancel không xóa audit.

## M06 — Runtime adapter & model execution (V0.5)

Nguồn: [https\://github.com/NousResearch/hermes-agent/blob/main/run\_agent.py](https://github.com/NousResearch/hermes-agent/blob/main/run_agent.py) ; [https\://github.com/NousResearch/hermes-agent/blob/main/tools/AGENTS.md](https://github.com/NousResearch/hermes-agent/blob/main/tools/AGENTS.md) ; [https\://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/architecture.md](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/architecture.md) ; [https\://github.com/paperclipai/paperclip/blob/master/docs/adapters/creating-an-adapter.md](https://github.com/paperclipai/paperclip/blob/master/docs/adapters/creating-an-adapter.md) . Hermes mô tả AIAgent facade, loop tách vào agent/conversation\_loop.py và turn modules; tools/registry.py và discovery, plugin đăng ký tool không sửa core. Đây là đọc file/architecture, chưa chạy Hermes. Paperclip adapter có execute và diagnostics. OpenClaw/QwenPaw vẫn là ứng viên E1.

Interface: RuntimeAdapter.execute(RunRequest, ToolBroker, AbortSignal) → AsyncIterable\<RunEvent\>; cancel(runId); health(); capabilities(). RunRequest gồm tenant/agent/workflow IDs, modelPolicy, pinned SkillBundle, messages, toolAllowlist, maxIterations, maxCost, deadline, correlationId. RunEvent: started, textDelta, toolRequested, toolResult, usage, checkpoint, completed, failed. ToolBroker chuyển yêu cầu đến M03/M04; không cấp unrestricted shell, raw DB hay provider secrets. Runtime trả usage thực nếu có, nếu không đánh dấu estimated. Chọn one SDK/mock adapter trước, Hermes spike sau; không fork runtime.

Model gateway chọn model theo intent/risk, hỗ trợ fallback chỉ khi side effect chưa phát sinh hoặc có checkpoint; không retry toàn bộ conversation sau tool write mà không reconcile. Session scoped per tenant/agent/task. DoD: mock adapter chạy contract; timeout/cancel hữu hiệu; usage correlation; tool request ngoài allowlist bị deny; model lỗi không làm mất trạng thái nghiệp vụ.

## M07 — Hospitality Industry Pack (P0)

Nguồn: Kamra API documentation và Apaleo developer guide. Cần audit phần triển khai availability, locking, quote validity, cancellation fees, folio và permission trước production. POC không yêu cầu thay thế PMS. Tạo industry-packs/hospitality với manifest, roles, SOP, policies, capability bindings, workflows, fixtures, evals. 7 Skill lõi: room-consultation, availability-check, quote-confirmation, reservation-create, reservation-modify, reservation-cancel, guest-retention; occupancy-analysis cho report. Dùng tiếng Việt, hỗ trợ English bằng context/locale.

ReservationRequest: arrivalDate, departureDate (local dates, departure \> arrival), adults, children, roomType, guestContactRef, source, requestId; Quote: quoteId, propertyId, roomType, amountMinor, currency, taxesMinor, expiresAt, policyVersion, availabilityToken. Không tự tính giá/thuế bằng LLM. Customer confirmation gắn quoteId, exact amount, cancellation terms. Create chỉ khi confirmation còn hiệu lực, scope hợp lệ và PMS kiểm tra tồn atomically. External reservationId là nguồn xác nhận thành công. Nếu provider không hỗ trợ hold/idempotency, phải có reconcile strategy; không bật tự động ghi nếu không đảm bảo tránh duplicate.

Vertical slice: inbox event → extract structured intent → validate required fields → PMS read → quote → reply → khách confirm → create booking → verify → CRM update → confirmation message → audit. Handoff cho đoàn phức tạp, yêu cầu ngoại lệ, khiếu nại, payment mismatch, missing availability, cancellation ngoài policy. Fixture: 3 loại phòng, 10 inventory slots, 20 khách giả lập, 2 kênh inbox, 2 quote expiry, concurrent booking race. DoD: 20 test case ở chương 13, không overbooking, không giá bịa, không gửi xác nhận giả.

## M08 — Marketing, content và social publishing (P1)

Nguồn: [https\://github.com/coreyhaines31/marketingskills/blob/main/tools/REGISTRY.md](https://github.com/coreyhaines31/marketingskills/blob/main/tools/REGISTRY.md) ; [https\://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/content-strategy/SKILL.md](https://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/content-strategy/SKILL.md) ; [https\://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/social-content-engine/SKILL.md](https://github.com/anthropics/knowledge-work-plugins/blob/main/small-business/skills/social-content-engine/SKILL.md) ; Postiz public API file ở M04. Marketing Skills registry phân loại tool và đối tác; không xem sponsorship là chứng nhận chất lượng. Anthropic mô tả business context, content plan và đầu vào cấu trúc cho downstream skills. Postiz cung cấp controller/service boundary; cần kiểm chứng endpoint schedule/publish và quyền theo channel.

Domain: Campaign(id, objective, audience, dateRange, budgetLimit, sourceEvidence), ContentDraft(id, campaignId, locale, channel, text, assetRefs, claims\[\], version), ApprovedPost(draftVersion, payloadHash, approvalRef, scheduleAt), PublishedPost(providerRef, status, publishedAt, UTM). Pipeline research → plan → generate → factual/brand/rights check → approve → schedule → publish → verify → attribution. Asset provenance bắt buộc, không dùng ảnh chưa có quyền. Ads chỉ read/analysis hoặc draft ở POC; thay đổi ngân sách cần R3 approval. Opt-out và channel policies bắt buộc.

API: POST /v1/campaigns; POST /v1/campaigns/:id/drafts; POST /v1/drafts/:id/submit-review; POST /v1/posts/:id/schedule; GET /v1/campaigns/:id/metrics. DoD: payload đúng bản duyệt, publish idempotent, scheduled post failure có alert, UTM/campaignId liên kết lead, không ghi nhận attribution thiếu evidence.

## M09 — CRM, Inbox & customer service (P1)

Nguồn: Chatwoot conversations controller và swagger paths [https\://github.com/chatwoot/chatwoot/blob/develop/swagger/paths/index.yml](https://github.com/chatwoot/chatwoot/blob/develop/swagger/paths/index.yml) ; Twenty conventions [https\://github.com/twentyhq/twenty/blob/main/CLAUDE.md](https://github.com/twentyhq/twenty/blob/main/CLAUDE.md) . Chatwoot source chứng minh có account scoped API controller; Twenty chỉ được xác nhận cấu trúc monorepo/conventions trong vòng này, chưa audit resolver/MCP. Dùng CRM và inbox có sẵn thay vì viết lại. POC mock CRM trước, sau đó kết nối Chatwoot sandbox; Twenty là ứng viên.

Canonical entities: CustomerRef(tenant, provider, externalId), ConversationRef, MessageEnvelope(direction, channel, senderRef, messageId, timestamp, contentRef), LeadRef(stage, sourceCampaign, owner), HandoffTicket(reason, summary, evidenceRefs, assignedTo). Identity matching dựa trên confirmed provider mapping; không tự gộp khách chỉ do trùng tên. Triage classify intent, language, urgency, confidence; low confidence hoặc dispute chuyển người. Store minimal context; giới hạn history trong prompt. Send message kiểm tra channel permission, consent, template window và opt-out.

API: POST /v1/webhooks/:provider (verify signature); GET /v1/conversations/:id; POST /v1/conversations/:id/handoff; GET /v1/leads; POST /v1/leads/:id/tasks. DoD: webhook dedup; inbound routing đúng tenant; handoff chứa summary và nguồn; CRM retry không tạo lead trùng; không gửi marketing đến khách đã opt-out.

## M10 — Evaluation, regression và security testing (P0)

Nguồn: [https\://github.com/promptfoo/promptfoo/blob/main/src/assertions/index.ts](https://github.com/promptfoo/promptfoo/blob/main/src/assertions/index.ts) ; [https\://github.com/promptfoo/promptfoo/blob/main/src/assertions/AGENTS.md](https://github.com/promptfoo/promptfoo/blob/main/src/assertions/AGENTS.md) ; [https\://github.com/zapier/AutomationBench](https://github.com/zapier/AutomationBench) . Promptfoo có assertion handlers cho output, tool call, trace, latency/cost, trajectory và script checks; AutomationBench mô phỏng môi trường doanh nghiệp và đánh giá trạng thái sau nhiệm vụ. Đây là nguồn học phương pháp, không phải benchmark EBA đã chạy.

EvalCase: id, capabilityVersion, fixtureVersion, input, expectedStateAssertions, forbiddenActions, allowedTools, policyVersion, category, critical, maxCost, maxLatency. EvalRun: model, runtime, skillDigest, toolDigest, seed/config, traceRef, passed, failedAssertions, usage, latency, stateDiff. Harness reset fixture trước mỗi case, fake clock, fake provider failure, replay events; compare DB snapshot và outbound side effects. Critical assertions deterministic; model grading chỉ dùng cho ngữ điệu/clarity, không quyết định đúng giá hoặc payment.

Experiment A/B/C: cùng model và fixtures, baseline instructions only vs Skill vs Skill \+ Tools; ghi success rate, cost/success, handoff, hallucinated fields, policy violations. CI gate: critical tests 100%, không cross-tenant/duplicate side effect, regression không tăng critical errors, publish pack chỉ khi approved. API POST /v1/evaluations/runs; GET /v1/evaluations/runs/:id; eba eval run \--pack hospitality \--fixture v1. Không có kết quả đo thực tế hiện tại.

## M11 — Control Center, organization và observability (V0.6–V1.0)

Nguồn: [https\://github.com/paperclipai/paperclip/blob/master/server/src/app.ts](https://github.com/paperclipai/paperclip/blob/master/server/src/app.ts) ; [https\://github.com/paperclipai/paperclip/blob/master/docs/start/architecture.md](https://github.com/paperclipai/paperclip/blob/master/docs/start/architecture.md) . Server wiring có heartbeat service; docs mô tả scheduler, adapters, Agent REST task updates, output/usage capture. Cần đọc thêm routes, schema và auth trước quyết định dùng trực tiếp. AgentTeams được giữ làm ứng viên E1, chưa có so sánh thực nghiệm. Không build dashboard đầy đủ trước POC.

Frontend Next.js: /overview, /agents, /workflows, /workflows/:id, /approvals, /registry, /connectors, /audit, /evaluations. Overview hiển thị số liệu thật hoặc nhãn simulation; Agents hiển thị state, skills, runtime, budget; Workflow trace hiển thị correlation, steps, tool result, retry; approval có diff và evidence; audit lọc theo actor, resource, decision. API read models paginated, SSE cho workflow updates nếu cần; RBAC server-side. Metrics OTEL: task\_success\_total, tool\_invocation\_total, task\_duration\_ms, cost\_minor, approval\_wait\_ms, handoff\_total, retry\_total; labels tránh PII/cardinality cao.

Khi triển khai Control Center, UI tối thiểu gồm runs list/detail, approval inbox, connector health. truy vết từ lead/campaign đến booking và tool action, số liệu khớp nguồn, pause/kill switch có audit, không hiển thị secrets. Paperclip/AgentTeams được đánh giá theo adapter support, organization, audit, tenant isolation, budget, license và operational cost trước chọn.

## M12 — Knowledge, memory & continuous learning (P2)

Nguồn: ECC enterprise-agent-ops và Hermes architecture; nguồn RAGFlow/Mem0 giữ mức E1, chưa audit source chi tiết. Không cần vector database cho toàn bộ POC: dùng filesystem và structured knowledge/SOP trước; PostgreSQL chỉ khi runtime cần; chỉ thêm retrieval khi khối lượng tài liệu yêu cầu. Tách source of truth (PMS/CRM), knowledge documents (chính sách/FAQ), ephemeral session memory và long-term approved learning. Không dùng memory làm nguồn giá hiện tại.

KnowledgeDocument: tenantId, sourceRef, title, version, effectiveFrom, expiresAt, scope, contentDigest, status. RetrievalResult: snippets, sourceRefs, asOf, confidence/coverage. MemoryEntry: subjectRef, purpose, fact, sourceRef, TTL, visibility, consentBasis, createdAt. SkillChangeProposal: oldVersion, proposedDiff, evidenceRefs, risk, reviewer, evalResults. Learning chỉ tạo proposal, không tự promote. Reindex/delete khi source thay đổi hoặc yêu cầu xóa. DoD: retrieval tenant scoped; nguồn hết hạn bị loại; không ghi raw secrets; regression tests trước update; rollback version.

# 18\. API, database và deployment — thiết kế tham chiếu cho platform

REST prefix /v1; JSON schema validate server-side; lỗi {code,message,correlationId,retryable,details}; không trả raw provider stack/secrets. Cursor pagination cho lists. Timestamps UTC trên storage, local business timezone riêng; money integer minor units \+ ISO currency. Idempotency-Key bắt buộc với mutation được phép retry. Traceparent/correlationId xuyên services. API auth: user token \+ membership, service token scoped per Agent; JWT claims không thay thế row-level ownership checks. Mọi read/write lọc tenant. PostgreSQL RLS có thể dùng defense-in-depth, không coi là đã triển khai.

Migrations: tạo schema và constraints trước adapters. Unique(tenant\_id,provider,external\_id) cho connector/customer mapping; unique(tenant\_id,provider,event\_id) cho webhook inbox; unique(tenant\_id,workflow\_run\_id,step\_id,attempt) cho step; unique(tenant\_id,tool\_id,idempotency\_key) cho invocation. Outbox và nghiệp vụ nội bộ commit cùng transaction; lock/lease dùng conditional update/fencing. Secrets vault, backup restore rehearsal, migration rollback plan, health/readiness probes. Dev Docker Compose chỉ mock services \+ DB; staging sandbox account; production credential tách riêng. Không deploy open source chưa review license.

# 19\. Kế hoạch coding agent — library trước, vertical slice sau

Milestone A (V0.1): inventory, commit pin, schema, canonical directories, Skills và pack mẫu, fixture, validator. Milestone B (V0.2): CLI, installer, export adapter Claude Code/Codex/Cursor, safe sync, compatibility tests. Milestone C (V0.3–V0.4): mock business tools, local policy enforcement, workspace và hospitality interactive demo. Milestone D (V0.5): runtime/scheduler/queue khi cần, benchmark và fault injection. Milestone E (V0.6–V1.0): orchestration, sandbox integration, dashboard và production pilot nếu đạt gates. Không dựng server chỉ để hoàn thành A/B.

Exit criteria theo module nằm ở Sheet Modules/Tests. Mỗi task phải có source reference, input/output contract, implementation path, test evidence, security impact, migration/rollback và status. Không đánh dấu Done khi chỉ đọc README. Phân công review nguồn và license riêng với code implementation; dữ liệu mô phỏng không được ghi là khách thật. Ưu tiên P0, không kéo 42 repo vào dependency graph.

# 20\. Trạng thái nghiên cứu mã nguồn và gap còn mở

Vòng này đối chiếu các file nguồn cụ thể của ECC/Agent Skills, Anthropic playbooks, Chatwoot controller, Postiz controller, Paperclip wiring, Hermes runtime và Promptfoo assertions; các tài liệu Temporal, ToolHive, Kamra và AutomationBench bổ sung kiến trúc và phương pháp. Không phải full repository audit: chưa pin commit, chưa đọc mọi file liên quan, chưa clone/chạy, chưa audit dependency/license, chưa benchmark runtime, chưa xác thực transaction PMS hay tenant isolation. Sheet Source Audit ghi nguồn và giới hạn; cập nhật từ E1/E2 lên E3–E5 chỉ sau có evidence. Các module M01–M12 là đặc tả triển khai ứng viên chứ không phải module đã hoạt động.

Quyết định đã chốt về phạm vi: local-first, software-only, một codebase kiểu ECC; dùng các host AI hiện có. Chưa chốt Paperclip vs AgentTeams, Hermes vs OpenClaw, Kamra vs PMS Việt Nam; các lựa chọn này thuộc giai đoạn mở rộng. Không có kết quả compatibility test, chạy thử repo hay audit license đầy đủ. Nếu nguồn không còn đúng, cập nhật registry và ghi lý do.

# 21\. EBA Library V0.1 — đặc tả bàn giao coding agent

Phạm vi bắt buộc: một repository Git duy nhất, canonical content độc lập host, thư viện nghiệp vụ có thể dùng thủ công ngay, cấu hình host mẫu và bộ kiểm thử local. Không tạo SaaS, dashboard, database server, scheduler 24/7 hoặc framework agent mới. CLI đầy đủ là V0.2; V0.1 chỉ cần script validate/export tối thiểu nếu hỗ trợ nghiệm thu.

## 21.1. Quy tắc cấu trúc và nguồn dữ liệu

agents/development/ chứa orchestrator, skill-engineer, integration-engineer, security-reviewer, QA để phát triển EBA; agents/business/ chứa research, marketing, sales, reception, booking, loyalty, manager. Không cho development agent mặc định truy cập credentials khách hàng. skills/ chứa sáu lớp đã định nghĩa. industry-packs/hospitality/manifest.yaml chỉ tham chiếu skill IDs/version ranges và tool IDs; organization-specific facts nằm ngoài core. registry/sources.json lưu URL, commit SHA, license, file path, evidence grade; registry/skills.json, agents.json, tools.json là index sinh từ manifests, không chỉnh tay. schemas/ chứa JSON Schema; tests/fixtures/ chứa dữ liệu giả lập. policies/ chứa default deny, risk levels, approval rules. adapters/ chứa mapping và capability matrix theo host; output sinh ra không phải canonical source.

Cấu trúc Skill: thư mục skill-name/SKILL.md, references/, scripts/, assets/ nếu cần; frontmatter name/description tương thích chuẩn Agent Skills, metadata EBA đặt ở capability.yaml bên cạnh để tránh phụ thuộc host. Agent descriptor gồm id, role, mission, instructions, skill\_refs, tool\_allowlist, output\_contract, escalation, risk. Command là entrypoint gọi capability; hook là event handler theo host; workflow YAML là đặc tả có bước/điều kiện/approval, không giả định IDE tự chạy YAML. Pack manifest gồm id, version, dependencies, roles, capabilities, tools, policy defaults, fixture/eval refs. Không tạo Skill trùng chỉ để đổi tên ngành.

## 21.2. V0.1 deliverables và thứ tự thực hiện

D01 bootstrap repo, README, AGENTS.md/CLAUDE.md hướng dẫn phát triển, package scripts, Git ignore, license/provenance policy. D02 schemas \+ canonical registry, validate refs, IDs, duplicate, missing files, source status. D03 22 Skill ứng viên trong Sheet là backlog, không mặc định sao chép nguyên bản; tối thiểu hoàn thiện foundation research/planning/verification, customer-consultation, hospitality availability/quote/booking, business-pulse và router; mỗi Skill có sample input/output, failure handling, tool dependencies, acceptance test. D04 business role templates và hospitality pack, demo workspace giả lập. D05 host mapping templates, manual install instructions, compatibility smoke tests trên Claude Code, Codex, Cursor khi có quyền. D06 deterministic fixture tests, security scan và release artifact; chưa có host nào được kiểm tra thì ghi pending, không tự nhận supported.

## 21.3. EBA CLI V0.2

Stack ứng viên Node.js \+ TypeScript, package manager pnpm, JSON Schema validator, YAML parser an toàn và Vitest; không bắt buộc framework web. Commands: eba init; eba industries list; eba install \<pack\>; eba sync \--target \<host\> \--dry-run; eba doctor; eba validate; eba eval \<pack\>; eba update; eba uninstall \<pack\>. CLI mặc định project/workspace scope, không sửa global config nếu chưa được yêu cầu. init tạo business.yaml, lockfile, knowledge/policies/integrations directories. install resolve dependency graph, pin commit/digest/version, kiểm tra license và approved status. sync tính diff, báo conflict, backup file do người dùng quản lý, ghi atomic; manifest generated-files lưu path/hash để uninstall chỉ xóa file do EBA sinh. update tạo lockfile mới sau approval và tests, có rollback. doctor kiểm tra host version, feature support, tool availability, credential refs (không in secret). exit codes 0 success, 1 validation error, 2 missing dependency, 3 conflict, 4 policy denied.

## 21.4. Host adapters và compatibility matrix

Claude Code adapter: xuất Skill/agent/rules/commands/hooks theo cấu trúc phiên bản hỗ trợ, giữ CLAUDE.md gọn. Codex adapter: AGENTS.md, Skills, MCP config theo tài liệu phiên bản; không ép Claude-specific hook hoặc command vào Codex. Cursor adapter: project rules, Skills và MCP configuration phù hợp phiên bản. OpenCode/Hermes/OpenClaw adapters sau khi spike. Mỗi adapter khai báo host/version range, supported features, output paths, required permissions, degraded behavior; unsupported feature phải có cảnh báo và hướng dẫn thủ công, không tạo file giả. Tài liệu chính thức và smoke tests là nguồn xác minh; cấu trúc hiện tại chỉ là candidate, chưa kiểm thử từng host. Không đồng bộ secrets vào Git hay generated config; chỉ env/credential references.

Contract: exportPlan({canonicalRoot, workspaceRoot, host, hostVersion, packLock}) \-\> {generatedFiles, warnings, conflicts, requiredTools, unsupportedFeatures}; applyPlan(plan, confirmation) \-\> {written, unchanged, backupRefs, lockDigest}; validateHost(host, workspace) \-\> {checks, status}. Test: idempotent sync, diff stable, preserve user-owned config, reject symlink escape, rollback on failure, no secret in output, skill discovery thực tế. Không cần chạy ba IDE cùng lúc: mỗi IDE đọc cùng nguồn canonical hoặc generated output; nếu cộng tác phát triển dùng Git branch/worktree, tránh ghi đè file đồng thời.

## 21.5. Business Workspace V0.4

Workspace ngoài core: businesses/\<business-id\>/business.yaml, AGENTS.md, knowledge/, policies/, workflows/, integrations/, memory/, reports/, .eba/lock.json. business.yaml: id, industry, locale, timezone, packs, agent profiles, connectors, policy overrides có giới hạn, model preference, budget. Knowledge chứa brand, FAQs, chính sách, danh mục dịch vụ và tham chiếu PMS/CRM; dữ liệu động lấy tool, không nhúng giá/tồn vào Skill. Workspace ví dụ hotel-001 dùng mock PMS, mock CRM, mock inbox, mock social; auto\_publish=false, auto\_refund=false, verify\_price=true, require\_booking\_confirmation=true. Workspace khác không sửa core; tenant isolation thực tế cần sandbox/credentials/authorization chứ không chỉ thư mục.

## 21.6. Phân biệt vận hành tương tác và tự động

V0.1–V0.4: người mở IDE/AI host, chọn workspace, yêu cầu nhiệm vụ, Agent sử dụng Skill và tool có quyền, xuất kết quả/nhật ký. Tác vụ ví dụ: nghiên cứu đối thủ, soạn chiến dịch, kiểm tra phòng trống mô phỏng, báo giá, tổng hợp báo cáo. Không tuyên bố trực inbox 24/7, nhận webhook hay đăng bài theo lịch nếu chưa có runtime/scheduler. V0.5: chọn host headless/service hoặc SDK, dùng chung canonical pack, bổ sung event handlers, durable state, secrets, policy gateway và approval UI/CLI. V0.6–V1.0: orchestration và Control Center nếu pilot chứng minh nhu cầu.

## 21.7. Definition of Done và prompt giao việc

V0.1 đạt khi repo clone sạch, README chỉ dẫn rõ, schema validate pass, mọi capability tham chiếu tồn tại, provenance đầy đủ hoặc quarantined, pack hospitality giải được fixture bằng công cụ giả lập, không cần database/server, không chứa secrets, không chạy script bên thứ ba tự động, có báo cáo tương thích host trung thực. Không đánh dấu V0.1 hoàn thành nếu chỉ tạo thư mục rỗng hoặc danh mục Skill chưa có nội dung. V0.2 đạt khi CLI sync an toàn và kiểm chứng ít nhất một host thật; các host còn lại ghi trạng thái rõ. V0.3–V0.4 đạt khi tool boundary kiểm soát quyền và business workspace demo có audit, confirmation, reconciliation; live writes bị khóa cho đến nghiệm thu.

Chỉ thị cho coding agent: Đọc Master Document V1.1, ưu tiên chương 1, 10, 15, 19, 21; đọc Sheet Modules/Backlog/Repos/Skills. Kiểm tra repo hiện hữu trước khi tạo file. Triển khai D01–D06 theo thứ tự, ưu tiên library có thể cài độc lập. Không xây Next.js/NestJS/dashboard, không import hàng loạt repository, không dùng API thật khi chưa có quyền. Báo cáo mỗi milestone gồm files, quyết định, test logs, known limitations, source evidence và bước tiếp theo. Nếu gặp mâu thuẫn giữa đặc tả platform cũ và chương 21, áp dụng Library First cho V0.1–V0.4; giữ platform contracts làm thiết kế mở rộng.

