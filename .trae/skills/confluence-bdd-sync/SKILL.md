---
name: "confluence-bdd-sync"
description: "从 Confluence 需求文档页面生成 BDD feature（Gherkin 中文格式）并同步回 Confluence：支持页面最前 TOC 索引、末尾附加、指定章节前插入、整块文字变色。当用户提供 Confluence 页面链接要求生成 BDD、或要求把 BDD 内容写入/插入 Confluence 页面时调用。"
---

# Confluence 需求文档 → BDD → 同步回 Confluence

基于 Confluence 需求文档页面生成 BDD（Gherkin 中文格式），再将其写入 Confluence 页面的端到端流程。含两种写入方式：**末尾附加**（自动加 TOC 索引）与**指定章节前插入**（可整块文字变色）。

## 适用场景

- 用户提供 Confluence 页面链接，要求"生成 BDD / feature"（如职位管理、工单类型模板配置）。
- 用户要求把已生成的 BDD md 写入 Confluence 页面（附加到末尾、或插入到某章节之前）。
- 用户要求给插入内容"换红色字体"等颜色标注。

## 前置依赖

- `config/config.json`：含 `confluence.host / username / password`（Server 版用 Basic Auth）。
- Node.js 依赖：`marked`（Markdown→HTML）、`turndown`（Storage→Markdown）。
- 关键脚本（均已命令行参数化，可复用）：
  - `scripts/append_bdd_to_page.js`：页面最前插 TOC 宏 + 末尾附加 md 内容
  - `scripts/insert_bdd_to_page.js`：在指定章节前插入 md 内容 + 整块变色

## 流程

### 1. 抓取 Confluence 页面内容

用 REST API 读取页面（expand=body.storage,version,space,ancestors），保存 JSON 到 `_pack_temp/page_<pageId>.json`：

```powershell
node -e "const http=require('http');const fs=require('fs');const cfg=require('./config/config.json');const auth='Basic '+Buffer.from(cfg.confluence.username+':'+cfg.confluence.password).toString('base64');const opt={hostname:cfg.confluence.host,path:'/rest/api/content/<pageId>?expand=body.storage,version,space,ancestors',method:'GET',headers:{Authorization:auth}};const req=http.request(opt,res=>{let d='';res.setEncoding('utf8');res.on('data',c=>d+=c);res.on('end',()=>{fs.writeFileSync('_pack_temp/page_<pageId>.json',d,'utf8');console.log('saved',res.statusCode);});});req.on('error',e=>console.log('ERR',e.message));req.end();"
```

再用 turndown 转成 Markdown 阅读（终端里中文显示乱码是 GBK 显示问题，文件本身是 UTF-8）：

```powershell
node -e "const fs=require('fs');const Turndown=require('turndown');const p=JSON.parse(fs.readFileSync('_pack_temp/page_<pageId>.json','utf8'));const td=new Turndown({codeBlockStyle:'fenced'});let md='# '+p.title+'\n\n> version: '+p.version.number+' | by: '+p.version.by.displayName+'\n\n'+td.turndown(p.body.storage.value);fs.writeFileSync('_pack_temp/page_<pageId>.md',md,'utf8');console.log('len',md.length);"
```

### 2. 生成 BDD（Gherkin 中文格式）

严格遵循用户确认的格式：

```gherkin
Feature: 职位管理-页面布局与视图

  Scenario: 进入职位管理页面
    Given 用户已登录系统并处于「部门 & 员工管理」页面
    When 用户点击顶部Tab「职位管理」
    Then 显示职位管理页面
    And 页面从上到下依次展示：顶部提示条、视图切换栏、搜索筛选栏、主内容区域
```

格式约定：
- 关键字：`Feature / Scenario / Given / When / Then / And`，步骤前 4 空格缩进，关键字后 1 空格。
- `「」` 标注控件/界面名，`"..."` 标注界面提示文案，动词开头（点击/输入/展示/提示）。
- 可加 `Background:` 提取公共前置条件。
- 按需求文档功能模块拆多个 Feature，每 Feature 一个章节；最终**汇总为单个 md 放 `prd/`**（文件名如 `职位管理_BDD.md`），章节间用 `---` 分隔，gherkin 用 ```gherkin 代码块包裹。

### 3. 方式 A：末尾附加 + 页面最前 TOC 索引

```powershell
node scripts/append_bdd_to_page.js <pageId> <mdFileName>
# 示例：node scripts/append_bdd_to_page.js 106005198 工单类型模板配置_BDD.md
```

效果：正文最前插入 `ac:name="toc"` 目录宏（maxLevel=3），原内容完整保留，md 内容追加到末尾。参照 pageId=93932532 的"最前头有索引"样式。

### 4. 方式 B：插入到指定章节之前 + 整块文字变色

```powershell
node scripts/insert_bdd_to_page.js <pageId> <mdFileName> <beforeHeading> [color]
# 示例：node scripts/insert_bdd_to_page.js 106005198 职位管理_BDD.md "6. 非功能性需求" "rgb(255,0,0)"
```

- `<beforeHeading>`：目标章节标题关键词（模糊匹配，支持中文括号）。
- `[color]`：如 `rgb(255,0,0)`，标题/段落/代码块统一包 `<span style="color: rgb(255,0,0);">`。

## 关键技术点（Markdown → Confluence Storage）

1. **标题降级顺序（易踩坑）**：页面已有 `<h1>` 大标题，md 标题需降级 h1→h2、h2→h3。**必须先执行 h2→h3，再执行 h1→h2**，否则新生成的 h2 会被二次替换成 h3。
2. **void 元素自闭合**：`hr / br / img` 等须 `<hr />` 形式。
3. **去 style**：marked 生成的 `style="max-width..."` 等 Confluence 不接受，须移除；但手动加的 `style="color: rgb(255,0,0);"` 是 Confluence 编辑器原生格式，**保留**。
4. **清空空段落**：`<p>\s*</p>` 删除。
5. **gherkin 代码块**：保持 `<pre><code class="language-gherkin">` 原样（与页面已有 BDD 格式一致），不要转成 `ac:name="code"` 宏。
6. **幂等检查**：写入前检查页面是否已含 BDD 大标题关键词（如 `模板配置 BDD 场景说明`），已存在则跳过，防止重复插入。
7. **PUT 更新**：`version.number + 1`，body 含 `id / type / title / version.number / body.storage`。
8. **TOC 宏格式**：

```html
<p><ac:structured-macro ac:name="toc" ac:schema-version="1" ac:macro-id="{uuid}"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro></p>
```

## 踩坑经验

- 内联 `node -e` 脚本在 PowerShell 中引号/转义易出错，验证或复杂逻辑写成临时脚本文件（`_pack_temp/xxx.js`）再执行，用完删除。
- 终端日志中文显示为乱码（UTF-8 被按 GBK 显示）不代表文件内容损坏；判断内容正确性以 Node 内 `s.includes('关键词')` 等断言为准。
- 插入位置的定位用正则匹配 `<h2[^>]*>...关键词...`，注意关键词特殊字符需转义。
- 验证用 `s.split('<h3>').length-1` 等标签计数 + 关键词 `includes` + 位置索引比对（如 BDD 位置 < 目标章节位置）。
