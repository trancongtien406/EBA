// Pluggable persistence. Synchronous by design (single-writer, local, no DB server).
//  * MemoryStore: process-local.
//  * FileStore: one JSONL file per collection; each record is ONE O_APPEND write of `json\n` followed by fsync;
//    replay-on-open rebuilds state; an unterminated trailing line (torn write from a crash) is truncated and reported;
//    a corrupt complete line fails closed (StoreCorruptionError).
// Collection API: log style  -> append(rec), all()
//                 key/value  -> put(key,val), get(key), del(key), entries()
import fs from 'node:fs';
import path from 'node:path';
import { clone } from './util.mjs';

export class StoreCorruptionError extends Error {
  constructor(file, line, why) { super(`store corruption in ${file} line ${line}: ${why}`); this.name = 'StoreCorruptionError'; this.file = file; this.line = line; }
}

class Collection {
  constructor(name, sink, records) {
    this.name = name; this.sink = sink; this.log = []; this.map = new Map();
    for (const r of records) this.#apply(r);
  }
  #apply(r) {
    if (r && r._op === 'put') this.map.set(r.key, r.value);
    else if (r && r._op === 'del') this.map.delete(r.key);
    else this.log.push(r);
  }
  append(rec) { const c = clone(rec); this.sink.write(c); this.log.push(c); return c; }
  all() { return clone(this.log); }
  get length() { return this.log.length; }
  put(key, value) { const v = clone(value); this.sink.write({ _op: 'put', key, value: v }); this.map.set(key, v); }
  get(key) { return this.map.has(key) ? clone(this.map.get(key)) : undefined; }
  has(key) { return this.map.has(key); }
  del(key) { if (this.map.has(key)) { this.sink.write({ _op: 'del', key }); this.map.delete(key); } }
  entries() { return [...this.map.entries()].map(([k, v]) => [k, clone(v)]); }
  values() { return [...this.map.values()].map(clone); }
}
const NULL_SINK = { write() {}, close() {} };

export class MemoryStore {
  constructor() { this.cols = new Map(); this.recovery = []; }
  collection(name) { if (!this.cols.has(name)) this.cols.set(name, new Collection(name, NULL_SINK, [])); return this.cols.get(name); }
  close() {}
}

export class FileStore {
  /** @param {{dir:string, fsync?:boolean}} o */
  constructor({ dir, fsync = true }) {
    if (!dir) throw new Error('FileStore requires dir');
    this.dir = path.resolve(dir); this.fsync = fsync; this.cols = new Map(); this.fds = new Map(); this.recovery = []; this.closed = false;
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  collection(name) {
    if (this.closed) throw new Error('store closed');
    if (!/^[a-z][a-z0-9_-]*$/.test(name)) throw new Error('bad collection name');
    if (this.cols.has(name)) return this.cols.get(name);
    const file = path.join(this.dir, name + '.jsonl');
    const records = this.#replay(file, name);
    const fd = fs.openSync(file, 'a', 0o600);
    if (this.fsync) this.#syncDir();
    this.fds.set(name, fd);
    const store = this;
    const sink = {
      write(rec) {
        const buf = Buffer.from(JSON.stringify(rec) + '\n', 'utf8');
        let off = 0; while (off < buf.length) off += fs.writeSync(fd, buf, off); // single O_APPEND write in practice
        if (store.fsync) fs.fsyncSync(fd);
      },
    };
    const c = new Collection(name, sink, records); this.cols.set(name, c); return c;
  }
  #syncDir() { try { const d = fs.openSync(this.dir, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* not supported on all platforms */ } }
  #replay(file, name) {
    if (!fs.existsSync(file)) return [];
    const text = fs.readFileSync(file, 'utf8');
    const out = []; let pos = 0; let lineNo = 0;
    while (pos < text.length) {
      const nl = text.indexOf('\n', pos); lineNo++;
      if (nl === -1) { // torn tail: bytes after the last newline were never acknowledged
        const rest = text.slice(pos);
        fs.truncateSync(file, Buffer.byteLength(text.slice(0, pos), 'utf8'));
        this.recovery.push({ collection: name, truncatedBytes: Buffer.byteLength(rest, 'utf8'), line: lineNo });
        break;
      }
      const line = text.slice(pos, nl); pos = nl + 1;
      if (line === '') continue;
      try { out.push(JSON.parse(line)); } catch (e) { throw new StoreCorruptionError(file, lineNo, 'invalid JSON'); }
    }
    return out;
  }
  close() { for (const fd of this.fds.values()) { try { fs.closeSync(fd); } catch { /* already closed */ } } this.fds.clear(); this.closed = true; }
}
