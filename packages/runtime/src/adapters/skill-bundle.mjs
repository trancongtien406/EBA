// Pinned SkillBundle: the exact skills (id, version, content digest, text) a run was given. Built from the generated registry so the
// digest is the one `npm run registry:build` computed; a stale checkout fails loudly instead of silently running different instructions.
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from '../util.mjs';

export function loadSkillBundle(root, ids) {
  const reg = JSON.parse(fs.readFileSync(path.join(root, 'registry', 'skills.json'), 'utf8')).skills;
  return ids.map((id) => {
    const s = reg.find((x) => x.id === id); if (!s) throw new Error(`skill ${id} not in registry`);
    const text = fs.readFileSync(path.join(root, s.skill_path, 'SKILL.md'), 'utf8');
    return { id, version: s.version, digest: s.content_digest, textDigest: sha256(text), text };
  });
}
/** A bundle entry defined inline (tests/demos). */
export const inlineSkill = (id, version, text) => ({ id, version, digest: `sha256:${sha256(text)}`, textDigest: sha256(text), text });
