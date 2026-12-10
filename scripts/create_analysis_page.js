const fs = require('fs');
const html = `<!DOCTYPE html>
<html><head><meta charset='UTF-8'><title>PRD 截图分析</title>
<style>
body{background:#1a1a2e;color:#eee;font-family:sans-serif;padding:20px}
h1{color:#e94560;text-align:center}
h2{color:#4fc3f7;margin-top:40px;border-bottom:1px solid #333;padding-bottom:8px}
img{max-width:100%;border:2px solid #444;margin:10px 0;display:block}
.section{margin-bottom:30px;background:#16213e;padding:20px;border-radius:8px;text-align:center}
.info{color:#aaa;font-size:13px;margin-top:5px}
</style></head><body>
<h1>PRD 截图分析 - 1401交易-图表</h1>
<div class='section'>
<h2>全页截图 (1675x903)</h2>
<img src='http://localhost:8899/axure_1401%E4%BA%A4%E6%98%93-%E5%9B%BE%E8%A1%A8_2026-07-29_full.png' />
<div class='info'>全页面布局一览</div>
</div>
<div class='section'>
<h2>图表块1 (1437x487)</h2>
<img src='http://localhost:8899/axure_1401%E4%BA%A4%E6%98%93-%E5%9B%BE%E8%A1%A8_chart1.png' />
<div class='info'>y=860 第一块图表/配置区</div>
</div>
<div class='section'>
<h2>图表块2 (1443x491)</h2>
<img src='http://localhost:8899/axure_1401%E4%BA%A4%E6%98%93-%E5%9B%BE%E8%A1%A8_chart2.png' />
<div class='info'>y=1361 第二块图表/配置区</div>
</div>
<div class='section'>
<h2>图表块3 (1446x581)</h2>
<img src='http://localhost:8899/axure_1401%E4%BA%A4%E6%98%93-%E5%9B%BE%E8%A1%A8_chart3.png' />
<div class='info'>y=1862 第三块图表/配置区（高度最大）</div>
</div>
</body></html>`;
fs.writeFileSync('prd_screenshots.html', html);
console.log('Created prd_screenshots.html');
