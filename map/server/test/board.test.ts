import { describe, expect, it } from 'vitest';
import { AGENT_QUIET_MS, buildBoard, WINDOW_MS, type BoardInputs } from '../src/board';
import type { AgentRecord, OneShotRecord, RunningSession, SessionTranscript } from '../src/sources';

const NOW = Date.UTC(2026, 10, 11, 12);
const MIN = 60_000;
const ID = 'abcd1234-0000-4000-8000-000000000000';

function running(sessionId: string, over: Partial<RunningSession> = {}): RunningSession {
  return { sessionId, name: 'alpha-f3', cwd: 'C:\\w\\alpha', status: 'busy', entrypoint: 'cli',
    updatedAt: 0, ...over };
}

function transcript(sessionId: string, over: {
  cwd?: string | null; entrypoint?: string | null; aiTitle?: string | null;
  lastActivityAt?: number; agents?: AgentRecord[];
} = {}): SessionTranscript {
  return { sessionId, agents: over.agents ?? [], summary: {
    cwd: over.cwd === undefined ? 'C:\\w\\alpha' : over.cwd,
    entrypoint: over.entrypoint === undefined ? 'cli' : over.entrypoint,
    aiTitle: over.aiTitle === undefined ? null : over.aiTitle,
    lastAction: null, lastActivityAt: over.lastActivityAt ?? NOW - MIN } };
}

function agent(agentId: string, over: {
  finished?: boolean | null; description?: string | null; agentType?: string;
  lastActivityAt?: number;
} = {}): AgentRecord {
  return { agentId, agentType: over.agentType ?? 'Explore',
    description: over.description === undefined ? 'look around' : over.description,
    finished: over.finished === undefined ? null : over.finished,
    summary: { cwd: null, entrypoint: null, aiTitle: null, lastAction: 'Read a.ts',
      lastActivityAt: over.lastActivityAt ?? NOW - MIN } };
}

function inputs(over: Partial<BoardInputs>): BoardInputs {
  return { now: NOW, running: [], transcripts: [], lastPrompts: new Map(), oneShots: [], ...over };
}

const oneShot = (sessionId: string, state: OneShotRecord['state']): OneShotRecord =>
  ({ sessionId, directory: 'C:\\w\\beta', startedAt: NOW - MIN, state });

describe('buildBoard', () => {
  it('maps busy, shell, idle and unknown registry statuses', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const board = buildBoard(inputs({
      running: [running('a', { status: 'busy' }), running('b', { status: 'shell' }),
        running('c', { status: 'idle' }), running('d', { status: 'paused' })],
      transcripts: ids.map((i) => transcript(i)),
    }));
    const by = new Map(board.sessions.map((s) => [s.id, s]));
    expect(ids.map((i) => by.get(i)!.status)).toEqual(['working', 'working', 'waiting', 'running-other']);
    expect(by.get('d')!.rawStatus).toBe('paused');
    expect(by.get('a')!.rawStatus).toBe('busy');
  });

  it('a transcript with no live registry entry is ended', () => {
    const board = buildBoard(inputs({ transcripts: [transcript('a')] }));
    expect(board.sessions[0].status).toBe('ended');
    expect(board.sessions[0].rawStatus).toBeNull();
    expect(board.generatedAt).toBe(NOW);
  });

  it('headless runs are excluded but tagged one-shots are kept', () => {
    const t = transcript('a', { entrypoint: 'sdk-cli' });
    expect(buildBoard(inputs({ transcripts: [t] })).sessions).toEqual([]);
    const board = buildBoard(inputs({ transcripts: [t], oneShots: [oneShot('a', 'running')] }));
    expect(board.sessions.map((s) => s.status)).toEqual(['oneshot-running']);
  });

  it('sessions older than 24 hours are dropped', () => {
    const old = transcript('old', { lastActivityAt: NOW - WINDOW_MS - 1 });
    const edge = transcript('edge', { lastActivityAt: NOW - WINDOW_MS });
    const board = buildBoard(inputs({ transcripts: [old, edge] }));
    expect(board.sessions.map((s) => s.id)).toEqual(['edge']);
  });

  it('a recent prompt keeps an otherwise old session', () => {
    const old = transcript('old', { lastActivityAt: NOW - WINDOW_MS - 1 });
    const board = buildBoard(inputs({ transcripts: [old], lastPrompts: new Map([['old', NOW - MIN]]) }));
    expect(board.sessions.map((s) => s.id)).toEqual(['old']);
  });

  it('sessions sort by last prompt, falling back to activity', () => {
    const board = buildBoard(inputs({
      transcripts: [transcript('A', { lastActivityAt: NOW - MIN }),
        transcript('B', { lastActivityAt: NOW - 5 * MIN })],
      lastPrompts: new Map([['A', NOW - 10 * MIN]]),
    }));
    expect(board.sessions.map((s) => s.id)).toEqual(['B', 'A']);
  });

  it('ended names fall back to ai title then folder and short id', () => {
    const titled = buildBoard(inputs({ transcripts: [transcript(ID, { aiTitle: 'UAT AI symptoms' })] }));
    expect(titled.sessions[0].name).toBe('UAT AI symptoms');
    expect(titled.sessions[0].title).toBeNull();
    const bare = buildBoard(inputs({ transcripts: [transcript(ID)] }));
    expect(bare.sessions[0].name).toBe('alpha-abcd');
    expect(bare.sessions[0].folder).toBe('alpha');
  });

  it('running sessions keep their registry name and show the ai title', () => {
    const board = buildBoard(inputs({
      running: [running('a')], transcripts: [transcript('a', { aiTitle: 'UAT AI symptoms' })],
    }));
    expect(board.sessions[0].name).toBe('alpha-f3');
    expect(board.sessions[0].title).toBe('UAT AI symptoms');
  });

  it('a live (resumed) one-shot uses the registry status, not its record', () => {
    const board = buildBoard(inputs({
      running: [running('a', { status: 'busy' }), running('b', { status: 'idle' })],
      transcripts: [transcript('a'), transcript('b'), transcript('c')],
      oneShots: [oneShot('a', 'finished'), oneShot('b', 'failed'), oneShot('c', 'finished')],
    }));
    const by = new Map(board.sessions.map((s) => [s.id, s.status]));
    expect(by.get('a')).toBe('working');
    expect(by.get('b')).toBe('waiting');
    expect(by.get('c')).toBe('oneshot-finished');
  });

  it('folder falls back to one-shot directory, then unknown', () => {
    const viaOneShot = buildBoard(inputs({
      transcripts: [transcript('a', { cwd: null })], oneShots: [oneShot('a', 'finished')],
    }));
    expect(viaOneShot.sessions[0].folder).toBe('beta');
    const none = buildBoard(inputs({ transcripts: [transcript('b', { cwd: null })] }));
    expect(none.sessions[0].folder).toBe('unknown');
  });

  it('directory carries the full working directory, preferring the live session', () => {
    const live = buildBoard(inputs({
      running: [running('a', { cwd: 'C:\\w\\live' })], transcripts: [transcript('a')],
    }));
    expect(live.sessions[0].directory).toBe('C:\\w\\live');
    const ended = buildBoard(inputs({ transcripts: [transcript('b')] }));
    expect(ended.sessions[0].directory).toBe('C:\\w\\alpha');
    const viaOneShot = buildBoard(inputs({
      transcripts: [transcript('c', { cwd: null })], oneShots: [oneShot('c', 'finished')],
    }));
    expect(viaOneShot.sessions[0].directory).toBe('C:\\w\\beta');
    const none = buildBoard(inputs({ transcripts: [transcript('d', { cwd: null })] }));
    expect(none.sessions[0].directory).toBeNull();
  });

  it('agent statuses', () => {
    const agents = [
      agent('fin', { finished: true }),
      agent('quiet1', { finished: false, lastActivityAt: NOW - MIN }),
      agent('quiet16', { finished: false, lastActivityAt: NOW - 16 * MIN }),
      agent('edge', { finished: false, lastActivityAt: NOW - AGENT_QUIET_MS }),
    ];
    const live = buildBoard(inputs({ running: [running('a')], transcripts: [transcript('a', { agents })] }));
    const st = Object.fromEntries(live.sessions[0].agents.map((a) => [a.id, a.status]));
    expect(st).toEqual({ fin: 'done', quiet1: 'working', quiet16: 'done', edge: 'working' });
    const ended = buildBoard(inputs({
      transcripts: [transcript('b', { agents: [agent('nul', { finished: null }), agent('fin', { finished: true })] })],
    }));
    const es = Object.fromEntries(ended.sessions[0].agents.map((a) => [a.id, a.status]));
    expect(es).toEqual({ nul: 'stopped', fin: 'done' });
  });

  it('old finished agents are hidden; workingAgents counts only working', () => {
    const agents = [
      agent('old', { finished: true, lastActivityAt: NOW - WINDOW_MS - 1 }),
      agent('oldStopped', { finished: null, lastActivityAt: NOW - WINDOW_MS - 1 }),
      agent('w1', { finished: false }), agent('w2', { finished: false }),
      agent('d', { finished: true }),
    ];
    const board = buildBoard(inputs({
      running: [running('a')], transcripts: [transcript('a', { agents })],
    }));
    const card = board.sessions[0];
    expect(card.agents.map((a) => a.id).sort()).toEqual(['d', 'w1', 'w2']);
    expect(card.workingAgents).toBe(2);
  });

  it('agents sort newest first; description falls back to type', () => {
    const agents = [
      agent('older', { lastActivityAt: NOW - 5 * MIN, description: null, agentType: 'Plan' }),
      agent('newer', { lastActivityAt: NOW - MIN }),
    ];
    const board = buildBoard(inputs({ transcripts: [transcript('a', { agents })] }));
    expect(board.sessions[0].agents.map((a) => a.id)).toEqual(['newer', 'older']);
    expect(board.sessions[0].agents[1].description).toBe('Plan');
    expect(board.sessions[0].agents[1].type).toBe('Plan');
    expect(board.sessions[0].agents[1].lastAction).toBe('Read a.ts');
  });
});
