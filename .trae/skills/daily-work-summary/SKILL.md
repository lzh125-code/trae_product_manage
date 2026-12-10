---
name: daily-work-summary
description: 汇总本人当天在 Teams、Jira 和 Confluence 的回复、评论与字段更新，生成可追溯的本地 Markdown 日报，支持正式归纳和简洁口语两种风格。用户说“总结今天的工作”“生成今日日报”“汇总昨天或指定日期的工作”“换成口语版/正式版”时使用。Do not use for sending reports or modifying source systems.
---

# Daily Work Summary

采集本人活动并生成“日报草稿 + 来源明细 + 覆盖说明”。全程只读：不得发送 Teams 消息、评论或修改 Jira/Confluence，不得自动提交日报。

## 配置与日期

- 项目根目录为包含 `config/daily-summary.json` 的目录；Atlassian 凭据从 `config/config.json` 读取，不得打印密码。
- 默认日期为今天，范围是 Asia/Shanghai 当天 00:00 至当前时刻；`yesterday` 或历史 `YYYY-MM-DD` 为完整自然日。
- 将用户说的“今天、昨天、上周五”等解析成 `today`、`yesterday` 或具体日期。存在歧义时先询问。
- `teams.groupMode=all-visible` 时，每次自动枚举当前 Teams 账号左侧可见会话，不沿用其他人的会话名单；`configured` 时只采集 `teams.groups` 中列出的会话。
- `teams.myDisplayName` 通常留空，优先通过“(你)”自我会话和本人消息标记识别当前账号；只有自动识别失败时才填写当前账号的准确显示名。更换账号时不得沿用他人的显示名。
- `teams.groups` 仅用于 `configured` 模式，是要采集的会话或频道名称清单；`scrollRounds` 默认 3，表示每个会话向上加载 2–3 次，不表示完整历史。

## 执行步骤

以下命令均在项目根目录执行，PowerShell 中使用 `;` 分隔命令，不要使用 `&&`。

1. 采集 Jira/Confluence：

```powershell
node ".trae/skills/daily-work-summary/scripts/collect-atlassian.js" --date <today|yesterday|YYYY-MM-DD>
```

2. 采集 Teams：

```powershell
node ".trae/skills/daily-work-summary/scripts/collect-teams.js" --date <today|yesterday|YYYY-MM-DD>
```

3. 生成报告：

```powershell
node ".trae/skills/daily-work-summary/scripts/build-report.js" --date <YYYY-MM-DD>
```

Atlassian 与 Teams 采集互不依赖时可以并行。第三个命令必须等采集结束，并使用前两个结果中实际的 `date`；若传入的是相对日期，不要直接把 `today` 当作输出文件名中的日期。

## Teams 登录与群组

- Chrome 必须通过根目录 `start-teams-dev.bat` 启动，并保留 `--remote-debugging-port=9222` 和独立用户目录。不要接管用户日常 Chrome，也不要重复启动多个调试实例。
- 若返回 `TEAMS_LOGIN_REQUIRED`，请用户在该调试 Chrome 窗口手动完成登录和验证，然后重跑采集。不要代填账号密码、绕过验证或反复重启 Chrome。
- 不要跨账号复制 `myDisplayName` 或会话清单。使用 `all-visible` 时，以当次枚举结果为准；若出现 `GROUP_LIST_INCOMPLETE`、`NO_GROUPS_DISCOVERED` 或 `GROUP_DISCOVERY_FAILED`，必须标记 partial/failed，不能声称覆盖全部聊天。
- 使用 `configured` 且 `teams.groups` 为空时，先列出当前账号可见会话：

```powershell
node ".trae/skills/daily-work-summary/scripts/collect-teams.js" --list-groups
```

让用户选择需要纳入的群组/频道，把准确名称写入 `config/daily-summary.json` 后再采集。也可以将 `groupMode` 改为 `all-visible`，采集当次发现的全部会话。不要在未配置时把所有聊天都算作已覆盖。

- 逐个在左侧列表查找目标会话。仅当专用时间元素中的最后消息时间可可靠解析，且最后活动日期早于目标日期时，才可不打开该会话，记录 `skippedByLastActivity` 和解析出的 `lastActivityDay`。最后活动在目标日期当天或之后、时间无法解析、存在歧义时，仍须打开会话，核对标题后向上滚动 2–3 次，再复制或读取当前已加载内容。
- 只保留 `myDisplayName` 或已识别的当前账号本人发送的消息；他人消息只能作为理解上下文。写入证据文件的 `activities` 必须已经按目标时间范围过滤，其他日期的消息只用于滚动和覆盖判断，不得作为日报事项或交给日报分析。
- 找不到会话、标题不匹配、复制失败、消息时间无法识别或当天内容未完全加载时，必须写入对应会话的 warning，并标记 `partial` 或 `failed`。不得声称已统计全部消息。依据可靠的列表最后消息时间跳过的会话不算漏采，不添加身份未确认警告。

## 报告校验与回复

- 默认输出 `daily_reports/YYYY-MM-DD.md`，结构化证据保存在 `_pack_temp/daily_summary/`。
- 读取生成的 Markdown 和采集 JSON，核对日期、本人身份、项目归属、链接和覆盖状态。
- 必须将“日报草稿”按需求或主题合并，过滤寒暄、情绪表达和重复原文；保留“来源明细”和“数据覆盖与限制”供追溯。只能使用证据中的事实。评论、状态或字段变更不能证明事项已经完成；不得虚构“已完成”“明日计划”或“风险”。
- 若任一来源不是 `complete`，回复中必须明确说明缺失范围，并区分“没有采集到”与“确认没有活动”。
- 最终向用户展示可复制的日报草稿，并附上报告文件链接。不要自动发送到 Teams、Jira、Confluence 或其他系统。

## 日报风格与触发指令

用户直接使用自然语言即可触发，不需要记忆脚本命令。日期规则仍按“配置与日期”解析。

| 用户说法 | 输出风格 |
| --- | --- |
| `总结今天的工作`、`生成今日日报`、`总结昨天的工作`、`汇总 2026-12-04 的工作` | 未指定风格时默认输出 `both`，即两种风格都给 |
| `正式版`、`风格一`、`正式归纳版`、`只要正式版` | `formal`，只输出正式归纳版 |
| `口语版`、`简洁版`、`自然一点`、`少点 AI 味`、`风格二` | `casual`，只输出简洁口语版 |
| `两种风格`、`两个版本`、`都要`、`对比一下` | `both`，输出两个版本 |
| `换成口语版`、`改成正式版`、`少点 AI 味`（针对刚生成的日报） | 复用当前报告和证据改写，不重新采集；用户明确要求更新到最新数据时除外 |

### 风格一：formal（正式归纳版）

- 使用编号列表，每项以 `**<主题>**：` 开头，再按项目、工单或需求合并事实。
- 表达简洁、专业、动作导向，准确使用“回复、确认、评论、更新、推进、跟进、协调”等动词，但不要堆叠空泛的管理词汇。
- 保留关键人物、工单编号、当前状态、待确认事项和依赖关系；不得把沟通中的方案写成已经落地的结果。

### 风格二：casual（简洁口语版）

- 使用编号列表或短段落，不加粗主题标签，不使用统一的“主题＋冒号”句式。
- 用自然的职场口语说明“做了什么、进展到哪、还在等什么”，例如“建好、提醒、说了、对了一下、还在确认、先看看、更新后说一声”。
- 尽量少用或避免“推进、同步、闭环、赋能、抓手、落地”等抽象词，避免每项长度和句式完全相同；可以合并关联紧密的小事。
- 口语化不等于加入寒暄、吐槽、情绪或未经证实的判断。关键人物、工单编号、状态和不确定性仍须保留，事实口径与正式版一致。

### 写入报告

- `both`：在 `## 日报草稿` 下分别使用 `### 风格一：正式归纳版` 和 `### 风格二：简洁口语版`。
- `formal`：只保留 `### 正式归纳版`；`casual`：只保留 `### 简洁口语版`。
- 无论选择哪种风格，都不得删除或改写“来源明细”和“数据覆盖与限制”。回复用户时使用可直接复制的纯文本代码块；`both` 时分两个代码块展示，并附上报告链接。
