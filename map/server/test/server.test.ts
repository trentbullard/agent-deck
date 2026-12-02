import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board } from '../../shared/board';
import { MapServer, startServer } from '../src/server';

const board = (n: number, generatedAt = 1): Board => ({
  generatedAt,
  sessions: [{
    id: `s${n}`, name: `n${n}`, title: null, folder: 'f', status: 'working', rawStatus: 'busy',
    directory: 'C:\\w\\f', entrypoint: null, lastPromptAt: null, lastActivityAt: 1, workingAgents: 0, agents: [],
  }],
});

function getJson(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    }).on('error', reject);
  });
}

function openEvents(url: string): Promise<{ frames: string[]; close: () => void }> {
  return new Promise((resolve, reject) => {
    const frames: string[] = [];
    const req = http.get(`${url}/api/events`, (res) => {
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk: string) => {
        buf += chunk;
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (frame.startsWith('data: ')) frames.push(frame.slice(6));
        }
      });
      resolve({ frames, close: () => req.destroy() });
    });
    req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
  });
}

function request(
  url: string, opts: { host?: string; method?: string } = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const headers = opts.host === undefined ? {} : { Host: opts.host };
    const req = http.request(url, { method: opts.method ?? 'GET', headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
}

describe('map server', () => {
  let dir: string;
  let server: MapServer;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'map-static-'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<h1>board</h1>');
    server = await startServer({ port: 0, staticDir: dir });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('status identifies the service and counts no clients', async () => {
    const res = await getJson(`${server.url}/api/status`);
    expect(JSON.parse(res.body)).toEqual({ service: 'agent-deck-map', clients: 0 });
  });

  it('an events connection counts as a client and receives the current board, then stops counting when closed', async () => {
    server.publish(board(1));
    const conn = await openEvents(server.url);
    await until(() => conn.frames.length === 1);
    expect(JSON.parse(conn.frames[0])).toEqual(board(1));
    expect(server.clients()).toBe(1);
    conn.close();
    await until(() => server.clients() === 0);
  });

  it('publish sends only changed boards', async () => {
    const conn = await openEvents(server.url);
    await until(() => server.clients() === 1);
    server.publish(board(1, 1));
    server.publish(board(1, 2));
    server.publish(board(2, 3));
    await until(() => conn.frames.length === 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(conn.frames.map((f) => JSON.parse(f).sessions[0].id)).toEqual(['s1', 's2']);
    conn.close();
  });

  it('serves the latest board at /api/board', async () => {
    server.publish(board(3));
    expect(JSON.parse((await getJson(`${server.url}/api/board`)).body)).toEqual(board(3));
  });

  it('binds to loopback only', () => {
    expect(new URL(server.url).hostname).toBe('127.0.0.1');
    expect(server.address().address).toBe('127.0.0.1');
  });

  it('static files are served and traversal is refused', async () => {
    expect((await getJson(`${server.url}/`)).body).toBe('<h1>board</h1>');
    expect((await getJson(`${server.url}/some/route`)).body).toBe('<h1>board</h1>');
    expect((await getJson(`${server.url}/..%2F..%2Fpackage.json`)).status).toBe(404);
  });

  it('answers 404 with a hint when the static dir is missing, API still works', async () => {
    const other = await startServer({ port: 0, staticDir: path.join(dir, 'nope') });
    try {
      expect((await getJson(`${other.url}/`)).status).toBe(404);
      expect((await getJson(`${other.url}/api/status`)).status).toBe(200);
    } finally {
      await other.close();
    }
  });

  it('refuses a foreign Host header on every path', async () => {
    const port = server.address().port;
    for (const p of ['/api/board', '/api/events', '/', '/api/status']) {
      const res = await request(`${server.url}${p}`, { host: `evil.example:${port}` });
      expect(res.status, p).toBe(403);
      expect(res.body, p).toBe('Forbidden');
    }
    expect(server.clients()).toBe(0);
  });

  it('refuses a loopback Host header with the wrong port or no port', async () => {
    const port = server.address().port;
    expect((await request(`${server.url}/api/status`, { host: `127.0.0.1:${port + 1}` })).status)
      .toBe(403);
    expect((await request(`${server.url}/api/status`, { host: '127.0.0.1' })).status).toBe(403);
    expect((await request(`${server.url}/api/status`, { host: `localhost.evil:${port}` })).status)
      .toBe(403);
  });

  it('accepts 127.0.0.1 and localhost Host headers on the bound port', async () => {
    const port = server.address().port;
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `LocalHost:${port}`]) {
      expect((await request(`${server.url}/api/board`, { host })).status, host).toBe(200);
      expect((await request(`${server.url}/`, { host })).body, host).toBe('<h1>board</h1>');
    }
    const events = await new Promise<number>((resolve, reject) => {
      const req = http.get(`${server.url}/api/events`, { headers: { Host: `localhost:${port}` } },
        (res) => { resolve(res.statusCode ?? 0); req.destroy(); });
      req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
    });
    expect(events).toBe(200);
  });

  it('HEAD /api/events is refused and does not register a client', async () => {
    const res = await request(`${server.url}/api/events`, { method: 'HEAD' });
    expect(res.status).toBe(405);
    await new Promise((r) => setTimeout(r, 50));
    expect(server.clients()).toBe(0);
  });

  it('a static file read error destroys the response instead of crashing', async () => {
    vi.spyOn(fs, 'createReadStream').mockImplementation((() => new Readable({
      read() { this.destroy(new Error('EBUSY')); },
    })) as unknown as typeof fs.createReadStream);
    await expect(getJson(`${server.url}/`)).rejects.toThrow();
  });
});
