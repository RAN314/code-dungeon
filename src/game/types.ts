export type Lang = 'zh' | 'en';

export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export type ClassId =
  | 'barbarian'
  | 'bard'
  | 'cleric'
  | 'druid'
  | 'fighter'
  | 'monk'
  | 'paladin'
  | 'ranger'
  | 'rogue'
  | 'sorcerer'
  | 'warlock'
  | 'wizard';

export type RaceId =
  | 'human'
  | 'elf'
  | 'dwarf'
  | 'halfling'
  | 'dragonborn'
  | 'gnome'
  | 'halfElf'
  | 'halfOrc'
  | 'tiefling';

export type Status = 'adventuring' | 'waiting' | 'resting';

export interface AbilityScores {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

export interface Hero {
  name: string;
  raceId: RaceId;
  classId: ClassId;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  scores: AbilityScores;
  inspiration: number;
  typingBank: number;
  typeStreak: number;
  relentlessReady: boolean;
  visited: string[];
}

// 命令类型由钩子在本地判断，只留类别
export type CmdKind = 'test' | 'build' | 'lint' | 'install' | 'git' | 'run' | 'other';

// 委托规模按提示长度分
export type QuestSize = 'errand' | 'normal' | 'large' | 'epic';

// 顺利：没失败；苦战：失败过但都修好了；未完成：还有怪没打倒
export type QuestGrade = 'smooth' | 'hard' | 'unfinished';

// 怪物来自真实的命令失败：同一个项目里同类命令再次成功时被击败
export interface Foe {
  key: string;
  kind: CmdKind;
  project: string;
  area: string;
  fails: number;
  elite: boolean;
  since: number;
}

// 一个会话里进行中的委托：从提示到 Stop
export interface Quest {
  source: string;
  size: QuestSize;
  promptLength: number;
  promptInspiration: number;
  area: string;
  startTs: number;
  lastTs: number;
  scouts: number;
  strikes: number;
  lines: number;
  commands: number;
  fails: number;
  slain: number;
  allies: number;
  npc: number;
  waited: boolean;
  hpLost: number;
  xp: number;
  // 明细：改过的文件 → 行数，看过的模块 → 次数，命令类型 → 通过/失败次数
  edits: Record<string, number>;
  reads: Record<string, number>;
  cmds: Record<string, { ok: number; fail: number }>;
}

export interface QuestSummary {
  size: QuestSize;
  area: string;
  grade: QuestGrade;
  scouts: number;
  strikes: number;
  lines: number;
  commands: number;
  fails: number;
  slain: number;
  allies: number;
  npc: number;
  minutes: number;
  hpLost: number;
  xp: number;
}

// 两次提交之间的委托算一场战役，提交时结算
export type CampaignGrade = 'blitz' | 'steady' | 'siege' | 'expedition';

export interface Campaign {
  startTs: number;
  lastTs: number;
  quests: number;
  hard: number;
  unfinished: number;
  slain: number;
  fails: number;
  lines: number;
  xp: number;
  // 模块 → 委托数
  areas: Record<string, number>;
  // 每个委托一行：时间、地点、评级，结算时放进明细
  entries: { ts: number; area: string; grade: QuestGrade; xp: number }[];
}

// 一天的统计；凌晨 4 点换日，换日时写一条章节战报
export interface DayStats {
  date: string;
  quests: number;
  campaigns: number;
  slain: number;
  fails: number;
  lines: number;
  xp: number;
  // 当天失败次数最多的那只怪
  hardest: { name: string; area: string; fails: number } | null;
}

export interface LogEntry {
  id: number;
  ts: number;
  text: string;
  kind: 'combat' | 'explore' | 'rest' | 'meta';
  // 委托小结行附带的明细，侧栏展开时显示
  detail?: string[];
}

export interface GameState {
  v: 1;
  lang: Lang;
  hero: Hero | null;
  log: LogEntry[];
  logSeq: number;
  // 按 sessionId 分开：正在等待批准的会话（值为开始等待的时间）和进行中的回合
  waiting: Record<string, number>;
  quests: Record<string, Quest>;
  area: string;
  project: string;
  lastQuest: QuestSummary | null;
  foes: Foe[];
  campaign: Campaign | null;
  today: DayStats | null;
  // 多个 VS Code 窗口共用一份存档时的进度：events.jsonl 读到的字节、每个仓库处理到的 reflog 时间
  sync?: { eventsOffset: number; gitSeen: Record<string, number> };
}

export type GameEvent =
  | { kind: 'create'; name: string; raceId: RaceId; classId: ClassId }
  | { kind: 'recreate' }
  | { kind: 'lang'; lang: Lang }
  | { kind: 'typing'; chars: number }
  | { kind: 'prompt'; source: string; sessionId?: string; length: number }
  | {
      kind: 'tool';
      source: string;
      sessionId?: string;
      category: 'read' | 'edit' | 'bash' | 'other';
      module?: string;
      project?: string;
      writes?: boolean;
      cmdKind?: CmdKind;
      lines?: number;
      fileName?: string;
      failed?: boolean;
      exitCode?: number;
      durationMs?: number;
    }
  | { kind: 'permission'; source: string; sessionId?: string; toolName?: string }
  | { kind: 'ally'; source: string; sessionId?: string }
  | { kind: 'stop'; source: string; sessionId?: string; sparse?: boolean }
  | { kind: 'session-start'; source: string; sessionId?: string }
  | { kind: 'session-end'; source: string; sessionId?: string }
  | { kind: 'commit'; hash: string; message: string };

export type Rng = () => number;
