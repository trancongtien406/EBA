// Task state machine (master doc M05 workflow states, lower-cased; NEEDS_RECONCILIATION is a workflow concern, not modelled here).
export const TASK_STATES = Object.freeze(['queued', 'running', 'waiting_approval', 'waiting_external', 'succeeded', 'failed', 'cancelled']);
export const TERMINAL_STATES = Object.freeze(['succeeded', 'failed', 'cancelled']);

export const TRANSITIONS = Object.freeze({
  queued: ['running', 'cancelled'],
  running: ['waiting_approval', 'waiting_external', 'succeeded', 'failed', 'cancelled'],
  waiting_approval: ['running', 'failed', 'cancelled'],
  waiting_external: ['running', 'failed', 'cancelled'],
  succeeded: [],
  failed: [],
  cancelled: [],
});

export class InvalidTransitionError extends Error {
  constructor(from, to) {
    super(`invalid task transition ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
    this.code = 'INVALID_TRANSITION';
    this.from = from;
    this.to = to;
  }
}

export function canTransition(from, to) {
  return (TRANSITIONS[from] ?? []).includes(to);
}

export function assertTransition(from, to) {
  if (!TASK_STATES.includes(from) || !TASK_STATES.includes(to) || !canTransition(from, to)) throw new InvalidTransitionError(from, to);
}
