import type { IsAlive } from './sources';

/** The deck's pid from `--owner-pid <n>`, or null when the flag is absent. */
export function parseOwnerPid(argv: readonly string[]): number | null {
  const i = argv.indexOf('--owner-pid');
  if (i < 0) return null;
  const raw = argv[i + 1];
  const pid = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error(`--owner-pid must be a positive integer, got ${raw ?? 'nothing'}`);
  }
  return pid;
}

/** The service outlives no deck: once the owner is gone it should exit. */
export function shouldExit(ownerPid: number | null, isAlive: IsAlive): boolean {
  return ownerPid !== null && !isAlive(ownerPid);
}
