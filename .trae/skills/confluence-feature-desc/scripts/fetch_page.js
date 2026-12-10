// fetch_page.js - 抓取 Confluence 页面正文，存为 page_<pageId>.json
// 用法: node fetch_page.js <pageId> [--out-dir <dir>]
const fs = require('fs');
const path = require('path');
const { loadConfig, getPage } = require('./util.js');

async function main() {
  const pageId = process.argv[2];
  if (!pageId) { console.error('用法: node fetch_page.js <pageId>'); process.exit(1); }
  const outDir = process.argv.includes('--out-dir') ? process.argv[process.argv.indexOf('--out-dir') + 1] : '.';
  const conf = loadConfig();
  const doc = await getPage(pageId, conf);
  const f = path.join(outDir, `page_${pageId}.json`);
  fs.writeFileSync(f, JSON.stringify(doc, null, 1), 'utf8');
  console.log(`${doc.title} | version ${doc.version.number} | 已存 ${f}`);
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
