# Agent Deck

A terminal directory browser for launching [Claude Code](https://claude.com/claude-code) sessions
on Windows, plus a live browser board of what those sessions are doing.

Agent Deck shows your workspace as a tall, narrow directory tree. Right-click a directory to:

- **Start session here.** This opens a new tab in a dedicated Windows Terminal window, running
  `claude` in that directory. The tab stays open after `claude` exits, until you type `exit`.
- **One-shot prompt.** Type a prompt and it runs as `claude -p` in the background in that
  directory. The output is logged under `%LOCALAPPDATA%\agent-deck\runs`.

The **Map** button opens the session map: a local web page that reads Claude Code's session files
and shows every session from the last 24 hours. Each session card shows its status (working,
waiting, ended, or one-shot running), its subagents and their last action, and, under
**Resume info**, the session ID and working directory.

## Requirements

- Windows with [Windows Terminal](https://aka.ms/terminal) (`wt`) and
  [PowerShell 7](https://aka.ms/powershell) (`pwsh`) on `PATH`
- [Claude Code](https://claude.com/claude-code) (`claude`) on `PATH`
- Python 3.12+ and [uv](https://docs.astral.sh/uv/)
- Node.js, for the session map only

## Getting started

```powershell
git clone https://github.com/trentbullard/agent-deck.git
cd agent-deck
uv sync

# Optional: build the session map
cd map
npm install
npm run build
cd ..

# Run the deck, rooted at a directory (defaults to the current one)
uv run deck C:\path\to\workspace
```

To have `deck` available everywhere, install it as a tool: `uv tool install .`

## Using the deck

| Action | How |
| --- | --- |
| Expand or collapse a directory | Click it, or use the arrow keys and Enter |
| Open the session menu | Right-click a directory |
| Submit a one-shot prompt | Enter (Ctrl+J for a new line, Esc to cancel) |
| Re-read the tree from disk | **↻ Refresh** |
| Open the session map | **Map** (shows **● Map** while the map is open in a browser) |

The tree lists directories only. It hides dot-directories (except `.worktrees`) and
`node_modules`.

## Session map

The deck starts the map service in the background when it launches and stops it when it exits.
The service listens only on `http://127.0.0.1:47717/` and accepts requests only for that host.
It reads session data from `%USERPROFILE%\.claude`, or from `CLAUDE_CONFIG_DIR` if that is set.

You can also run the map on its own. See [map/README.md](map/README.md).

## Development

```powershell
# Python: the deck
uv run pytest
uv run ruff check .
uv run ruff format --check .

# TypeScript: the map server and Angular page
cd map
npm test
```

### Project layout

```
src/agent_deck/   Textual app: directory tree, context menu, Windows Terminal launcher
tests/            pytest suite for the deck
map/server/       Node service that reads Claude Code session files and serves the board
map/web/          Angular page that renders the board
map/shared/       Types shared by the server and the page
docs/             Design spec and implementation plan for the session map
```
