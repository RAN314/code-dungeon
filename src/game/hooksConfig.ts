export const HOOK_MARKER = '--code-dungeon';

export interface HookHandler {
  type: string;
  command?: string;
  args?: string[];
  timeout?: number;
  async?: boolean;
  [key: string]: unknown;
}

export interface MatcherGroup {
  matcher?: string;
  hooks: HookHandler[];
  [key: string]: unknown;
}

export type HooksFile = {
  hooks?: Record<string, MatcherGroup[]>;
  [key: string]: unknown;
};

export function isOurHandler(handler: HookHandler): boolean {
  const blob = `${handler.command ?? ''} ${(handler.args ?? []).join(' ')}`;
  return blob.includes(HOOK_MARKER);
}

export function claudeHandler(scriptPath: string): HookHandler {
  return {
    type: 'command',
    command: 'node',
    args: [scriptPath, '--source', 'claude', HOOK_MARKER],
    timeout: 10,
    async: true,
  };
}

export function codexCommand(scriptPath: string): string {
  const quoted = scriptPath.includes(' ') ? `"${scriptPath}"` : scriptPath;
  return `node ${quoted} --source codex ${HOOK_MARKER}`;
}

export function mergeHookFile(settings: HooksFile, events: { name: string; matcher?: string; handler: HookHandler }[]): HooksFile {
  const next: HooksFile = { ...settings, hooks: { ...(settings.hooks ?? {}) } };
  for (const event of events) {
    const groups = (next.hooks?.[event.name] ?? []).map((group) => ({
      ...group,
      hooks: (group.hooks ?? []).filter((handler) => !isOurHandler(handler)),
    }));
    const kept = groups.filter((group) => (group.hooks ?? []).length > 0);
    const ours: MatcherGroup = event.matcher ? { matcher: event.matcher, hooks: [event.handler] } : { hooks: [event.handler] };
    next.hooks![event.name] = [...kept, ours];
  }
  return next;
}

// 去掉 Code Dungeon 自己的钩子，别人的钩子原样保留；空掉的分组和事件一并删除
export function removeOurHooks(settings: HooksFile): HooksFile {
  const hooks: Record<string, MatcherGroup[]> = {};
  for (const [name, groups] of Object.entries(settings.hooks ?? {})) {
    const kept = groups
      .map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((handler) => !isOurHandler(handler)) }))
      .filter((group) => group.hooks.length > 0);
    if (kept.length) hooks[name] = kept;
  }
  const next: HooksFile = { ...settings, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  return next;
}

export function hasOurHooks(settings: HooksFile): boolean {
  return Object.values(settings.hooks ?? {}).some((groups) => groups.some((group) => (group.hooks ?? []).some(isOurHandler)));
}

export function claudeEvents(scriptPath: string): { name: string; matcher?: string; handler: HookHandler }[] {
  const handler = claudeHandler(scriptPath);
  return [
    { name: 'SessionStart', matcher: 'startup|resume', handler },
    { name: 'SessionEnd', handler },
    { name: 'UserPromptSubmit', handler },
    { name: 'PostToolUse', matcher: '.*', handler },
    { name: 'PostToolUseFailure', matcher: '.*', handler },
    { name: 'PermissionRequest', handler },
    { name: 'SubagentStart', handler },
    { name: 'SubagentStop', handler },
    { name: 'PreCompact', handler },
    { name: 'Stop', handler },
    { name: 'StopFailure', handler },
  ];
}

export function codexEvents(scriptPath: string): { name: string; matcher?: string; handler: HookHandler }[] {
  const handler: HookHandler = {
    type: 'command',
    command: codexCommand(scriptPath),
    timeout: 10,
    async: true,
  };
  return [
    { name: 'SessionStart', matcher: 'startup|resume', handler },
    { name: 'SessionEnd', handler },
    { name: 'UserPromptSubmit', handler },
    { name: 'PostToolUse', matcher: '.*', handler },
    { name: 'PermissionRequest', handler },
    { name: 'Stop', handler },
  ];
}

const BEGIN = '# code-dungeon:begin';
const END = '# code-dungeon:end';

export function mergeCodexNotify(toml: string, scriptPath: string): { text: string; replacedExisting: boolean; skippedForeign: boolean } {
  const line = `notify = ["node", ${tomlString(scriptPath)}, "--source", "codex-notify", "${HOOK_MARKER}"]`;
  const block = `${BEGIN}\n${line}\n${END}`;
  if (toml.includes(BEGIN) && toml.includes(END)) {
    const replaced = toml.replace(new RegExp(`${BEGIN}[\\s\\S]*?${END}`), block);
    return { text: replaced, replacedExisting: true, skippedForeign: false };
  }
  const foreign = toml.split('\n').some((row) => /^\s*notify\s*=/.test(row) && !row.includes(HOOK_MARKER));
  if (foreign) return { text: toml, replacedExisting: false, skippedForeign: true };
  const suffix = toml.trim().length ? `${toml.replace(/\s*$/, '')}\n\n${block}\n` : `${block}\n`;
  return { text: suffix, replacedExisting: false, skippedForeign: false };
}

function tomlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
