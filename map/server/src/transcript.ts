import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { describeToolUse, MAX_ACTION_LENGTH } from './last-action';

export interface TranscriptSummary {
  cwd: string | null;
  entrypoint: string | null;
  aiTitle: string | null;
  lastAction: string | null;
  lastActivityAt: number;
}

const CHUNK_SIZE = 64 * 1024;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstLine(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== '') return trimmed.slice(0, MAX_ACTION_LENGTH);
  }
  return null;
}

function actionFromContent(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const blocks = content.filter(isObject);
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (block.type === 'tool_use' && typeof block.name === 'string') {
      return describeToolUse(block.name, isObject(block.input) ? block.input : {});
    }
  }
  const last = blocks.filter((b) => b.type !== 'thinking').pop();
  if (last !== undefined && last.type === 'text' && typeof last.text === 'string') {
    return firstLine(last.text);
  }
  return null;
}

export class TranscriptFollower {
  private offset = 0;
  private carry = '';
  private decoder = new StringDecoder('utf8');
  private cwd: string | null = null;
  private entrypoint: string | null = null;
  private aiTitle: string | null = null;
  private lastAction: string | null = null;

  constructor(private readonly filePath: string) {}

  update(): TranscriptSummary {
    const stat = fs.statSync(this.filePath);
    if (stat.size < this.offset) this.reset();
    if (stat.size > this.offset) this.readNew(stat.size);
    return {
      cwd: this.cwd,
      entrypoint: this.entrypoint,
      aiTitle: this.aiTitle,
      lastAction: this.lastAction,
      lastActivityAt: stat.mtimeMs,
    };
  }

  private reset(): void {
    this.offset = 0;
    this.carry = '';
    this.decoder = new StringDecoder('utf8');
    this.cwd = null;
    this.entrypoint = null;
    this.aiTitle = null;
    this.lastAction = null;
  }

  private readNew(size: number): void {
    const fd = fs.openSync(this.filePath, 'r');
    try {
      const buffer = Buffer.alloc(CHUNK_SIZE);
      while (this.offset < size) {
        const want = Math.min(CHUNK_SIZE, size - this.offset);
        const got = fs.readSync(fd, buffer, 0, want, this.offset);
        if (got <= 0) break;
        this.offset += got;
        this.consume(this.decoder.write(buffer.subarray(0, got)));
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  private consume(text: string): void {
    const parts = (this.carry + text).split('\n');
    this.carry = parts.pop() ?? '';
    for (const line of parts) this.handleLine(line);
  }

  private handleLine(line: string): void {
    if (line.trim() === '') return;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObject(record)) return;
    if (this.cwd === null && typeof record.cwd === 'string' && record.cwd !== '') {
      this.cwd = record.cwd;
    }
    if (
      this.entrypoint === null &&
      typeof record.entrypoint === 'string' &&
      record.entrypoint !== ''
    ) {
      this.entrypoint = record.entrypoint;
    }
    if (record.type === 'ai-title' && typeof record.aiTitle === 'string') {
      this.aiTitle = record.aiTitle;
    } else if (record.type === 'assistant' && isObject(record.message)) {
      const action = actionFromContent(record.message.content);
      if (action !== null) this.lastAction = action;
    }
  }
}
