const Tesseract = require('tesseract.js');
const path = require('path');
const fs = require('fs');
const https = require('https');

const imageDir = path.join(__dirname, '..', 'figma_images');
const tessdataDir = path.join(__dirname, '..', 'tessdata');

// Download Chinese traineddata if not exists
async function ensureTessdata() {
  if (!fs.existsSync(tessdataDir)) fs.mkdirSync(tessdataDir);
  const target = path.join(tessdataDir, 'chi_sim.traineddata');
  if (!fs.existsSync(target)) {
    console.log('Downloading Chinese traineddata...');
    const url = 'https://github.com/naptha/tessdata/raw/gh-pages/3.02/chi_sim.traineddata';
    await new Promise((resolve, reject) => {
      const file = fs.createWriteStream(target);
      https.get(url, res => {
        res.pipe(file);
        file.on('finish', () => { file.close(); resolve(); });
      }).on('error', reject);
    });
    console.log('Downloaded chi_sim.traineddata');
  }
  process.env.TESSDATA_PREFIX = tessdataDir;
}

async function ocrImage(filename) {
  const filePath = path.join(imageDir, filename);
  if (!fs.existsSync(filePath)) {
    console.log(`SKIP: ${filename} not found`);
    return;
  }
  const stats = fs.statSync(filePath);
  console.log(`\n====== ${filename} (${(stats.size / 1024).toFixed(1)} KB) ======`);
  
  try {
    const { data } = await Tesseract.recognize(filePath, 'chi_sim+eng', {
      logger: m => { if (m.status === 'recognizing text' && m.progress % 0.2 < 0.01) console.log(`  OCR progress: ${Math.round(m.progress * 100)}%`); }
    });
    console.log('OCR TEXT:');
    console.log(data.text);
  } catch (err) {
    console.error('OCR error:', err.message);
  }
}

async function main() {
  await ensureTessdata();
  
  const images = [
    'axure_1401交易-图表_chart1.png',
    'axure_1401交易-图表_chart2.png', 
    'axure_1401交易-图表_chart3.png',
    'axure_1401交易-图表_2026-07-29_full.png',
  ];
  
  for (const img of images) {
    await ocrImage(img);
  }
  
  console.log('\n====== OCR complete ======');
}

main().catch(console.error);
