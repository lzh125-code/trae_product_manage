/**
 * render_mermaid.js
 *
 * 功能：从 PRD Markdown 文件中提取 Mermaid 代码块，通过 mermaid.ink 在线服务
 *       渲染为 PNG 图片，保存到 figma_images/ 目录。
 *
 * 解决：Confluence Server 不支持 Mermaid 语法，需要将流程图转为图片后以附件形式引用。
 *
 * 用法：node ./scripts/render_mermaid.js
 * 输出：./figma_images/flowchart.png
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

// 支持命令行参数指定 PRD 文件和输出文件名
// 用法: node render_mermaid.js [prdFileName] [outputFileName]
// 示例: node render_mermaid.js 编辑工单类型_PRD.md flowchart_编辑工单类型.png
const prdFileName = process.argv[2] || '1401交易_图表_PRD.md';
const outputFileName = process.argv[3] || 'flowchart.png';
const PRD_FILE = path.join(__dirname, '..', 'prd', prdFileName);
const OUTPUT_DIR = path.join(__dirname, '..', 'figma_images');
const OUTPUT_FILE = path.join(OUTPUT_DIR, outputFileName);

// 从 Markdown 中提取第一个 Mermaid 代码块
function extractMermaidCode(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const match = content.match(/```mermaid\n([\s\S]*?)```/);
  if (!match) {
    throw new Error('No mermaid code block found in PRD');
  }
  return match[1].trim();
}

// 使用 quickchart.io 在线服务渲染 (替代 mermaid.ink)
// API: https://quickchart.io/mermaid?mermaid={url-encoded mermaid code}
function renderMermaidViaApi(mermaidCode) {
  return new Promise((resolve, reject) => {
    const url = `https://quickchart.io/mermaid?mermaid=${encodeURIComponent(mermaidCode)}`;

    console.log('Rendering via quickchart.io...');

    https.get(url, (res) => {
      // Follow redirect
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const redirectUrl = res.headers.location;
        console.log(`Redirected...`);
        https.get(redirectUrl, (res2) => {
          if (res2.statusCode !== 200) {
            reject(new Error(`Render failed, HTTP ${res2.statusCode}`));
            return;
          }
          const chunks = [];
          res2.on('data', chunk => chunks.push(chunk));
          res2.on('end', () => resolve(Buffer.concat(chunks)));
        }).on('error', reject);
        return;
      }
      if (res.statusCode !== 200) {
        reject(new Error(`Render failed, HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

// Playwright 本地渲染方案（在线服务不可用时作为备用）
async function renderMermaidLocally(mermaidCode) {
  const { chromium } = require('playwright');
  
  const htmlContent = `<!DOCTYPE html>
<html><head><script src="https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js"></script></head>
<body><pre class="mermaid" style="font-family:sans-serif">${mermaidCode.replace(/</g, '&lt;')}</pre>
<script>mermaid.initialize({startOnLoad:true})</script></body></html>`;
  
  const tmpFile = path.join(__dirname, '..', 'figma_images', '_temp_mermaid.html');
  fs.writeFileSync(tmpFile, htmlContent);
  
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('file:///' + tmpFile.replace(/\\/g, '/'), { waitUntil: 'networkidle', timeout: 15000 }).catch(async () => {
    await page.goto('file:///' + tmpFile.replace(/\\/g, '/'), { waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
  });
  await page.waitForTimeout(3000);
  
  const svgEl = await page.$('.mermaid');
  if (!svgEl) {
    await browser.close();
    fs.unlinkSync(tmpFile);
    throw new Error('Mermaid rendering failed in browser');
  }
  
  await svgEl.screenshot({ path: OUTPUT_FILE });
  await browser.close();
  fs.unlinkSync(tmpFile);
  console.log('Rendered locally via Playwright');
}

async function main() {
  try {
    // Ensure output directory exists
    if (!fs.existsSync(OUTPUT_DIR)) {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    }

    // Step 1: Extract mermaid code from PRD
    console.log('Extracting Mermaid code from PRD...');
    const mermaidCode = extractMermaidCode(PRD_FILE);
    console.log(`Found Mermaid flowchart (${mermaidCode.length} chars):`);
    console.log('─'.repeat(50));
    console.log(mermaidCode);
    console.log('─'.repeat(50));

    // Step 2: Render to PNG via API (try online first, fallback to local)
    console.log('\nRendering flowchart to PNG...');
    
    let imageBuffer;
    try {
      imageBuffer = await renderMermaidViaApi(mermaidCode);
    } catch (apiError) {
      console.log(`  Online render failed: ${apiError.message}`);
      console.log('  Trying local Playwright render...');
      await renderMermaidLocally(mermaidCode);
      imageBuffer = fs.readFileSync(OUTPUT_FILE);
    }
    console.log(`Received image: ${imageBuffer.length} bytes`);

    // Step 3: Save to file
    fs.writeFileSync(OUTPUT_FILE, imageBuffer);
    console.log(`\n✓ Flowchart saved to: ${OUTPUT_FILE}`);

    // Verify file
    const stats = fs.statSync(OUTPUT_FILE);
    console.log(`  Size: ${(stats.size / 1024).toFixed(1)} KB`);

  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

main();
