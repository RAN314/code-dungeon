#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const eventsFile = process.env.CODE_DUNGEON_EVENTS || path.join(os.homedir(), '.code-dungeon', 'events.jsonl');

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function jsonArg() {
  for (let i = process.argv.length - 1; i >= 2; i--) {
    const value = process.argv[i];
    if (typeof value === 'string' && value.startsWith('{')) return value;
  }
  return undefined;
}

function category(name) {
  const value = String(name || '').toLowerCase().replace(/[^a-z]/g, '');
  if (value === 'read' || value === 'glob' || value === 'grep' || value === 'ls' || value === 'notebookread') return 'read';
  if (value === 'edit' || value === 'multiedit' || value === 'write' || value === 'notebookedit') return 'edit';
  if (value === 'bash' || value === 'shell' || value === 'powershell') return 'bash';
  return 'other';
}

function commandWrites(command) {
  if (!command) return false;
  // 重定向到 /dev/null 或另一个文件描述符（2>&1）不是写文件
  command = command.replace(/\d*>{1,2}\s*(\/dev\/null|&\d)/g, ' ');
  if (/\bsed\b/.test(command) && /(^|\s)-i(\s|$)|--in-place/.test(command)) return true;
  if (/\btee(\s|$)/.test(command)) return true;
  if (/\b(mv|cp)(\s|$)/.test(command)) return true;
  if (/(?:^|[^\d&])>{1,2}\s*[^\s&]/.test(command)) return true;
  if (/\d>{1,2}\s*[^\s&]/.test(command)) return true;
  return false;
}

function moduleOf(file, cwd) {
  if (!file || typeof file !== 'string') return undefined;
  let text = file.replace(/\\/g, '/');
  const root = typeof cwd === 'string' ? cwd.replace(/\\/g, '/').replace(/\/+$/, '') : '';
  if (root && (text === root || text.startsWith(root + '/'))) text = text.slice(root.length + 1);
  const absolute = text.startsWith('/');
  const parts = text.replace(/^\.\//, '').replace(/^\/+/, '').split('/').filter(Boolean);
  if (!parts.length) return undefined;
  const last = parts[parts.length - 1];
  const dirs = last.includes('.') ? parts.slice(0, -1) : parts;
  if (!dirs.length) return '.';
  return (absolute ? dirs.slice(-2) : dirs.slice(0, 2)).join('/');
}

function fileOf(input) {
  if (!input || typeof input !== 'object') return undefined;
  return input.file_path || input.path || input.filePath || input.notebook_path;
}

function projectOf(cwd) {
  if (!cwd || typeof cwd !== 'string') return undefined;
  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean);
  const name = parts[parts.length - 1];
  if (!name || name === '.' || name === '..') return undefined;
  return name.slice(0, 32);
}

// 只由路径常用字符组成的片段才当路径；带 ^ $ * [ ] 之类的是正则或 shell 表达式，比如 sed 's/^ *//'
const PATH_TOKEN = /^[\p{L}\p{N}_.\-/~@+]+$/u;

function pathExists(token, cwd) {
  try {
    const expanded = token.startsWith('~') ? path.join(os.homedir(), token.slice(1)) : token;
    const root = path.resolve(typeof cwd === 'string' ? cwd : process.cwd());
    const full = path.resolve(root, expanded);
    // 工作目录外的不算，/dev/null、/tmp 之类的系统路径就排除了
    if (full !== root && !full.startsWith(root + path.sep)) return false;
    if (fs.existsSync(full)) return true;
    return /\.[a-z0-9]{1,6}$/i.test(token) && fs.existsSync(path.dirname(full));
  } catch (_) {
    return false;
  }
}

function commandModule(input, cwd) {
  const command = input && typeof input.command === 'string' ? input.command : '';
  if (!command) return undefined;
  const tokens = command.split(/[\s"'`;|&<>()]+/).slice(0, 48);
  for (const token of tokens) {
    if (!token || token.startsWith('-') || token.includes('://') || token.length > 180 || /^s\/.+\//.test(token)) continue;
    if (!PATH_TOKEN.test(token)) continue;
    if (!token.includes('/') && !/\.[a-z0-9]{1,6}$/i.test(token)) continue;
    // 只认工作目录里真实存在的路径（新建的文件看它的目录），分支名 origin/dev、远端地址、系统路径之类的就排除了
    if (!pathExists(token, cwd)) continue;
    const mod = moduleOf(token.replace(/^~\/?/, ''), cwd);
    if (mod && mod !== '.') return mod;
  }
  return undefined;
}

// 命令类型只在本地判断，记录里只留类别，不留命令本身。
function commandKind(command) {
  if (!command) return undefined;
  const text = command.toLowerCase();
  if (/\b(pytest|jest|vitest|mocha|ctest|rspec|phpunit)\b|\b(npm|pnpm|yarn|bun) (run )?test\b|\b(cargo|go|colcon|dotnet|mvn|gradle) test\b|\bmake (test|check)\b|node --test|unittest/.test(text)) return 'test';
  if (/\b(eslint|ruff|flake8|pylint|mypy|prettier|black|clippy|shellcheck|stylelint)\b|\b(npm|pnpm|yarn) (run )?lint\b|ament_(flake8|pep257|lint)/.test(text)) return 'lint';
  if (/\b(npm|pnpm|yarn|bun) (i|install|add|ci)\b|\bpip3? install\b|\b(apt|apt-get|brew) install\b|\bcargo add\b|\brosdep install\b|\buv (add|sync|pip)\b|\bpoetry (add|install)\b/.test(text)) return 'install';
  if (/\b(tsc|esbuild|webpack|vite build|rollup|gcc|g\+\+|clang|javac|cmake)\b|\b(npm|pnpm|yarn|bun) (run )?(build|package|compile)\b|\b(cargo|go|colcon|dotnet|mvn|gradle) build\b|(^|[;&|]\s*)make(\s|$)|\bcatkin_make\b/.test(text)) return 'build';
  if (/(^|[;&|]\s*)git\s/.test(text)) return 'git';
  if (/\b(node|python3?|ruby|deno|bun|ros2 (run|launch)|cargo run|go run|npm start|npm run)\b/.test(text)) return 'run';
  return 'other';
}

// 改动行数：Edit/MultiEdit 用结构化补丁的新增行数，Write 用内容行数。
function changedLines(raw) {
  const response = raw.tool_response;
  if (response && Array.isArray(response.structuredPatch)) {
    return response.structuredPatch.reduce((sum, hunk) => sum + Math.max(Number(hunk.newLines) || 0, Number(hunk.oldLines) || 0), 0);
  }
  const input = raw.tool_input;
  if (input && typeof input.content === 'string') return input.content.split('\n').length;
  if (input && typeof input.new_string === 'string') return input.new_string.split('\n').length;
  return undefined;
}

function exitCodeOf(error) {
  const match = typeof error === 'string' ? /^Exit code (\d+)/.exec(error) : null;
  return match ? Number(match[1]) : undefined;
}

function recordFrom(raw, source) {
  if (!raw || typeof raw !== 'object') return null;
  const src = source === 'codex' || source === 'codex-notify' ? 'codex' : 'claude';
  if (raw.type === 'agent-turn-complete' || raw['thread-id']) {
    const messages = Array.isArray(raw['input-messages']) ? raw['input-messages'] : [];
    const length = messages.reduce((sum, item) => sum + String(item || '').length, 0);
    return {
      v: 1,
      source: 'codex',
      ts: Date.now(),
      event: 'agent-turn-complete',
      cwd: raw.cwd,
      sessionId: raw['thread-id'],
      promptLength: length,
    };
  }
  const event = raw.hook_event_name || raw.type;
  if (!event) return null;
  const promptLength = typeof raw.prompt === 'string' ? raw.prompt.length : 0;
  const toolName = raw.tool_name || raw.toolName;
  const toolCategory = category(toolName);
  const command = raw.tool_input && typeof raw.tool_input.command === 'string' ? raw.tool_input.command : '';
  const fromFile = moduleOf(fileOf(raw.tool_input), raw.cwd);
  const fromCommand = toolCategory === 'bash' ? commandModule(raw.tool_input, raw.cwd) : undefined;
  const writes = toolCategory === 'bash' && commandWrites(command);
  return {
    v: 1,
    source: src,
    ts: Date.now(),
    event,
    cwd: raw.cwd,
    sessionId: raw.session_id,
    toolName: typeof toolName === 'string' ? toolName : undefined,
    category: toolCategory,
    module: fromFile || fromCommand,
    project: projectOf(raw.cwd),
    writes: writes || undefined,
    promptLength,
    cmdKind: toolCategory === 'bash' ? commandKind(command) : undefined,
    lines: toolCategory === 'edit' ? changedLines(raw) : undefined,
    // 只留文件名，用于委托明细里的「改了哪个文件」
    fileName: toolCategory === 'edit' && typeof fileOf(raw.tool_input) === 'string' ? path.basename(fileOf(raw.tool_input)) : undefined,
    exitCode: event === 'PostToolUseFailure' ? exitCodeOf(raw.error) : undefined,
    interrupted: raw.is_interrupt === true || undefined,
    durationMs: typeof raw.duration_ms === 'number' ? raw.duration_ms : undefined,
  };
}

function append(record) {
  fs.mkdirSync(path.dirname(eventsFile), { recursive: true });
  fs.appendFileSync(eventsFile, JSON.stringify(record) + '\n');
}

// 探针：事件目录下存在 probe 文件时，把 payload 的结构写进 probe.jsonl。
// 只记键名、类型、字符串长度和数字/布尔值，字符串内容一律不记（下列枚举字段除外）。
const probeFlag = path.join(path.dirname(eventsFile), 'probe');
const probeFile = path.join(path.dirname(eventsFile), 'probe.jsonl');
const ENUM_KEYS = new Set(['hook_event_name', 'tool_name', 'permission_mode', 'source', 'reason', 'trigger', 'agent_type', 'subagent_type', 'notification_type', 'type', 'model']);

function shape(value, key, depth) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (ENUM_KEYS.has(key)) return value.slice(0, 40);
    const exit = /^Exit code (\d+)/.exec(value);
    return exit ? `str:${value.length} exit:${exit[1]}` : `str:${value.length}`;
  }
  if (Array.isArray(value)) return { array: value.length, item: value.length ? shape(value[0], key, depth + 1) : null };
  if (typeof value === 'object') {
    if (depth >= 4) return 'obj';
    const out = {};
    for (const k of Object.keys(value).slice(0, 30)) out[k] = shape(value[k], k, depth + 1);
    return out;
  }
  return typeof value;
}

function probe(raw) {
  if (!fs.existsSync(probeFlag)) return;
  fs.appendFileSync(probeFile, JSON.stringify({ ts: Date.now(), shape: shape(raw, '', 0) }) + '\n');
}

const source = argValue('--source') || 'claude';

function handle(raw) {
  try {
    probe(raw);
  } catch (_) {
    /* passive */
  }
  const record = recordFrom(raw, source);
  if (record) append(record);
}

function done() {
  process.exit(0);
}

const inline = jsonArg();
if (inline) {
  try {
    handle(JSON.parse(inline));
  } catch (_) {
    /* passive */
  }
  done();
} else {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    data += chunk;
  });
  process.stdin.on('end', () => {
    try {
      if (data.trim()) handle(JSON.parse(data));
    } catch (_) {
      /* passive */
    }
    done();
  });
}
