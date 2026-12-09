import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { emptyState, reduce } from '../game/engine';
import { buildView } from '../game/view';
import type { CmdKind, GameEvent, GameState } from '../game/types';

const port = Number(process.env.CODE_DUNGEON_PREVIEW_PORT || 47321);
const media = path.join(__dirname, '..', 'media');
// 固定种子的伪随机数，让预览每次都一样，但又有遇敌和失手
function seeded(seed: number): () => number {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

let rng = seeded(7);

function step(state: GameState, event: GameEvent): GameState {
  return reduce(state, event, rng);
}

type Step = ['read' | 'edit' | 'bash', string, { lines?: number; kind?: CmdKind; fail?: boolean; file?: string }?];

function act(state: GameState, [category, module, extra]: Step): GameState {
  return step(state, {
    kind: 'tool',
    source: 'claude',
    sessionId: 'demo',
    category,
    module,
    project: 'my-app',
    lines: extra?.lines,
    fileName: extra?.file ?? (category === 'edit' ? 'index.ts' : undefined),
    cmdKind: category === 'bash' ? extra?.kind ?? 'other' : undefined,
    failed: extra?.fail,
    exitCode: extra?.fail ? 1 : undefined,
  });
}

function quest(state: GameState, length: number, steps: Step[], stop = true): GameState {
  let next = step(state, { kind: 'prompt', source: 'claude', sessionId: 'demo', length });
  steps.forEach((item) => {
    next = act(next, item);
  });
  return stop ? step(next, { kind: 'stop', source: 'claude', sessionId: 'demo' }) : next;
}

function spread(state: GameState): GameState {
  const start = Date.now() - state.log.length * 90000;
  state.log.forEach((entry, index) => {
    entry.ts = start + index * 90000;
  });
  return state;
}

function playState(): GameState {
  rng = seeded(7);
  let state = emptyState('zh');
  state = step(state, { kind: 'create', name: '旅者', raceId: 'halfOrc', classId: 'fighter' });
  // 假装昨天干过活，第一个委托到来时会写出昨天的章节
  state.today = { date: '2026-01-05', quests: 9, campaigns: 2, slain: 3, fails: 6, lines: 520, xp: 210, hardest: { name: '测试魔像', area: 'src/auth', fails: 4 } };
  state = quest(state, 12, [['read', 'src/auth'], ['edit', 'src/auth', { lines: 3 }]]);
  state = quest(state, 160, [
    ['read', 'src/auth'], ['read', 'src/auth'], ['read', 'src/db'],
    ['edit', 'src/auth', { lines: 42, file: 'session.ts' }], ['bash', 'src/auth', { kind: 'test', fail: true }],
    ['edit', 'src/auth', { lines: 6, file: 'login.ts' }], ['bash', 'src/auth', { kind: 'test', fail: true }],
    ['edit', 'src/auth', { lines: 4 }], ['bash', 'src/auth', { kind: 'test' }],
  ]);
  state = quest(state, 60, [['read', 'src/api'], ['edit', 'src/api', { lines: 120 }], ['bash', 'src/api', { kind: 'build' }]]);
  state = step(state, { kind: 'commit', hash: 'a1b2c3d4e5', message: '修复登录超时' });
  state = quest(state, 80, [['read', 'hooks'], ['edit', 'hooks', { lines: 18 }], ['bash', 'hooks', { kind: 'lint', fail: true }]]);
  state = quest(state, 30, []);
  state = quest(state, 15, []);
  return spread(state);
}

function questState(): GameState {
  let state = playState();
  state = quest(state, 90, [['read', 'src/game'], ['read', 'src/game'], ['edit', 'src/game', { lines: 25 }], ['bash', 'src/game', { kind: 'test', fail: true }]], false);
  return state;
}

// 旧版本留下的日志：用来检查旧格式也能正确分组
function legacyState(): GameState {
  const state = playState();
  const old = [
    ['meta', 'Git 提交 5fceb3a · refactor: 更新情绪子模块 · 经验 +35'],
    ['meta', '回合结算 · 探索 · 6 步 · 探索 2 · 下楼 1 · src/core · 经验 +6'],
    ['explore', '下到地下 2 层 · 新纪录'],
    ['combat', '遇敌 史莱姆 · HP 9 · AC 8 · src/perception'],
    ['combat', '击败 史莱姆 · 经验 +12'],
    ['meta', '回合结算 · 探索 · 14 步 · 探索 7 · 遇敌 3 · 击败 3 · src/perception · 经验 +56'],
    ['combat', '遇敌 狗头人 · HP 5 · AC 12 · src/vision'],
    ['combat', '击败 狗头人 · 经验 +8'],
  ] as const;
  const start = Date.now() - 3600000;
  state.log = old.map(([kind, text], index) => ({ id: index + 1, ts: start + index * 60000, kind, text }));
  state.logSeq = old.length;
  state.lastQuest = null;
  return state;
}

const screens: Record<string, GameState> = {
  legacy: legacyState(),
  create: emptyState('zh'),
  play: playState(),
  quest: questState(),
  wait: step(questState(), { kind: 'permission', source: 'claude', sessionId: 'demo', toolName: 'AskUserQuestion' }),
};

function page(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>Code Dungeon</title>
<link rel="stylesheet" href="/webview.css" />
<style>
  body { margin: 0; background: #1e1e1e; }
  /* 模拟 VS Code Dark Modern 的主题变量；?light=1 时用 Light Modern */
  :root {
    --vscode-foreground: #cccccc; --vscode-descriptionForeground: #9d9d9d; --vscode-widget-border: #313131;
    --vscode-focusBorder: #0078d4; --vscode-charts-green: #89d185; --vscode-charts-red: #f14c4c;
    --vscode-charts-yellow: #cca700; --vscode-charts-orange: #d18616; --vscode-charts-blue: #3794ff;
    --vscode-button-background: #0078d4; --vscode-button-foreground: #ffffff; --vscode-button-hoverBackground: #026ec1;
    --vscode-input-background: #313131; --vscode-input-foreground: #cccccc; --vscode-input-border: #3c3c3c;
    --vscode-textLink-foreground: #4daafc; --vscode-font-family: system-ui, 'Noto Sans CJK SC', sans-serif;
    --vscode-font-size: 13px; --vscode-editor-font-family: 'DejaVu Sans Mono', monospace;
  }
  html.light body { background: #f8f8f8; }
  html.light {
    --vscode-foreground: #3b3b3b; --vscode-descriptionForeground: #717171; --vscode-widget-border: #e5e5e5;
    --vscode-charts-green: #388a34; --vscode-charts-red: #e51400; --vscode-charts-yellow: #bf8803;
    --vscode-charts-orange: #d18616; --vscode-charts-blue: #1a85ff; --vscode-input-background: #ffffff;
    --vscode-input-foreground: #3b3b3b; --vscode-input-border: #cecece; --vscode-textLink-foreground: #005fb8;
  }
  html.light .sidebar { background: #f8f8f8; }
  html.light .activity { background: #f8f8f8; }
  html, body { height: 100%; }
  .frame { display: flex; height: 100vh; }
  .activity { width: 48px; background: #333; padding-top: 8px; text-align: center; color: #ffb000; }
  .sidebar { flex: 1; min-width: 0; background: #181818; display: flex; flex-direction: column; min-height: 0; }
  .title { height: 35px; line-height: 35px; padding: 0 12px; font: 11px sans-serif; letter-spacing: 0.08em; color: #bbb; text-transform: uppercase; flex: 0 0 auto; }
  #app { flex: 1; min-height: 0; }
</style>
</head>
<body>
<div class="frame">
  <div class="activity">⚔</div>
  <div class="sidebar">
    <div class="title">地城</div>
    <div id="app"></div>
  </div>
</div>
<script>window.codeDungeonPost = () => {}; if (new URLSearchParams(location.search).get('light')) document.documentElement.classList.add('light'); const w = new URLSearchParams(location.search).get('w'); if (w) document.querySelector('.frame').style.width = (Number(w) + 48) + 'px';</script>
<script src="/webview.js"></script>
<script>
fetch('/api/state' + location.search).then((r) => r.json()).then((body) => window.codeDungeonRender(body.vm));
</script>
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  if (url.pathname === '/webview.css' || url.pathname === '/webview.js') {
    const file = path.join(media, url.pathname.slice(1));
    res.setHeader('content-type', url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
    res.end(fs.readFileSync(file));
    return;
  }
  if (url.pathname === '/api/state') {
    const screen = url.searchParams.get('screen') ?? 'create';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ vm: buildView(screens[screen] ?? screens.create) }));
    return;
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(page());
});

server.listen(port, '0.0.0.0', () => {
  process.stdout.write(`preview http://127.0.0.1:${port}/\n`);
});
