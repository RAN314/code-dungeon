import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test from 'node:test';
import { newOwnCommits, parseReflog } from '../src/game/gitlog';

test('reflog: only local commits count, newest-last, after the baseline', () => {
  const text = [
    'HEAD@{300}\tccc\treset: moving to upstream/dev',
    'HEAD@{250}\tbbb\tcommit (amend): 修复登录超时',
    'HEAD@{200}\tbbb0\tcommit: 修复登录超时',
    'HEAD@{150}\taaa\tcheckout: moving from feat to dev',
    'HEAD@{100}\t999\tcommit (merge): Merge branch feat',
    'HEAD@{50}\t888\tcommit (initial): init',
  ].join('\n');
  const entries = parseReflog(text);
  assert.equal(entries.length, 6);
  assert.deepEqual(newOwnCommits(entries, 0).map((item) => item.hash), ['888', '999', 'bbb0']);
  assert.deepEqual(newOwnCommits(entries, 150), [{ hash: 'bbb0', message: '修复登录超时' }]);
  assert.deepEqual(newOwnCommits(entries, 300), []);
});

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' },
  });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

test('real git: switching branches and syncing from upstream are not counted as commits', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-git-'));
  const upstream = path.join(root, 'upstream.git');
  const other = path.join(root, 'other');
  const mine = path.join(root, 'mine');
  git(root, 'init', '-q', '--bare', '-b', 'dev', upstream);
  git(root, 'clone', '-q', upstream, other);
  git(other, 'switch', '-q', '-c', 'dev');
  fs.writeFileSync(path.join(other, 'a.txt'), 'base\n');
  git(other, 'add', '.');
  git(other, 'commit', '-q', '-m', 'base');
  git(other, 'push', '-q', 'origin', 'dev');
  git(root, 'clone', '-q', '-b', 'dev', upstream, mine);

  // 我在 feat 分支上的提交：算
  git(mine, 'switch', '-q', '-c', 'feat');
  fs.writeFileSync(path.join(mine, 'b.txt'), 'mine\n');
  git(mine, 'add', '.');
  git(mine, 'commit', '-q', '-m', 'feat: 我的改动');
  const myCommit = git(mine, 'rev-parse', 'HEAD');
  // 改写上一次提交：不算
  git(mine, 'commit', '-q', '--amend', '-m', 'feat: 我的改动（改写）');
  const amended = git(mine, 'rev-parse', 'HEAD');
  // 别人往 upstream 推了代码
  fs.writeFileSync(path.join(other, 'c.txt'), 'theirs\n');
  git(other, 'add', '.');
  git(other, 'commit', '-q', '-m', '别人的提交');
  git(other, 'push', '-q', 'origin', 'dev');
  // 切回 dev、同步 upstream：都不算
  git(mine, 'switch', '-q', 'dev');
  git(mine, 'fetch', '-q', 'origin');
  git(mine, 'merge', '-q', '--ff-only', 'origin/dev');
  git(mine, 'reset', '-q', '--hard', 'origin/dev');
  git(mine, 'pull', '-q', '--ff-only');
  // 合并有冲突、自己解决后提交：算
  fs.writeFileSync(path.join(mine, 'a.txt'), 'dev side\n');
  git(mine, 'commit', '-qam', 'dev: 改 a');
  git(mine, 'switch', '-q', 'feat');
  fs.writeFileSync(path.join(mine, 'a.txt'), 'feat side\n');
  git(mine, 'commit', '-qam', 'feat: 改 a');
  git(mine, 'switch', '-q', 'dev');
  spawnSync('git', ['merge', '-q', 'feat'], { cwd: mine });
  fs.writeFileSync(path.join(mine, 'a.txt'), 'resolved\n');
  git(mine, 'add', 'a.txt');
  git(mine, 'commit', '-q', '--no-edit');
  const mergeCommit = git(mine, 'rev-parse', 'HEAD');

  const entries = parseReflog(git(mine, 'reflog', '-n', '50', '--date=unix', '--format=%gd%x09%H%x09%gs'));
  const counted = newOwnCommits(entries, 0);
  const hashes = counted.map((item) => item.hash);
  assert.ok(hashes.includes(myCommit));
  assert.ok(hashes.includes(mergeCommit));
  assert.equal(hashes.includes(amended), false);
  assert.equal(counted.some((item) => item.message.includes('别人的提交')), false);
  // 我的提交 3 次（feat、dev 改 a、feat 改 a）加 1 次合并
  assert.equal(counted.length, 4);
});
