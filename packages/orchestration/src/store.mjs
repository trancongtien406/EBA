import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const GENESIS = '0'.repeat(64);

function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
const hashBody = (e) => { const { prev, hash, ...b } = e; return b; };
const h = (s) => createHash('sha256').update(s).digest('hex');

/** Hash-chained audit entries (tamper-evident, same idea as the policy gateway audit; NOT that audit: separate log). */
export class AuditChain {
  constructor(entries = []) { this.entries = entries; }
  head() { return this.entries.length ? this.entries[this.entries.length - 1].hash : GENESIS; }
  make(body) {
    const prev = this.head();
    const e = { seq: this.entries.length + 1, ...body, prev };
    e.hash = h(prev + canon(hashBody(e)));
    return e;
  }
  push(e) { this.entries.push(e); return e; }
  verify() {
    let prev = GENESIS;
    for (const e of this.entries) {
      const { hash, ...rest } = e;
      if (rest.prev !== prev || h(prev + canon(hashBody(rest))) !== hash) return { ok: false, brokenAt: e.seq };
      prev = hash;
    }
    return { ok: true, length: this.entries.length };
  }
}

export class MemoryStore {
  constructor() { this.snapshot = null; this.audit = []; }
  loadState() { return this.snapshot ? JSON.parse(this.snapshot) : null; }
  saveState(s) { this.snapshot = JSON.stringify(s); }
  loadAudit() { return this.audit.map((e) => ({ ...e })); }
  appendAudit(e) { this.audit.push({ ...e }); }
}

/** state.json (atomic tmp+rename) + audit.jsonl (append). Single writer per directory; no lock (documented limitation). */
export class FileStore {
  constructor({ dir }) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.statePath = join(dir, 'state.json');
    this.auditPath = join(dir, 'audit.jsonl');
  }
  loadState() { return existsSync(this.statePath) ? JSON.parse(readFileSync(this.statePath, 'utf8')) : null; }
  saveState(s) {
    const tmp = `${this.statePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
    renameSync(tmp, this.statePath);
  }
  loadAudit() {
    if (!existsSync(this.auditPath)) return [];
    return readFileSync(this.auditPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }
  appendAudit(e) { appendFileSync(this.auditPath, `${JSON.stringify(e)}\n`, { mode: 0o600 }); }
}
