# Session Map — Design

Date: 2026-11-11
Status: approved by the user 2026-11-11 (builder check done)

## Intent

The user routinely runs several Claude Code sessions at once, each of which may spawn subagents.
Two things motivate a map of them:

1. **Visibility of what still exists.** After `/exit` or `/clear`, a session's process is gone
   but its transcript remains, and `claude --resume` can reopen it. The user wants to see every
   session that exists in this sense, not only the ones whose process is alive.
2. **It's fun to watch.** With several agents working at once, the user wants to see them work
   in real time.

The Session Map is a browser page, opened from a **Map** button in the existing terminal deck,
that shows every Claude Code session from the last 24 hours as a card, with that session's
agents branching out beneath it when opened.

## Goals

- One browser page showing every session (running or ended-but-resumable) active in the last
  24 hours, with its agents.
- Colored status indicators **with text labels** that make the running / waiting / ended
  distinction obvious.
- Live updates without reloading the page.
- Opened only on demand from a **Map** button next to **↻ Refresh** in the terminal deck.

## Non-goals

- Controlling anything: no stopping, resuming, messaging or killing sessions or agents. The map
  only watches. *(user confirmed)*
- History beyond 24 hours.
- Showing full transcripts or the user's prompts. One truncated line of latest output per agent
  is the ceiling.
- Replacing the terminal deck. The directory tree stays a Textual app.

## Anti-goals (would be a failure even if it technically works)

- Opening a browser when the deck starts. The map opens **only** when Map is clicked.
- Sending any data off the machine, or being reachable from another machine.
- Writing to, locking, or otherwise disturbing Claude Code's own files under `~/.claude`.
- Collapsed cards springing open (or open cards snapping shut) on every live update.

## What the board shows (decided with the user)

Layout: **card board** (option B in the mockups). One card per session, laid out in a responsive
grid.

### Session card

- Starts **collapsed**. Every card is collapsed when the page loads.
- Collapsed card shows: status pill, session name, project folder, time since the user's last
  prompt ("you: 4 m ago"), and the number of agents currently working
  ("▸ 2 agents working" / "▸ no agents" / "▸ 3 agents, all done").
- Clicking the card toggles it open in place; its agents branch out underneath (indented, with a
  colored left rule per agent).
- Open/closed state survives live updates.
- *(builder's call: also show the session's AI title, e.g. "UAT AI symptoms test managed
  identity", as a secondary line; Claude Code writes these into transcripts as `ai-title`
  records.)*

### Agent row (inside an open card)

- Status pill.
- **Job title** = the agent type (`Explore`, `general-purpose`, `web-fetch`, a plugin agent name…).
- **Description** = the short description the agent was launched with.
- **Live output** = one line, truncated with an ellipsis, showing what the agent is doing now:
  its most recent tool call (e.g. the Bash command, the file being read, the grep pattern),
  falling back to its most recent text. Monospace, dark background.
- Age / "finished N m ago".

### Statuses

| Applies to | Label | Color | Meaning |
|---|---|---|---|
| Session | **Working** | green, filled dot with halo | process alive, Claude is busy |
| Session | **Waiting on you** | amber, filled dot | process alive, Claude is idle |
| Session | **Ended · resumable** | grey, hollow dot; card dashed and faded | no live process; transcript on disk |
| Session | **One-shot · Running** | green, filled dot | a deck one-shot run whose process is still going |
| Session | **One-shot · Finished** | grey, ✓ | a deck one-shot run that has exited *(builder may add a red **One-shot · Failed** if the exit code is recorded)* |
| Agent | **Working** | blue, filled dot with halo | not finished, still producing output |
| Agent | **Done** | grey, ✓ | finished |
| Agent | **Stopped** | red, ■ | never finished, and its session's process is gone |

Labels are always shown alongside the color.

**Other registry statuses** *(my call)*: Claude Code also writes `status: "shell"` (seen live
while a session was running a shell command). Treat `shell` as **Working**, with the raw value in
the pill's tooltip. Any status value not listed here shows as a neutral pill reading
**Running · <raw value>**, so a new Claude Code version never breaks the board or misreports a
session as waiting.

### What's included and in what order

- **Background (`claude -p`) runs are excluded**, except the deck's own one-shot runs.
  *(user confirmed)* These runs have `"entrypoint":"sdk-cli"` in their transcript records and no
  `sessions/<pid>.json`. On the user's machine a hook (`double-shot-latte`) starts one every few
  minutes: 50 of the 67 transcripts in the last 24 h. Without this rule they would bury the
  real sessions as "Ended · resumable" cards.
- **Deck one-shots are tagged by the deck** when it launches them, so the board can tell them
  from hook runs and tell running from finished (a `-p` run has no registry file). The tagging
  mechanism is the builder's call. One natural route is for `start_one_shot_session` to pass
  `--session-id <uuid>` to `claude -p` and write a small run record (session id, directory,
  start time, process id, and exit code once known) beside the existing prompt/log files in
  `%LOCALAPPDATA%\agent-deck\runs`. One-shot cards use the **One-shot** statuses above and
  otherwise behave like any other card, including their agents.
- A session is included if it had activity in the last 24 hours (last user prompt or last
  transcript write).
- Sessions sort by **most recent user prompt**, newest first; a session with no recorded prompt
  falls back to its last transcript activity.
- Agents within a session sort by most recent activity, newest first (the user never prompts
  agents directly).
- Agents that finished more than 24 hours ago are hidden even if their session is shown.

## How it fits with the terminal deck (decided with the user)

- **Startup:** starting the deck (`deck`) also starts the map service in the background. No
  browser opens.
- **Map button:** sits next to **↻ Refresh** in the deck's toolbar. Clicking it opens the board
  in the default browser.
- **Already-open detection** (wanted, not a deal-breaker): the page holds a live connection to
  the service, so the service knows whether a board is open.
  - The Map button indicates when a board is open (e.g. a dot in its label). *(my call)*
  - Clicking Map while a board is open shows a deck notification, "Map is already open in your
    browser", instead of opening a second tab. *(my call: the deck cannot reliably bring an
    existing browser tab to the front.)*
- **Shutdown:** the service stops when the deck quits. *(my call)*
- **Two decks at once:** the second deck reuses the service the first started rather than
  starting another. *(my call)* What happens to the service when only one of two decks quits is
  left to the builder, but the remaining deck's Map button must keep working.

## Constraints

- **Platform:** Windows 11. Node 20.19.5 and the Angular CLI are installed; current Angular
  supports this Node version.
- **Stack:** Node service + Angular front end *(user's choice)*. Angular per the team's standard
  (standalone components, signals). Everything else in the stack is the builder's call.
- **Location:** same repository, in its own folder beside `src/agent_deck/`. *(my call)*
- **Run from this checkout** *(my call)*: the deck is run from the repo (editable install), so it
  finds the map folder relative to the repository. Shipping the map inside the Python wheel is
  out of scope. Building the map is a one-time documented step (`npm install` + build); built
  output is not committed. If the map isn't built or Node is missing, the Map button says so in a
  deck notification and the deck carries on.
- **Local only:** the service binds to loopback. *(my call)*
- **Read-only** against `~/.claude`. Never read `.credentials.json` or the `sessions/*.key`
  files.
- The existing deck's tests (`uv run pytest`) and lint (`ruff`) must keep passing; the deck must
  still start if Node is missing or the service fails, with the Map button reporting the problem
  rather than crashing the deck.

## Where the data comes from (verified on the user's machine, Claude Code 2.1.322)

All under `~/.claude` (`C:\Users\<user>\.claude`). These are Claude Code internals, not a
documented API, and may change between versions; the reader should tolerate missing fields and
unknown record types without failing.

- **`sessions/<pid>.json`** — one file per running session. Fields used: `pid`, `sessionId`,
  `cwd`, `name` (e.g. `alpha-f3`), `status` (`busy` | `idle`), `entrypoint` (`cli` |
  `claude-vscode`), `startedAt`, `updatedAt`, `statusUpdatedAt` (epoch ms). A file can outlive
  its process, so confirm the PID is alive before treating the session as running.
  `busy` → Working, `idle` → Waiting on you.
- **`projects/<encoded-cwd>/<sessionId>.jsonl`** — one transcript per session, the thing
  `--resume` reopens. Any transcript active in the last 24 h without a live registry entry is
  **Ended · resumable**. Transcripts are JSON lines with a `type` per record; `ai-title` records
  carry `aiTitle`. Transcripts can be large (the current one is ~750 KB), so read the tail, not
  the whole file, on each update.
- **`projects/<encoded-cwd>/<sessionId>/subagents/agent-<id>.jsonl`** and
  **`agent-<id>.meta.json`** — one transcript and one info file per subagent. Meta fields used:
  `agentType` (job title), `description`, `finished` (bool, **absent on some older/foreground
  agents**), `requestShape` (`foreground` | `background`). The agent's latest tool call and text
  come from the tail of its transcript (`assistant` records whose `message.content` holds
  `tool_use` / `text` blocks).
- **`history.jsonl`** — one line per prompt the user typed: `sessionId`, `timestamp` (epoch ms),
  `project`, `display`. Used **only** for the "last prompt" time; prompt text is never shown.
- Session name for an ended session: the registry is gone, so fall back to the AI title, then the
  project folder name plus a short session-id suffix. *(my call)*

## Left to the builder

- Push mechanism (WebSocket, Server-Sent Events) and how often the service re-reads files
  (file watching vs. polling). Target: changes visible within a few seconds.
- Port selection and how the deck learns it.
- Exact rule for agent **Working** vs. **Stopped** when `finished` is absent and the parent is
  still running (e.g. treat as Working if its transcript was written recently).
- How the live-output line summarizes each tool (which input field to show per tool).
- How the deck starts and supervises the service process, and how the Angular app is built and
  served (prebuilt static files served by the Node service is the obvious route).
- Visual polish beyond the mockup: spacing, dark/light theme, empty state when nothing ran in
  24 h.
- Testing approach, within the repo's existing standards.

## Reference

- Mockups: `.superpowers/brainstorm/43707-1794416330/content/map-layout.html` (option B chosen).
- Existing deck: `src/agent_deck/app.py` (toolbar with `#refresh-tree`), `src/agent_deck/cli.py`.
