/**
 * 对红框裁切区域进行 OCR 识别
 *
 * 用法：
 *   node scripts/ocr_regions.js <regionsJsonPath>
 *
 * 示例：
 *   node scripts/ocr_regions.js "figma_images/编辑工单类型_regions.json"
 */

const Tesseract = require('tesseract.js');
const fs = require('fs');
const path = require('path');

const regionsJsonPath = process.argv[2];

if (!regionsJsonPath || !fs.existsSync(regionsJsonPath)) {
  console.error('用法: node scripts/ocr_regions.js <regionsJsonPath>');
  process.exit(1);
}

async function ocrRegion(imagePath) {
  console.log(`\n  识别中: ${path.basename(imagePath)}`);
  try {
    const { data } = await Tesseract.recognize(imagePath, 'chi_sim+eng', {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          process.stdout.write(`\r    进度: ${Math.round(m.progress * 100)}%`);
        }
      }
    });
    console.log('');
    return {
      text: data.text,
      confidence: data.confidence,
      words: data.words ? data.words.map(w => ({ text: w.text, confidence: w.confidence })) : []
    };
  } catch (err) {
    console.error(`    OCR 错误: ${err.message}`);
    return { text: '', confidence: 0, words: [] };
  }
}

async function main() {
  console.log('=== 区域 OCR 识别 ===');
  
  const regionsInfo = JSON.parse(fs.readFileSync(regionsJsonPath, 'utf-8'));
  const imageDir = path.dirname(regionsJsonPath);
  
  const ocrResults = [];
  
  for (const region of regionsInfo.regions) {
    const imagePath = path.join(imageDir, region.file);
    console.log(`\n--- 区域 ${region.id} ---`);
    
    const result = await ocrRegion(imagePath);
    
    ocrResults.push({
      regionId: region.id,
      regionName: region.name,
      file: region.file,
      bbox: region.bbox,
      crop: region.crop,
      ocrText: result.text,
      ocrConfidence: result.confidence,
      ocrWords: result.words
    });
    
    console.log(`  置信度: ${result.confidence.toFixed(1)}%`);
    console.log(`  识别文本:`);
    console.log(result.text);
  }
  
  // 保存 OCR 结果
  const outputPath = path.join(imageDir, `${regionsInfo.sourceImage.replace('.png', '')}_ocr_results.json`);
  fs.writeFileSync(outputPath, JSON.stringify({
    sourceImage: regionsInfo.sourceImage,
    timestamp: new Date().toISOString(),
    results: ocrResults
  }, null, 2));
  
  console.log(`\n\n=== OCR 完成 ===`);
  console.log(`结果已保存: ${outputPath}`);
  
  // 输出汇总
  console.log('\n=== 识别内容汇总 ===');
  for (const r of ocrResults) {
    console.log(`\n--- 区域 ${r.regionId} (${r.regionName}) ---`);
    console.log(r.ocrText);
  }
}

main().catch(console.error);