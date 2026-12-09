import type { Ability, ClassId, Lang } from './types';

export interface ClassDef {
  id: ClassId;
  zh: string;
  en: string;
  hitDie: number;
  primary: Ability;
  priorities: Ability[];
  traits: { zh: string; en: string }[];
}

export const CLASS_ORDER: ClassId[] = [
  'barbarian',
  'bard',
  'cleric',
  'druid',
  'fighter',
  'monk',
  'paladin',
  'ranger',
  'rogue',
  'sorcerer',
  'warlock',
  'wizard',
];

export const CLASSES: Record<ClassId, ClassDef> = {
  barbarian: {
    id: 'barbarian',
    zh: '野蛮人',
    en: 'Barbarian',
    hitDie: 12,
    primary: 'str',
    priorities: ['str', 'con', 'dex', 'wis', 'cha', 'int'],
    traits: [
      { zh: '生命骰 d12，攻击用力量。', en: 'd12 hit die. Attacks use Strength.' },
      { zh: '狂暴：每次伤害 +2。', en: 'Rage: +2 damage.' },
    ],
  },
  bard: {
    id: 'bard',
    zh: '吟游诗人',
    en: 'Bard',
    hitDie: 8,
    primary: 'cha',
    priorities: ['cha', 'dex', 'con', 'wis', 'int', 'str'],
    traits: [
      { zh: '生命骰 d8，攻击和检定用魅力。', en: 'd8 hit die. Attacks and checks use Charisma.' },
      { zh: '全能：检定 +1。', en: 'Jack of All Trades: +1 on checks.' },
    ],
  },
  cleric: {
    id: 'cleric',
    zh: '牧师',
    en: 'Cleric',
    hitDie: 8,
    primary: 'wis',
    priorities: ['wis', 'con', 'str', 'cha', 'dex', 'int'],
    traits: [
      { zh: '生命骰 d8，攻击用感知。', en: 'd8 hit die. Attacks use Wisdom.' },
      { zh: '治疗：花费灵感治疗时额外 +2。', en: 'Healing: +2 when inspiration is spent to heal.' },
    ],
  },
  druid: {
    id: 'druid',
    zh: '德鲁伊',
    en: 'Druid',
    hitDie: 8,
    primary: 'wis',
    priorities: ['wis', 'con', 'dex', 'int', 'cha', 'str'],
    traits: [
      { zh: '生命骰 d8，攻击用感知。', en: 'd8 hit die. Attacks use Wisdom.' },
      { zh: '野性：花费灵感治疗时额外 +2。', en: 'Wild healing: +2 when inspiration is spent to heal.' },
    ],
  },
  fighter: {
    id: 'fighter',
    zh: '战士',
    en: 'Fighter',
    hitDie: 10,
    primary: 'str',
    priorities: ['str', 'con', 'dex', 'wis', 'cha', 'int'],
    traits: [
      { zh: '生命骰 d10，攻击用力量。', en: 'd10 hit die. Attacks use Strength.' },
      { zh: '战斗风格：攻击 +1。', en: 'Fighting Style: +1 to attacks.' },
    ],
  },
  monk: {
    id: 'monk',
    zh: '武僧',
    en: 'Monk',
    hitDie: 8,
    primary: 'dex',
    priorities: ['dex', 'wis', 'con', 'str', 'cha', 'int'],
    traits: [
      { zh: '生命骰 d8，攻击用敏捷。', en: 'd8 hit die. Attacks use Dexterity.' },
      { zh: '无甲防御：AC +2。', en: 'Unarmored Defense: +2 AC.' },
    ],
  },
  paladin: {
    id: 'paladin',
    zh: '圣武士',
    en: 'Paladin',
    hitDie: 10,
    primary: 'str',
    priorities: ['str', 'cha', 'con', 'wis', 'dex', 'int'],
    traits: [
      { zh: '生命骰 d10，攻击用力量。', en: 'd10 hit die. Attacks use Strength.' },
      { zh: '至圣斩：伤害 +2。', en: 'Divine Smite: +2 damage.' },
    ],
  },
  ranger: {
    id: 'ranger',
    zh: '游侠',
    en: 'Ranger',
    hitDie: 10,
    primary: 'dex',
    priorities: ['dex', 'wis', 'con', 'str', 'int', 'cha'],
    traits: [
      { zh: '生命骰 d10，攻击用敏捷。', en: 'd10 hit die. Attacks use Dexterity.' },
      { zh: '宿敌：本回合有阅读时攻击 +1。', en: 'Favored enemy: +1 attack if the turn included a read.' },
    ],
  },
  rogue: {
    id: 'rogue',
    zh: '游荡者',
    en: 'Rogue',
    hitDie: 8,
    primary: 'dex',
    priorities: ['dex', 'int', 'con', 'cha', 'wis', 'str'],
    traits: [
      { zh: '生命骰 d8，攻击用敏捷。', en: 'd8 hit die. Attacks use Dexterity.' },
      { zh: '偷袭：阅读不少于编辑时伤害 +1d6。', en: 'Sneak Attack: +1d6 when reads are at least edits.' },
    ],
  },
  sorcerer: {
    id: 'sorcerer',
    zh: '术士',
    en: 'Sorcerer',
    hitDie: 6,
    primary: 'cha',
    priorities: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
    traits: [
      { zh: '生命骰 d6，攻击用魅力。', en: 'd6 hit die. Attacks use Charisma.' },
      { zh: '元魔：伤害 +1。', en: 'Metamagic: +1 damage.' },
    ],
  },
  warlock: {
    id: 'warlock',
    zh: '邪术师',
    en: 'Warlock',
    hitDie: 8,
    primary: 'cha',
    priorities: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
    traits: [
      { zh: '生命骰 d8，攻击用魅力。', en: 'd8 hit die. Attacks use Charisma.' },
      { zh: '魔能爆：伤害 +1。', en: 'Eldritch Blast: +1 damage.' },
    ],
  },
  wizard: {
    id: 'wizard',
    zh: '法师',
    en: 'Wizard',
    hitDie: 6,
    primary: 'int',
    priorities: ['int', 'con', 'dex', 'wis', 'cha', 'str'],
    traits: [
      { zh: '生命骰 d6，攻击用智力。', en: 'd6 hit die. Attacks use Intelligence.' },
      { zh: '奥术：检定 +1。', en: 'Arcane: +1 on checks.' },
    ],
  },
};

export function className(id: ClassId, lang: Lang): string {
  return lang === 'zh' ? CLASSES[id].zh : CLASSES[id].en;
}
