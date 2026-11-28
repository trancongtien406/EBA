// Only file in this package that needs a dependency (`yaml`, already a root dependency). Reads agents/<kind>/*.md frontmatter.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

export function parseAgentFile(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) throw new Error('missing YAML frontmatter');
  return YAML.parse(m[1]);
}
export function loadAgentsFromDir(dir) {
  return readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => parseAgentFile(readFileSync(join(dir, f), 'utf8')));
}
