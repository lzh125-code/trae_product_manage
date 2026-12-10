// append_bdd_to_page.js - 在 Confluence 页面最前插入 TOC 索引宏，并在页面末尾附加 Markdown 内容（标题降级）
// 用法: node append_bdd_to_page.js <pageId> <mdFileName>
// 示例: node append_bdd_to_page.js 106005198 工单类型模板配置_BDD.md
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { marked } = require('marked');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
const { host, username, password } = config.confluence;

const pageId = process.argv[2];
const mdFileName = process.argv[3];
if (!pageId || !mdFileName) {
  console.error('用法: node append_bdd_to_page.js <pageId> <mdFileName>');
  console.error('示例: node append_bdd_to_page.js 106005198 工单类型模板配置_BDD.md');
  process.exit(1);
}

marked.setOptions({ gfm: true, breaks: false, pedantic: false, smartLists: true, smartypants: false });

const md = fs.readFileSync(path.join(__dirname, '..', 'prd', mdFileName), 'utf8');

// Step 1: Markdown -> HTML
let html = marked.parse(md);

// Step 2: 标题降级 h1->h2, h2->h3（页面已有 h1 大标题，避免冲突）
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

// Step 4: 去除 style 属性（Confluence storage 不接受）
html = html.replace(/\s+style="[^"]*"/gi, '');

// Step 5: 清理空段落
html = html.replace(/<p>\s*<\/p>/g, '');

// Step 6: 生成 TOC 索引宏（参照 pageId=93932532 页面顶部样式）
const tocMacro = `<p><ac:structured-macro ac:name="toc" ac:schema-version="1" ac:macro-id="${crypto.randomUUID()}"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro></p>`;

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
        try {
          resolve(JSON.parse(data));
        } catch (e) { reject(e); }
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

  // 幂等检查：已附加过则跳过
  if (original.includes('模板配置 BDD 场景说明')) {
    console.log('BDD 内容已存在于页面末尾，跳过附加。');
    return;
  }

  // Step 7: 组装 = TOC 索引 + 原有内容 + 附加 BDD 内容
  const newValue = tocMacro + '\n<hr />\n' + original + '\n<hr />\n' + html;
  console.log('New content length:', newValue.length, '(original:', original.length, '+ bdd:', html.length + ')');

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
