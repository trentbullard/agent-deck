import fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TranscriptFollower } from '../src/transcript';

let dir: string;
let file: string;

function append(...records: unknown[]): void {
  for (const r of records) fs.appendFileSync(file, `${JSON.stringify(r)}\n`);
}

function toolUse(name: string, input: Record<string, unknown>) {
  return { type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-'));
  file = path.join(dir, 't.jsonl');
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('TranscriptFollower', () => {
  it('reads cwd, entrypoint and ai title', () => {
    append(
      { type: 'user', cwd: 'C:\w\alpha', entrypoint: 'cli' },
      { type: 'ai-title', aiTitle: 'Old' },
      { type: 'ai-title', aiTitle: 'New' },
    );
    const s = new TranscriptFollower(file).update();
    expect(s.cwd).toBe('C:\w\alpha');
    expect(s.entrypoint).toBe('cli');
    expect(s.aiTitle).toBe('New');
  });

  it('last action is the latest tool call', () => {
    append(toolUse('Bash', { command: 'ls' }), toolUse('Read', { file_path: 'a.ts' }));
    expect(new TranscriptFollower(file).update().lastAction).toBe('Read a.ts');
  });

  it('last action falls back to text', () => {
    append({
      type: 'assistant',
      message: {
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: '\nAll tests pass.\nMore' },
        ],
      },
    });
    expect(new TranscriptFollower(file).update().lastAction).toBe('All tests pass.');
  });

  it('only new bytes are read on the next update', () => {
    append(toolUse('Bash', { command: 'ls' }));
    const follower = new TranscriptFollower(file);
    follower.update();
    const spy = vi.spyOn(fs, 'readSync');
    const before = fs.statSync(file).size;
    append(toolUse('Read', { file_path: 'b.ts' }));
    const appended = fs.statSync(file).size - before;
    const s = follower.update();
    expect(s.lastAction).toBe('Read b.ts');
    const total = spy.mock.results.reduce((n, r) => n + (r.value as number), 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(appended);
  });

  it('a half-written last line is held until complete', () => {
    fs.appendFileSync(
      file,
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"a"}}]}}\n{"type":"ai-ti',
    );
    const follower = new TranscriptFollower(file);
    const first = follower.update();
    expect(first.lastAction).toBe('$ a');
    expect(first.aiTitle).toBeNull();
    fs.appendFileSync(file, 'tle","aiTitle":"T"}\n');
    expect(follower.update().aiTitle).toBe('T');
  });

  it('multi-byte characters split across reads survive', () => {
    const line = `${JSON.stringify({ type: 'ai-title', aiTitle: 'é☃' })}\n`;
    const buf = Buffer.from(line, 'utf8');
    const cut = buf.indexOf(Buffer.from('☃')) + 1;
    fs.appendFileSync(file, buf.subarray(0, cut));
    const follower = new TranscriptFollower(file);
    follower.update();
    fs.appendFileSync(file, buf.subarray(cut));
    expect(follower.update().aiTitle).toBe('é☃');
  });

  it('malformed lines and unknown types are skipped', () => {
    fs.appendFileSync(file, 'not json\n');
    append({ type: 'api-request-blob' }, { type: 'ai-title', aiTitle: 'Ok' });
    expect(new TranscriptFollower(file).update().aiTitle).toBe('Ok');
  });

  it('a truncated file restarts from the beginning', () => {
    append({ type: 'ai-title', aiTitle: 'A long title that makes the file big' });
    const follower = new TranscriptFollower(file);
    follower.update();
    fs.writeFileSync(file, `${JSON.stringify({ type: 'ai-title', aiTitle: 'B' })}\n`);
    expect(follower.update().aiTitle).toBe('B');
  });

  it('lastActivityAt is the file mtime', () => {
    append({ type: 'user' });
    const t = new Date('2026-01-02T03:04:05Z');
    fs.utimesSync(file, t, t);
    expect(new TranscriptFollower(file).update().lastActivityAt).toBe(t.getTime());
  });
});
