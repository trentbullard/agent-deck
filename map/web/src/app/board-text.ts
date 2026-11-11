import { AgentStatus, SessionCard, SessionStatus } from '../../../shared/board';

/** Every session status, in the order the status filters list them. */
export const SESSION_STATUSES: readonly SessionStatus[] = [
  'working', 'waiting', 'ended', 'oneshot-running', 'oneshot-finished', 'oneshot-failed',
  'running-other',
];

/** The pill style class (see styles.css) for each session status. */
export const SESSION_PILL: Record<SessionStatus, string> = {
  working: 'busy',
  waiting: 'idle',
  ended: 'resum',
  'oneshot-running': 'busy',
  'oneshot-finished': 'done',
  'oneshot-failed': 'stop',
  'running-other': 'other',
};

export function sessionLabel(status: SessionStatus, raw: string | null): string {
  switch (status) {
    case 'working':
      return 'Working';
    case 'waiting':
      return 'Waiting on you';
    case 'ended':
      return 'Ended · resumable';
    case 'oneshot-running':
      return 'One-shot · Running';
    case 'oneshot-finished':
      return 'One-shot · Finished';
    case 'oneshot-failed':
      return 'One-shot · Failed';
    case 'running-other':
      return `Running · ${raw || 'other'}`;
  }
}

export function agentLabel(status: AgentStatus): string {
  switch (status) {
    case 'working':
      return 'Working';
    case 'done':
      return 'Done';
    case 'stopped':
      return 'Stopped';
  }
}

export function agentCountText(card: SessionCard): string {
  const total = card.agents.length;
  const noun = (n: number) => `${n} ${n === 1 ? 'agent' : 'agents'}`;
  if (card.workingAgents > 0) return `${noun(card.workingAgents)} working`;
  if (total === 0) return 'no agents';
  if (card.agents.every((a) => a.status === 'done')) return `${noun(total)}, all done`;
  return `${noun(total)}, none working`;
}

export function relativeTime(ms: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - ms) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} m ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}
