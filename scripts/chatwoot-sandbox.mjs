#!/usr/bin/env node
// EBA Chatwoot sandbox manager (private local use). Own compose project "eba-chatwoot-sandbox"; everything lives in .sandbox/chatwoot/ (gitignored).
//   node scripts/chatwoot-sandbox.mjs up|down|status|seed|smoke
// Secrets are generated with crypto, written only to .sandbox/chatwoot/.env and tokens.env (mode 600) and never printed.
// `down` removes containers + volumes + the token file. Images are NOT removed (see docs/providers/chatwoot-live-trial.md).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIR = path.join(ROOT, '.sandbox', 'chatwoot');
const ENV = path.join(DIR, '.env');
const TOKENS = path.join(DIR, 'tokens.env');
const PREPARED = path.join(DIR, '.prepared');
const PROJECT = 'eba-chatwoot-sandbox';
const rand = (n) => crypto.randomBytes(n).toString('hex');

const COMPOSE = `# EBA throwaway Chatwoot sandbox. Local only. Secrets come from .env (generated, never committed).
name: eba-chatwoot-sandbox
x-rails: &rails
  image: chatwoot/chatwoot:latest
  platform: linux/arm64
  restart: "no"
  networks: [backend]
  environment: &renv
    NODE_ENV: production
    RAILS_ENV: production
    INSTALLATION_ENV: docker
    SECRET_KEY_BASE: \${SECRET_KEY_BASE}
    FRONTEND_URL: http://127.0.0.1:\${CW_PORT:-3100}
    FORCE_SSL: "false"
    ENABLE_ACCOUNT_SIGNUP: "false"
    DISABLE_TELEMETRY: "true"
    POSTGRES_HOST: postgres
    POSTGRES_PORT: "5432"
    POSTGRES_DATABASE: chatwoot
    POSTGRES_USERNAME: chatwoot
    POSTGRES_PASSWORD: \${PG_PASSWORD}
    REDIS_URL: redis://:\${REDIS_PASSWORD}@redis:6379
    REDIS_PASSWORD: \${REDIS_PASSWORD}
    LOG_LEVEL: warn
    RAILS_LOG_TO_STDOUT: "true"
    RAILS_MAX_THREADS: "3"
    WEB_CONCURRENCY: "0"
    SIDEKIQ_CONCURRENCY: "2"
    MALLOC_ARENA_MAX: "2"
    ACTIVE_STORAGE_SERVICE: local
    # no SMTP_ADDRESS => no outbound mail
    ENABLE_PUSH_RELAY_SERVER: "false"
    ASSET_CDN_HOST: ""
    SAFE_FETCH_ALLOW_PRIVATE_NETWORK: "true"   # sandbox only: lets webhooks reach a receiver on the host
    RACK_ATTACK_LIMIT: "200"                   # sandbox only: low per-minute per-IP limit so HTTP 429 can be provoked (default 3000)
services:
  postgres:
    image: pgvector/pgvector:pg16
    platform: linux/arm64
    networks: [backend]
    environment: { POSTGRES_DB: chatwoot, POSTGRES_USER: chatwoot, POSTGRES_PASSWORD: "\${PG_PASSWORD}" }
    command: ["postgres", "-c", "shared_buffers=64MB", "-c", "max_connections=40"]
    volumes: [pgdata:/var/lib/postgresql/data]
    mem_limit: 320m
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U chatwoot -d chatwoot"], interval: 5s, retries: 20 }
  redis:
    image: redis:7
    platform: linux/arm64
    networks: [backend]
    command: ["sh", "-c", "exec redis-server --requirepass \\"$$REDIS_PASSWORD\\" --maxmemory 96mb --save '' --appendonly no"]
    environment: { REDIS_PASSWORD: "\${REDIS_PASSWORD}" }
    mem_limit: 128m
  prepare:
    <<: *rails
    profiles: [prepare]
    depends_on: { postgres: { condition: service_healthy }, redis: { condition: service_started } }
    entrypoint: []
    command: ["bundle", "exec", "rails", "db:chatwoot_prepare"]
    mem_limit: 1000m
  web:
    <<: *rails
    depends_on: { postgres: { condition: service_healthy }, redis: { condition: service_started } }
    entrypoint: []
    command: ["bundle", "exec", "rails", "s", "-p", "3000", "-b", "0.0.0.0"]
    ports: ["127.0.0.1:\${CW_PORT:-3100}:3000"]
    networks: [backend, edge]
    mem_limit: 900m
  sidekiq:
    <<: *rails
    depends_on: { postgres: { condition: service_healthy }, redis: { condition: service_started } }
    entrypoint: []
    command: ["bundle", "exec", "sidekiq", "-C", "config/sidekiq.yml"]
    networks: [backend, edge]
    mem_limit: 800m
networks:
  backend: { internal: true }
  edge: {}
volumes:
  pgdata: {}
`;

function sh(args, { input, capture = false } = {}) {
  const r = spawnSync('docker', ['compose', '-p', PROJECT, '-f', path.join(DIR, 'compose.yaml'), '--env-file', ENV, ...args], { cwd: DIR, input, encoding: 'utf8', stdio: capture || input ? ['pipe', 'pipe', 'inherit'] : 'inherit', maxBuffer: 64 * 1024 * 1024 });
  return r;
}
export function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}
function writeSecret(file, obj) { fs.writeFileSync(file, Object.entries(obj).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 }); fs.chmodSync(file, 0o600); }
function ensureFiles() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'compose.yaml'), COMPOSE);
  if (!fs.existsSync(ENV)) writeSecret(ENV, { SECRET_KEY_BASE: rand(64), PG_PASSWORD: rand(16), REDIS_PASSWORD: rand(16), CW_PORT: '3100' });
}
const port = () => readEnvFile(ENV).CW_PORT || '3100';
async function health() {
  try { const r = await fetch(`http://127.0.0.1:${port()}/api`, { signal: AbortSignal.timeout(3000) }); return r.ok ? await r.json() : null; } catch { return null; }
}

const SEED_RUBY = `
require 'securerandom'; require 'json'
pw = -> { "Aa1!" + SecureRandom.hex(14) }
out = { accounts: {} }
mkuser = lambda do |acct, name, email, role|
  p = pw.call
  u = User.new(name: name, email: email, password: p, password_confirmation: p); u.skip_confirmation!; u.save!
  AccountUser.create!(account: acct, user: u, role: role)
  u
end
%w[A B].each do |k|
  a = Account.create!(name: "EBA Sandbox #{k}")
  admin = mkuser.call(a, "EBA Admin #{k}", "eba-admin-#{k.downcase}@eba-sandbox.test", :administrator)
  agent = mkuser.call(a, "EBA Agent #{k}", "eba-agent-#{k.downcase}@eba-sandbox.test", :agent)
  ch = Channel::Api.create!(account: a, webhook_url: 'http://127.0.0.1:9/unused')
  ib = Inbox.create!(account: a, name: "EBA API inbox #{k}", channel: ch)
  InboxMember.create!(inbox: ib, user: admin); InboxMember.create!(inbox: ib, user: agent)
  bot = AgentBot.create!(name: "EBA Bot #{k}", account: a, outgoing_url: 'http://127.0.0.1:9/unused')
  out[:accounts][k] = { account_id: a.id, inbox_id: ib.id, inbox_identifier: ch.identifier, admin_id: admin.id, admin_token: admin.access_token.token, agent_id: agent.id, agent_token: agent.access_token.token, bot_id: bot.id, bot_token: bot.access_token.token }
end
puts "EBA_SEED_JSON=" + out.to_json
`;

async function main(cmd) {
  if (cmd === 'up') {
    ensureFiles();
    sh(['up', '-d', '--wait', 'postgres', 'redis']);
    if (!fs.existsSync(PREPARED)) {
      const r = sh(['--profile', 'prepare', 'run', '--rm', 'prepare']);
      if (r.status !== 0) { console.error('db prepare failed'); process.exit(1); }
      fs.writeFileSync(PREPARED, new Date().toISOString());
    }
    sh(['up', '-d', 'web', 'sidekiq']);
    for (let i = 0; i < 60; i++) { const h = await health(); if (h) { console.log(`chatwoot ${h.version} ready on 127.0.0.1:${port()}`); return; } await new Promise((r) => setTimeout(r, 5000)); }
    console.error('chatwoot did not become healthy in 5 min'); process.exit(1);
  } else if (cmd === 'down') {
    ensureFiles();
    sh(['--profile', 'prepare', 'down', '-v', '--remove-orphans']);
    for (const f of [TOKENS, PREPARED]) fs.rmSync(f, { force: true });
    console.log('containers, network, volumes and token file removed');
  } else if (cmd === 'status') {
    ensureFiles(); sh(['ps']);
    const h = await health(); console.log(h ? `api: up, version ${h.version}` : 'api: down');
    console.log(fs.existsSync(TOKENS) ? 'seeded: yes (tokens.env present, values not shown)' : 'seeded: no');
  } else if (cmd === 'seed') {
    ensureFiles();
    if (fs.existsSync(TOKENS)) { console.log('already seeded (run down then up to reset)'); return; }
    const r = sh(['exec', '-T', 'web', 'bundle', 'exec', 'rails', 'runner', '-'], { input: SEED_RUBY });
    const line = (r.stdout || '').split('\n').find((l) => l.startsWith('EBA_SEED_JSON='));
    if (r.status !== 0 || !line) { console.error('seed failed (output suppressed to avoid leaking secrets)'); process.exit(1); }
    const s = JSON.parse(line.slice('EBA_SEED_JSON='.length));
    const e = { EBA_CHATWOOT_URL: `http://127.0.0.1:${port()}` };
    for (const [k, v] of Object.entries(s.accounts)) for (const [f, val] of Object.entries(v)) e[`EBA_CHATWOOT_${k}_${f.toUpperCase()}`] = val;
    writeSecret(TOKENS, e);
    console.log('seeded accounts:', Object.entries(s.accounts).map(([k, v]) => `${k}=account ${v.account_id}/inbox ${v.inbox_id}/agent ${v.agent_id}`).join(', '), '(tokens stored in .sandbox/chatwoot/tokens.env)');
  } else if (cmd === 'smoke') {
    const t = readEnvFile(TOKENS);
    if (!t.EBA_CHATWOOT_URL) { console.error('not seeded: run up and seed first'); process.exit(1); }
    const r = spawnSync(process.execPath, ['--test', path.join(ROOT, 'tests', 'providers-live', 'chatwoot.live.test.mjs')], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...t, EBA_ALLOW_NETWORK: '1' } });
    process.exit(r.status ?? 1);
  } else { console.error('usage: chatwoot-sandbox.mjs up|down|status|seed|smoke'); process.exit(2); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv[2]);
