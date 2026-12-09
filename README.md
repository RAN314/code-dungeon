# Code Dungeon 代码地城

在 VS Code 里写代码时，旁边放一张很小的 D&D 角色卡。游戏只旁观，不会让 Claude Code 知道它的存在。

你交给 Claude 的每个任务是一个**委托**，Claude 的每个动作都对应游戏里的一件事：读代码是侦察，改代码是出招，命令失败会刷出怪物，同类命令再次跑通就击败它，提交就是回城交付。游戏里发生的每件事都能指回一件真实发生的事，日志读起来就是你和 Claude 的工作记录。

## 安装

需要 VS Code 1.85 或更新版本，以及本机 `node`（钩子脚本要用）。

```bash
npm install
npm test
npm run package
```

安装生成的 `code-dungeon-0.1.0.vsix`：命令面板 **Extensions: Install from VSIX…**。地城视图放在右侧辅助栏。如果那一栏没打开，用命令 **查看: 切换辅助侧边栏**（View: Toggle Secondary Side Bar）。图标也可以拖回左侧活动栏。

界面预览（不经过 VS Code）：

```bash
npm run preview
```

- http://127.0.0.1:47321/ 建卡
- http://127.0.0.1:47321/?screen=play 休息中，有几个已完成的委托
- http://127.0.0.1:47321/?screen=quest 委托进行中
- http://127.0.0.1:47321/?screen=wait 等你回话
- 加 `&light=1` 看浅色主题，加 `&w=260` 固定侧栏宽度

## 界面

只有一套界面，颜色取自 VS Code 当前主题，深色和浅色主题下都能用。从上到下依次是：

- 像素小人（肤色随种族，衣服颜色随职业），名字、等级、HP 和 XP 条
- 状态卡：委托进行中时显示规模、地点和侦察 / 出招 / 命令 / 失败次数；等你回话时变成黄色；休息时显示上一个委托的评级和经验。另有灵感点数（鼠标悬停看规则）
- 游荡的怪物：还没修好的失败，每类命令一只
- 日志：按委托分组，每个委托一行小结；有事件的最近一个委托默认展开
- 属性（默认折叠）。「重选角色」要点两次才生效

只有命令、没有文件路径的委托，用工作区文件夹名当作地点。PostToolUse 的匹配是 `.*`，Read、Edit、Write、Bash 都会记。钩子有两种装法：

- **用户级**（推荐）：命令 **Code Dungeon: 安装 Claude Code 钩子（用户级，所有项目）**，写进 `~/.claude/settings.json`，任何目录启动的 Claude 会话都会记录。同时会去掉当前项目里的那份，避免同一事件触发两次。
- **当前项目**：命令 **Code Dungeon: 安装 Claude Code 钩子（当前项目）**，写进项目的 `.claude/settings.json`。用户级已经装了的话不会再装。注意这个文件如果没被 `.gitignore` 忽略，可能会被提交进项目仓库。

扩展启动时会刷新 `~/.code-dungeon/hook.js` 和已经装过的配置；用户级装了的话，当前项目里残留的那份会被删掉。已经开着的 Claude 会话要重开才会用上新配置。

## 角色

建卡时选一个种族、一个职业，可以改名字。默认简体中文，顶栏可切英文。

种族：人类、精灵、矮人、半身人、龙裔、侏儒、半精灵、半兽人、提夫林。

职业：野蛮人、吟游诗人、牧师、德鲁伊、战士、武僧、圣武士、游侠、游荡者、术士、邪术师、法师。

属性用标准数组 15/14/13/12/10/8，按职业主属性分配，再加上种族加值。半精灵的两项 +1 自动加在职业优先属性上（不含魅力）。生命上限是生命骰满值加体质调整值，矮人每级再 +1。界面上的特质每种只留一两句，并对应一个小修正（例如半身人重掷自然 1，野蛮人伤害 +2）。这里不是完整的 5e 规则书。

熟练加值按等级：1–4 级 +2，5–8 级 +3，以此类推。

## 委托

钩子是被动的。脚本 `async` 运行，退出码 0，**标准输出为空**。不写 `CLAUDE.md`，不装技能，不把任何文字送回模型。

| 真实发生的事 | 游戏里 |
|---|---|
| 你发出提示（`UserPromptSubmit`） | 接到委托。提示长度决定规模：跑腿（<20 字）、普通（<100）、大型（<400）、史诗 |
| Read、Grep 等 | 侦察；第一次碰到的模块是委托地点 |
| Edit、Write，或会写文件的命令 | 出招。按改动行数计；一次改 80 行以上是重击 |
| 命令失败（`PostToolUseFailure`） | 刷出怪物，英雄受伤。同类命令再失败是怪物的反击；失败 3 次升格为精英 |
| 同类命令再次成功 | 击败那只怪，经验 15 × 失败次数，精英再 +20 |
| `PermissionRequest` | Claude 提问时是「NPC 在等你回话」，请求权限时是「守卫请你批准通行」。状态变成「等你回话」 |
| `SubagentStop` | 同伴归来 |
| `Stop` | 委托结束：顺利（没失败）、苦战（失败过但修好了）、未完成（还有怪）。喘口气回半个生命骰的血 |
| 你在本地 `git commit` | 回城交付，HP 回满。读 HEAD 的 reflog 判断：切分支、pull、merge 快进、reset、rebase、amend 都不算，同步别人的代码不会变成你的交付；解决冲突后手动提交的合并算 |

命令类型由钩子在本地判断，分为测试、编译、lint、安装、git、运行和其他，记录里只留类别，不留命令。对应的怪物是测试魔像、编译石像鬼、格式小鬼、依赖九头蛇、合并幽灵、运行时鬼火。「其他」类命令（比如 grep 没搜到）失败不刷怪。怪物按「类型 + 项目」区分，没修好会一直留着，跨委托也算。

每个委托结束时会附一份明细，展开就能看到：改了哪些文件、各多少行，看了哪些模块，每类命令通过和失败几次。钩子为此只多记文件名，不记内容。命令里出现的路径必须在工作目录里真实存在才算模块，所以分支名、远端地址、`/dev/null` 都不会被当成模块；重定向到 `/dev/null` 或 `2>&1` 也不算写文件。

只聊天、没有任何工具调用的回合不算委托，日志里记一行灰色的「打听消息 · 18 秒」，不给经验；连续几轮会合成「打听消息 ×3」。HP 归零时英雄倒下，以半血爬起来，怪物还在。

同时开着几个 Claude 会话时，它们喂给同一个英雄，但委托按会话分开记：一个会话的 Stop 不会结掉另一个会话的委托。只要还有一个会话在等你，状态就保持「等你回话」。会话被强行关掉、收不到 Stop 时，30 分钟没动静的委托会自动结算。

## 灵感

- 你在编辑器里打字才计数。撤销、重做不算，一次改动超过 80 字不算，委托进行中的变化也不算。大约 36 字 1 点，上限 12。不记录你打了什么。
- 提示词只看长度：四个字以内是 0，再长是 1、2 或 3。

新怪物出现时，如果灵感至少有 2 点，就花掉 2 点挡下它的第一击。

## 经验和升级

经验来自三处：委托完成（规模基础值 4 / 10 / 20 / 35，加出招奖励，最多 30）、击败怪物、Git 提交（`25 + 5×等级`）。

每级需要 `40×当前等级` 经验。升级增加生命上限。4、8、12、16、19 级主属性 +1。半兽人的不屈勇毅在升级后恢复。

## 存档

只有一份存档 `~/.code-dungeon/hero.json`，全局共用，不按项目拆开。不管 Claude 在哪个目录工作，都喂给同一个英雄；换一个文件夹打开 VS Code，还是同一个英雄。

同时开着多个 VS Code 窗口也没问题：每次改动都在文件锁（`hero.lock`）里读最新存档、修改、写回；`events.jsonl` 读到哪里也记在存档里，每条事件只会被一个窗口处理一次。其他窗口发现存档变了就重新读来显示。旧版本存在 VS Code `globalState` 里的存档，第一次启动时会搬到磁盘。

**清除存档**：侧栏底部的「清除存档」（点两次确认），或命令面板 **Code Dungeon: 清除存档**。会清空 `hero.json` 和 `events.jsonl`，并去掉 globalState 里的旧存档。钩子配置、`hook.js` 和探针数据（`probe`、`probe.jsonl`）保留。「重选角色」只清角色，日志保留。

## 没有 Claude Code 时

扩展运行后，命令面板执行 **Code Dungeon: 安装 Claude Code 钩子（用户级，所有项目）**，或先看一轮模拟：

**Code Dungeon: 模拟一轮冒险事件**

```bash
node scripts/simulate-events.js
```

脚本往 `~/.code-dungeon/events.jsonl` 追加两个委托：一个测试挂了一次又修好的苦战，一个 Claude 向你提问的短委托。扩展要已经启动。文件里没有提示正文。

安装命令会把 `hooks/code-dungeon-hook.js` 复制到 `~/.code-dungeon/hook.js`，并合并进工作区 `.claude/settings.json`。事件是 `SessionStart`、`SessionEnd`、`UserPromptSubmit`、`PostToolUse`、`PermissionRequest`、`Stop`。处理器是 `node` 加参数的 exec 形式，`async: true`。

## 日志

```text
出现 测试魔像 · src/auth · exit 1 · 受伤 3
击败 测试魔像 · 失败 1 次后修好 · 经验 +15
委托 · 大型 · 苦战 · src/auth · 侦察 3 · 出招 2 · 29 行 · 命令 2 · 失败 1 · 6 分钟 · 喘息 +5 · 经验 +40
回城交付 a1b2c3d · 修复登录超时 · HP 回满 · 经验 +35
```

## 这一版没有的东西

装备、背包、怪物图鉴、今日战报还没做，是接下来的计划。多角色、天赋树、按文件生成的地城图不做。

Codex 也还没接。CLI 有自己的 `notify` 和 `hooks.json`，会话日志在 `~/.codex/sessions`，但字段不稳定，而且 `notify` 只有回合结束、没有工具次数。等角色卡这条链路稳定后再加。现在的钩子脚本如果以后要给 Codex 用，仍然必须保持无标准输出。

## English

Code Dungeon is a small 5e-flavored hero sheet beside the editor. Claude Code hooks are async, exit 0, and print nothing, so the model never sees the game. Each prompt is a quest: reads scout, edits strike, a failing command spawns a foe that the next passing run of the same kind defeats, and a commit delivers the loot. Inspiration comes from typing and prompt length, not from the text. The hero is stored in globalState and in `~/.code-dungeon/hero.json`.

## 许可

MIT
