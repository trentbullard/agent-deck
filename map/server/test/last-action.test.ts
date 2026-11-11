import { describe, expect, test } from 'vitest';
import { describeToolUse, MAX_ACTION_LENGTH } from '../src/last-action';

describe('describeToolUse', () => {
  test('Bash shows the command', () =>
    expect(describeToolUse('Bash', { command: 'npm test', description: 'x' })).toBe('$ npm test'));
  test('file tools show the path', () => {
    expect(describeToolUse('Read', { file_path: 'C:\\a\\b.ts' })).toBe('Read C:\\a\\b.ts');
    expect(describeToolUse('Edit', { file_path: 'b.ts' })).toBe('Edit b.ts');
    expect(describeToolUse('Write', { file_path: 'b.ts' })).toBe('Write b.ts');
  });
  test('search tools show the pattern', () => {
    expect(describeToolUse('Grep', { pattern: 'BillableHold' })).toBe('Grep BillableHold');
    expect(describeToolUse('Glob', { pattern: '**/*.cs' })).toBe('Glob **/*.cs');
  });
  test('WebFetch shows the url', () =>
    expect(describeToolUse('WebFetch', { url: 'https://x.y' })).toBe('WebFetch https://x.y'));
  test('unknown tool shows its name and first string input', () =>
    expect(describeToolUse('Mystery', { n: 3, q: 'hello' })).toBe('Mystery hello'));
  test('multi-line input collapses to one line', () =>
    expect(describeToolUse('Bash', { command: 'a\n  b' })).toBe('$ a b'));
  test('long input is cut to MAX_ACTION_LENGTH with an ellipsis', () => {
    const out = describeToolUse('Bash', { command: 'x'.repeat(500) });
    expect(out.length).toBe(MAX_ACTION_LENGTH);
    expect(out.endsWith('…')).toBe(true);
  });
});
