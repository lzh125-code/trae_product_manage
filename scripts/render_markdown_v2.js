// render_markdown_v2.js - 重新渲染HTML，将图片路径改为Confluence附件URL
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');

// Load config
const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
const { host } = config.confluence;

// pageId 从命令行参数传入：node render_markdown_v2.js <pageId> [prdFileName]
const pageId = process.argv[2];
const prdFileName = process.argv[3] || '1401交易_图表_PRD.md';
if (!pageId) {
  console.error('用法: node render_markdown_v2.js <pageId> [prdFileName]');
  console.error('示例: node render_markdown_v2.js 93931037 编辑工单类型_PRD.md');
  process.exit(1);
}

marked.setOptions({
  gfm: true, breaks: false, pedantic: false, smartLists: true, smartypants: false,
});

const md = fs.readFileSync(path.join(__dirname, '..', 'prd', prdFileName), 'utf8');

// Step 1: Replace Mermaid code blocks with image references (for Confluence compatibility)
// Confluence Server doesn't support Mermaid syntax, so we use the pre-rendered PNG
const outputFileName = process.argv[4] || '';
let mermaidReplacedMd = md;
if (outputFileName) {
  const flowchartUrl = `../figma_images/${outputFileName}`;
  console.log(`Replacing Mermaid code blocks with image: ${flowchartUrl}`);
  mermaidReplacedMd = mermaidReplacedMd.replace(
    /```mermaid\n[\s\S]*?```/g,
    `![业务流程图](${flowchartUrl})`
  );
}

// Step 2: Parse Markdown to HTML
let html = marked.parse(mermaidReplacedMd);

// Replace local image paths with Confluence attachment URLs
// Handle both ./figma_images/ (same level) and ../figma_images/ (prd subdirectory)
const baseUrl = `http://${host}/download/attachments/${pageId}`;
html = html.replace(/\.\.\/figma_images\//g, baseUrl + '/');
html = html.replace(/\.\/figma_images\//g, baseUrl + '/');

// Add responsive width control to all images
// Without this, high-resolution images render at full native size in Confluence
html = html.replace(/<img /g, '<img style="max-width:85%;height:auto" ');

const fullHtml = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>1401交易-图表 PRD</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;line-height:1.6;color:#333;max-width:1200px;margin:0 auto;padding:20px}
h1{color:#2c3e50;border-bottom:2px solid #3498db;padding-bottom:10px}
h2{color:#34495e;border-bottom:1px solid #bdc3c7;padding-bottom:8px;margin-top:30px}
h3{color:#7f8c8d;margin-top:25px}
h4{color:#95a5a6;margin-top:20px}
table{border-collapse:collapse;width:100%;margin:15px 0}
th,td{border:1px solid #ddd;padding:10px;text-align:left}
th{background-color:#f8f9fa;font-weight:600}
tr:nth-child(even){background-color:#f8f9fa}
code{background-color:#f4f4f4;padding:2px 6px;border-radius:3px;font-family:"Courier New",Courier,monospace}
pre{background-color:#f4f4f4;padding:15px;border-radius:5px;overflow-x:auto}
pre code{background-color:transparent;padding:0}
blockquote{border-left:4px solid #3498db;margin:15px 0;padding:10px 20px;background-color:#f8f9fa}
ul,ol{margin:10px 0;padding-left:30px}
li{margin:5px 0}
a{color:#3498db;text-decoration:none}
a:hover{text-decoration:underline}
hr{border:none;border-top:1px solid #e0e0e0;margin:30px 0}
img{max-width:85%;height:auto}
</style></head><body>${html}</body></html>`;

const outputPath = path.join(__dirname, '..', 'prd_preview_v2.html');
fs.writeFileSync(outputPath, fullHtml, 'utf8');
console.log('prd_preview_v2.html generated with correct image URLs');
console.log('Images mapped:');
const imageFiles = fs.readdirSync(path.join(__dirname, '..', 'figma_images'));
imageFiles.filter(f => f.endsWith('.png') || f.endsWith('.svg')).forEach(f => {
  console.log(`  ${baseUrl}/${f}`);
});
