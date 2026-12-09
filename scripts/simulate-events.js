#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

function arg(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const file = arg('--file', process.env.CODE_DUNGEON_EVENTS || path.join(os.homedir(), '.code-dungeon', 'events.jsonl'));
const cwd = arg('--cwd', process.cwd());
const delay = Number(arg('--delay', '350'));
const sessionId = `sim-${Date.now().toString(36)}`;

// 一个苦战的委托（测试挂了一次再修好）加一个等你回话的短委托
const events = [
  { source: 'claude', event: 'SessionStart', cwd, sessionId },
  { source: 'claude', event: 'UserPromptSubmit', cwd, sessionId, promptLength: 86 },
  { source: 'claude', event: 'PostToolUse', cwd, sessionId, toolName: 'Read', category: 'read', module: 'src/auth' },
  { source: 'claude', event: 'PostToolUse', cwd, sessionId, toolName: 'Grep', category: 'read', module: 'src/api' },
  { source: 'claude', event: 'PostToolUse', cwd, sessionId, toolName: 'Edit', category: 'edit', module: 'src/auth', lines: 24 },
  { source: 'claude', event: 'PostToolUseFailure', cwd, sessionId, toolName: 'Bash', category: 'bash', module: 'src/auth', cmdKind: 'test', exitCode: 1 },
  { source: 'claude', event: 'PostToolUse', cwd, sessionId, toolName: 'Edit', category: 'edit', module: 'src/auth', lines: 5 },
  { source: 'claude', event: 'PostToolUse', cwd, sessionId, toolName: 'Bash', category: 'bash', module: 'src/auth', cmdKind: 'test' },
  { source: 'claude', event: 'Stop', cwd, sessionId },
  { source: 'claude', event: 'UserPromptSubmit', cwd, sessionId, promptLength: 12 },
  { source: 'claude', event: 'PermissionRequest', cwd, sessionId, toolName: 'AskUserQuestion' },
  { source: 'claude', event: 'PostToolUse', cwd, sessionId, toolName: 'Edit', category: 'edit', module: 'src/db', lines: 3 },
  { source: 'claude', event: 'Stop', cwd, sessionId },
];

fs.mkdirSync(path.dirname(file), { recursive: true });

let index = 0;
function writeNext() {
  if (index >= events.length) {
    process.stdout.write(`wrote ${events.length} events -> ${file}\n`);
    return;
  }
  const record = { v: 1, ts: Date.now(), ...events[index] };
  fs.appendFileSync(file, JSON.stringify(record) + '\n');
  index += 1;
  setTimeout(writeNext, delay);
}

writeNext();
