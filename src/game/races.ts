import { CLASSES } from './classes';
import { emptyScores } from './dice';
import type { Ability, AbilityScores, ClassId, Lang, RaceId } from './types';

export interface RaceDef {
  id: RaceId;
  zh: string;
  en: string;
  asiText: { zh: string; en: string };
  traits: { zh: string; en: string }[];
}

export const RACE_ORDER: RaceId[] = [
  'human',
  'elf',
  'dwarf',
  'halfling',
  'dragonborn',
  'gnome',
  'halfElf',
  'halfOrc',
  'tiefling',
];

export const RACES: Record<RaceId, RaceDef> = {
  human: {
    id: 'human',
    zh: '人类',
    en: 'Human',
    asiText: { zh: '全部属性 +1', en: '+1 all abilities' },
    traits: [
      { zh: '各项属性 +1。', en: '+1 to every ability.' },
      { zh: '没有额外的战斗修正。', en: 'No extra combat modifier.' },
    ],
  },
  elf: {
    id: 'elf',
    zh: '精灵',
    en: 'Elf',
    asiText: { zh: '敏捷 +2，智力 +1（高等精灵）', en: '+2 DEX, +1 INT (High Elf)' },
    traits: [
      { zh: '敏锐感官：探索检定有优势。', en: 'Keen senses: advantage on the exploration check.' },
      { zh: '黑暗视觉：区域名始终可见。', en: 'Darkvision: the area name stays visible.' },
    ],
  },
  dwarf: {
    id: 'dwarf',
    zh: '矮人',
    en: 'Dwarf',
    asiText: { zh: '体质 +2，感知 +1（丘陵矮人）', en: '+2 CON, +1 WIS (Hill Dwarf)' },
    traits: [
      { zh: '丘陵矮人：每一级额外 +1 生命。', en: 'Hill Dwarf: +1 HP per level.' },
      { zh: '坚韧：AC +1。', en: 'Stout: +1 AC.' },
    ],
  },
  halfling: {
    id: 'halfling',
    zh: '半身人',
    en: 'Halfling',
    asiText: { zh: '敏捷 +2，魅力 +1（轻足半身人）', en: '+2 DEX, +1 CHA (Lightfoot)' },
    traits: [
      { zh: '幸运：d20 掷出 1 时重掷一次，采用新结果。', en: 'Lucky: reroll a natural 1 and keep the new roll.' },
      { zh: '勇敢：等待指令时不会掉生命。', en: 'Brave: waiting does not cost HP.' },
    ],
  },
  dragonborn: {
    id: 'dragonborn',
    zh: '龙裔',
    en: 'Dragonborn',
    asiText: { zh: '力量 +2，魅力 +1（红龙）', en: '+2 STR, +1 CHA (Red)' },
    traits: [
      { zh: '红龙血统：伤害 +2。', en: 'Red dragon: +2 damage.' },
      { zh: '火焰抗性已算进较高的伤害，不再单算减伤。', en: 'Fire is represented as the damage bonus.' },
    ],
  },
  gnome: {
    id: 'gnome',
    zh: '侏儒',
    en: 'Gnome',
    asiText: { zh: '智力 +2，敏捷 +1（林侏儒）', en: '+2 INT, +1 DEX (Forest Gnome)' },
    traits: [
      { zh: '侏儒狡黠：命令检定 +1。', en: 'Gnome Cunning: +1 on bash checks.' },
      { zh: '智力是主要的检定加值来源之一。', en: 'Intelligence feeds ability checks.' },
    ],
  },
  halfElf: {
    id: 'halfElf',
    zh: '半精灵',
    en: 'Half-Elf',
    asiText: { zh: '魅力 +2，职业两项主属性各 +1', en: '+2 CHA, +1 to two class abilities' },
    traits: [
      { zh: '两项 +1 自动加在职业优先属性上（不含魅力）。', en: 'The two +1s go to the class priorities other than Charisma.' },
      { zh: '妖精血统：探索检定 +1。', en: 'Fey Ancestry: +1 on the exploration check.' },
    ],
  },
  halfOrc: {
    id: 'halfOrc',
    zh: '半兽人',
    en: 'Half-Orc',
    asiText: { zh: '力量 +2，体质 +1', en: '+2 STR, +1 CON' },
    traits: [
      { zh: '不屈勇毅：生命本会降到 0 时改为 1，升级后恢复。', en: 'Relentless Endurance: drop to 1 HP instead of 0. Returns on level-up.' },
      { zh: '残暴：伤害 +1。', en: 'Savage: +1 damage.' },
    ],
  },
  tiefling: {
    id: 'tiefling',
    zh: '提夫林',
    en: 'Tiefling',
    asiText: { zh: '魅力 +2，智力 +1', en: '+2 CHA, +1 INT' },
    traits: [
      { zh: '地狱遗赠：攻击 +1。', en: 'Infernal Legacy: +1 attack.' },
      { zh: '火焰抗性：受到的伤害 -1（至少为 1）。', en: 'Hellish Resistance: incoming damage -1 (minimum 1).' },
    ],
  },
};

const ASI: Record<RaceId, Partial<AbilityScores>> = {
  human: { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 },
  elf: { dex: 2, int: 1 },
  dwarf: { con: 2, wis: 1 },
  halfling: { dex: 2, cha: 1 },
  dragonborn: { str: 2, cha: 1 },
  gnome: { int: 2, dex: 1 },
  halfElf: { cha: 2 },
  halfOrc: { str: 2, con: 1 },
  tiefling: { cha: 2, int: 1 },
};

const STANDARD = [15, 14, 13, 12, 10, 8];

export function raceName(id: RaceId, lang: Lang): string {
  return lang === 'zh' ? RACES[id].zh : RACES[id].en;
}

export function assignScores(classId: ClassId, raceId: RaceId): AbilityScores {
  const scores = emptyScores();
  CLASSES[classId].priorities.forEach((ability, index) => {
    scores[ability] = STANDARD[index];
  });
  for (const ability of Object.keys(ASI[raceId]) as Ability[]) scores[ability] += ASI[raceId][ability] ?? 0;
  if (raceId === 'halfElf') {
    for (const ability of CLASSES[classId].priorities.filter((item) => item !== 'cha').slice(0, 2)) scores[ability] += 1;
  }
  for (const ability of Object.keys(scores) as Ability[]) scores[ability] = Math.min(20, scores[ability]);
  return scores;
}
