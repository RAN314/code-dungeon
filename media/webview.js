(function () {
  const vscodeApi = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  const post = (message) => {
    if (vscodeApi) vscodeApi.postMessage(message);
    else if (window.codeDungeonPost) window.codeDungeonPost(message);
  };

  const draft = { name: '旅者', raceId: 'human', classId: 'fighter' };
  const app = document.getElementById('app');
  let lastVm = null;
  // 正在等待二次确认的危险操作：'recreate' | 'wipe' | null
  let confirming = null;
  let confirmTimer = null;
  let statsOpen = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(text, className, onClick) {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  // ---------- 像素小人 ----------

  const SPRITE = [
    '....hhhh....',
    '...hhhhhh...',
    '...hssssh...',
    '...sesses...',
    '...ssssss...',
    '....ssss...w',
    '..aaaaaaaa.w',
    '.saaaaaaaasw',
    '.s.bbbbbb.s.',
    '...aaaaaa...',
    '...aa..aa...',
    '...dd..dd...',
  ];

  const RACE_COLORS = {
    human: ['#e0b48a', '#5a3a22'],
    elf: ['#f0d0b0', '#e8d070'],
    dwarf: ['#d09a70', '#a0522d'],
    halfling: ['#e8b890', '#7a4a2a'],
    dragonborn: ['#6aa36a', '#3f6f3f'],
    gnome: ['#f0c8a0', '#c04040'],
    halfElf: ['#ecc39c', '#9a6a3a'],
    halfOrc: ['#8aa66a', '#2a2a2a'],
    tiefling: ['#c0504a', '#3a2050'],
  };

  const CLASS_COLORS = {
    barbarian: '#b5523b', bard: '#c06090', cleric: '#d8c070', druid: '#5f9a4a',
    fighter: '#7a8aa0', monk: '#d08a3a', paladin: '#c8ccd8', ranger: '#4f7a3a',
    rogue: '#4a4a5a', sorcerer: '#c04a4a', warlock: '#6a3a8a', wizard: '#3a5aa8',
  };

  function sprite(raceId, classId, scale) {
    const ns = 'http://www.w3.org/2000/svg';
    const [skin, hair] = RACE_COLORS[raceId] || RACE_COLORS.human;
    const armor = CLASS_COLORS[classId] || CLASS_COLORS.fighter;
    const palette = { h: hair, s: skin, e: '#1a1a1a', a: armor, b: '#3a2a1a', d: '#2a2a2a', w: '#d0d4dc' };
    const size = scale || 4;
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'sprite');
    svg.setAttribute('width', String(12 * size));
    svg.setAttribute('height', String(12 * size));
    svg.setAttribute('viewBox', '0 0 12 12');
    svg.setAttribute('shape-rendering', 'crispEdges');
    SPRITE.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const color = palette[row[x]];
        if (!color) continue;
        const rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('x', String(x));
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', '1');
        rect.setAttribute('height', '1');
        rect.setAttribute('fill', color);
        svg.append(rect);
      }
    });
    return svg;
  }

  // ---------- 通用小件 ----------

  function meter(kind, current, max, label) {
    const wrap = el('div', 'meter ' + kind);
    const track = el('div', 'meter-track');
    const fill = el('div', 'meter-fill');
    const cap = Number(max) > 0 ? Number(max) : 1;
    const ratio = Math.max(0, Math.min(1, Number(current) / cap));
    fill.style.width = (ratio * 100).toFixed(1) + '%';
    if (kind === 'hp') wrap.classList.add(ratio <= 0.25 ? 'low' : ratio <= 0.5 ? 'mid' : 'high');
    track.append(fill);
    if (kind !== 'floor') wrap.append(el('span', 'meter-label', kind === 'foe' ? 'HP' : kind.toUpperCase()));
    wrap.append(track, el('span', 'meter-num', label));
    return wrap;
  }

  function topBar(vm) {
    const bar = el('div', 'topbar');
    bar.append(el('span', 'brand', 'CODE DUNGEON'));
    bar.append(button(vm.ui.lang, 'link', () => post({ type: 'lang', lang: vm.lang === 'zh' ? 'en' : 'zh' })));
    return bar;
  }

  function clock(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  // ---------- 建卡 ----------

  function choiceGroup(vm, title, cards, key) {
    const section = el('section', 'group');
    section.append(el('h3', '', title));
    const chips = el('div', 'chips');
    cards.forEach((card) => {
      const chip = button(card.name, 'chip' + (draft[key] === card.id ? ' on' : ''), () => {
        draft[key] = card.id;
        render(vm);
      });
      chips.append(chip);
    });
    const picked = cards.find((card) => card.id === draft[key]) || cards[0];
    const info = el('div', 'trait');
    info.append(el('div', 'trait-asi', picked.asi));
    picked.lines.forEach((line) => info.append(el('div', 'trait-line', line)));
    section.append(chips, info);
    return section;
  }

  function renderCreate(vm) {
    const focused = document.activeElement && document.activeElement.id === 'hero-name';
    const caret = focused ? document.activeElement.selectionStart : 0;
    const root = el('div', 'page create');
    root.append(topBar(vm));

    const head = el('div', 'hero-head');
    const avatar = el('div', 'avatar');
    avatar.append(sprite(draft.raceId, draft.classId, 4));
    const id = el('div', 'hero-id');
    const name = el('input', 'name-input');
    name.id = 'hero-name';
    name.type = 'text';
    name.value = draft.name;
    name.maxLength = 24;
    name.placeholder = vm.ui.name;
    name.addEventListener('input', () => {
      draft.name = name.value;
    });
    const race = vm.races.find((card) => card.id === draft.raceId) || vm.races[0];
    const klass = vm.classes.find((card) => card.id === draft.classId) || vm.classes[0];
    id.append(name, el('div', 'hero-sub', race.name + ' · ' + klass.name));
    head.append(avatar, id);
    root.append(head);

    root.append(choiceGroup(vm, vm.ui.race, vm.races, 'raceId'));
    root.append(choiceGroup(vm, vm.ui.class, vm.classes, 'classId'));
    root.append(button(vm.ui.start, 'primary', () => post({ type: 'create', name: draft.name.trim() || '旅者', raceId: draft.raceId, classId: draft.classId })));
    if (vm.log.length) root.append(footer(vm));
    app.replaceChildren(root);
    if (focused) {
      name.focus();
      name.setSelectionRange(caret, caret);
    }
  }

  // ---------- 冒险 ----------

  function heroHead(vm) {
    const hero = vm.hero;
    const head = el('div', 'hero-head');
    const avatar = el('div', 'avatar');
    avatar.append(sprite(hero.raceId, hero.classId, 4));
    const id = el('div', 'hero-id');
    const line = el('div', 'hero-name');
    line.append(el('span', 'name', hero.name), el('span', 'level', 'Lv' + hero.level));
    id.append(line, el('div', 'hero-sub', hero.race + ' · ' + hero.className));
    const xpMax = Number(hero.xpNext);
    id.append(
      meter('hp', hero.hp, hero.maxHp, hero.hp + '/' + hero.maxHp),
      meter('xp', hero.xp, Number.isFinite(xpMax) ? xpMax : hero.xp, Number.isFinite(xpMax) ? hero.xp + '/' + xpMax : 'MAX'),
    );
    head.append(avatar, id);
    return head;
  }

  function counters(zh, q) {
    const bits = [];
    if (q.scouts) bits.push((zh ? '侦察 ' : 'scout ') + q.scouts);
    if (q.strikes) bits.push((zh ? '出招 ' : 'strike ') + q.strikes + (zh ? `（${q.lines} 行）` : ` (${q.lines} lines)`));
    if (q.commands) bits.push((zh ? '命令 ' : 'cmd ') + q.commands);
    if (q.fails) bits.push((zh ? '失败 ' : 'fail ') + q.fails);
    return bits.join(' · ');
  }

  // 状态卡：进行中显示当前委托，休息时显示上一个委托的结果
  function questCard(vm) {
    const hero = vm.hero;
    const zh = vm.lang === 'zh';
    const mode = hero.statusMode;
    const quest = hero.quest;
    const card = el('div', 'now ' + mode);
    const title = el('div', 'now-title');
    const icon = mode === 'waiting' ? '?' : mode === 'adventuring' ? '◆' : '☾';
    title.append(el('span', 'now-icon', icon), el('span', 'now-status', hero.status));
    if (quest) title.append(el('span', 'tag', quest.size));
    if (mode === 'adventuring') title.append(el('span', 'pulse'));
    card.append(title);
    if (quest) {
      if (quest.area) card.append(el('div', 'now-where', quest.area));
      const line = counters(zh, quest);
      card.append(el('div', 'now-line', line || (zh ? '刚刚出发' : 'just set out')));
      const meta = [];
      if (quest.minutes) meta.push(zh ? `${quest.minutes} 分钟` : `${quest.minutes} min`);
      if (quest.others) meta.push(zh ? `另有 ${quest.others} 个委托进行中` : `${quest.others} more in progress`);
      if (meta.length) card.append(el('div', 'now-meta', meta.join(' · ')));
    } else if (hero.lastQuest) {
      const last = hero.lastQuest;
      const row = el('div', 'now-last');
      row.append(el('span', '', zh ? '上个委托' : 'Last quest'), el('span', 'grade ' + last.grade, last.gradeName));
      if (last.area) row.append(el('span', 'now-where', last.area));
      row.append(el('span', 'xp', '+' + last.xp));
      card.append(row);
      const bits = [last.size];
      if (last.strikes) bits.push(zh ? `改 ${last.lines} 行` : `${last.lines} lines`);
      if (last.fails) bits.push(zh ? `失败 ${last.fails}` : `${last.fails} fails`);
      if (last.slain) bits.push(zh ? `击败 ${last.slain}` : `${last.slain} slain`);
      bits.push(zh ? `${last.minutes} 分钟` : `${last.minutes} min`);
      card.append(el('div', 'now-meta', bits.join(' · ')));
    } else {
      card.append(el('div', 'now-meta', zh ? '给 Claude 一个任务，委托就开始了' : 'give Claude a task to start a quest'));
    }
    const insp = el('div', 'now-insp');
    insp.title = zh
      ? `打字约 ${vm.rules.charsPerInspiration} 字 +1，提示越长也给得越多；怪物出现时花 ${vm.rules.shieldCost} 点挡下它的第一击`
      : `~${vm.rules.charsPerInspiration} typed chars per point; longer prompts give more; ${vm.rules.shieldCost} blocks a new foe's first hit`;
    insp.append(el('span', 'star', '✦'), el('span', '', `${vm.ui.inspiration} ${hero.inspiration}`));
    if (hero.shieldReady) insp.append(el('span', 'tag', zh ? '可挡一击' : 'shield ready'));
    card.append(insp);
    return card;
  }

  // 还没修好的失败：每只怪对应一类命令
  function foesBlock(vm) {
    const foes = vm.hero.foes;
    if (!foes.length) return null;
    const zh = vm.lang === 'zh';
    const box = el('section', 'block');
    box.append(el('h3', '', zh ? '游荡的怪物' : 'Foes at large'));
    foes.forEach((foe) => {
      const row = el('div', 'foe' + (foe.elite ? ' elite' : ''));
      row.title = zh ? '同类命令再次成功时击败它' : 'defeated when the same kind of command passes again';
      row.append(el('span', 'foe-name', foe.name), el('span', 'foe-area', foe.area || ''), el('span', 'foe-fails', zh ? `失败 ${foe.fails} 次` : `${foe.fails} fails`));
      box.append(row);
    });
    return box;
  }

  function statsBlock(vm) {
    const fold = el('details', 'block stats');
    fold.open = statsOpen;
    fold.addEventListener('toggle', () => {
      statsOpen = fold.open;
    });
    fold.append(el('summary', '', vm.ui.stats));
    const grid = el('div', 'stat-grid');
    vm.hero.scores.forEach((score) => {
      const cell = el('div', 'stat');
      cell.append(el('span', 'stat-label', score.label), el('span', 'stat-score', String(score.score)), el('span', 'stat-mod', score.mod));
      grid.append(cell);
    });
    fold.append(grid);
    if (vm.hero.line) fold.append(el('div', 'stat-line', vm.hero.line));
    return fold;
  }

  // 危险操作要点两次：第一次变成红色确认文字，4 秒内再点才执行。
  function dangerLink(action, label, confirmLabel, onConfirm) {
    const armed = confirming === action;
    return button(armed ? confirmLabel : label, 'link' + (armed ? ' danger' : ''), () => {
      if (!armed) {
        confirming = action;
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          confirming = null;
          render(lastVm);
        }, 4000);
        render(lastVm);
        return;
      }
      confirming = null;
      clearTimeout(confirmTimer);
      onConfirm();
    });
  }

  function footer(vm) {
    const zh = vm.lang === 'zh';
    const bar = el('div', 'footer');
    if (vm.hero) {
      bar.append(dangerLink('recreate', vm.ui.recreate, zh ? '确认重选角色？' : 'New hero?', () => post({ type: 'recreate' })));
    }
    bar.append(dangerLink('wipe', zh ? '清除存档' : 'Wipe save', zh ? '确认清除全部存档？' : 'Wipe everything?', () => post({ type: 'wipe' })));
    return bar;
  }

  // 战役进行中和今日统计：瞄一眼知道这一阵子干了多少
  function campaignBlock(vm) {
    const { campaign, today } = vm.hero;
    if (!campaign && !(today && (today.quests || today.xp))) return null;
    const zh = vm.lang === 'zh';
    const box = el('section', 'block campaign');
    if (campaign) {
      const row = el('div', 'camp-row');
      const bits = [zh ? `${campaign.quests} 个委托` : `${campaign.quests} quests`, zh ? `${campaign.minutes} 分钟` : `${campaign.minutes} min`];
      if (campaign.slain) bits.push(zh ? `击败 ${campaign.slain}` : `${campaign.slain} slain`);
      if (campaign.fails) bits.push(zh ? `失败 ${campaign.fails}` : `${campaign.fails} fails`);
      row.append(el('span', 'camp-label', zh ? '战役' : 'Campaign'), el('span', 'camp-main', bits.join(' · ')), el('span', 'camp-note', zh ? '提交后结算' : 'settles on commit'));
      row.title = campaign.areas.join(zh ? '、' : ', ');
      box.append(row);
    }
    if (today && (today.quests || today.xp)) {
      const row = el('div', 'camp-row');
      const bits = [zh ? `委托 ${today.quests}` : `${today.quests} quests`];
      if (today.campaigns) bits.push(zh ? `战役 ${today.campaigns}` : `${today.campaigns} campaigns`);
      if (today.slain) bits.push(zh ? `击败 ${today.slain}` : `${today.slain} slain`);
      if (today.lines) bits.push(zh ? `改 ${today.lines} 行` : `${today.lines} lines`);
      row.append(el('span', 'camp-label', zh ? '今日' : 'Today'), el('span', 'camp-main', bits.join(' · ')), el('span', 'xp', '+' + today.xp));
      box.append(row);
    }
    return box;
  }

  function renderPlay(vm) {
    const root = el('div', 'page play');
    root.append(topBar(vm), heroHead(vm), questCard(vm));
    const camp = campaignBlock(vm);
    if (camp) root.append(camp);
    const foes = foesBlock(vm);
    if (foes) root.append(foes);
    root.append(logBlock(vm), statsBlock(vm), footer(vm));
    app.replaceChildren(root);
  }

  // ---------- 日志 ----------

  // 旧版本写的「回合结算」「Git 提交」也要认，否则旧日志会全挤进一组
  const HEADER = /^(委托|quest|回合结算|turn) · /;
  const LEGACY_HEADER = /^(回合结算|turn) · /;
  const BOUNDARY = /^(建卡|create|角色已清除|character cleared|回城交付|delivered|Git 提交|git commit|打听消息|asked around|战役|campaign|章节|chapter)/;
  const CAMPAIGN = /^(战役|campaign) · /;
  const CHAPTER = /^(章节|chapter) · /;
  const CHAT = /^(打听消息|asked around)/;
  const QUIET = /(SessionStart|SessionEnd)/;
  const GRADES = { 顺利: 'smooth', smooth: 'smooth', 苦战: 'hard', 'hard-won': 'hard', 未完成: 'unfinished', unfinished: 'unfinished' };

  function xpOf(text) {
    const match = /(?:经验|XP) \+(\d+)/.exec(text);
    return match ? Number(match[1]) : 0;
  }

  // 按时间顺序把日志切成委托：小结写在委托末尾，它前面攒下的怪物、NPC 等事件归入这个委托。
  function groupLog(entries, live) {
    const groups = [];
    let pending = [];
    const flush = () => {
      pending.forEach((entry) => groups.push({ header: null, items: [entry] }));
      pending = [];
    };
    entries.forEach((entry) => {
      if (HEADER.test(entry.text)) {
        groups.push({ header: entry, items: pending });
        pending = [];
      } else if (BOUNDARY.test(entry.text)) {
        flush();
        groups.push({ header: null, items: [entry] });
      } else {
        pending.push(entry);
      }
    });
    // 有委托在进行时，还没写小结的事件属于它；否则只是零散的记录
    if (pending.length && live) groups.push({ header: null, live: true, items: pending });
    else flush();
    // 连续几轮只聊天的回合合成一组
    const merged = [];
    groups.forEach((group) => {
      const chat = !group.header && !group.live && group.items.length === 1 && CHAT.test(group.items[0].text);
      const prev = merged[merged.length - 1];
      if (chat && prev && prev.chat) prev.items.push(group.items[0]);
      else merged.push(chat ? { header: null, chat: true, items: [group.items[0]] } : group);
    });
    return merged.reverse();
  }

  // 委托小结行：「委托 · 规模 · 评级 · 地点 · …」
  function headerRow(entry) {
    if (LEGACY_HEADER.test(entry.text)) {
      const row = el('div', 'turn-head legacy');
      row.append(el('span', 'time', clock(entry.ts)), el('span', 'turn-area', entry.text.replace(/ · (?:经验|XP) \+\d+/, '')), el('span', 'xp', '+' + xpOf(entry.text)));
      return row;
    }
    const parts = entry.text.split(' · ');
    const grade = GRADES[parts[2]] || 'smooth';
    const area = parts[3] && !/^(侦察|出招|命令|失败|scout|strike|cmd|fail|\d)/.test(parts[3]) ? parts[3] : '';
    const detail = parts.filter((part) => /^(出招|失败|strike|fail) \d+$|^\d+ (分钟|min)$/.test(part));
    const row = el('div', 'turn-head');
    row.append(el('span', 'time', clock(entry.ts)), el('span', 'turn-area', area || parts[1]), el('span', 'grade ' + grade, parts[2]));
    row.append(el('span', 'turn-counts', detail.join(' · ')), el('span', 'xp', '+' + xpOf(entry.text)));
    return row;
  }

  const LINE_STYLES = [
    [/^(出现|.+ appears)/, '!', 'warn'],
    [/升格为精英|turns elite/, '▲', 'bad'],
    [/^(击败|defeated)/, '✓', 'ok'],
    [/^(倒下|fell)/, '✗', 'bad'],
    [/^(不屈|relentless)/, '♥', 'bad'],
    [/^(重击|critical)/, '⚔', 'gold'],
    [/^(NPC|an NPC)/, '?', 'warn'],
    [/^(守卫|a guard)/, '⌂', 'quiet'],
    [/^(同伴|an ally)/, '+', 'quiet'],
    [/^(升级|level)/, '▲', 'gold'],
    [/^(回城交付|delivered)/, '◆', 'gold'],
    [/^(建卡|create)/, '✎', ''],
    [/^(打听消息|asked around)/, '…', 'quiet'],
  ];

  function entryRow(entry) {
    const text = entry.text;
    const row = el('div', 'entry ' + entry.kind);
    row.title = text;
    const style = LINE_STYLES.find(([pattern]) => pattern.test(text));
    const icon = style ? style[1] : '·';
    if (style && style[2]) row.classList.add(style[2]);
    const xp = xpOf(text);
    row.append(el('span', 'icon', icon), el('span', 'main', text.replace(/ · (?:经验|XP) \+\d+/, '')), el('span', 'roll', ''), el('span', 'xp', xp ? '+' + xp : ''));
    return row;
  }

  // 战役结算和章节战报：醒目的一行，明细点开看
  function bannerRow(entry, kind) {
    const parts = entry.text.split(' · ');
    const wrap = el(entry.detail && entry.detail.length ? 'details' : 'div', 'banner ' + kind);
    const head = el(entry.detail && entry.detail.length ? 'summary' : 'div', 'banner-head');
    const title = kind === 'chapter' ? parts[1] : parts[0];
    const tag = kind === 'chapter' ? '' : parts[1];
    const rest = parts.slice(2).filter((part) => !/^(经验|XP) \+/.test(part) && !/^(回城交付|delivered) /.test(part)).join(' · ');
    head.append(el('span', 'time', clock(entry.ts)), el('span', 'banner-title', title));
    if (tag) head.append(el('span', 'tag', tag));
    head.append(el('span', 'banner-rest', rest), el('span', 'xp', '+' + xpOf(entry.text)));
    head.title = entry.text;
    wrap.append(head);
    if (entry.detail && entry.detail.length) {
      const list = el('div', 'detail');
      entry.detail.forEach((line) => {
        const row = el('div', 'detail-row');
        row.append(el('span', 'icon', kind === 'chapter' ? '★' : '◆'), el('span', 'main', line));
        list.append(row);
      });
      wrap.append(list);
    }
    return wrap;
  }

  // 委托明细：改了哪些文件、看了哪些模块、跑了哪些命令
  function detailBlock(lines) {
    const box = el('div', 'detail');
    lines.forEach((line) => {
      const icon = /^(改|edit) /.test(line) ? '⚔' : /^(看|read) /.test(line) ? '◉' : /^(同伴|\d+ allies)/.test(line) ? '+' : '❯';
      const row = el('div', 'detail-row' + (/失败|failed/.test(line) ? ' bad' : ''));
      row.title = line;
      row.append(el('span', 'icon', icon), el('span', 'main', line.replace(/^(改|看|edit|read) /, '')));
      box.append(row);
    });
    return box;
  }

  const MAX_GROUPS = 8;
  const openTurns = new Set();

  function logBlock(vm) {
    const zh = vm.lang === 'zh';
    const box = el('section', 'block log');
    box.append(el('h3', '', vm.ui.log));
    const entries = vm.log.slice().reverse().filter((entry) => !QUIET.test(entry.text));
    if (!entries.length) {
      box.append(el('div', 'empty', vm.ui.empty));
      return box;
    }
    const groups = groupLog(entries, Boolean(vm.hero && vm.hero.quest));
    let firstTurn = true;
    groups.slice(0, MAX_GROUPS).forEach((group) => {
      if (group.live) {
        const wrap = el('div', 'turn live');
        const head = el('div', 'turn-head');
        head.append(el('span', 'time', clock(group.items[group.items.length - 1].ts)), el('span', 'turn-area', zh ? '进行中' : 'in progress'));
        wrap.append(head);
        group.items.slice().reverse().forEach((item) => wrap.append(entryRow(item)));
        box.append(wrap);
        return;
      }
      const only = !group.header && !group.live && group.items.length === 1 ? group.items[0] : null;
      if (only && (CAMPAIGN.test(only.text) || CHAPTER.test(only.text))) {
        box.append(bannerRow(only, CHAPTER.test(only.text) ? 'chapter' : 'campaign-banner'));
        return;
      }
      if (group.chat && group.items.length > 1) {
        const latest = group.items[group.items.length - 1];
        const wrap = el('div', 'single');
        wrap.append(el('span', 'time', clock(latest.ts)));
        const row = entryRow({ ...latest, text: (zh ? '打听消息 ×' : 'asked around ×') + group.items.length });
        row.title = group.items.map((item) => clock(item.ts) + ' ' + item.text).join('\n');
        wrap.append(row);
        box.append(wrap);
        return;
      }
      if (!group.header) {
        const wrap = el('div', 'single');
        wrap.append(el('span', 'time', clock(group.items[0].ts)));
        group.items.slice().reverse().forEach((item) => wrap.append(entryRow(item)));
        box.append(wrap);
        return;
      }
      // 没有事件也没有明细的委托只有一行小结；其余的只展开最近一个，更早的点开看
      const id = group.header.id;
      const detail = group.header.detail || [];
      if (!group.items.length && !detail.length) {
        const wrap = el('div', 'turn');
        wrap.append(headerRow(group.header));
        box.append(wrap);
        firstTurn = false;
        return;
      }
      const wrap = el('details', 'turn');
      wrap.open = firstTurn || openTurns.has(id);
      if (!firstTurn) {
        wrap.addEventListener('toggle', () => {
          if (wrap.open) openTurns.add(id);
          else openTurns.delete(id);
        });
      }
      firstTurn = false;
      const summary = el('summary');
      summary.append(headerRow(group.header));
      wrap.append(summary);
      group.items.slice().reverse().forEach((item) => wrap.append(entryRow(item)));
      if (detail.length) wrap.append(detailBlock(detail));
      box.append(wrap);
    });
    if (groups.length > MAX_GROUPS) {
      box.append(el('div', 'more', zh ? `更早的 ${groups.length - MAX_GROUPS} 条已省略` : `${groups.length - MAX_GROUPS} older entries hidden`));
    }
    return box;
  }

  // ---------- 入口 ----------

  function render(vm) {
    if (!vm) return;
    lastVm = vm;
    if (vm.phase === 'play' && vm.hero) renderPlay(vm);
    else renderCreate(vm);
  }

  window.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'state') render(event.data.vm);
  });
  window.codeDungeonRender = render;
  post({ type: 'ready' });
})();
