import * as fs from 'fs';
import * as path from 'path';
import { PATH_TOKEN } from './game/dungeon';
import { emptyState } from './game/engine';
import type { HookRecord } from './game/mappers';
import type { GameState, Lang } from './game/types';

// 锁超过这么久没释放就当作持有者已经崩溃
const STALE_LOCK_MS = 10_000;

// 存档在磁盘上只有一份，所有 VS Code 窗口共用。
// 每次改动都在锁里完成：读最新存档 → 改 → 写回，所以多个窗口不会互相覆盖。
export class SaveStore {
  readonly savePath: string;
  private readonly lockPath: string;

  constructor(dir: string) {
    this.savePath = path.join(dir, 'hero.json');
    this.lockPath = path.join(dir, 'hero.lock');
  }

  // mkdir 是原子的：目录建成功就算拿到锁
  private tryLock(): boolean {
    fs.mkdirSync(path.dirname(this.lockPath), { recursive: true });
    try {
      fs.mkdirSync(this.lockPath);
      return true;
    } catch {
      try {
        if (Date.now() - fs.statSync(this.lockPath).mtimeMs > STALE_LOCK_MS) {
          fs.rmSync(this.lockPath, { recursive: true, force: true });
          fs.mkdirSync(this.lockPath);
          return true;
        }
      } catch {
        /* 别的窗口刚好抢先拿到了 */
      }
      return false;
    }
  }

  private unlock(): void {
    fs.rmSync(this.lockPath, { recursive: true, force: true });
  }

  read(lang: Lang): GameState | undefined {
    try {
      return normalizeSave(JSON.parse(fs.readFileSync(this.savePath, 'utf8')), lang);
    } catch {
      return undefined;
    }
  }

  // 先写临时文件再改名，别的窗口不会读到写了一半的存档
  private write(state: GameState): void {
    const tmp = `${this.savePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...state, log: state.log.slice(-80) }));
    fs.renameSync(tmp, this.savePath);
  }

  mtime(): number {
    try {
      return fs.statSync(this.savePath).mtimeMs;
    } catch {
      return 0;
    }
  }

  // 在锁里读最新存档、交给 change 修改、写回。锁被占着时返回 null，调用方稍后重试。
  transact(lang: Lang, fallback: () => GameState, change: (state: GameState) => GameState): GameState | null {
    if (!this.tryLock()) return null;
    try {
      const next = change(this.read(lang) ?? fallback());
      this.write(next);
      return next;
    } finally {
      this.unlock();
    }
  }
}

// 从 offset 读到最后一个完整的行；没写完的半行留到下次
export function readNewRecords(file: string, offset: number): { records: HookRecord[]; offset: number } {
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return { records: [], offset };
  }
  // 文件被清空或替换过，从头读
  if (size < offset) offset = 0;
  if (size === offset) return { records: [], offset };
  const buffer = Buffer.alloc(size - offset);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buffer, 0, buffer.length, offset);
  } finally {
    fs.closeSync(fd);
  }
  const end = buffer.lastIndexOf(0x0a);
  if (end < 0) return { records: [], offset };
  const records: HookRecord[] = [];
  for (const line of buffer.subarray(0, end).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line) as HookRecord);
    } catch {
      /* 坏行跳过 */
    }
  }
  return { records, offset: offset + end + 1 };
}

function isRecord(value: unknown): value is object {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 读进来的存档可能来自旧版本，缺的字段补上，过时的丢掉
export function normalizeSave(raw: GameState | undefined, lang: Lang): GameState | undefined {
  if (!raw || raw.v !== 1) return undefined;
  const base = emptyState(raw.lang === 'en' ? 'en' : raw.lang === 'zh' ? 'zh' : lang);
  const hero = raw.hero ?? null;
  if (hero && !Array.isArray(hero.visited)) hero.visited = [];
  // 旧版本可能从 sed 表达式里误取了 s/^ 这样的「模块」，载入时去掉
  if (hero) hero.visited = hero.visited.filter((room) => PATH_TOKEN.test(room));
  return {
    ...base,
    hero,
    log: Array.isArray(raw.log) ? raw.log.slice(-80) : [],
    logSeq: raw.logSeq ?? 0,
    waiting: isRecord(raw.waiting) ? raw.waiting : {},
    quests: isRecord(raw.quests) ? raw.quests : {},
    area: raw.area && PATH_TOKEN.test(raw.area) ? raw.area : '',
    project: raw.project ?? '',
    lastQuest: raw.lastQuest ?? null,
    foes: Array.isArray(raw.foes) ? raw.foes : [],
    campaign: isRecord(raw.campaign) && Array.isArray(raw.campaign.entries) ? raw.campaign : null,
    today: isRecord(raw.today) && typeof raw.today.date === 'string' ? raw.today : null,
    sync: raw.sync && typeof raw.sync.eventsOffset === 'number' ? { eventsOffset: raw.sync.eventsOffset, gitSeen: isRecord(raw.sync.gitSeen) ? raw.sync.gitSeen : {} } : undefined,
  };
}
