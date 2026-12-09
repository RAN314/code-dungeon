import { CLASSES, className } from './classes';
import { abilityMod, fmtMod, proficiencyBonus, xpToNext } from './dice';
import { assignScores, raceName } from './races';
import type { Ability, ClassId, Hero, Lang, RaceId } from './types';

export function buildHero(input: { name: string; raceId: RaceId; classId: ClassId }): Hero {
  const scores = assignScores(input.classId, input.raceId);
  const hero: Hero = {
    name: (input.name || '旅者').trim().slice(0, 24) || '旅者',
    raceId: input.raceId,
    classId: input.classId,
    level: 1,
    xp: 0,
    hp: 1,
    maxHp: 1,
    scores,
    inspiration: 0,
    typingBank: 0,
    typeStreak: 0,
    relentlessReady: input.raceId === 'halfOrc',
    visited: [],
  };
  hero.maxHp = computeMaxHp(hero);
  hero.hp = hero.maxHp;
  return hero;
}

export function computeMaxHp(hero: Pick<Hero, 'classId' | 'level' | 'scores' | 'raceId'>): number {
  const die = CLASSES[hero.classId].hitDie;
  const con = abilityMod(hero.scores.con);
  let hp = die + con;
  const per = Math.max(1, Math.floor(die / 2) + 1 + con);
  if (hero.level > 1) hp += per * (hero.level - 1);
  if (hero.raceId === 'dwarf') hp += hero.level;
  return Math.max(1, hp);
}

export function armorClass(hero: Hero): number {
  let ac = 10 + abilityMod(hero.scores.dex);
  if (hero.classId === 'monk') ac += 2;
  if (hero.raceId === 'dwarf') ac += 1;
  return ac;
}

export function attackBonus(hero: Hero, reads: number): number {
  const ability = CLASSES[hero.classId].primary;
  let bonus = abilityMod(hero.scores[ability]) + proficiencyBonus(hero.level);
  if (hero.classId === 'fighter') bonus += 1;
  if (hero.classId === 'ranger' && reads > 0) bonus += 1;
  if (hero.raceId === 'tiefling') bonus += 1;
  return bonus;
}

export function checkBonus(hero: Hero, kind: 'explore' | 'bash'): number {
  const ability: Ability = kind === 'bash' ? 'dex' : 'wis';
  let bonus = abilityMod(hero.scores[ability]);
  if (hero.classId === 'bard' || hero.classId === 'wizard') bonus += 1;
  if (hero.raceId === 'gnome' && kind === 'bash') bonus += 1;
  if (hero.raceId === 'halfElf' && kind === 'explore') bonus += 1;
  if (CLASSES[hero.classId].primary === ability) bonus += proficiencyBonus(hero.level);
  return bonus;
}

export function gainLevel(hero: Hero): void {
  if (hero.level >= 20) return;
  const before = hero.maxHp;
  hero.level += 1;
  if (hero.level === 4 || hero.level === 8 || hero.level === 12 || hero.level === 16 || hero.level === 19) {
    const ability = CLASSES[hero.classId].primary;
    hero.scores[ability] = Math.min(20, hero.scores[ability] + 1);
  }
  hero.maxHp = computeMaxHp(hero);
  hero.hp = Math.min(hero.maxHp, hero.hp + Math.max(0, hero.maxHp - before));
  if (hero.raceId === 'halfOrc') hero.relentlessReady = true;
}

export function grantXp(hero: Hero, amount: number): number[] {
  const gained: number[] = [];
  if (amount <= 0 || hero.level >= 20) return gained;
  hero.xp += amount;
  while (hero.level < 20 && hero.xp >= xpToNext(hero.level)) {
    hero.xp -= xpToNext(hero.level);
    gainLevel(hero);
    gained.push(hero.level);
  }
  return gained;
}

export function heroTitle(hero: Hero, lang: Lang): string {
  return `${hero.name}  ${raceName(hero.raceId, lang)} ${className(hero.classId, lang)} Lv${hero.level}`;
}

export function sheetLine(hero: Hero, lang: Lang): string {
  return `${lang === 'zh' ? '熟练' : 'prof'} ${fmtMod(proficiencyBonus(hero.level))}  AC ${armorClass(hero)}`;
}

export { abilityMod, proficiencyBonus };
