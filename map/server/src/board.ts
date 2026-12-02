import path from 'node:path';
import type {
  AgentRow, AgentStatus, Board, SessionCard, SessionStatus,
} from '../../shared/board';
import type {
  AgentRecord, OneShotRecord, RunningSession, SessionTranscript,
} from './sources';

export const WINDOW_MS = 86_400_000;
export const AGENT_QUIET_MS = 15 * 60_000;

export interface BoardInputs {
  now: number;
  running: RunningSession[];
  transcripts: SessionTranscript[];
  lastPrompts: Map<string, number>;
  oneShots: OneShotRecord[];
}

const NOT_RUNNING: ReadonlySet<SessionStatus> = new Set(['ended', 'oneshot-finished', 'oneshot-failed']);

function sessionStatus(running: RunningSession | undefined, oneShot: OneShotRecord | undefined): SessionStatus {
  if (!running) return oneShot ? `oneshot-${oneShot.state}` : 'ended';
  // A live one-shot was resumed interactively: the registry knows best.
  if (running.status === 'busy' || running.status === 'shell') return 'working';
  if (running.status === 'idle') return 'waiting';
  return 'running-other';
}

function agentRow(record: AgentRecord, sessionRunning: boolean, now: number): AgentRow | null {
  const lastActivityAt = record.summary.lastActivityAt;
  let status: AgentStatus;
  if (record.finished === true) status = 'done';
  else if (!sessionRunning) status = 'stopped';
  else status = now - lastActivityAt <= AGENT_QUIET_MS ? 'working' : 'done';
  if (status !== 'working' && lastActivityAt < now - WINDOW_MS) return null;
  return {
    id: record.agentId,
    type: record.agentType,
    description: record.description ?? record.agentType,
    status,
    lastAction: record.summary.lastAction,
    lastActivityAt,
  };
}

export function buildBoard(inputs: BoardInputs): Board {
  const { now, lastPrompts } = inputs;
  const running = new Map(inputs.running.map((r) => [r.sessionId, r]));
  const oneShots = new Map(inputs.oneShots.map((o) => [o.sessionId, o]));
  const transcripts = new Map(inputs.transcripts.map((t) => [t.sessionId, t]));
  const ids = new Set([...running.keys(), ...transcripts.keys()]);
  const cards: SessionCard[] = [];

  for (const id of ids) {
    const live = running.get(id);
    const oneShot = oneShots.get(id);
    const transcript = transcripts.get(id);
    const summary = transcript?.summary;
    if (!live && !oneShot && summary?.entrypoint === 'sdk-cli') continue;

    const lastPromptAt = lastPrompts.get(id) ?? null;
    const lastActivityAt = Math.max(summary?.lastActivityAt ?? 0, live?.updatedAt ?? 0);
    if (Math.max(lastPromptAt ?? 0, lastActivityAt) < now - WINDOW_MS) continue;

    const status = sessionStatus(live, oneShot);
    const cwd = live?.cwd || summary?.cwd || oneShot?.directory || null;
    const folder = cwd ? path.win32.basename(cwd) || 'unknown' : 'unknown';
    const aiTitle = summary?.aiTitle ?? null;
    const name = (live ? live.name : '') || aiTitle || `${folder}-${id.slice(0, 4)}`;
    const sessionRunning = !NOT_RUNNING.has(status);

    const agents = (transcript?.agents ?? [])
      .map((a) => agentRow(a, sessionRunning, now))
      .filter((a): a is AgentRow => a !== null)
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt);

    cards.push({
      id,
      name,
      title: aiTitle === name ? null : aiTitle,
      folder,
      directory: cwd,
      status,
      rawStatus: live ? live.status : null,
      entrypoint: live?.entrypoint ?? summary?.entrypoint ?? null,
      lastPromptAt,
      lastActivityAt,
      workingAgents: agents.filter((a) => a.status === 'working').length,
      agents,
    });
  }

  const sortKey = (c: SessionCard): number => c.lastPromptAt ?? c.lastActivityAt;
  cards.sort((a, b) => sortKey(b) - sortKey(a));
  return { generatedAt: now, sessions: cards };
}
