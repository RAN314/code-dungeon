import assert from 'node:assert/strict';
import * as fs from 'fs';
import test from 'node:test';
import { commandWrites, moduleFromCommand, moduleFromPath, projectName } from '../src/game/dungeon';
import { abilityMod, proficiencyBonus } from '../src/game/dice';
import { STALE_MS, campaignGrade, dayKey, emptyState, promptInspiration, reduce, statusLabel } from '../src/game/engine';
import { buildHero, computeMaxHp, grantXp } from '../src/game/hero';
import { claudeEvents, hasOurHooks, mergeHookFile, removeOurHooks } from '../src/game/hooksConfig';
import { mapHookRecord, toolCategory } from '../src/game/mappers';
import type { GameEvent } from '../src/game/types';

const rng = () => 0.8;

function run(events: GameEvent[]) {
  let state = reduce(emptyState('zh'), { kind: 'create', name: '旅者', raceId: 'human', classId: 'fighter' }, rng);
  for (const event of events) state = reduce(state, event, rng);
  return state;
}

test('scores, modifiers, and HP follow the class and race', () => {
  assert.equal(abilityMod(16), 3);
  assert.equal(proficiencyBonus(1), 2);
  assert.equal(proficiencyBonus(5), 3);
  const human = buildHero({ name: '旅者', raceId: 'human', classId: 'fighter' });
  assert.equal(human.scores.str, 16);
  assert.equal(human.maxHp, 10 + abilityMod(human.scores.con));
  const orc = buildHero({ name: '旅者', raceId: 'halfOrc', classId: 'barbarian' });
  assert.equal(orc.scores.str, 17);
  assert.equal(orc.scores.con, 15);
  assert.equal(orc.hp, orc.maxHp);
  const before = orc.maxHp;
  grantXp(orc, 40);
  assert.equal(orc.level, 2);
  assert.ok(orc.maxHp > before);
  assert.equal(computeMaxHp(orc), orc.maxHp);
});

test('module path is the folder, not the file', () => {
  assert.equal(moduleFromPath('src/auth/login.ts'), 'src/auth');
  assert.equal(moduleFromPath('/work/code-dungeon/src/auth/login.ts', '/work/code-dungeon'), 'src/auth');
  assert.equal(moduleFromPath('README.md'), '.');
});

test('prompt length adds inspiration and the text is not stored', () => {
  assert.equal(promptInspiration(4), 0);
  assert.equal(promptInspiration(86), 2);
  const quiet = run([{ kind: 'prompt', source: 'claude', length: 4 }]);
  assert.equal(quiet.hero?.inspiration, 0);
  const loud = run([{ kind: 'prompt', source: 'claude', length: 86 }]);
  assert.equal(loud.hero?.inspiration, 2);
  assert.equal(JSON.stringify(loud).includes('继续'), false);
});

const log = (state: { log: { text: string }[] }) => state.log.map((entry) => entry.text).join('\n');

test('a quest: tools add up quietly and Stop writes one summary', () => {
  let state = run([
    { kind: 'prompt', source: 'claude', length: 86 },
    { kind: 'tool', source: 'claude', category: 'read', module: 'src/auth' },
    { kind: 'tool', source: 'claude', category: 'edit', module: 'src/auth', lines: 12 },
    { kind: 'tool', source: 'claude', category: 'bash', module: 'src/auth', cmdKind: 'test' },
    { kind: 'tool', source: 'claude', category: 'other', module: 'src/auth' },
  ]);
  assert.equal(statusLabel(state), '委托进行中');
  assert.equal(state.log.some((entry) => entry.text.startsWith('委托')), false);
  state = reduce(state, { kind: 'stop', source: 'claude' }, rng);
  assert.match(log(state), /委托 · 普通 · 顺利 · src\/auth · 侦察 1 · 出招 1 · 12 行 · 命令 1 · 1 分钟/);
  assert.equal(state.lastQuest?.grade, 'smooth');
  assert.equal(state.lastQuest?.xp, 12);
  assert.equal(statusLabel(state), '休息中');
});

test('each quest keeps a detail of files edited, modules read, and commands run', () => {
  const state = run([
    { kind: 'prompt', source: 'claude', length: 86 },
    { kind: 'tool', source: 'claude', category: 'read', module: 'src/auth' },
    { kind: 'tool', source: 'claude', category: 'read', module: 'src/auth' },
    { kind: 'tool', source: 'claude', category: 'read', module: 'src/db' },
    { kind: 'tool', source: 'claude', category: 'edit', module: 'src/auth', fileName: 'login.ts', lines: 12 },
    { kind: 'tool', source: 'claude', category: 'edit', module: 'src/auth', fileName: 'login.ts', lines: 3 },
    { kind: 'tool', source: 'claude', category: 'bash', cmdKind: 'test', failed: true },
    { kind: 'tool', source: 'claude', category: 'bash', cmdKind: 'test' },
    { kind: 'tool', source: 'claude', category: 'bash', cmdKind: 'git' },
    { kind: 'stop', source: 'claude' },
  ]);
  const summary = state.log.find((entry) => entry.text.startsWith('委托'));
  assert.deepEqual(summary?.detail, ['改 src/auth/login.ts +15 行', '看 src/auth ×2 · src/db', '测试 通过 1 · 失败 1', 'git 通过 1']);
});

test('chat-only turns are logged as asking around, not as quests', () => {
  const state = run([{ kind: 'prompt', source: 'claude', length: 30 }, { kind: 'stop', source: 'claude' }]);
  assert.equal(state.log.some((entry) => entry.text.startsWith('委托')), false);
  assert.match(log(state), /打听消息 · \d+ 秒/);
  assert.equal(state.lastQuest, null);
  assert.equal(state.hero?.xp, 0);
});

test('a failing command spawns a foe; the next passing run of the same kind defeats it', () => {
  const test = (failed?: boolean): GameEvent => ({ kind: 'tool', source: 'claude', category: 'bash', module: 'src/auth', cmdKind: 'test', failed, exitCode: failed ? 1 : undefined });
  let state = run([{ kind: 'prompt', source: 'claude', length: 20 }, { kind: 'tool', source: 'claude', category: 'read', module: 'src/auth' }]);
  const hp = state.hero!.hp;
  state = reduce(state, test(true), rng);
  assert.equal(state.foes.length, 1);
  assert.match(log(state), /出现 测试魔像 · src\/auth · exit 1 · 受伤 4/);
  assert.equal(state.hero!.hp, hp - 4);
  state = reduce(state, { kind: 'tool', source: 'claude', category: 'bash', cmdKind: 'build' }, rng);
  assert.equal(state.foes.length, 1);
  state = reduce(state, test(true), rng);
  state = reduce(state, test(true), rng);
  assert.equal(state.foes[0].elite, true);
  assert.match(log(state), /测试魔像升格为精英 · 已失败 3 次/);
  state = reduce(state, { kind: 'stop', source: 'claude' }, rng);
  assert.match(log(state), /委托 · 普通 · 未完成/);
  assert.equal(state.foes.length, 1);
  state = reduce(state, { kind: 'prompt', source: 'claude', length: 20 }, rng);
  state = reduce(state, test(), rng);
  assert.equal(state.foes.length, 0);
  assert.match(log(state), /击败 精英测试魔像 · 失败 3 次后修好 · 经验 \+65/);
  state = reduce(state, { kind: 'stop', source: 'claude' }, rng);
  assert.equal(state.lastQuest?.grade, 'smooth');
});

test('grep-style failures do not spawn foes, and inspiration blocks the first hit', () => {
  let state = run([{ kind: 'prompt', source: 'claude', length: 200 }]);
  state = reduce(state, { kind: 'tool', source: 'claude', category: 'bash', cmdKind: 'other', failed: true }, rng);
  assert.equal(state.foes.length, 0);
  const hp = state.hero!.hp;
  state = reduce(state, { kind: 'tool', source: 'claude', category: 'bash', cmdKind: 'build', failed: true, exitCode: 2 }, rng);
  assert.match(log(state), /出现 编译石像鬼 · exit 2 · 灵感 -2 挡下/);
  assert.equal(state.hero!.hp, hp);
  assert.equal(state.hero!.inspiration, 1);
});

test('big edits are critical strikes', () => {
  const state = run([{ kind: 'prompt', source: 'claude', length: 20 }, { kind: 'tool', source: 'claude', category: 'edit', module: 'src/ui', lines: 120 }]);
  assert.match(log(state), /重击 · 一次改了 120 行 · src\/ui/);
});

test('sessions keep their own quests: one Stop does not end another session', () => {
  let state = run([
    { kind: 'prompt', source: 'claude', sessionId: 'a', length: 20 },
    { kind: 'tool', source: 'claude', sessionId: 'a', category: 'read', module: 'src/a' },
    { kind: 'prompt', source: 'claude', sessionId: 'b', length: 20 },
    { kind: 'tool', source: 'claude', sessionId: 'b', category: 'read', module: 'src/b' },
    { kind: 'tool', source: 'claude', sessionId: 'a', category: 'edit', module: 'src/a' },
    { kind: 'permission', source: 'claude', sessionId: 'b', toolName: 'AskUserQuestion' },
  ]);
  assert.deepEqual(Object.keys(state.quests).sort(), ['a', 'b']);
  assert.equal(statusLabel(state), '等你回话');
  assert.match(log(state), /NPC 在等你回话/);
  state = reduce(state, { kind: 'tool', source: 'claude', sessionId: 'a', category: 'read', module: 'src/a' }, rng);
  assert.equal(statusLabel(state), '等你回话');
  state = reduce(state, { kind: 'stop', source: 'claude', sessionId: 'a' }, rng);
  assert.deepEqual(Object.keys(state.quests), ['b']);
  assert.equal(state.lastQuest?.area, 'src/a');
  state = reduce(state, { kind: 'tool', source: 'claude', sessionId: 'b', category: 'edit', module: 'src/b' }, rng);
  assert.equal(statusLabel(state), '委托进行中');
  assert.equal(state.quests.b.waited, true);
  state = reduce(state, { kind: 'stop', source: 'claude', sessionId: 'b' }, rng);
  assert.deepEqual(state.quests, {});
  assert.equal(statusLabel(state), '休息中');
});

test('a session that never sends Stop is settled after it goes quiet', () => {
  let state = run([
    { kind: 'prompt', source: 'claude', sessionId: 'gone', length: 20 },
    { kind: 'tool', source: 'claude', sessionId: 'gone', category: 'read', module: 'src/a' },
    { kind: 'permission', source: 'claude', sessionId: 'gone' },
  ]);
  state.quests.gone.lastTs -= STALE_MS + 1000;
  state.waiting.gone -= STALE_MS + 1000;
  state = reduce(state, { kind: 'tool', source: 'claude', sessionId: 'live', category: 'read', module: 'src/b' }, rng);
  assert.deepEqual(Object.keys(state.quests), ['live']);
  assert.deepEqual(state.waiting, {});
  assert.equal(state.lastQuest?.area, 'src/a');
});

test('falling to a foe leaves the hero at half HP and the foe in place', () => {
  let state = run([{ kind: 'prompt', source: 'claude', length: 20 }]);
  state.hero!.hp = 1;
  state = reduce(state, { kind: 'tool', source: 'claude', category: 'bash', cmdKind: 'test', failed: true }, rng);
  assert.equal(state.hero?.hp, Math.floor((state.hero?.maxHp ?? 0) / 2));
  assert.equal(state.foes.length, 1);
  assert.match(log(state), /倒下 · 被测试魔像击倒/);
});

test('permission waits until the next tool', () => {
  let state = run([{ kind: 'prompt', source: 'claude', length: 20 }, { kind: 'permission', source: 'claude' }]);
  assert.deepEqual(Object.keys(state.waiting), ['default']);
  assert.equal(statusLabel(state), '等你回话');
  state = reduce(state, { kind: 'tool', source: 'claude', category: 'edit', module: 'src/db' }, rng);
  assert.deepEqual(state.waiting, {});
  assert.equal(statusLabel(state), '委托进行中');
});

test('typing grants inspiration and does not log the characters', () => {
  const state = run([{ kind: 'typing', chars: 40 }]);
  assert.equal(state.hero && state.hero.inspiration >= 1, true);
  assert.equal(state.log.some((entry) => entry.text.includes('hello')), false);
});

test('a commit grants bonus XP', () => {
  const before = run([]);
  const xp = before.hero?.xp ?? 0;
  const state = reduce(before, { kind: 'commit', hash: 'abcdef123456', message: 'fix auth' }, rng);
  assert.ok((state.hero?.xp ?? 0) > xp || (state.hero?.level ?? 1) > 1);
  assert.match(state.log.map((entry) => entry.text).join('\n'), /回城交付 abcdef1/);
});

test('one layout: settings no longer offer layout or theme', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')) as {
    contributes: { configuration: { properties: Record<string, unknown> } };
  };
  const props = pkg.contributes.configuration.properties;
  assert.equal('codeDungeon.layout' in props, false);
  assert.equal('codeDungeon.theme' in props, false);
});

test('visited modules stay on the hero', () => {
  const state = run([
    { kind: 'prompt', source: 'claude', length: 20 },
    { kind: 'tool', source: 'claude', category: 'read', module: 'src/auth' },
    { kind: 'tool', source: 'claude', category: 'edit', module: 'src/api' },
    { kind: 'tool', source: 'claude', category: 'bash', module: 'src/db' },
    { kind: 'tool', source: 'claude', category: 'read', module: 'src/auth' },
    { kind: 'stop', source: 'claude' },
  ]);
  assert.deepEqual(state.hero?.visited, ['src/auth', 'src/api', 'src/db']);
  assert.equal(state.lastQuest?.strikes, 1);
});

test('bash without a path uses the project folder', () => {
  assert.equal(projectName('/work/code-dungeon'), 'code-dungeon');
  assert.equal(moduleFromCommand('npm test src/auth/login.test.ts && echo SECRET'), 'src/auth');
  assert.equal(moduleFromCommand('npm test'), '');
  assert.equal(moduleFromCommand("sed -e 's/^ *//' src/docs/guide.md"), 'src/docs');
  assert.equal(moduleFromCommand("sed 's/^ *//' notes.txt"), '');
  const mapped = mapHookRecord({ event: 'PostToolUse', source: 'claude', category: 'bash', cwd: '/work/code-dungeon', project: 'code-dungeon' });
  assert.equal(mapped?.kind, 'tool');
  if (mapped?.kind === 'tool') {
    assert.equal(mapped.module, undefined);
    assert.equal(mapped.project, 'code-dungeon');
  }
  const state = run([
    { kind: 'prompt', source: 'claude', length: 20 },
    { kind: 'tool', source: 'claude', category: 'bash', project: 'code-dungeon' },
    { kind: 'tool', source: 'claude', category: 'bash', project: 'code-dungeon' },
    { kind: 'stop', source: 'claude' },
  ]);
  assert.deepEqual(state.hero?.visited, ['code-dungeon']);
  assert.equal(state.area, 'code-dungeon');
});

test('tool names map to read, edit, and bash, and a writing shell counts as both', () => {
  assert.equal(toolCategory('Read'), 'read');
  assert.equal(toolCategory('Glob'), 'read');
  assert.equal(toolCategory('Grep'), 'read');
  assert.equal(toolCategory('LS'), 'read');
  assert.equal(toolCategory('NotebookRead'), 'read');
  assert.equal(toolCategory('Edit'), 'edit');
  assert.equal(toolCategory('MultiEdit'), 'edit');
  assert.equal(toolCategory('Write'), 'edit');
  assert.equal(toolCategory('NotebookEdit'), 'edit');
  assert.equal(toolCategory('Bash'), 'bash');
  assert.equal(toolCategory('TodoWrite'), 'other');
  assert.equal(toolCategory('KillShell'), 'other');
  const edit = mapHookRecord({
    event: 'PostToolUse',
    source: 'claude',
    toolName: 'Edit',
    category: 'bash',
    file: 'src/auth/login.ts',
    cwd: '/work/code-dungeon',
  });
  assert.equal(edit?.kind, 'tool');
  if (edit?.kind === 'tool') {
    assert.equal(edit.category, 'edit');
    assert.equal(edit.module, 'src/auth');
  }
  assert.equal(commandWrites("sed -i 's/a/b/' src/game/hero.ts"), true);
  assert.equal(commandWrites('echo hi > src/out.txt'), true);
  assert.equal(commandWrites('npm test'), false);
  assert.equal(moduleFromCommand("sed -i 's/a/b/' src/game/hero.ts"), 'src/game');
  const state = run([
    { kind: 'prompt', source: 'claude', length: 12 },
    { kind: 'tool', source: 'claude', category: 'bash', writes: true, module: 'src/game' },
    { kind: 'stop', source: 'claude' },
  ]);
  assert.equal(state.lastQuest?.strikes, 1);
  assert.equal(state.lastQuest?.commands, 1);
  assert.ok(state.hero?.visited.includes('src/game'));
});

test('hook records keep length and drop the prompt', () => {
  const event = mapHookRecord({ source: 'claude', event: 'UserPromptSubmit', prompt: '请把登录改掉', promptLength: 6, sessionId: 'a' });
  assert.equal(event?.kind, 'prompt');
  assert.equal(JSON.stringify(event).includes('登录'), false);
  const events = claudeEvents('/tmp/hook.js');
  assert.equal(events.find((item) => item.name === 'PostToolUse')?.matcher, '.*');
  assert.equal(events.some((item) => item.name === 'PreToolUse'), false);
  assert.ok(events.every((item) => item.handler.async === true));
  const merged = mergeHookFile(mergeHookFile({}, events), events);
  const stopHooks = (merged.hooks?.Stop ?? []).flatMap((group) => group.hooks);
  assert.equal(stopHooks.length, 1);
});

test('removing our hooks keeps other hooks and settings intact', () => {
  const foreign = { type: 'command', command: 'echo other' };
  const settings = mergeHookFile({ model: 'x', hooks: { Stop: [{ hooks: [foreign] }] } }, claudeEvents('/tmp/hook.js'));
  assert.equal(hasOurHooks(settings), true);
  const cleaned = removeOurHooks(settings);
  assert.equal(hasOurHooks(cleaned), false);
  assert.deepEqual(cleaned, { model: 'x', hooks: { Stop: [{ hooks: [foreign] }] } });
  assert.deepEqual(removeOurHooks(mergeHookFile({}, claudeEvents('/tmp/hook.js'))), {});
});

test('quests between commits form a campaign that the commit settles', () => {
  const fail: GameEvent = { kind: 'tool', source: 'claude', category: 'bash', module: 'src/auth', cmdKind: 'test', failed: true };
  const pass: GameEvent = { kind: 'tool', source: 'claude', category: 'bash', module: 'src/auth', cmdKind: 'test' };
  let state = run([
    { kind: 'prompt', source: 'claude', length: 30 },
    { kind: 'tool', source: 'claude', category: 'edit', module: 'src/auth', lines: 10 },
    { kind: 'stop', source: 'claude' },
    { kind: 'prompt', source: 'claude', length: 30 },
    fail,
    pass,
    { kind: 'stop', source: 'claude' },
  ]);
  assert.equal(state.campaign?.quests, 2);
  assert.equal(state.campaign?.hard, 1);
  const level = state.hero!.level;
  state = reduce(state, { kind: 'commit', hash: 'abcdef123456', message: 'fix auth' }, rng);
  const entry = state.log[state.log.length - 1].text.startsWith('战役') ? state.log[state.log.length - 1] : state.log.find((item) => item.text.startsWith('战役'));
  assert.match(entry?.text ?? '', /^战役 · 稳进 · 2 个委托 · 击败 1 · 失败 1 · 1 分钟 · src\/auth · 回城交付 abcdef1 · fix auth · 经验 \+/);
  assert.equal(entry?.detail?.length, 2);
  assert.match(entry?.detail?.[1] ?? '', /src\/auth 苦战/);
  assert.equal(entry?.text.includes(`经验 +${25 + 5 * level + 20}`), true);
  assert.equal(state.campaign, null);
  assert.equal(state.today?.campaigns, 1);
  // 没有委托时提交还是普通的回城交付
  state = reduce(state, { kind: 'commit', hash: 'bbbbbbb', message: 'docs' }, rng);
  assert.match(log(state), /回城交付 bbbbbbb · docs · HP 回满/);
});

test('campaign grades follow failures, length, and pace', () => {
  const base = { startTs: 0, lastTs: 0, quests: 1, hard: 0, unfinished: 0, slain: 0, fails: 0, lines: 0, xp: 0, areas: {}, entries: [] };
  assert.equal(campaignGrade(base, 10 * 60_000), 'blitz');
  assert.equal(campaignGrade({ ...base, fails: 1 }, 10 * 60_000), 'steady');
  assert.equal(campaignGrade({ ...base, fails: 3 }, 10 * 60_000), 'siege');
  assert.equal(campaignGrade({ ...base, hard: 2 }, 10 * 60_000), 'siege');
  assert.equal(campaignGrade(base, 3 * 3600_000), 'expedition');
  assert.equal(campaignGrade({ ...base, quests: 8 }, 10 * 60_000), 'expedition');
});

test('a new day writes yesterday as a chapter with its toughest fight', () => {
  let state = run([{ kind: 'prompt', source: 'claude', length: 30 }, { kind: 'tool', source: 'claude', category: 'read', module: 'src/a' }, { kind: 'stop', source: 'claude' }]);
  assert.equal(state.today?.date, dayKey(Date.now()));
  assert.equal(state.today?.quests, 1);
  state.today = { date: '2026-01-05', quests: 6, campaigns: 2, slain: 3, fails: 5, lines: 340, xp: 120, hardest: { name: '测试魔像', area: 'src/auth', fails: 4 } };
  state = reduce(state, { kind: 'prompt', source: 'claude', length: 30 }, rng);
  const chapter = state.log.find((entry) => entry.text.startsWith('章节'));
  assert.equal(chapter?.text, '章节 · 1月5日 · 委托 6 · 战役 2 · 击败 3 · 改 340 行 · 经验 +120');
  assert.deepEqual(chapter?.detail, ['最艰难：src/auth 的测试魔像，失败 4 次']);
  assert.equal(state.today?.date, dayKey(Date.now()));
  assert.equal(state.today?.quests, 0);
  // 什么都没做的一天不写章节
  state.today = { date: '2026-01-06', quests: 0, campaigns: 0, slain: 0, fails: 0, lines: 0, xp: 0, hardest: null };
  state = reduce(state, { kind: 'stop', source: 'claude' }, rng);
  assert.equal(state.log.filter((entry) => entry.text.startsWith('章节')).length, 1);
});

test('the day starts at 4 a.m.', () => {
  const late = new Date(2026, 0, 6, 2, 30).getTime();
  const morning = new Date(2026, 0, 6, 9, 0).getTime();
  assert.equal(dayKey(late), '2026-01-05');
  assert.equal(dayKey(morning), '2026-01-06');
});

