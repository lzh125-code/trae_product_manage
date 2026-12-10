// OCR 增强脚本（PaddleOCR 版）
// 用法: node scripts/ocr_upscale.js <imagePath> [outputJsonPath] [scale]
//
// 历史背景：原版本使用 tesseract.js + sharp 放大 2-4x 后识别，小图置信度仅 60-70%。
// 升级为 PaddleOCR 后，中文识别率提升至 97%+，无需再放大预处理。
// 为保持调用方兼容，本脚本作为 ocr_paddle.js 的薄包装：
//   - scale 参数仍接受，但不再实际放大（仅打印提示）
//   - 输出 JSON 格式与原版完全一致：{ image, confidence, text, words: [{text, confidence, bbox}] }

const fs = require('fs');
const path = require('path');
const { runPaddleOCR } = require('./ocr_paddle');

const imagePath = process.argv[2];
const outputJsonPath = process.argv[3];
const scale = parseFloat(process.argv[4]) || 3;

if (!imagePath || !fs.existsSync(imagePath)) {
  console.error('用法: node scripts/ocr_upscale.js <imagePath> [outputJsonPath] [scale]');
  process.exit(1);
}

async function main() {
  const stats = fs.statSync(imagePath);
  console.log(`\n=== OCR(PaddleOCR): ${path.basename(imagePath)} (${(stats.size / 1024).toFixed(1)} KB) ===`);
  if (scale !== 1) {
    console.log(`(scale=${scale} 参数已忽略 — PaddleOCR 无需放大预处理)`);
  }

  // 直接调用 PaddleOCR（坐标即原图坐标，无需除以 scale 映射）
  const result = runPaddleOCR([imagePath], outputJsonPath, false);

  console.log('OCR TEXT:');
  console.log(result.text);
  console.log(`--- confidence: ${result.confidence}, words: ${result.words.length}`);

  if (outputJsonPath) {
    // runPaddleOCR 内部已通过 Python 写入 --output 文件；这里做兜底保证
    if (!fs.existsSync(outputJsonPath)) {
      fs.writeFileSync(outputJsonPath, JSON.stringify(result, null, 2));
    }
    console.log(`已保存 OCR 结果: ${outputJsonPath}`);
  }
}

main().catch(err => {
  console.error('OCR error:', err.message);
  process.exit(1);
});
