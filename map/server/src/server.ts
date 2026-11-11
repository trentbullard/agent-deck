import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Board } from '../../shared/board';

export interface MapServer {
  url: string;
  clients(): number;
  publish(board: Board): void;
  close(): Promise<void>;
  address(): AddressInfo;
}

const PING_MS = 15_000;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain',
};

function isFile(p: string): boolean {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function notFound(res: http.ServerResponse, hint: string): void {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(hint);
}

function serveStatic(staticDir: string, rawUrl: string, res: http.ServerResponse): void {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname);
  } catch {
    return notFound(res, 'Not found');
  }
  const root = path.resolve(staticDir);
  const target = path.resolve(root, `.${pathname}`);
  if (target !== root && !target.startsWith(root + path.sep)) return notFound(res, 'Not found');
  const file = isFile(target) ? target : path.join(root, 'index.html');
  if (!isFile(file)) {
    return notFound(res, 'Map page not built yet. Run "npm run build -w web" in map/.');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/** Only our own loopback origin may talk to us; anything else is DNS rebinding. */
function isAllowedHost(host: string | undefined, port: number): boolean {
  if (host === undefined) return false;
  const lower = host.toLowerCase();
  return lower === `127.0.0.1:${port}` || lower === `localhost:${port}`;
}

// generatedAt changes every tick; compare everything else so idle boards are not re-sent.
const fingerprint = (board: Board): string => JSON.stringify({ ...board, generatedAt: 0 });

export function startServer(opts: { port: number; staticDir: string }): Promise<MapServer> {
  let latest: Board | null = null;
  let latestKey = '';
  const sse = new Set<http.ServerResponse>();
  let boundPort = -1; // set once listening; until then no Host matches

  const frame = (board: Board): string => `data: ${JSON.stringify(board)}\n\n`;

  const server = http.createServer((req, res) => {
    if (!isAllowedHost(req.headers.host, boundPort)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden');
      return;
    }
    const pathname = (req.url ?? '/').split('?')[0];
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    if (pathname === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ service: 'agent-deck-map', clients: sse.size }));
    } else if (pathname === '/api/board') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(latest ?? { generatedAt: 0, sessions: [] }));
    } else if (pathname === '/api/events') {
      if (req.method !== 'GET') {
        res.writeHead(405, { Allow: 'GET' }).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive',
      });
      res.flushHeaders();
      res.write(': connected\n\n');
      if (latest) res.write(frame(latest));
      sse.add(res);
      res.on('close', () => sse.delete(res));
    } else if (pathname.startsWith('/api/')) {
      notFound(res, 'Not found');
    } else {
      serveStatic(opts.staticDir, req.url ?? '/', res);
    }
  });

  const ping = setInterval(() => { for (const res of sse) res.write(': ping\n\n'); }, PING_MS);
  ping.unref();

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      server.off('error', reject);
      const address = (): AddressInfo => server.address() as AddressInfo;
      boundPort = address().port;
      resolve({
        url: `http://127.0.0.1:${address().port}`,
        clients: () => sse.size,
        address,
        publish(board) {
          const key = fingerprint(board);
          if (key === latestKey) return;
          latest = board;
          latestKey = key;
          const data = frame(board);
          for (const res of sse) res.write(data);
        },
        close() {
          clearInterval(ping);
          for (const res of sse) res.end();
          sse.clear();
          return new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          });
        },
      });
    });
  });
}
