---
name: "confluence-feature-desc"
description: "审查并清空 Confluence 功能点列表表格「功能描述」列中与功能不匹配的内容，依据菜单/权限值/同模块描述/需求链接生成粗略描述并写回。Invoke when user asks to 审查/清空/补充/生成功能描述 for a Confluence feature table."
---

# Confluence 功能描述审查与生成

对 Confluence 功能点列表表格中的「功能描述」列进行审查：清空明显不匹配的描述，再依据菜单路径、功能权限值、同模块其他描述、需求链接文档生成粗略描述并写回 Confluence。

## 何时调用

- 用户指出「功能描述和功能列表不匹配，全面看一下，把明显不对的清空」
- 用户要求「根据菜单和权限值，结合本模块其他功能，粗略描述下功能」
- 用户要求「还有几个被清空的，看看能不能补充说明」
- 需要在 Confluence 功能点表格上批量维护「功能描述」列

## 完整流程（4 步）

```
step1 抓取页面   -> scripts/fetch_page.js <pageId>           (存 page_<pageId>.json)
step2 解析行     -> scripts/parse_rows.js <pageId>           (rowspan 感知，输出 rows_<pageId>.json)
step3 审查清空   -> scripts/clear_desc.js <pageId> [--apply] (按 clear 清单清空 desc)
step4 生成写入   -> scripts/fill_desc.js <pageId> [--apply]  (按生成描述写入 desc)
```

### 表格结构（硬编码 9 列）

```
l1 | l2 | l3 | l4 | l5 | perm(功能权限值) | desc(功能描述) | owner(负责人) | link(需求链接)
 0    1    2    3    4         5                 6                7              8
```

**rowspan 合并**：一级菜单列（l1）常带 rowspan 覆盖整组行；二级/三级同理。解析时必须用 `occupied[]` 数组记录每列剩余占用行数，跳过被覆盖的列，否则 desc/owner 列会错位。

## step1 抓取页面

```js
GET /rest/api/content/{id}?expand=body.storage,version   (Basic Auth)
```
存为 `page_<pageId>.json`（含 body.storage.value 与 version.number）。提交前永远基于**最新线上版本**重新抓取，不要用本地旧快照（用户/他人可能已删行改表，行号会偏移！）。

## step2 解析行（rowspan 感知）

`scripts/parse_rows.js` 输出 `rows_<pageId>.json`，每行字段：`{i, l1-l5, perm, desc, owner, link, rs, ncell}`。

要点：
- 逐 td 顺序扫描，`occupied[col]` 记录该列还需被覆盖的行数（rowspan-1）；解析到该列时若 `occupied>0` 则跳过（该单元格被上方合并，本行不重复出现）
- colspan 同样跳列
- `i` 为行号（跳过表头行，从 1 开始）
- 菜单路径用「本行非空才覆盖」的继承逻辑，输出每行的完整 l1-l5 路径

## step3 审查清空

`scripts/clear_desc.js` 按 `clear_desc_list_<pageId>.json`（`[{i, reason}]`）清空：将对应行 desc td 内容替换为全角空格 `　`（保持 td 结构与行内其他列不动）。

### 清空判定规则（本经验核心）

1. **用户明确指出的行**（如「BI看板-数据概览 不可能是数据范围切换」）
2. **跨模块污染**：desc 描述的是其他模块功能（如「客服群发」挂「上传图片/文件选择器」、「ID审核」挂「入金订单审核」、「常用语」挂「显示用户历史聊天记录」）。判据：desc 内容与权限名所属模块明显无关
3. **动作权限值行挂搜索/UI描述**：权限值本身是动作（新增/编辑/删除/导出…），desc 却是「重置搜索条件」「展开更多筛选项」等 UI 描述
4. **纯 UI 噪音**：desc 仅含「重置*」「展开/收起筛选项」等
5. **描述错位**：整段 desc 明显是另一行的内容

**反向修正（剔误判）**：desc 含本行自身功能内容的不清空（如「新增返佣订单-输入订单号查询」、「封存用户列表-检索用户数据」、「编辑-产品类型支持多选配置」）。首轮清单必须人工复核一遍，剔除这类误判、补漏判行。

## step4 生成描述并写入

### 生成依据（按优先级）

1. 菜单路径（l1-l3 真实模块）+ 权限值（perm）
2. 同模块（l1+l2+l3 聚合）其他**未清空**行的描述作为参考
3. **需求链接文档**：link 列有值时，读 `page_<pageId>.json` 正文（strip 标签后取要点）结合补充（如「删除风控账号」→「删除后自动结束该风控名下所有跟随并关闭已开仓订单」来自 30906 需求文档）
4. 业务背景常识

### 生成原则

- **粗略**：一句话概括，**不写具体字段细节**（猜测功能不要写太具体）
- **没把握就留空**（desc 为空串）
- 同模块增删改查类权限描述风格统一（如「删除X，弹出二次确认」「编辑X内容，修改后保存生效」）
- 只补 desc 空白的行；已有合理描述的行不动

## 写入校验（提交前必须全通过）

1. **rowspan 感知**重新定位 desc td（用解析脚本的结果，勿按裸 td 索引）
2. 目标行 strip 后 desc == 期望值；缺失 desc td 的行报错
3. 非目标行内容逐 td 对比**无任何变动**（防误伤）
4. **lxml 严格校验**：`python -c "import lxml.etree as e; e.fromstring(b'<root>'+open(preview,'rb').read()+b'</root>', e.XMLParser(recover=False))"`，可提前发现 `&` 未转义等 XML 错误（描述/链接文本需 `escXml()`：`& → &amp;` 等）
5. 整表重建时开标签直接复用 match 到的 `<table...>` 原串，勿用 `slice` 截取（会生成 `<tablee>` 导致 400）
6. PUT 提交：`version.number + 1`，成功后再 GET 保存新快照

## 踩过的坑（重要）

1. **行号偏移**：页面 v14→v18 期间用户删除了若干行，旧行号全部失效。**每次操作都基于最新线上版本重新抓取 + 重新解析定位行号**，不要复用旧快照的行号
2. **PowerShell 转义**：`node -e "...\d+..."` 内联正则会被 PowerShell 破坏（`\d+` 报「无法识别 cmdlet」）。**所有解析/写入逻辑写成 .js 脚本文件执行**，控制台中文输出乱码时用 `Out-File -Encoding utf8` 再读文件
3. **清空用全角空格占位**：直接删 td 内容或删 td 会破坏表格结构；用 `　` 占位保持行/列对齐
4. **列位置确认**：先让用户确认「功能权限值/功能描述/负责人」列位置正确，再大规模操作；用 rowspan 感知解析验证 row1（perm=数据概览/desc=描述/owner=负责人）而非裸索引
5. **勿基于旧 rowspan 残留重建**：若之前提交过 rowspan 链接，重新细粒度化/重建必须基于原始无链接版本快照，否则旧 rowspan 破坏「每行最后 td=需求链接列」假设
6. **需求链接文档抓取**：结合 link 补充描述时，从已抓取的 `page_<pageId>.json`（skill 目录或 _pack_temp）读正文，strip 标签取前 2000 字符即可

## 配置与依赖

- `config/config.json`：`{"confluence":{"host":"...","username":"...","password":"..."}}`
- Node.js 16+、Python 3.8+（lxml）
- 提交间隔建议 500ms + 失败指数退避
