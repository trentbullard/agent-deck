# Session Map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A live browser board of every Claude Code session and agent from the last 24 hours, opened from a **Map** button in the terminal deck.

**Architecture:** A Node service (`map/server`) reads Claude Code's files under `~/.claude` every 2 s, builds one `Board` JSON snapshot with a pure function, and pushes it to the page over Server-Sent Events; it also serves the built Angular page (`map/web`) and reports how many pages are connected. The Python deck starts that service in the background, polls its status to show a dot on the Map button, opens the browser on click, and stops the service on quit. The deck also tags its own one-shot runs so the board can show them.

**Tech Stack:** Node 20.19 + TypeScript (CommonJS output) + Vitest for the service; Angular 21 (standalone components, signals, `ng test` on Vitest) for the page; Python 3.12 + Textual 8 + pytest for the deck.

**Spec:** `docs/superpowers/specs/2026-11-11-session-map-design.md`

**Git:** this folder is not a git repository today. The commit steps assume one exists; before the first commit, ask the user whether to run `git init` (do not run it unasked). If they decline, skip commit steps.

## Global Constraints

- Read-only against `~/.claude`. Never open `.credentials.json` or `sessions/*.key`. Never write, lock or rename anything under `~/.claude`.
- The service binds to `127.0.0.1` only. Default port `47717` (`DEFAULT_MAP_PORT` in Python, `--port` on the service).
- The status endpoint identifies the service: `GET /api/status` → `{"service":"agent-deck-map","clients":<int>}`. Anything else on the port is "not ours".
- No browser opens at deck start. The browser opens only when Map is clicked and no board page is connected.
- 24-hour window: `WINDOW_MS = 24 * 60 * 60 * 1000`.
- Exact labels (from the spec): sessions `Working`, `Waiting on you`, `Ended · resumable`, `One-shot · Running`, `One-shot · Finished`, `One-shot · Failed`, `Running · <raw>`; agents `Working`, `Done`, `Stopped`. Labels always appear beside the color.
- Every card starts collapsed; open/closed state survives live updates.
- Prompt text from `history.jsonl` is never shown or sent to the page; only its timestamp is used.
- The deck must keep starting and working if Node is missing, the map is not built, or the service dies. Existing `uv run pytest` and `uv run ruff check src tests` / `ruff format --check` stay green.
- Python follows the repo's existing style: line length 100, type hints, small focused modules, tests in `tests/`.

## Review Focus

1. **Half-written transcript line** (Claude is mid-append when the service reads) → the partial line is held until complete; no crash, no lost record. Test in Task 2.
2. **Malformed JSON, unknown record types, missing meta fields** (`finished` absent, no `description`) → ignored or defaulted; the session still appears. Tests in Tasks 2 and 3.
3. **Stale registry file whose process is gone** → session shows `Ended · resumable`, never `Working`. Tests in Tasks 3 and 4.
4. **Port 47717 held by another program** → the deck does not open that program's page; Map reports `The map service did not start (port 47717 may be in use)`. Test in Task 8.
5. **Service killed while the deck is running** (or the deck that started it quit first) → the next Map click starts it again. Test in Task 8.

---

## File Structure

```
map/
  package.json                 npm workspaces root: build + test scripts
  shared/board.ts              Board types shared by service and page
  server/
    package.json, tsconfig.json, vitest.config.ts
    src/last-action.ts         tool call / text  -> one-line "live output"
    src/transcript.ts          TranscriptFollower: incremental JSONL tail -> TranscriptSummary
    src/sources.ts             registry, history, subagents, one-shot records, transcript discovery
    src/board.ts               buildBoard(inputs) -> Board   (pure: statuses, filter, sort, names)
    src/server.ts              HTTP: /api/status, /api/board, /api/events (SSE), static files
    src/main.ts                CLI args, 2 s poll loop, wiring
    test/*.test.ts
  web/                         Angular 21 app (ng new), builds to web/dist/web/browser
    src/app/board-text.ts      labels, count text, relative time (pure)
    src/app/board.service.ts   EventSource -> signal<Board | null>
    src/app/board.component.*  grid, expand state, empty state
    src/app/session-card.component.*, agent-row.component.*
src/agent_deck/
  one_shot_run.py              (modify) session id, run record, pid/exit files
  windows_terminal.py          (modify) pass the run through unchanged
  map_service.py               (new) MapService: status / ensure_running / stop
  app.py                       (modify) Map button, dot poll, startup/shutdown
  cli.py                       (modify) construct MapService, pass to app
tests/
  test_one_shot_run.py         (modify)
  test_map_service.py          (new)
  test_map_button.py           (new)
```

---

### Task 1: Scaffold `map/`, shared board types, live-output line

**Files:**
- Create: `map/package.json`, `map/shared/board.ts`, `map/server/package.json`, `map/server/tsconfig.json`, `map/server/vitest.config.ts`, `map/server/src/last-action.ts`
- Modify: `.gitignore`
- Test: `map/server/test/last-action.test.ts`

**Interfaces:**
- Produces (`map/shared/board.ts`):
  ```ts
  export type SessionStatus = 'working' | 'waiting' | 'ended' | 'oneshot-running'
    | 'oneshot-finished' | 'oneshot-failed' | 'running-other';
  export type AgentStatus = 'working' | 'done' | 'stopped';
  export interface AgentRow { id: string; type: string; description: string; status: AgentStatus;
    lastAction: string | null; lastActivityAt: number; }
  export interface SessionCard { id: string; name: string; title: string | null; folder: string;
    status: SessionStatus; rawStatus: string | null; entrypoint: string | null;
    lastPromptAt: number | null; lastActivityAt: number; workingAgents: number; agents: AgentRow[]; }
  export interface Board { generatedAt: number; sessions: SessionCard[]; }
  ```
- Produces (`last-action.ts`): `describeToolUse(name: string, input: Record<string, unknown>): string` and `MAX_ACTION_LENGTH = 200`.

- [ ] **Step 1: Scaffold.** `map/package.json` is `{"private": true, "workspaces": ["server", "web"], "scripts": {"build": "npm run build -w server && npm run build -w web", "test": "npm test -w server && npm test -w web -- --watch=false"}}` (the `web` workspace arrives in Task 6; until then run server scripts with `-w server`). Server package: devDependencies `typescript`, `vitest`, `@types/node`; scripts `build: tsc -p .`, `test: vitest run`; tsconfig `module: commonjs`, `target: es2022`, `strict: true`, `rootDir: ".."`, `outDir: dist`, include `src` and `../shared`. Add to `.gitignore`: `node_modules/`, `.superpowers/`. Run `npm install` in `map/`.

- [ ] **Step 2: Write the failing tests** in `last-action.test.ts`:
  ```ts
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
  ```
- [ ] **Step 3: Run** `npm test -w server` in `map/` → FAIL (module not found).
- [ ] **Step 4: Implement** `describeToolUse` in `last-action.ts`. Whitespace runs collapse to one space before truncation.
- [ ] **Step 5: Run** `npm test -w server` → PASS; `npm run build -w server` → no errors.
- [ ] **Step 6: Commit** `feat(map): scaffold map service and live-output line`.

---

### Task 2: TranscriptFollower (incremental tail of a JSONL transcript)

**Files:**
- Create: `map/server/src/transcript.ts`
- Test: `map/server/test/transcript.test.ts`

**Interfaces:**
- Consumes: `describeToolUse` (Task 1).
- Produces:
  ```ts
  export interface TranscriptSummary { cwd: string | null; entrypoint: string | null;
    aiTitle: string | null; lastAction: string | null; lastActivityAt: number; }
  export class TranscriptFollower {
    constructor(filePath: string);
    update(): TranscriptSummary;   // reads only bytes appended since the last call; mtime -> lastActivityAt
  }
  ```

Rules: `cwd` and `entrypoint` take the first non-empty value seen; `aiTitle` takes the latest `ai-title` record's `aiTitle`; `lastAction` is from the latest `assistant` record whose `message.content` has a `tool_use` block (→ `describeToolUse`) or, if its last block is `text`, the first non-empty line of that text cut to `MAX_ACTION_LENGTH`. `thinking` blocks are ignored. A truncated file (size smaller than the stored offset) restarts from 0.

- [ ] **Step 1: Write the failing tests** (each writes a temp `.jsonl` with `fs.appendFileSync`):
  - `reads cwd, entrypoint and ai title` — records `{type:'user',cwd:'C:\\w\\alpha',entrypoint:'cli'}`, `{type:'ai-title',aiTitle:'Old'}`, `{type:'ai-title',aiTitle:'New'}` → `cwd 'C:\\w\\alpha'`, `entrypoint 'cli'`, `aiTitle 'New'`.
  - `last action is the latest tool call` — assistant with `tool_use Bash {command:'ls'}` then assistant with `tool_use Read {file_path:'a.ts'}` → `'Read a.ts'`.
  - `last action falls back to text` — assistant content `[{type:'thinking',thinking:''},{type:'text',text:'\nAll tests pass.\nMore'}]` → `'All tests pass.'`.
  - `only new bytes are read on the next update` — append a second tool call after the first `update()`; the second `update()` returns it. (Spy: wrap `fs.readSync` and assert the bytes read on the second call ≤ the appended length.)
  - `a half-written last line is held until complete` — write `'{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"a"}}]}}\n{"type":"ai-ti'`; `update()` → `lastAction '$ a'`, `aiTitle null`; append `'tle","aiTitle":"T"}\n'`; `update()` → `aiTitle 'T'`.
  - `malformed lines and unknown types are skipped` — `'not json\n'`, `{type:'api-request-blob'}`, then a valid `ai-title` → `aiTitle` set, no throw.
  - `lastActivityAt is the file mtime` — `fs.utimesSync` to a fixed time → equals it in ms.
- [ ] **Step 2: Run** `npx vitest run test/transcript.test.ts` → FAIL.
- [ ] **Step 3: Implement** `TranscriptFollower` with `fs.openSync`/`fs.readSync` from the stored offset, a carry-over buffer for the partial line, and a `StringDecoder('utf8')` so multi-byte characters split across reads survive.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(map): follow transcripts incrementally`.

---

### Task 3: Source readers

**Files:**
- Create: `map/server/src/sources.ts`
- Test: `map/server/test/sources.test.ts` (each test builds a fake `claudeHome` / `runsDir` in a temp dir)

**Interfaces:**
- Consumes: `TranscriptFollower`, `TranscriptSummary` (Task 2).
- Produces:
  ```ts
  export type IsAlive = (pid: number) => boolean;            // default: process.kill(pid, 0) in try/catch
  export interface RunningSession { sessionId: string; name: string; cwd: string; status: string;
    entrypoint: string | null; updatedAt: number; }
  export function readRunningSessions(claudeHome: string, isAlive: IsAlive): RunningSession[];
  export function readLastPrompts(claudeHome: string): Map<string, number>;  // sessionId -> max timestamp
  export interface AgentRecord { agentId: string; agentType: string; description: string | null;
    finished: boolean | null; summary: TranscriptSummary; }
  export interface SessionTranscript { sessionId: string; summary: TranscriptSummary; agents: AgentRecord[]; }
  export class TranscriptIndex {               // keeps one TranscriptFollower per file between polls
    constructor(claudeHome: string);
    scan(sinceMs: number): SessionTranscript[];
  }
  export type OneShotState = 'running' | 'finished' | 'failed';
  export interface OneShotRecord { sessionId: string; directory: string; startedAt: number; state: OneShotState; }
  export function readOneShots(runsDir: string, isAlive: IsAlive): OneShotRecord[];
  ```

Rules:
- `readRunningSessions` reads only `sessions/*.json` (never `*.key`), skips unparsable files and entries whose `pid` is not alive. `status` is passed through raw.
- `readLastPrompts` parses `history.jsonl` line by line, keeps only `sessionId` + `timestamp`, ignores malformed lines; re-reads only when the file's mtime/size changed.
- `TranscriptIndex.scan` lists `projects/*/<uuid>.jsonl` with mtime ≥ `sinceMs`, plus each session's `projects/*/<sessionId>/subagents/agent-<id>.jsonl` with its `agent-<id>.meta.json` (`agentType` default `'agent'`, `description` default `null`, `finished` → `true`/`false`/`null` when absent). Followers for files that leave the window are dropped.
- `readOneShots` reads `<runsDir>/*.run.json` (`{sessionId, directory, startedAt}`); state: `<stem>.exit` exists → `'finished'` if its trimmed content is `0` else `'failed'`; else `<stem>.pid` holds an alive pid → `'running'`; else `'failed'`. Missing `runsDir` → `[]`.

- [ ] **Step 1: Write the failing tests:**
  - `running sessions skip dead pids and key files` — `sessions/1.json` (alive), `sessions/2.json` (dead), `sessions/1.abc.key` (contents `SECRET`) → one session; and the test asserts no read of the `.key` path (spy on `fs.readFileSync`).
  - `running sessions skip unparsable files` — `sessions/3.json` = `{` → ignored, no throw.
  - `raw status passes through` — `status:'shell'` → `'shell'`.
  - `last prompts take the newest timestamp per session and ignore bad lines`.
  - `scan finds sessions active since the cutoff and ignores older ones` (set mtimes with `utimesSync`).
  - `scan attaches subagents with meta defaults` — meta with no `finished` and no `description` → `finished null`, `description null`.
  - `one-shot states` — exit `0` → finished; exit `1` → failed; pid alive, no exit → running; pid dead, no exit → failed; missing runs dir → `[]`.
  - `missing claudeHome yields empty results` for all three readers.
- [ ] **Step 2: Run** `npx vitest run test/sources.test.ts` → FAIL.
- [ ] **Step 3: Implement** the readers in `sources.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(map): read sessions, prompts, agents and one-shots`.

---

### Task 4: `buildBoard` — statuses, filtering, sorting, names

**Files:**
- Create: `map/server/src/board.ts`
- Test: `map/server/test/board.test.ts`

**Interfaces:**
- Consumes: Task 3 types; `Board`, `SessionCard`, `AgentRow` (Task 1).
- Produces:
  ```ts
  export const WINDOW_MS = 86_400_000;
  export const AGENT_QUIET_MS = 15 * 60_000;
  export interface BoardInputs { now: number; running: RunningSession[]; transcripts: SessionTranscript[];
    lastPrompts: Map<string, number>; oneShots: OneShotRecord[]; }
  export function buildBoard(inputs: BoardInputs): Board;
  ```

Rules (a session is the union of running sessions and transcripts, keyed by `sessionId`):
- Status: one-shot record for the id → `oneshot-<state>`; else running with `busy` or `shell` → `working`, `idle` → `waiting`, any other → `running-other` (with `rawStatus`); else `ended`. `rawStatus` = the registry value when running, else `null`.
- Excluded: not running, no one-shot record, and transcript `entrypoint === 'sdk-cli'`.
- Included only if `max(lastPromptAt ?? 0, lastActivityAt) ≥ now − WINDOW_MS`. `lastActivityAt` = max(transcript mtime, registry `updatedAt`).
- Name: registry `name` when running; else `aiTitle`; else `<folder>-<first 4 chars of sessionId>`. `title` = `aiTitle` unless it is already the name, then `null`. `folder` = basename of registry `cwd` ?? transcript `cwd` ?? one-shot `directory` ?? `'unknown'`.
- Agent status: `finished === true` → `done`; session not running (status `ended`, `oneshot-finished`, `oneshot-failed`) → `stopped`; `now − lastActivityAt ≤ AGENT_QUIET_MS` → `working`; else `done`. `description` falls back to `type`.
- Agents with status `done`/`stopped` and `lastActivityAt < now − WINDOW_MS` are hidden.
- Sort sessions by `lastPromptAt ?? lastActivityAt` descending; agents by `lastActivityAt` descending. `workingAgents` = count of `working`.

- [ ] **Step 1: Write the failing tests** (fixture builders `running(...)`, `transcript(...)`, `agent(...)` with `NOW = Date.UTC(2026, 10, 11, 12)`):
  - `busy, shell, idle and unknown registry statuses` → `working`, `working`, `waiting`, `running-other` with `rawStatus 'paused'`.
  - `a transcript with no live registry entry is ended`.
  - `headless runs are excluded but tagged one-shots are kept` — transcript `entrypoint 'sdk-cli'` with no record → absent; same with a `running` one-shot record → present with status `oneshot-running`.
  - `sessions older than 24 hours are dropped` — activity at `NOW − WINDOW_MS − 1` → absent; at `NOW − WINDOW_MS` → present.
  - `sessions sort by last prompt, falling back to activity` — A prompt 10 m ago/activity 1 m ago, B no prompt/activity 5 m ago → order `[B, A]`.
  - `ended names fall back to ai title then folder and short id` — `aiTitle 'UAT AI symptoms'` → name `'UAT AI symptoms'`, title `null`; no title, cwd `C:\\w\\alpha`, id `abcd1234-…` → `'alpha-abcd'`.
  - `running sessions keep their registry name and show the ai title` → name `'alpha-f3'`, title `'UAT AI symptoms'`.
  - `agent statuses` — finished true → done; finished null in an ended session → stopped; finished false, quiet 1 m in a running session → working; quiet 16 m → done.
  - `old finished agents are hidden; workingAgents counts only working`.
  - `agents sort newest first; description falls back to type`.
- [ ] **Step 2: Run** `npx vitest run test/board.test.ts` → FAIL.
- [ ] **Step 3: Implement** `buildBoard`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(map): build the board snapshot`.

---

### Task 5: HTTP service and poll loop

**Files:**
- Create: `map/server/src/server.ts`, `map/server/src/main.ts`
- Test: `map/server/test/server.test.ts`

**Interfaces:**
- Consumes: `buildBoard` (Task 4), readers (Task 3).
- Produces:
  ```ts
  export interface MapServer { url: string; clients(): number; publish(board: Board): void; close(): Promise<void>; }
  export function startServer(opts: { port: number; staticDir: string }): Promise<MapServer>;  // binds 127.0.0.1
  ```
  CLI: `node map/server/dist/server/src/main.js --port <n> [--claude-home <dir>] [--runs-dir <dir>]`. Defaults: `--claude-home` = `CLAUDE_CONFIG_DIR` ?? `<homedir>/.claude`; `--runs-dir` = `<LOCALAPPDATA ?? os.tmpdir()>/agent-deck/runs` (matches `default_runs_directory()` in Python). `staticDir` = `path.resolve(__dirname, '../../../web/dist/web/browser')` (confirm the relative depth against the built layout). Every 2000 ms main builds a board and calls `publish`. Exits non-zero with a message on `EADDRINUSE`.

Endpoints: `GET /api/status` → `{"service":"agent-deck-map","clients":n}`; `GET /api/board` → latest board JSON; `GET /api/events` → SSE (`text/event-stream`), sends the latest board as `data: <json>\n\n` on connect and on every `publish` whose JSON differs from the previous one, `: ping` comment every 15 s; `clients()` counts open SSE connections and drops them on `close`. Anything else → static file from `staticDir`, falling back to `index.html`; paths resolving outside `staticDir` → 404.

- [ ] **Step 1: Write the failing tests** (start on port `0`, read the bound port from `url`):
  - `status identifies the service and counts no clients` → `{service:'agent-deck-map', clients:0}`.
  - `an events connection counts as a client and receives the current board, then stops counting when closed` (use `http.get`, read the first `data:` frame, destroy the request, poll `clients()` until 0).
  - `publish sends only changed boards` — publish A, A, B → client receives exactly A then B.
  - `binds to loopback only` — `server.address().address === '127.0.0.1'`.
  - `static files are served and traversal is refused` — `GET /` → index.html content; `GET /..%2F..%2Fpackage.json` → 404.
- [ ] **Step 2: Run** `npx vitest run test/server.test.ts` → FAIL.
- [ ] **Step 3: Implement** `startServer` (node `http`, no framework) and `main.ts`.
- [ ] **Step 4: Run** → PASS. Then `npm run build -w server` and a manual smoke: `node map/server/dist/server/src/main.js --port 47718`, `curl http://127.0.0.1:47718/api/board` returns your real sessions; stop it.
- [ ] **Step 5: Commit** `feat(map): serve the board over SSE`.

---

### Task 6: Angular board page

**Files:**
- Create: `map/web/` via `npx -y @angular/cli@21.0.3 new web --directory web --standalone --style=css --routing=false --ssr=false --skip-git --skip-install` (run in `map/`), then `npm install` in `map/`.
- Create: `map/web/src/app/board-text.ts`, `board.service.ts`, `board.component.ts|html|css`, `session-card.component.ts|html|css`, `agent-row.component.ts|html|css`
- Modify: `map/web/tsconfig.json` (include `../shared/board.ts`), `map/web/src/app/app.ts` (render `<app-board>`)
- Test: `map/web/src/app/board-text.spec.ts`, `map/web/src/app/board.component.spec.ts`
- Create: `map/README.md` — build steps: `cd map && npm install && npm run build`; test: `npm test`.

**Interfaces:**
- Consumes: `Board`, `SessionCard`, `AgentRow`, `SessionStatus`, `AgentStatus` from `map/shared/board.ts`; `/api/events` (Task 5).
- Produces (`board-text.ts`):
  ```ts
  export function sessionLabel(status: SessionStatus, raw: string | null): string;
  export function agentLabel(status: AgentStatus): string;
  export function agentCountText(card: SessionCard): string;
  export function relativeTime(ms: number, now: number): string;
  ```
- `BoardService.board: Signal<Board | null>` from an `EventSource('/api/events')` (browser reconnects on its own).

Copy and visuals: the labels in Global Constraints. `agentCountText`: `workingAgents > 0` → `"{n} agent(s) working"` (singular for 1); no agents → `"no agents"`; all done → `"{n} agent(s), all done"`; otherwise `"{n} agent(s), none working"`. `relativeTime`: `< 60 s` → `"just now"`, `< 60 m` → `"N m ago"`, else `"N h ago"`. Card header: status pill, name, title (if any), `"{folder} · you: {relativeTime(lastPromptAt)}"` (omit the `you:` part when `lastPromptAt` is null), `▸/▾ {agentCountText}`. Agent row: status pill, **type** (bold), `— {description}`, and at the right `relativeTime(lastActivityAt)` for working agents or `finished {relativeTime(lastActivityAt)}` for done/stopped ones, then the live-output line when `lastAction` is not null. Colors and shapes follow the chosen mockup (`.superpowers/brainstorm/43707-1794416330/content/map-layout.html`, option B): green halo dot Working, amber Waiting on you, grey hollow dot + dashed faded card Ended · resumable, blue halo agent Working, grey ✓ Done, red ■ Stopped; one-shot pills reuse green / grey ✓ / red ■ with their labels; `running-other` neutral grey-blue. The live-output line is monospace on a dark background, one line, ellipsis. Empty state text: `Nothing ran in the last 24 hours.` Light and dark themes via `prefers-color-scheme`.

- [ ] **Step 1: Write the failing tests:**
  - `board-text.spec.ts`: every `sessionLabel` value including `sessionLabel('running-other','paused') === 'Running · paused'`; every `agentLabel`; `agentCountText` for 1 working (`'1 agent working'`), 2 working, 0 agents (`'no agents'`), 3 done (`'3 agents, all done'`), 1 done + 1 stopped (`'2 agents, none working'`); `relativeTime` at 59 s, 4 m, 3 h.
  - `board.component.spec.ts` (feed a fake `BoardService` whose `board` is a writable signal): `cards start collapsed` (no agent rows rendered); `clicking a card shows its agents`; `an opened card stays open when a new board arrives` (set a new board with the same session id and changed `lastAction`; the row shows the new action); `empty board shows the empty-state text`; `status pills show their labels`.
- [ ] **Step 2: Run** `npm test -w web -- --watch=false` → FAIL.
- [ ] **Step 3: Implement** the service and components. Expanded state is a `signal<ReadonlySet<string>>` of session ids in `BoardComponent`, tracked with `@for (card of sessions(); track card.id)`.
- [ ] **Step 4: Run** → PASS. Then `npm run build` in `map/` (both workspaces) succeeds, and a manual check: start the service from Task 5, open `http://127.0.0.1:47718/`, see your real sessions as collapsed cards; open one with agents.
- [ ] **Step 5: Commit** `feat(map): board page`.

---

### Task 7: Tag the deck's one-shot runs

**Files:**
- Modify: `src/agent_deck/one_shot_run.py`, `src/agent_deck/windows_terminal.py` (only if the `OneShotRun` constructor change requires it)
- Test: `tests/test_one_shot_run.py` (update the existing exact-script assertions)

**Interfaces:**
- Produces: `OneShotRun` gains `session_id: str`, `record_file: Path` (`<stem>.run.json`), `pid_file: Path` (`<stem>.pid`), `exit_file: Path` (`<stem>.exit`). `stage_one_shot_run(directory, prompt, runs_directory, started_at, new_session_id: Callable[[], str] = lambda: str(uuid.uuid4()))` writes the record file `{"sessionId": ..., "directory": "<absolute path>", "startedAt": <epoch ms>}` (UTF-8). These names and formats are what `readOneShots` (Task 3) reads.

- [ ] **Step 1: Write the failing tests:**
  - `staging writes a run record` — fixed `new_session_id=lambda: "11111111-1111-1111-1111-111111111111"` → record JSON equals `{"sessionId": "1111…", "directory": str(tmp_path / "alpha"), "startedAt": int(STARTED_AT.timestamp() * 1000)}`.
  - `run files share the stem` — `record_file`, `pid_file`, `exit_file` names end in `.run.json`, `.pid`, `.exit` and share the log file's stem.
  - Update the existing exact-script test to the new script, which (in order) writes `$PID` to the pid file, reads and deletes the prompt as today, runs `claude -p --session-id '<id>'` piped through `Tee-Object`, saves `$LASTEXITCODE` to `$code`, writes `$code` to the exit file, and `exit $code`. All paths and the id go through `quote_powershell_literal`.
- [ ] **Step 2: Run** `uv run pytest tests/test_one_shot_run.py -q` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `uv run pytest -q` (whole suite) → PASS; `uv run ruff check src tests && uv run ruff format --check src tests` → clean.
- [ ] **Step 5: Commit** `feat(deck): tag one-shot runs for the map`.

---

### Task 8: `MapService` (start, find, stop the Node service)

**Files:**
- Create: `src/agent_deck/map_service.py`
- Test: `tests/test_map_service.py`

**Interfaces:**
- Produces:
  ```python
  DEFAULT_MAP_PORT = 47717
  MAP_DIRECTORY = Path(__file__).resolve().parents[2] / "map"
  @dataclass(frozen=True)
  class MapStatus:
      clients: int
  class MapUnavailable(Exception): ...          # str(error) is the user-facing reason
  class MapService:
      def __init__(self, port: int = DEFAULT_MAP_PORT, map_directory: Path = MAP_DIRECTORY,
                   fetch_status: Callable[[str], bytes | None] = <urllib GET, 0.5 s timeout, None on error>,
                   start_process: Callable[[list[str]], subprocess.Popen[bytes]] = <Popen, CREATE_NO_WINDOW>,
                   find_node: Callable[[], str | None] = lambda: shutil.which("node"),
                   sleep: Callable[[float], None] = time.sleep) -> None
      url: str                                  # "http://127.0.0.1:{port}/"
      def status(self) -> MapStatus | None      # None unless the reply is our service's JSON
      def ensure_running(self) -> MapStatus     # raises MapUnavailable
      def stop(self) -> None                    # only a process this instance started
  ```

Behavior: `ensure_running` returns `status()` if ours is answering. Otherwise: no node → `MapUnavailable("Node.js was not found on PATH")`; `map/server/dist/server/src/main.js` or `map/web/dist/web/browser/index.html` missing → `MapUnavailable("The map is not built. Run: cd map && npm install && npm run build")`; else start `[node, main.js, "--port", str(port)]` and poll `status()` every 0.1 s for up to 5 s; if it never answers (or the process exits early) → `MapUnavailable(f"The map service did not start (port {port} may be in use)")`. `stop()` terminates the started process, waits up to 3 s, then kills; no-op when nothing was started or it already exited.

- [ ] **Step 1: Write the failing tests** (fakes for every injected callable; `map_directory` is a temp dir with or without the built files):
  - `status is None when nothing answers`; `status is None when another program answers` (`b'<html>'`, and `b'{"service":"other","clients":1}'`); `status parses our reply` → `MapStatus(clients=2)`.
  - `ensure_running reuses a service that is already answering` — no process started.
  - `ensure_running reports missing node` / `reports an unbuilt map` with the exact messages.
  - `ensure_running starts node and waits for it` — fake fetch returns None twice then our JSON; asserts the command `[node, str(main_js), "--port", "47717"]`.
  - `a busy port is reported` — fetch never returns our JSON → exact port message; started process is terminated.
  - `a dead service is started again` — first call starts it; the fake process is marked exited and fetch returns None; second `ensure_running` starts a new one (Review Focus 5).
  - `stop terminates only what this instance started` — after reusing an existing service, `stop()` touches no process.
- [ ] **Step 2: Run** `uv run pytest tests/test_map_service.py -q` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `uv run pytest -q` → PASS; ruff clean.
- [ ] **Step 5: Commit** `feat(deck): manage the map service`.

---

### Task 9: Map button in the deck

**Files:**
- Modify: `src/agent_deck/app.py`, `src/agent_deck/cli.py`
- Test: `tests/test_map_button.py`

**Interfaces:**
- Consumes: `MapService`, `MapStatus`, `MapUnavailable` (Task 8); toolbar and `REFRESH_BUTTON_ID` (existing).
- Produces: `MAP_BUTTON_ID = "open-map"`; `AgentDeckApp(root, launcher=None, map_service: MapService | None = None, open_browser: Callable[[str], object] = webbrowser.open)`. `cli.main` passes `MapService()`. When `map_service` is None (existing tests), the Map button is still shown and clicking it notifies `Map is not available in this session`; no polling, nothing started.

Behavior: button label `Map`, becomes `● Map` while `status().clients > 0`; tooltip `Open the session map in your browser`. Placed immediately after the Refresh button. `on_mount` starts `ensure_running()` in a thread worker and swallows `MapUnavailable` (the reason is reported on click). A 2 s interval runs `status()` in a thread worker and updates the label via `call_from_thread`. Click (thread worker): `ensure_running()`; on `MapUnavailable` → `notify(f"Map unavailable: {reason}", severity="error")`; `clients > 0` → `notify("Map is already open in your browser")`; else `open_browser(map_service.url)`. `on_unmount` → `map_service.stop()`.

- [ ] **Step 1: Write the failing tests** (a `FakeMapService` with settable `clients`, `unavailable_reason`, call log; `pilot.click(f"#{MAP_BUTTON_ID}")`; wait for workers with `await pilot.app.workers.wait_for_complete()` then `await pilot.pause()`):
  - `map button sits after refresh` — toolbar children ids `[REFRESH_BUTTON_ID, MAP_BUTTON_ID]`.
  - `starting the deck starts the service but opens no browser` — fake records `ensure_running`; `open_browser` never called.
  - `clicking map opens the browser when no board is open` → `open_browser` called once with the fake's url.
  - `clicking map when a board is open notifies instead` — `clients=1` → notification text `Map is already open in your browser` (read from `pilot.app._notifications` or by patching `notify`), browser not opened.
  - `the label shows a dot while a board is open` — `clients=1`, advance past the interval → label `● Map`; `clients=0` → `Map`.
  - `an unavailable map is reported, not raised` — reason `Node.js was not found on PATH` → notification `Map unavailable: Node.js was not found on PATH`, severity error; app still running.
  - `quitting stops the service` — after `pilot.app.exit()` the fake records `stop`.
  - `no map service means a notice` — `AgentDeckApp(tmp_path)` click → `Map is not available in this session`.
- [ ] **Step 2: Run** `uv run pytest tests/test_map_button.py -q` → FAIL.
- [ ] **Step 3: Implement** in `app.py` and `cli.py`.
- [ ] **Step 4: Run** `uv run pytest -q` → PASS (all existing tests unchanged); ruff clean. Manual end-to-end: `cd map && npm run build`, then `uv run deck`: no browser opens; click Map → board opens with your sessions; within ~2 s the button shows `● Map`; click again → "already open"; close the tab → dot clears; start a one-shot from the right-click menu → a `One-shot · Running` card appears, then `One-shot · Finished`; quit the deck → `curl http://127.0.0.1:47717/api/status` fails.
- [ ] **Step 5: Commit** `feat(deck): map button`.
