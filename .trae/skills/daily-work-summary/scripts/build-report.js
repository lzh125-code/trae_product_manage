const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../../../..');

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) args[name] = true;
    else {
      args[name] = next;
      index += 1;
    }
  }
  return args;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function loadIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return readJson(filePath);
}

function localDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--:--';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
}

function htmlToText(value) {
  return String(value || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function oneLine(value, maxLength = 240) {
  const text = htmlToText(value).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function asObject(value) {
  if (!value) return {};
  return typeof value === 'object' ? value : { name: String(value) };
}

function projectName(activity, source) {
  const project = asObject(activity.project);
  const container = asObject(activity.container);
  const key = project.key || container.projectKey || '';
  const name = project.name || project.title || '';
  if (key && name && name !== key) return `${key} ${name}`;
  if (key || name) return key || name;
  if (activity.topic) return String(activity.topic);
  if (source === 'jira') return 'Jira';
  if (source === 'confluence') return 'Confluence';
  return 'Teams';
}

function itemInfo(activity, source) {
  const container = asObject(activity.container);
  const detail = asObject(activity.detail);
  const key = container.key || detail.issueKey || detail.pageId || container.id || '';
  const rawTitle = activity.title || container.title || container.name || key || '未命名事项';
  let title = String(rawTitle);
  if (source === 'jira' && key && !title.includes(String(key))) title = `${key} ${title}`;
  const itemKey = container.id || container.key || detail.issueKey || detail.pageId || title;
  const url = activity.url || container.url || '';
  return { key: String(itemKey), title: oneLine(title, 180), url };
}

const typeLabels = {
  created: '新建',
  create: '新建',
  created_page: '新建页面',
  edited: '更新内容',
  edit: '更新内容',
  edited_page: '更新页面',
  commented: '评论',
  comment: '评论',
  replied: '回复',
  reply: '回复',
  status_changed: '状态变更',
  field_changed: '字段变更',
  assigned: '负责人变更',
  teams_message: '回复消息',
  message: '回复消息',
};

function actionText(activity) {
  const explicit = oneLine(activity.summary || activity.description || activity.action, 220);
  if (explicit) return explicit;
  const detail = asObject(activity.detail);
  const type = activity.type || activity.actionType || '';
  if (type === 'status_changed' && (detail.from || detail.to)) {
    return `状态 ${detail.from || '空'} → ${detail.to || '空'}`;
  }
  if (type === 'field_changed' && detail.field) {
    return `${detail.field}：${detail.from || '空'} → ${detail.to || '空'}`;
  }
  return typeLabels[type] || '更新';
}

function sourceLabel(source) {
  return { jira: 'Jira', confluence: 'Confluence', teams: 'Teams' }[source] || source;
}

function normalizeSource(data, source) {
  if (!data) return { activities: [], coverage: { status: 'not_collected' }, warnings: [], errors: [] };
  const activities = Array.isArray(data.activities) ? data.activities : [];
  return {
    activities: activities
      .filter((activity) => !activity.source || activity.source === source)
      .map((activity) => ({ ...activity, source: activity.source || source })),
    coverage: data.coverage?.[source] || data.coverage || { status: 'unknown' },
    warnings: (data.warnings || []).filter((warning) => !warning.source || warning.source === source),
    errors: (data.errors || []).filter((error) => !error.source || error.source === source),
  };
}

function formatScalar(value) {
  if (Array.isArray(value)) return value.join('、');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function renderCoverage(name, sourceData) {
  const lines = [];
  const coverage = sourceData.coverage || {};
  const status = coverage.status || 'unknown';
  const statusLabels = {
    complete: '完整',
    partial: '部分覆盖',
    failed: '采集失败',
    skipped: '已跳过',
    not_collected: '未采集',
    unknown: '状态未知',
  };
  const metrics = [];
  const metricLabels = {
    scanned: '扫描',
    issues: 'Issue',
    pages: '页面',
    comments: '评论',
    versions: '版本',
    groups: '会话',
    groupCount: '本次会话',
    discoveredGroups: '发现会话',
    skippedByLastActivity: '按最后消息时间跳过',
    messages: '消息',
    loadedMessages: '已加载消息',
    activities: '活动',
    matched: '命中',
    requests: '请求',
  };
  for (const [key, label] of Object.entries(metricLabels)) {
    if (coverage[key] !== undefined && coverage[key] !== null && typeof coverage[key] !== 'object') {
      metrics.push(`${label} ${formatScalar(coverage[key])}`);
    }
  }
  lines.push(`- **${name}**：${statusLabels[status] || status}${metrics.length ? `；${metrics.join('，')}` : ''}。`);

  if (Array.isArray(coverage.groups)) {
    for (const group of coverage.groups) {
      const groupName = group.name || group.title || group.id || '未命名会话';
      const groupStatus = statusLabels[group.status] || group.status || 'unknown';
      const details = [];
      if (group.skippedByLastActivity) {
        details.push(`列表最后活动 ${group.lastActivityDay || group.lastMessageTimeText || '早于统计日期'}`);
        details.push('早于统计日期，未打开会话');
      } else if (group.loadedMessages !== undefined) {
        details.push(`已加载 ${group.loadedMessages} 条`);
      }
      if (!group.skippedByLastActivity && (group.earliestMessageAt || group.earliestLoadedAt)) {
        details.push(`最早消息 ${formatDateTime(group.earliestMessageAt || group.earliestLoadedAt)}`);
      }
      lines.push(`  - ${oneLine(groupName, 120)}：${groupStatus}${details.length ? `；${details.join('，')}` : ''}。`);
    }
    if (coverage.skippedByLastActivity > 0) {
      lines.push('  - 说明：跳过依据为左侧列表最后消息时间早于统计日期；无法可靠解析时间的会话仍会打开并加载消息。');
    }
  }

  const warnings = [...(sourceData.warnings || [])];
  if (Array.isArray(coverage.warnings)) warnings.push(...coverage.warnings);
  const seenWarnings = new Set();
  const groupedWarningSignatures = new Set();
  for (const warning of warnings) {
    const text = typeof warning === 'string' ? warning : warning.message || JSON.stringify(warning);
    const signature = `${warning.code || ''}|${text}`;
    if (!warning.group && groupedWarningSignatures.has(signature)) continue;
    const key = `${warning.group || ''}|${signature}`;
    if (seenWarnings.has(key)) continue;
    seenWarnings.add(key);
    if (warning.group) groupedWarningSignatures.add(signature);
    const group = warning.group ? `（${warning.group}）` : '';
    lines.push(`  - 警告${group}：${oneLine(text, 500)}`);
  }
  const errors = [...(sourceData.errors || [])];
  if (Array.isArray(coverage.errors)) errors.push(...coverage.errors);
  const seenErrors = new Set();
  const groupedErrorSignatures = new Set();
  for (const error of errors) {
    const text = typeof error === 'string' ? error : error.message || JSON.stringify(error);
    const signature = `${error.code || ''}|${text}`;
    if (!error.group && groupedErrorSignatures.has(signature)) continue;
    const key = `${error.group || ''}|${signature}`;
    if (seenErrors.has(key)) continue;
    seenErrors.add(key);
    if (error.group) groupedErrorSignatures.add(signature);
    const group = error.group ? `（${error.group}）` : '';
    lines.push(`  - 错误${group}：${oneLine(text, 500)}`);
  }
  return lines;
}

function buildMarkdown({ date, range, generatedAt, sources }) {
  const allActivities = [];
  for (const [source, data] of Object.entries(sources)) {
    for (const activity of data.activities) allActivities.push(activity);
  }
  const unique = new Map();
  for (const activity of allActivities) {
    const id = activity.id || `${activity.source}:${activity.occurredAt}:${activity.title}:${activity.summary}`;
    if (!unique.has(id)) unique.set(id, activity);
  }
  const activities = [...unique.values()].sort((a, b) => {
    return new Date(a.occurredAt || 0).getTime() - new Date(b.occurredAt || 0).getTime();
  });

  const lines = [`# 每日工作汇总（${date}）`, ''];
  if (range?.start && range?.end) {
    lines.push(`统计范围：${formatDateTime(range.start)} 至 ${formatDateTime(range.end)}（Asia/Shanghai）`);
  } else {
    lines.push('统计时区：Asia/Shanghai');
  }
  if (generatedAt) lines.push(`生成时间：${formatDateTime(generatedAt)}`);
  lines.push('', '## 日报草稿', '');

  if (!activities.length) {
    lines.push('未采集到符合条件的本人活动。请结合下方“数据覆盖与限制”确认是否存在漏采；这不代表当天没有工作。');
  } else {
    const projects = new Map();
    for (const activity of activities) {
      const source = activity.source || 'unknown';
      const project = projectName(activity, source);
      if (!projects.has(project)) projects.set(project, new Map());
      const items = projects.get(project);
      const info = itemInfo(activity, source);
      if (!items.has(info.key)) items.set(info.key, { ...info, activities: [] });
      items.get(info.key).activities.push(activity);
    }

    for (const [project, items] of projects) {
      lines.push(`### ${project}`, '');
      for (const item of items.values()) {
        const actions = [];
        for (const activity of item.activities) {
          const text = actionText(activity);
          if (text && !actions.includes(text)) actions.push(text);
        }
        const shown = actions.slice(0, 4);
        if (actions.length > shown.length) shown.push(`其余 ${actions.length - shown.length} 条见来源明细`);
        const title = item.url ? `[${item.title}](${item.url})` : `**${item.title}**`;
        lines.push(`- ${title}：${shown.join('；') || '有更新记录'}。`);
      }
      lines.push('');
    }
  }

  lines.push('## 来源明细', '');
  if (!activities.length) {
    lines.push('暂无本人活动记录。');
  } else {
    for (const activity of activities) {
      const source = sourceLabel(activity.source || 'unknown');
      const info = itemInfo(activity, activity.source);
      const text = actionText(activity);
      const titleLink = info.url ? `[${info.title}](${info.url})` : info.title;
      const time = activity.occurredAt ? `${formatTime(activity.occurredAt)} ` : '';
      lines.push(`- ${time}**${source}** ${titleLink}：${text}`);
    }
  }

  lines.push('', '## 数据覆盖与限制', '');
  for (const [source, data] of Object.entries(sources)) {
    lines.push(...renderCoverage(sourceLabel(source), data));
  }
  lines.push('');
  lines.push('统计仅包含可核实的本人操作；评论、回复和字段变更不直接等同于事项已完成。Teams 对已打开会话仅覆盖已加载消息，未加载部分不会被推断为无活动；仅对列表最后活动日期明确早于统计日期的会话按列表时间跳过。');
  lines.push('');
  return lines.join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const configPath = path.join(root, 'config/daily-summary.json');
  const config = fs.existsSync(configPath) ? readJson(configPath) : {};
  const date = typeof args.date === 'string' ? args.date : localDate();
  const evidenceDir = path.resolve(root, config.evidenceDir || '_pack_temp/daily_summary');
  const outputDir = path.resolve(root, config.outputDir || 'daily_reports');
  const atlassianPath = path.resolve(root, args.atlassian || path.join(evidenceDir, `atlassian-${date}.json`));
  const teamsPath = path.resolve(root, args.teams || path.join(evidenceDir, `teams-${date}.json`));
  const outputPath = path.resolve(root, args.output || path.join(outputDir, `${date}.md`));

  const atlassian = loadIfExists(atlassianPath);
  const teams = loadIfExists(teamsPath);
  const combined = loadIfExists(path.join(evidenceDir, `daily-summary-${date}.json`));
  const sources = {
    jira: normalizeSource(atlassian || combined?.sources?.jira, 'jira'),
    confluence: normalizeSource(atlassian || combined?.sources?.confluence, 'confluence'),
    teams: normalizeSource(teams || combined?.sources?.teams, 'teams'),
  };
  if (atlassian && !atlassian.coverage?.jira) {
    sources.jira.coverage = atlassian.coverage || { status: 'unknown' };
  }
  if (atlassian && !atlassian.coverage?.confluence) {
    sources.confluence.coverage = atlassian.coverage || { status: 'unknown' };
  }

  const markdown = buildMarkdown({
    date,
    range: atlassian?.range || teams?.range || combined?.range,
    generatedAt: new Date().toISOString(),
    sources,
  });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, markdown, 'utf8');
  const activityCount = Object.values(sources).reduce((sum, source) => sum + source.activities.length, 0);
  console.log(JSON.stringify({ outputPath, activityCount, sources: Object.fromEntries(Object.entries(sources).map(([key, value]) => [key, value.coverage.status])) }, null, 2));
}

try {
  main();
} catch (error) {
  console.error(error.stack || error.message);
  process.exit(1);
}
