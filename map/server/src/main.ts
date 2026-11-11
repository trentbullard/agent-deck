import os from 'node:os';
import path from 'node:path';
import { buildBoard, WINDOW_MS } from './board';
import { startServer } from './server';
import {
  defaultIsAlive, readLastPrompts, readOneShots, readRunningSessions, TranscriptIndex,
} from './sources';

const TICK_MS = 2000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const port = Number(arg('port') ?? 47717);
  const claudeHome = arg('claude-home') ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  const runsDir = arg('runs-dir')
    ?? path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'agent-deck', 'runs');
  const staticDir = path.resolve(__dirname, '../../../../web/dist/web/browser');

  let server;
  try {
    server = await startServer({ port, staticDir });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    console.error(code === 'EADDRINUSE'
      ? `agent-deck-map: port ${port} is already in use`
      : `agent-deck-map: cannot start: ${(err as Error).message}`);
    process.exit(1);
  }

  const transcripts = new TranscriptIndex(claudeHome);
  const tick = (): void => {
    try {
      const now = Date.now();
      server.publish(buildBoard({
        now,
        running: readRunningSessions(claudeHome, defaultIsAlive),
        transcripts: transcripts.scan(now - WINDOW_MS),
        lastPrompts: readLastPrompts(claudeHome),
        oneShots: readOneShots(runsDir, defaultIsAlive),
      }));
    } catch (err) {
      console.error(`agent-deck-map: tick failed: ${(err as Error).message}`);
    }
  };
  tick();
  setInterval(tick, TICK_MS);
  console.log(`agent-deck-map listening on ${server.url}`);
}

void main();
