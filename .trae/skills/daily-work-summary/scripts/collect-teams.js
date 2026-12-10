'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { addDays, buildRange, shanghaiDateString, startOfShanghaiDay } = require('./date-utils');

const PROJECT_ROOT = path.resolve(__dirname, '../../../..');
const CONFIG_PATH = path.join(PROJECT_ROOT, 'config', 'daily-summary.json');
const DEFAULT_EVIDENCE_DIR = '_pack_temp/daily_summary';
const MAX_LIST_ROUNDS = 40;
const LIST_SCROLL_WAIT_MS = 450;
const OPEN_TITLE_TIMEOUT_MS = 30000;

function usage() {
  return [
    '用法：',
    '  node collect-teams.js --list-groups',
    '  node collect-teams.js --date today|yesterday|YYYY-MM-DD [--output 文件路径] [--now ISO]',
    '  node collect-teams.js --help',
    '',
    '默认输出：config/daily-summary.json 的 evidenceDir/teams-YYYY-MM-DD.json',
  ].join('\n');
}

function parseArgs(argv) {
  const options = {
    date: 'today',
    now: undefined,
    output: undefined,
    listGroups: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    let name = argument;
    let value;
    const equals = argument.indexOf('=');
    if (argument.startsWith('--') && equals > 0) {
      name = argument.slice(0, equals);
      value = argument.slice(equals + 1);
    }

    if (name === '--help' || name === '-h') {
      options.help = true;
      continue;
    }
    if (name === '--list-groups') {
      if (value !== undefined) throw new Error('--list-groups 不接受参数值');
      options.listGroups = true;
      continue;
    }
    if (name !== '--date' && name !== '--now' && name !== '--output') {
      throw new Error(`未知参数：${argument}`);
    }
    if (value === undefined) {
      index += 1;
      if (index >= argv.length) throw new Error(`${name} 缺少参数值`);
      value = argv[index];
    }
    if (!value) throw new Error(`${name} 的值不能为空`);
    if (name === '--date') options.date = value;
    else if (name === '--now') options.now = value;
    else options.output = value;
  }

  if (options.listGroups && (options.date !== 'today' || options.now)) {
    throw new Error('--list-groups 不能与 --date/--now 同时使用');
  }
  return options;
}

function readJson(filePath, label) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取 ${label}（${filePath}）：${error.message}`);
  }
}

function integerSetting(value, fallback, label, max = 60000) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || !Number.isInteger(number)) {
    throw new Error(`teams.${label} 必须是非负整数`);
  }
  return Math.min(number, max);
}

function readSettings() {
  const config = readJson(CONFIG_PATH, 'daily-summary 配置');
  const teams = config.teams && typeof config.teams === 'object' ? config.teams : {};
  const port = teams.port === undefined ? 9222 : Number(teams.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('teams.port 必须是有效端口号');
  }
  if (teams.groups !== undefined && !Array.isArray(teams.groups)) {
    throw new Error('teams.groups 必须是数组');
  }
  if (teams.myDisplayName !== undefined && typeof teams.myDisplayName !== 'string') {
    throw new Error('teams.myDisplayName 必须是字符串');
  }
  const groupMode = teams.groupMode || 'configured';
  if (groupMode !== 'all-visible' && groupMode !== 'configured') {
    throw new Error('teams.groupMode 仅支持 all-visible 或 configured');
  }

  return {
    evidenceDir: config.evidenceDir || DEFAULT_EVIDENCE_DIR,
    teams: {
      port,
      groupMode,
      myDisplayName: (teams.myDisplayName || '').trim(),
      groups: teams.groups || [],
      scrollRounds: integerSetting(teams.scrollRounds, 3, 'scrollRounds', 30),
      scrollDelayMs: integerSetting(teams.scrollDelayMs, 1200, 'scrollDelayMs'),
      copyDelayMs: integerSetting(teams.copyDelayMs, 500, 'copyDelayMs'),
    },
  };
}

function normalizeText(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
}

function normalizeName(value) {
  return normalizeText(value).toLocaleLowerCase();
}

function canonicalName(value) {
  return normalizeText(value)
    .replace(/\s*[(（](?:你|You)[)）]\s*$/i, '')
    .trim();
}

function nameMatches(left, right) {
  if (!left || !right) return false;
  const a = normalizeName(left);
  const b = normalizeName(right);
  if (a === b) return true;
  return normalizeName(canonicalName(left)) === normalizeName(canonicalName(right));
}

const LIST_TIME_SUFFIX_RE = /^(?:\s+(?:(?:上午|下午|中午|早上|晚上)\s*)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?$/i;
const CHINESE_WEEKDAYS = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
const ENGLISH_WEEKDAYS = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

function parseListActivityDay(value, nowMs = Date.now()) {
  const text = normalizeText(value);
  if (!text) return null;
  const today = shanghaiDateString(new Date(nowMs));
  const todayStart = startOfShanghaiDay(today);
  const makeDay = (day) => ({ day, dayStartMs: startOfShanghaiDay(day) });
  let match;

  try {
    if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
      const absoluteMs = Date.parse(text);
      if (Number.isFinite(absoluteMs)) return makeDay(shanghaiDateString(new Date(absoluteMs)));
    }

    match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\s|$)/);
    if (match) return makeDay(`${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`);

    match = text.match(/^(\d{1,2})月(\d{1,2})日(.*)$/);
    if (match && LIST_TIME_SUFFIX_RE.test(match[3])) {
      return makeDay(`${today.slice(0, 4)}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`);
    }

    match = text.match(/^(\d{1,2})[/-](\d{1,2})(.*)$/);
    if (match && LIST_TIME_SUFFIX_RE.test(match[3])) {
      const month = Number(match[1]);
      const day = Number(match[2]);
      let year = Number(today.slice(0, 4));
      let candidate = makeDay(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
      if (candidate.dayStartMs > todayStart) {
        if (month === 12 && Number(today.slice(5, 7)) === 1) year -= 1;
        else return null;
        candidate = makeDay(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
      }
      return candidate;
    }

    if (/^(?:(?:上午|下午|中午|早上|晚上)\s*)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?$/i.test(text)) {
      return makeDay(today);
    }

    match = text.match(/^(今天|今日|today|刚刚|just now)(.*)$/i);
    if (match && LIST_TIME_SUFFIX_RE.test(match[2])) return makeDay(today);

    match = text.match(/^(昨天|昨日|yesterday)(.*)$/i);
    if (match && LIST_TIME_SUFFIX_RE.test(match[2])) return makeDay(addDays(today, -1));

    match = text.match(/^(前天)(.*)$/);
    if (match && LIST_TIME_SUFFIX_RE.test(match[2])) return makeDay(addDays(today, -2));

    let weekday = null;
    match = text.match(/^(?:周|星期)([一二三四五六日天])(.*)$/);
    if (match && LIST_TIME_SUFFIX_RE.test(match[2])) weekday = CHINESE_WEEKDAYS[match[1]];
    if (weekday === null) {
      match = text.match(/^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(.*)$/i);
      if (match && LIST_TIME_SUFFIX_RE.test(match[2])) {
        weekday = ENGLISH_WEEKDAYS[match[1].toLocaleLowerCase()];
      }
    }
    if (weekday !== null) {
      const [year, month, day] = today.split('-').map(Number);
      const todayWeekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      const daysAgo = (todayWeekday - weekday + 7) % 7;
      return makeDay(addDays(today, -daysAgo));
    }
  } catch {
    return null;
  }
  return null;
}

function resolveListActivityDay(group, nowMs = Date.now()) {
  for (const field of ['lastMessageDateTime', 'lastMessageTimeLabel', 'lastMessageTimeText']) {
    const parsed = parseListActivityDay(group[field], nowMs);
    if (parsed) return { ...parsed, source: field };
  }
  return null;
}

function parseConfiguredGroup(entry, index) {
  if (typeof entry === 'string') {
    const name = entry.trim();
    if (!name) throw new Error(`teams.groups[${index}] 不能为空`);
    return { name, key: '', type: '' };
  }
  if (!entry || typeof entry !== 'object') {
    throw new Error(`teams.groups[${index}] 必须是会话名称字符串或对象`);
  }
  const name = normalizeText(entry.name || entry.title || entry.displayName || '');
  const key = normalizeText(entry.key || entry.conversationKey || entry.id || '');
  if (!name && !key) throw new Error(`teams.groups[${index}] 缺少 name 或 key`);
  return { name, key, type: normalizeText(entry.type || '') };
}

function outputPathFor(options, settings, fileName) {
  if (options.output) return path.resolve(process.cwd(), options.output);
  return path.resolve(PROJECT_ROOT, settings.evidenceDir, fileName);
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

class LoginRequiredError extends Error {
  constructor() {
    super('TEAMS_LOGIN_REQUIRED');
    this.name = 'LoginRequiredError';
  }
}

async function connectTeams(port) {
  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  } catch (error) {
    throw new Error(`无法连接 Chrome CDP 127.0.0.1:${port}：${error.message}`);
  }

  const pages = browser.contexts().flatMap((context) => context.pages());
  const teamsPage = pages.find((page) => /^https:\/\/teams\.(?:cloud\.microsoft|microsoft\.com)\//i.test(page.url()));
  if (!teamsPage) {
    const loginPage = pages.find((page) => page.url().includes('login.microsoftonline.com'));
    try {
      await browser.close();
    } catch {
      // Ignore disconnect errors.
    }
    if (loginPage) throw new LoginRequiredError();
    throw new Error(`未找到已打开的 Teams 页面；当前标签页：${pages.map((page) => page.url()).join('、') || '无'}`);
  }

  await teamsPage.bringToFront().catch(() => {});
  return { browser, page: teamsPage };
}

async function disconnect(browser) {
  if (!browser) return;
  try {
    await browser.close();
  } catch {
    // CDP close only disconnects this automation session.
  }
}

async function readConversationList(page) {
  return page.evaluate(() => {
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const visible = (element) => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };

    const rails = Array.from(document.querySelectorAll('[data-tid="simple-collab-dnd-rail"][role="tree"]'))
      .filter(visible);
    const rail = rails[0] || null;
    const scope = rail || document;
    const items = Array.from(scope.querySelectorAll('div[role="treeitem"][data-testid="list-item"]'));

    const groups = items.map((item) => {
      const titleElement = item.querySelector('[id^="title-chat-list-item_"]');
      const firstLine = (item.innerText || item.textContent || '')
        .split('\n')
        .map((line) => line.trim())
        .find(Boolean) || '';
      const name = clean(
        (titleElement && (titleElement.innerText || titleElement.textContent))
        || item.getAttribute('aria-label')
        || firstLine,
      );
      const timeElement = item.querySelector(
        '[id^="time-chat-list-item_"], [id^="time-channel-list-item_"], time',
      );
      const lastMessageTimeText = clean(timeElement?.innerText || timeElement?.textContent);
      const lastMessageDateTime = timeElement?.getAttribute('datetime')
        || timeElement?.querySelector('time')?.getAttribute('datetime')
        || '';
      const lastMessageTimeLabel = timeElement?.getAttribute('title')
        || timeElement?.getAttribute('aria-label')
        || '';
      const treeItemValue = item.getAttribute('data-fui-tree-item-value') || '';
      const titleId = titleElement?.id || '';
      const titleKey = titleId.startsWith('title-chat-list-item_')
        ? titleId.slice('title-chat-list-item_'.length)
        : '';
      const valueKey = treeItemValue.includes('|') ? treeItemValue.split('|').pop() : '';
      const rawType = `${treeItemValue} ${item.getAttribute('data-tid') || ''}`;
      let type = 'chat';
      if (/OneOnOne/i.test(rawType)) type = 'oneOnOneChat';
      else if (/MeetingChat/i.test(rawType)) type = 'meetingChat';
      else if (/GroupChat/i.test(rawType)) type = 'groupChat';
      else if (/channel/i.test(rawType)) type = 'channel';

      const selfMatch = name.match(/\s*[(（](你|You)[)）]\s*$/i);
      return {
        name,
        key: titleKey || valueKey || treeItemValue || name,
        type,
        treeItemValue,
        lastMessageTimeText,
        lastMessageDateTime,
        lastMessageTimeLabel,
        selfName: selfMatch ? clean(name.slice(0, selfMatch.index)) : '',
        isSelf: Boolean(selfMatch),
      };
    }).filter((group) => group.name);

    return {
      groups,
      rail: rail ? {
        scrollTop: rail.scrollTop,
        scrollHeight: rail.scrollHeight,
        clientHeight: rail.clientHeight,
      } : null,
    };
  });
}

async function setRailScroll(page, mode) {
  return page.evaluate((scrollMode) => {
    const rail = Array.from(document.querySelectorAll('[data-tid="simple-collab-dnd-rail"][role="tree"]'))
      .find((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
    if (!rail) return null;
    const before = rail.scrollTop;
    if (scrollMode === 'top') rail.scrollTop = 0;
    else if (scrollMode === 'bottom') rail.scrollTop = rail.scrollHeight;
    else {
      const delta = Math.max(240, rail.clientHeight * 0.82);
      rail.scrollTop = Math.min(rail.scrollHeight, rail.scrollTop + delta);
    }
    return { before, scrollTop: rail.scrollTop, scrollHeight: rail.scrollHeight, clientHeight: rail.clientHeight };
  }, mode);
}

function mergeListGroups(map, groups) {
  for (const group of groups) {
    const identity = group.key || group.treeItemValue || group.name;
    const existing = map.get(identity);
    if (!existing) map.set(identity, group);
    else if ((!existing.name || existing.name === existing.key) && group.name) {
      map.set(identity, { ...existing, ...group });
    }
  }
}

function findConfiguredGroup(groups, target) {
  const matchingNames = target.name
    ? groups.filter((group) => nameMatches(group.name, target.name))
    : [];
  const keyMatches = target.key
    ? groups.filter((group) => group.key === target.key || group.treeItemValue === target.key)
    : [];

  if (target.name) {
    if (target.key) {
      const preferred = matchingNames.find((group) => group.key === target.key || group.treeItemValue === target.key);
      if (preferred) return preferred;
    }
    return matchingNames[0] || null;
  }
  return keyMatches[0] || null;
}

async function enumerateGroups(page) {
  const discovered = new Map();
  const first = await readConversationList(page);
  mergeListGroups(discovered, first.groups);
  const initialTop = first.rail?.scrollTop || 0;
  let reachedBottom = false;
  let incompleteReason = first.rail ? '' : '未找到会话列表滚动容器，仅能发现当前可见会话';

  if (first.rail) {
    await setRailScroll(page, 'top');
    await page.waitForTimeout(LIST_SCROLL_WAIT_MS);
    let lastSignature = '';
    let stableRounds = 0;

    for (let round = 0; round < MAX_LIST_ROUNDS; round += 1) {
      const snapshot = await readConversationList(page);
      mergeListGroups(discovered, snapshot.groups);
      if (!snapshot.rail) {
        incompleteReason = '会话列表滚动容器在枚举过程中消失，可能遗漏未加载的会话';
        break;
      }

      const { scrollTop, scrollHeight, clientHeight } = snapshot.rail;
      const atBottom = scrollTop + clientHeight >= scrollHeight - 8;
      const signature = `${scrollHeight}:${discovered.size}`;
      if (atBottom) {
        stableRounds = signature === lastSignature ? stableRounds + 1 : 0;
        if (stableRounds >= 2) {
          reachedBottom = true;
          break;
        }
        await setRailScroll(page, 'bottom');
      } else {
        stableRounds = 0;
        await setRailScroll(page, 'down');
      }
      lastSignature = signature;
      await page.waitForTimeout(LIST_SCROLL_WAIT_MS);
    }

    if (!reachedBottom && !incompleteReason) {
      incompleteReason = `会话列表滚动未确认到达底部（最多 ${MAX_LIST_ROUNDS} 轮），可能遗漏未加载的会话`;
    }

    await setRailScroll(page, 'top').catch(() => {});
    if (initialTop > 0) {
      await page.evaluate((top) => {
        const rail = document.querySelector('[data-tid="simple-collab-dnd-rail"][role="tree"]');
        if (rail) rail.scrollTop = top;
      }, initialTop).catch(() => {});
    }
  }

  const groups = Array.from(discovered.values()).map((group) => ({
    name: group.name,
    key: group.key,
    type: group.type,
    ...(group.treeItemValue ? { treeItemValue: group.treeItemValue } : {}),
    ...(group.lastMessageTimeText ? { lastMessageTimeText: group.lastMessageTimeText } : {}),
    ...(group.lastMessageDateTime ? { lastMessageDateTime: group.lastMessageDateTime } : {}),
    ...(group.lastMessageTimeLabel ? { lastMessageTimeLabel: group.lastMessageTimeLabel } : {}),
    ...(group.selfName ? { selfName: group.selfName } : {}),
    ...(group.isSelf ? { isSelf: true } : {}),
  }));
  const warnings = incompleteReason
    ? [makeWarning('GROUP_LIST_INCOMPLETE', incompleteReason)]
    : [];
  return { groups, reachedBottom, warnings };
}

async function findGroupForCollection(page, target, rememberSelfNames) {
  let snapshot = await readConversationList(page);
  for (const group of snapshot.groups) {
    if (group.selfName) rememberSelfNames.add(group.selfName);
  }
  let candidate = findConfiguredGroup(snapshot.groups, target);
  if (candidate) return candidate;
  if (!snapshot.rail) return null;

  await setRailScroll(page, 'top');
  await page.waitForTimeout(LIST_SCROLL_WAIT_MS);
  let lastSignature = '';
  let stableRounds = 0;

  for (let round = 0; round < MAX_LIST_ROUNDS; round += 1) {
    snapshot = await readConversationList(page);
    for (const group of snapshot.groups) {
      if (group.selfName) rememberSelfNames.add(group.selfName);
    }
    candidate = findConfiguredGroup(snapshot.groups, target);
    if (candidate) return candidate;
    if (!snapshot.rail) break;

    const { scrollTop, scrollHeight, clientHeight } = snapshot.rail;
    const atBottom = scrollTop + clientHeight >= scrollHeight - 8;
    const signature = `${scrollHeight}:${snapshot.groups.length}`;
    if (atBottom) {
      stableRounds = signature === lastSignature ? stableRounds + 1 : 0;
      if (stableRounds >= 2) break;
      await setRailScroll(page, 'bottom');
    } else {
      stableRounds = 0;
      await setRailScroll(page, 'down');
    }
    lastSignature = signature;
    await page.waitForTimeout(LIST_SCROLL_WAIT_MS);
  }
  return null;
}

async function clickConversationItem(page, candidate) {
  const handle = await page.evaluateHandle((item) => {
    const items = Array.from(document.querySelectorAll('div[role="treeitem"][data-testid="list-item"]'));
    return items.find((element) => {
      if (item.treeItemValue && element.getAttribute('data-fui-tree-item-value') === item.treeItemValue) {
        return true;
      }
      const title = element.querySelector('[id^="title-chat-list-item_"]');
      const titleText = String(title?.innerText || title?.textContent || '').replace(/\s+/g, ' ').trim();
      return titleText && titleText === item.name;
    }) || null;
  }, candidate);

  const element = handle.asElement();
  try {
    if (!element) throw new Error('目标会话在点击前从虚拟列表中消失');
    await element.scrollIntoViewIfNeeded().catch(() => {});
    await element.click({ timeout: 10000 });
  } finally {
    await handle.dispose().catch(() => {});
  }
}

async function readChatHeader(page) {
  return page.evaluate(() => {
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      if (rect.width <= 0 || rect.height <= 0 || style.display === 'none' || style.visibility === 'hidden') return false;
      return typeof element.checkVisibility !== 'function'
        || element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    };
    const values = Array.from(document.querySelectorAll('[data-tid="chat-title"], [data-tid="channel-title"]'))
      .filter(visible)
      .map((element) => {
        const raw = element.innerText || element.textContent || element.getAttribute('title') || '';
        const rect = element.getBoundingClientRect();
        return { title: clean(raw), x: Math.round(rect.x), y: Math.round(rect.y) };
      })
      .filter((item) => item.title);
    values.sort((left, right) => (right.x - left.x) || (left.y - right.y));

    const selected = Array.from(document.querySelectorAll('div[role="treeitem"][data-testid="list-item"][aria-selected="true"]'))
      .map((item) => {
        const title = item.querySelector('[id^="title-chat-list-item_"]');
        const titleId = title?.id || '';
        return {
          treeItemValue: item.getAttribute('data-fui-tree-item-value') || '',
          key: titleId.startsWith('title-chat-list-item_') ? titleId.slice('title-chat-list-item_'.length) : '',
          name: clean(title?.innerText || title?.textContent),
        };
      });

    return {
      title: values[0]?.title || null,
      titles: values.map((item) => item.title),
      selected,
    };
  });
}

function groupTitleAliasMatches(actualTitle, expectedName) {
  const match = normalizeText(actualTitle).match(/^(.+?)(?:[,，]\s*|\s*)\+\d+$/);
  if (!match || !expectedName.includes('和')) return false;
  const firstParticipant = expectedName.split('和')[0].trim();
  return Boolean(firstParticipant) && nameMatches(match[1], firstParticipant);
}

async function waitForChatTitle(page, candidate, copyDelayMs) {
  const expectedName = candidate.name || candidate.key;
  const deadline = Date.now() + OPEN_TITLE_TIMEOUT_MS;
  let header = { title: null, titles: [], selected: [] };
  let matchType = null;
  let matchedTitle = null;
  while (Date.now() < deadline) {
    header = await readChatHeader(page);
    const titles = header.titles.length ? header.titles : [header.title].filter(Boolean);
    matchedTitle = titles.find((title) => nameMatches(title, expectedName)) || null;
    if (matchedTitle) {
      matchType = 'exact';
      break;
    }
    matchedTitle = titles.find((title) => groupTitleAliasMatches(title, expectedName)) || null;
    if (matchedTitle) {
      matchType = 'group-alias';
      break;
    }
    await page.waitForTimeout(300);
  }
  if (!matchType) {
    const actual = header.title || header.titles[0] || '未读取到标题';
    const error = new Error(`会话标题不匹配：期望“${expectedName}”，实际“${actual}”`);
    error.code = 'TITLE_MISMATCH';
    error.actualTitle = actual;
    error.titles = header.titles;
    error.selected = header.selected;
    throw error;
  }
  await page.waitForTimeout(copyDelayMs);
  return { title: matchedTitle, matchType };
}

async function readMessageSnapshot(page) {
  return page.evaluate(() => {
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const visible = (element) => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      if (rect.width <= 0 || rect.height <= 0 || style.display === 'none' || style.visibility === 'hidden') return false;
      if (typeof element.checkVisibility === 'function'
        && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      return true;
    };

    const viewports = Array.from(document.querySelectorAll('[data-tid="message-pane-list-viewport"]'))
      .filter(visible)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return { element, area: rect.width * rect.height };
      })
      .sort((left, right) => right.area - left.area);
    const viewport = viewports[0]?.element || null;
    const nodes = viewport
      ? Array.from(viewport.querySelectorAll('[data-tid="chat-pane-message"]')).filter(visible)
      : [];

    const messages = nodes.map((element) => {
      const attrMid = element.getAttribute('data-mid') || '';
      const elementId = element.id || '';
      const idMid = elementId.startsWith('message-body-') ? elementId.slice('message-body-'.length) : '';
      const mid = attrMid || idMid || '';
      const row = element.closest('[data-tid="chat-pane-item"]');
      const attributionScope = row || element;

      const times = Array.from(attributionScope.querySelectorAll('time[datetime]'));
      let timeElement = element.querySelector('time[datetime]');
      if (mid) timeElement = times.find((time) => time.id === `timestamp-${mid}`) || timeElement;
      if (!timeElement && times.length === 1) timeElement = times[0];

      const authors = Array.from(attributionScope.querySelectorAll('[data-tid="message-author-name"]'));
      let authorElement = authors[0] || null;
      if (mid) authorElement = authors.find((author) => author.id === `author-${mid}`) || authorElement;

      let ownMarker = false;
      let ownNode = element;
      while (ownNode) {
        if (/ChatMyMessage/.test(String(ownNode.className || ''))) {
          ownMarker = true;
          break;
        }
        if (!row || ownNode === row) break;
        ownNode = ownNode.parentElement;
      }

      const avatar = row?.querySelector('[data-tid="message-avatar"]');
      const personElement = avatar?.closest('[data-person-mri]')
        || row?.querySelector('.fui-ChatMessage__avatar [data-person-mri]');
      const personMri = personElement?.getAttribute('data-person-mri') || '';

      const contentElement = element.querySelector('[data-message-content]');
      let text = '';
      if (contentElement) {
        text = clean(contentElement.getAttribute('aria-label'))
          || clean(contentElement.innerText)
          || clean(contentElement.textContent);
      }
      if (!text) text = clean(element.innerText || element.textContent);

      const timeText = clean(timeElement?.innerText)
        || clean(timeElement?.getAttribute('aria-label'))
        || clean(timeElement?.getAttribute('title'));
      const author = clean(authorElement?.innerText)
        || clean(authorElement?.getAttribute('aria-label'))
        || clean(authorElement?.textContent);
      return {
        mid,
        attrMid,
        datetime: timeElement?.getAttribute('datetime') || '',
        timeText,
        author,
        personMri,
        text,
        myMessageClass: ownMarker,
      };
    });

    return {
      messages,
      viewport: viewport ? {
        scrollTop: viewport.scrollTop,
        scrollHeight: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
      } : null,
    };
  });
}

async function scrollMessagesUp(page) {
  return page.evaluate(() => {
    const viewport = Array.from(document.querySelectorAll('[data-tid="message-pane-list-viewport"]'))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        if (rect.width <= 0 || rect.height <= 0 || style.display === 'none' || style.visibility === 'hidden') return false;
        return typeof element.checkVisibility !== 'function'
          || element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      })
      .map((element) => ({ element, area: element.getBoundingClientRect().width * element.getBoundingClientRect().height }))
      .sort((left, right) => right.area - left.area)[0]?.element || null;
    if (!viewport) return null;
    const before = viewport.scrollTop;
    const delta = Math.max(160, viewport.clientHeight * 0.82);
    viewport.scrollTop = Math.max(0, before - delta);
    return {
      before,
      scrollTop: viewport.scrollTop,
      scrollHeight: viewport.scrollHeight,
      clientHeight: viewport.clientHeight,
    };
  });
}

function hashText(value) {
  let hash = 2166136261;
  const text = String(value || '');
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function validTimestamp(value) {
  const number = Date.parse(value);
  return Number.isFinite(number) ? number : NaN;
}

function midTimestamp(mid) {
  if (!/^\d{13}$/.test(String(mid || ''))) return NaN;
  const number = Number(mid);
  if (!Number.isSafeInteger(number)) return NaN;
  const min = Date.UTC(2000, 0, 1);
  const max = Date.now() + 24 * 60 * 60 * 1000;
  return number >= min && number <= max ? number : NaN;
}

function normalizeMessage(raw, conversationKey = '') {
  const datetimeMs = validTimestamp(raw.datetime);
  const midMs = midTimestamp(raw.mid);
  let timeMs = NaN;
  let timeSource = 'unknown';
  if (Number.isFinite(datetimeMs)) {
    timeMs = datetimeMs;
    timeSource = 'time[datetime]';
  } else if (Number.isFinite(midMs)) {
    timeMs = midMs;
    timeSource = 'data-mid';
  }

  const fallbackSeed = `${conversationKey}|${raw.author || ''}|${raw.text || ''}`;
  const mid = raw.mid || `dom-${hashText(fallbackSeed)}`;
  return {
    mid,
    conversationKey,
    midSource: raw.mid ? (raw.attrMid ? 'data-mid' : 'element-id') : 'content-hash',
    datetime: raw.datetime || null,
    timeText: raw.timeText || null,
    author: raw.author || '',
    personMri: raw.personMri || '',
    text: raw.text || '',
    myMessageClass: Boolean(raw.myMessageClass),
    timeMs,
    timeSource,
  };
}

function timeRank(message) {
  if (message.timeSource === 'time[datetime]') return 2;
  if (message.timeSource === 'data-mid') return 1;
  return 0;
}

function mergeMessages(messageMap, rawMessages, conversationKey) {
  for (const raw of rawMessages) {
    const incoming = normalizeMessage(raw, conversationKey);
    const mapKey = `${conversationKey}\u0000${incoming.mid}`;
    const existing = messageMap.get(mapKey);
    if (!existing) {
      messageMap.set(mapKey, incoming);
      continue;
    }

    const merged = { ...existing };
    if (incoming.author && (!merged.author || merged.author.length < incoming.author.length)) {
      merged.author = incoming.author;
    }
    if (incoming.personMri && !merged.personMri) merged.personMri = incoming.personMri;
    if (incoming.text.length > merged.text.length) merged.text = incoming.text;
    merged.myMessageClass = merged.myMessageClass || incoming.myMessageClass;
    if (timeRank(incoming) > timeRank(merged)) {
      merged.timeMs = incoming.timeMs;
      merged.timeSource = incoming.timeSource;
      merged.datetime = incoming.datetime;
      merged.timeText = incoming.timeText || merged.timeText;
    } else if (!merged.timeText && incoming.timeText) {
      merged.timeText = incoming.timeText;
    }
    messageMap.set(mapKey, merged);
  }
}

function earliestTime(messages) {
  const times = messages.map((message) => message.timeMs).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

function latestTime(messages) {
  const times = messages.map((message) => message.timeMs).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

function isoOrNull(timeMs) {
  return Number.isFinite(timeMs) ? new Date(timeMs).toISOString() : null;
}

function viewportAtTop(viewport) {
  if (!viewport) return false;
  return viewport.scrollTop <= 2 || viewport.scrollHeight <= viewport.clientHeight + 4;
}

async function collectConversationMessages(page, range, settings, conversationKey) {
  const messageMap = new Map();
  const scrollHistory = [];
  let snapshot = await readMessageSnapshot(page);
  mergeMessages(messageMap, snapshot.messages, conversationKey);
  let viewport = snapshot.viewport;
  let reachedTop = viewportAtTop(viewport);
  let stalledRounds = 0;

  for (let round = 1; round <= settings.scrollRounds; round += 1) {
    const messages = Array.from(messageMap.values());
    const earliest = earliestTime(messages);
    if (earliest !== null && earliest <= range.startMs) break;
    if (reachedTop) break;

    const beforeEarliest = earliest;
    const beforeViewport = viewport;
    const immediate = await scrollMessagesUp(page);
    await page.waitForTimeout(settings.scrollDelayMs);
    snapshot = await readMessageSnapshot(page);
    mergeMessages(messageMap, snapshot.messages, conversationKey);
    viewport = snapshot.viewport;

    const afterEarliest = earliestTime(Array.from(messageMap.values()));
    const improved = beforeEarliest === null
      ? afterEarliest !== null
      : afterEarliest !== null && afterEarliest < beforeEarliest;
    const noMovement = Boolean(beforeViewport && viewport)
      && Math.abs(viewport.scrollTop - beforeViewport.scrollTop) < 2
      && Math.abs(viewport.scrollHeight - beforeViewport.scrollHeight) < 2;
    const atTop = viewportAtTop(viewport);

    scrollHistory.push({
      round,
      beforeScrollTop: immediate?.before ?? beforeViewport?.scrollTop ?? null,
      scrollTop: viewport?.scrollTop ?? null,
      scrollHeight: viewport?.scrollHeight ?? null,
      clientHeight: viewport?.clientHeight ?? null,
      loadedMessages: messageMap.size,
      earliestLoadedAt: isoOrNull(afterEarliest),
    });

    if (atTop) {
      reachedTop = true;
      if (!improved) break;
    }
    if (noMovement && !improved) stalledRounds += 1;
    else stalledRounds = 0;
    if (stalledRounds >= 2) break;
    if (afterEarliest !== null && afterEarliest <= range.startMs) break;
  }

  const messages = Array.from(messageMap.values());
  return {
    messages,
    viewport,
    reachedTop,
    stalled: stalledRounds >= 2,
    scrollHistory,
  };
}

function makeWarning(code, message, extra = {}) {
  return { code, message, ...extra };
}

function finalizeGroupResult(group) {
  group.warning = group.warnings.map((item) => item.message).join('；') || null;
  if (group.errors.length && group.status !== 'partial') group.status = 'failed';
  else if (group.warnings.length && group.status === 'complete') group.status = 'partial';
  return group;
}

async function collectOneGroup(page, target, range, settings, identity) {
  const displayName = target.name || target.key;
  const result = {
    name: displayName,
    key: target.key || null,
    type: target.type || null,
    actualTitle: null,
    titleMatch: null,
    status: 'complete',
    loadedMessages: 0,
    matchedMessages: 0,
    earliestLoadedAt: null,
    latestLoadedAt: null,
    warning: null,
    warnings: [],
    errors: [],
    scrollTop: null,
    scrollHeight: null,
    reachedTop: false,
    coversRangeStart: false,
    unrecognizedTimeMessages: 0,
    midTimeMessages: 0,
    missingMidMessages: 0,
    scrollHistory: [],
    _messages: [],
  };

  try {
    const candidate = await findGroupForCollection(page, target, identity.listSelfNames);
    if (!candidate) {
      const message = `左侧会话列表未找到准确名称为“${displayName}”的会话`;
      result.status = 'failed';
      result.errors.push(makeWarning('GROUP_NOT_FOUND', message));
      return finalizeGroupResult(result);
    }

    result.key = candidate.key || result.key;
    result.type = candidate.type || result.type;
    if (candidate.lastMessageTimeText) result.lastMessageTimeText = candidate.lastMessageTimeText;
    if (candidate.lastMessageDateTime) result.lastMessageDateTime = candidate.lastMessageDateTime;
    if (candidate.lastMessageTimeLabel) result.lastMessageTimeLabel = candidate.lastMessageTimeLabel;
    const listActivity = resolveListActivityDay(candidate, range.nowMs);
    if (listActivity) result.lastActivityDay = listActivity.day;
    if (listActivity && listActivity.dayStartMs < range.startMs) {
      result.status = 'skipped';
      result.skippedByLastActivity = true;
      result.skipReason = 'LAST_ACTIVITY_BEFORE_RANGE';
      result.coverageBasis = 'conversation-list-last-activity';
      return finalizeGroupResult(result);
    }

    await clickConversationItem(page, candidate);
    const title = await waitForChatTitle(page, candidate, settings.copyDelayMs);
    result.actualTitle = title.title;
    result.titleMatch = title.matchType;

    const conversationKey = candidate.key || candidate.treeItemValue || candidate.name;
    const collected = await collectConversationMessages(page, range, settings, conversationKey);
    result._messages = collected.messages;
    result.loadedMessages = collected.messages.length;
    result.scrollTop = collected.viewport?.scrollTop ?? null;
    result.scrollHeight = collected.viewport?.scrollHeight ?? null;
    result.reachedTop = collected.reachedTop;
    result.scrollHistory = collected.scrollHistory;

    const earliest = earliestTime(collected.messages);
    const latest = latestTime(collected.messages);
    result.earliestLoadedAt = isoOrNull(earliest);
    result.latestLoadedAt = isoOrNull(latest);
    result.coversRangeStart = earliest !== null && earliest <= range.startMs;
    result.unrecognizedTimeMessages = collected.messages.filter((message) => !Number.isFinite(message.timeMs)).length;
    result.midTimeMessages = collected.messages.filter((message) => message.timeSource === 'data-mid').length;
    result.missingMidMessages = collected.messages.filter((message) => message.midSource !== 'data-mid').length;

    for (const message of collected.messages) {
      if (message.myMessageClass && message.author) {
        identity.ownAuthors.add(message.author);
      }
    }

    if (!collected.viewport && collected.messages.length === 0) {
      result.warnings.push(makeWarning('MESSAGE_VIEWPORT_NOT_FOUND', '未找到消息滚动容器，无法确认消息是否加载'));
    } else if (collected.messages.length === 0) {
      result.warnings.push(makeWarning('NO_MESSAGES_LOADED', '未读取到消息节点，无法确认是空会话还是加载失败'));
    }
    if (result.unrecognizedTimeMessages > 0) {
      result.warnings.push(makeWarning(
        'UNRECOGNIZED_MESSAGE_TIME',
        `${result.unrecognizedTimeMessages} 条消息无法识别时间，未纳入统计`,
      ));
    }
    if (result.missingMidMessages > 0) {
      result.warnings.push(makeWarning(
        'UNSTABLE_MESSAGE_ID',
        `${result.missingMidMessages} 条消息缺少 data-mid，使用元素 ID 或正文哈希去重`,
      ));
    }
    if (earliest === null) {
      result.warnings.push(makeWarning('NO_VALID_MESSAGE_TIME', '已加载消息均无有效时间，无法确认当天覆盖范围'));
    } else if (earliest > range.startMs && !collected.reachedTop) {
      result.warnings.push(makeWarning(
        'INCOMPLETE_HISTORY',
        '仅加载最近内容，可能遗漏当天更早消息',
        { earliestLoadedAt: result.earliestLoadedAt, rangeStart: range.start },
      ));
    }
    if (collected.stalled && !result.coversRangeStart) {
      result.warnings.push(makeWarning('SCROLL_STALLED', '向上滚动未继续加载更早消息，历史覆盖可能不完整'));
    }
  } catch (error) {
    const message = error.message || String(error);
    result.status = result._messages.length ? 'partial' : 'failed';
    const code = error.code || 'GROUP_READ_FAILED';
    result.errors.push(makeWarning(code, message, {
      ...(error.actualTitle ? { actualTitle: error.actualTitle } : {}),
      ...(error.titles?.length ? { titleCandidates: error.titles } : {}),
      ...(error.selected?.length ? { selectedConversations: error.selected } : {}),
    }));
    if (result._messages.length) {
      result.warnings.push(makeWarning('PARTIAL_READ', '读取过程中发生异常，仅保留已成功加载的消息'));
    }
  }

  return finalizeGroupResult(result);
}

function resolveIdentityNames(identity) {
  const configuredName = identity.configuredName || '';
  const listNames = Array.from(identity.listSelfNames || []);
  const ownNames = Array.from(identity.ownAuthors || []);
  const verifiedNames = listNames.length ? listNames : ownNames;
  const configuredMismatch = Boolean(
    configuredName
    && verifiedNames.length
    && !verifiedNames.some((name) => nameMatches(name, configuredName)),
  );
  const selfNames = new Set(verifiedNames);
  if (configuredName && !configuredMismatch) selfNames.add(configuredName);
  const fallbackSelfName = (configuredName && !configuredMismatch ? configuredName : '')
    || verifiedNames[0]
    || '';
  return { selfNames, fallbackSelfName, configuredMismatch };
}

function buildActivities(groupResults, range, identity) {
  const resolution = resolveIdentityNames(identity);
  identity.configuredMismatch = resolution.configuredMismatch;
  const { selfNames, fallbackSelfName } = resolution;
  const isSelfAuthor = (author) => Boolean(author) && Array.from(selfNames).some((name) => nameMatches(author, name));

  const authorNameByMri = new Map();
  const ownMris = new Set();
  for (const group of groupResults) {
    for (const message of group._messages || []) {
      if (message.personMri && message.author && !authorNameByMri.has(message.personMri)) {
        authorNameByMri.set(message.personMri, message.author);
      }
      const selfAuthor = isSelfAuthor(message.author);
      if (message.personMri && (selfAuthor || (message.myMessageClass && !message.author))) {
        ownMris.add(message.personMri);
      }
    }
  }

  const activities = new Map();
  for (const group of groupResults) {
    let matched = 0;
    let unrecognizedAuthors = 0;
    let ownershipConflicts = 0;
    for (const message of group._messages || []) {
      if (!Number.isFinite(message.timeMs) || message.timeMs < range.startMs || message.timeMs >= range.endMs) {
        continue;
      }

      let author = message.author || '';
      let authorSource = author ? 'message-author' : '';
      if (!author && message.personMri && authorNameByMri.has(message.personMri)) {
        author = authorNameByMri.get(message.personMri);
        authorSource = 'same-person-mri';
      }
      const authorIsSelf = isSelfAuthor(author);
      const markedOwn = message.myMessageClass || (message.personMri && ownMris.has(message.personMri));

      if (author && message.myMessageClass && !authorIsSelf) {
        ownershipConflicts += 1;
        continue;
      }
      if (!author && markedOwn && fallbackSelfName) {
        author = fallbackSelfName;
        authorSource = message.myMessageClass ? 'ChatMyMessage-identity' : 'known-own-person-mri';
      }
      if (!author) {
        unrecognizedAuthors += 1;
        continue;
      }
      if (!authorIsSelf) continue;

      matched += 1;
      const conversationKey = group.key || group.name;
      const summary = normalizeText(message.text).slice(0, 500) || '[无文本内容]';
      const id = `teams:${conversationKey}:${message.mid}`;
      const occurredAt = new Date(message.timeMs).toISOString();
      activities.set(id, {
        id,
        source: 'teams',
        type: 'teams_message',
        occurredAt,
        title: group.actualTitle || group.name,
        summary,
        url: '',
        project: '',
        container: group.actualTitle || group.name,
        detail: {
          author: author || null,
          mid: message.mid,
          datetime: message.datetime,
          timeText: message.timeText,
          timeSource: message.timeSource,
          authorSource,
          myMessage: true,
        },
      });
    }
    group.matchedMessages = matched;
    group.unrecognizedAuthorMessages = unrecognizedAuthors;
    group.ownershipConflicts = ownershipConflicts;

    if (unrecognizedAuthors > 0) {
      group.warnings.push(makeWarning(
        'UNRECOGNIZED_AUTHOR',
        `${unrecognizedAuthors} 条当天范围内的消息无法可靠确认作者，未计入本人`,
        { count: unrecognizedAuthors },
      ));
    }
    if (ownershipConflicts > 0) {
      group.warnings.push(makeWarning(
        'AUTHOR_OWNERSHIP_CONFLICT',
        `${ownershipConflicts} 条消息的作者与本人标记冲突，未计入本人`,
        { count: ownershipConflicts },
      ));
    }

    const identityKnown = Boolean(identity.configuredName || identity.listSelfNames.size || identity.ownAuthors.size);
    if (!group.skippedByLastActivity && !identityKnown) {
      group.warnings.push(makeWarning(
        'SELF_IDENTITY_UNCONFIRMED',
        '无法确认本人显示名；作者不能可靠确认的消息未计入本人',
      ));
    }
    finalizeGroupResult(group);
  }

  return Array.from(activities.values()).sort((left, right) => {
    return left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id);
  });
}

function publicGroup(group) {
  const { _messages, ...rest } = group;
  return rest;
}

function aggregateCoverage(groupResults, activities, warnings, errors) {
  let status = 'complete';
  if (groupResults.length && groupResults.every((group) => group.status === 'failed')) status = 'failed';
  else if (groupResults.some((group) => group.status !== 'complete' && group.status !== 'skipped')) status = 'partial';

  return {
    status,
    groupCount: groupResults.length,
    skippedByLastActivity: groupResults.filter((group) => group.skippedByLastActivity).length,
    activities: activities.length,
    loadedMessages: groupResults.reduce((sum, group) => sum + group.loadedMessages, 0),
    matchedMessages: groupResults.reduce((sum, group) => sum + group.matchedMessages, 0),
    groups: groupResults.map(publicGroup),
    warnings,
    errors,
  };
}

function makeOutput(range, identity, activities, coverage, warnings, errors) {
  const resolution = resolveIdentityNames(identity);
  const displayName = Array.from(identity.listSelfNames)[0]
    || Array.from(identity.ownAuthors)[0]
    || resolution.fallbackSelfName
    || null;
  const identitySource = identity.listSelfNames.size ? 'self-chat-marker'
    : identity.ownAuthors.size ? 'ChatMyMessage-author'
      : identity.configuredName && !resolution.configuredMismatch ? 'myDisplayName'
        : null;

  return {
    schemaVersion: 1,
    date: range.targetDate,
    range: {
      timezone: range.timezone,
      start: range.start,
      end: range.end,
      queryStart: range.queryStart,
      queryEnd: range.queryEnd,
    },
    generatedAt: new Date().toISOString(),
    user: {
      displayName,
      identitySource,
    },
    activities,
    coverage,
    warnings,
    errors,
  };
}

async function runListGroups(options, settings) {
  const { browser, page } = await connectTeams(settings.teams.port);
  let discovery;
  try {
    discovery = await enumerateGroups(page);
  } finally {
    await disconnect(browser);
  }

  const filePath = outputPathFor(options, settings, 'teams-groups.json');
  writeJson(filePath, discovery.groups);
  console.log(JSON.stringify(discovery.groups, null, 2));
  console.error(`已保存会话列表：${filePath}`);
  for (const warning of discovery.warnings) console.error(`警告：${warning.message}`);
}

async function runCollection(options, settings, range) {
  const configuredGroups = settings.teams.groups.map(parseConfiguredGroup);
  const warnings = [];
  const errors = [];

  if (settings.teams.groupMode === 'configured' && !configuredGroups.length) {
    const warning = makeWarning(
      'GROUPS_NOT_CONFIGURED',
      '未配置 teams.groups，未采集任何会话；请先运行 --list-groups 并配置准确名称，或改用 groupMode=all-visible，不能视为覆盖所有聊天',
    );
    warnings.push({ source: 'teams', ...warning });
    const coverageWarnings = [warning];
    const coverage = {
      status: 'skipped',
      groupMode: settings.teams.groupMode,
      groupCount: 0,
      activities: 0,
      loadedMessages: 0,
      matchedMessages: 0,
      groups: [],
      warnings: coverageWarnings,
      errors: [],
    };
    const output = makeOutput(range, {
      configuredName: settings.teams.myDisplayName,
      listSelfNames: new Set(),
      ownAuthors: new Set(),
    }, [], coverage, warnings, errors);
    const filePath = outputPathFor(options, settings, `teams-${range.targetDate}.json`);
    writeJson(filePath, output);
    console.log(`已写入 ${filePath}`);
    console.log('activities=0, groups=0, status=skipped, warnings=1, errors=0');
    return;
  }

  const { browser, page } = await connectTeams(settings.teams.port);
  const identity = {
    configuredName: settings.teams.myDisplayName,
    listSelfNames: new Set(),
    ownAuthors: new Set(),
  };
  const targets = [...configuredGroups];
  const groupResults = [];
  const discoveryWarnings = [];
  const discoveryErrors = [];
  let discoveredGroups = null;
  try {
    if (settings.teams.groupMode === 'all-visible') {
      try {
        const discovery = await enumerateGroups(page);
        discoveredGroups = discovery.groups.length;
        discoveryWarnings.push(...discovery.warnings);
        for (const group of discovery.groups) {
          if (group.selfName) identity.listSelfNames.add(group.selfName);
        }
        targets.splice(0, targets.length, ...discovery.groups.map((group) => ({
          name: group.name,
          key: group.key,
          type: group.type,
        })));
        if (!targets.length) {
          discoveryErrors.push(makeWarning(
            'NO_GROUPS_DISCOVERED',
            '未发现任何可读取的会话，无法确认 Teams 覆盖范围',
          ));
        }
      } catch (error) {
        if (error instanceof LoginRequiredError) throw error;
        discoveryErrors.push(makeWarning(
          error.code || 'GROUP_DISCOVERY_FAILED',
          `自动发现会话失败：${error.message}`,
        ));
      }
    }

    for (const target of targets) {
      const result = await collectOneGroup(page, target, range, settings.teams, identity);
      groupResults.push(result);
    }
  } finally {
    await disconnect(browser);
  }

  const activities = buildActivities(groupResults, range, identity);
  for (const group of groupResults) {
    for (const warning of group.warnings) {
      warnings.push({ source: 'teams', group: group.name, ...warning });
    }
    for (const error of group.errors) {
      errors.push({ source: 'teams', group: group.name, ...error });
    }
  }

  const globalWarnings = [...discoveryWarnings];
  if (identity.configuredMismatch) {
    globalWarnings.push(makeWarning(
      'CONFIGURED_NAME_MISMATCH',
      `myDisplayName“${identity.configuredName}”与当前账号识别结果不一致，已忽略该名称并按当前账号的消息标记识别`,
    ));
  }
  for (const warning of globalWarnings) warnings.push({ source: 'teams', ...warning });
  for (const error of discoveryErrors) errors.push({ source: 'teams', ...error });

  const coverageWarnings = [...groupResults.flatMap((group) => group.warnings), ...globalWarnings];
  const coverageErrors = [...groupResults.flatMap((group) => group.errors), ...discoveryErrors];
  const coverage = aggregateCoverage(groupResults, activities, coverageWarnings, coverageErrors);
  coverage.groupMode = settings.teams.groupMode;
  if (discoveredGroups !== null) coverage.discoveredGroups = discoveredGroups;
  if (discoveryWarnings.length && coverage.status === 'complete') coverage.status = 'partial';
  if (discoveryErrors.length && !groupResults.length) coverage.status = 'failed';

  const output = makeOutput(range, identity, activities, coverage, warnings, errors);
  const filePath = outputPathFor(options, settings, `teams-${range.targetDate}.json`);
  writeJson(filePath, output);

  console.log(`已写入 ${filePath}`);
  console.log(`activities=${activities.length}, groups=${groupResults.length}, status=${coverage.status}, warnings=${warnings.length}, errors=${errors.length}`);
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(usage());
      return;
    }
    const settings = readSettings();

    if (options.listGroups) {
      await runListGroups(options, settings);
      return;
    }

    const range = buildRange(options.date, options.now);
    await runCollection(options, settings, range);
  } catch (error) {
    if (error instanceof LoginRequiredError) {
      console.log('TEAMS_LOGIN_REQUIRED');
      process.exitCode = 2;
      return;
    }
    console.error(`执行失败：${error.message}`);
    process.exitCode = 2;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  main,
  parseArgs,
  canonicalName,
  nameMatches,
  midTimestamp,
  normalizeMessage,
  resolveIdentityNames,
  parseListActivityDay,
  resolveListActivityDay,
};
