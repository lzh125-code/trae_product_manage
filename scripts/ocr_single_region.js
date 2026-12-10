// OCR 单个区域截图（通用工具）
// 用法: node scripts/ocr_single_region.js <imagePath> [outputJsonPath]
const Tesseract = require('tesseract.js');
const fs = require('fs');
const path = require('path');

const imagePath = process.argv[2];
const outputJsonPath = process.argv[3];

if (!imagePath || !fs.existsSync(imagePath)) {
  console.error('用法: node scripts/ocr_single_region.js <imagePath> [outputJsonPath]');
  process.exit(1);
}

async function main() {
  const stats = fs.statSync(imagePath);
  console.log(`\n=== OCR: ${path.basename(imagePath)} (${(stats.size / 1024).toFixed(1)} KB) ===`);

  const { data } = await Tesseract.recognize(imagePath, 'chi_sim+eng', {
    logger: () => {}
  });

  console.log('OCR TEXT:');
  console.log(data.text);
  console.log('--- confidence:', data.confidence);

  if (outputJsonPath) {
    const result = {
      image: path.basename(imagePath),
      confidence: data.confidence,
      text: data.text,
      words: (data.words || []).map(w => ({
        text: w.text,
        confidence: w.confidence,
        bbox: w.bbox
      }))
    };
    fs.writeFileSync(outputJsonPath, JSON.stringify(result, null, 2));
    console.log(`已保存 OCR 结果: ${outputJsonPath}`);
  }
}

main().catch(err => {
  console.error('OCR error:', err.message);
  process.exit(1);
});
