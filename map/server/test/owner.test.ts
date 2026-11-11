import { describe, expect, it } from 'vitest';
import { parseOwnerPid, shouldExit } from '../src/owner';

describe('parseOwnerPid', () => {
  it('is null without the flag', () => {
    expect(parseOwnerPid(['node', 'main.js', '--port', '47717'])).toBeNull();
  });

  it('reads the pid after the flag', () => {
    expect(parseOwnerPid(['node', 'main.js', '--port', '1', '--owner-pid', '4242'])).toBe(4242);
  });

  it.each([[[]], [['abc']], [['0']], [['-5']], [['12.5']], [['--port']]])(
    'refuses a missing or invalid pid %j',
    (rest) => {
      expect(() => parseOwnerPid(['node', 'main.js', '--owner-pid', ...rest]))
        .toThrow(/^--owner-pid must be a positive integer/);
    },
  );
});

describe('shouldExit', () => {
  it('never exits without an owner', () => {
    expect(shouldExit(null, () => false)).toBe(false);
  });

  it('keeps running while the owner is alive', () => {
    const asked: number[] = [];
    expect(shouldExit(4242, (pid) => { asked.push(pid); return true; })).toBe(false);
    expect(asked).toEqual([4242]);
  });

  it('exits once the owner is gone', () => {
    expect(shouldExit(4242, () => false)).toBe(true);
  });
});
