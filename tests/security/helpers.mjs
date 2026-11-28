import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
export const FIX = path.join(HERE, 'fixtures');
export const ALLOW = path.join(FIX, 'policies', 'allow.yaml');

export const mkTmp = (p = 'eba-sec-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
export const rmTmp = (d) => fs.rmSync(d, { recursive: true, force: true });

/** Write {relPath: content} into a fresh temp root. */
export function writeTree(files, root = mkTmp()) {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return root;
}
/** Rules that fired across the whole test file (checked by the coverage test at the end of rules.test.mjs). */
export const fired = new Set();
export const ruleIds = (r) => { const ids = r.findings.map((f) => f.rule); ids.forEach((i) => fired.add(i)); return ids; };
