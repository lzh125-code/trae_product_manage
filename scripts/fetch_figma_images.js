const https = require('https');
const fs = require('fs');
const path = require('path');

// Configuration
// fileKey 从命令行参数传入：node fetch_figma_images.js <fileKey>
const fileKey = process.argv[2];
if (!fileKey) {
  console.error('用法: node fetch_figma_images.js <fileKey>');
  console.error('示例: node fetch_figma_images.js SlQADTCy39Z5ZR0Jt5Xjdc');
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
const FIGMA_TOKEN = config.figma.accessToken;

// 各区域 Node ID 与文件名映射（从 Figma 设计稿中提取）
const SECTION_NODES = [
  { id: '1:3',   name: 'overview' },       // Html → Body（整体页面）
  { id: '1:102', name: 'filter_section' },  // FilterSection（筛选区域）
  { id: '1:180', name: 'data_table' },      // LogDataTable → Table（数据列表）
  { id: '1:442', name: 'pagination' },      // Pagination（分页控件）
];

function getFileImages(fileKey, nodeIds) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.figma.com',
      port: 443,
      path: `/v1/images/${fileKey}?ids=${nodeIds.join(',')}&format=png&scale=2`,
      method: 'GET',
      headers: { 'X-Figma-Token': FIGMA_TOKEN }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 200) {
          try { resolve(JSON.parse(data)); }
          catch (error) { reject(error); }
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${data}`));
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function downloadImage(url, filePath) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : require('http');
    const req = protocol.get(url, (res) => {
      // Handle redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return downloadImage(res.headers.location, filePath).then(resolve).catch(reject);
      }
      if (res.statusCode === 200) {
        const fileStream = fs.createWriteStream(filePath);
        res.pipe(fileStream);
        fileStream.on('finish', () => {
          fileStream.close();
          resolve(filePath);
        });
      } else {
        reject(new Error(`Failed to download image, status: ${res.statusCode}`));
      }
    });
    req.on('error', reject);
  });
}

async function main() {
  try {
    const imagesDir = path.join(__dirname, '..', 'figma_images');
    if (!fs.existsSync(imagesDir)) {
      fs.mkdirSync(imagesDir, { recursive: true });
    }

    const nodeIds = SECTION_NODES.map(n => n.id);
    console.log(`Requesting ${nodeIds.length} section images from Figma...`);
    console.log('Sections:', SECTION_NODES.map(n => `${n.name} (${n.id})`).join(', '));

    const imageResponse = await getFileImages(fileKey, nodeIds);
    console.log('Figma API responded.');

    if (imageResponse.errors) {
      console.warn('API errors:', JSON.stringify(imageResponse.errors));
    }

    if (imageResponse.images) {
      let successCount = 0;
      for (const section of SECTION_NODES) {
        const imageUrl = imageResponse.images[section.id];
        if (imageUrl) {
          const filePath = path.join(imagesDir, `${section.name}.png`);
          try {
            console.log(`Downloading ${section.name} (${section.id})...`);
            await downloadImage(imageUrl, filePath);
            console.log(`  ✓ Saved: ${section.name}.png`);
            successCount++;
          } catch (err) {
            console.error(`  ✗ Failed to download ${section.name}:`, err.message);
          }
        } else {
          console.warn(`  - No image URL for ${section.name} (${section.id})`);
        }
      }
      console.log(`\nDone! ${successCount}/${SECTION_NODES.length} images downloaded to figma_images/`);
      console.log('File mapping:');
      console.log('  overview.png       - 整体页面');
      console.log('  filter_section.png - 筛选区域功能');
      console.log('  data_table.png     - 数据列表展示');
      console.log('  pagination.png     - 分页控件');
    }

  } catch (error) {
    console.error('Error:', error.message);
  }
}

main();
