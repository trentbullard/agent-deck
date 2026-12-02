export type SessionStatus = 'working' | 'waiting' | 'ended' | 'oneshot-running'
  | 'oneshot-finished' | 'oneshot-failed' | 'running-other';
export type AgentStatus = 'working' | 'done' | 'stopped';
export interface AgentRow { id: string; type: string; description: string; status: AgentStatus;
  lastAction: string | null; lastActivityAt: number; }
export interface SessionCard { id: string; name: string; title: string | null; folder: string;
  directory: string | null;
  status: SessionStatus; rawStatus: string | null; entrypoint: string | null;
  lastPromptAt: number | null; lastActivityAt: number; workingAgents: number; agents: AgentRow[]; }
export interface Board { generatedAt: number; sessions: SessionCard[]; }
