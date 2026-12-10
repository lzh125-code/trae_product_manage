// util.js - Confluence 功能描述审查/写入公共库
// 用法: const { getPage, updatePage, parseTable, stripHtml, escXml, lxmlCheck } = require('./util.js');
const http = require('http');
const path = require('path');
const fs = require('fs');
const cp = require('child_process');

// 表格结构: 9 列 = l1|l2|l3|l4|l5|perm|desc|owner|link
const NCOL = 9;
const DESC_COL = 6;

function loadConfig() {
  // 从 cwd 逐级向上找 config/config.json（兼容在子目录运行），兜底 skill 目录
  const candidates = [path.join(__dirname, '..', 'config', 'config.json')];
  let dir = process.cwd();
  for (;;) {
    candidates.push(path.join(dir, 'config', 'config.json'));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const f = candidates.find(x => fs.existsSync(x));
  if (!f) {
    console.error('[FAIL] 缺少 config/config.json（先复制 config.json.example 并填入账号密码）');
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(f, 'utf8')).confluence;
}

function getPage(pageId, conf) {
  return new Promise((resolve, reject) => {
    const base64 = Buffer.from(`${conf.username}:${conf.password}`).toString('base64');
    http.get({
      hostname: conf.host,
      path: `/rest/api/content/${pageId}?expand=body.storage,version`,
      method: 'GET',
      headers: { Authorization: `Basic ${base64}` }
    }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        const doc = JSON.parse(data);
        if (res.statusCode !== 200) return reject(new Error(`GET ${res.statusCode}: ${data.substring(0, 300)}`));
        resolve(doc);
      });
    }).on('error', reject);
  });
}

function updatePage(pageId, doc, newValue, conf) {
  return new Promise((resolve, reject) => {
    const base64 = Buffer.from(`${conf.username}:${conf.password}`).toString('base64');
    const body = JSON.stringify({
      id: doc.id, type: 'page', title: doc.title,
      version: { number: doc.version.number + 1 },
      body: { storage: { value: newValue, representation: 'storage' } }
    });
    const req = http.request({
      hostname: conf.host,
      path: `/rest/api/content/${pageId}`,
      method: 'PUT',
      headers: {
        'Authorization': `Basic ${base64}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        if (res.statusCode === 200) resolve({ status: 200, data: JSON.parse(data) });
        else resolve({ status: res.statusCode, raw: data.substring(0, 600) });
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

const stripHtml = h => h
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/\u3000/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/\s+/g, ' ').trim();

const escXml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// rowspan 感知解析主表：返回 { tdsList: string[][], descTd: number[] }
// descTd[i] = 第 i 行「功能描述」td 在 tdsList[i] 中的索引；-1 表示缺失
function parseTable(storage) {
  const tableMatch = storage.match(/<table[\s\S]*?<\/table>/);
  if (!tableMatch) throw new Error('未找到表格');
  const tableHtml = tableMatch[0];
  const trRe = /<tr[^>]*>[\s\S]*?<\/tr>/g;
  const trs = [];
  let m;
  while ((m = trRe.exec(tableHtml)) !== null) trs.push(m[0]);
  const occupied = new Array(NCOL).fill(0);
  const tdsList = [];
  const descTd = [];
  for (const tr of trs) {
    const tds = [];
    let mm;
    const re = /<td[\s\S]*?<\/td>/g;
    while ((mm = re.exec(tr)) !== null) tds.push(mm[0]);
    tdsList.push(tds);
    let ci = 0, found = -1;
    for (let tdi = 0; tdi < tds.length; tdi++) {
      while (ci < NCOL && occupied[ci] > 0) { occupied[ci]--; ci++; }
      if (ci >= NCOL) break;
      if (ci === DESC_COL) found = tdi;
      const rs = (tds[tdi].match(/rowspan="(\d+)"/) || [])[1];
      const cs = (tds[tdi].match(/colspan="(\d+)"/) || [])[1];
      if (rs > 1) occupied[ci] = parseInt(rs) - 1;
      if (cs > 1) for (let k = 1; k < parseInt(cs); k++) ci++;
      ci++;
    }
    descTd.push(found);
  }
  return { trs, tdsList, descTd };
}

// 整表重建：替换 tdsList 后拼回新 storage
function rebuildTable(storage, trs, tdsList) {
  const tableMatch = storage.match(/<table[\s\S]*?<\/table>/);
  const tableHtml = tableMatch[0];
  const trHtmlNew = trs.map((t, ti) => t.match(/^<tr[^>]*>/)[0] + tdsList[ti].join('') + '</tr>');
  // 复用原 <table...> 开标签原串，勿用 slice 截取（会生成 <tablee>）
  const tableOpen = tableHtml.match(/^<table[^>]*>/)[0];
  return storage.slice(0, tableMatch.index) + tableOpen + trHtmlNew.join('') + '</table>' + storage.slice(tableMatch.index + tableHtml.length);
}

// lxml 严格 XML 校验
function lxmlCheck(previewFile) {
  const abs = path.resolve(previewFile).replace(/\\/g, '\\\\');
  const out = cp.execSync(
    `python -c "import sys,lxml.etree as e;e.fromstring(b'<root>'+open(r'${abs}','rb').read()+b'</root>',e.XMLParser(recover=False));print('LXML-OK')"`,
    { encoding: 'utf8' }
  );
  return out.trim();
}

module.exports = { NCOL, DESC_COL, loadConfig, getPage, updatePage, stripHtml, escXml, parseTable, rebuildTable, lxmlCheck };
