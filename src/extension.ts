import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { PATH_TOKEN, projectName } from './game/dungeon';
import { emptyState, noteProject, reduce } from './game/engine';
import { HOOK_MARKER, claudeEvents, hasOurHooks, mergeHookFile, removeOurHooks, type HooksFile } from './game/hooksConfig';
import { newOwnCommits, parseReflog } from './game/gitlog';
import { dedupeKey, mapHookRecord, type HookRecord } from './game/mappers';
import type { ClassId, GameEvent, GameState, Lang, RaceId } from './game/types';
import { buildView, statusText } from './game/view';
import { sidebarHtml } from './webview/html';

let state: GameState;
let view: vscode.WebviewView | undefined;
let status: vscode.StatusBarItem;
let contextRef: vscode.ExtensionContext;
const recent = new Map<string, number>();
// 已经处理过的最新一条 reflog 的时间；0 表示还没取基线
let reflogSeen = 0;
let eventOffset = 0;
let eventRemainder = '';

export function activate(context: vscode.ExtensionContext): void {
  contextRef = context;
  state = loadState();
  noteProject(state, projectName(workspacePath()));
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
  context.subscriptions.push(vscode.commands.registerCommand('codeDungeon.recreate', () => ingest({ kind: 'recreate' })));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(onType));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('codeDungeon.language')) refresh();
  }));
  const timers = [setInterval(pollEvents, 800), setInterval(pollGit, 6000)];
  context.subscriptions.push({ dispose: () => timers.forEach(clearInterval) });
  try {
    eventOffset = fs.statSync(eventsFile()).size;
  } catch {
    eventOffset = 0;
  }
  refresh();
}

export function deactivate(): void {
  persist();
}

function homeSave(): string {
  return path.join(os.homedir(), '.code-dungeon', 'hero.json');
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

function ingest(event: GameEvent, via: 'hook' | 'local' = 'local'): void {
  if (via === 'hook' && (event.kind === 'prompt' || event.kind === 'stop' || event.kind === 'permission' || event.kind === 'session-start' || event.kind === 'session-end')) {
    const key = dedupeKey(event);
    const now = Date.now();
    if (now - (recent.get(key) ?? 0) < 1500) return;
    recent.set(key, now);
  }
  state = reduce(state, event);
  persist();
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
      state = reduce(state, { kind: 'lang', lang: message.lang });
      void vscode.workspace.getConfiguration('codeDungeon').update('language', message.lang, vscode.ConfigurationTarget.Global);
      persist();
      refresh();
    }
    if (message.type === 'create' && message.raceId && message.classId) {
      ingest({ kind: 'create', name: String(message.name ?? '旅者'), raceId: message.raceId, classId: message.classId });
    }
    if (message.type === 'recreate') ingest({ kind: 'recreate' });
    if (message.type === 'wipe') wipe();
  });
  refresh();
}

function onType(event: vscode.TextDocumentChangeEvent): void {
  if (event.document.uri.scheme !== 'file') return;
  if (event.reason !== undefined) return;
  if (Object.keys(state.quests).length) return;
  let chars = 0;
  for (const change of event.contentChanges) {
    if (change.text.length > 80) continue;
    chars += change.text.length;
  }
  if (chars > 0) ingest({ kind: 'typing', chars });
}

async function pollGit(): Promise<void> {
  const cwd = workspacePath();
  if (!cwd) return;
  const entries = parseReflog(await git(cwd, ['reflog', '-n', '20', '--date=unix', '--format=%gd%x09%H%x09%gs']));
  if (!entries.length) return;
  const latest = entries[0].time;
  // 启动时只记基线，不补算扩展没运行时的提交
  if (!reflogSeen) {
    reflogSeen = latest;
    return;
  }
  const fresh = newOwnCommits(entries, reflogSeen);
  reflogSeen = Math.max(reflogSeen, latest);
  for (const commit of fresh) ingest({ kind: 'commit', hash: commit.hash, message: commit.message });
}

function pollEvents(): void {
  const file = eventsFile();
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return;
  }
  if (stat.size < eventOffset) {
    eventOffset = 0;
    eventRemainder = '';
  }
  if (stat.size === eventOffset) return;
  const fd = fs.openSync(file, 'r');
  const length = stat.size - eventOffset;
  const buffer = Buffer.alloc(length);
  fs.readSync(fd, buffer, 0, length, eventOffset);
  fs.closeSync(fd);
  eventOffset = stat.size;
  const text = eventRemainder + buffer.toString('utf8');
  const lines = text.split('\n');
  eventRemainder = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    let record: HookRecord;
    try {
      record = JSON.parse(line) as HookRecord;
    } catch {
      continue;
    }
    const event = mapHookRecord(record, workspacePath());
    if (event) ingest(event, 'hook');
  }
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
  const next = mergeHookFile(readJson(settingsPath), claudeEvents(script));
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`);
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

// 清除存档：globalState、hero.json 和 events.jsonl。钩子配置和探针数据不动。
function wipe(): void {
  state = emptyState(lang());
  recent.clear();
  void contextRef.globalState.update('codeDungeon.hero', undefined);
  try {
    fs.rmSync(homeSave(), { force: true });
  } catch {
    /* 文件可能本来就不在 */
  }
  try {
    if (fs.existsSync(eventsFile())) fs.writeFileSync(eventsFile(), '');
  } catch {
    /* 同上 */
  }
  eventOffset = 0;
  eventRemainder = '';
  refresh();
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

function loadState(): GameState {
  const fromDisk = readSave(homeSave());
  const fromGlobal = contextRef.globalState.get<GameState>('codeDungeon.hero');
  const raw = fromDisk ?? fromGlobal;
  if (!raw || raw.v !== 1) return emptyState(lang());
  const base = emptyState(raw.lang === 'en' ? 'en' : 'zh');
  const hero = raw.hero ?? null;
  if (hero && !Array.isArray(hero.visited)) hero.visited = [];
  // 旧版本可能从 sed 表达式里误取了 s/^ 这样的「模块」，载入时去掉
  if (hero) hero.visited = hero.visited.filter((room) => PATH_TOKEN.test(room));
  return {
    ...base,
    lang: raw.lang === 'en' ? 'en' : 'zh',
    hero,
    log: Array.isArray(raw.log) ? raw.log.slice(-80) : [],
    logSeq: raw.logSeq ?? 0,
    // 旧版本的回合、模式、敌人等字段不再使用，直接丢掉
    waiting: isRecord(raw.waiting) ? raw.waiting : {},
    quests: isRecord(raw.quests) ? raw.quests : {},
    area: raw.area && PATH_TOKEN.test(raw.area) ? raw.area : '',
    project: raw.project ?? '',
    lastQuest: raw.lastQuest ?? null,
    foes: Array.isArray(raw.foes) ? raw.foes : [],
  };
}

function persist(): void {
  const save: GameState = { ...state, log: state.log.slice(-80) };
  void contextRef.globalState.update('codeDungeon.hero', save);
  try {
    fs.mkdirSync(path.dirname(homeSave()), { recursive: true });
    fs.writeFileSync(homeSave(), JSON.stringify(save));
  } catch {
    /* home directory may be read-only in some hosts */
  }
}

function isRecord(value: unknown): value is object {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readSave(file: string): GameState | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as GameState;
  } catch {
    return undefined;
  }
}
