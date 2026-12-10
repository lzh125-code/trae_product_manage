# Confluence & Jira API 集成最佳实践

> 基于 Product-Requirements 项目实战经验总结，涵盖 Confluence Server REST API、图片附件管理、Markdown 同步，以及 Jira REST API 核心操作。

---

## 目录

1. [前置准备](#前置准备)
2. [Confluence API 集成](#confluence-api-集成)
   - 2.1 [认证方式](#21-认证方式)
   - 2.2 [页面读取与更新](#22-页面读取与更新)
   - 2.3 [图片附件管理](#23-图片附件管理)
   - 2.4 [Markdown → Confluence 同步完整流程](#24-markdown--confluence-同步完整流程)
   - 2.5 [Content Storage 格式规范](#25-content-storage-格式规范)
   - 2.6 [常见陷阱与解决方案](#26-常见陷阱与解决方案)
3. [Jira API 集成](#jira-api-集成)
   - 3.1 [认证方式](#31-认证方式-jira)
   - 3.2 [Issue CRUD](#32-issue-crud)
   - 3.3 [搜索与 JQL](#33-搜索与-jql)
   - 3.4 [附件管理](#34-附件管理)
   - 3.5 [状态流转](#35-状态流转)
   - 3.6 [常见陷阱与解决方案](#36-常见陷阱与解决方案-jira)
4. [通用最佳实践](#通用最佳实践)

---

## 前置准备

### 依赖安装

```bash
npm install marked turndown sharp
# 或使用 confluence-api / jira.js 等封装库
```

### 配置模板

创建 `config.json`（**不要提交到 git**）：

```json
{
  "confluence": {
    "host": "your-confluence.example.com",
    "username": "your_username",
    "password": "your_password_or_api_token"
  },
  "jira": {
    "host": "your-jira.example.com",
    "email": "your_email@example.com",
    "apiToken": "your_jira_api_token"
  }
}
```

### 获取 API Token

- **Confluence Server**：直接用用户名 + 密码（Basic Auth）
- **Confluence Cloud**：[https://id.atlassian.com/manage/api-tokens](https://id.atlassian.com/manage/api-tokens) 创建 Personal Access Token
- **Jira Cloud**：同上，使用 email + API Token

---

## Confluence API 集成

### 2.1 认证方式

**Confluence Server** — Basic Auth（用户名 + 密码）：

```javascript
const base64 = Buffer.from(`${username}:${password}`).toString('base64');
const headers = { 'Authorization': `Basic ${base64}` };
```

**Confluence Cloud** — Basic Auth（邮箱 + API Token）：

```javascript
const base64 = Buffer.from(`${email}:${apiToken}`).toString('base64');
```

### 2.2 页面读取与更新

**读取页面（含 storage 格式和版本号）**：

```javascript
async function getPage(pageId) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: host,
      path: `/rest/api/content/${pageId}?expand=body.storage,version`,
      method: 'GET',
      headers: { 'Authorization': `Basic ${base64}` }
    };
    http.get(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(JSON.parse(data)));
    }).on('error', reject);
  });
}
```

**更新页面（必须递增版本号）**：

```javascript
async function updatePage(pageId, doc, newStorageValue) {
  const body = JSON.stringify({
    id: doc.id,
    type: 'page',
    title: doc.title,
    version: { number: doc.version.number + 1 },  // 关键：版本号 + 1
    body: {
      storage: {
        value: newStorageValue,
        representation: 'storage'
      }
    }
  });

  const options = {
    hostname: host,
    path: `/rest/api/content/${pageId}`,
    method: 'PUT',
    headers: {
      'Authorization': `Basic ${base64}`,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body)
    }
  };

  return new Promise((resolve, reject) => {
    const req = http.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}
```

**⚠️ 版本冲突陷阱**：如果 `version.number` 不递增，Confluence 会返回 409 Conflict。必须读取当前版本 + 1 后再 PUT。

### 2.3 图片附件管理

**上传附件（multipart/form-data）**：

```javascript
async function uploadAttachment(pageId, filePath, cookie, atlToken) {
  const fileName = path.basename(filePath);
  const fileContent = fs.readFileSync(filePath);
  const boundary = '----' + Date.now() + Math.random().toString(36).slice(2);
  const CRLF = '\r\n';

  // 构建 multipart body: 文件 + atl_token（CSRF 防护）
  let body = '';
  body += '--' + boundary + CRLF;
  body += `Content-Disposition: form-data; name="file_0"; filename="${fileName}"` + CRLF;
  body += 'Content-Type: image/png' + CRLF + CRLF;
  const headerBuf = Buffer.from(body, 'utf8');

  let tokenPart = CRLF;
  tokenPart += '--' + boundary + CRLF;
  tokenPart += 'Content-Disposition: form-data; name="atl_token"' + CRLF + CRLF;
  tokenPart += atlToken + CRLF;
  tokenPart += '--' + boundary + '--' + CRLF;
  const footerBuf = Buffer.from(tokenPart, 'utf8');

  const fullBody = Buffer.concat([headerBuf, fileContent, footerBuf]);

  const options = {
    hostname: host,
    path: `/pages/doattachfile.action?pageId=${pageId}`,
    method: 'POST',
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': fullBody.length,
      'Cookie': cookie
    }
  };

  return new Promise((resolve, reject) => {
    const req = http.request(options, res => {
      res.resume();
      if (res.statusCode === 302 || res.statusCode === 200) resolve();
      else reject(new Error(`Upload failed: ${res.statusCode}`));
    });
    req.on('error', reject);
    req.write(fullBody);
    req.end();
  });
}
```

**⚠️ CSRF Token 陷阱**：Confluence Server 上传附件需要 `atl_token`（CSRF 防护），必须先 GET 页面提取 token：

```javascript
// 登录后访问附件页面，提取 atl_token
const html = await httpGet(cookie, `/pages/viewpageattachments.action?pageId=${pageId}`);
const tokenMatch = html.match(/atl_token[^>]*value=["']([^"']+)["']/);
const atlToken = tokenMatch ? tokenMatch[1] : '';
```

**⚠️ 图片尺寸陷阱**：Confluence `<ac:image>` 标签**不支持 width 属性**，必须在上传前物理压缩：

```javascript
// 压缩规则：> 800px → 700px，≤ 800px 保持原尺寸
async function resizeImage(srcPath, dstPath, targetWidth) {
  const metadata = await sharp(srcPath).metadata();
  if (metadata.width <= targetWidth) {
    fs.copyFileSync(srcPath, dstPath);
    return { resized: false, finalWidth: metadata.width };
  }
  await sharp(srcPath)
    .resize(targetWidth, null, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toFile(dstPath);
  return { resized: true, finalWidth: targetWidth };
}
```

**⚠️ 中文文件名陷阱**：Confluence 存储附件时保留原始文件名（URL 编码前），但下载 URL 使用 URL 编码后的文件名。在生成 `<ac:image>` 时必须 **URL 解码**：

```javascript
// 从下载 URL 提取文件名时，必须 decodeURIComponent
const decodedFilename = decodeURIComponent(encodedFilename);
// <ri:attachment ri:filename="${decodedFilename}" />
```

### 2.4 Markdown → Confluence 同步完整流程

```
Markdown 源文件
    │
    ▼
Step 1: Mermaid 渲染（如有）
    │  node scripts/render_mermaid.js
    │  Confluence Server 不支持 Mermaid，需转为 PNG
    │
    ▼
Step 2: Markdown → HTML 渲染 + 图片路径替换
    │  node scripts/render_markdown_v2.js
    │  将 ../figma_images/xxx.png 替换为附件 URL
    │
    ▼
Step 3: 图片物理压缩 + 上传为附件
    │  node scripts/upload_via_node3.js <pageId> 700
    │  > 800px 压缩到 700px，≤ 800px 保持原尺寸
    │
    ▼
Step 4: HTML → Confluence Storage 格式转换
    │  node scripts/fix_images_via_api.js <pageId>
    │  关键转换：
    │  - <img> → <ac:image><ri:attachment ri:filename="..." /></ac:image>
    │  - 移除 style 属性
    │  - 自闭合 void 元素（<br>, <hr>, <img/>）
    │
    ▼
Step 5: PUT 更新页面（版本号 + 1）
```

### 2.5 Content Storage 格式规范

Confluence Storage 格式是 Confluence 专用的 XHTML 变体，有严格规则：

| 规则 | 说明 |
|------|------|
| Void 元素自闭合 | `<br/>` `<hr/>` `<img/>` `<input/>` 必须加 `/` |
| 不接受 style 属性 | `style="max-width:85%"` 会被删除 |
| `<img>` → `<ac:image>` | 必须使用 Confluence 附件标签 |
| `<ac:image>` 格式 | `<ac:image><ri:attachment ri:filename="xxx.png" /></ac:image>` |
| 文件名必须解码 | `decodeURIComponent` 处理中文文件名 |
| 代码块保留 | `<pre><code>...</code></pre>` 格式不变 |

**HTML → Storage 转换核心代码**：

```javascript
function htmlToConfluenceStorage(htmlContent) {
  // 提取 body
  const bodyMatch = htmlContent.match(/<body>([\s\S]*)<\/body>/);
  let content = bodyMatch[1];

  // 1. 自闭合 void 元素
  const voidElements = ['hr', 'br', 'img', 'input', 'meta', 'link'];
  for (const tag of voidElements) {
    const regex = new RegExp(`<${tag}(\\s[^>]*)?(?<!/)>`, 'gi');
    content = content.replace(regex, m => m.slice(0, -1) + ' />');
  }

  // 2. 移除 style 属性
  content = content.replace(/\s+style="[^"]*"/gi, '');

  // 3. 替换 <img> → <ac:image>
  content = content.replace(
    /<img[^>]*src="http:\/\/host\/download\/attachments\/\d+\/([^"]+)"[^>]*\/?>/g,
    (match, filename) => {
      const decoded = decodeURIComponent(filename);
      return `<ac:image><ri:attachment ri:filename="${decoded}" /></ac:image>`;
    }
  );

  // 4. 清理空段落
  content = content.replace(/<p>\s*<\/p>/g, '');

  return content;
}
```

### 2.6 常见陷阱与解决方案

| 问题 | 根因 | 解决方案 |
|------|------|----------|
| 图片不显示 | `<ri:url>` 引用不存在的路径 | 必须用 `<ri:attachment>` 引用已上传的附件 |
| 版本冲突 (409) | PUT 时版本号未递增 | `version.number + 1` |
| 附件上传失败 | 缺少 CSRF token | 先 GET 页面提取 `atl_token` |
| 中文乱码 | `atob()` 返回 Latin-1 | 用 `TextDecoder('utf-8')` 解码 |
| 图片尺寸过大 | `<ac:image>` 不支持 width 属性 | 上传前用 sharp 物理压缩 |
| Mermaid 不渲染 | Confluence Server 不支持 | 预渲染为 PNG 再上传 |
| shell 转义问题 | PowerShell 不支持 `&&` | 用 `;` 分隔或分多条命令 |
| 命令行超长 | Windows 32767 字符限制 | 改用本地 HTTP 服务器 + fetch 方案 |

---

## Jira API 集成

### 3.1 认证方式 (Jira)

**Jira Cloud** — Basic Auth（邮箱 + API Token）：

```javascript
const base64 = Buffer.from(`${email}:${apiToken}`).toString('base64');
const headers = {
  'Authorization': `Basic ${base64}`,
  'Content-Type': 'application/json',
  'Accept': 'application/json'
};
```

**Jira Server/Data Center** — 用户名 + 密码：

```javascript
const base64 = Buffer.from(`${username}:${password}`).toString('base64');
```

### 3.2 Issue CRUD

**获取 Issue**：

```javascript
async function getIssue(issueKey) {
  return request(`/rest/api/3/issue/${issueKey}`);
}
```

**创建 Issue**：

```javascript
async function createIssue(projectKey, summary, description) {
  const body = JSON.stringify({
    fields: {
      project: { key: projectKey },
      summary,
      description: {
        type: 'doc',
        version: 1,
        content: [{
          type: 'paragraph',
          content: [{ type: 'text', text: description }]
        }]
      },
      issuetype: { name: 'Task' }
    }
  });
  return request('/rest/api/3/issue', 'POST', body);
}
```

**⚠️ Jira 3.x 陷阱**：Jira REST API v3 的 `description` 字段使用 **Atlassian Document Format (ADF)**，不是纯文本或 HTML。格式为 `{type: 'doc', version: 1, content: [...]}`。

**更新 Issue**：

```javascript
async function updateIssue(issueKey, fields) {
  const body = JSON.stringify({ fields });
  return request(`/rest/api/3/issue/${issueKey}`, 'PUT', body);
}
```

**删除 Issue**：

```javascript
async function deleteIssue(issueKey) {
  return request(`/rest/api/3/issue/${issueKey}`, 'DELETE');
}
```

**通用请求封装**：

```javascript
async function request(path, method = 'GET', body = null) {
  const options = {
    hostname: jiraHost,
    path,
    method,
    headers: {
      'Authorization': `Basic ${base64}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  };
  if (body) {
    options.headers['Content-Length'] = Buffer.byteLength(body);
  }

  return new Promise((resolve, reject) => {
    const req = http.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(data));
        } else {
          reject(new Error(`${res.statusCode}: ${data.substring(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
```

### 3.3 搜索与 JQL

```javascript
async function searchByJQL(jql) {
  const encodedJQL = encodeURIComponent(jql);
  return request(`/rest/api/3/search?jql=${encodedJQL}`);
}

// 示例：搜索项目中所有未关闭的高优先级 Bug
const results = await searchByJQL('project = DEMO AND issuetype = Bug AND priority = High AND status != Done');
```

**JQL 常用模式**：

| 需求 | JQL |
|------|-----|
| 按状态筛选 | `status = "In Progress"` |
| 按经办人 | `assignee = "john.doe"` |
| 按项目 | `project = DEMO` |
| 按类型 | `issuetype = Bug` |
| 按优先级 | `priority = High` |
| 按标签 | `labels = "backend"` |
| 文本搜索 | `text ~ "keyword"` |
| 组合条件 | `project = DEMO AND status != Done ORDER BY created DESC` |

### 3.4 附件管理

**上传附件**：

```javascript
async function uploadAttachment(issueKey, filePath) {
  const fileContent = fs.readFileSync(filePath);
  const boundary = '----' + Date.now();
  const CRLF = '\r\n';

  let body = `--${boundary}${CRLF}`;
  body += `Content-Disposition: form-data; name="file"; filename="${path.basename(filePath)}"${CRLF}${CRLF}`;
  const headerBuf = Buffer.from(body, 'utf8');
  const footerBuf = Buffer.from(`${CRLF}--${boundary}--${CRLF}`, 'utf8');
  const fullBody = Buffer.concat([headerBuf, fileContent, footerBuf]);

  const options = {
    hostname: jiraHost,
    path: `/rest/api/3/issue/${issueKey}/attachments`,
    method: 'POST',
    headers: {
      'Authorization': `Basic ${base64}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': fullBody
    }
  };

  return new Promise((resolve, reject) => {
    const req = http.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode === 200) resolve(JSON.parse(data));
        else reject(new Error(`${res.statusCode}: ${data.substring(0, 200)}`));
      });
    });
    req.on('error', reject);
    req.write(fullBody);
    req.end();
  });
}
```

**⚠️ Jira 附件陷阱**：Jira 附件上传的 multipart 格式和 Confluence 不同，不需要 `atl_token`，但需要确保 `Content-Type` 正确。

### 3.5 状态流转

```javascript
async function transitionIssue(issueKey, transitionId) {
  const body = JSON.stringify({ transition: { id: transitionId } });
  return request(`/rest/api/3/issue/${issueKey}/transitions`, 'POST', body);
}

// 获取可用的状态转换
async function getTransitions(issueKey) {
  return request(`/rest/api/3/issue/${issueKey}/transitions`);
}
```

**⚠️ 状态流转陷阱**：Jira 的 transition ID 是数字，且每个 issue 的可用转换取决于当前状态。必须先 GET `/transitions` 获取可用列表，再 POST 对应的 transition ID。

### 3.6 常见陷阱与解决方案 (Jira)

| 问题 | 根因 | 解决方案 |
|------|------|----------|
| 400 Bad Request | description 格式错误 | 使用 ADF 格式 `{type:'doc',version:1,content:[...]}` |
| 401 Unauthorized | Token/密码错误 | 确认邮箱 + API Token 组合 |
| 403 Forbidden | 权限不足 | 检查用户在项目中的角色 |
| 404 Not Found | Issue Key 不存在 | 确认 PROJECT-123 格式正确 |
| 附件上传失败 | multipart 格式错误 | 确保 boundary 格式和 Content-Type |
| 状态转换失败 | transition ID 无效 | 先 GET 可用转换列表 |
| 中文显示乱码 | ADF 文本编码问题 | ADF 格式本身支持 UTF-8，通常无此问题 |

---

## 通用最佳实践

### 1. 凭据管理

```
✅ 推荐：环境变量 + .env 文件
✅ 推荐：config.json.example 模板 + 本地 config.json
❌ 禁止：硬编码凭据
❌ 禁止：提交凭据到 git
```

```javascript
// 环境变量方式
const host = process.env.CONFLUENCE_HOST;
const token = process.env.JIRA_API_TOKEN;
```

### 2. 错误处理

```javascript
// 统一错误处理
try {
  const result = await apiCall();
  if (result.status >= 200 && result.status < 300) {
    // 成功
  }
} catch (err) {
  // 区分错误类型
  if (err.message.includes('401')) {
    console.error('认证失败，请检查凭据');
  } else if (err.message.includes('409')) {
    console.error('版本冲突，请重新获取版本号');
  } else if (err.message.includes('404')) {
    console.error('资源不存在');
  }
}
```

### 3. 重试机制

```javascript
async function retryRequest(fn, maxRetries = 3, delay = 1000) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i === maxRetries - 1) throw err;
      await new Promise(resolve => setTimeout(resolve, delay * Math.pow(2, i)));
    }
  }
}
```

### 4. 速率限制

| 系统 | 限制 | 建议 |
|------|------|------|
| Confluence Cloud | 1000 请求/小时/用户 | 加请求间隔，批量操作 |
| Jira Cloud | 1000 请求/小时/用户 | 同上 |
| Confluence Server | 通常无限制 | 注意服务端负载 |

```javascript
// 请求间隔节流
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function throttle(fn, minInterval = 500) {
  const lastCall = this._lastCall || 0;
  const waitTime = Math.max(0, minInterval - (Date.now() - lastCall));
  if (waitTime) await sleep(waitTime);
  this._lastCall = Date.now();
  return fn();
}
```

### 5. 日志记录

```javascript
// 结构化日志
function log(level, message, data = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...data
  };
  console.log(JSON.stringify(entry));
}

log('info', 'Syncing page', { pageId, host });
log('error', 'Upload failed', { fileName, statusCode });
```

### 6. 封装示例：ConfluenceClient

```javascript
class ConfluenceClient {
  constructor(config) {
    this.host = config.host;
    this.base64 = Buffer.from(`${config.username}:${config.password}`).toString('base64');
  }

  async getPage(pageId) {
    return this._get(`/rest/api/content/${pageId}?expand=body.storage,version`);
  }

  async updatePage(pageId, storageValue, doc) {
    const body = JSON.stringify({
      id: doc.id,
      type: 'page',
      title: doc.title,
      version: { number: doc.version.number + 1 },
      body: { storage: { value: storageValue, representation: 'storage' } }
    });
    return this._put(`/rest/api/content/${pageId}`, body);
  }

  async uploadAttachment(pageId, filePath, cookie, atlToken) {
    // multipart upload 实现
  }

  async _get(path) {
    return this._request('GET', path);
  }

  async _put(path, body) {
    return this._request('PUT', path, body);
  }

  async _request(method, path, body = null) {
    // 通用 HTTP 请求实现
  }
}
```

### 7. 封装示例：JiraClient

```javascript
class JiraClient {
  constructor(config) {
    this.host = config.host;
    this.base64 = Buffer.from(`${config.email}:${config.apiToken}`).toString('base64');
  }

  async getIssue(key) {
    return this._get(`/rest/api/3/issue/${key}`);
  }

  async createIssue(projectKey, summary, description) {
    const body = JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary,
        description: { type: 'doc', version: 1, content: [{
          type: 'paragraph', content: [{ type: 'text', text: description }]
        }]},
        issuetype: { name: 'Task' }
      }
    });
    return this._post('/rest/api/3/issue', body);
  }

  async search(jql) {
    return this._get(`/rest/api/3/search?jql=${encodeURIComponent(jql)}`);
  }

  async transition(key, transitionId) {
    const body = JSON.stringify({ transition: { id: transitionId } });
    return this._post(`/rest/api/3/issue/${key}/transitions`, body);
  }

  async _get(path) { return this._request('GET', path); }
  async _post(path, body) { return this._request('POST', body); }

  async _request(method, path, body = null) {
    // 通用 HTTP 请求实现
  }
}
```

---

## 快速参考卡片

### Confluence REST API 端点

| 操作 | 方法 | URL |
|------|------|-----|
| 获取页面 | GET | `/rest/api/content/{id}?expand=body.storage,version` |
| 更新页面 | PUT | `/rest/api/content/{id}` |
| 创建页面 | POST | `/rest/api/content` |
| 删除页面 | DELETE | `/rest/api/content/{id}` |
| 上传附件 | POST | `/pages/doattachfile.action?pageId={id}` |
| 获取附件列表 | GET | `/rest/api/content/{id}/child/attachment` |
| 获取 CSRF Token | GET | `/pages/viewpageattachments.action?pageId={id}` |

### Jira REST API 端点

| 操作 | 方法 | URL |
|------|------|-----|
| 获取 Issue | GET | `/rest/api/3/issue/{key}` |
| 创建 Issue | POST | `/rest/api/3/issue` |
| 更新 Issue | PUT | `/rest/api/3/issue/{key}` |
| 删除 Issue | DELETE | `/rest/api/3/issue/{key}` |
| 搜索 | GET | `/rest/api/3/search?jql={jql}` |
| 上传附件 | POST | `/rest/api/3/issue/{key}/attachments` |
| 获取状态转换 | GET | `/rest/api/3/issue/{key}/transitions` |
| 执行状态转换 | POST | `/rest/api/3/issue/{key}/transitions` |

### Confluence Storage vs Jira ADF

| 特性 | Confluence Storage | Jira ADF |
|------|-------------------|----------|
| 格式 | XHTML 变体 | JSON 文档结构 |
| 图片 | `<ac:image><ri:attachment>` | `{type:'mediaSingle'}` |
| 代码块 | `<pre><code>` | `{type:'codeBlock', language:''}` |
| 链接 | `<a href>` | `{type:'link', href:''}` |
| 注意 | 必须自闭合 void 元素 | 严格 JSON Schema |

---

## 参考资源

- [Confluence REST API Documentation](https://developer.atlassian.com/server/confluence/confluence-server-rest-api/)
- [Jira REST API Documentation](https://developer.atlassian.com/cloud/jira/platform/rest/v3/)
- [Confluence Storage Format Reference](https://developer.atlassian.com/server/confluence/confluence-storage-format/)
- [ADF Reference](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/)
