import type { CmdKind, Lang, QuestSize } from './types';

// 每类命令失败对应一种怪物
const FOE_NAMES: Record<CmdKind, { zh: string; en: string }> = {
  test: { zh: '测试魔像', en: 'Test Golem' },
  build: { zh: '编译石像鬼', en: 'Build Gargoyle' },
  lint: { zh: '格式小鬼', en: 'Lint Imp' },
  install: { zh: '依赖九头蛇', en: 'Dependency Hydra' },
  git: { zh: '合并幽灵', en: 'Merge Wraith' },
  run: { zh: '运行时鬼火', en: 'Runtime Wisp' },
  other: { zh: '无名阴影', en: 'Nameless Shade' },
};

export function foeName(kind: CmdKind, elite: boolean, lang: Lang): string {
  const base = lang === 'zh' ? FOE_NAMES[kind].zh : FOE_NAMES[kind].en;
  if (!elite) return base;
  return lang === 'zh' ? `精英${base}` : `Elite ${base}`;
}

// 失败这么多次升格为精英
export const ELITE_AFTER = 3;

export function questSize(promptLength: number): QuestSize {
  if (promptLength < 20) return 'errand';
  if (promptLength < 100) return 'normal';
  if (promptLength < 400) return 'large';
  return 'epic';
}

export function sizeName(size: QuestSize, lang: Lang): string {
  const names: Record<QuestSize, [string, string]> = {
    errand: ['跑腿', 'errand'],
    normal: ['普通', 'normal'],
    large: ['大型', 'large'],
    epic: ['史诗', 'epic'],
  };
  return lang === 'zh' ? names[size][0] : names[size][1];
}

// 委托完成的基础经验
export const SIZE_XP: Record<QuestSize, number> = { errand: 4, normal: 10, large: 20, epic: 35 };
