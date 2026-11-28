import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import YAML from 'yaml';
import { ROOT, abs, exists } from '../../../../scripts/lib.mjs';
import { EXIT, loadRegistry, lockDrift, readLock, runNode, wsFile } from '../core.mjs';

const HOST_BINS = { 'claude-code': 'claude', codex: 'codex', cursor: 'cursor' };

/** Presence/version only: `which` + `--version`, no shell, short timeout. */
function detectHost(bin) {
  const w = spawnSync('which', [bin], { encoding: 'utf8', timeout: 5000 });
  if (w.status !== 0) return { found: false };
  const p = w.stdout.trim().split('\n')[0];
  const v = spawnSync(p, ['--version'], { encoding: 'utf8', timeout: 5000, env: { ...process.env, CI: '1' } });
  const text = ((v.stdout || '') + (v.stderr || '')).trim().split('\n')[0] || null;
  return { found: true, path: p, version: v.status === 0 ? text : null };
}

export default {
  name: 'doctor',
  summary: 'check host CLIs, tool manifests, credential refs (set/unset only), registry freshness, lock drift',
  usage: 'eba doctor [--dir <path>] [--json]',
  options: {},
  async run({ ws, out }) {
    const checks = []; let code = 0;
    const add = (name, level, detail) => { checks.push({ name, level, detail }); if (level === 'error') code = EXIT.VALIDATION; out.line(`[${level}] ${name}: ${detail}`); };

    for (const [host, bin] of Object.entries(HOST_BINS)) {
      const d = detectHost(bin);
      add(`host:${host}`, d.found ? 'ok' : 'warn', d.found ? `${bin} at ${d.path}${d.version ? `, version ${d.version}` : ', version unknown'} (adapter layout still unverified)` : `${bin} not found on PATH`);
    }
    const r = runNode(['scripts/build-registry.mjs', '--check']);
    add('registry', r.status === 0 ? 'ok' : 'error', r.status === 0 ? 'index up to date' : 'stale (run eba registry scan)');

    let lock = null;
    try { lock = readLock(ws, { required: false }); } catch (e) { add('lockfile', 'error', e.message); }
    if (!lock && !checks.some((c) => c.name === 'lockfile')) add('lockfile', 'warn', 'no .eba/lock.json (run eba init)');
    if (lock) {
      const drift = lockDrift(lock);
      add('lockfile', drift.length ? 'error' : 'ok', drift.length ? `drift: ${drift.join('; ')}` : `${lock.packs.length} pack(s), ${lock.capabilities.length} capabilities pinned, no drift`);
      let reg; try { reg = loadRegistry(); } catch { reg = { tools: new Map() }; }
      const missing = lock.tools.filter((t) => !(reg.tools.has(t.id) && exists(abs(reg.tools.get(t.id).path))));
      add('tool-manifests', missing.length ? 'error' : 'ok', missing.length ? `missing: ${missing.map((t) => t.id).join(', ')}` : `${lock.tools.length} tool manifest(s) present`);
    }

    const biz = wsFile(ws, 'business.yaml');
    const creds = [];
    if (fs.existsSync(biz)) {
      let doc = null; try { doc = YAML.parse(fs.readFileSync(biz, 'utf8')); } catch { add('business.yaml', 'error', 'not valid YAML'); }
      for (const [cid, c] of Object.entries(doc?.connectors || {})) {
        const ref = c && c.credentialRef;
        if (typeof ref !== 'string') continue;
        const m = /^env:([A-Za-z_][A-Za-z0-9_]*)$/.exec(ref);
        if (!m) { creds.push({ connector: cid, ref: '(unsupported ref format)', state: 'invalid' }); continue; }
        creds.push({ connector: cid, ref: ref, state: process.env[m[1]] ? 'set' : 'unset' }); // never the value
      }
      for (const c of creds) add(`credentialRef:${c.connector}`, c.state === 'set' ? 'ok' : 'warn', `${c.ref} is ${c.state}`);
      if (!creds.length) add('credentialRefs', 'ok', 'none declared (mock transports)');
    } else add('business.yaml', 'warn', 'not found in workspace');
    out.line(code === 0 ? 'doctor: no blocking problems' : 'doctor: problems found');
    return { exitCode: code, checks, credentials: creds };
  },
};
