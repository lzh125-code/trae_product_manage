// insert_bdd_to_page.js - 将 Markdown 内容插入到 Confluence 页面指定章节之前，并可将整块文字设为指定颜色
// 用法: node insert_bdd_to_page.js <pageId> <mdFileName> <beforeHeading> [color]
// 示例: node insert_bdd_to_page.js 106005198 职位管理_BDD.md "6. 非功能性需求" "rgb(255,0,0)"
const http = require('http');
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
const { host, username, password } = config.confluence;

const pageId = process.argv[2];
const mdFileName = process.argv[3];
const beforeHeading = process.argv[4];
const color = process.argv[5] || null; // 如 rgb(255,0,0)，不传则不加颜色
if (!pageId || !mdFileName || !beforeHeading) {
  console.error('用法: node insert_bdd_to_page.js <pageId> <mdFileName> <beforeHeading> [color]');
  console.error('示例: node insert_bdd_to_page.js 106005198 职位管理_BDD.md "6. 非功能性需求" "rgb(255,0,0)"');
  process.exit(1);
}

marked.setOptions({ gfm: true, breaks: false, pedantic: false, smartLists: true, smartypants: false });

const md = fs.readFileSync(path.join(__dirname, '..', 'prd', mdFileName), 'utf8');

// Step 1: Markdown -> HTML
let html = marked.parse(md);

// Step 2: 标题降级 h1->h2, h2->h3（避免与页面已有 h1 冲突）
// 注意顺序：先降 h2->h3，再降 h1->h2，防止新生成的 h2 被二次替换
html = html
  .replace(/<h2([^>]*)>/g, '<h3$1>')
  .replace(/<h1([^>]*)>/g, '<h2$1>')
  .replace(/<\/h2>/g, '</h3>')
  .replace(/<\/h1>/g, '</h2>');

// Step 3: void 元素自闭合（Confluence storage 要求）
const voidElements = ['hr', 'br', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr'];
for (const tag of voidElements) {
  const regex = new RegExp(`<${tag}(\\s[^>]*)?(?<!/)>`, 'gi');
  html = html.replace(regex, m => m.slice(0, -1) + ' />');
}

// Step 4: 去除 marked 生成的 style 属性（Confluence 不接受，颜色后续单独加）
html = html.replace(/\s+style="[^"]*"/gi, '');

// Step 5: 清理空段落
html = html.replace(/<p>\s*<\/p>/g, '');

// Step 6: 整块文字设置颜色（标题/段落/代码块统一包裹 span 颜色）
if (color) {
  const c = `rgb(255,0,0)`.includes(color) ? color : `rgb(255,0,0)`;
  // 标题（h2/h3/h4）
  html = html.replace(/<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g, (m, level, attr, inner) => {
    return `<h${level}${attr}><span style="color: ${c};">${inner}</span></h${level}>`;
  });
  // 代码块内容
  html = html.replace(/<pre><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g, (m, attr, code) => {
    return `<pre><code${attr}><span style="color: ${c};">${code}</span></code></pre>`;
  });
  // 段落文本
  html = html.replace(/<p>([\s\S]*?)<\/p>/g, (m, inner) => {
    return `<p><span style="color: ${c};">${inner}</span></p>`;
  });
}

// Step 7: 生成插入块（前加分隔线）
const insertBlock = '\n<hr />\n' + html + '\n';

const base64 = Buffer.from(`${username}:${password}`).toString('base64');

function getPage() {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: host,
      path: `/rest/api/content/${pageId}?expand=body.storage,version`,
      method: 'GET',
      headers: { 'Authorization': `Basic ${base64}` }
    };
    http.get(opts, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

function updatePage(doc, newValue) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      id: doc.id,
      type: 'page',
      title: doc.title,
      version: { number: doc.version.number + 1 },
      body: { storage: { value: newValue, representation: 'storage' } }
    });
    const opts = {
      hostname: host,
      path: `/rest/api/content/${pageId}`,
      method: 'PUT',
      headers: {
        'Authorization': `Basic ${base64}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    };
    const req = http.request(opts, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const d = JSON.parse(data);
          resolve({ status: res.statusCode, data: d });
        } catch (e) {
          resolve({ status: res.statusCode, raw: data.substring(0, 500) });
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function main() {
  console.log('Fetching current page...');
  const doc = await getPage();
  console.log('Current title:', doc.title, '| version:', doc.version.number);
  const original = doc.body.storage.value;

  // 幂等检查：已插入过则跳过
  if (original.includes('职位管理 BDD 场景说明')) {
    console.log('职位管理 BDD 已存在于页面，跳过插入。');
    return;
  }

  // 定位目标章节标题（模糊匹配，兼容中英文括号）
  const headingRegex = new RegExp(`<h2[^>]*>[^<]*${beforeHeading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?<\\/h2>`);
  const match = original.match(headingRegex);
  if (!match) {
    console.error(`未找到目标章节: ${beforeHeading}`);
    process.exit(1);
  }

  // Step 8: 组装 = 在目标章节标题前插入 BDD 块
  const newValue = original.replace(match[0], insertBlock + match[0]);
  console.log('New content length:', newValue.length, '(original:', original.length, '+ insert:', html.length + ')');

  console.log('Updating page (version ->', doc.version.number + 1 + ')...');
  const result = await updatePage(doc, newValue);
  console.log('Update status:', result.status);
  if (result.status === 200) {
    console.log('SUCCESS! Page updated to version', result.data.version.number);
  } else {
    console.log('FAILED!', JSON.stringify(result.data || result.raw));
  }
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
