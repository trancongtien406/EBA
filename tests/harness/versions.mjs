// Versioned skill/policy registry + workflow runs that PIN versions at start (model of master doc ch.11 rollback rule).
export class SkillVersionRegistry {
  constructor() { this.versions = new Map(); this.active = new Map(); this.history = []; }
  publish(id, version, content) { this.versions.set(`${id}@${version}`, Object.freeze({ id, version, ...content })); this.history.push({ op: 'publish', id, version }); }
  promote(id, version) { if (!this.versions.has(`${id}@${version}`)) throw new Error('unknown version'); this.active.set(id, version); this.history.push({ op: 'promote', id, version }); }
  /** Rollback moves the active pointer only; published versions are never deleted. */
  rollback(id, toVersion) { if (!this.versions.has(`${id}@${toVersion}`)) throw new Error('unknown version'); this.active.set(id, toVersion); this.history.push({ op: 'rollback', id, version: toVersion }); }
  get(id, version) { return this.versions.get(`${id}@${version}`); }
  activeVersion(id) { return this.active.get(id); }
}
export class WorkflowRun {
  constructor(registry, skillIds, name) { this.registry = registry; this.name = name; this.pinned = Object.fromEntries(skillIds.map((s) => [s, registry.activeVersion(s)])); this.cursor = 0; this.checkpoints = []; this.done = false; }
  steps() { return Object.entries(this.pinned).flatMap(([id, v]) => this.registry.get(id, v).steps.map((s) => ({ skill: id, version: v, step: s }))); }
  next() { const all = this.steps(); if (this.cursor >= all.length) { this.done = true; return null; } const s = all[this.cursor++]; this.checkpoints.push({ ...s }); return s; }
}
