// parse_rows.js - rowspan 感知解析功能点表格，输出 rows_<pageId>.json
// 用法: node parse_rows.js <pageId> [--src page_<pageId>.json]
// 输出: rows_<pageId>.json = [{i, l1..l5, perm, desc, owner, link, rs, ncell}]
const fs = require('fs');
const path = require('path');
const { loadConfig, getPage, stripHtml, parseTable } = require('./util.js');

async function main() {
  const pageId = process.argv[2];
  if (!pageId) { console.error('用法: node parse_rows.js <pageId> [--src <file>]'); process.exit(1); }
  let doc;
  const srcIdx = process.argv.indexOf('--src');
  if (srcIdx >= 0) {
    doc = JSON.parse(fs.readFileSync(process.argv[srcIdx + 1], 'utf8'));
  } else {
    const conf = loadConfig();
    doc = await getPage(pageId, conf);
  }
  const { trs, tdsList } = parseTable(doc.body.storage.value);
  const cur = { l1: '', l2: '', l3: '', l4: '', l5: '' };
  const rows = [];
  const occupied = new Array(9).fill(0); // rowspan 覆盖状态跨行维护
  for (let ti = 1; ti < trs.length; ti++) {
    const cells = tdsList[ti].map(stripHtml);
    let ci = 0;
    const row = new Array(9).fill('');
    for (let tdi = 0; tdi < tdsList[ti].length; tdi++) {
      while (ci < 9 && occupied[ci] > 0) { occupied[ci]--; ci++; }
      if (ci >= 9) break;
      row[ci] = cells[tdi];
      const rs = (tdsList[ti][tdi].match(/rowspan="(\d+)"/) || [])[1];
      const cs = (tdsList[ti][tdi].match(/colspan="(\d+)"/) || [])[1];
      if (rs > 1) occupied[ci] = parseInt(rs) - 1;
      if (cs > 1) for (let k = 1; k < parseInt(cs); k++) ci++;
      ci++;
    }
    const labels = ['l1', 'l2', 'l3', 'l4', 'l5'];
    for (let k = 0; k < 5; k++) {
      const v = row[k];
      if (v && v.trim() !== '') cur[labels[k]] = v;
    }
    rows.push({
      i: ti,
      l1: cur.l1, l2: cur.l2, l3: cur.l3, l4: cur.l4, l5: cur.l5,
      perm: row[5] || '', desc: row[6] || '', owner: row[7] || '', link: row[8] || '',
      ncell: tdsList[ti].length
    });
  }
  const out = `rows_${pageId}.json`;
  fs.writeFileSync(path.join(process.cwd(), out), JSON.stringify(rows, null, 1), 'utf8');
  const withDesc = rows.filter(r => r.desc).length;
  const withPerm = rows.filter(r => r.perm).length;
  console.log(`共 ${rows.length} 行 | desc非空 ${withDesc} | perm非空 ${withPerm} | 已存 ${out}`);
  console.log(`[1] ${[rows[0].l1, rows[0].l2, rows[0].l3, rows[0].l4, rows[0].l5].filter(Boolean).join('/')} | ${rows[0].perm} | ${rows[0].owner}（验证列位置）`);
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
