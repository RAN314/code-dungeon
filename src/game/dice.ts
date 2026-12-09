import type { Ability, AbilityScores, Lang, Rng } from './types';

export function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function proficiencyBonus(level: number): number {
  return Math.ceil(Math.max(1, level) / 4) + 1;
}

export function fmtMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

export function die(rng: Rng, sides: number): number {
  const x = Math.min(0.999999, Math.max(0, rng()));
  return 1 + Math.floor(x * sides);
}

export function rollDice(rng: Rng, count: number, sides: number): number[] {
  const rolls: number[] = [];
  for (let i = 0; i < count; i++) rolls.push(die(rng, sides));
  return rolls;
}

export function sum(nums: number[]): number {
  return nums.reduce((a, b) => a + b, 0);
}

export function fmtDice(count: number, sides: number, rolls: number[], bonus = 0): string {
  const body = rolls.join('+');
  const total = sum(rolls) + bonus;
  if (bonus === 0) return `${count}d${sides}: ${body}=${total}`;
  return `${count}d${sides}${fmtMod(bonus)}: ${body}${fmtMod(bonus)}=${total}`;
}

export type RollMode = 'normal' | 'advantage' | 'disadvantage';

export interface D20Face {
  from: number;
  value: number;
  lucky: boolean;
}

export interface D20Roll {
  mode: RollMode;
  faces: D20Face[];
  used: number;
}

export function rollD20(rng: Rng, mode: RollMode, lucky: boolean): D20Roll {
  const one = (): D20Face => {
    const from = die(rng, 20);
    if (lucky && from === 1) return { from, value: die(rng, 20), lucky: true };
    return { from, value: from, lucky: false };
  };
  const faces = [one()];
  if (mode !== 'normal') faces.push(one());
  let used = faces[0].value;
  if (mode === 'advantage') used = Math.max(faces[0].value, faces[1].value);
  if (mode === 'disadvantage') used = Math.min(faces[0].value, faces[1].value);
  return { mode, faces, used };
}

export function fmtD20(roll: D20Roll, bonus: number, lang: Lang): string {
  const mode =
    roll.mode === 'advantage'
      ? lang === 'zh'
        ? '优势'
        : 'adv'
      : roll.mode === 'disadvantage'
        ? lang === 'zh'
          ? '劣势'
          : 'dis'
        : '';
  const face = (f: D20Face) => (f.lucky ? `${f.from}→${f.value}` : `${f.value}`);
  const shown = roll.faces.map(face).join(',');
  const total = roll.used + bonus;
  const prefix = mode ? `d20(${mode})` : 'd20';
  if (roll.mode === 'normal') return `${prefix}: ${shown}${fmtMod(bonus)}=${total}`;
  return `${prefix}: ${shown} → ${roll.used}${fmtMod(bonus)}=${total}`;
}

export function emptyScores(): AbilityScores {
  return { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 };
}

export function xpToNext(level: number): number {
  if (level >= 20) return Number.POSITIVE_INFINITY;
  return 40 * level;
}

export function todayStamp(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function clip(text: string | undefined, max = 80): string {
  if (!text) return '';
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

export function hashText(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export function modeLabel(adv: boolean, dis: boolean): RollMode {
  if (adv === dis) return 'normal';
  return adv ? 'advantage' : 'disadvantage';
}

export function abilityLabel(ability: Ability, lang: Lang): string {
  const zh: Record<Ability, string> = {
    str: '力量',
    dex: '敏捷',
    con: '体质',
    int: '智力',
    wis: '感知',
    cha: '魅力',
  };
  const en: Record<Ability, string> = {
    str: 'STR',
    dex: 'DEX',
    con: 'CON',
    int: 'INT',
    wis: 'WIS',
    cha: 'CHA',
  };
  return lang === 'zh' ? zh[ability] : en[ability];
}

export function damageLabel(type: string, lang: Lang): string {
  const zh: Record<string, string> = {
    slashing: '挥砍',
    piercing: '穿刺',
    bludgeoning: '钝击',
    fire: '火焰',
    cold: '寒冷',
    lightning: '闪电',
    poison: '毒素',
    acid: '强酸',
    necrotic: '黯蚀',
    radiant: '光耀',
    psychic: '心灵',
    force: '力场',
  };
  return lang === 'zh' ? zh[type] ?? type : type;
}
