// Cron-like scheduler with timezone support (default Asia/Ho_Chi_Minh, UTC+7, no DST). Time comes from the injected clock only.
// Semantics: a schedule fires at most once per slot, durably (slot key = schedule id + slot instant => deterministic runId, so a
// restart or a second worker cannot double-fire); if several slots were missed (process down) only the LATEST due slot fires (coalesce).
export const ICT = 'Asia/Ho_Chi_Minh';
const fmtCache = new Map();
function parts(ms, tz) {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }); fmtCache.set(tz, f); }
  const o = {}; for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday) };
}
export const localDate = (ms, tz = ICT) => { const p = parts(ms, tz); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };

function field(src, min, max, name) {
  const set = new Set();
  for (const part of String(src).split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) throw new Error(`cron: bad ${name} field "${src}"`);
    let [lo, hi] = m[1] === '*' ? [min, max] : m[1].includes('-') ? m[1].split('-').map(Number) : [Number(m[1]), m[2] ? max : Number(m[1])];
    const step = m[2] ? Number(m[2]) : 1;
    if (lo < min || hi > max || lo > hi || step < 1) throw new Error(`cron: ${name} out of range "${src}"`);
    for (let v = lo; v <= hi; v += step) set.add(v);
  }
  return set;
}
/** "m h dom mon dow" (0=Sun; 7 not accepted) or "daily@HH:MM". */
export function parseCron(expr) {
  const d = /^daily@(\d{1,2}):(\d{2})$/.exec(expr);
  if (d) expr = `${Number(d[2])} ${Number(d[1])} * * *`;
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`cron: expected 5 fields, got "${expr}"`);
  return { mi: field(f[0], 0, 59, 'minute'), h: field(f[1], 0, 23, 'hour'), dom: field(f[2], 1, 31, 'day-of-month'), mo: field(f[3], 1, 12, 'month'), dow: field(f[4], 0, 6, 'day-of-week'), domStar: f[2] === '*', dowStar: f[4] === '*' };
}
/** First instant strictly after `afterMs` whose local wall-clock time matches. Skips whole days/hours when they cannot match. */
export function nextFire(expr, afterMs, tz = ICT) {
  const c = typeof expr === 'string' ? parseCron(expr) : expr;
  let t = Math.floor(afterMs / 60000) * 60000 + 60000;
  for (let i = 0; i < 400000; i++) {
    const p = parts(t, tz);
    const dayOk = c.mo.has(p.mo) && (c.domStar && c.dowStar ? true : c.domStar ? c.dow.has(p.dow) : c.dowStar ? c.dom.has(p.d) : c.dom.has(p.d) || c.dow.has(p.dow));
    if (!dayOk) { t += ((23 - p.h) * 60 + (59 - p.mi) + 1) * 60000; continue; }
    if (!c.h.has(p.h)) { t += (59 - p.mi + 1) * 60000; continue; }
    if (!c.mi.has(p.mi)) { t += 60000; continue; }
    return t;
  }
  throw new Error('cron: no matching time within the search horizon');
}

export class CronScheduler {
  constructor({ runtime }) { this.rt = runtime; }
  /** @param {{id:string, tenantId:string, workflowId:string, cron:string, tz?:string, input?:object|((slot:{iso:string,date:string})=>object), path?:string}} s  input functions are not persisted: re-add on start */
  add(s) {
    parseCron(s.cron); const tz = s.tz ?? ICT;
    const prev = this.rt.state.tx.get('schedules', s.id);
    const rec = { id: s.id, tenantId: s.tenantId, workflowId: s.workflowId, cron: s.cron, tz, path: s.path ?? null, enabled: true, createdAt: prev?.createdAt ?? this.rt.clock.now(), lastSlot: prev?.lastSlot ?? null, input: typeof s.input === 'function' ? null : s.input ?? {} };
    this.rt.state.tx.tx((t) => t.put('schedules', s.id, rec));
    if (typeof s.input === 'function') this.inputFns = { ...(this.inputFns || {}), [s.id]: s.input };
    return rec;
  }
  remove(id) { this.rt.state.tx.tx((t) => t.del('schedules', id)); }
  list() { return this.rt.state.tx.values('schedules'); }
  async fireDue() {
    let fired = false; const now = this.rt.clock.now();
    for (const s of this.list().filter((x) => x.enabled)) {
      let slot = null; let from = s.lastSlot ?? s.createdAt;
      for (let guard = 0; guard < 10000; guard++) { const n = nextFire(s.cron, from, s.tz); if (n > now) break; slot = n; from = n; }
      if (slot === null) continue;
      const iso = new Date(slot).toISOString(); const date = localDate(slot, s.tz);
      const input = this.inputFns?.[s.id] ? this.inputFns[s.id]({ iso, date }) : { ...(s.input || {}), date, slot: iso };
      this.rt.startRun({ workflowId: s.workflowId, tenantId: s.tenantId, input, idempotencyKey: `sched:${s.id}:${iso}`, path: s.path, correlationId: `corr-sched-${s.id}-${date}` });
      this.rt.state.tx.tx((t) => t.put('schedules', s.id, { ...t.get('schedules', s.id), lastSlot: slot }));
      this.rt.state.emit({ eventType: 'schedule.fired', tenantId: s.tenantId, correlationId: `corr-sched-${s.id}-${date}`, source: 'scheduler', summary: `${s.id} slot ${iso} (${s.tz} ${date})` });
      fired = true;
    }
    return fired;
  }
}
