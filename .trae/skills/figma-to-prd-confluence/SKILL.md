---
name: "figma-to-prd-confluence"
description: "从带红框/绿框标注的设计图生成 PRD（多界面合并、流程图、BDD 拆解）并同步到 Confluence。当用户提供带标注的设计图并要求生成 PRD 或同步 Confluence 时调用。"
---

# 带标注设计图 → PRD → Confluence 同步

将「带红框/绿框标注的设计图」转化为一份完整 PRD 并同步到 Confluence 的端到端流程。

## 适用场景

- 用户提供 Figma / 设计图，图中用**红框**标记界面边界、用**绿框**标记需要描述业务逻辑的区域。
- 需要把多个界面合并到同一份 PRD。
- 需要生成流程图（mermaid）并同步到 Confluence（Server 版不支持 mermaid）。

## 标注语义（核心约定）

- **红框** = 界面裁切边界 / 需要单独描述的区域（例如「绑定选项入口」）。
- **绿框** = 红框内部需要**重点描述业务逻辑**的区域。
- 一个设计图可能包含多个界面（横向/纵向排列），全部合并到**一份** PRD。

## 流程

### 1. 读取与 OCR

用 PaddleOCR（`scripts/ocr_paddle.py` / `ocr_paddle.js`）提取图中文字，得到每个文本的坐标和置信度，用于理解界面内容。

### 2. 检测红框 / 绿框

```powershell
node scripts/detect_red_boxes.js "figma_images/xxx.png" "xxx"
node scripts/detect_green_boxes.js "figma_images/xxx.png" "xxx"
```

- 输出 `figma_images/xxx_regions.json`（或 green 的 regions）+ 各区域裁切截图 `xxx_region_N.png` / `xxx_green_N.png`。
- 注意：颜色检测会误判 UI 本身的红/绿色元素（如红色进度条、绿色成功态），需结合 OCR 坐标核对框边界，必要时与用户确认。

### 3. 生成 PRD

- 文件放到 `prd/`，图片引用用相对路径 `../figma_images/xxx.png`。
- 结构建议：
  - 文档信息 + 整体概述
  - 页面整体概览（贴整张大图）
  - 每个界面一节：红框=边界截图，绿框=业务逻辑（表格列出元素/说明）
  - 开放问题与风险
  - BDD 拆解与 Feature 描述（Gherkin：`Feature / Scenario / Given / When / Then / And`）

### 4. 流程图（mermaid → PNG）

```powershell
node scripts/render_mermaid.js "xxx_PRD.md" "flowchart_xxx.png"
```

- 渲染成 PNG 到 `figma_images/`，PRD 中**只保留 PNG 引用**，同步前删除 mermaid 代码块（否则会产生重复图片）。

### 5. 同步 Confluence（三步，严格按顺序）

```powershell
node scripts/render_markdown_v2.js <pageId> <prdFileName>
node scripts/upload_via_node3.js <pageId>
node scripts/fix_images_via_api.js <pageId>
```

1. `render_markdown_v2.js`：Markdown → HTML（`prd_preview_v2.html`），图片路径替换为附件 URL。
2. `upload_via_node3.js`：上传 `figma_images/` 下所有图片为附件（>800px 压缩到 700px）。
3. `fix_images_via_api.js`：HTML → Confluence Storage 格式（自闭合 void、去 style、`<img>` → `<ac:image><ri:attachment>`），PUT 更新页面（version+1）。

## 关键约定与踩坑

- `config/config.json` 需先由 `config.json.example` 复制并填入 Confluence 账号密码（Server 用 Basic Auth）。
- Confluence Server `<ac:image>` 不支持 width 属性，需**物理压缩**图片（>800px→700px）。
- 中文文件名用 `decodeURIComponent` 生成引用。
- PUT 必须带 `version.number+1`，否则 409。
- 附件上传需 CSRF `atl_token`（multipart）。
- 同步脚本**保留原页面标题**，只更新正文；如需改标题要单独处理。
