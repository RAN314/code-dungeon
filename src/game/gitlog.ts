// 读 HEAD 的 reflog 判断哪些是自己在本地做的提交。
// 只看 HEAD 变没变会把切分支、pull、reset、rebase 都算成提交，同步别人的代码也会被当成自己的交付。

export interface ReflogEntry {
  time: number;
  hash: string;
  subject: string;
}

// git reflog -n N --date=unix --format=%gd%x09%H%x09%gs
// 每行形如：HEAD@{1733740000}\t<hash>\tcommit: 修复登录超时
export function parseReflog(text: string): ReflogEntry[] {
  const entries: ReflogEntry[] = [];
  for (const line of text.split('\n')) {
    const [selector, hash, ...rest] = line.split('\t');
    const time = /@\{(\d+)\}/.exec(selector ?? '');
    if (!time || !hash) continue;
    entries.push({ time: Number(time[1]), hash, subject: rest.join('\t') });
  }
  return entries;
}

// 自己执行 git commit 产生的记录，包括首次提交和解决冲突后的合并提交。
// amend 只是改写上一次提交，不再算一次交付。
const OWN_COMMIT = /^commit(?: \((?:initial|merge)\))?: /;

export function ownCommitMessage(entry: ReflogEntry): string | null {
  const match = OWN_COMMIT.exec(entry.subject);
  return match ? entry.subject.slice(match[0].length) : null;
}

// 比 since 新的自己的提交，按时间从旧到新
export function newOwnCommits(entries: ReflogEntry[], since: number): { hash: string; message: string }[] {
  return entries
    .filter((entry) => entry.time > since)
    .map((entry) => ({ hash: entry.hash, message: ownCommitMessage(entry) }))
    .filter((item): item is { hash: string; message: string } => item.message !== null)
    .reverse();
}
