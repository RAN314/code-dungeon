import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test from 'node:test';

// 钩子只认真实存在的路径，所以准备一个带目录的假项目
const WORK = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cd-work-')), 'code-dungeon');
for (const dir of ['src/api', 'src/game', 'src/docs', 'src/auth']) fs.mkdirSync(path.join(WORK, dir), { recursive: true });

test('hook script records length only and prints nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-'));
  const file = path.join(dir, 'events.jsonl');
  const script = path.join(process.cwd(), 'hooks', 'code-dungeon-hook.js');
  const input = JSON.stringify({
    hook_event_name: 'UserPromptSubmit',
    prompt: '请重构登录模块并且不要把这句话写进日志',
    session_id: 'sess',
    cwd: '/work',
    tool_name: 'Edit',
    tool_input: { file_path: 'src/auth/login.ts', content: 'SECRET' },
  });
  const result = spawnSync(process.execPath, [script, '--source', 'claude', '--code-dungeon'], {
    input,
    encoding: 'utf8',
    env: { ...process.env, CODE_DUNGEON_EVENTS: file },
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  const line = fs.readFileSync(file, 'utf8');
  assert.match(line, /"promptLength":/);
  assert.equal(line.includes('请重构'), false);
  assert.equal(line.includes('SECRET'), false);
  assert.match(line, /src\/auth/);
});

test('hook keeps a bash path and the project, and drops the command', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-bash-'));
  const file = path.join(dir, 'events.jsonl');
  const script = path.join(process.cwd(), 'hooks', 'code-dungeon-hook.js');
  const input = JSON.stringify({
    hook_event_name: 'PostToolUse',
    session_id: 'sess',
    cwd: WORK,
    tool_name: 'Bash',
    tool_input: { command: 'npm test src/api/test_auth.py && echo SECRET_CMD' },
  });
  const result = spawnSync(process.execPath, [script, '--source', 'claude', '--code-dungeon'], {
    input,
    encoding: 'utf8',
    env: { ...process.env, CODE_DUNGEON_EVENTS: file },
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  const line = fs.readFileSync(file, 'utf8');
  assert.match(line, /src\/api/);
  assert.match(line, /"project":"code-dungeon"/);
  assert.equal(line.includes('SECRET_CMD'), false);
  assert.equal(line.includes('npm test'), false);
});

test('hook classifies real Edit, Write, and Read payloads and a writing shell', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-tools-'));
  const file = path.join(dir, 'events.jsonl');
  const script = path.join(process.cwd(), 'hooks', 'code-dungeon-hook.js');
  const payloads = [
    {
      hook_event_name: 'PostToolUse',
      session_id: 'sess',
      cwd: WORK,
      tool_name: 'Edit',
      tool_input: { file_path: '/work/code-dungeon/src/auth/login.ts', old_string: 'SECRET_OLD', new_string: 'SECRET_NEW' },
      tool_response: { filePath: '/work/code-dungeon/src/auth/login.ts', success: true },
    },
    {
      hook_event_name: 'PostToolUse',
      session_id: 'sess',
      cwd: WORK,
      tool_name: 'Write',
      tool_input: { file_path: 'src/api/handler.ts', content: 'SECRET_BODY' },
    },
    {
      hook_event_name: 'PreToolUse',
      session_id: 'sess',
      cwd: WORK,
      tool_name: 'Read',
      tool_input: { file_path: 'src/db/query.ts' },
    },
    {
      hook_event_name: 'PostToolUse',
      session_id: 'sess',
      cwd: WORK,
      tool_name: 'Bash',
      tool_input: { command: "sed -i 's/a/b/' src/game/hero.ts" },
    },
  ];
  for (const payload of payloads) {
    const result = spawnSync(process.execPath, [script, '--source', 'claude', '--code-dungeon'], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      env: { ...process.env, CODE_DUNGEON_EVENTS: file },
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  }
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { category?: string; module?: string; writes?: boolean; toolName?: string });
  assert.equal(lines[0].toolName, 'Edit');
  assert.equal(lines[0].category, 'edit');
  assert.equal(lines[0].module, 'src/auth');
  assert.equal(lines[1].category, 'edit');
  assert.equal(lines[1].module, 'src/api');
  assert.equal(lines[2].category, 'read');
  assert.equal(lines[2].module, 'src/db');
  assert.equal(lines[3].category, 'bash');
  assert.equal(lines[3].writes, true);
  assert.equal(lines[3].module, 'src/game');
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes('SECRET_OLD'), false);
  assert.equal(raw.includes('SECRET_NEW'), false);
  assert.equal(raw.includes('SECRET_BODY'), false);
  assert.equal(raw.includes('sed -i'), false);
});

test('probe records the payload shape without string content', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-probe-'));
  const file = path.join(dir, 'events.jsonl');
  const script = path.join(process.cwd(), 'hooks', 'code-dungeon-hook.js');
  const input = JSON.stringify({
    hook_event_name: 'PostToolUseFailure',
    session_id: 'sess',
    cwd: '/work',
    tool_name: 'Bash',
    tool_input: { command: 'npm test SECRET_CMD' },
    error: 'Exit code 1\nSECRET_OUTPUT',
    is_interrupt: false,
  });
  const run = () => spawnSync(process.execPath, [script, '--source', 'claude', '--code-dungeon'], {
    input,
    encoding: 'utf8',
    env: { ...process.env, CODE_DUNGEON_EVENTS: file },
  });
  run();
  assert.equal(fs.existsSync(path.join(dir, 'probe.jsonl')), false);
  fs.writeFileSync(path.join(dir, 'probe'), '');
  const result = run();
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  const line = fs.readFileSync(path.join(dir, 'probe.jsonl'), 'utf8');
  assert.match(line, /"hook_event_name":"PostToolUseFailure"/);
  assert.match(line, /"tool_name":"Bash"/);
  assert.match(line, /exit:1/);
  assert.match(line, /"is_interrupt":false/);
  assert.equal(line.includes('SECRET'), false);
  assert.equal(line.includes('/work'), false);
});

test('hook records command kind, exit code, and changed lines without content', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-kind-'));
  const file = path.join(dir, 'events.jsonl');
  const script = path.join(process.cwd(), 'hooks', 'code-dungeon-hook.js');
  const send = (payload: object) => spawnSync(process.execPath, [script, '--source', 'claude', '--code-dungeon'], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, CODE_DUNGEON_EVENTS: file },
  });
  send({ hook_event_name: 'PostToolUseFailure', session_id: 's', cwd: '/work/app', tool_name: 'Bash', tool_input: { command: 'cd /work/app && npm test -- SECRET_CMD' }, error: 'Exit code 1\nSECRET_OUT', duration_ms: 900 });
  send({ hook_event_name: 'PostToolUse', session_id: 's', cwd: '/work/app', tool_name: 'Bash', tool_input: { command: 'cargo build --release' }, tool_response: { stdout: 'SECRET_OUT' } });
  send({ hook_event_name: 'PostToolUse', session_id: 's', cwd: '/work/app', tool_name: 'Edit', tool_input: { file_path: '/work/app/src/a/b.ts', old_string: 'x', new_string: 'SECRET' }, tool_response: { structuredPatch: [{ oldLines: 3, newLines: 7 }, { oldLines: 2, newLines: 1 }] } });
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(rows[0].event, 'PostToolUseFailure');
  assert.equal(rows[0].cmdKind, 'test');
  assert.equal(rows[0].exitCode, 1);
  assert.equal(rows[0].durationMs, 900);
  assert.equal(rows[1].cmdKind, 'build');
  assert.equal(rows[2].lines, 9);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.includes('SECRET'), false);
  assert.equal(text.includes('npm test'), false);
});

test('sed fragments, branch names, and /dev/null redirects are not mistaken for paths or writes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-sed-'));
  const file = path.join(dir, 'events.jsonl');
  const script = path.join(process.cwd(), 'hooks', 'code-dungeon-hook.js');
  const send = (command: string) => spawnSync(process.execPath, [script, '--source', 'claude', '--code-dungeon'], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', cwd: WORK, tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8',
    env: { ...process.env, CODE_DUNGEON_EVENTS: file },
  });
  send("sed 's/^ *//' notes.txt | grep -E '^[a-z]+/x'");
  send("sed -e 's/^ *//' src/docs/guide.md");
  send('git log origin/tech --oneline 2>/dev/null');
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(rows[0].module, undefined);
  assert.equal(rows[1].module, 'src/docs');
  // 分支名不是目录；重定向到 /dev/null 不算写文件
  assert.equal(rows[2].module, undefined);
  assert.equal(rows[2].writes, undefined);
  assert.equal(fs.readFileSync(file, 'utf8').includes('s/^'), false);
});
