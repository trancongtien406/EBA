// Loads simulated fixtures, tool manifests, policies and eval cases from disk (the only fs access in the harness).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'));
const readYaml = (...p) => YAML.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'));
const FX = ['tests', 'fixtures', 'hospitality'];

/** Fresh deep copy on every call: each test case starts from a reset fixture. */
export function loadFixtures() {
  return {
    pms: readJson(...FX, 'pms.json'), guests: readJson(...FX, 'guests.json'), inbox: readJson(...FX, 'inbox-events.json'),
    quotes: readJson(...FX, 'quotes.json'), races: readJson(...FX, 'races.json'), socialPosts: readJson(...FX, 'social-posts.json'),
    reportsSource: readJson(...FX, 'reports-source.json'),
  };
}
export function loadManifests() {
  const dir = path.join(ROOT, 'connectors', 'manifests'); const m = new Map();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) { const x = readYaml('connectors', 'manifests', f); m.set(x.id, x); }
  return m;
}
export function loadPolicies() {
  const dir = path.join(ROOT, 'policies'); const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) out[path.basename(f, '.yaml')] = readYaml('policies', f);
  return out;
}
export function loadEvalCases() {
  const dir = path.join(ROOT, 'evaluations', 'cases');
  return fs.readdirSync(dir).filter((n) => /^T\d\d\.yaml$/.test(n)).sort().map((f) => ({ file: f, ...readYaml('evaluations', 'cases', f) }));
}
export const readText = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
export const exists = (...p) => fs.existsSync(path.join(ROOT, ...p));
