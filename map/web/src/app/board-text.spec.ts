import { agentCountText, agentLabel, relativeTime, sessionLabel } from './board-text';
import { AgentRow, SessionCard } from '../../../shared/board';

function card(agents: Partial<AgentRow>[]): SessionCard {
  const rows = agents.map((a, i) => ({
    id: `a${i}`, type: 't', description: 'd', status: 'working' as const,
    lastAction: null, lastActivityAt: 0, ...a,
  }));
  return {
    id: 's', name: 'n', title: null, folder: 'f', status: 'working', rawStatus: null,
    directory: 'C:\\w\\f', entrypoint: null, lastPromptAt: null, lastActivityAt: 0,
    workingAgents: rows.filter((r) => r.status === 'working').length, agents: rows,
  };
}

describe('sessionLabel', () => {
  it('maps every status', () => {
    expect(sessionLabel('working', null)).toBe('Working');
    expect(sessionLabel('waiting', null)).toBe('Waiting on you');
    expect(sessionLabel('ended', null)).toBe('Ended · resumable');
    expect(sessionLabel('oneshot-running', null)).toBe('One-shot · Running');
    expect(sessionLabel('oneshot-finished', null)).toBe('One-shot · Finished');
    expect(sessionLabel('oneshot-failed', null)).toBe('One-shot · Failed');
    expect(sessionLabel('running-other', 'paused')).toBe('Running · paused');
  });
  it('an empty or missing raw status reads as other', () => {
    expect(sessionLabel('running-other', '')).toBe('Running · other');
    expect(sessionLabel('running-other', null)).toBe('Running · other');
  });
});

describe('agentLabel', () => {
  it('maps every status', () => {
    expect(agentLabel('working')).toBe('Working');
    expect(agentLabel('done')).toBe('Done');
    expect(agentLabel('stopped')).toBe('Stopped');
  });
});

describe('agentCountText', () => {
  it('handles working agents', () => {
    expect(agentCountText(card([{ status: 'working' }]))).toBe('1 agent working');
    expect(agentCountText(card([{ status: 'working' }, { status: 'working' }]))).toBe(
      '2 agents working',
    );
  });
  it('handles no agents', () => {
    expect(agentCountText(card([]))).toBe('no agents');
  });
  it('handles all done and none working', () => {
    expect(agentCountText(card([{ status: 'done' }, { status: 'done' }, { status: 'done' }]))).toBe(
      '3 agents, all done',
    );
    expect(agentCountText(card([{ status: 'done' }, { status: 'stopped' }]))).toBe(
      '2 agents, none working',
    );
  });
});

describe('relativeTime', () => {
  const now = 10_000_000_000;
  it('formats seconds, minutes, hours', () => {
    expect(relativeTime(now - 59_000, now)).toBe('just now');
    expect(relativeTime(now - 4 * 60_000, now)).toBe('4 m ago');
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 h ago');
  });
});
