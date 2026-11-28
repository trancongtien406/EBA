#!/usr/bin/env node
// Lifecycle for the LOCAL Paperclip sandbox (E3 trial). Usage: node scripts/paperclip-sandbox.mjs start|stop|status|smoke
// Everything lives in .sandbox/paperclip/ (gitignored). Binds 127.0.0.1 only, telemetry disabled, HOME/XDG redirected into the sandbox,
// no API keys. Stops ONLY the pid it recorded (and its embedded postgres pid from postmaster.pid inside the sandbox data dir).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SB = path.join(ROOT, '.sandbox', 'paperclip');
const SRC = path.join(SB, 'src');
const PID_FILE = path.join(SB, 'server.pid');
const LOG = path.join(SB, 'server.log');
export const PORT = Number(process.env.EBA_PAPERCLIP_PORT ?? 3199);
export const URL_BASE = (() => { const u = new URL('http://127.0.0.1'); u.port = String(PORT); return u.origin; })();
const PG_PID = path.join(SB, 'data', 'instances', 'eba-sandbox', 'db', 'postmaster.pid');

export function sandboxEnv() {
  const e = {
    PATH: process.env.PATH, LANG: process.env.LANG ?? 'en_US.UTF-8',
    HOME: path.join(SB, 'home'), XDG_CONFIG_HOME: path.join(SB, 'home', '.config'), XDG_CACHE_HOME: path.join(SB, 'home', '.cache'),
    XDG_DATA_HOME: path.join(SB, 'home', '.local', 'share'), TMPDIR: path.join(SB, 'tmp'),
    PAPERCLIP_HOME: path.join(SB, 'data'), PAPERCLIP_INSTANCE_ID: 'eba-sandbox', PORT: String(PORT), HOST: '127.0.0.1',
    PAPERCLIP_BIND: 'loopback', PAPERCLIP_DEPLOYMENT_MODE: 'local_trusted',
    PAPERCLIP_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', PAPERCLIP_TELEMETRY_ENDPOINT: 'http://127.0.0.1:9/dead',
    NODE_ENV: 'development',
  }; // deliberately no ANTHROPIC_/OPENAI_ keys, no DATABASE_URL: the parent environment is NOT inherited.
  return e;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readPid = (f) => { try { return Number(fs.readFileSync(f, 'utf8').split('\n')[0]) || null; } catch { return null; } };
async function health() { try { const r = await fetch(`${URL_BASE}/api/health`, { signal: AbortSignal.timeout(3000), redirect: 'manual' }); return r.ok ? await r.json() : null; } catch { return null; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start() {
  if (!fs.existsSync(path.join(SRC, 'server', 'src', 'index.ts'))) throw new Error('sandbox not installed: see docs/orchestration/live-trial.md (clone + pnpm install --ignore-scripts)');
  const old = readPid(PID_FILE); if (old && alive(old)) { console.log(`already running pid ${old}`); return; }
  fs.mkdirSync(path.join(SB, 'tmp'), { recursive: true });
  const out = fs.openSync(LOG, 'a');
  const child = spawn(path.join(SRC, 'server', 'node_modules', '.bin', 'tsx'), ['src/index.ts'], { cwd: path.join(SRC, 'server'), env: sandboxEnv(), detached: true, stdio: ['ignore', out, out] });
  fs.writeFileSync(PID_FILE, `${child.pid}\n`); child.unref();
  console.log(`started pid ${child.pid}, waiting for ${URL_BASE}/api/health (first run applies ~500 migrations, can take minutes)`);
  for (let i = 0; i < 180; i++) { await sleep(2000); if (!alive(child.pid)) throw new Error(`server exited; see ${LOG}`); const h = await health(); if (h?.status === 'ok') { console.log(`ready: mode=${h.deploymentMode} version=${h.version} commit=${String(h.commit).slice(0, 12)}`); return; } }
  throw new Error('timeout waiting for health');
}

async function stop() {
  const pid = readPid(PID_FILE);
  if (pid && alive(pid)) { try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } } for (let i = 0; i < 30 && alive(pid); i++) await sleep(500); if (alive(pid)) { try { process.kill(-pid, 'SIGKILL'); } catch { process.kill(pid, 'SIGKILL'); } } console.log(`stopped server pid ${pid}`); } else console.log('server not running');
  fs.rmSync(PID_FILE, { force: true });
  const pg = readPid(PG_PID); // embedded postgres we started inside the sandbox data dir; only stop it if the pidfile is ours
  if (pg && alive(pg)) { try { process.kill(pg, 'SIGTERM'); } catch { /* gone */ } for (let i = 0; i < 20 && alive(pg); i++) await sleep(500); if (alive(pg)) process.kill(pg, 'SIGKILL'); console.log(`stopped embedded postgres pid ${pg}`); }
}

async function status() {
  const pid = readPid(PID_FILE); const h = await health();
  console.log(JSON.stringify({ pid, pidAlive: pid ? alive(pid) : false, url: URL_BASE, health: h ? { status: h.status, mode: h.deploymentMode, version: h.version } : null }));
  const l = spawnSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.split('\n').filter((x) => new RegExp(`:(${PORT}|54329)\\b`).test(x));
  console.log(l.length ? l.join('\n') : 'no sandbox listeners');
}

async function smoke() {
  const { createPaperclipLive } = await import('../packages/orchestration/adapters/paperclip-live.mjs');
  const pc = createPaperclipLive({ baseUrl: URL_BASE });
  const h = await pc.health(); console.log('health', h.status, h.deploymentMode, h.version);
  console.log('adapters', (await pc.adapters()).join(','));
  const co = await pc.createCompany({ name: `eba-smoke-${Date.now()}` });
  try { const ag = await pc.createAgent(co.id, { name: 'smoke', role: 'general', adapterType: 'http', adapterConfig: { url: 'http://127.0.0.1:9/never' } }); const is = await pc.createIssue(co.id, { title: 'smoke task' }); console.log('agent', ag.id.slice(0, 8), 'issue', is.identifier, (await pc.getIssue(is.id)).status); }
  finally { await pc.deleteCompany(co.id); console.log('smoke company deleted'); }
}

const cmd = process.argv[2];
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fn = { start, stop, status, smoke }[cmd];
  if (!fn) { console.error('usage: paperclip-sandbox.mjs start|stop|status|smoke'); process.exit(2); }
  fn().catch((e) => { console.error(e.message); process.exit(1); });
}
