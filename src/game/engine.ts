import { CLASSES, className } from './classes';
import { moduleFromPath, projectName } from './dungeon';
import { clip, die, fmtMod, proficiencyBonus } from './dice';
import { ELITE_AFTER, SIZE_XP, foeName, questSize, sizeName } from './foes';
import { armorClass, buildHero, grantXp } from './hero';
import { pushLog } from './log';
import { raceName } from './races';
import type { Campaign, CampaignGrade, CmdKind, DayStats, GameEvent, GameState, Lang, Quest, QuestGrade, Rng, Status } from './types';

export const CHARS_PER_INSPIRATION = 36;
// 怪物出现时花这么多灵感挡下它的第一击
export const INSPIRATION_FOR_SHIELD = 2;
// 一次改动超过这么多行算重击
export const CRIT_LINES = 80;
// 会话被强行关掉时收不到 Stop：超过这么久没动静的委托直接结算，等待状态直接清掉
export const STALE_MS = 30 * 60 * 1000;
// 这些类型的命令失败不刷怪：grep 没搜到之类的「失败」不是真问题
const QUIET_KINDS: CmdKind[] = ['other'];

export function emptyState(lang: Lang = 'zh'): GameState {
  return { v: 1, lang, hero: null, log: [], logSeq: 0, waiting: {}, quests: {}, area: '', project: '', lastQuest: null, foes: [], campaign: null, today: null };
}

export function noteProject(state: GameState, name?: string): void {
  const project = (name || '').trim();
  if (!project || project === '.') return;
  state.project = project;
  if (state.hero && !(state.hero.visited ?? []).some((room) => room && room !== '.')) rememberModule(state, project);
}

export function heroStatus(state: GameState): Status {
  if (Object.keys(state.waiting).length) return 'waiting';
  if (Object.keys(state.quests).length) return 'adventuring';
  return 'resting';
}

export function statusLabel(state: GameState): string {
  const status = heroStatus(state);
  if (state.lang === 'en') {
    if (status === 'waiting') return 'waiting for you';
    if (status === 'adventuring') return 'on a quest';
    return 'resting';
  }
  if (status === 'waiting') return '等你回话';
  if (status === 'adventuring') return '委托进行中';
  return '休息中';
}

export function reduce(state: GameState, event: GameEvent, rng: Rng = Math.random): GameState {
  const next: GameState = structuredClone(state);
  apply(next, event, rng);
  return next;
}

export function promptInspiration(length: number): number {
  if (length < 8) return 0;
  if (length < 40) return 1;
  if (length < 120) return 2;
  return 3;
}

// 没有 sessionId 的事件（模拟脚本、旧钩子）都算同一个会话
function sessionOf(event: GameEvent): string {
  return 'sessionId' in event && event.sessionId ? event.sessionId : 'default';
}

function apply(state: GameState, event: GameEvent, rng: Rng): void {
  const zh = state.lang === 'zh';
  pruneStale(state, rng);
  rollDay(state);
  switch (event.kind) {
    case 'lang':
      state.lang = event.lang;
      return;
    case 'create':
      state.hero = buildHero(event);
      state.quests = {};
      state.waiting = {};
      state.area = '';
      state.lastQuest = null;
      state.foes = [];
      state.campaign = null;
      pushLog(
        state,
        'meta',
        zh
          ? `建卡 · ${raceName(state.hero.raceId, 'zh')} ${className(state.hero.classId, 'zh')} · HP ${state.hero.hp}/${state.hero.maxHp} · AC ${armorClass(state.hero)}`
          : `create · ${raceName(state.hero.raceId, 'en')} ${className(state.hero.classId, 'en')} · HP ${state.hero.hp}/${state.hero.maxHp} · AC ${armorClass(state.hero)}`,
      );
      return;
    case 'recreate':
      state.hero = null;
      state.quests = {};
      state.waiting = {};
      state.area = '';
      state.lastQuest = null;
      state.foes = [];
      state.campaign = null;
      pushLog(state, 'meta', zh ? '角色已清除' : 'character cleared');
      return;
    case 'typing':
      onTyping(state, event.chars);
      return;
    case 'prompt':
      onPrompt(state, sessionOf(event), event.source, event.length, rng);
      return;
    case 'tool':
      onTool(state, sessionOf(event), event, rng);
      return;
    case 'permission':
      onPermission(state, sessionOf(event), event.toolName);
      return;
    case 'ally': {
      const quest = state.quests[sessionOf(event)];
      if (!state.hero || !quest) return;
      quest.allies += 1;
      quest.lastTs = Date.now();
      pushLog(state, 'meta', zh ? '同伴归来 · 子代理完成' : 'an ally returns · subagent done');
      return;
    }
    case 'stop': {
      const session = sessionOf(event);
      delete state.waiting[session];
      // Stop 的时间就是委托结束的时间，只聊天的回合靠它算时长
      if (state.quests[session]) state.quests[session].lastTs = Date.now();
      finishQuest(state, session, rng);
      return;
    }
    case 'session-start':
      if (state.hero) pushLog(state, 'meta', `${label(event.source)} SessionStart`);
      return;
    case 'session-end':
      delete state.waiting[sessionOf(event)];
      finishQuest(state, sessionOf(event), rng);
      if (state.hero) pushLog(state, 'meta', `${label(event.source)} SessionEnd`);
      return;
    case 'commit':
      onCommit(state, event.hash, event.message);
      return;
    default:
      return;
  }
}

function onTyping(state: GameState, chars: number): void {
  const hero = state.hero;
  if (!hero || chars <= 0 || Object.keys(state.quests).length) return;
  hero.typingBank += Math.min(200, chars);
  while (hero.typingBank >= CHARS_PER_INSPIRATION && hero.inspiration < 12) {
    hero.typingBank -= CHARS_PER_INSPIRATION;
    hero.inspiration += 1;
  }
}

function onPrompt(state: GameState, session: string, source: string, length: number, rng: Rng): void {
  if (!state.hero) return;
  // 同一个会话没等到 Stop 就发了新提示：先把上一个委托结掉
  finishQuest(state, session, rng);
  const gained = promptInspiration(length);
  state.hero.inspiration = Math.min(12, state.hero.inspiration + gained);
  state.quests[session] = newQuest(source, Math.max(0, length), gained);
}

function newQuest(source: string, promptLength: number, promptInspiration: number): Quest {
  const now = Date.now();
  return {
    source,
    size: questSize(promptLength),
    promptLength,
    promptInspiration,
    area: '',
    startTs: now,
    lastTs: now,
    scouts: 0,
    strikes: 0,
    lines: 0,
    commands: 0,
    fails: 0,
    slain: 0,
    allies: 0,
    npc: 0,
    waited: false,
    hpLost: 0,
    xp: 0,
    edits: {},
    reads: {},
    cmds: {},
  };
}

function pruneStale(state: GameState, rng: Rng): void {
  const cutoff = Date.now() - STALE_MS;
  for (const [session, quest] of Object.entries(state.quests)) {
    if (quest.lastTs < cutoff) finishQuest(state, session, rng);
  }
  for (const [session, since] of Object.entries(state.waiting)) {
    if (since < cutoff) delete state.waiting[session];
  }
}

type ToolEvent = Extract<GameEvent, { kind: 'tool' }>;

function onTool(state: GameState, session: string, event: ToolEvent, rng: Rng): void {
  if (!state.hero) return;
  if (!state.quests[session]) state.quests[session] = newQuest(event.source, 0, 0);
  const quest = state.quests[session];
  quest.lastTs = Date.now();
  const room = event.module && event.module !== '.' ? event.module : '';
  if (event.project) state.project = event.project;
  if (room) rememberModule(state, room);
  else if (event.project) rememberModule(state, event.project);
  if (!quest.area && (room || event.project)) quest.area = room || event.project || '';
  // 这个会话又动了，说明批准过了
  if (state.waiting[session]) {
    delete state.waiting[session];
    quest.waited = true;
  }
  const where = room || event.project || '';
  if (event.category === 'read') {
    quest.scouts += 1;
    if (where) tally(quest, 'reads', where, 1);
  }
  if (event.category === 'edit' || event.writes) {
    strike(state, quest, event.lines ?? 1);
    if (event.category === 'edit') {
      const target = event.fileName ? (room ? `${room}/${event.fileName}` : event.fileName) : where || '?';
      tally(quest, 'edits', target, Math.max(1, event.lines ?? 1));
    }
  }
  if (event.category === 'bash') {
    quest.commands += 1;
    const kind = event.cmdKind ?? 'other';
    quest.cmds = quest.cmds ?? {};
    const slot = (quest.cmds[kind] = quest.cmds[kind] ?? { ok: 0, fail: 0 });
    if (event.failed) slot.fail += 1;
    else slot.ok += 1;
    if (event.failed) commandFailed(state, quest, kind, event.exitCode, rng);
    else commandPassed(state, quest, kind);
  }
}

function tally(quest: Quest, field: 'edits' | 'reads', key: string, amount: number): void {
  // 旧存档里进行中的委托没有明细字段
  const bucket = (quest[field] = quest[field] ?? {});
  bucket[key] = (bucket[key] ?? 0) + amount;
}

const CMD_NAMES: Record<CmdKind, [string, string]> = {
  test: ['测试', 'tests'],
  build: ['编译', 'build'],
  lint: ['检查', 'lint'],
  install: ['安装依赖', 'install'],
  git: ['git', 'git'],
  run: ['运行', 'run'],
  other: ['其他命令', 'other'],
};

// 委托明细：改了哪些文件、看了哪些模块、跑了哪些命令。只有名字和次数，没有内容。
function questDetail(quest: Quest, lang: Lang): string[] {
  const zh = lang === 'zh';
  const lines: string[] = [];
  const edits = Object.entries(quest.edits ?? {}).sort((a, b) => b[1] - a[1]);
  edits.slice(0, 4).forEach(([file, count]) => lines.push(zh ? `改 ${file} +${count} 行` : `edit ${file} +${count} lines`));
  if (edits.length > 4) {
    const rest = edits.slice(4);
    const sum = rest.reduce((total, [, count]) => total + count, 0);
    lines.push(zh ? `改 另外 ${rest.length} 个文件 +${sum} 行` : `edit ${rest.length} more files +${sum} lines`);
  }
  const reads = Object.entries(quest.reads ?? {}).sort((a, b) => b[1] - a[1]);
  if (reads.length) {
    const top = reads.slice(0, 3).map(([where, count]) => (count > 1 ? `${where} ×${count}` : where)).join(' · ');
    const more = reads.length > 3 ? (zh ? ` 等 ${reads.length} 处` : ` +${reads.length - 3} more`) : '';
    lines.push((zh ? '看 ' : 'read ') + top + more);
  }
  for (const [kind, { ok, fail }] of Object.entries(quest.cmds ?? {})) {
    const name = CMD_NAMES[kind as CmdKind] ?? CMD_NAMES.other;
    const bits = [];
    if (ok) bits.push(zh ? `通过 ${ok}` : `${ok} ok`);
    if (fail) bits.push(zh ? `失败 ${fail}` : `${fail} failed`);
    lines.push(`${zh ? name[0] : name[1]} ${bits.join(' · ')}`);
  }
  if (quest.allies) lines.push(zh ? `同伴 ${quest.allies} 次` : `${quest.allies} allies`);
  return lines;
}

// 出招：改动行数决定这一下有多重，大改动是重击
function strike(state: GameState, quest: Quest, lines: number): void {
  const count = Math.max(1, lines);
  quest.strikes += 1;
  quest.lines += count;
  if (count >= CRIT_LINES) {
    const where = quest.area ? ` · ${quest.area}` : '';
    pushLog(state, 'combat', state.lang === 'zh' ? `重击 · 一次改了 ${count} 行${where}` : `critical strike · ${count} lines at once${where}`);
  }
}

function foeKey(state: GameState, kind: CmdKind): string {
  return `${kind}@${state.project || '-'}`;
}

// 命令失败：同类命令第一次失败刷出怪物，之后每次失败都是它的反击
function commandFailed(state: GameState, quest: Quest, kind: CmdKind, exitCode: number | undefined, rng: Rng): void {
  if (QUIET_KINDS.includes(kind)) return;
  const hero = state.hero!;
  const zh = state.lang === 'zh';
  quest.fails += 1;
  const key = foeKey(state, kind);
  let foe = state.foes.find((item) => item.key === key);
  const exit = exitCode !== undefined ? ` · exit ${exitCode}` : '';
  if (!foe) {
    foe = { key, kind, project: state.project, area: quest.area, fails: 1, elite: false, since: Date.now() };
    state.foes.push(foe);
    // 灵感够的话挡下第一击
    if (hero.inspiration >= INSPIRATION_FOR_SHIELD) {
      hero.inspiration -= INSPIRATION_FOR_SHIELD;
      pushLog(state, 'combat', zh ? `出现 ${foeName(kind, false, 'zh')}${foe.area ? ` · ${foe.area}` : ''}${exit} · 灵感 -${INSPIRATION_FOR_SHIELD} 挡下` : `${foeName(kind, false, 'en')} appears${exit} · inspiration -${INSPIRATION_FOR_SHIELD} blocks`);
      return;
    }
    const taken = takeHit(state, quest, die(rng, 4), foeName(kind, false, state.lang));
    pushLog(state, 'combat', zh ? `出现 ${foeName(kind, false, 'zh')}${foe.area ? ` · ${foe.area}` : ''}${exit} · 受伤 ${taken}` : `${foeName(kind, false, 'en')} appears${exit} · hurt ${taken}`);
    return;
  }
  foe.fails += 1;
  if (!foe.elite && foe.fails >= ELITE_AFTER) {
    foe.elite = true;
    pushLog(state, 'combat', zh ? `${foeName(kind, false, 'zh')}升格为精英 · 已失败 ${foe.fails} 次` : `${foeName(kind, false, 'en')} turns elite · ${foe.fails} failures`);
  }
  takeHit(state, quest, die(rng, 4) + (foe.elite ? 2 : 0), foeName(kind, foe.elite, state.lang));
}

// 同类命令再次成功：击败那只怪，失败越多次经验越多
function commandPassed(state: GameState, quest: Quest, kind: CmdKind): void {
  const key = foeKey(state, kind);
  const index = state.foes.findIndex((item) => item.key === key);
  if (index < 0) return;
  const foe = state.foes[index];
  state.foes.splice(index, 1);
  quest.slain += 1;
  const xp = 15 * foe.fails + (foe.elite ? 20 : 0);
  const zh = state.lang === 'zh';
  pushLog(
    state,
    'combat',
    zh ? `击败 ${foeName(kind, foe.elite, 'zh')} · 失败 ${foe.fails} 次后修好 · 经验 +${xp}` : `defeated ${foeName(kind, foe.elite, 'en')} · fixed after ${foe.fails} failures · XP +${xp}`,
  );
  giveXp(state, xp, quest);
  const today = state.today;
  if (today && (!today.hardest || foe.fails > today.hardest.fails)) {
    today.hardest = { name: foeName(kind, foe.elite, state.lang), area: foe.area, fails: foe.fails };
  }
}

function takeHit(state: GameState, quest: Quest, amount: number, by: string): number {
  const hero = state.hero!;
  const zh = state.lang === 'zh';
  let damage = Math.max(1, amount);
  if (hero.raceId === 'tiefling') damage = Math.max(1, damage - 1);
  hero.hp -= damage;
  quest.hpLost += damage;
  if (hero.hp > 0) return damage;
  if (hero.raceId === 'halfOrc' && hero.relentlessReady) {
    hero.hp = 1;
    hero.relentlessReady = false;
    pushLog(state, 'combat', zh ? `不屈勇毅 · 撑住了 · HP 1/${hero.maxHp}` : `relentless endurance · HP 1/${hero.maxHp}`);
    return damage;
  }
  hero.hp = Math.max(1, Math.floor(hero.maxHp / 2));
  pushLog(state, 'combat', zh ? `倒下 · 被${by}击倒 · 爬起来时 HP ${hero.hp}/${hero.maxHp}` : `fell to ${by} · back up at HP ${hero.hp}/${hero.maxHp}`);
  return damage;
}

function onPermission(state: GameState, session: string, toolName?: string): void {
  if (!state.hero) return;
  state.waiting[session] = Date.now();
  const quest = state.quests[session];
  if (quest) {
    quest.waited = true;
    quest.npc += 1;
    quest.lastTs = Date.now();
  }
  const zh = state.lang === 'zh';
  const ask = toolName === 'AskUserQuestion';
  pushLog(state, 'meta', ask ? (zh ? 'NPC 在等你回话' : 'an NPC awaits your answer') : zh ? '守卫请你批准通行' : 'a guard asks for your leave');
}

// 委托结束：按真实数据评定，写一条小结，喘口气回一点血。没打倒的怪留着。
function finishQuest(state: GameState, session: string, _rng: Rng): void {
  const hero = state.hero;
  const quest = state.quests[session];
  delete state.quests[session];
  if (!hero || !quest) return;
  if (quest.scouts + quest.strikes + quest.commands === 0) {
    // 只聊天、没用任何工具：记一行「打听消息」，不算委托、不给经验
    const seconds = Math.max(1, Math.round((quest.lastTs - quest.startTs) / 1000));
    const zh = state.lang === 'zh';
    const span = seconds < 60 ? `${seconds} ${zh ? '秒' : 's'}` : `${Math.round(seconds / 60)} ${zh ? '分钟' : 'min'}`;
    pushLog(state, 'meta', zh ? `打听消息 · ${span}` : `asked around · ${span}`);
    return;
  }
  const zh = state.lang === 'zh';
  const left = state.foes.filter((foe) => foe.since >= quest.startTs || foe.area === quest.area).length;
  const grade: QuestGrade = left > 0 && quest.fails > 0 ? 'unfinished' : quest.fails > 0 ? 'hard' : 'smooth';
  const strikeXp = Math.min(30, quest.strikes * 2 + Math.floor(quest.lines / 20));
  giveXp(state, SIZE_XP[quest.size] + strikeXp, quest);
  const before = hero.hp;
  hero.hp = Math.min(hero.maxHp, hero.hp + Math.max(1, Math.floor(CLASSES[hero.classId].hitDie / 2)));
  const minutes = Math.max(1, Math.round((quest.lastTs - quest.startTs) / 60000));
  const bits = [zh ? '委托' : 'quest', sizeName(quest.size, state.lang), gradeName(grade, state.lang)];
  if (quest.area) bits.push(quest.area);
  if (quest.scouts) bits.push(`${zh ? '侦察' : 'scout'} ${quest.scouts}`);
  if (quest.strikes) bits.push(`${zh ? '出招' : 'strike'} ${quest.strikes}`, `${quest.lines} ${zh ? '行' : 'lines'}`);
  if (quest.commands) bits.push(`${zh ? '命令' : 'cmd'} ${quest.commands}`);
  if (quest.fails) bits.push(`${zh ? '失败' : 'fail'} ${quest.fails}`);
  bits.push(`${minutes} ${zh ? '分钟' : 'min'}`);
  if (hero.hp > before) bits.push(`${zh ? '喘息' : 'breather'} +${hero.hp - before}`);
  bits.push(zh ? `经验 +${quest.xp}` : `XP +${quest.xp}`);
  pushLog(state, 'meta', bits.join(' · '), questDetail(quest, state.lang));
  state.lastQuest = {
    size: quest.size,
    area: quest.area,
    grade,
    scouts: quest.scouts,
    strikes: quest.strikes,
    lines: quest.lines,
    commands: quest.commands,
    fails: quest.fails,
    slain: quest.slain,
    allies: quest.allies,
    npc: quest.npc,
    minutes,
    hpLost: quest.hpLost,
    xp: quest.xp,
  };
  joinCampaign(state, quest, grade);
}

// 委托结束就记进当前战役；没有战役就开一场
function joinCampaign(state: GameState, quest: Quest, grade: QuestGrade): void {
  const now = Date.now();
  const campaign = (state.campaign = state.campaign ?? { startTs: quest.startTs, lastTs: now, quests: 0, hard: 0, unfinished: 0, slain: 0, fails: 0, lines: 0, xp: 0, areas: {}, entries: [] });
  campaign.lastTs = now;
  campaign.quests += 1;
  if (grade === 'hard') campaign.hard += 1;
  if (grade === 'unfinished') campaign.unfinished += 1;
  campaign.slain += quest.slain;
  campaign.fails += quest.fails;
  campaign.lines += quest.lines;
  campaign.xp += quest.xp;
  if (quest.area) campaign.areas[quest.area] = (campaign.areas[quest.area] ?? 0) + 1;
  campaign.entries.push({ ts: now, area: quest.area, grade, xp: quest.xp });
  if (campaign.entries.length > 40) campaign.entries.splice(0, campaign.entries.length - 40);
  if (state.today) {
    state.today.quests += 1;
    state.today.slain += quest.slain;
    state.today.fails += quest.fails;
    state.today.lines += quest.lines;
  }
}

export function campaignGrade(campaign: Campaign, endTs: number): CampaignGrade {
  const span = endTs - campaign.startTs;
  if (campaign.fails >= 3 || campaign.hard >= 2) return 'siege';
  if (span > 2 * 3600_000 || campaign.quests >= 8) return 'expedition';
  if (span <= 30 * 60_000 && campaign.fails === 0) return 'blitz';
  return 'steady';
}

export function campaignGradeName(grade: CampaignGrade, lang: Lang): string {
  const names: Record<CampaignGrade, [string, string]> = {
    blitz: ['速战', 'blitz'],
    steady: ['稳进', 'steady'],
    siege: ['鏖战', 'siege'],
    expedition: ['远征', 'expedition'],
  };
  return lang === 'zh' ? names[grade][0] : names[grade][1];
}

function duration(ms: number, lang: Lang): string {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return lang === 'zh' ? `${minutes} 分钟` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (lang === 'zh') return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function clockOf(ts: number): string {
  const date = new Date(ts);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// 一天从凌晨 4 点算起，熬夜到两三点还算前一天
export const DAY_STARTS_AT = 4;

export function dayKey(ts: number): string {
  const date = new Date(ts - DAY_STARTS_AT * 3600_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function blankDay(date: string): DayStats {
  return { date, quests: 0, campaigns: 0, slain: 0, fails: 0, lines: 0, xp: 0, hardest: null };
}

// 换日了：把昨天写成一条章节战报，再开新的一天
function rollDay(state: GameState): void {
  if (!state.hero) return;
  const key = dayKey(Date.now());
  const day = state.today;
  if (!day) {
    state.today = blankDay(key);
    return;
  }
  if (day.date === key) return;
  state.today = blankDay(key);
  if (!day.quests && !day.campaigns && !day.xp) return;
  const zh = state.lang === 'zh';
  const [, month, date] = day.date.split('-').map(Number);
  const bits = [zh ? `章节 · ${month}月${date}日` : `chapter · ${month}/${date}`, `${zh ? '委托' : 'quests'} ${day.quests}`];
  if (day.campaigns) bits.push(`${zh ? '战役' : 'campaigns'} ${day.campaigns}`);
  if (day.slain) bits.push(`${zh ? '击败' : 'slain'} ${day.slain}`);
  if (day.lines) bits.push(zh ? `改 ${day.lines} 行` : `${day.lines} lines`);
  bits.push(zh ? `经验 +${day.xp}` : `XP +${day.xp}`);
  const detail = day.hardest
    ? [zh ? `最艰难：${day.hardest.area ? `${day.hardest.area} 的` : ''}${day.hardest.name}，失败 ${day.hardest.fails} 次` : `toughest: ${day.hardest.name}${day.hardest.area ? ` in ${day.hardest.area}` : ''}, ${day.hardest.fails} failures`]
    : [];
  pushLog(state, 'meta', bits.join(' · '), detail);
}

export function gradeName(grade: QuestGrade, lang: Lang): string {
  const names: Record<QuestGrade, [string, string]> = {
    smooth: ['顺利', 'smooth'],
    hard: ['苦战', 'hard-won'],
    unfinished: ['未完成', 'unfinished'],
  };
  return lang === 'zh' ? names[grade][0] : names[grade][1];
}

function rememberModule(state: GameState, moduleName: string): void {
  const hero = state.hero;
  if (!hero || !moduleName || moduleName === '.') return;
  if (!Array.isArray(hero.visited)) hero.visited = [];
  if (!hero.visited.includes(moduleName)) hero.visited.push(moduleName);
  if (hero.visited.length > 48) hero.visited.splice(0, hero.visited.length - 48);
  state.area = moduleName;
}

function giveXp(state: GameState, amount: number, quest?: Quest): void {
  const hero = state.hero;
  if (!hero || amount <= 0) return;
  if (quest) quest.xp += amount;
  if (state.today) state.today.xp += amount;
  const levels = grantXp(hero, amount);
  for (const level of levels) {
    const ability = CLASSES[hero.classId].primary;
    const bumped = level === 4 || level === 8 || level === 12 || level === 16 || level === 19;
    pushLog(
      state,
      'meta',
      state.lang === 'zh'
        ? `升级 ${level} · HP上限 ${hero.maxHp} · 熟练 ${fmtMod(proficiencyBonus(level))}${bumped ? ` · ${abilityLabel(ability)} +1` : ''}`
        : `level ${level} · max HP ${hero.maxHp} · prof ${fmtMod(proficiencyBonus(level))}${bumped ? ` · ${ability} +1` : ''}`,
    );
  }
}

// Git 提交：回城交付，领经验并在城里睡一觉回满血
// Git 提交：回城交付，领经验并在城里睡一觉回满血。有进行中的战役就一并结算。
function onCommit(state: GameState, hash: string, message: string): void {
  const hero = state.hero;
  if (!hero) return;
  const zh = state.lang === 'zh';
  const campaign = state.campaign;
  state.campaign = null;
  hero.hp = hero.maxHp;
  let xp = 25 + 5 * hero.level;
  const delivered = zh ? `回城交付 ${hash.slice(0, 7)} · ${clip(message, 42)}` : `delivered ${hash.slice(0, 7)} · ${clip(message, 42)}`;
  if (!campaign || !campaign.quests) {
    pushLog(state, 'meta', `${delivered} · ${zh ? 'HP 回满' : 'full HP'} · ${zh ? '经验' : 'XP'} +${xp}`);
    giveXp(state, xp);
    return;
  }
  xp += Math.min(100, campaign.quests * 5 + campaign.slain * 10);
  const now = Date.now();
  const grade = campaignGrade(campaign, now);
  const areas = Object.entries(campaign.areas).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([area]) => area);
  const bits = [zh ? '战役' : 'campaign', campaignGradeName(grade, state.lang), zh ? `${campaign.quests} 个委托` : `${campaign.quests} quests`];
  if (campaign.slain) bits.push(`${zh ? '击败' : 'slain'} ${campaign.slain}`);
  if (campaign.fails) bits.push(`${zh ? '失败' : 'fail'} ${campaign.fails}`);
  bits.push(duration(now - campaign.startTs, state.lang));
  if (areas.length) bits.push(areas.join(zh ? '、' : ', '));
  bits.push(delivered, `${zh ? '经验' : 'XP'} +${xp}`);
  const detail = campaign.entries.slice(-12).map((entry) => `${clockOf(entry.ts)} ${entry.area || '—'} ${gradeName(entry.grade, state.lang)} +${entry.xp}`);
  if (campaign.entries.length > 12) detail.unshift(zh ? `之前还有 ${campaign.quests - 12} 个委托` : `${campaign.quests - 12} earlier quests`);
  pushLog(state, 'meta', bits.join(' · '), detail);
  giveXp(state, xp);
  if (state.today) state.today.campaigns += 1;
}

function label(source: string): string {
  return source === 'codex' ? 'Codex' : source === 'claude' ? 'Claude' : source;
}

function abilityLabel(ability: string): string {
  const zh: Record<string, string> = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
  return zh[ability] ?? ability;
}

export { moduleFromPath, projectName };
