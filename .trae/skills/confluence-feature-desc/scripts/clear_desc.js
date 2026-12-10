// clear_desc.js - 将功能描述列中不匹配的行清空（全角空格占位，保持 td 结构）
// 用法: node clear_desc.js <pageId> --list clear_desc_list.json [--apply]
//   clear_desc_list.json: [{i: 行号, reason: 原因}]（行号 = parse_rows.js 输出的 i）
//   提交前会基于线上最新版本重新抓取定位行号，避免旧行号偏移
const fs = require('fs');
const path = require('path');
const { loadConfig, getPage, updatePage, stripHtml, parseTable, rebuildTable, lxmlCheck } = require('./util.js');

async function main() {
  const pageId = process.argv[2];
  const listIdx = process.argv.indexOf('--list');
  if (!pageId || listIdx < 0) { console.error('用法: node clear_desc.js <pageId> --list clear_desc_list.json [--apply]'); process.exit(1); }
  const listFile = process.argv[listIdx + 1];
  const APPLY = process.argv.includes('--apply');
  const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  const map = new Map(list.map(x => [x.i, x.reason || '']));
  const conf = loadConfig();

  console.log(`[${APPLY ? 'APPLY' : 'DRY-RUN'}] 抓取线上最新版本...`);
  const doc = await getPage(pageId, conf);
  console.log(`${doc.title} | 当前 version ${doc.version.number}`);
  const { trs, tdsList, descTd } = parseTable(doc.body.storage.value);

  // 应用：desc td -> 全角空格
  const changes = [];
  const missing = [];
  for (const [ti] of map) {
    if (ti >= tdsList.length) { missing.push(ti); continue; }
    const tdi = descTd[ti];
    if (tdi < 0) { missing.push(ti); continue; }
    tdsList[ti][tdi] = tdsList[ti][tdi].replace(/^(<td[^>]*>)[\s\S]*?(<\/td>)$/, `$1\u3000$2`);
    changes.push(ti);
  }
  console.log('待清空:', map.size, '| 实际清空:', changes.length, '| 缺失desc td:', missing.length ? missing.join(',') : '无');
  if (missing.length) { console.error('存在缺失行，中止'); process.exit(1); }

  const newValue = rebuildTable(doc.body.storage.value, trs, tdsList);

  // 校验 1：目标行 desc 已被清空（仅剩全角空格）
  const vtrs = [...newValue.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/g)].map(x => x[0]);
  let ok = true;
  for (const ti of changes) {
    const tds = [...vtrs[ti].matchAll(/<td[\s\S]*?<\/td>/g)].map(x => x[0]);
    const txt = stripHtml(tds[descTd[ti]]);
    if (txt !== '') { ok = false; console.log('未清空行', ti, JSON.stringify(txt)); }
  }
  // 校验 2：非目标行内容不得变动
  const oldRows = tdsList.map(tds => tds.join('||'));
  let regress = 0;
  for (let ti = 0; ti < vtrs.length; ti++) {
    if (map.has(ti)) continue;
    const now = [...vtrs[ti].matchAll(/<td[\s\S]*?<\/td>/g)].map(x => x[0]).join('||');
    if (now !== oldRows[ti]) { console.log('误伤行', ti); regress++; }
  }
  console.log('校验:', ok ? '清空一致' : 'FAIL', '| 误伤行数:', regress);
  if (!ok || regress) process.exit(1);

  const preview = `clear_desc_preview_${pageId}.html`;
  fs.writeFileSync(path.join(process.cwd(), preview), newValue, 'utf8');
  console.log('lxml:', lxmlCheck(preview));

  if (!APPLY) { console.log('DRY-RUN 完成（校验通过），确认后加 --apply 提交'); return; }

  const result = await updatePage(pageId, doc, newValue, conf);
  console.log('Update status:', result.status);
  if (result.status === 200) console.log('SUCCESS! version ->', result.data.version.number);
  else { console.log('FAILED:', JSON.stringify(result.raw)); process.exit(1); }
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
