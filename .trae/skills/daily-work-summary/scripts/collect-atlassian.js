'use strict';

const fs = require('fs');
const path = require('path');
const { buildRange } = require('./date-utils');

const PROJECT_ROOT = path.resolve(__dirname, '../../../..');
const JIRA_DEFAULT_BASE_URL = 'http://jira.wdcmall.com';
const REQUEST_TIMEOUT_MS = 60000;
const PAGE_SIZE = 50;
const JIRA_SEARCH_PAGE_SIZE = 10;
const JIRA_SEARCH_CONCURRENCY = 4;
const HISTORY_PAGE_SIZE = 100;
const MAX_PAGES = 1000;
const STABLE_IDENTITY_FIELDS = ['username', 'name', 'key', 'userKey', 'accountId'];

function usage() {
  return [
    '用法：node collect-atlassian.js [--date today|yesterday|YYYY-MM-DD] [--output 文件路径] [--now ISO]',
    '默认输出：config/daily-summary.json 的 evidenceDir/atlassian-YYYY-MM-DD.json',
  ].join('\n');
}

function parseArgs(argv) {
  const options = { date: 'today', now: undefined, output: undefined, help: false };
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
    if (name !== '--date' && name !== '--now' && name !== '--output') {
      throw new Error(`未知参数：${argument}`);
    }
    if (value === undefined) {
      index += 1;
      if (index >= argv.length) throw new Error(`${name} 缺少参数值`);
      value = argv[index];
    }
    if (name === '--date') options.date = value;
    else if (name === '--now') options.now = value;
    else options.output = value;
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

function normalizeBaseUrl(value, fallback) {
  const raw = String(value || fallback || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error(`缺少服务地址：${fallback}`);
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  const parsed = new URL(withProtocol);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的服务地址协议：${parsed.protocol}`);
  }
  return withProtocol;
}

function createSourceState() {
  return {
    activities: new Map(),
    fatal: false,
    successfulQueries: 0,
    coverage: {
      status: 'complete',
      scanned: 0,
      issues: 0,
      activities: 0,
      searchPages: 0,
      warnings: [],
      errors: [],
    },
  };
}

function addWarning(state, code, message, extra = {}) {
  state.coverage.warnings.push({ code, message, ...extra });
}

function addError(state, code, message, extra = {}) {
  state.coverage.errors.push({ code, message, ...extra });
}

function addActivity(state, activity) {
  state.activities.set(activity.id, activity);
}

function finishSource(state) {
  const activities = Array.from(state.activities.values());
  state.coverage.activities = activities.length;
  if (state.fatal) state.coverage.status = 'failed';
  else if (state.coverage.errors.length || state.coverage.warnings.length) {
    state.coverage.status = 'partial';
  }
  return { coverage: state.coverage, activities };
}

class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

async function requestJson(baseUrl, authHeader, requestPath, params = {}) {
  const url = /^https?:\/\//i.test(requestPath)
    ? new URL(requestPath)
    : new URL(`${baseUrl}${requestPath}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
          'User-Agent': 'daily-work-summary-readonly/1.0',
        },
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        const detail = text.replace(/\s+/g, ' ').slice(0, 240);
        throw new HttpError(`HTTP ${response.status} ${response.statusText}${detail ? `：${detail}` : ''}`, response.status);
      }
      try {
        return JSON.parse(text);
      } catch {
        throw new HttpError(`服务返回了非 JSON 内容（HTTP ${response.status}）`);
      }
    } catch (error) {
      lastError = error;
      const retryable = !(error instanceof HttpError) || error.status >= 500 || error.status === 429;
      if (!retryable || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function normalizeIdentityValue(value) {
  return value === undefined || value === null ? '' : String(value).trim().toLowerCase();
}

function identityValues(user) {
  if (!user || typeof user !== 'object') return [];
  return STABLE_IDENTITY_FIELDS.map((field) => normalizeIdentityValue(user[field])).filter(Boolean);
}

function makeIdentitySet(...users) {
  return new Set(users.flatMap((user) => identityValues(user)));
}

function isSelf(user, identitySet) {
  return identityValues(user).some((value) => identitySet.has(value));
}

function matchesDisplayName(user, displayName) {
  return Boolean(user && displayName && normalizeIdentityValue(user.displayName) === normalizeIdentityValue(displayName));
}

function publicUser(user) {
  if (!user) return null;
  const result = {};
  for (const field of [...STABLE_IDENTITY_FIELDS, 'displayName', 'type']) {
    if (user[field] !== undefined && user[field] !== null) result[field] = user[field];
  }
  return Object.keys(result).length ? result : null;
}

function timestampMs(value) {
  if (!value) return NaN;
  const result = Date.parse(value);
  return Number.isNaN(result) ? NaN : result;
}

function inTargetRange(value, range) {
  const time = timestampMs(value);
  return Number.isFinite(time) && time >= range.startMs && time < range.endMs;
}

function isoTime(value) {
  return new Date(timestampMs(value)).toISOString();
}

function shorten(text, maxLength = 500) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

async function mapLimit(items, limit, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const currentIndex = index;
      index += 1;
      await worker(items[currentIndex], currentIndex);
    }
  });
  await Promise.all(runners);
}

function decodeEntities(text) {
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  return text
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
      if (entity[0] === '#') {
        const codePoint = entity[1].toLowerCase() === 'x'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return named[entity.toLowerCase()] || match;
    });
}

function plainText(value) {
  if (!value) return '';
  const text = String(value)
    .replace(/<(br|p|div|li|tr|h[1-6]|blockquote)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]|]+)\|[^\]]+\]/g, '$1')
    .replace(/\{(?:code|noformat|quote)[^}]*\}/gi, '')
    .replace(/\{(?:code|noformat|quote)\}/gi, '');
  return decodeEntities(text).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function jiraUrl(baseUrl, issueKey) {
  return `${baseUrl}/browse/${encodeURIComponent(issueKey)}`;
}

function confluencePageUrl(baseUrl, pageId) {
  return `${baseUrl}/pages/viewpage.action?pageId=${encodeURIComponent(String(pageId))}`;
}

async function fetchAllJiraCollection(baseUrl, authHeader, issueKey, collection) {
  const isComment = collection === 'comment';
  const path = `/rest/api/2/issue/${encodeURIComponent(issueKey)}/${isComment ? 'comment' : 'changelog'}`;
  const items = [];
  let startAt = 0;
  let total = null;
  let pages = 0;

  while (pages < MAX_PAGES) {
    const data = await requestJson(baseUrl, authHeader, path, {
      startAt,
      maxResults: HISTORY_PAGE_SIZE,
    });
    const batch = isComment ? (data.comments || []) : (data.histories || data.values || []);
    total = Number.isFinite(Number(data.total)) ? Number(data.total) : total;
    items.push(...batch);
    pages += 1;

    if (!batch.length) {
      if (total !== null && startAt < total) {
        throw new Error(`${collection} 分页在 startAt=${startAt} 返回空页`);
      }
      break;
    }
    startAt += batch.length;
    if (total !== null && startAt >= total) break;
    if (total === null && batch.length < HISTORY_PAGE_SIZE) break;
  }

  if (pages >= MAX_PAGES && total !== null && startAt < total) {
    throw new Error(`${collection} 分页数超过上限 ${MAX_PAGES}`);
  }
  return { items, pages };
}

function needsFullJiraCollection(container, items) {
  if (!container) return true;
  const startAt = Number(container.startAt || 0);
  if (startAt !== 0) return true;
  if (Number.isFinite(Number(container.total))) {
    return Number(container.total) !== items.length;
  }
  return false;
}

function changeSummary(changes) {
  return changes.map((change) => {
    const from = change.fromString ?? change.from ?? '';
    const to = change.toString ?? change.to ?? '';
    return `${change.field}: ${from || '空'} → ${to || '空'}`;
  }).join('；');
}

async function processJiraIssue(issue, context, state) {
  const fields = issue.fields || {};
  const issueKey = issue.key || String(issue.id || '');
  const projectKey = fields.project && fields.project.key ? fields.project.key : '';
  const url = jiraUrl(context.jiraBaseUrl, issueKey);
  const common = {
    source: 'jira',
    title: fields.summary || issueKey,
    url,
    project: projectKey,
    container: issueKey,
  };

  const creatorIsSelf = isSelf(fields.creator, context.identitySet);
  const creatorInRange = inTargetRange(fields.created, context.range);
  if (creatorIsSelf) {
    state.coverage.selfCreations = (state.coverage.selfCreations || 0) + 1;
    if (creatorInRange) state.coverage.selfTargetCreations = (state.coverage.selfTargetCreations || 0) + 1;
  } else if (creatorInRange && matchesDisplayName(fields.creator, context.displayName)) {
    state.coverage.unmatchedTargetActors = (state.coverage.unmatchedTargetActors || 0) + 1;
  }
  if (creatorIsSelf && creatorInRange) {
    addActivity(state, {
      ...common,
      id: `jira:${issueKey}:created`,
      type: 'created',
      occurredAt: isoTime(fields.created),
      summary: '创建 issue',
      detail: {
        issueId: issue.id,
        issueKey,
        issueType: fields.issuetype && fields.issuetype.name,
        status: fields.status && fields.status.name,
        creator: publicUser(fields.creator),
        createdAt: fields.created,
      },
    });
  } else if (!creatorIsSelf && !fields.creator && creatorInRange) {
    state.coverage.missingCreator = (state.coverage.missingCreator || 0) + 1;
  }

  let histories = issue.changelog && issue.changelog.histories ? issue.changelog.histories : [];
  if (needsFullJiraCollection(issue.changelog, histories)) {
    state.coverage.changelogRefetches = (state.coverage.changelogRefetches || 0) + 1;
    try {
      const result = await fetchAllJiraCollection(context.jiraBaseUrl, context.authHeader, issueKey, 'changelog');
      histories = result.items;
      state.coverage.changelogPages = (state.coverage.changelogPages || 0) + result.pages;
    } catch (error) {
      addError(state, 'jira_changelog_incomplete', `读取 ${issueKey} changelog 失败：${error.message}`, { issueKey });
    }
  }

  state.coverage.histories = (state.coverage.histories || 0) + histories.length;

  for (const history of histories) {
    const authorIsSelf = isSelf(history.author, context.identitySet);
    const historyInRange = inTargetRange(history.created, context.range);
    if (authorIsSelf) {
      state.coverage.selfHistories = (state.coverage.selfHistories || 0) + 1;
      if (historyInRange) state.coverage.selfTargetHistories = (state.coverage.selfTargetHistories || 0) + 1;
    } else if (historyInRange && matchesDisplayName(history.author, context.displayName)) {
      state.coverage.unmatchedTargetActors = (state.coverage.unmatchedTargetActors || 0) + 1;
    }
    if (!authorIsSelf || !historyInRange) continue;
    const changes = (history.items || []).map((item) => ({
      field: item.field || '',
      fieldType: item.fieldtype || '',
      from: item.from ?? null,
      to: item.to ?? null,
      fromString: item.fromString ?? null,
      toString: item.toString ?? null,
    }));
    if (!changes.length) continue;
    const fieldNames = changes.map((change) => change.field.toLowerCase());
    let type = 'field_changed';
    if (fieldNames.includes('status')) type = 'status_changed';
    else if (fieldNames.includes('assignee')) type = 'assignee_changed';

    addActivity(state, {
      ...common,
      id: `jira:${issueKey}:change:${history.id || `${history.created}:${changes.length}`}`,
      type,
      occurredAt: isoTime(history.created),
      summary: shorten(changeSummary(changes), 500),
      detail: {
        issueId: issue.id,
        issueKey,
        historyId: history.id,
        author: publicUser(history.author),
        changes,
      },
    });
  }

  const commentContainer = fields.comment;
  let comments = commentContainer && commentContainer.comments ? commentContainer.comments : [];
  if (needsFullJiraCollection(commentContainer, comments)) {
    state.coverage.commentRefetches = (state.coverage.commentRefetches || 0) + 1;
    try {
      const result = await fetchAllJiraCollection(context.jiraBaseUrl, context.authHeader, issueKey, 'comment');
      comments = result.items;
      state.coverage.commentPages = (state.coverage.commentPages || 0) + result.pages;
    } catch (error) {
      addError(state, 'jira_comments_incomplete', `读取 ${issueKey} 评论失败：${error.message}`, { issueKey });
    }
  }

  state.coverage.comments = (state.coverage.comments || 0) + comments.length;

  for (const comment of comments) {
    const text = plainText(comment.body);
    const reply = Boolean(comment.parent || comment.parentId);
    const authorIsSelf = isSelf(comment.author, context.identitySet);
    const commentInRange = inTargetRange(comment.created, context.range);
    if (authorIsSelf) {
      state.coverage.selfComments = (state.coverage.selfComments || 0) + 1;
      if (commentInRange) state.coverage.selfTargetComments = (state.coverage.selfTargetComments || 0) + 1;
    } else if (commentInRange && matchesDisplayName(comment.author, context.displayName)) {
      state.coverage.unmatchedTargetActors = (state.coverage.unmatchedTargetActors || 0) + 1;
    }
    if (authorIsSelf && commentInRange) {
      addActivity(state, {
        ...common,
        id: `jira:${issueKey}:comment:${comment.id}:created`,
        type: reply ? 'replied' : 'commented',
        occurredAt: isoTime(comment.created),
        summary: shorten(text, 500) || '发表评论',
        detail: {
          issueId: issue.id,
          issueKey,
          commentId: comment.id,
          author: publicUser(comment.author),
          createdAt: comment.created,
          updatedAt: comment.updated,
          isReply: reply,
          body: shorten(text, 4000),
        },
      });
    }

    const updatedMs = timestampMs(comment.updated);
    const createdMs = timestampMs(comment.created);
    const wasEdited = Number.isFinite(updatedMs) && (!Number.isFinite(createdMs) || updatedMs > createdMs);
    const updateAuthorIsSelf = isSelf(comment.updateAuthor, context.identitySet);
    const updateInRange = inTargetRange(comment.updated, context.range);
    if (updateAuthorIsSelf) {
      state.coverage.selfCommentUpdates = (state.coverage.selfCommentUpdates || 0) + 1;
      if (wasEdited && updateInRange) {
        state.coverage.selfTargetCommentUpdates = (state.coverage.selfTargetCommentUpdates || 0) + 1;
      }
    } else if (wasEdited && updateInRange && matchesDisplayName(comment.updateAuthor, context.displayName)) {
      state.coverage.unmatchedTargetActors = (state.coverage.unmatchedTargetActors || 0) + 1;
    }
    if (wasEdited && updateAuthorIsSelf && updateInRange) {
      addActivity(state, {
        ...common,
        id: `jira:${issueKey}:comment:${comment.id}:updated:${comment.updated}`,
        type: 'comment_edited',
        occurredAt: isoTime(comment.updated),
        summary: shorten(text, 500) || '编辑评论',
        detail: {
          issueId: issue.id,
          issueKey,
          commentId: comment.id,
          author: publicUser(comment.author),
          updateAuthor: publicUser(comment.updateAuthor),
          createdAt: comment.created,
          updatedAt: comment.updated,
          isReply: reply,
          body: shorten(text, 4000),
        },
      });
    }
  }
}

async function collectJira(context) {
  const state = createSourceState();
  const coverage = state.coverage;
  let myself = null;
  try {
    myself = await requestJson(context.jiraBaseUrl, context.authHeader, '/rest/api/2/myself');
    coverage.myself = publicUser(myself);
  } catch (error) {
    addError(state, 'jira_myself_failed', `读取当前用户失败，改用配置用户名匹配：${error.message}`);
  }
  context.identitySet = makeIdentitySet(myself, { username: context.username });
  context.displayName = myself && myself.displayName;

  const jql = `updated >= "${context.range.queryStartDate}" AND updated <= "${context.range.queryEndDate}" ORDER BY updated DESC`;
  const searchPage = async (startAt) => {
    const data = await requestJson(context.jiraBaseUrl, context.authHeader, '/rest/api/2/search', {
      jql,
      startAt,
      maxResults: JIRA_SEARCH_PAGE_SIZE,
      fields: 'summary,status,issuetype,project,created,updated,creator,reporter,assignee,comment',
      expand: 'changelog',
    });
    coverage.searchPages += 1;
    const issues = data.issues || [];
    for (const issue of issues) {
      coverage.issues += 1;
      coverage.scanned += 1;
      try {
        await processJiraIssue(issue, context, state);
      } catch (error) {
        addError(state, 'jira_issue_incomplete', `处理 ${issue.key || issue.id} 失败：${error.message}`, {
          issueKey: issue.key,
        });
      }
    }
    return data;
  };

  try {
    const first = await searchPage(0);
    let total = Number.isFinite(Number(first.total)) ? Number(first.total) : null;
    coverage.totalSearchHits = total;
    const firstIssues = first.issues || [];
    const pageStep = firstIssues.length || JIRA_SEARCH_PAGE_SIZE;

    if (total !== null) {
      const offsets = [];
      for (let startAt = pageStep; startAt < total; startAt += pageStep) {
        if (offsets.length >= MAX_PAGES - 1) {
          addError(state, 'jira_search_page_limit', `搜索分页数超过上限 ${MAX_PAGES}`);
          break;
        }
        offsets.push(startAt);
      }
      await mapLimit(offsets, JIRA_SEARCH_CONCURRENCY, async (startAt) => {
        try {
          await searchPage(startAt);
        } catch (error) {
          addError(state, 'jira_search_page_failed', `Jira 搜索 startAt=${startAt} 失败：${error.message}`, {
            startAt,
          });
        }
      });
    } else {
      let startAt = firstIssues.length;
      while (firstIssues.length && startAt > 0 && coverage.searchPages < MAX_PAGES) {
        const data = await searchPage(startAt);
        const issues = data.issues || [];
        if (!issues.length) break;
        startAt += issues.length;
        if (issues.length < JIRA_SEARCH_PAGE_SIZE) break;
      }
    }
  } catch (error) {
    addError(state, 'jira_search_failed', `Jira 搜索失败：${error.message}`);
    state.fatal = coverage.searchPages === 0;
  }

  if (coverage.missingCreator) {
    addWarning(
      state,
      'jira_creator_missing',
      `${coverage.missingCreator} 个宽范围内创建的 issue 未返回 creator，未将 reporter 推断为创建者`,
    );
    delete coverage.missingCreator;
  }
  if (coverage.unmatchedTargetActors) {
    addWarning(
      state,
      'jira_display_name_only_actor',
      `${coverage.unmatchedTargetActors} 条目标时段记录仅 displayName 与本人相同，但缺少匹配的稳定身份，未计入`,
    );
  }
  return finishSource(state);
}

function mergeContent(target, incoming) {
  for (const [key, value] of Object.entries(incoming || {})) {
    if (target[key] === undefined || target[key] === null) target[key] = value;
  }
  if (!target.history && incoming.history) target.history = incoming.history;
  if (!target.version && incoming.version) target.version = incoming.version;
  if (!target.space && incoming.space) target.space = incoming.space;
  if (!target.container && incoming.container) target.container = incoming.container;
  return target;
}

async function searchConfluenceCql(context, cql, contents, state) {
  const coverage = state.coverage;
  let start = 0;
  let total = null;
  let pages = 0;

  while (pages < MAX_PAGES) {
    const data = await requestJson(context.confluenceBaseUrl, context.authHeader, '/rest/api/content/search', {
      cql,
      start,
      limit: PAGE_SIZE,
      expand: 'version,history,space,container,ancestors',
    });
    pages += 1;
    coverage.cqlPages = (coverage.cqlPages || 0) + 1;
    const results = data.results || [];
    coverage.cqlResults = (coverage.cqlResults || 0) + results.length;
    total = Number.isFinite(Number(data.totalSize)) ? Number(data.totalSize) : total;

    for (const content of results) {
      if (!content || !content.id) continue;
      const existing = contents.get(String(content.id));
      if (existing) mergeContent(existing, content);
      else contents.set(String(content.id), { ...content });
    }

    if (!results.length) {
      if (total !== null && start < total) {
        throw new Error(`CQL 分页在 start=${start} 返回空页`);
      }
      break;
    }
    start += results.length;
    if (total !== null && start >= total) break;
    if (total === null && results.length < PAGE_SIZE) break;
  }

  if (pages >= MAX_PAGES && total !== null && start < total) {
    throw new Error(`CQL 分页数超过上限 ${MAX_PAGES}`);
  }
}

function isCommentReply(content) {
  if (content.container && content.container.type === 'comment') return true;
  return (content.ancestors || []).some((ancestor) => ancestor.type === 'comment');
}

function cleanCommentTitle(title) {
  return String(title || '').replace(/^Re:\s*/i, '').trim();
}

function confluencePageInfo(content) {
  if (content.type === 'page' || content.type === 'blogpost') {
    return { id: content.id, title: content.title || content.id };
  }
  const container = content.container;
  if (container && container.id && (container.type === 'page' || container.type === 'blogpost')) {
    return { id: container.id, title: container.title || container.id };
  }
  const pageAncestor = (content.ancestors || []).slice().reverse()
    .find((ancestor) => ancestor.type === 'page' || ancestor.type === 'blogpost');
  if (pageAncestor) return { id: pageAncestor.id, title: pageAncestor.title || pageAncestor.id };
  if (container && container.id) return { id: container.id, title: container.title || content.title };
  return { id: content.id, title: cleanCommentTitle(content.title) || content.title || content.id };
}

function confluenceActionType(content, isCreation) {
  if (content.type === 'comment') return isCommentReply(content) ? 'replied' : 'commented';
  if (content.type === 'attachment') return isCreation ? 'attachment_uploaded' : 'attachment_updated';
  return isCreation ? 'created' : 'edited';
}

function confluenceActionSummary(content, isCreation, message, text) {
  if (content.type === 'comment') return shorten(text, 500) || (isCreation ? '发表评论' : '编辑评论');
  if (content.type === 'attachment') {
    return message || (isCreation ? `上传附件：${content.title || ''}` : `更新附件：${content.title || ''}`);
  }
  if (message) return message;
  return isCreation ? '创建页面' : '编辑页面';
}

function addConfluenceActivity(state, context, content, pageInfo, action) {
  const isCreation = action.isCreation;
  const text = plainText(content.body && (content.body.view || content.body.storage)?.value);
  const versionNumber = action.versionNumber;
  const id = action.isCreation
    ? `confluence:${content.id}:created`
    : `confluence:${content.id}:version:${versionNumber || 'unknown'}`;
  addActivity(state, {
    id,
    source: 'confluence',
    type: confluenceActionType(content, isCreation),
    occurredAt: action.occurredAt,
    title: pageInfo.title || content.title || content.id,
    summary: confluenceActionSummary(content, isCreation, action.message, text),
    url: confluencePageUrl(context.confluenceBaseUrl, pageInfo.id),
    project: content.space && content.space.key ? content.space.key : '',
    container: pageInfo.title || String(pageInfo.id),
    detail: {
      contentId: content.id,
      contentType: content.type,
      contentTitle: content.title || '',
      pageId: pageInfo.id,
      spaceKey: content.space && content.space.key,
      version: versionNumber || null,
      versionMessage: action.message || '',
      minorEdit: action.minorEdit || false,
      isReply: content.type === 'comment' ? isCommentReply(content) : undefined,
      createdAt: content.history && content.history.createdDate,
      updatedAt: action.rawTime,
      actor: publicUser(action.actor),
      body: content.type === 'comment' ? shorten(text, 4000) : undefined,
    },
  });
}

function isDuplicateAttachmentCreation(content, version, identitySet) {
  if (content.type !== 'attachment' || !isSelf(content.history && content.history.createdBy, identitySet)) {
    return false;
  }
  const createdMs = timestampMs(content.history && content.history.createdDate);
  const versionMs = timestampMs(version.when);
  return Number.isFinite(createdMs) && createdMs === versionMs;
}

async function scanConfluenceVersions(context, content, pageInfo, state) {
  const limit = PAGE_SIZE;
  let start = 0;
  let pages = 0;
  let previousFirstVersion = null;

  while (pages < MAX_PAGES) {
    const data = await requestJson(
      context.confluenceBaseUrl,
      context.authHeader,
      `/rest/experimental/content/${encodeURIComponent(content.id)}/version`,
      { start, limit },
    );
    pages += 1;
    state.coverage.versionPages = (state.coverage.versionPages || 0) + 1;
    const versions = data.results || data.versions || [];
    const firstVersion = versions.length ? String(versions[0].number) : null;
    if (firstVersion !== null && firstVersion === previousFirstVersion) {
      throw new Error('版本分页没有向前推进');
    }
    previousFirstVersion = firstVersion;
    let oldestTime = Infinity;

    for (const version of versions) {
      state.coverage.versions = (state.coverage.versions || 0) + 1;
      const time = timestampMs(version.when);
      if (Number.isFinite(time)) oldestTime = Math.min(oldestTime, time);
      if (isDuplicateAttachmentCreation(content, version, context.identitySet)) continue;
      if (!isSelf(version.by, context.identitySet) || !inTargetRange(version.when, context.range)) continue;
      const number = Number(version.number);
      const isCreation = number === 1;
      addConfluenceActivity(state, context, content, pageInfo, {
        isCreation,
        versionNumber: number,
        occurredAt: isoTime(version.when),
        rawTime: version.when,
        message: version.message || '',
        minorEdit: Boolean(version.minorEdit),
        actor: version.by,
      });
    }

    if (!versions.length) break;
    if (Number.isFinite(oldestTime) && oldestTime < context.range.startMs) break;
    if (!data._links || !data._links.next) break;
    start += versions.length;
  }

  if (pages >= MAX_PAGES) {
    throw new Error(`版本分页数超过上限 ${MAX_PAGES}`);
  }
}

async function processConfluenceContent(content, context, state) {
  if (!content || !content.id) return;
  const type = content.type;
  if (type === 'page' || type === 'blogpost') state.coverage.pages = (state.coverage.pages || 0) + 1;
  else if (type === 'comment') state.coverage.comments = (state.coverage.comments || 0) + 1;
  else if (type === 'attachment') state.coverage.attachments = (state.coverage.attachments || 0) + 1;
  else {
    state.coverage.skippedOther = (state.coverage.skippedOther || 0) + 1;
    return;
  }

  if (type === 'comment') {
    try {
      const fullContent = await requestJson(
        context.confluenceBaseUrl,
        context.authHeader,
        `/rest/api/content/${encodeURIComponent(content.id)}`,
        { expand: 'body.view,body.storage,version,history,space,container,ancestors' },
      );
      mergeContent(content, fullContent);
    } catch (error) {
      addError(state, 'confluence_comment_detail_failed', `读取评论 ${content.id} 详情失败：${error.message}`, {
        contentId: content.id,
      });
    }
  }

  const pageInfo = confluencePageInfo(content);
  const createdBy = content.history && content.history.createdBy;
  const createdDate = content.history && content.history.createdDate;
  if (isSelf(createdBy, context.identitySet) && inTargetRange(createdDate, context.range)) {
    addConfluenceActivity(state, context, content, pageInfo, {
      isCreation: true,
      versionNumber: type === 'attachment' ? null : 1,
      occurredAt: isoTime(createdDate),
      rawTime: createdDate,
      message: '',
      actor: createdBy,
    });
  }

  try {
    await scanConfluenceVersions(context, content, pageInfo, state);
  } catch (error) {
    addError(state, 'confluence_versions_incomplete', `读取内容 ${content.id} 版本失败：${error.message}`, {
      contentId: content.id,
    });
    const version = content.version;
    if (version && !isDuplicateAttachmentCreation(content, version, context.identitySet) && isSelf(version.by, context.identitySet) && inTargetRange(version.when, context.range)) {
      const number = Number(version.number);
      addConfluenceActivity(state, context, content, pageInfo, {
        isCreation: number === 1,
        versionNumber: number,
        occurredAt: isoTime(version.when),
        rawTime: version.when,
        message: version.message || '',
        minorEdit: Boolean(version.minorEdit),
        actor: version.by,
      });
    }
  }
}

async function collectConfluence(context) {
  const state = createSourceState();
  const coverage = state.coverage;
  let myself = null;
  try {
    myself = await requestJson(context.confluenceBaseUrl, context.authHeader, '/rest/api/user/current');
    coverage.myself = publicUser(myself);
  } catch (error) {
    addError(state, 'confluence_myself_failed', `读取当前用户失败，改用配置用户名匹配：${error.message}`);
  }
  context.identitySet = makeIdentitySet(myself, { username: context.username });

  const startDate = context.range.queryStartDate;
  const endDate = context.range.queryEndDate;
  const queries = [
    `contributor = currentUser() AND lastmodified >= "${startDate}" AND lastmodified <= "${endDate}"`,
    `creator = currentUser() AND created >= "${startDate}" AND created <= "${endDate}"`,
    `type = comment AND created >= "${startDate}" AND created <= "${endDate}"`,
    `type = comment AND lastmodified >= "${startDate}" AND lastmodified <= "${endDate}"`,
  ];
  const contents = new Map();

  for (const cql of queries) {
    try {
      await searchConfluenceCql(context, cql, contents, state);
      state.successfulQueries += 1;
    } catch (error) {
      addError(state, 'confluence_cql_failed', `CQL 查询失败：${error.message}`, { cql });
    }
  }

  coverage.scanned = contents.size;
  coverage.uniqueContents = contents.size;
  state.fatal = state.successfulQueries === 0;
  if (!state.fatal) {
    for (const content of contents.values()) {
      try {
        await processConfluenceContent(content, context, state);
      } catch (error) {
        addError(state, 'confluence_content_incomplete', `处理内容 ${content.id} 失败：${error.message}`, {
          contentId: content.id,
        });
      }
    }
  }
  return finishSource(state);
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(usage());
      return;
    }
    const range = buildRange(options.date, options.now);
    const rootConfig = readJson(path.join(PROJECT_ROOT, 'config/config.json'), '主配置');
    const dailyConfig = readJson(path.join(PROJECT_ROOT, 'config/daily-summary.json'), '每日汇总配置');
    const confluenceConfig = rootConfig.confluence || {};
    if (!confluenceConfig.username || !confluenceConfig.password) {
      throw new Error('config/config.json 缺少 confluence.username/password');
    }

    const authHeader = `Basic ${Buffer.from(`${confluenceConfig.username}:${confluenceConfig.password}`).toString('base64')}`;
    const jiraBaseUrl = normalizeBaseUrl(
      (rootConfig.jira && rootConfig.jira.baseUrl) || (dailyConfig.jira && dailyConfig.jira.baseUrl),
      JIRA_DEFAULT_BASE_URL,
    );
    const confluenceBaseUrl = normalizeBaseUrl(
      confluenceConfig.baseUrl || confluenceConfig.host,
      'http://files.wdcmall.com',
    );
    const context = {
      range,
      username: confluenceConfig.username,
      authHeader,
      jiraBaseUrl,
      confluenceBaseUrl,
      identitySet: new Set(),
    };

    const [jira, confluence] = await Promise.all([
      collectJira({ ...context }),
      collectConfluence({ ...context }),
    ]);
    const warnings = [
      ...jira.coverage.warnings.map((warning) => ({ source: 'jira', ...warning })),
      ...confluence.coverage.warnings.map((warning) => ({ source: 'confluence', ...warning })),
    ];
    const errors = [
      ...jira.coverage.errors.map((error) => ({ source: 'jira', ...error })),
      ...confluence.coverage.errors.map((error) => ({ source: 'confluence', ...error })),
    ];
    const activities = [...jira.activities, ...confluence.activities].sort((left, right) => {
      const byTime = left.occurredAt.localeCompare(right.occurredAt);
      return byTime || left.id.localeCompare(right.id);
    });

    const output = {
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
        username: confluenceConfig.username,
        jira: jira.coverage.myself || null,
        confluence: confluence.coverage.myself || null,
      },
      activities,
      coverage: {
        jira: jira.coverage,
        confluence: confluence.coverage,
      },
      warnings,
      errors,
    };

    const outputPath = options.output
      ? path.resolve(process.cwd(), options.output)
      : path.resolve(PROJECT_ROOT, dailyConfig.evidenceDir || '_pack_temp/daily_summary', `atlassian-${range.targetDate}.json`);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
    console.log(`已写入 ${outputPath}`);
    console.log(`activities=${activities.length}, jira=${jira.activities.length} (${jira.coverage.status}), confluence=${confluence.activities.length} (${confluence.coverage.status}), warnings=${warnings.length}, errors=${errors.length}`);
  } catch (error) {
    console.error(`执行失败：${error.message}`);
    process.exitCode = 2;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  plainText,
  isSelf,
  makeIdentitySet,
  normalizeBaseUrl,
};
