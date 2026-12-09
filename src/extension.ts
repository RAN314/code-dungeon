import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { projectName } from './game/dungeon';
import { emptyState, noteProject, reduce } from './game/engine';
import { HOOK_MARKER, claudeEvents, hasOurHooks, mergeHookFile, removeOurHooks, type HooksFile } from './game/hooksConfig';
import { newOwnCommits, parseReflog } from './game/gitlog';
import { dedupeKey, mapHookRecord } from './game/mappers';
import type { ClassId, GameEvent, GameState, Lang, RaceId } from './game/types';
import { buildView, statusText } from './game/view';
import { SaveStore, normalizeSave, readNewRecords } from './store';
import { sidebarHtml } from './webview/html';

// 内存里的 state 只是磁盘存档的副本，用来显示；所有改动都经过 store.transact
let state: GameState;
let store: SaveStore;
let seenMtime = 0;
let view: vscode.WebviewView | undefined;
let status: vscode.StatusBarItem;
let contextRef: vscode.ExtensionContext;
const recent = new Map<string, number>();
// 打字攒到一起，每隔一会儿写一次，不必每个按键都写盘
let typingPending = 0;
let typingFlushedAt = 0;
const TYPING_FLUSH_MS = 2000;

export function activate(context: vscode.ExtensionContext): void {
  contextRef = context;
  store = new SaveStore(path.join(os.homedir(), '.code-dungeon'));
  state = store.read(lang()) ?? legacySave() ?? emptyState(lang());
  try {
    refreshInstalledHooks();
  } catch {
    /* settings are rewritten again by the install command */
  }
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 40);
  status.command = 'codeDungeon.sidebar.focus';
  status.show();
  context.subscriptions.push(status);
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('codeDungeon.sidebar', { resolveWebviewView }));
  context.subscriptions.push(vscode.commands.registerCommand('codeDungeon.installClaudeHooks', installClaude));
  context.subscriptions.push(vscode.commands.registerCommand('codeDungeon.installClaudeHooksUser', installClaudeUser));
  context.subscriptions.push(vscode.commands.registerCommand('codeDungeon.simulate', simulate));
  context.subscriptions.push(vscode.commands.registerCommand('codeDungeon.reset', reset));
  context.subscriptions.push(vscode.commands.registerCommand('codeDungeon.recreate', () => mutate((s) => reduce(s, { kind: 'recreate' }))));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(onType));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('codeDungeon.language')) refresh();
  }));
  const timers = [setInterval(tick, 800), setInterval(pollGit, 6000)];
  context.subscriptions.push({ dispose: () => timers.forEach(clearInterval) });
  // 第一次运行时从事件文件的末尾开始读，不补算以前的事件
  mutate((s) => {
    if (!s.sync) s.sync = { eventsOffset: fileSize(eventsFile()), gitSeen: {} };
    noteProject(s, projectName(workspacePath()));
    return s;
  });
  refresh();
}

export function deactivate(): void {
  // 改动都已经在发生时写进磁盘；这里不再写，免得旧副本覆盖别的窗口的新存档
}

function eventsFile(): string {
  const configured = vscode.workspace.getConfiguration('codeDungeon').get<string>('eventsFile', '') ?? '';
  return configured.trim() || path.join(os.homedir(), '.code-dungeon', 'events.jsonl');
}

function workspacePath(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function lang(): Lang {
  return vscode.workspace.getConfiguration('codeDungeon').get<string>('language', 'zh') === 'en' ? 'en' : 'zh';
}

function fileSize(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

// 旧版本只存在 globalState 里的存档，第一次启动时搬到磁盘
function legacySave(): GameState | undefined {
  return normalizeSave(contextRef.globalState.get<GameState>('codeDungeon.hero'), lang());
}

// 在锁里改存档；锁被别的窗口占着就稍后重试
function mutate(change: (state: GameState) => GameState, attempt = 0): void {
  const next = store.transact(lang(), () => legacySave() ?? emptyState(lang()), change);
  if (!next) {
    if (attempt < 30) setTimeout(() => mutate(change, attempt + 1), 100);
    return;
  }
  state = next;
  seenMtime = store.mtime();
  refresh();
}

function refresh(): void {
  status.text = statusText(state);
  view?.webview.postMessage({ type: 'state', vm: buildView(state) });
}

function resolveWebviewView(webviewView: vscode.WebviewView): void {
  view = webviewView;
  webviewView.webview.options = {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(contextRef.extensionUri, 'media')],
  };
  webviewView.webview.html = sidebarHtml(webviewView.webview, contextRef.extensionUri);
  webviewView.webview.onDidReceiveMessage((message: { type?: string; lang?: Lang; name?: string; raceId?: RaceId; classId?: ClassId }) => {
    if (message.type === 'ready') refresh();
    if (message.type === 'lang' && (message.lang === 'zh' || message.lang === 'en')) {
      const next = message.lang;
      void vscode.workspace.getConfiguration('codeDungeon').update('language', next, vscode.ConfigurationTarget.Global);
      mutate((s) => reduce(s, { kind: 'lang', lang: next }));
    }
    if (message.type === 'create' && message.raceId && message.classId) {
      const event: GameEvent = { kind: 'create', name: String(message.name ?? '旅者'), raceId: message.raceId, classId: message.classId };
      mutate((s) => reduce(s, event));
    }
    if (message.type === 'recreate') mutate((s) => reduce(s, { kind: 'recreate' }));
    if (message.type === 'wipe') wipe();
  });
  refresh();
}

function onType(event: vscode.TextDocumentChangeEvent): void {
  if (event.document.uri.scheme !== 'file') return;
  if (event.reason !== undefined) return;
  if (Object.keys(state.quests).length) return;
  for (const change of event.contentChanges) {
    if (change.text.length <= 80) typingPending += change.text.length;
  }
}

// 每次心跳：写攒下的打字，处理新事件；没有新事件时看看别的窗口有没有改过存档
function tick(): void {
  if (typingPending > 0 && Date.now() - typingFlushedAt >= TYPING_FLUSH_MS) {
    const chars = typingPending;
    typingPending = 0;
    typingFlushedAt = Date.now();
    mutate((s) => reduce(s, { kind: 'typing', chars }));
  }
  if (fileSize(eventsFile()) !== (state.sync?.eventsOffset ?? 0)) {
    mutate(processEvents);
    return;
  }
  const mtime = store.mtime();
  if (mtime && mtime !== seenMtime) {
    seenMtime = mtime;
    state = store.read(lang()) ?? state;
    refresh();
  }
}

// 从存档里记的位置接着读事件。偏移量跟着存档走，所以每条事件只会被一个窗口处理一次。
function processEvents(current: GameState): GameState {
  const sync = current.sync ?? { eventsOffset: 0, gitSeen: {} };
  const { records, offset } = readNewRecords(eventsFile(), sync.eventsOffset);
  let next = current;
  for (const record of records) {
    const event = mapHookRecord(record);
    if (!event || isDuplicate(event)) continue;
    next = reduce(next, event);
  }
  next.sync = { ...sync, eventsOffset: offset };
  return next;
}

// 钩子同时装在用户级和项目级时，同一个事件会写两遍
function isDuplicate(event: GameEvent): boolean {
  if (event.kind !== 'prompt' && event.kind !== 'stop' && event.kind !== 'permission' && event.kind !== 'session-start' && event.kind !== 'session-end') return false;
  const key = dedupeKey(event);
  const now = Date.now();
  if (now - (recent.get(key) ?? 0) < 1500) return true;
  recent.set(key, now);
  return false;
}

async function pollGit(): Promise<void> {
  const cwd = workspacePath();
  if (!cwd) return;
  const entries = parseReflog(await git(cwd, ['reflog', '-n', '20', '--date=unix', '--format=%gd%x09%H%x09%gs']));
  if (!entries.length) return;
  const latest = entries[0].time;
  // 处理进度按仓库记在存档里，两个窗口开同一个仓库也只算一次
  if ((state.sync?.gitSeen[cwd] ?? 0) >= latest) return;
  mutate((s) => {
    const sync = s.sync ?? { eventsOffset: 0, gitSeen: {} };
    const seen = sync.gitSeen[cwd];
    let next = s;
    // 第一次见到这个仓库只记基线，不补算以前的提交
    if (seen !== undefined) {
      for (const commit of newOwnCommits(entries, seen)) next = reduce(next, { kind: 'commit', hash: commit.hash, message: commit.message });
    }
    next.sync = { ...sync, gitSeen: { ...sync.gitSeen, [cwd]: Math.max(seen ?? 0, latest) } };
    return next;
  });
}

function userSettingsPath(): string {
  return path.join(os.homedir(), '.claude', 'settings.json');
}

function writeJson(file: string, value: HooksFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function installClaude(): Promise<void> {
  const folder = workspacePath();
  if (!folder) {
    void vscode.window.showWarningMessage('先打开一个文件夹，再安装 Claude Code 钩子。');
    return;
  }
  // 用户级已经装了，项目里再装一份会让每个事件触发两次
  if (hasOurHooks(readJson(userSettingsPath()))) {
    void vscode.window.showInformationMessage('钩子已装在用户级 ~/.claude/settings.json，所有项目都会记录，不需要再装到项目里。');
    return;
  }
  const script = copyHook();
  const settingsPath = path.join(folder, '.claude', 'settings.json');
  writeJson(settingsPath, mergeHookFile(readJson(settingsPath), claudeEvents(script)));
  void vscode.window.showInformationMessage('已写入 .claude/settings.json。钩子为 async，退出码 0，标准输出为空，不会把内容送回模型。');
}

// 装到用户级：任何目录启动的 Claude 会话都会记录。顺手去掉当前项目里的那份，避免同一事件记两次。
async function installClaudeUser(): Promise<void> {
  const script = copyHook();
  writeJson(userSettingsPath(), mergeHookFile(readJson(userSettingsPath()), claudeEvents(script)));
  const removed: string[] = [];
  const folder = workspacePath();
  if (folder) {
    const projectPath = path.join(folder, '.claude', 'settings.json');
    const project = readJson(projectPath);
    if (hasOurHooks(project)) {
      writeJson(projectPath, removeOurHooks(project));
      removed.push(projectPath);
    }
  }
  const note = removed.length ? `，并去掉了 ${removed.join('、')} 里的那份` : '';
  void vscode.window.showInformationMessage(`已写入 ~/.claude/settings.json${note}。已经开着的 Claude 会话要重开才会用上。`);
}

// 启动时刷新已装的钩子配置。用户级装了的话，项目里那份删掉，免得同一事件记两次。
function refreshInstalledHooks(): void {
  const script = copyHook();
  const userLevel = hasOurHooks(readJson(userSettingsPath()));
  if (userLevel) writeJson(userSettingsPath(), mergeHookFile(readJson(userSettingsPath()), claudeEvents(script)));
  const folder = workspacePath();
  if (!folder) return;
  const projectPath = path.join(folder, '.claude', 'settings.json');
  if (!fs.existsSync(projectPath) || !fs.readFileSync(projectPath, 'utf8').includes(HOOK_MARKER)) return;
  const project = readJson(projectPath);
  writeJson(projectPath, userLevel ? removeOurHooks(project) : mergeHookFile(project, claudeEvents(script)));
}

function copyHook(): string {
  const source = path.join(contextRef.extensionPath, 'hooks', 'code-dungeon-hook.js');
  const target = path.join(os.homedir(), '.code-dungeon', 'hook.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  try {
    fs.chmodSync(target, 0o755);
  } catch {
    /* windows */
  }
  return target;
}

function simulate(): void {
  const script = path.join(contextRef.extensionPath, 'scripts', 'simulate-events.js');
  spawn(process.execPath, [script, '--file', eventsFile(), '--cwd', workspacePath() ?? process.cwd(), '--delay', '400'], { stdio: 'ignore' });
}

async function reset(): Promise<void> {
  const pick = await vscode.window.showWarningMessage('清除存档？角色、日志和钩子事件记录都会删除，钩子本身保留。', { modal: true }, '清除');
  if (pick !== '清除') return;
  wipe();
}

// 清除存档：存档换成空的、清空 events.jsonl、去掉旧的 globalState。钩子配置和探针数据不动。
function wipe(): void {
  recent.clear();
  typingPending = 0;
  void contextRef.globalState.update('codeDungeon.hero', undefined);
  mutate(() => {
    try {
      if (fs.existsSync(eventsFile())) fs.writeFileSync(eventsFile(), '');
    } catch {
      /* 文件可能本来就不在 */
    }
    return { ...emptyState(lang()), sync: { eventsOffset: 0, gitSeen: {} } };
  });
  void vscode.window.showInformationMessage('Code Dungeon 存档已清除。');
}

function readJson(file: string): HooksFile {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as HooksFile;
  } catch {
    return {};
  }
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd });
    let out = '';
    child.stdout?.on('data', (chunk) => {
      out += String(chunk);
    });
    child.on('close', () => resolve(out.trim()));
    child.on('error', () => resolve(''));
  });
}
