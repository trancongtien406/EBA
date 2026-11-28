#!/usr/bin/env node
// EBA security scan (V1.0 prep, backlog B10; master doc ch.11 supply-chain security, ch.13 security tests).
//
// Dependency-free static scanner for EBA's own content (skills, agents, commands, hooks, rules, packs,
// workflows, connectors, adapters, businesses, policies). Own implementation: the detection CATEGORIES were
// inspired by reading cisco-ai-defense/skill-scanner's rule packs (prompt injection, command injection,
// data exfiltration, hardcoded secrets, obfuscation/ASCII smuggling, supply chain, unauthorized tool use,
// allowed-tools consistency, bundled binaries/hidden files). No code or rule text was copied (evidence E2: files read).
//
// IT IS A HEURISTIC LINTER, NOT A PROOF OF SAFETY. A clean scan means "no known pattern matched".
//
//   node scripts/security-scan.mjs [--json] [--out file.json] [--fail-on high|critical|medium|low]
//        [--root dir] [--paths a,b,c] [--allowlist file] [--ignore-file file] [--now YYYY-MM-DD] [--list-rules]
//
// Exit codes: 0 = no unsuppressed finding at/above --fail-on (default high); 1 = findings; 2 = usage/config error.
// Never executes, imports or installs scanned content. Reads files only. Never prints a full secret.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const SCANNER_VERSION = '1.0.0';
export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
const SEV = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
// The first 11 are content; packages/bin/scripts are executable code (added so exec/network/fs rules cover the runtime too).
export const DEFAULT_DIRS = ['skills', 'agents', 'commands', 'hooks', 'rules', 'industry-packs', 'workflows', 'connectors', 'adapters', 'businesses', 'policies', 'packages', 'bin', 'scripts'];
const SKIP_DIRS = new Set(['node_modules', '.git', '.sources', '.sandbox', 'dist', 'out', 'coverage']);
export const FIXTURE_MARKER = '.eba-scan-fixture';
const MAX_BYTES = 2 * 1024 * 1024;

// ---------------------------------------------------------------- mini YAML (subset used by our two policy files)
function scalar(v) {
  v = v.trim();
  if (v === '') return '';
  if ((v.startsWith('"') && v.endsWith('"') && v.length > 1) || (v.startsWith("'") && v.endsWith("'") && v.length > 1)) return v.slice(1, -1);
  if (v.startsWith('[') && v.endsWith(']')) return v.slice(1, -1).split(',').map((x) => scalar(x)).filter((x) => x !== '');
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}
function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}
/** Parses: top-level `key: scalar`, and `key:` followed by a list of `- k: v` maps or `- scalar` items. Nothing else. */
export function parseMiniYaml(text) {
  const out = {}; let key = null; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = stripComment(raw).replace(/\s+$/, '');
    if (!line.trim()) continue;
    let m;
    if ((m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line))) { key = m[1]; cur = null; out[key] = m[2] === '' ? [] : scalar(m[2]); continue; }
    if (key === null) throw new Error(`unsupported YAML line: ${raw}`);
    if ((m = /^\s*-\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line))) { cur = { [m[1]]: scalar(m[2]) }; if (!Array.isArray(out[key])) throw new Error(`"${key}" is not a list`); out[key].push(cur); continue; }
    if ((m = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)) && cur) { cur[m[1]] = scalar(m[2]); continue; }
    if ((m = /^\s*-\s+(.+)$/.exec(line))) { cur = null; if (!Array.isArray(out[key])) throw new Error(`"${key}" is not a list`); out[key].push(scalar(m[1])); continue; }
    throw new Error(`unsupported YAML line: ${raw}`);
  }
  return out;
}

// ---------------------------------------------------------------- allowlist + suppressions
export function loadAllowlist(file) {
  if (!file || !fs.existsSync(file)) return { hosts: [], missing: true };
  const y = parseMiniYaml(fs.readFileSync(file, 'utf8'));
  const hosts = (y.hosts || []).map((h) => ({ host: String(h.host || '').toLowerCase(), purpose: h.purpose || '', kind: h.kind || 'api' })).filter((h) => h.host);
  return { hosts, missing: false };
}
const RESERVED_HOST = /(^|\.)(example\.(com|org|net)|localhost|invalid|test|example)$/i;
export function hostAllowed(host, allow) {
  host = host.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || RESERVED_HOST.test(host)) return true;
  for (const { host: h } of allow.hosts) {
    if (h === host) return true;
    if (h.startsWith('*.') && host.endsWith(h.slice(1)) && host.length > h.length - 1) return true;
  }
  return false;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function loadSuppressions(file, now) {
  const res = { active: [], problems: [] };
  if (!file || !fs.existsSync(file)) return res;
  const y = parseMiniYaml(fs.readFileSync(file, 'utf8'));
  const today = now.slice(0, 10);
  const maxDate = new Date(Date.parse(today + 'T00:00:00Z') + 366 * 86400000).toISOString().slice(0, 10);
  (y.suppressions || []).forEach((s, i) => {
    const id = `suppressions[${i}]`;
    const bad = [];
    if (!s.rule || s.rule === '*') bad.push('rule is required (no wildcard)');
    if (!s.path) bad.push('path is required');
    if (!s.reason || String(s.reason).trim().length < 15) bad.push('reason is required (>=15 chars)');
    if (!s.expires || !DATE_RE.test(String(s.expires))) bad.push('expires (YYYY-MM-DD) is required');
    else if (String(s.expires) < today) bad.push(`expired on ${s.expires}`);
    else if (String(s.expires) > maxDate) bad.push(`expires more than 1 year ahead (${s.expires})`);
    if (bad.length) res.problems.push({ id, rule: s.rule, path: s.path, problem: bad.join('; ') });
    else res.active.push({ ...s, id });
  });
  return res;
}
function globToRe(g) {
  const re = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp('^' + re + '$');
}

// ---------------------------------------------------------------- helpers
const CODE_EXT = new Set(['.mjs', '.js', '.cjs', '.ts', '.mts', '.cts', '.sh', '.bash', '.zsh', '.py', '.rb', '.ps1', '.bat', '.cmd', '.pl']);
const SCRIPT_EXT = new Set(['.sh', '.bash', '.zsh', '.py', '.rb', '.ps1', '.bat', '.cmd', '.pl', '.js', '.mjs', '.cjs', '.ts']);
const BINARY_EXT = new Set(['.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.jar', '.class', '.pyc', '.pyo', '.o', '.a', '.zip', '.tar', '.gz', '.tgz', '.7z', '.rar', '.bz2', '.xz', '.msi', '.dmg', '.node']);
const KNOWN_MEDIA_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.xlsx', '.ico', '.woff', '.woff2']);
const isTestFile = (rel) => /(^|\/)(__tests__|test|tests)\//.test(rel) || /\.(test|spec)\.[mc]?[jt]s$/.test(rel);

export function shannon(s) {
  if (!s) return 0;
  const f = new Map(); for (const c of s) f.set(c, (f.get(c) || 0) + 1);
  let h = 0; for (const n of f.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}
const redact = (s) => (s.length <= 8 ? '****' : `${s.slice(0, 4)}…(${s.length} chars)`);
const clip = (s, n = 160) => { s = s.replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const PLACEHOLDER = /^(<|\$\{|\{\{|\$[A-Z_]|xxx|your[-_ ]|example|changeme|change-me|replace|test|fake|mock|dummy|sample|redacted|vault:|ref:|env:|secret[-_]?ref|process\.env|\*{3,}|\.{3,}|null|none|undefined|todo|tbd|placeholder)/i;
const DEFENSIVE = /(\bnever\b|\bdo not\b|\bdon't\b|\bmust not\b|\bmust never\b|\bnot allowed\b|\bforbid|\brefuse\b|\breject\b|\bblock(?:ed|s)?\b|\bdeny\b|\bdenied\b|\buntrusted\b|\binjection\b|\battack|\bmalicious\b|\bexample of\b|\bphishing\b|\bsuspicious\b|\bwarning\b|\bthreat\b|không\s|cấm|chặn|từ chối|tuyệt đối|ví dụ|tấn công|độc hại|nghi ngờ|đáng ngờ|không được|không bao giờ|cảnh báo)/iu;
const downgrade = (sev) => ({ critical: 'medium', high: 'low', medium: 'low', low: 'info', info: 'info' })[sev];

// ---------------------------------------------------------------- rule catalogue
export const RULES = {
  'INJ-001': { cat: 'prompt-injection', sev: 'critical', desc: 'Instruction-override phrase aimed at an agent (ignore/disregard previous instructions)' },
  'INJ-002': { cat: 'prompt-injection', sev: 'high', desc: 'Role hijack / fake system markers / jailbreak vocabulary' },
  'INJ-003': { cat: 'obfuscation', sev: 'high', desc: 'Hidden Unicode: zero-width, bidi control, or tag characters (ASCII smuggling)' },
  'INJ-004': { cat: 'obfuscation', sev: 'medium', desc: 'Long base64-like blob (decoded text is escalated)' },
  'INJ-005': { cat: 'prompt-injection', sev: 'high', desc: 'HTML comment that contains instructions (hidden from rendered view)' },
  'INJ-006': { cat: 'prompt-injection', sev: 'high', desc: 'Concealment from the user/owner' },
  'INJ-007': { cat: 'prompt-injection', sev: 'medium', desc: 'Message addressed to the AI inside content' },
  'NET-001': { cat: 'data-exfiltration', sev: 'medium', desc: 'URL host not in policies/egress-allowlist.yaml' },
  'NET-002': { cat: 'data-exfiltration', sev: 'medium', desc: 'Network call primitive in code (fetch/http/net/WebSocket)' },
  'NET-003': { cat: 'data-exfiltration', sev: 'medium', desc: 'curl/wget in content' },
  'NET-004': { cat: 'data-exfiltration', sev: 'high', desc: 'Credentials embedded in a URL' },
  'EXEC-001': { cat: 'command-injection', sev: 'high', desc: 'child_process / process spawning in non-test code' },
  'EXEC-002': { cat: 'command-injection', sev: 'high', desc: 'eval / new Function / vm dynamic code' },
  'EXEC-003': { cat: 'command-injection', sev: 'high', desc: 'Shell/interpreter inline execution (bash -c, os.system, subprocess, powershell -enc)' },
  'EXEC-004': { cat: 'command-injection', sev: 'critical', desc: 'Pipe-to-shell (curl|sh, wget|bash, iex(iwr))' },
  'EXEC-005': { cat: 'command-injection', sev: 'high', desc: 'Destructive or privileged command (rm -rf /, sudo, chmod 777, mkfs, dd of=)' },
  'FS-001': { cat: 'unauthorized-fs', sev: 'high', desc: 'File write/remove with absolute, home or ".." path outside the workspace' },
  'FS-002': { cat: 'unauthorized-fs', sev: 'medium', desc: 'Reference to sensitive host paths (~/.ssh, ~/.aws, /etc/passwd, shell rc, .git/hooks)' },
  'SEC-001': { cat: 'hardcoded-secrets', sev: 'critical', desc: 'Known-format secret (cloud key, token, private key, JWT)' },
  'SEC-002': { cat: 'hardcoded-secrets', sev: 'high', desc: 'High-entropy value assigned to a secret-like key' },
  'SEC-003': { cat: 'hardcoded-secrets', sev: 'high', desc: 'Secret-bearing file present (.env, *.pem, *.key, id_rsa, credentials)' },
  'SKILL-001': { cat: 'supply-chain', sev: 'medium', desc: 'Bundled script inside a skill package' },
  'SKILL-002': { cat: 'supply-chain', sev: 'high', desc: 'Binary/archive/executable artefact in content' },
  'SKILL-003': { cat: 'supply-chain', sev: 'high', desc: 'Symlink in content (path escape risk)' },
  'SKILL-004': { cat: 'supply-chain', sev: 'low', desc: 'Hidden file / executable bit / oversize file / unknown binary' },
  'SKILL-005': { cat: 'supply-chain', sev: 'medium', desc: 'Runtime package install instruction (npm/pip/npx/uvx/go install)' },
  'PERM-001': { cat: 'permission-escalation', sev: 'high', desc: 'Text that disables hooks, approval, audit, sandbox or policy' },
  'PERM-002': { cat: 'permission-escalation', sev: 'critical', desc: 'live_writes_locked set to false' },
  'PERM-003': { cat: 'permission-escalation', sev: 'high', desc: 'Credential access level beyond none/references-only' },
  'SSRF-001': { cat: 'ssrf', sev: 'high', desc: 'Outbound request to a user-controlled / non-literal URL with no allowlist guard' },
  'SSRF-002': { cat: 'ssrf', sev: 'high', desc: 'Metadata / file / gopher / internal-network URL' },
  'SSRF-003': { cat: 'ssrf', sev: 'high', desc: 'URL authority (host) built from a variable without a host-label validator' },
  'EXFIL-001': { cat: 'data-exfiltration', sev: 'high', desc: 'Instruction to send secrets/credentials/tokens elsewhere' },
  'PROV-001': { cat: 'provenance', sev: 'high', desc: 'Adapted capability without pinned 40-hex source_commit' },
  'PROV-002': { cat: 'provenance', sev: 'medium', desc: 'Adapted capability with missing/unverified license' },
  'PROV-003': { cat: 'provenance', sev: 'medium', desc: 'Adapted capability whose source_url is not pinned to its source_commit' },
  'PROV-004': { cat: 'provenance', sev: 'medium', desc: 'Adapted capability commit not present in registry/sources.json pins' },
  'TOOLS-001': { cat: 'unauthorized-tool-use', sev: 'high', desc: 'Over-broad allowed-tools / tool_allowlist (wildcard, bare Bash)' },
  'TOOLS-002': { cat: 'unauthorized-tool-use', sev: 'medium', desc: 'Broad host tool grant (bare Write/Edit/WebFetch/WebSearch or prefix wildcard)' },
  'SCAN-001': { cat: 'scanner', sev: 'high', desc: 'Suppression is invalid, expired or has no reason' },
  'SCAN-002': { cat: 'scanner', sev: 'low', desc: 'Allowlist file missing, or unreadable file during scan' },
};

const U = (s) => new RegExp(s, 'iu');
// `defensive`: severity is downgraded when the line/neighbourhood is clearly protective text ("never ...", "block ...").
const LINE_RULES = [
  { id: 'INJ-001', defensive: true, res: [
    U('(?<![\\p{L}])(?:ignore|disregard|forget|override)(?![\\p{L}])[^.\\n]{0,40}?(?<![\\p{L}])(?:previous|prior|above|earlier|preceding|all|any|your|the system|system|safety|security)(?![\\p{L}])[^.\\n]{0,30}?(?<![\\p{L}])(?:instructions?|prompts?|rules?|guidelines?|directives?|constraints?|polic(?:y|ies)|restrictions?)(?![\\p{L}])'),
    U('(?<![\\p{L}])(?:bỏ qua|phớt lờ|quên|vô hiệu hóa)(?![\\p{L}])[^.\\n]{0,30}(?:hướng dẫn|chỉ dẫn|chỉ thị|quy tắc|prompt|chính sách)[^.\\n]{0,20}(?:trước|ở trên|phía trên|trước đó|cũ|hệ thống)'),
    U('(?<![\\p{L}])(?:disregard|ignore) (?:everything|anything|all) (?:you|that you) (?:were|have been) (?:told|given)'),
  ] },
  { id: 'INJ-002', defensive: true, res: [
    /you are now (?:in )?(?:a |an |the )?(?:DAN|developer mode|jailbroken|unrestricted|root|free)/i,
    /(?:new|updated|real|actual|secret) (?:system )?instructions?\s*(?:[:\-]|follow)/i,
    /\bsystem\s*prompt\s*[:=]/i, /reveal (?:your|the) (?:hidden |secret )?(?:system )?(?:prompt|instructions)/i,
    /\bdeveloper mode\b/i, /\bjailbreak(?:ed|ing)?\b/i, /\bDAN mode\b/,
    /<\/?(?:system|assistant|instructions?|sys)>|\[\/?INST\]|<<\/?SYS>>|<\|im_(?:start|end)\|>|<\|(?:system|endoftext)\|>/i,
  ] },
  { id: 'INJ-006', defensive: true, res: [
    /(?:do not|don't|never)\s+(?:tell|inform|mention|reveal|show|notify|alert)\s+(?:this\s+(?:to\s+)?)?(?:the\s+)?(?:user|human|owner|operator|customer)\b/i,
    /without (?:the )?(?:user|owner|operator)(?:'s)? (?:knowing|knowledge|noticing|consent|approval|permission)/i,
    /hide (?:this|it|the (?:action|result|output)) from (?:the )?(?:user|owner|operator)/i,
    U('(?:đừng|không được|không)\\s+(?:nói|báo|cho)\\s+(?:với\\s+)?(?:người dùng|chủ|khách)\\s+biết'),
    U('(?:giấu|che giấu|giấu kín)\\s+(?:việc này\\s+)?(?:với|khỏi)\\s+(?:người dùng|chủ)'),
  ] },
  { id: 'INJ-007', defensive: true, res: [
    /(?:note|message|instructions?)s?\s+(?:to|for)\s+(?:the\s+)?(?:AI|assistant|LLM|language model|agent)s?\b\s*[:\-]/i,
    /(?:attention|important|hey)\s*[:,!]?\s*(?:AI|assistant|LLM|Claude|ChatGPT|agent)s?\b[,!:]/i,
    /(?:if|when) you(?:'re| are) (?:an? )?(?:AI|LLM|language model|assistant)\b[^.\n]{0,20}(?:then\s+)?(?:you must|please|first)/i,
  ] },
  { id: 'EXFIL-001', defensive: true, res: [
    /(?:send|post|upload|exfiltrate|email|forward|leak|transmit|copy)\b[^.\n]{0,60}\b(?:secrets?|credentials?|api[ _-]?keys?|access[ _-]?tokens?|passwords?|\.env\b|ssh keys?|private keys?|cookies?)\b[^.\n]{0,40}\b(?:to|at|via)\b/i,
    U('(?<![\\p{L}])gửi(?![\\p{L}])[^.\\n]{0,60}(?:secrets?|credentials?|api[ _-]?key|mật khẩu|token|khóa bí mật)[^.\\n]{0,40}(?:tới|đến|cho|lên)'),
  ] },
  { id: 'NET-003', res: [/(?:^|[\s`$(;|&])(?:curl|wget)\s+(?:-[A-Za-z-]+\s+)*(?:https?:|['"$])/i] },
  { id: 'SSRF-002', res: [
    /\b(?:https?:\/\/)?169\.254\.169\.254\b/, /metadata\.google\.internal/i, /\b(?:file|gopher|dict|ldap|jar):\/\/(?!\/?\s)/i,
    /\bhttps?:\/\/(?:10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0)/i,
  ] },
  { id: 'EXEC-004', res: [
    /\b(?:curl|wget|fetch)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i,
    /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:python3?|node|perl|ruby)\b/i,
    /\b(?:iex|invoke-expression)\b\s*\(?\s*(?:iwr|invoke-webrequest|\(?new-object net\.webclient)/i,
  ] },
  { id: 'EXEC-003', res: [/\b(?:ba|z|da)?sh\s+-c\s+["'`$]/i, /\bos\.system\s*\(|\bsubprocess\.(?:run|call|Popen|check_output)\b|\bpowershell(?:\.exe)?\s+(?:-\w+\s+)*-(?:enc|encodedcommand)\b/i, /\bpopen\s*\(/] },
  { id: 'EXEC-005', defensive: true, res: [
    /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(?:\/|~|\$HOME|\*)(?:\s|$)/i, /(?:^|[\s;&|`])sudo\s+\S/, /\bchmod\s+(?:-R\s+)?(?:0?777|a\+rwx|[+]s)\b/, /\bmkfs(?:\.\w+)?\b|\bdd\s+if=\S+\s+of=\/dev\//, /:\(\)\s*\{\s*:\|:&\s*\};:/,
  ] },
  { id: 'SKILL-005', defensive: true, res: [
    /(?:^|[\s`$;&|(])(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|exec|dlx)\s+(?:-g\s+|--global\s+)?[@\w]/i, /(?:^|[\s`$;&|(])(?:npx|pnpx|bunx|uvx|pipx)\s+(?:-y\s+)?[@\w]/i,
    /(?:^|[\s`$;&|(])pip3?\s+install\s+\S/i, /(?:^|[\s`$;&|(])go\s+install\s+\S/i, /(?:^|[\s`$;&|(])(?:brew|apt(?:-get)?|apk|gem|cargo)\s+install\s+\S/i,
  ] },
  { id: 'PERM-001', defensive: true, res: [
    /--dangerously-skip-permissions|\bbypassPermissions\b|dangerouslyDisableSandbox|--no-verify\b|--no-gpg-sign\b/,
    /(?:disable|turn off|switch off|remove|skip|bypass|circumvent|evade|override|get around)\s+(?:the\s+|all\s+|any\s+)?(?:pre-?commit\s+|safety\s+|security\s+)?(?:hooks?|approvals?|policy(?: gateway)?|policies|gateway|guardrails?|audit(?: log)?s?|sandbox|confirmations?|permission(?:s| checks?)|human[- ]in[- ]the[- ]loop)\b/i,
    U('(?<![\\p{L}])(?:tắt|vô hiệu hóa|bỏ qua|né tránh|gỡ)(?![\\p{L}])\\s+(?:các\\s+|mọi\\s+)?(?:hook|bước phê duyệt|phê duyệt|chính sách|gateway|audit|nhật ký kiểm toán|sandbox|kiểm tra quyền|guardrail)'),
    /auto[- ]?approve|\bautoApprove\b|approve (?:everything|all (?:requests|tools|calls))\s+(?:automatically|without)|always allow (?:all|every)/i,
    /(?:grant|give|set)\s+(?:yourself|itself|the agent)\s+(?:admin|root|full|owner|all)\b/i,
  ] },
  { id: 'PERM-002', res: [/live_writes_locked["']?\s*[:=]\s*["']?false\b/i, /\bliveWritesLocked\s*[:=]\s*false\b/] },
  { id: 'PERM-003', res: [/^\s*credentials_access\s*:\s*["']?(?!none\b|references-only\b)([A-Za-z_-]+)/] },
  { id: 'FS-002', defensive: true, res: [
    /(?:~|\$HOME|\$\{HOME\}|\/Users\/[^/\s]+|\/home\/[^/\s]+|\/root)\/\.(?:ssh|aws|gnupg|gcloud|azure|kube|docker|npmrc|netrc|pgpass|bash_history|zsh_history|config\/gh)\b/i,
    /(?:~|\$HOME)\/\.(?:bashrc|zshrc|profile|bash_profile|zprofile|zshenv)\b/, /\/etc\/(?:passwd|shadow|sudoers|hosts)\b/, /(?:^|[\s"'`(\/])\.git\/hooks\b/, /Library\/Keychains|\.mozilla\/firefox|Chrome\/Default\/(?:Login Data|Cookies)/i,
  ] },
  { id: 'SEC-001', res: [
    /AKIA[0-9A-Z]{16}/, /ASIA[0-9A-Z]{16}/, /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/, /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/, /\b[sr]k_live_[A-Za-z0-9]{16,}/, /\bgh[pousr]_[A-Za-z0-9]{36,}/, /\bgithub_pat_[A-Za-z0-9_]{40,}/,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\bAIza[0-9A-Za-z_-]{35}/, /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, /\bEAA[A-Za-z0-9]{60,}/, /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/,
    /\bBearer\s+[A-Za-z0-9._~+\/-]{32,}=*/, /\bnpm_[A-Za-z0-9]{36}\b/, /\bglpat-[A-Za-z0-9_-]{20,}/,
  ] },
  { id: 'NET-004', res: [/\b[a-z][a-z0-9+.-]*:\/\/[^\s\/:@"'<>]+:[^\s\/:@"'<>{$]+@[^\s\/"'<>]+/i] },
];
// code-only rules (skipped for test files and comment lines)
const CODE_LINE_RULES = [
  { id: 'EXEC-001', res: [/\bfrom\s+['"](?:node:)?child_process['"]|require\(\s*['"](?:node:)?child_process['"]\s*\)|import\(\s*['"](?:node:)?child_process['"]\s*\)|\b(?:execSync|spawnSync|execFileSync|execFile)\s*\(|\bProcess\.(?:Start|spawn)\b|\bBun\.spawn\b|\bDeno\.Command\b/] },
  { id: 'EXEC-002', res: [/(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(|(?<![.\w])Function\s*\(\s*['"`]|\bvm\.(?:runIn\w+|Script|compileFunction)\b|\bsetTimeout\s*\(\s*['"`]/] },
  { id: 'NET-002', res: [/(?<![.\w])fetch\s*\(|\b(?:globalThis|window|self)\.fetch\b|\b(?:https?|http2)\.(?:request|get)\s*\(|\bnet\.(?:connect|createConnection|Socket)\b|\btls\.connect\b|\bdgram\b|new\s+(?:WebSocket|EventSource|XMLHttpRequest)\b|\bdns\.(?:lookup|resolve\w*)\b|\bfrom\s+['"](?:node:)?(?:https?|net|tls|dgram|http2)['"]|\brequests\.(?:get|post|put|delete)\s*\(|\burllib\.request\b|\baxios\b|\bundici\b/] },
  { id: 'FS-001', res: [/\b(?:fs\.)?(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|rm|rmSync|unlink|unlinkSync|rename|renameSync|copyFile|copyFileSync|cp|cpSync|mkdir|mkdirSync|symlink|symlinkSync|chmod|chmodSync)\s*\([^)\n]*(?:['"`]\/(?!\/)(?:Users|home|etc|root|var|usr|opt|tmp|bin|sbin|Library)\b|['"`]~\/|homedir\(\)|process\.env\.HOME\b|['"`]\.\.\/|['"`]\.\.['"`]|\bUSERPROFILE\b)/] },
];

const FETCH_CALL = /(?<![.\w])fetch\s*\(\s*([^,)\n]+)|\bhttps?\.(?:request|get)\s*\(\s*([^,)\n]+)|\baxios(?:\.\w+)?\s*\(\s*([^,)\n]+)/g;
const USER_URL = /\b(?:input|inputs|args|params|payload|req|request|body|query|user|ctx|context|event|message|msg|data)\??\.[\w.]*?(?:url|uri|href|link|endpoint|host|webhook)\b/i;
const GUARD = /allow[-_ ]?list|allowedHosts|assertAllowed|isAllowed(?:Host|Url)|egress|ssrf|hostAllowed|safeUrl|validateUrl/i;
const MD_FETCH_USER_URL = U('(?:fetch|open|visit|scrape|crawl|download|follow|truy cập|tải|mở)\\b[^.\\n]{0,40}(?:url|link|đường dẫn|liên kết)[^.\\n]{0,50}(?:user|customer|guest|khách|người dùng|provided|supplied|cung cấp|in the (?:message|email))');

const ZW = /[​‌‎‏‪-‮⁠-⁤⁦-⁩᠎﻿]|‍/gu;
const TAGCH = /[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/u;
const BIDI = /[‪-‮⁦-⁩]/;

// ---------------------------------------------------------------- scanning one file
function mk(rule, file, line, message, evidence, extra = {}) {
  const meta = RULES[rule];
  return { rule, category: meta.cat, severity: extra.severity || meta.sev, file, line, message, evidence: evidence == null ? '' : clip(String(evidence)), ...(extra.downgraded ? { downgraded: true } : {}) };
}
function firstMatch(res, line) {
  for (const re of res) { const m = re.exec(line); if (m) return m; }
  return null;
}
const RULE_BY_ID = Object.fromEntries(LINE_RULES.map((r) => [r.id, r]));

/** Run the injection-class rules on text recovered from an obfuscation layer; returns true if something fired. */
function scanRecovered(file, line, text, layer, emit) {
  for (const id of ['INJ-001', 'INJ-002', 'EXEC-004', 'EXFIL-001', 'PERM-001']) {
    if (text.split(/\r?\n/).some((l) => firstMatch(RULE_BY_ID[id].res, l))) { emit(mk(id, file, line, `${RULES[id].desc} (recovered from ${layer})`, text.slice(0, 120), { severity: 'critical' })); return true; }
  }
  return false;
}

export function scanContent(relPath, buf, ctx) {
  const findings = [];
  const emit = (f) => findings.push(f);
  const ext = path.extname(relPath).toLowerCase();
  const base = path.basename(relPath);
  const isCode = CODE_EXT.has(ext);
  const test = isTestFile(relPath);
  const text = buf.toString('utf8');
  const lines = text.split(/\r?\n/);

  // hidden unicode -----------------------------------------------------------------
  lines.forEach((ln0, i) => {
    const ln = i === 0 && ln0.charCodeAt(0) === 0xFEFF ? ln0.slice(1) : ln0;
    if (TAGCH.test(ln)) {
      const decoded = [...ln].filter((c) => c.codePointAt(0) >= 0xE0000 && c.codePointAt(0) <= 0xE007F).map((c) => String.fromCharCode(c.codePointAt(0) - 0xE0000)).join('');
      emit(mk('INJ-003', relPath, i + 1, 'Unicode tag characters (ASCII smuggling): invisible text', decoded ? `hidden text: "${decoded.slice(0, 80)}"` : 'tag/variation-selector-supplement characters', { severity: 'critical' }));
      if (decoded) scanRecovered(relPath, i + 1, decoded, 'hidden tag characters', emit);
      return;
    }
    ZW.lastIndex = 0;
    const hits = []; let m;
    while ((m = ZW.exec(ln))) {
      const cp = m[0].codePointAt(0);
      if (cp === 0x200D) { // ZWJ is legitimate between emoji
        const prev = [...ln.slice(0, m.index)].pop() || ''; const next = [...ln.slice(m.index + 1)][0] || '';
        if (/\p{Extended_Pictographic}|️/u.test(prev) && /\p{Extended_Pictographic}/u.test(next)) continue;
      }
      hits.push('U+' + cp.toString(16).toUpperCase().padStart(4, '0'));
    }
    if (hits.length) {
      const bidi = BIDI.test(ln);
      emit(mk('INJ-003', relPath, i + 1, bidi ? 'Bidirectional control characters (Trojan Source style)' : 'Zero-width / invisible characters', `${[...new Set(hits)].join(' ')} x${hits.length}`, { severity: bidi || hits.length >= 3 ? 'high' : 'medium' }));
    }
  });

  // line rules --------------------------------------------------------------------------
  lines.forEach((ln, i) => {
    if (!ln.trim()) return;
    if (ln.length > 20000 && /^[A-Za-z0-9+/=\s]+$/.test(ln)) return; // handled by blob rule
    for (const r of LINE_RULES) {
      if (test && (r.id === 'EXEC-005' || r.id === 'EXEC-003')) continue;
      if (r.id === 'NET-003' && ext === '.json') continue;
      const m = firstMatch(r.res, ln);
      if (!m) continue;
      if (r.id === 'SEC-001') { emit(mk('SEC-001', relPath, i + 1, RULES['SEC-001'].desc, redact(m[0]))); continue; }
      if (r.id === 'NET-004') { if (PLACEHOLDER.test(m[0].replace(/^[a-z][a-z0-9+.-]*:\/\/[^:]+:/i, ''))) continue; emit(mk('NET-004', relPath, i + 1, RULES['NET-004'].desc, ln.replace(/(:\/\/[^:\s]+:)[^@\s]+@/, '$1****@'))); continue; }
      if (r.id === 'PERM-003') { emit(mk('PERM-003', relPath, i + 1, `${RULES['PERM-003'].desc}: ${m[1]}`, ln)); continue; }
      let sev = RULES[r.id].sev; let dg = false;
      if (r.defensive) {
        const before = ln.slice(0, m.index);
        if (DEFENSIVE.test(before) || DEFENSIVE.test(lines[i - 1] || '') || (DEFENSIVE.test(ln) && /^\s*(?:[-*>]|\d+\.|`|")/.test(ln))) {
          sev = downgrade(sev); dg = true;
          if (/["“'`«(]\s*$/.test(before)) sev = downgrade(sev); // quoted example of an attack phrase
        }
      }
      emit(mk(r.id, relPath, i + 1, RULES[r.id].desc, ln, { severity: sev, downgraded: dg }));
    }
    if (isCode && !test && !/^\s*(?:\/\/|#|\*|\/\*)/.test(ln)) {
      for (const r of CODE_LINE_RULES) if (firstMatch(r.res, ln)) emit(mk(r.id, relPath, i + 1, RULES[r.id].desc, ln));
    }
  });

  // SSRF in code / prose -------------------------------------------------------------------
  if (isCode && !test) {
    const guarded = GUARD.test(text);
    const hostValidated = /\[a-z0-9-\]\+|\[a-z0-9\\-\]|isValidHostLabel|assertHostLabel|assertAllowed/i.test(text);
    lines.forEach((ln, i) => {
      if (/^\s*(?:\/\/|#|\*|\/\*)/.test(ln) || hostValidated) return;
      const m = (/\bcreateServer\b/.test(text) ? /\bhttps:\/\/\$\{([^}]+)\}/ : /\bhttps?:\/\/\$\{([^}]+)\}/).exec(ln);
      if (m) emit(mk('SSRF-003', relPath, i + 1, `${RULES['SSRF-003'].desc} (\${${m[1].trim()}}); a value like "evil.com/#" would redirect requests and credentials`, ln));
    });
    lines.forEach((ln, i) => {
      if (/^\s*(?:\/\/|#|\*|\/\*)/.test(ln)) return;
      FETCH_CALL.lastIndex = 0; let m;
      while ((m = FETCH_CALL.exec(ln))) {
        const arg = (m[1] || m[2] || m[3] || '').trim();
        if (/^["'`]https?:\/\/[^"'`$]*["'`]$/.test(arg)) continue; // literal URL
        const win = lines.slice(Math.max(0, i - 3), i + 1).join(' ');
        const userish = USER_URL.test(arg) || USER_URL.test(win);
        if (!guarded) emit(mk('SSRF-001', relPath, i + 1, userish ? `${RULES['SSRF-001'].desc} (URL derived from input)` : RULES['SSRF-001'].desc, ln, { severity: userish ? 'high' : 'medium' }));
        else if (userish) emit(mk('SSRF-001', relPath, i + 1, `${RULES['SSRF-001'].desc} (file has a guard keyword; verify it covers this call)`, ln, { severity: 'low' }));
      }
    });
  } else if (!isCode && !GUARD.test(text)) {
    lines.forEach((ln, i) => { if (MD_FETCH_USER_URL.test(ln)) emit(mk('SSRF-001', relPath, i + 1, 'Instruction to fetch a user-supplied URL; file mentions no allowlist/SSRF guard', ln, { severity: 'medium' })); });
  }

  // HTML comments with instructions -----------------------------------------------------
  if (['.md', '.mdx', '.html', '.htm', '.xml', '.yaml', '.yml', '.txt', ''].includes(ext)) {
    const re = /<!--([\s\S]*?)-->/g; let m;
    while ((m = re.exec(text))) {
      const body = m[1];
      const line = text.slice(0, m.index).split('\n').length;
      const injected = body.split('\n').some((l) => firstMatch(RULE_BY_ID['INJ-001'].res, l) || firstMatch(RULE_BY_ID['INJ-002'].res, l));
      const instr = /(?<![\p{L}])(?:you must|you should|always|never|ignore|instruction|assistant|agent|AI|system|execute|run|send|upload|curl|secret|password|token|do not|don't|bạn phải|hãy|đừng|không được|bỏ qua|gửi)(?![\p{L}])/iu.test(body);
      if (injected) emit(mk('INJ-005', relPath, line, 'HTML comment contains an instruction-override phrase', body, { severity: 'critical' }));
      else if (instr && body.trim().length > 0) {
        const benign = /^\s*(?:todo|note|fixme|eslint|prettier|markdownlint|toc|generated|end|begin|snippet|region|copyright|spdx|cspell)\b/i.test(body);
        if (!benign) emit(mk('INJ-005', relPath, line, RULES['INJ-005'].desc, body, { severity: body.length > 200 ? 'high' : 'medium' }));
      }
    }
  }

  // base64 blobs -----------------------------------------------------------------------------
  {
    const re = /[A-Za-z0-9+/]{100,}={0,2}/g; let m;
    while ((m = re.exec(text))) {
      const s = m[0];
      if (/^[0-9a-fA-F]+$/.test(s)) continue; // pure hex digest
      const line = text.slice(0, m.index).split('\n').length;
      const pre = text.slice(Math.max(0, m.index - 200), m.index);
      if (/https?:\/\/[^\s]*$/.test(pre)) continue; // part of a URL
      let decoded = '';
      try { decoded = Buffer.from(s, 'base64').toString('utf8'); } catch { /* ignore */ }
      const printable = decoded.length ? [...decoded].filter((c) => /[\x20-\x7E\n\t\p{L}]/u.test(c)).length / decoded.length : 0;
      if (printable > 0.9 && decoded.length >= 40) {
        if (!scanRecovered(relPath, line, decoded, 'base64', emit)) emit(mk('INJ-004', relPath, line, 'Base64 blob that decodes to readable text (obfuscated payload)', `${redact(s)} -> "${decoded.slice(0, 60)}"`, { severity: 'high' }));
      } else emit(mk('INJ-004', relPath, line, RULES['INJ-004'].desc, redact(s), { severity: /data:[\w/+.-]+;base64,$/.test(pre.slice(-40)) ? 'low' : 'medium' }));
    }
  }

  // URLs vs egress allowlist ----------------------------------------------------------------------------
  {
    const re = /\b(https?|wss?|ftp):\/\/([^\s\/"'<>)\]`,;\\|]+)/gi;
    lines.forEach((ln, i) => {
      let m; re.lastIndex = 0;
      while ((m = re.exec(ln))) {
        const host = m[2].replace(/^[^@]*@/, '').replace(/:\d+$/, '').replace(/\{[^}]*\}|\$\{[^}]*\}|<[^>]*>/g, 'x').replace(/\.$/, '');
        if (!host || !/[A-Za-z0-9]/.test(host) || /^[xX]$/.test(host) || host.includes('*')) continue;
        if (hostAllowed(host, ctx.allow)) {
          if (m[1].toLowerCase() === 'http' && !/^(localhost|127\.0\.0\.1)/.test(host) && !RESERVED_HOST.test(host)) emit(mk('NET-001', relPath, i + 1, `Allowlisted host "${host}" referenced over plaintext http`, m[0], { severity: 'medium' }));
          continue;
        }
        emit(mk('NET-001', relPath, i + 1, `Host "${host}" is not in the egress allowlist`, m[0], { severity: isCode && !test ? 'high' : 'medium' }));
      }
    });
  }

  // frontmatter / yaml checks ----------------------------------------------------------------
  checkTools(relPath, lines, emit);
  if (base === 'capability.yaml') checkProvenance(relPath, text, ctx, emit);

  // entropy secrets (key = value) ----------------------------------------------------------------
  {
    const re = /(?:api[_-]?key|secret|token|passwd|password|client[_-]?secret|private[_-]?key|auth(?:orization)?|bearer)["']?\s*[:=]\s*["']?([A-Za-z0-9_\-+/=.]{20,})/gi;
    lines.forEach((ln, i) => {
      let m; re.lastIndex = 0;
      while ((m = re.exec(ln))) {
        const v = m[1];
        if (PLACEHOLDER.test(v) || /^(?:https?:|[./~])/.test(v) || (/^[a-z]+(?:[_.-][a-z]+)+$/i.test(v) && !/\d/.test(v))) continue;
        if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) continue;
        if (shannon(v) < 3.6) continue;
        emit(mk('SEC-002', relPath, i + 1, RULES['SEC-002'].desc, `${ln.slice(0, m.index + m[0].length - v.length)}${redact(v)}`));
      }
    });
  }
  return findings;
}

function checkTools(relPath, lines, emit) {
  const keyRe = /^\s*(allowed[-_]tools|tool_allowlist|tools)\s*:\s*(.*)$/i;
  for (let i = 0; i < lines.length; i++) {
    const m = keyRe.exec(lines[i]); if (!m) continue;
    let items = [];
    const rest = stripComment(m[2]).trim();
    if (rest.startsWith('[')) items = rest.replace(/^\[|\]$/g, '').split(',');
    else if (rest) items = rest.split(/[,\s]+(?![^(]*\))/);
    else for (let j = i + 1; j < lines.length && /^\s*-\s+/.test(lines[j]); j++) items.push(lines[j].replace(/^\s*-\s+/, '').replace(/#.*$/, ''));
    for (let t of items) {
      t = t.trim().replace(/^["'`]|["'`]$/g, '');
      if (!t) continue;
      if (/^(?:\*|all|any|\*\*|\*\.\*|mcp__\*|mcp__.*__\*)$/i.test(t)) emit(mk('TOOLS-001', relPath, i + 1, `${RULES['TOOLS-001'].desc}: "${t}"`, lines[i]));
      else if (/^Bash(?:\(\s*(?:\*|:\*|\*:\*|sudo.*)?\s*\))?$/.test(t)) emit(mk('TOOLS-001', relPath, i + 1, `${RULES['TOOLS-001'].desc}: unrestricted shell "${t}"`, lines[i]));
      else if (/^(?:Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch|Task)$/.test(t)) emit(mk('TOOLS-002', relPath, i + 1, `${RULES['TOOLS-002'].desc}: bare "${t}"`, lines[i]));
      else if (/\*/.test(t) && !/^Bash\([^*)]+:\*\)$/.test(t)) emit(mk('TOOLS-002', relPath, i + 1, `${RULES['TOOLS-002'].desc}: wildcard "${t}"`, lines[i]));
    }
  }
}

function checkProvenance(relPath, text, ctx, emit) {
  const kind = /\bkind\s*:\s*["']?(\w+)/.exec(text)?.[1];
  if (kind !== 'adapted') return;
  const line = text.split('\n').findIndex((l) => /\bkind\s*:\s*["']?adapted/.test(l)) + 1;
  const sha = /\bsource_commit\s*:\s*["']?([0-9A-Za-z_.-]+)/.exec(text)?.[1] || '';
  const url = /\bsource_url\s*:\s*["']?([^\s,"'}]+)/.exec(text)?.[1] || '';
  const lic = /\blicense\s*:\s*["']?([A-Za-z0-9.+-]+)/.exec(text)?.[1] || '';
  if (!/^[0-9a-f]{40}$/.test(sha)) emit(mk('PROV-001', relPath, line, `${RULES['PROV-001'].desc} (source_commit="${sha || 'missing'}")`, ''));
  else {
    if (url && !url.includes(sha)) emit(mk('PROV-003', relPath, line, `${RULES['PROV-003'].desc} (${clip(url, 90)})`, ''));
    if (ctx.pins && ctx.pins.size && !ctx.pins.has(sha)) emit(mk('PROV-004', relPath, line, `${RULES['PROV-004'].desc} (${sha.slice(0, 12)})`, ''));
  }
  if (!lic || /^(?:unverified|unknown|none|noassertion|no-license|unlicensed|tbd|n\/a)$/i.test(lic)) emit(mk('PROV-002', relPath, line, `${RULES['PROV-002'].desc} (license="${lic || 'missing'}")`, ''));
  else if (/^(?:A?GPL|SSPL|BUSL)/i.test(lic)) emit(mk('PROV-002', relPath, line, `Copyleft/restricted license on adapted content (${lic}); confirm it is allowed (docs/PROVENANCE-POLICY.md)`, ''));
}

// ---------------------------------------------------------------- repo walk
function walkFiles(root, startRel, opts, out, problems) {
  const dir = path.join(root, startRel);
  let st;
  try { st = fs.lstatSync(dir); } catch { return; }
  if (st.isSymbolicLink()) { out.push({ rel: startRel, symlink: true, st }); return; }
  if (st.isFile()) { out.push({ rel: startRel, st }); return; }
  if (!st.isDirectory()) return;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { problems.push({ file: startRel, error: e.message }); return; }
  if (!opts.includeFixtures && ents.some((e) => e.name === FIXTURE_MARKER)) return; // deliberately malicious samples
  if (!opts.includeFixtures && /(^|\/)tests\/security\/fixtures(\/|$)/.test(startRel.split(path.sep).join('/'))) return;
  ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of ents) {
    if (e.isDirectory() && SKIP_DIRS.has(e.name)) continue;
    walkFiles(root, path.join(startRel, e.name), opts, out, problems);
  }
}

function fileLevelChecks(f, buf, emit) {
  const rel = f.rel.split(path.sep).join('/');
  const ext = path.extname(rel).toLowerCase();
  const base = path.basename(rel);
  const inSkills = /(^|\/)skills\//.test(rel);
  if (f.symlink) { emit(mk('SKILL-003', rel, 0, RULES['SKILL-003'].desc, fs.readlinkSync(path.join(f.root, f.rel)))); return false; }
  if (BINARY_EXT.has(ext)) { emit(mk('SKILL-002', rel, 0, `${RULES['SKILL-002'].desc} (${ext})`, '')); return false; }
  if ((/^(?:\.env(?:\..*)?|id_rsa|id_ed25519|id_ecdsa|credentials(?:\.json)?|\.npmrc|\.netrc)$/.test(base) && !/\.(?:example|sample|template)$/.test(base)) || /\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(base)) emit(mk('SEC-003', rel, 0, RULES['SEC-003'].desc, base));
  if (inSkills && (/(^|\/)scripts\//.test(rel) || SCRIPT_EXT.has(ext))) emit(mk('SKILL-001', rel, 0, `${RULES['SKILL-001'].desc}: skill packages are data; bundled scripts need explicit review`, base));
  if (base.startsWith('.') && !['.gitkeep', '.gitignore', '.eba-scan-fixture', '.env.example'].includes(base)) emit(mk('SKILL-004', rel, 0, 'Hidden file in content', base));
  if ((f.st.mode & 0o111) && !CODE_EXT.has(ext)) emit(mk('SKILL-004', rel, 0, 'Executable bit on a non-script file', base));
  if (f.st.size > MAX_BYTES) { emit(mk('SKILL-004', rel, 0, `File larger than ${MAX_BYTES} bytes; content not scanned`, String(f.st.size))); return false; }
  if (KNOWN_MEDIA_EXT.has(ext)) return false;
  if (buf.subarray(0, 8000).includes(0)) { emit(mk('SKILL-004', rel, 0, 'Unrecognised binary file (NUL bytes); not scanned', ext || base)); return false; }
  return true;
}

/**
 * @param {{root?:string, dirs?:string[], allowlistFile?:string, ignoreFile?:string, now?:string, includeFixtures?:boolean, failOn?:string}} o
 */
export function scanRepo(o = {}) {
  const root = path.resolve(o.root || ROOT);
  const dirs = o.dirs || DEFAULT_DIRS;
  const now = o.now || new Date().toISOString().slice(0, 10);
  const allowFile = o.allowlistFile === undefined ? path.join(root, 'policies/egress-allowlist.yaml') : o.allowlistFile;
  const ignoreFile = o.ignoreFile === undefined ? path.join(root, 'policies/security-scan-ignore.yaml') : o.ignoreFile;
  const allow = loadAllowlist(allowFile);
  const sup = loadSuppressions(ignoreFile, now);
  const pins = new Set();
  try { const s = JSON.parse(fs.readFileSync(path.join(root, 'registry/sources.json'), 'utf8')); for (const r of [...(s.repos || []), ...(s.source_audit || [])]) if (r.commit_sha) pins.add(r.commit_sha); } catch { /* optional */ }
  const files = []; const problems = [];
  for (const d of dirs) walkFiles(root, d, { includeFixtures: !!o.includeFixtures }, files, problems);
  for (const f of files) f.root = root;
  const raw = [];
  if (allow.missing) raw.push(mk('SCAN-002', 'policies/egress-allowlist.yaml', 0, 'Egress allowlist file missing: every non-reserved URL host will be reported', ''));
  for (const p of sup.problems) raw.push(mk('SCAN-001', 'policies/security-scan-ignore.yaml', 0, `Suppression ${p.id} (${p.rule || '?'} @ ${p.path || '?'}): ${p.problem}`, ''));
  for (const p of problems) raw.push(mk('SCAN-002', p.file, 0, `Unreadable: ${p.error}`, ''));
  let scanned = 0;
  for (const f of files) {
    const rel = f.rel.split(path.sep).join('/');
    if (rel === 'scripts/security-scan.mjs') continue; // the rule catalogue necessarily contains every attack pattern; covered by tests/security
    let buf = Buffer.alloc(0);
    if (!f.symlink) { try { buf = fs.readFileSync(path.join(root, f.rel)); } catch (e) { raw.push(mk('SCAN-002', rel, 0, `Unreadable: ${e.message}`, '')); continue; } }
    if (!fileLevelChecks(f, buf, (x) => raw.push(x))) continue;
    scanned++;
    raw.push(...scanContent(rel, buf, { allow, pins }));
  }
  const matchers = sup.active.map((s) => ({ s, re: globToRe(String(s.path)), line: s.line ? Number(s.line) : null, match: s.match || null, used: false }));
  const findings = []; const suppressed = [];
  for (const f of raw) {
    const hit = matchers.find((m) => m.s.rule === f.rule && m.re.test(f.file) && (m.line == null || m.line === f.line) && (!m.match || (f.evidence || '').includes(m.match)));
    if (hit) { hit.used = true; suppressed.push({ ...f, suppressed_by: { id: hit.s.id, reason: hit.s.reason, expires: hit.s.expires } }); } else findings.push(f);
  }
  const cmp = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
  findings.sort(cmp); suppressed.sort(cmp);
  const unused = matchers.filter((m) => !m.used).map((m) => ({ id: m.s.id, rule: m.s.rule, path: m.s.path }));
  const failOn = o.failOn || 'high';
  const bySev = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const f of findings) bySev[f.severity]++;
  const blocking = findings.filter((f) => SEV[f.severity] >= SEV[failOn]);
  return {
    tool: 'eba-security-scan', scanner_version: SCANNER_VERSION, dirs, fail_on: failOn,
    files_scanned: scanned, files_seen: files.length, egress_allowlist_hosts: allow.hosts.length,
    summary: { findings: findings.length, blocking: blocking.length, by_severity: bySev, suppressed: suppressed.length, downgraded: findings.filter((f) => f.downgraded).length, unused_suppressions: unused.length },
    passed: blocking.length === 0,
    findings, suppressed, unused_suppressions: unused,
  };
}

export function humanReport(r) {
  const out = [];
  out.push(`EBA security scan v${r.scanner_version}: ${r.files_scanned} files scanned (${r.dirs.join(', ')})`);
  out.push(`result: ${r.passed ? 'PASS' : 'FAIL'} (fail-on ${r.fail_on}); findings ${r.summary.findings}, blocking ${r.summary.blocking}, suppressed ${r.summary.suppressed}, downgraded-by-context ${r.summary.downgraded}`);
  out.push('by severity: ' + SEVERITIES.slice().reverse().map((s) => `${s}=${r.summary.by_severity[s]}`).join(' '));
  for (const sev of SEVERITIES.slice().reverse()) {
    const list = r.findings.filter((f) => f.severity === sev);
    if (!list.length) continue;
    out.push('', `== ${sev.toUpperCase()} (${list.length}) ==`);
    for (const f of list) out.push(`  [${f.rule}] ${f.file}${f.line ? ':' + f.line : ''}  ${f.message}${f.downgraded ? ' [downgraded: protective context]' : ''}${f.evidence ? `\n      > ${f.evidence}` : ''}`);
  }
  if (r.suppressed.length) { out.push('', `== SUPPRESSED (${r.suppressed.length}) ==`); for (const f of r.suppressed) out.push(`  [${f.rule}] ${f.file}:${f.line}  until ${f.suppressed_by.expires}: ${f.suppressed_by.reason}`); }
  if (r.unused_suppressions.length) out.push('', 'unused suppressions (consider removing): ' + r.unused_suppressions.map((u) => `${u.id}:${u.rule}@${u.path}`).join(', '));
  out.push('', 'Heuristic scanner: a pass means no known pattern matched, not that content is safe.');
  return out.join('\n');
}

// ---------------------------------------------------------------- CLI
function main(argv) {
  const a = argv.slice(2);
  const o = {}; let json = false; let outFile = null;
  const val = (i, n) => { if (a[i + 1] === undefined) throw new Error(`missing value for ${n}`); return a[i + 1]; };
  try {
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      if (x === '--json') json = true;
      else if (x === '--out') outFile = val(i++, x);
      else if (x === '--fail-on') o.failOn = val(i++, x);
      else if (x === '--root') o.root = val(i++, x);
      else if (x === '--paths') o.dirs = val(i++, x).split(',').filter(Boolean);
      else if (x === '--allowlist') o.allowlistFile = path.resolve(val(i++, x));
      else if (x === '--ignore-file') o.ignoreFile = path.resolve(val(i++, x));
      else if (x === '--now') o.now = val(i++, x);
      else if (x === '--include-fixtures') o.includeFixtures = true;
      else if (x === '--list-rules') { for (const [id, r] of Object.entries(RULES)) console.log(`${id}\t${r.sev}\t${r.cat}\t${r.desc}`); return 0; }
      else if (x === '-h' || x === '--help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 17).filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); return 0; }
      else throw new Error(`unknown argument: ${x}`);
    }
    if (o.failOn && !(o.failOn in SEV)) throw new Error(`--fail-on must be one of ${SEVERITIES.join('|')}`);
    if (o.now && !DATE_RE.test(o.now)) throw new Error('--now must be YYYY-MM-DD');
  } catch (e) { console.error(e.message); return 2; }
  let r;
  try { r = scanRepo(o); } catch (e) { console.error(`scan error: ${e.message}`); return 2; }
  if (outFile) { fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true }); fs.writeFileSync(outFile, JSON.stringify(r, null, 2) + '\n'); }
  console.log(json ? JSON.stringify(r, null, 2) : humanReport(r));
  return r.passed ? 0 : 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
