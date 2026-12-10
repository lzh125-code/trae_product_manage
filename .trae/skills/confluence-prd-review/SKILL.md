---
name: "confluence-prd-review"
description: "审查 Confluence 需求文档并生成完整 PRD 同步回 Confluence。包含：抓取页面内容与图片、OCR 识别 UI 元素、分析流程/逻辑/UI 缺失、生成完整 PRD HTML、转换为 Confluence storage format、上传附件并修复图片引用。当用户提供 Confluence 页面链接要求审查需求、生成 PRD、或同步 PRD 到 Confluence 时调用。"
---

# Confluence 需求文档审查与 PRD 生成

## 概述

本 skill 提供完整的 Confluence 需求文档审查与 PRD 生成能力：
1. **抓取** Confluence 页面内容与图片
2. **OCR 识别**图片中的 UI 元素（按钮、输入框、文案等）
3. **分析**流程缺失、逻辑矛盾、UI 元素未描述等问题
4. **生成**完整的 PRD HTML 文档
5. **同步**到 Confluence 页面（含附件上传与图片引用修复）

## 触发场景

- 用户提供 Confluence 页面链接，要求审查需求文档
- 用户要求检查需求文档的流程缺失、逻辑不一致
- 用户要求生成完整 PRD 并同步到 Confluence
- 用户要求将本地 PRD 同步到 Confluence 页面

## 工作流程

### 阶段一：抓取页面内容

1. 使用 Confluence REST API 获取页面内容：
   ```
   GET /rest/api/content/{pageId}?expand=body.storage,version,ancestors
   ```
2. 保存 HTML 到本地：`_pack_temp/page_{pageId}.html`
3. 提取页面中的图片 URL，下载到 `_pack_temp/images_{pageId}/`

### 阶段二：OCR 识别图片

使用 PaddleOCR 或 EasyOCR 识别图片中的 UI 元素：

```python
from paddleocr import PaddleOCR
ocr = PaddleOCR(use_angle_cls=True, lang='ch')
result = ocr.ocr(image_path, cls=True)
```

**OCR 识别重点**：
- 按钮文案与位置
- 输入框占位符
- 菜单项名称
- 弹窗标题与提示文案
- 状态文字
- 错误提示

### 阶段三：需求分析

对照图片中的 UI 元素与需求文档，检查以下问题：

#### 3.1 文案错误
- 错别字（如"接班"→"解绑"、"交易逻辑"→"校验逻辑"）
- 多余字词
- 引号不匹配

#### 3.2 术语一致性
- 同一功能在不同位置使用不同术语
- 建议全文统一为一个术语

#### 3.3 流程完整性
- 步骤间跳转方式是否说明（页面跳转/弹窗切换/动画过渡）
- 入口触发条件是否明确
- 成功/失败后的返回逻辑
- 进度指示器样式

#### 3.4 交互逻辑
- 按钮位置、样式、点击效果
- 输入框样式（独立输入框 vs 单一输入框）
- 弹窗关闭方式（X按钮/取消按钮/遮罩层/ESC）
- Loading 样式与取消操作
- 验证方式切换按钮样式

#### 3.5 校验规则
- 校验逻辑是否自洽（如"扣除次数"与"重置次数"是否矛盾）
- 错误提示是否完整
- 服务端配置参数是否明确（参数名、默认值、配置位置）

#### 3.6 边界条件
- 多设备同时操作
- 用户未满足前置条件
- 已绑定/已解绑状态重复操作
- 二维码/验证码过期
- 网络中断/弱网

#### 3.7 缺失需求
- 后台管理配置
- 技术实现细节
- 安全要求
- 性能要求
- 兼容性要求

#### 3.8 图片与文字对照
- 图片中的 UI 元素是否在文档中有描述
- 图片是否有文字说明

### 阶段四：生成 PRD HTML

#### 4.1 文档结构

标准 PRD 文档应包含：

```
一、版本记录
二、需求背景
三、需求范围（功能范围、术语定义）
四、功能需求（按流程分节，每步包含页面元素、校验规则、交互逻辑）
五、UI/UX 规范（按钮、输入框、提示框、进度指示器）
六、校验规则（表格化）
七、异常处理（场景-处理方式-用户提示）
八、后台配置需求（配置项、说明、维度、默认值）
九、技术实现要求
十、安全要求
十一、性能要求
十二、兼容性要求
十三、边界条件处理
```

#### 4.2 HTML 样式

使用内联样式（Confluence 不支持 `<style>` 标签），关键样式类：

```css
/* 标题样式 */
h1 { font-size: 28px; border-bottom: 3px solid #0065ff; }
h2 { font-size: 22px; color: #0065ff; border-left: 4px solid #0065ff; }

/* 信息框 */
.info-box { background: #d1ecf1; border-left: 4px solid #17a2b8; padding: 15px; }
.warning-box { background: #fff3cd; border-left: 4px solid #ffc107; padding: 15px; }
.success-box { background: #d4edda; border-left: 4px solid #28a745; padding: 15px; }

/* 表格 */
th { background: #0065ff; color: white; }

/* 流程步骤 */
.flow-step { border: 2px solid #0065ff; border-radius: 8px; padding: 20px; }
```

#### 4.3 图片引用

使用 Confluence 附件引用格式：
```html
<ac:image ac:alt="图片说明"><ri:attachment ri:filename="image-name.png" /></ac:image>
```

### 阶段五：同步到 Confluence

#### 5.1 HTML 转 Storage Format

关键转换步骤：

1. **CSS 类转内联样式**：Confluence 不支持 `<style>` 标签
2. **自闭合标签修复**：`<br>` → `<br/>`，`<img>` → `<img/>`
3. **使用 lxml 解析**：确保严格 XHTML 格式
4. **图片标签转换**：`<img>` → `<ac:image>`
5. **添加 TOC 宏**：`<ac:structured-macro ac:name="toc" ac:schema-version="1"/>`

```python
from lxml import etree

# 解析 HTML
parser = etree.HTMLParser(encoding='utf-8')
tree = etree.fromstring(wrapped_html.encode('utf-8'), parser)
body = tree.find('.//body')

# 转换为严格 XHTML
body_content = etree.tostring(body, encoding='unicode', method='xml')
```

#### 5.2 上传附件

使用 Confluence REST API 上传附件：

```python
# multipart/form-data 格式
boundary = '----WebKitFormBoundary7MA4YWxkTrZu0gW'
url = f'http://files.wdcmall.com/rest/api/content/{pageId}/child/attachment'
headers = {
    'Authorization': f'Basic {auth}',
    'Content-Type': f'multipart/form-data; boundary={boundary}',
    'X-Atlassian-Token': 'nocheck'  # 禁用 XSRF 检查
}
```

#### 5.3 更新页面

```python
update_data = {
    'id': pageId,
    'type': 'page',
    'title': doc['title'],
    'version': {'number': current_version + 1},
    'body': {
        'storage': {
            'value': storage_content,
            'representation': 'storage'
        }
    }
}
```

## 常见问题与解决方案

### 1. Confluence XHTML 解析错误

**错误**：`Error parsing xhtml: Unexpected character '）' (code 65289 / 0xff09)`

**原因**：HTML 中包含全角字符或标签未正确闭合

**解决**：使用 lxml 的 `method='xml'` 转换为严格 XHTML

### 2. 图片不显示

**原因**：使用了 `<img>` 标签而非 Confluence 附件宏

**解决**：将 `<img src="filename.png">` 转换为 `<ac:image><ri:attachment ri:filename="filename.png" /></ac:image>`

### 3. 附件上传失败

**原因**：缺少 `X-Atlassian-Token: nocheck` 头

**解决**：在请求头中添加 `'X-Atlassian-Token': 'nocheck'`

### 4. CSS 样式丢失

**原因**：Confluence 不支持 `<style>` 标签

**解决**：将 CSS 类转换为内联样式

## 输出格式

### 审查报告

以表格形式输出，按优先级分类：

| 优先级 | 类别 | 问题数 |
|--------|------|--------|
| 高 | 文案错误、术语不一致、流程缺失、逻辑矛盾 | N |
| 中 | 交互缺失、边界条件、安全需求 | N |
| 低 | 性能需求、兼容性需求 | N |

### PRD 文档

生成完整 HTML 文件，保存到 `prd/` 目录，命名格式：`{pageId}_{标题}_PRD_v{version}.html`

## 依赖工具

- **PaddleOCR** 或 **EasyOCR**：图片文字识别
- **lxml**：HTML/XML 解析与转换
- **Confluence REST API**：页面读写与附件上传

## 配置要求

需要在 `config/config.json` 中配置 Confluence 连接信息：

```json
{
  "confluence": {
    "host": "files.wdcmall.com",
    "username": "your_username",
    "password": "your_password"
  }
}
```
