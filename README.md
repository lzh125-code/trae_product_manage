# Trae AI 能力介绍

本项目为 Trae AI 辅助产品需求管理的工程化环境，包含多个自动化 Skill，可大幅提升 Confluence 需求文档管理、PRD 生成、BDD 拆解等工作效率。

---

## 核心能力概览

| 能力 | 说明 | 触发方式 |
|------|------|----------|
| 需求文档审查 | 审查 Confluence 需求文档，发现流程缺失、逻辑矛盾、UI 元素未描述等问题 | 提供 Confluence 页面链接 + 要求审查 |
| PRD 生成 | 基于需求文档/设计图生成完整 PRD（含流程图、交互逻辑、异常处理） | 要求生成 PRD |
| PRD 同步 | 将本地 PRD 同步到 Confluence 页面（含附件上传、图片引用修复） | 要求同步到 Confluence |
| BDD 拆解 | 从需求文档生成 BDD Feature（Gherkin 中文格式）并同步回 Confluence | 要求生成 BDD |
| 功能描述审查 | 审查 Confluence 功能点表格，清空不匹配描述，生成粗略描述并写回 | 要求审查/补充功能描述 |
| 未引用页面推荐 | 为未引用的 Confluence 页面推荐归属的功能模块，输出 Excel 排查清单 | 要求推荐功能模块 |
| 设计图转 PRD | 从带红框/绿框标注的设计图生成 PRD 并同步到 Confluence | 提供带标注的设计图 |

---

## Skill 列表与位置

### 1. confluence-prd-review

**位置**：`.trae/skills/confluence-prd-review/SKILL.md`

**能力**：
- 抓取 Confluence 页面内容与图片
- OCR 识别图片中的 UI 元素（按钮、输入框、文案等）
- 分析流程缺失、逻辑矛盾、UI 元素未描述等问题（8 类检查项）
- 生成完整 PRD 文档（13 章标准结构）
- 同步到 Confluence（含 mermaid 流程图渲染为 PNG、附件上传、图片引用修复）

**触发场景**：
- 用户提供 Confluence 页面链接，要求审查需求文档
- 用户要求检查需求文档的流程缺失、逻辑不一致
- 用户要求生成完整 PRD 并同步到 Confluence

---

### 2. confluence-bdd-sync

**位置**：`.trae/skills/confluence-bdd-sync/SKILL.md`

**能力**：
- 从 Confluence 需求文档生成 BDD Feature（Gherkin 中文格式）
- 两种写入方式：末尾附加（自动加 TOC 索引）或指定章节前插入
- 支持整块文字变色标注

**触发场景**：
- 用户提供 Confluence 页面链接，要求生成 BDD / Feature
- 用户要求把 BDD 写入 Confluence 页面

---

### 3. confluence-feature-desc

**位置**：`.trae/skills/confluence-feature-desc/SKILL.md`

**能力**：
- 审查 Confluence 功能点列表表格中的「功能描述」列
- 清空明显不匹配的描述（跨模块污染、动作权限值行挂 UI 描述等）
- 依据菜单路径、权限值、同模块描述、需求链接生成粗略描述并写回
- 支持 rowspan 感知表格解析

**触发场景**：
- 用户指出功能描述和功能列表不匹配
- 用户要求根据菜单和权限值生成粗略描述
- 用户要求补充被清空的功能描述

---

### 4. figma-to-prd-confluence

**位置**：`.trae/skills/figma-to-prd-confluence/SKILL.md`

**能力**：
- 从带红框/绿框标注的设计图生成 PRD
- 红框检测与区域裁切
- 多界面合并到同一份 PRD
- mermaid 流程图渲染为 PNG
- 同步到 Confluence（含附件上传、图片引用修复）

**触发场景**：
- 用户提供 Figma / 设计图，图中用红框/绿框标记区域
- 需要把多个界面合并到同一份 PRD
- 需要生成流程图并同步到 Confluence

---

### 5. unref-page-recommend

**位置**：`.trae/skills/unref-page-recommend/SKILL.md`

**能力**：
- 为 Confluence 中未引用的页面推荐最可能归属的功能模块
- 多信号加权评分算法（树路径、文档编号、页面标题、正文词频）
- 输出 Excel 排查清单（按作者分组、带超链接）

**触发场景**：
- 用户要求为未引用/未链接的 Confluence 页面推荐归属的功能模块
- 用户要求给排查清单增加「推荐功能模块」列

---

## 目录结构

```
Product-Requirements/
├── config/                    # 配置文件
│   ├── config.json           # Confluence 连接配置（host/username/password）
│   └── config.json.example   # 配置模板
├── prd/                       # PRD 文档输出目录
├── figma_images/              # 设计图与裁切图片
├── scripts/                   # 公共脚本（OCR、上传等）
├── .trae/skills/              # Skill 定义目录
│   ├── confluence-prd-review/
│   ├── confluence-bdd-sync/
│   ├── confluence-feature-desc/
│   ├── figma-to-prd-confluence/
│   └── unref-page-recommend/
└── _pack_temp/                # 临时文件目录（过程产物，可定期清理）
```

---

## 快速开始

1. **配置 Confluence 连接**：复制 `config/config.json.example` 为 `config/config.json`，填入 Confluence 的 host、username、password
2. **初始化日报配置（可选）**：复制 `config/daily-summary.example.json` 为 `config/daily-summary.json`，默认枚举当前 Teams 账号可见会话，无需复制他人的显示名或群组
3. **提供 Confluence 页面链接**：如 `http://files.wdcmall.com/pages/viewpage.action?pageId=xxx`
4. **描述你的需求**：如"审查需求文档"、"生成 PRD"、"生成 BDD"等

---

## 常用指令示例

| 指令 | 说明 |
|------|------|
| `审查 http://...pageId=xxx 的需求文档` | 审查需求文档，输出问题清单 |
| `生成 PRD 并同步到 pageId=xxx` | 生成完整 PRD 并同步到 Confluence |
| `生成 BDD 并写入 pageId=xxx` | 生成 BDD Feature 并写入 Confluence |
| `审查 pageId=xxx 的功能描述` | 审查功能点表格的功能描述列 |
| `为未引用页面推荐功能模块` | 输出 Excel 排查清单 |
| `把设计图转成 PRD` | 从带标注的设计图生成 PRD |

---

## 依赖环境

- **Node.js 16+**：Confluence API 调用、Markdown 转换
- **Python 3.8+**：OCR 识别、Excel 生成、lxml 解析
- **pip 包**：`openpyxl`、`easyocr`（或 `paddleocr`）、`lxml`、`requests`
- **npm 包**：`marked`、`turndown`
