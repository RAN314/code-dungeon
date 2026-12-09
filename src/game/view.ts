import { ABILITIES, type Ability, type Lang } from './types';
import { CLASSES, CLASS_ORDER, className } from './classes';
import { abilityLabel, abilityMod, fmtMod, xpToNext } from './dice';
import { heroTitle, sheetLine } from './hero';
import { foeName, sizeName } from './foes';
import { RACE_ORDER, RACES, raceName } from './races';
import { CHARS_PER_INSPIRATION, INSPIRATION_FOR_SHIELD, dayKey, gradeName, heroStatus, statusLabel } from './engine';
import type { GameState, QuestGrade } from './types';

export interface Card {
  id: string;
  name: string;
  asi: string;
  lines: string[];
}

export interface ViewModel {
  lang: Lang;
  phase: 'create' | 'play';
  ui: Record<string, string>;
  races: Card[];
  classes: Card[];
  abilities: { id: Ability; label: string }[];
  hero: null | {
    title: string;
    hp: number;
    maxHp: number;
    xp: number;
    xpNext: string;
    name: string;
    race: string;
    className: string;
    classId: string;
    raceId: string;
    level: number;
    inspiration: number;
    scores: { id: Ability; label: string; score: number; mod: string }[];
    line: string;
    status: string;
    statusMode: 'waiting' | 'adventuring' | 'resting';
    shieldReady: boolean;
    area: string;
    // 最近有动静的那个进行中委托；others 是其余会话里还在进行的委托数
    quest: null | {
      size: string;
      area: string;
      scouts: number;
      strikes: number;
      lines: number;
      commands: number;
      fails: number;
      slain: number;
      minutes: number;
      others: number;
    };
    foes: { name: string; area: string; fails: number; elite: boolean }[];
    // 提交前攒下的委托；提交时结算
    campaign: null | { quests: number; minutes: number; slain: number; fails: number; areas: string[] };
    today: null | { quests: number; campaigns: number; slain: number; lines: number; xp: number };
    lastQuest: null | {
      size: string;
      grade: QuestGrade;
      gradeName: string;
      area: string;
      strikes: number;
      lines: number;
      fails: number;
      slain: number;
      minutes: number;
      xp: number;
    };
  };
  log: { id: number; ts?: number; text: string; kind: string; detail?: string[] }[];
  rules: { charsPerInspiration: number; shieldCost: number };
}

export function uiText(lang: Lang): Record<string, string> {
  if (lang === 'en') {
    return {
      title: 'CODE DUNGEON',
      create: 'Create character',
      name: 'Name',
      race: 'Race',
      class: 'Class',
      start: 'Enter',
      lang: '中文',
      log: 'LOG',
      stats: 'Stats',
      empty: 'No entries yet. Finish a working turn, commit, or run the simulate command.',
      area: 'area',
      none: '—',
      recreate: 'new character',
      inspiration: 'inspiration',
    };
  }
  return {
    title: 'CODE DUNGEON',
    create: '创建角色',
    name: '姓名',
    race: '种族',
    class: '职业',
    start: '进入地城',
    lang: 'EN',
    log: '日志',
    stats: '属性',
    empty: '尚无记录。工作回合结束、提交，或运行“模拟一轮冒险事件”。',
    area: '当前区域',
    none: '—',
    recreate: '重选角色',
    inspiration: '灵感',
  };
}

export function buildView(state: GameState): ViewModel {
  const lang = state.lang;
  const hero = state.hero;
  return {
    lang,
    phase: hero ? 'play' : 'create',
    ui: uiText(lang),
    races: RACE_ORDER.map((id) => ({
      id,
      name: raceName(id, lang),
      asi: lang === 'zh' ? RACES[id].asiText.zh : RACES[id].asiText.en,
      lines: RACES[id].traits.map((trait) => (lang === 'zh' ? trait.zh : trait.en)),
    })),
    classes: CLASS_ORDER.map((id) => ({
      id,
      name: className(id, lang),
      asi: lang === 'zh' ? `d${CLASSES[id].hitDie} · 主属性 ${abilityLabel(CLASSES[id].primary, lang)}` : `d${CLASSES[id].hitDie} · ${abilityLabel(CLASSES[id].primary, lang)}`,
      lines: CLASSES[id].traits.map((trait) => (lang === 'zh' ? trait.zh : trait.en)),
    })),
    abilities: ABILITIES.map((id) => ({ id, label: abilityLabel(id, lang) })),
    hero: hero
      ? {
          title: heroTitle(hero, lang),
          name: hero.name,
          race: raceName(hero.raceId, lang),
          className: className(hero.classId, lang),
          classId: hero.classId,
          raceId: hero.raceId,
          level: hero.level,
          hp: hero.hp,
          maxHp: hero.maxHp,
          xp: hero.xp,
          xpNext: hero.level >= 20 ? 'MAX' : String(xpToNext(hero.level)),
          inspiration: hero.inspiration,
          scores: ABILITIES.map((id) => ({
            id,
            label: abilityLabel(id, lang),
            score: hero.scores[id],
            mod: fmtMod(abilityMod(hero.scores[id])),
          })),
          line: sheetLine(hero, lang),
          status: statusLabel(state),
          statusMode: heroStatus(state),
          shieldReady: hero.inspiration >= INSPIRATION_FOR_SHIELD,
          area: state.area,
          quest: currentQuest(state),
          campaign: state.campaign
            ? {
                quests: state.campaign.quests,
                minutes: Math.max(1, Math.round((Date.now() - state.campaign.startTs) / 60000)),
                slain: state.campaign.slain,
                fails: state.campaign.fails,
                areas: Object.entries(state.campaign.areas).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([area]) => area),
              }
            : null,
          // 还没换日的统计才算今天的
          today: state.today && state.today.date === dayKey(Date.now()) ? { quests: state.today.quests, campaigns: state.today.campaigns, slain: state.today.slain, lines: state.today.lines, xp: state.today.xp } : null,
          foes: state.foes.map((foe) => ({ name: foeName(foe.kind, foe.elite, lang), area: foe.area, fails: foe.fails, elite: foe.elite })),
          lastQuest: state.lastQuest
            ? {
                size: sizeName(state.lastQuest.size, lang),
                grade: state.lastQuest.grade,
                gradeName: gradeName(state.lastQuest.grade, lang),
                area: state.lastQuest.area,
                strikes: state.lastQuest.strikes,
                lines: state.lastQuest.lines,
                fails: state.lastQuest.fails,
                slain: state.lastQuest.slain,
                minutes: state.lastQuest.minutes,
                xp: state.lastQuest.xp,
              }
            : null,
        }
      : null,
    log: state.log.slice(-40).reverse().map((entry) => ({ id: entry.id, ts: entry.ts, text: entry.text, kind: entry.kind, detail: entry.detail })),
    rules: { charsPerInspiration: CHARS_PER_INSPIRATION, shieldCost: INSPIRATION_FOR_SHIELD },
  };
}

function currentQuest(state: GameState): NonNullable<ViewModel['hero']>['quest'] {
  const entries = Object.values(state.quests).sort((a, b) => b.lastTs - a.lastTs);
  const quest = entries[0];
  if (!quest) return null;
  return {
    size: sizeName(quest.size, state.lang),
    area: quest.area,
    scouts: quest.scouts,
    strikes: quest.strikes,
    lines: quest.lines,
    commands: quest.commands,
    fails: quest.fails,
    slain: quest.slain,
    minutes: Math.max(0, Math.round((Date.now() - quest.startTs) / 60000)),
    others: entries.length - 1,
  };
}

export function statusText(state: GameState): string {
  const hero = state.hero;
  if (!hero) return state.lang === 'zh' ? '地城 未建卡' : 'Dungeon no hero';
  return `HP ${hero.hp}/${hero.maxHp} Lv${hero.level} ${className(hero.classId, state.lang)} ${statusLabel(state)}`;
}
