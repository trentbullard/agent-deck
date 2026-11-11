import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLastPrompts, readOneShots, readRunningSessions, TranscriptIndex } from '../src/sources';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'map-sources-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

function write(rel: string, content: string): string {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

function sessionJson(pid: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    pid,
    sessionId: `sid-${pid}`,
    cwd: 'C:\\w\\alpha',
    name: `n${pid}`,
    status: 'busy',
    entrypoint: 'cli',
    updatedAt: 1000,
    ...extra,
  });
}

const line = (obj: unknown): string => JSON.stringify(obj) + '\n';

describe('readRunningSessions', () => {
  it('running sessions skip dead pids and key files', () => {
    write('sessions/1.json', sessionJson(1));
    write('sessions/2.json', sessionJson(2));
    const key = write('sessions/1.abc.key', 'SECRET');
    const spy = vi.spyOn(fs, 'readFileSync');
    const result = readRunningSessions(root, (pid) => pid === 1);
    expect(result).toEqual([
      {
        sessionId: 'sid-1',
        name: 'n1',
        cwd: 'C:\\w\\alpha',
        status: 'busy',
        entrypoint: 'cli',
        updatedAt: 1000,
      },
    ]);
    expect(spy.mock.calls.some((c) => String(c[0]) === key)).toBe(false);
  });

  it('running sessions skip unparsable files', () => {
    write('sessions/3.json', '{');
    write('sessions/1.json', sessionJson(1));
    expect(readRunningSessions(root, () => true).map((s) => s.sessionId)).toEqual(['sid-1']);
  });

  it('raw status passes through', () => {
    write('sessions/1.json', sessionJson(1, { status: 'shell' }));
    expect(readRunningSessions(root, () => true)[0].status).toBe('shell');
  });
});

describe('readLastPrompts', () => {
  it('last prompts take the newest timestamp per session and ignore bad lines', () => {
    write(
      'history.jsonl',
      line({ display: 'a', sessionId: 'x', timestamp: 5 }) +
        'not json\n' +
        line({ display: 'b', sessionId: 'x', timestamp: 9 }) +
        line({ display: 'c', sessionId: 'x', timestamp: 7 }) +
        line({ display: 'd', sessionId: 'y', timestamp: 2 }),
    );
    expect([...readLastPrompts(root)]).toEqual([
      ['x', 9],
      ['y', 2],
    ]);
  });

  it('re-reads when the file changes', () => {
    write('history.jsonl', line({ sessionId: 'x', timestamp: 1 }));
    expect(readLastPrompts(root).get('x')).toBe(1);
    write(
      'history.jsonl',
      line({ sessionId: 'x', timestamp: 1 }) + line({ sessionId: 'x', timestamp: 4 }),
    );
    expect(readLastPrompts(root).get('x')).toBe(4);
  });
});

describe('TranscriptIndex', () => {
  const user = line({ type: 'user', cwd: 'C:\\w\\alpha', message: { role: 'user', content: 'hi' } });

  it('scan finds sessions active since the cutoff and ignores older ones', () => {
    const fresh = write(`projects/p/${U1}.jsonl`, user);
    const old = write(`projects/p/${U2}.jsonl`, user);
    write('projects/p/memory/notes.jsonl', user);
    write('projects/p/notauuid.jsonl', user);
    fs.utimesSync(fresh, 2000, 2000);
    fs.utimesSync(old, 500, 500);
    const result = new TranscriptIndex(root).scan(1_000_000);
    expect(result.map((r) => r.sessionId)).toEqual([U1]);
    expect(result[0].summary.cwd).toBe('C:\\w\\alpha');
    expect(result[0].agents).toEqual([]);
  });

  it('scan attaches subagents with meta defaults', () => {
    write(`projects/p/${U1}.jsonl`, user);
    write(`projects/p/${U1}/subagents/agent-a1.jsonl`, user);
    write(`projects/p/${U1}/subagents/agent-a1.meta.json`, '{}');
    write(`projects/p/${U1}/subagents/agent-b2.jsonl`, user);
    write(
      `projects/p/${U1}/subagents/agent-b2.meta.json`,
      JSON.stringify({ agentType: 'Explore', description: 'Research', finished: true }),
    );
    write(`projects/p/${U1}/tool-results/x.jsonl`, user);
    const agents = new TranscriptIndex(root).scan(0)[0].agents;
    const byId = Object.fromEntries(agents.map((a) => [a.agentId, a]));
    expect(Object.keys(byId).sort()).toEqual(['a1', 'b2']);
    expect(byId.a1).toMatchObject({ agentType: 'agent', description: null, finished: null });
    expect(byId.b2).toMatchObject({
      agentType: 'Explore',
      description: 'Research',
      finished: true,
    });
  });

  it('scan skips a transcript deleted between two scans', () => {
    const a = write(`projects/p/${U1}.jsonl`, user);
    write(`projects/p/${U2}.jsonl`, user);
    const index = new TranscriptIndex(root);
    expect(index.scan(0)).toHaveLength(2);
    // The file is listed (first stat) but vanishes before the follower reads it (later stats).
    const realStat = fs.statSync;
    let hits = 0;
    vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
      if (String(p) === a && ++hits > 1) {
        throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      }
      return (realStat as (...args: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.statSync);
    expect(index.scan(0).map((r) => r.sessionId)).toEqual([U2]);
    vi.restoreAllMocks();
    fs.rmSync(a);
    expect(index.scan(0).map((r) => r.sessionId)).toEqual([U2]);
  });

  it('scan survives a bad agent meta file', () => {
    write(`projects/p/${U1}.jsonl`, user);
    write(`projects/p/${U1}/subagents/agent-a1.jsonl`, user);
    write(`projects/p/${U1}/subagents/agent-a1.meta.json`, '{');
    write(`projects/p/${U1}/subagents/agent-b2.jsonl`, user);
    const result = new TranscriptIndex(root).scan(0);
    expect(result[0].agents.map((a) => a.agentId)).toEqual(['b2']);
  });
});

describe('readOneShots', () => {
  const run = (stem: string): string =>
    write(
      `runs/${stem}.run.json`,
      JSON.stringify({ sessionId: stem, directory: 'C:\\w\\alpha', startedAt: 7 }),
    );

  it('one-shot states', () => {
    run('a');
    write('runs/a.exit', '0');
    run('b');
    write('runs/b.exit', '1');
    run('c');
    write('runs/c.pid', '10');
    run('d');
    write('runs/d.pid', '99');
    run('e');
    write('runs/e.exit', '\uFEFF0\r\n');
    run('f');
    write('runs/f.pid', '\uFEFF10\r\n');
    const states = Object.fromEntries(
      readOneShots(path.join(root, 'runs'), (pid) => pid === 10).map((r) => [r.sessionId, r.state]),
    );
    expect(states).toEqual({
      a: 'finished',
      b: 'failed',
      c: 'running',
      d: 'failed',
      e: 'finished',
      f: 'running',
    });
  });

  it('one-shot record carries directory and start', () => {
    run('a');
    write('runs/a.exit', '0');
    expect(readOneShots(path.join(root, 'runs'), () => false)[0]).toEqual({
      sessionId: 'a',
      directory: 'C:\\w\\alpha',
      startedAt: 7,
      state: 'finished',
    });
  });

  it('records started before the cutoff are skipped without reading their pid or exit', () => {
    write('runs/old.run.json', JSON.stringify({ sessionId: 'old', directory: 'C:\w', startedAt: 6 }));
    write('runs/old.exit', '0');
    run('new');
    write('runs/new.pid', '10');
    const read = vi.spyOn(fs, 'readFileSync');
    const records = readOneShots(path.join(root, 'runs'), (pid) => pid === 10, 7);
    expect(records.map((r) => [r.sessionId, r.state])).toEqual([['new', 'running']]);
    const files = read.mock.calls.map(([f]) => path.basename(String(f)));
    expect(files).not.toContain('old.exit');
    expect(files).not.toContain('old.pid');
  });

  it('missing runs dir gives an empty list', () => {
    expect(readOneShots(path.join(root, 'nope'), () => true)).toEqual([]);
  });
});

describe('missing claudeHome', () => {
  it('yields empty results', () => {
    const gone = path.join(root, 'nope');
    expect(readRunningSessions(gone, () => true)).toEqual([]);
    expect(readLastPrompts(gone).size).toBe(0);
    expect(new TranscriptIndex(gone).scan(0)).toEqual([]);
  });
});
