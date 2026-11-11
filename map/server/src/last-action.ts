export const MAX_ACTION_LENGTH = 200;

const PATH_TOOLS = new Set(['Read', 'Edit', 'Write', 'NotebookEdit', 'MultiEdit']);

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_ACTION_LENGTH ? `${flat.slice(0, MAX_ACTION_LENGTH - 1)}…` : flat;
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function describeToolUse(name: string, input: Record<string, unknown>): string {
  if (name === 'Bash') {
    const command = str(input.command);
    if (command !== null) return oneLine(`$ ${command}`);
  }
  if (PATH_TOOLS.has(name)) {
    const path = str(input.file_path) ?? str(input.notebook_path);
    if (path !== null) return oneLine(`${name} ${path}`);
  }
  if (name === 'Grep' || name === 'Glob') {
    const pattern = str(input.pattern);
    if (pattern !== null) return oneLine(`${name} ${pattern}`);
  }
  if (name === 'WebFetch') {
    const url = str(input.url);
    if (url !== null) return oneLine(`${name} ${url}`);
  }
  const first = Object.values(input).find((v): v is string => typeof v === 'string');
  return oneLine(first === undefined ? name : `${name} ${first}`);
}
