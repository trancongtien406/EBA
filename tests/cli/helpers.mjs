import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BIN = path.join(ROOT, 'bin', 'eba.mjs');

export function eba(args, { env = {}, cwd = ROOT } = {}) {
  const e = { ...process.env, ...env }; delete e.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, env: e, encoding: 'utf8', timeout: 300000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
export const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eba-cli-'));
export const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
export function snapshot(dir) {
  const o = {};
  const rec = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) rec(p); else o[path.relative(dir, p)] = fs.readFileSync(p, 'utf8'); } };
  rec(dir); return o;
}
