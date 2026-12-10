// OCR all relevant images to extract UI text
const Tesseract = require('tesseract.js');
const path = require('path');
const fs = require('fs');

const imageDir = path.join(__dirname, '..', 'figma_images');

const images = [
  'axure_1401交易-图表_2026-07-29_full.png',
  'axure_1401交易-图表_chart1.png',
  'axure_1401交易-图表_chart2.png',
  'axure_1401交易-图表_chart3.png',
  'axure_1401交易-图表_panel_bg.svg',
  'axure_1401交易-图表_btn.png',
];

async function ocrImage(filename) {
  const filePath = path.join(imageDir, filename);
  if (!fs.existsSync(filePath)) {
    console.log(`SKIP: ${filename} not found`);
    return;
  }
  const stats = fs.statSync(filePath);
  console.log(`\n=== ${filename} (${(stats.size / 1024).toFixed(1)} KB) ===`);
  
  try {
    const { data } = await Tesseract.recognize(filePath, 'chi_sim+eng', {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          // progress indicator
        }
      }
    });
    console.log('OCR TEXT:');
    console.log(data.text);
    console.log('--- confidence:', data.confidence);
  } catch (err) {
    console.error('OCR error:', err.message);
  }
}

async function main() {
  console.log('Starting OCR on all PRD images...');
  for (const img of images) {
    await ocrImage(img);
  }
  console.log('\n=== OCR complete ===');
}

main().catch(console.error);
