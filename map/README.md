# Agent Deck Map

A local service (`server/`) that reads Claude Code session files and serves a live board,
plus an Angular page (`web/`) that renders it. `shared/board.ts` holds the shared types.

Build: `cd map && npm install && npm run build`

Test: `npm test`

Run: `node server/dist/server/src/main.js --port 47717`, then open http://127.0.0.1:47717/
