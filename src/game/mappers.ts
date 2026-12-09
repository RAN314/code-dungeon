import type { CmdKind, GameEvent } from './types';
import { commandWrites, moduleFromPath, projectName } from './dungeon';

export interface HookRecord {
  v?: number;
  source?: string;
  event?: string;
  cwd?: string;
  sessionId?: string;
  category?: string;
  module?: string;
  project?: string;
  command?: string;
  writes?: boolean;
  toolName?: string;
  file?: string;
  promptLength?: number;
  prompt?: string;
  sparse?: boolean;
  cmdKind?: string;
  lines?: number;
  fileName?: string;
  exitCode?: number;
  durationMs?: number;
}

const CMD_KINDS: CmdKind[] = ['test', 'build', 'lint', 'install', 'git', 'run', 'other'];

function cmdKindOf(value: string | undefined): CmdKind | undefined {
  return CMD_KINDS.find((kind) => kind === value);
}

export function pathsRelated(workspace: string | undefined, cwd: string | undefined): boolean {
  if (!workspace || !cwd) return true;
  const a = normalize(workspace);
  const b = normalize(cwd);
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function normalize(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function toolCategory(name: string | undefined): 'read' | 'edit' | 'bash' | 'other' {
  const value = (name ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (['read', 'glob', 'grep', 'ls', 'notebookread'].includes(value)) return 'read';
  if (['edit', 'multiedit', 'write', 'notebookedit'].includes(value)) return 'edit';
  if (value === 'bash' || value === 'shell' || value === 'powershell') return 'bash';
  return 'other';
}

export function mapHookRecord(record: HookRecord, workspace?: string): GameEvent | null {
  if (!record || typeof record !== 'object') return null;
  if (!pathsRelated(workspace, record.cwd)) return null;
  const source = record.source === 'codex' || record.source === 'codex-notify' ? 'codex' : 'claude';
  const event = record.event ?? '';
  const sessionId = record.sessionId;
  const moduleName = record.module || moduleFromPath(record.file);
  switch (event) {
    case 'UserPromptSubmit':
      return { kind: 'prompt', source, sessionId, length: lengthOnly(record) };
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const named = record.toolName ? toolCategory(record.toolName) : 'other';
      const category = named !== 'other'
        ? named
        : record.category === 'read' || record.category === 'edit' || record.category === 'bash'
          ? record.category
          : toolCategory(record.toolName);
      const writes = record.writes === true || (category === 'bash' && commandWrites(record.command));
      return {
        kind: 'tool',
        source,
        sessionId,
        category,
        module: moduleName || undefined,
        project: record.project || projectName(record.cwd) || undefined,
        writes: writes || undefined,
        cmdKind: category === 'bash' ? cmdKindOf(record.cmdKind) ?? 'other' : undefined,
        lines: typeof record.lines === 'number' ? record.lines : undefined,
        fileName: typeof record.fileName === 'string' ? record.fileName : undefined,
        failed: event === 'PostToolUseFailure' || undefined,
        exitCode: record.exitCode,
        durationMs: record.durationMs,
      };
    }
    case 'PermissionRequest':
      return { kind: 'permission', source, sessionId, toolName: record.toolName };
    case 'SubagentStop':
      return { kind: 'ally', source, sessionId };
    case 'Stop':
      return { kind: 'stop', source, sessionId };
    case 'agent-turn-complete':
      return { kind: 'stop', source: 'codex', sessionId, sparse: true };
    case 'SessionStart':
      return { kind: 'session-start', source, sessionId };
    case 'SessionEnd':
      return { kind: 'session-end', source, sessionId };
    default:
      return null;
  }
}

function lengthOnly(record: HookRecord): number {
  if (typeof record.promptLength === 'number' && Number.isFinite(record.promptLength)) return Math.max(0, Math.floor(record.promptLength));
  if (typeof record.prompt === 'string') return record.prompt.length;
  return 0;
}

export interface RolloutParse {
  cwd?: string;
  event?: GameEvent;
}

export function mapRolloutLine(line: string): RolloutParse {
  const trimmed = line.trim();
  if (!trimmed) return {};
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return {};
  }
  if (!obj || typeof obj !== 'object') return {};
  const envelope = obj as { type?: string; payload?: Record<string, unknown> };
  const payload = envelope.payload ?? {};
  if (envelope.type === 'session_meta' || envelope.type === 'turn_context') {
    return { cwd: typeof payload.cwd === 'string' ? payload.cwd : undefined };
  }
  if (envelope.type === 'event_msg') {
    const kind = String(payload.type ?? '');
    if (kind === 'user_message' && typeof payload.message === 'string') {
      return { event: { kind: 'prompt', source: 'codex', length: payload.message.length } };
    }
    if (kind === 'task_complete') return { event: { kind: 'stop', source: 'codex', sparse: true } };
    if (kind === 'patch_apply_end') {
      const changes = payload.changes;
      const file = changes && typeof changes === 'object' ? Object.keys(changes as object)[0] : undefined;
      return { event: { kind: 'tool', source: 'codex', category: 'edit', module: moduleFromPath(file) || undefined } };
    }
    return {};
  }
  if (envelope.type === 'response_item') {
    const kind = String(payload.type ?? '');
    if (kind === 'function_call' || kind === 'custom_tool_call' || kind === 'local_shell_call') {
      const name = String(payload.name ?? kind);
      return { event: { kind: 'tool', source: 'codex', category: toolCategory(name) } };
    }
  }
  return {};
}

export function dedupeKey(event: GameEvent): string {
  switch (event.kind) {
    case 'prompt':
      return `prompt|${event.source}|${event.sessionId ?? ''}|${event.length}`;
    case 'tool':
      return `tool|${event.source}|${event.category}|${event.module ?? ''}`;
    case 'stop':
      return `stop|${event.source}|${event.sessionId ?? ''}`;
    case 'permission':
      return `permission|${event.source}|${event.sessionId ?? ''}`;
    case 'session-start':
    case 'session-end':
      return `${event.kind}|${event.source}|${event.sessionId ?? ''}`;
    default:
      return event.kind;
  }
}
