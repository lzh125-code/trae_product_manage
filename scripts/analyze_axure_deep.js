/**
 * 深度分析 Axure 页面：提取 widget 数据、图片引用、交互逻辑
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const htmlPath = process.argv[2];
if (!htmlPath) { console.error('用法: ... <htmlPath>'); process.exit(1); }

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

  await page.goto(`file:///${path.resolve(htmlPath).replace(/\\/g,'/').replace(/^\/?(.:)/,'$1')}`, {
    waitUntil: 'networkidle', timeout: 20000
  }).catch(async () => {
    await page.goto(`file:///${path.resolve(htmlPath).replace(/\\/g,'/').replace(/^\/?(.:)/,'$1')}`, {
      waitUntil: 'domcontentloaded', timeout: 15000
    }).catch(() => {});
    await page.waitForTimeout(8000);
  });
  await page.waitForTimeout(2000);

  const result = await page.evaluate(() => {
    const r = {};

    // 1. 提取所有 Axure widget 信息（如果通过 window 对象暴露）
    r.axureData = null;
    if (window.$axure) {
      try {
        r.axureVersion = true;
      } catch(e) {}
    }

    // 2. 查找所有图片及其 alt/text
    r.images = Array.from(document.querySelectorAll('img, [style*="background-image"]')).slice(0, 20).map(img => {
      const rect = img.getBoundingClientRect();
      const bg = window.getComputedStyle(img).backgroundImage;
      return {
        tag: img.tagName,
        src: (img.src || bg || '').substring(0, 120),
        alt: img.alt || '',
        rect: `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
        visible: rect.width > 0 && rect.height > 0,
        parentCls: (img.parentElement?.className || '').substring(0, 40),
      };
    });

    // 3. 用 XPath 提取所有可见文本节点（更精确）
    const textNodes = [];
    const iter = document.createNodeIterator(document.body, NodeFilter.SHOW_TEXT, null, false);
    let node;
    while (node = iter.nextNode()) {
      const text = (node.textContent || '').trim();
      if (!text || text.length < 2) continue;
      const parent = node.parentElement;
      const rect = parent.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const parentClass = (parent.className || '');
      // 跳过脚本和样式内容
      if (['SCRIPT', 'STYLE'].includes(parent.tagName)) continue;
      textNodes.push({
        text: text.substring(0, 100),
        tag: parent.tagName,
        cls: parentClass.substring(0, 50),
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.width),
        h: Math.round(rect.height),
      });
    }

    // 去重文本节点 - 同位置取最完整文本
    const textMap = new Map();
    for (const t of textNodes) {
      const key = `${Math.round(t.x/3)},${Math.round(t.y/3)}`;
      if (!textMap.has(key) || t.text.length > textMap.get(key).text.length) {
        textMap.set(key, t);
      }
    }
    r.textNodes = Array.from(textMap.values()).sort((a,b) => a.y - b.y || a.x - b.x);

    // 4. 查找 ax_default 类名的所有元素
    r.widgets = Array.from(document.querySelectorAll('[class*="ax_default"]')).map(el => {
      const rect = el.getBoundingClientRect();
      const txt = (el.textContent || '').trim().substring(0, 80);
      return {
        cls: (el.className || '').substring(0, 60),
        id: el.id || '',
        rect: `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
        text: txt,
        children: el.children.length,
      };
    }).filter(w => {
      const parts = w.rect.split(' ');
      const dims = parts[1]?.split('x');
      const w_val = parseInt(dims?.[0]);
      const h_val = parseInt(dims?.[1]);
      return w_val > 0 && h_val > 0;
    }).sort((a,b) => {
      const aY = parseInt(a.rect.split(' ')[0].split(',')[1]);
      const bY = parseInt(b.rect.split(' ')[0].split(',')[1]);
      return aY - bY;
    });

    // 5. 提取 Axure widget 数据（从 window.getActivePage 或类似 API）
    r.pageData = null;
    if (typeof $axure !== 'undefined' && $axure.pageData) {
      r.pageData = JSON.stringify($axure.pageData).substring(0, 5000);
    }

    // 6. 检查页面加载的 JS 文件
    r.scripts = Array.from(document.scripts).map(s => s.src).filter(s => s).map(s => s.split('/').pop());

    // 7. 查找所有 ax_default 的 widget 数据属性
    r.allDivs = Array.from(document.querySelectorAll('#base > div, #base div[style*="position"]')).map(d => {
      const rect = d.getBoundingClientRect();
      const style = d.getAttribute('style') || '';
      return {
        id: d.id || '',
        cls: (d.className || '').substring(0, 50),
        style: style.substring(0, 200),
        rect: `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
        text: (d.textContent || '').trim().substring(0, 60),
        children: d.children.length,
      };
    }).filter(d => {
      const parts = d.rect.split(' ');
      const dims = parts[1]?.split('x');
      return parseInt(dims?.[0]) > 0 && parseInt(dims?.[1]) > 0;
    });

    return r;
  });

  console.log('\n=== Axure 数据 ===');
  console.log('$axure 可用:', !!result.axureData);
  console.log('加载的脚本:', result.scripts.join(', '));

  console.log('\n=== 图片引用 (' + result.images.length + ' 个) ===');
  result.images.forEach(img => console.log(`  [${img.tag}] rect=${img.rect} alt="${img.alt}" src="${img.src}"`));

  console.log('\n=== 文本节点 (去重后 ' + result.textNodes.length + ') ===');
  result.textNodes.forEach(t => console.log(`  "${t.text}" <${t.tag}.${t.cls}> @(${t.x},${t.y}) ${t.w}x${t.h}`));

  console.log('\n=== Widgets (ax_default, ' + result.widgets.length + ') ===');
  result.widgets.forEach(w => console.log(`  [${w.cls}] rect=${w.rect} "${w.text}"`));

  console.log('\n=== #base 下定位 DIV (' + result.allDivs.length + ') ===');
  result.allDivs.slice(0, 60).forEach(d => console.log(`  id="${d.id}" cls="${d.cls}" rect=${d.rect} text="${d.text}" children=${d.children}`));

  await browser.close();
})();
