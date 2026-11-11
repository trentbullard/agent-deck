import fs from 'node:fs';
import path from 'node:path';
import { TranscriptFollower, type TranscriptSummary } from './transcript';

export type IsAlive = (pid: number) => boolean;

export const defaultIsAlive: IsAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(file: string): Json | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function listDir(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function cleanText(raw: string): string {
  return raw.replace(/^﻿/, '').trim();
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export interface RunningSession {
  sessionId: string;
  name: string;
  cwd: string;
  status: string;
  entrypoint: string | null;
  updatedAt: number;
}

export function readRunningSessions(claudeHome: string, isAlive: IsAlive): RunningSession[] {
  const dir = path.join(claudeHome, 'sessions');
  const result: RunningSession[] = [];
  for (const file of listDir(dir)) {
    if (!/^\d+\.json$/.test(file)) continue;
    const data = readJson(path.join(dir, file));
    if (data === null) continue;
    const pid = data.pid;
    const sessionId = str(data.sessionId);
    if (typeof pid !== 'number' || sessionId === null || !isAlive(pid)) continue;
    result.push({
      sessionId,
      name: str(data.name) ?? '',
      cwd: str(data.cwd) ?? '',
      status: str(data.status) ?? '',
      entrypoint: str(data.entrypoint),
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
    });
  }
  return result;
}

interface PromptCache {
  mtimeMs: number;
  size: number;
  prompts: Map<string, number>;
}
const promptCaches = new Map<string, PromptCache>();

export function readLastPrompts(claudeHome: string): Map<string, number> {
  const file = path.join(claudeHome, 'history.jsonl');
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    promptCaches.delete(file);
    return new Map();
  }
  const cached = promptCaches.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return new Map(cached.prompts);
  }
  const prompts = new Map<string, number>();
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return new Map();
  }
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue;
    let entry: unknown;
    try {
      entry = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isObject(entry)) continue;
    const { sessionId, timestamp } = entry;
    if (typeof sessionId !== 'string' || typeof timestamp !== 'number') continue;
    if (timestamp > (prompts.get(sessionId) ?? -Infinity)) prompts.set(sessionId, timestamp);
  }
  promptCaches.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, prompts });
  return new Map(prompts);
}

export interface AgentRecord {
  agentId: string;
  agentType: string;
  description: string | null;
  finished: boolean | null;
  summary: TranscriptSummary;
}

export interface SessionTranscript {
  sessionId: string;
  summary: TranscriptSummary;
  agents: AgentRecord[];
}

const SESSION_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const AGENT_FILE = /^agent-(.+)\.jsonl$/;

export class TranscriptIndex {
  private followers = new Map<string, TranscriptFollower>();

  constructor(private readonly claudeHome: string) {}

  scan(sinceMs: number): SessionTranscript[] {
    const seen = new Set<string>();
    const result: SessionTranscript[] = [];
    const projectsDir = path.join(this.claudeHome, 'projects');
    for (const project of listDir(projectsDir)) {
      const projectDir = path.join(projectsDir, project);
      for (const file of listDir(projectDir)) {
        const match = SESSION_FILE.exec(file);
        if (!match) continue;
        const sessionId = match[1];
        const full = path.join(projectDir, file);
        try {
          const stat = fs.statSync(full);
          if (!stat.isFile() || stat.mtimeMs < sinceMs) continue;
          seen.add(full);
          const summary = this.follow(full).update();
          const agents = this.scanAgents(path.join(projectDir, sessionId, 'subagents'), seen);
          result.push({ sessionId, summary, agents });
        } catch {
          seen.delete(full);
        }
      }
    }
    for (const key of [...this.followers.keys()]) {
      if (!seen.has(key)) this.followers.delete(key);
    }
    return result;
  }

  private follow(file: string): TranscriptFollower {
    let follower = this.followers.get(file);
    if (!follower) {
      follower = new TranscriptFollower(file);
      this.followers.set(file, follower);
    }
    return follower;
  }

  private scanAgents(dir: string, seen: Set<string>): AgentRecord[] {
    const agents: AgentRecord[] = [];
    for (const file of listDir(dir)) {
      const match = AGENT_FILE.exec(file);
      if (!match) continue;
      const agentId = match[1];
      const full = path.join(dir, file);
      try {
        const meta = this.readMeta(path.join(dir, `agent-${agentId}.meta.json`));
        seen.add(full);
        const summary = this.follow(full).update();
        agents.push({
          agentId,
          agentType: str(meta.agentType) ?? 'agent',
          description: str(meta.description),
          finished: typeof meta.finished === 'boolean' ? meta.finished : null,
          summary,
        });
      } catch {
        seen.delete(full);
        this.followers.delete(full);
      }
    }
    return agents;
  }

  /** A missing meta file means defaults; an unreadable or unparsable one throws. */
  private readMeta(file: string): Json {
    if (!fs.existsSync(file)) return {};
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isObject(parsed)) throw new Error('meta is not an object');
    return parsed;
  }
}

export type OneShotState = 'running' | 'finished' | 'failed';

export interface OneShotRecord {
  sessionId: string;
  directory: string;
  startedAt: number;
  state: OneShotState;
}

function readClean(file: string): string | null {
  try {
    return cleanText(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Records started before sinceMs are skipped before their .pid/.exit files are read. */
export function readOneShots(runsDir: string, isAlive: IsAlive, sinceMs = -Infinity): OneShotRecord[] {
  const result: OneShotRecord[] = [];
  for (const file of listDir(runsDir)) {
    if (!file.endsWith('.run.json')) continue;
    const stem = file.slice(0, -'.run.json'.length);
    const data = readJson(path.join(runsDir, file));
    if (data === null) continue;
    const sessionId = str(data.sessionId);
    const directory = str(data.directory);
    if (sessionId === null || directory === null || typeof data.startedAt !== 'number') continue;
    if (data.startedAt < sinceMs) continue;
    const exit = readClean(path.join(runsDir, `${stem}.exit`));
    let state: OneShotState;
    if (exit !== null) {
      state = exit === '0' ? 'finished' : 'failed';
    } else {
      const pid = Number(readClean(path.join(runsDir, `${stem}.pid`)));
      state = Number.isInteger(pid) && pid > 0 && isAlive(pid) ? 'running' : 'failed';
    }
    result.push({ sessionId, directory, startedAt: data.startedAt, state });
  }
  return result;
}
