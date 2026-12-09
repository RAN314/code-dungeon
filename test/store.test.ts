import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test from 'node:test';
import { emptyState, reduce } from '../src/game/engine';
import { mapHookRecord } from '../src/game/mappers';
import type { GameState } from '../src/game/types';
import { SaveStore, readNewRecords } from '../src/store';

const fresh = () => emptyState('zh');

test('store: a held lock blocks other writers, and a stale lock is taken over', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-store-'));
  const a = new SaveStore(dir);
  const b = new SaveStore(dir);
  let inner: GameState | null | undefined;
  a.transact('zh', fresh, (s) => {
    // a 还拿着锁时，b 写不进去
    inner = b.transact('zh', fresh, (t) => t);
    return { ...s, project: 'from-a' };
  });
  assert.equal(inner, null);
  assert.equal(b.read('zh')?.project, 'from-a');
  // 崩溃留下的旧锁超过 10 秒就当作无主
  const lock = path.join(dir, 'hero.lock');
  fs.mkdirSync(lock);
  assert.equal(b.transact('zh', fresh, (s) => s), null);
  const old = (Date.now() - 20_000) / 1000;
  fs.utimesSync(lock, old, old);
  assert.equal(b.transact('zh', fresh, (s) => ({ ...s, project: 'from-b' }))?.project, 'from-b');
  assert.equal(fs.existsSync(lock), false);
});

test('store: each window builds on the latest save instead of its own stale copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-store-'));
  const windowA = new SaveStore(dir);
  const windowB = new SaveStore(dir);
  windowA.transact('zh', fresh, (s) => reduce(s, { kind: 'create', name: '旅者', raceId: 'human', classId: 'fighter' }));
  windowA.transact('zh', fresh, (s) => reduce(s, { kind: 'commit', hash: 'aaaaaaa', message: 'a' }));
  windowB.transact('zh', fresh, (s) => reduce(s, { kind: 'commit', hash: 'bbbbbbb', message: 'b' }));
  const saved = windowA.read('zh');
  assert.equal(saved?.log.filter((entry) => entry.text.startsWith('回城交付')).length, 2);
});

test('events: half-written lines wait, and two windows never process the same event twice', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-events-'));
  const file = path.join(dir, 'events.jsonl');
  const line = (event: string, extra = {}) => JSON.stringify({ source: 'claude', event, sessionId: 's', ...extra }) + '\n';
  fs.writeFileSync(file, line('UserPromptSubmit', { promptLength: 30 }) + '{"source":"claude","event":"PostTo');
  let read = readNewRecords(file, 0);
  assert.equal(read.records.length, 1);
  fs.appendFileSync(file, 'olUse","category":"read","sessionId":"s"}\n' + line('Stop'));
  read = readNewRecords(file, read.offset);
  assert.deepEqual(read.records.map((record) => record.event), ['PostToolUse', 'Stop']);
  assert.equal(readNewRecords(file, read.offset).records.length, 0);
  // 文件被清空后从头读
  fs.writeFileSync(file, line('Stop'));
  assert.equal(readNewRecords(file, read.offset).records.length, 1);

  // 两个窗口轮流处理：偏移量存在共享存档里，所以一共只结算一次
  fs.writeFileSync(file, line('UserPromptSubmit', { promptLength: 30 }) + line('PostToolUse', { category: 'read', toolName: 'Read' }) + line('Stop'));
  const store = new SaveStore(dir);
  store.transact('zh', fresh, (s) => ({ ...reduce(s, { kind: 'create', name: '旅者', raceId: 'human', classId: 'fighter' }), sync: { eventsOffset: 0, gitSeen: {} } }));
  const apply = (s: GameState): GameState => {
    const { records, offset } = readNewRecords(file, s.sync!.eventsOffset);
    let next = s;
    for (const record of records) {
      const event = mapHookRecord(record);
      if (event) next = reduce(next, event);
    }
    next.sync = { ...next.sync!, eventsOffset: offset };
    return next;
  };
  new SaveStore(dir).transact('zh', fresh, apply);
  new SaveStore(dir).transact('zh', fresh, apply);
  assert.equal(store.read('zh')?.log.filter((entry) => entry.text.startsWith('委托')).length, 1);
});

test('store keeps the campaign and today across reads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-store-'));
  const store = new SaveStore(dir);
  store.transact('zh', fresh, (s) => {
    let next = reduce(s, { kind: 'create', name: '旅者', raceId: 'human', classId: 'fighter' });
    next = reduce(next, { kind: 'prompt', source: 'claude', length: 30 });
    next = reduce(next, { kind: 'tool', source: 'claude', category: 'read', module: 'src/a' });
    return reduce(next, { kind: 'stop', source: 'claude' });
  });
  const saved = store.read('zh');
  assert.equal(saved?.campaign?.quests, 1);
  assert.equal(saved?.today?.quests, 1);
});

