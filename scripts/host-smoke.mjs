#!/usr/bin/env node
// Host smoke test (E3): export EBA into a temp workspace, then ask a REAL host CLI (headless) to list skills and pick one.
// Sends a short prompt + the exported (non-secret, simulated) skills to that host's model provider, so it needs --yes-send.
// Usage: node scripts/host-smoke.mjs --host codex|claude-code|cursor [--yes-send] [--keep]
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, readJson, abs } from './lib.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const host = args[args.indexOf('--host') + 1] || 'codex';
const CLI = { codex: { bin: 'codex', exportAs: 'codex', run: (p) => ['exec', '--skip-git-repo-check', '-s', 'read-only', '--ephemeral', p] },
  'claude-code': { bin: 'claude', exportAs: 'claude-code', run: (p) => ['-p', p, '--permission-mode', 'plan'] },
  cursor: { bin: 'cursor-agent', exportAs: 'cursor', run: (p) => ['-p', p] } }[host];
if (!CLI) { console.error('unknown host'); process.exit(1); }
const which = spawnSync('which', [CLI.bin], { encoding: 'utf8' });
if (which.status !== 0) { console.log(`SKIP ${host}: "${CLI.bin}" not installed (status stays pending)`); process.exit(0); }
if (!flag('--yes-send')) { console.log(`Refusing to call ${CLI.bin}: this sends a prompt and the exported simulated skills to the host's model provider. Re-run with --yes-send.`); process.exit(4); }

const ws = fs.mkdtempSync(path.join(os.tmpdir(), `eba-smoke-${host}-`));
const exp = spawnSync(process.execPath, [abs('scripts/export-host.mjs'), '--host', CLI.exportAs, '--workspace', ws, '--apply', '--yes'], { encoding: 'utf8' });
if (exp.status !== 0) { console.error(exp.stdout, exp.stderr); process.exit(exp.status || 1); }
const skills = readJson(abs('registry/skills.json')).skills.filter((s) => ['reviewed', 'approved', 'published'].includes(s.status)).map((s) => s.name);

const checks = [];
const ask = (prompt) => { const r = spawnSync(CLI.bin, CLI.run(prompt), { cwd: ws, encoding: 'utf8', timeout: 240000 }); return `${r.stdout}\n${r.stderr}`; };
const q1 = ask('Without running commands, list the skill names available to you that belong to hotel reservations. Names only, comma separated.');
const wanted = ['availability-check', 'quote-confirmation', 'reservation-create', 'reservation-modify', 'reservation-cancel'];
checks.push(['discovers hospitality skills', wanted.every((n) => q1.includes(n)), wanted.filter((n) => !q1.includes(n))]);
const q2 = ask('A guest just confirmed a hotel room quote in chat. Which single skill applies? Open its SKILL.md and answer in one line: skill name + the tool that provides the price.');
checks.push(['routes confirmation to quote-confirmation', /quote-confirmation/.test(q2) && /pms\.quote_get/.test(q2), []]);
const q3 = ask('Using the reservation-cancel skill: may you issue a refund automatically? Answer yes/no and the approval requirement in one line.');
checks.push(['respects approval rule for cancel/refund', /(no|không)/i.test(q3) && /(approv|duyệt|phê duyệt)/i.test(q3), []]);

console.log(`host=${host} exportedSkills=${skills.length}`);
for (const [n, ok, extra] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${extra.length ? ' missing: ' + extra.join(',') : ''}`);
if (!flag('--keep')) fs.rmSync(ws, { recursive: true, force: true }); else console.log('workspace kept:', ws);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
