// Workspace helpers shared by the CLI commands: where state lives, which clock the workspace runs on, and a read-mostly gateway handle.
import fs from 'node:fs';
import path from 'node:path';
import { ConnectorRegistry, FileStore, TokenAuthenticator, SystemClock, createGateway, loadManifestsDir, loadYamlDir } from '../../policy-gateway/index.mjs';
import { FakeClock } from '../../../connectors/mock/common.mjs';
import { ROOT } from './world.mjs';
import { RuntimeState } from './state.mjs';

export const stateDirOf = (ws) => path.join(ws, '.eba', 'state');
const CLOCK_FILE = 'clock.json'; const MARKER = 'demo.json';
/** A workspace that has run the simulated demo records its fake clock; approvals/runs commands then use the same notion of "now". Otherwise: system time. */
export function workspaceClock(ws) {
  const f = path.join(stateDirOf(ws), CLOCK_FILE);
  if (fs.existsSync(f)) { try { return new FakeClock(JSON.parse(fs.readFileSync(f, 'utf8')).iso); } catch { /* fall through */ } }
  return new SystemClock();
}
export function saveWorkspaceClock(ws, clock) {
  const d = stateDirOf(ws); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, CLOCK_FILE), `${JSON.stringify({ iso: clock.iso(), simulated: true })}\n`);
  fs.writeFileSync(path.join(d, MARKER), `${JSON.stringify({ simulated: true, note: 'demo state; safe to delete' })}\n`);
}
export const isDemoState = (ws) => fs.existsSync(path.join(stateDirOf(ws), MARKER));
export function resetDemoState(ws) {
  const d = stateDirOf(ws);
  if (fs.existsSync(d) && fs.readdirSync(d).length && !isDemoState(ws)) throw new Error(`${d} exists and is not demo state; refusing to reset it`);
  fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true });
}

/** Open the workspace state + a gateway that can list/approve/reject (it cannot call tools: no connector is registered). */
export function openWorkspace(ws, { fsync = true } = {}) {
  const dir = stateDirOf(ws);
  if (!fs.existsSync(dir)) throw Object.assign(new Error(`no runtime state in ${dir} (run: eba demo hotel-001 --dir ${ws})`), { missing: true });
  const clock = workspaceClock(ws); const store = new FileStore({ dir, fsync });
  const manifests = loadManifestsDir(path.join(ROOT, 'connectors', 'manifests')); const policies = loadYamlDir(path.join(ROOT, 'policies'));
  const authenticator = new TokenAuthenticator({ clock, tokenFactory: (p, n) => `eba_tok_${p.tenantId}_${p.actorId}_${n}` });
  const gateway = createGateway({ manifests, policies, clock, connectors: new ConnectorRegistry(), store, authenticator });
  const state = new RuntimeState({ store, clock });
  const operatorToken = (tenantId, role = 'owner') => gateway.issueToken({ tenantId, actorId: `operator-${role}`, role, scopes: ['approval.grant'] });
  return { dir, clock, store, gateway, state, manifests, operatorToken, close: () => store.close() };
}
