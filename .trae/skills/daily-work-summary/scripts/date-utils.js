'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value) {
  return String(value).padStart(2, '0');
}

function shanghaiDateString(date) {
  const shifted = new Date(date.getTime() + SHANGHAI_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

function addDays(dateString, days) {
  const match = DATE_RE.exec(dateString);
  if (!match) throw new Error(`无效日期：${dateString}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const value = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
}

function startOfShanghaiDay(dateString) {
  const match = DATE_RE.exec(dateString);
  if (!match) throw new Error(`日期必须为 YYYY-MM-DD：${dateString}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    throw new Error(`无效日历日期：${dateString}`);
  }
  return utcDate.getTime() - SHANGHAI_OFFSET_MS;
}

function parseNow(value) {
  if (value === undefined || value === null || value === '') return new Date();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`无效 --now ISO 时间：${value}`);
  return date;
}

function resolveTargetDate(dateArgument, now) {
  const value = dateArgument || 'today';
  const today = shanghaiDateString(now);
  if (value === 'today') return today;
  if (value === 'yesterday') return addDays(today, -1);
  if (!DATE_RE.test(value)) {
    throw new Error('--date 仅支持 today、yesterday 或 YYYY-MM-DD');
  }
  startOfShanghaiDay(value);
  return value;
}

function buildRange(dateArgument = 'today', nowInput) {
  const now = parseNow(nowInput);
  const targetDate = resolveTargetDate(dateArgument, now);
  const startMs = startOfShanghaiDay(targetDate);
  const isToday = targetDate === shanghaiDateString(now);
  const endMs = isToday ? now.getTime() : startMs + DAY_MS;

  if (endMs < startMs) throw new Error('--now 不能早于目标日期的上海零点');

  const queryStartMs = startMs - 2 * DAY_MS;
  const queryEndMs = endMs + 2 * DAY_MS;

  return {
    targetDate,
    timezone: 'Asia/Shanghai',
    isToday,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    queryStart: new Date(queryStartMs).toISOString(),
    queryEnd: new Date(queryEndMs).toISOString(),
    nowMs: now.getTime(),
    startMs,
    endMs,
    queryStartMs,
    queryEndMs,
    startDate: targetDate,
    endDate: shanghaiDateString(new Date(endMs - 1)),
    queryStartDate: shanghaiDateString(new Date(queryStartMs)),
    queryEndDate: shanghaiDateString(new Date(queryEndMs)),
  };
}

function parseDateArgs(argv = process.argv.slice(2)) {
  let date = 'today';
  let now;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    let name = argument;
    let inlineValue;
    const equals = argument.indexOf('=');
    if (argument.startsWith('--') && equals > 0) {
      name = argument.slice(0, equals);
      inlineValue = argument.slice(equals + 1);
    }
    if (name !== '--date' && name !== '--now') {
      throw new Error(`未知参数：${argument}`);
    }
    let value = inlineValue;
    if (value === undefined) {
      index += 1;
      if (index >= argv.length) throw new Error(`${name} 缺少参数值`);
      value = argv[index];
    }
    if (name === '--date') date = value;
    else now = value;
  }
  return { date, now };
}

if (require.main === module) {
  try {
    const options = parseDateArgs();
    console.log(JSON.stringify(buildRange(options.date, options.now), null, 2));
  } catch (error) {
    console.error(`参数错误：${error.message}`);
    process.exitCode = 2;
  }
}

module.exports = {
  DAY_MS,
  SHANGHAI_OFFSET_MS,
  addDays,
  shanghaiDateString,
  startOfShanghaiDay,
  parseDateArgs,
  buildRange,
};
