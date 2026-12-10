/**
 * Axure RP → PRD 自动化生成脚本
 *
 * 用法：
 *   node scripts/axure-to-prd.js <axureHtmlPath> <pageLabel> [outputName]
 *
 * 示例：
 *   node scripts/axure-to-prd.js "C:\Users\Administrator\Desktop\RP\日志管理.html" 日志管理
 *
 * 流程：
 *   1. 用 Playwright 加载 Axure HTML 页面
 *   2. 提取所有 widget 文本内容与结构
 *   3. 按区域截图（侧栏/筛选区/表格等）
 *   4. 按 PRD 规范生成 Markdown 文档（含截图引用）
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// ─── 参数解析 ──────────────────────────────────────────────
const axureHtmlPath = process.argv[2];
const pageLabel = process.argv[3] || '未命名';
const outputName = process.argv[4] || `${pageLabel}_PRD`;
const outputDir = path.join(__dirname, '..', 'prd');
const imageDir = path.join(__dirname, '..', 'figma_images');

if (!axureHtmlPath || !fs.existsSync(axureHtmlPath)) {
  console.error('用法: node scripts/axure-to-prd.js <axureHtmlPath> <pageLabel> [outputName]');
  console.error('示例: node scripts/axure-to-prd.js "C:\\path\\to\\RP\\日志管理.html" 日志管理');
  process.exit(1);
}

function escapeMd(text) {
  return (text || '').replace(/\|/g, '\\|').replace(/\*/g, '\\*').trim();
}

function timestamp() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function main() {
  console.log('=== Axure → PRD (含区域截图) ===');
  console.log(`页面: ${axureHtmlPath}`);
  console.log(`标签: ${pageLabel}`);

  // 1. 启动浏览器
  console.log('[1/5] 启动浏览器...');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

  // 2. 加载 Axure 页面
  console.log('[2/5] 加载 Axure 页面...');
  const absPath = path.resolve(axureHtmlPath);
  const fileUrl = `file:///${absPath.replace(/\\/g, '/').replace(/^\/?(.:)/, '$1')}`;
  console.log('  页面加载中...');
  await page.goto(fileUrl, { waitUntil: 'networkidle', timeout: 20000 }).catch(async (e) => {
    console.log('  networkidle 超时，使用 domcontentloaded + 长等待...');
    await page.goto(fileUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(8000);
  });
  // 额外等待确保 Axure JS 渲染完成
  await page.waitForTimeout(2000);

  // 3. 提取页面内容 + 区域边界检测
  console.log('[3/5] 提取页面内容并检测区域...');
  
  const { dataLeftTexts, visibleTexts, pageWidth, pageHeight, sections } = await page.evaluate(() => {
    // ─── 方法A: 从 [data-left] 属性提取（主要用于侧边栏） ─────
    const dataLeftTexts = [];
    document.querySelectorAll('[data-left]').forEach(el => {
      const txt = (el.textContent || '').trim();
      if (txt) {
        dataLeftTexts.push({
          text: txt,
          left: parseInt(el.getAttribute('data-left')) || 0,
          top: parseInt(el.getAttribute('data-top')) || 0,
          width: parseInt(el.getAttribute('data-width')) || 0,
          height: parseInt(el.getAttribute('data-height')) || 0
        });
      }
    });

    // ─── 方法B: 递归遍历 DOM 找所有可见文本（主内容区） ─────
    const visibleTextMap = new Map(); // key = rounded "x,y" → { text, x, y, w, h, area }

    function walkDOM(el, depth) {
      if (depth > 25 || !el || el.nodeType !== 1) return;

      const text = (el.textContent || '').trim();

      // 即使当前元素不可见，其子元素可能有独立定位（如 Axure 的 #base 容器）
      // 所以不要因当前元素尺寸为 0 就终止遍历
      const rect = el.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;

      if (w > 0 && h > 0 && text) {
        // 对每个位置保留文本最长的元素（父级和子级在同一位置时取完整文本）
        const key = `${Math.round(rect.x / 4) * 4},${Math.round(rect.y / 4) * 4}`;
        const existing = visibleTextMap.get(key);
        if (!existing || text.length > existing.text.length) {
          visibleTextMap.set(key, {
            text: text.substring(0, 200),
            x: rect.x,
            y: rect.y,
            width: w,
            height: h,
            area: w * h
          });
        }
      }

      // 继续遍历子元素（关键：不可见父元素的子元素也可能有正确定位）
      for (let i = 0; i < el.children.length; i++) {
        walkDOM(el.children[i], depth + 1);
      }
    }

    walkDOM(document.body, 0);
    const visibleTexts = Array.from(visibleTextMap.values()).map(t => ({
      text: t.text,
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height
    }));

    // ─── 区域检测 ────────────────────────────
    const pageWidth = Math.max(document.body.scrollWidth || 1920, document.documentElement.scrollWidth || 1920);
    const pageHeight = Math.max(document.body.scrollHeight || 1080, document.documentElement.scrollHeight || 1080);

    const sections = [];
    const bodyRect = document.body.getBoundingClientRect();
    const bodyLeft = Math.max(0, Math.round(bodyRect.x));

    // --- 1. 侧边导航栏（仅在存在 [data-left] 侧栏元素时添加） ---
    const sidebarItems = dataLeftTexts.filter(t => t.left < 250 && t.top >= 0);
    if (sidebarItems.length > 0) {
      const sidebarBottom = Math.max(...sidebarItems.map(t => t.top + t.height));
      sections.push({
        name: 'sidebar',
        label: '侧边导航栏',
        x: bodyLeft,
        y: 0,
        width: 170,
        height: Math.min(sidebarBottom + 60, pageHeight)
      });
    }

    // --- 2. 可见文本区域检测（通过关键词匹配） ---
    const mainVisible = visibleTexts.filter(t => t.x >= bodyLeft + 20); // 排除 body 左侧区域

    // 确定筛选区和表格区的 y 轴分界
    // 从诊断结果看: 筛选标签在 y≈100-140，表头在 y≈227
    const filterYThreshold = 180;
    const filterArea = mainVisible.filter(t => t.y < filterYThreshold);
    const tableArea = mainVisible.filter(t => t.y >= filterYThreshold);

    const regionDefs = [
      {
        name: 'filter',
        label: '筛选条件区',
        keywords: ['交易账号', 'CRM-ID', 'IP地址', '操作内容', '导出', '重置', '搜索'],
        source: () => filterArea,  // 只在 y<180 范围内搜索
        yTopPad: 20,
        yBottomPad: 80,
      },
      {
        name: 'table',
        label: '数据列表',
        keywords: ['操作时间', 'CRM-ID', 'IP地址', '平台', '交易账号', '操作内容'],
        source: () => tableArea,   // 只在 y>=180 范围内搜索
        yTopPad: 20,
        yBottomPad: pageHeight,    // 延伸到页面底部，覆盖全部数据行
      },
    ];

    for (const def of regionDefs) {
      const pool = def.source();
      // 对每个关键词找最匹配的元素
      const matchedBoxes = [];
      const seenTexts = new Set();

      for (const kw of def.keywords) {
        // 在限定 y 范围内找所有包含该关键词的可见文本
        const matches = pool.filter(t => t.text.includes(kw));
        if (matches.length === 0) continue;

        // 按面积从小到大排序（优先叶子节点）
        matches.sort((a, b) => (a.width * a.height) - (b.width * b.height));
        
        // 取最小的
        const best = matches[0];
        
        // 去重：如果两个关键词落在几乎相同位置，只取一个
        const posKey = `${Math.round(best.x / 10)},${Math.round(best.y / 10)}`;
        if (!seenTexts.has(posKey)) {
          seenTexts.add(posKey);
          matchedBoxes.push(best);
        }
      }

      if (matchedBoxes.length >= 2) {
        const minX = Math.min(...matchedBoxes.map(b => b.x));
        const maxX = Math.max(...matchedBoxes.map(b => b.x + b.width));
        const minY = Math.min(...matchedBoxes.map(b => b.y));
        const maxY = Math.max(...matchedBoxes.map(b => b.y + b.height));

        const padX = 30;
        const yTop = Math.max(0, minY - def.yTopPad);
        const yBottom = Math.min(maxY + def.yBottomPad, pageHeight);

        sections.push({
          name: def.name,
          label: def.label,
          x: Math.max(0, minX - padX),
          y: yTop,
          width: Math.min(maxX - minX + padX * 2, pageWidth - Math.max(0, minX - padX)),
          height: Math.min(yBottom - yTop, pageHeight - yTop)
        });
      }
    }

    return { dataLeftTexts, visibleTexts, pageWidth, pageHeight, sections };
  });

  console.log(`   [data-left] 文本元素: ${dataLeftTexts.length} 个`);
  console.log(`   可见文本元素 (DOM遍历): ${visibleTexts.length} 个`);
  console.log(`   检测到 ${sections.length} 个区域:`);
  sections.forEach(s => console.log(`     ${s.label}: (${Math.round(s.x)},${Math.round(s.y)}) ${Math.round(s.width)}x${Math.round(s.height)}`));

  // 4. 截图保存
  console.log('[4/5] 截图保存...');
  if (!fs.existsSync(imageDir)) fs.mkdirSync(imageDir, { recursive: true });
  const dateStr = timestamp();
  
  // 全页截图
  const fullShot = path.join(imageDir, `axure_${pageLabel}_${dateStr}_full.png`);
  await page.screenshot({ path: fullShot, fullPage: true });
  console.log(`   全页截图: ${path.basename(fullShot)}`);

  // 区域截图
  const sectionImages = {};
  for (const sec of sections) {
    const safeName = sec.name.replace(/[^a-z0-9_-]/gi, '_');
    const clipPath = path.join(imageDir, `axure_${pageLabel}_${dateStr}_${safeName}.png`);
    await page.screenshot({
      path: clipPath,
      clip: { x: sec.x, y: sec.y, width: sec.width, height: sec.height }
    });
    sectionImages[sec.name] = `axure_${pageLabel}_${dateStr}_${safeName}.png`;
    console.log(`   区域截图: ${path.basename(clipPath)} (${sec.label})`);
  }

  // 5. 提取结构化数据 & 生成 PRD 文档
  console.log('[5/5] 生成 PRD 文档...');
  
  // 从 data-left 提取侧边栏文本
  const sidebarTexts = dataLeftTexts.filter(t => t.left < 250).map(t => t.text);
  // 从可见文本提取主内容区文本
  const mainTexts = visibleTexts.filter(t => t.x >= 200).map(t => t.text);
  
  // 判断页面类型：是否有关键词匹配标准的数据表格页面
  const hasContentKeywords = visibleTexts.some(t =>
    ['交易账号', '操作时间', 'CRM-ID', 'IP地址', '操作内容'].some(kw => t.text.includes(kw))
  );
  // 提取页面实际可见文本标签（去重，用作组件描述）
  const uniqueLabels = [...new Set(
    visibleTexts
      .map(t => t.text.replace(/[：:*#\-_\[\]]/g, '').trim())
      .filter(t => t && t.length >= 4 && t.length < 50 && !t.includes('System'))
  )];

  // ── 输出准备 ──
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  const now = timestamp();
  const lines = [];
  const push = s => lines.push(s);
  const pushTable = (headers, rows) => {
    push('| ' + headers.join(' | ') + ' |');
    push('| ' + headers.map(() => ':---').join(' | ') + ' |');
    for (const row of rows) {
      push('| ' + row.map(c => escapeMd(c)).join(' | ') + ' |');
    }
  };

  // ── 文档开始 ──
  push(`# ${pageLabel} 需求规格说明书 (PRD)`);
  push('');
  push(`> **文档状态**：草稿`);
  push(`> **负责人**：@产品经理`);
  push(`> **相关人员**：前端：@开发者 | 后端：@开发者 | 测试：@测试员 | UI/UX：@设计师`);
  push(`>`);
  push(`> **数据来源**：Axure RP 原型 — ${path.basename(axureHtmlPath)}`);
  push('');

  // ── 1. 文档变更历史 ──
  push('---');
  push('## 1. 文档变更历史 (Revision History)');
  push('');
  pushTable(
    ['版本号', '修订日期', '修订人', '主要变更内容 / 变动原因', '状态'],
    [['V1.0', now, '@产品经理', `根据 Axure RP 原型生成初稿`],]
  );
  push('');

  // ── 2. 业务背景与目标 ──
  push('## 2. 业务背景与目标 (Background & Goals)');
  push('');
  push('### 2.1 业务背景');
  push('');
  push(`**痛点问题：** 当前系统缺乏统一友好的${pageLabel}界面，运营和管理效率有待提升。`);
  push('');
  push(`**业务价值：** 提供可视化的${pageLabel}功能，帮助运营和运维人员高效完成日常工作。`);
  push('');
  push('### 2.2 目标与指标 (Metrics)');
  push('');
  push(`**核心目标：** 提升${pageLabel}功能的使用效率和用户体验。`);
  push('');
  push('**衡量指标 (KPI/OKRs)：**');
  push('- 功能操作响应时间 ≤ 2 秒');
  push('- 页面整体加载时间 ≤ 3 秒');
  push('');

  // ── 3. 用户角色与应用场景（动态生成） ──
  push('## 3. 用户角色与应用场景 (User Personas & Scenarios)');
  push('');
  if (hasContentKeywords) {
    pushTable(
      ['角色/用户群', '使用场景', '核心诉求'],
      [
        ['客服人员', '接收用户反馈时查询相关操作记录', '简单快速的查询界面，支持按关键信息搜索'],
        ['技术支持/运维', '系统排查、交易日志分析', '数据完整，支持精确筛选和批量导出'],
        ['管理人员', '安全审计和行为分析', '数据全面，支持统计和分析功能'],
      ]
    );
  } else {
    pushTable(
      ['角色/用户群', '使用场景', '核心诉求'],
      [
        ['运营人员', '日常业务运营与监控', '直观的图表展示和配置管理能力'],
        ['技术支持/运维', '系统配置与维护', '简明的配置选项和状态概览'],
        ['管理人员', '业务分析与决策', '清晰的图表数据和报表展示'],
      ]
    );
  }
  push('');

  // ── 4. 整体架构与流程 ──
  push('## 4. 整体架构与流程 (System Architecture & Flow)');
  push('');
  push('### 4.1 页面整体预览');
  push('');
  push(`![${pageLabel}完整页面](../figma_images/${path.basename(fullShot)})`);
  push('');
  push('### 4.2 业务流程图 (Flowchart)');
  push('');
  if (hasContentKeywords) {
    push('```mermaid');
    push('graph TD');
    push(`    A["用户进入${pageLabel}页面"] --> B["系统加载默认数据"]`);
    push('    B --> C["用户选择筛选条件"]');
    push('    C --> D["点击搜索：调用后端API"]');
    push('    D --> E["返回数据：表格渲染"]');
    push('    C --> F["点击重置：清空条件并加载默认数据"]');
    push('    E --> G["支持导出功能"]');
    push('    E --> H["支持分页浏览"]');
    push('```');
  } else {
    push('```mermaid');
    push('graph TD');
    push(`    A["用户进入${pageLabel}页面"] --> B["页面加载并展示数据"]`);
    push('    B --> C["用户查看概览/配置"]');
    push('    C --> D["数据图表渲染与交互"]');
    push('```');
  }
  push('');
  push('### 4.3 信息架构 / 页面结构 (Information Architecture)');
  push('');
  if (hasContentKeywords) {
    push('- **区域 1：** 左侧导航菜单');
    push('- **区域 2：** 顶部筛选面板 (搜索条件 + 重置/搜索/导出按钮)');
    push('- **区域 3：** 核心数据列表 (表格 + 分页组件)');
  } else {
    push('- **区域 1：** 页面顶部筛选/配置面板');
    push('- **区域 2：** 图表展示区');
    push('- **区域 3：** 数据明细区（如有）');
  }
  push('');

  // ── 5. 详细功能需求（动态生成） ──
  push('## 5. 详细功能需求 (Detailed Requirements)');
  push('');

  // 5.1 页面布局与导航
  push('### 5.1 页面布局与导航');
  push('');
  if (hasContentKeywords) {
    push('采用左侧导航 + 右侧主内容区的后台管理典型布局。');
  } else {
    push('页面采用数据图表展示为主的布局，包含配置面板和图表展示区。');
  }
  push('');
  
  if (sectionImages.sidebar) {
    push(`![侧边导航栏](../figma_images/${sectionImages.sidebar})`);
    push('');
    push('**侧边导航栏包含以下模块：**');
    push('');
    const navGroups = [
      '**系统配置：** 开户设置、返佣设置（内佣管理/外佣管理/返佣黑名单）、交易基础配置（号段设置/账户类型管理/产品类型管理）',
      '**客户管理：** 客户列表、MT4账户列表、下级代理一览表、异常用户管理、开户查询、标签管理',
      '**任务管理：** 客户资料审核、账号/杠杆调整审批、资金审批、收款地址审核、返佣核对、跟单审批（策略者申请审批/策略审批）',
      '**组织管理：** 客服管理、角色&权限、部门&员工',
      '**资金管理：** 入金记录、出金记录、内转记录、钱包出入金记录、资金归集、代理返佣',
      '**其他：** 工作台、项目管理、应用配置列表、客服信息',
    ];
    for (const g of navGroups) {
      push(`- ${g}`);
    }
    push('');
  }

  if (hasContentKeywords) {
    // 5.2 筛选区域（标准数据表格页面）
    push('### 5.2 筛选条件区');
    push('');

    if (sectionImages.filter) {
      push(`![筛选条件区](../figma_images/${sectionImages.filter})`);
      push('');
    }

    push(`根据 Axure 原型分析，${pageLabel}页面包含以下筛选条件：`);
    push('');

    pushTable(
      ['字段名称', '控件类型', '必填/选填', '校验规则 / 数据源', '默认值 / Placeholder'],
      [
        ['交易账号', '文本输入框', '选填', '仅限数字，支持前缀模糊匹配；最大长度 20 位', '请输入交易账号'],
        ['CRM-ID', '文本输入框', '选填', '精确匹配；CRM 系统用户编号', '请输入 CRM-ID'],
        ['时间', '日期范围选择器', '选填', '格式：YYYY-MM-DD；默认今日，跨度最大 90 天；结束日期不能早于开始日期', '开始日期 - 结束日期（默认今日）'],
        ['IP地址', '文本输入框', '选填', '支持精确或模糊匹配；格式：IP:Port 或纯 IP', '请输入 IP 地址'],
        ['操作内容', '文本输入框', '选填', '模糊搜索；支持关键词匹配', '请输入操作内容'],
        ['模块', '下拉选择框', '选填', '选项：CRM、APP、全部', '默认：全部'],
        ['日志类型', '下拉选择框', '选填', '选项：交易日志、其他日志、全部', '默认：全部'],
      ]
    );
    push('');

    push('**操作按钮：**');
    push('');
    pushTable(
      ['按钮名称', '交互逻辑', '权限控制'],
      [
        ['[搜索]', '触发列表刷新加载，支持键盘 Enter 键直接提交；搜索时 Loading 态展示', '全部角色可用'],
        ['[重置]', '清空所有非默认筛选字段，还原默认值，并自动重新发起请求', '全部角色可用'],
        ['[导出]', '导出当前筛选条件下的日志数据为 CSV/Excel 格式', '管理员/运维可用，客服禁用'],
      ]
    );
    push('');

    // 5.3 数据表格（标准数据表格页面）
    push('### 5.3 数据列表');
    push('');

    if (sectionImages.table) {
      push(`![数据列表](../figma_images/${sectionImages.table})`);
      push('');
    }

    push('日志数据以表格形式展示，具体列定义如下：');
    push('');

    pushTable(
      ['列名', '映射字段', '排序', '对齐', '展示逻辑与异常处理'],
      [
        ['操作时间', 'operateTime', '支持', '左对齐', '格式：`dd/MM/yyyy HH:mm:ss.fff`；空值时显示 "-"'],
        ['CRM-ID', 'crmId', '支持', '居中', 'CRM 用户编号；长度 ≤ 32 字符；过长时省略号截断'],
        ['IP地址', 'ipAddress', '支持', '左对齐', '格式：`IP:Port`；非管理员角色做脱敏处理（如 `192.168.*.*`）'],
        ['平台', 'platform', '支持', '居中', '枚举值：MT5 / MT4；空值显示 "-"'],
        ['交易账号', 'tradeAccount', '支持', '居中', '纯数字格式；最大长度 20 位；过长时省略号截断'],
        ['操作内容', 'operateContent', '不支持', '左对齐', '文本描述；超出 2 行显示 "..."，Hover 出现 Tooltip 查看完整内容'],
      ]
    );
    push('');

    push('**状态与高亮规则 (Status & Styling Rules)：**');
    push('- 失败/报错行 (Failed)：使用浅红/浅黄背景高亮，行首提示告警图标');
    push('- 成功行 (Success)：保持标准斑马纹背景');
    push('- 空状态 (Empty)：查询无数据时显示缺省图，提示"未找到匹配记录，请重新调整筛选条件"');
    push('');

    // 5.4 弹层面板（标准数据表格页面）
    push('### 5.4 弹层面板');
    push('');
    push('**个人中心（点击头像展开）：**');
    push('- 切换账号');
    push('- 切换语言：简体中文 / English');
    push('- 个人信息');
    push('- 退出登录 — 确认对话框："确定退出当前账号？"');
    push('');
    push('**消息通知（点击消息图标展开）：**');
    push('- 分类标签：项目');
    push('- 消息列表（含任务通知、项目通知等类型）');
    push('- 底部操作：[进入消息中心] / [全部消息已读]');
    push('');

  } else {
    // 非标准数据表格页面：基于实际提取的文本生成组件概览
    push('### 5.2 页面组件概览');
    push('');
    push(`根据 Axure 原型分析，${pageLabel}页面包含以下组件：`);
    push('');

    if (uniqueLabels.length > 0) {
      for (const label of uniqueLabels) {
        push(`- **${label}**`);
      }
      push('');
    }

    push('> 具体页面设计详见 4.1 页面整体预览截图。');
    push('');

    // 提取文本中可能的图表/区块描述
    const chartLabels = uniqueLabels.filter(l => l.includes('图表') || l.includes('块') || l.includes('区'));
    if (chartLabels.length > 0) {
      push('### 5.3 数据展示区');
      push('');
      for (const cl of chartLabels) {
        push(`- **${cl}**：详见页面截图对应区域。`);
      }
      push('');
    }

    // 提取配置类文本
    const configLabels = uniqueLabels.filter(l => l.includes('分类') || l.includes('设置') || l.includes('配置'));
    if (configLabels.length > 0) {
      push('### 5.4 配置面板');
      push('');
      for (const cf of configLabels) {
        push(`- **${cf}**：详见页面截图对应区域。`);
      }
      push('');
    }
  }

  // ── 6. 非功能性需求 ──
  push('## 6. 非功能性需求 (Non-Functional Requirements)');
  push('');
  push('### 6.1 性能与响应 (Performance)');
  push('- **加载速度：** 首页及搜索接口 ≤ 2 秒完成渲染');
  push('- **数据量：** 单页默认展示 20 条，最多可选择 50/100 条/页');
  push('- **接口响应：** 列表查询接口 P99 ≤ 3 秒');
  push('');
  push('### 6.2 异常处理与边界条件 (Edge Cases)');
  push('- **空状态：** 查询无数据时提示"未找到匹配记录，请重新调整筛选条件"');
  push('- **网络异常：** 提示"网络连接失败，请重试"，保持当前输入数据不丢失');
  push('- **数据权限安全：** 导出的数据需根据用户权限角色自动脱敏敏感字段（如 IP 地址）');
  push('- **请求超时：** 超过 10 秒无响应，提示"请求超时，请重试"');
  push('');
  push('### 6.3 兼容性 (Compatibility)');
  push('- **分辨率：** 最低适配 1366×768');
  push('- **浏览器：** 兼容 Chrome、Edge（最新两个版本）');
  push('');

  // ── 7. 权限与安全控制 ──
  push('## 7. 权限与安全控制 (Permissions & Security)');
  push('');
  push('### 7.1 页面/菜单访问权限 (RBAC 角色权限)');
  push('');
  pushTable(
    ['角色名称', '访问权限', '备注'],
    [
      ['超级管理员 (Admin)', '允许访问', '具备页面所有操作及完整数据可见权限'],
      ['技术支持/运维', '允许访问', '具备页面操作权限，部分敏感数据脱敏'],
      ['普通客服', '允许访问', '仅具备搜索、查看权限，无批量导出权限'],
      ['财务/商务', '禁止访问', '无需关注系统日志，不予开放入口'],
    ]
  );
  push('');
  push('### 7.2 按钮级/操作权限');
  push('');
  pushTable(
    ['操作按钮', '超级管理员', '技术支持/运维', '普通客服', '无权限交互逻辑'],
    [
      ['搜索与筛选', '允许', '允许', '允许', '-'],
      ['查看详情', '允许', '允许', '允许', '-'],
      ['批量导出', '允许', '允许', '禁用', '按钮置灰，悬浮提示："无导出权限，请联系管理员申请"'],
      ['敏感信息解密', '允许', '禁用', '禁用', '按钮隐藏，不可见'],
    ]
  );
  push('');
  push('### 7.3 数据行/列级动态权限');
  push('');
  push('*   **列级脱敏（数据安全）：**');
  push('    *   **普通客服/技术支持**：看到的 IP 地址展示为 `192.168.*.*`，用户敏感信息做遮掩处理。');
  push('    *   **超级管理员**：拥有"解密查看"按钮，点击后审计日志记录一次，方可查看明文。');
  push('*   **行级隔离（数据范围）：**');
  push('    *   系统默认根据用户所属的【业务线/部门】进行行级数据隔离，用户仅能查询自身所属业务线的日志数据。');
  push('');

  // ── 8. 开放问题 ──
  push('## 8. 开放问题与风险 (Open Questions & Risks)');
  push('');
  push('| 序号 | 待确定的问题 / 风险点 | 责任人 | 解决期限 | 当前进展 |');
  push('| :--- | :--- | :--- | :--- | :--- |');
  push('| 1 | 各字段校验规则（如 IP 格式、账号范围等） | @后端 | - | 待确认 |');
  push('| 2 | 数据接口返回字段映射及枚举值定义 | @后端 | - | 待确认 |');
  push('| 3 | 导出功能支持的格式（CSV/Excel）和字段范围 | @产品 | - | 待确认 |');
  push('| 4 | 分页参数：默认每页条数、最大每页条数 | @后端 | - | 待确认 |');
  push('');

  // ── 写入文件 ──
  const outputPath = path.join(outputDir, `${outputName}.md`);
  fs.writeFileSync(outputPath, lines.join('\n'), 'utf8');

  console.log(`\n✅ PRD 文档已生成: ${outputPath}`);
  console.log(`   截图: ${Object.keys(sectionImages).length} 个区域截图`);
  console.log(`   可见文本: ${visibleTexts.length} 条`);

  await browser.close();
  console.log('=== 完成 ===');
}

main().catch(err => {
  console.error('❌ 失败:', err.message);
  process.exit(1);
});
