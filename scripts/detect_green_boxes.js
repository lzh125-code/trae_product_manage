/**
 * 绿框检测脚本
 *
 * 用法：
 *   node scripts/detect_green_boxes.js <imagePath> [outputPrefix]
 *
 * 示例：
 *   node scripts/detect_green_boxes.js "figma_images/客户GA认证.png" "客户GA认证"
 *
 * 说明：检测图片中的绿色标注框（用于标识需要描述业务逻辑的区域），
 * 输出连通区域的 bbox 及裁切后的独立截图。
 */

const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const imagePath = process.argv[2];
const outputPrefix = process.argv[3] || 'green_region';

if (!imagePath || !fs.existsSync(imagePath)) {
  console.error('用法: node scripts/detect_green_boxes.js <imagePath> [outputPrefix]');
  process.exit(1);
}

const outputDir = path.join(__dirname, '..', 'figma_images');

function isGreenPixel(r, g, b) {
  return g > 110 && (g - r) > 40 && (g - b) > 40 && r < 150 && b < 150;
}

function extractRegions(width, height, isAt) {
  const rowIntervals = [];
  for (let y = 0; y < height; y++) {
    const intervals = [];
    let inRegion = false;
    let startX = 0;
    for (let x = 0; x < width; x++) {
      if (isAt(x, y)) {
        if (!inRegion) { startX = x; inRegion = true; }
      } else {
        if (inRegion) { intervals.push({ x1: startX, x2: x - 1 }); inRegion = false; }
      }
    }
    if (inRegion) intervals.push({ x1: startX, x2: width - 1 });
    if (intervals.length > 0) rowIntervals.push({ y, intervals });
  }

  const regionMap = new Map();
  const pixelToRegion = new Map();
  let regionId = 0;

  for (const rowData of rowIntervals) {
    const { y, intervals } = rowData;
    const mergedThisRow = [];
    for (const interval of intervals) {
      const { x1, x2 } = interval;
      const ids = new Set();
      if (y > 0) {
        const prevRow = rowIntervals.find(r => r.y === y - 1);
        if (prevRow) {
          for (const prevInt of prevRow.intervals) {
            if (prevInt.x2 >= x1 - 5 && prevInt.x1 <= x2 + 5) {
              const key = `${Math.floor((prevInt.x1 + prevInt.x2) / 2)},${y - 1}`;
              const rid = pixelToRegion.get(key);
              if (rid !== undefined) ids.add(rid);
            }
          }
        }
      }
      mergedThisRow.push({ x1, x2, ids });
    }

    const mergedRows = mergeIntervals(mergedThisRow);
    for (const merged of mergedRows) {
      const { x1, x2, ids } = merged;
      if (ids.size === 0) {
        regionMap.set(regionId, { x1, y1: y, x2, y2: y, pixelCount: 0 });
        ids.add(regionId);
        regionId++;
      }
      const idArr = [...ids];
      const primaryId = idArr[0];
      const primary = regionMap.get(primaryId);
      for (let i = 1; i < idArr.length; i++) {
        const other = regionMap.get(idArr[i]);
        primary.x1 = Math.min(primary.x1, other.x1);
        primary.y1 = Math.min(primary.y1, other.y1);
        primary.x2 = Math.max(primary.x2, other.x2);
        primary.y2 = Math.max(primary.y2, other.y2);
        primary.pixelCount += other.pixelCount;
        regionMap.delete(idArr[i]);
      }
      primary.x1 = Math.min(primary.x1, x1);
      primary.x2 = Math.max(primary.x2, x2);
      primary.y2 = y;
      primary.pixelCount += (x2 - x1 + 1);
      for (let x = x1; x <= x2; x++) {
        pixelToRegion.set(`${x},${y}`, primaryId);
      }
    }
  }
  return [...regionMap.values()];
}

function mergeIntervals(intervals) {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.x1 - b.x1);
  const result = [];
  let current = { ...sorted[0], ids: new Set(sorted[0].ids) };
  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i];
    const overlaps = next.x1 <= current.x2 + 5;
    const sharesId = [...next.ids].some(id => current.ids.has(id));
    if (overlaps || sharesId) {
      current.x2 = Math.max(current.x2, next.x2);
      for (const id of next.ids) current.ids.add(id);
    } else {
      result.push(current);
      current = { ...next, ids: new Set(next.ids) };
    }
  }
  result.push(current);
  return result;
}

function optimizeRegions(regions) {
  const MIN_PIXELS = 80;
  const MIN_AREA = 1500;
  let filtered = regions.filter(r =>
    r.pixelCount >= MIN_PIXELS &&
    (r.x2 - r.x1) * (r.y2 - r.y1) >= MIN_AREA
  );

  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < filtered.length; i++) {
      for (let j = i + 1; j < filtered.length; j++) {
        const a = filtered[i];
        const b = filtered[j];
        const dx = Math.max(0, Math.max(a.x1, b.x1) - Math.min(a.x2, b.x2));
        const dy = Math.max(0, Math.max(a.y1, b.y1) - Math.min(a.y2, b.y2));
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < 30) {
          filtered[i] = {
            x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1),
            x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2),
            pixelCount: a.pixelCount + b.pixelCount
          };
          filtered.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }
  filtered.sort((a, b) => a.y1 - b.y1);
  return filtered;
}

async function main() {
  console.log('=== 绿框检测 ===');
  const metadata = await sharp(imagePath).metadata();
  const { width, height } = metadata;
  console.log(`尺寸: ${width} x ${height}`);

  const { data } = await sharp(imagePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  const isAt = (x, y) => {
    const idx = (y * width + x) * 4;
    return isGreenPixel(data[idx], data[idx + 1], data[idx + 2]);
  };

  let greenCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isAt(x, y)) greenCount++;
    }
  }
  console.log(`绿色像素数: ${greenCount}`);

  const raw = extractRegions(width, height, isAt);
  const regions = optimizeRegions(raw);
  console.log(`绿框区域数: ${regions.length}`);

  const regionsInfo = [];
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i];
    const pad = 4;
    const cropX = region.x1 + pad;
    const cropY = region.y1 + pad;
    const cropW = Math.max(10, (region.x2 - pad) - cropX);
    const cropH = Math.max(10, (region.y2 - pad) - cropY);
    const name = `${outputPrefix}_green_${i + 1}`;
    const filePath = path.join(outputDir, `${name}.png`);

    console.log(`\n绿框 ${i + 1}: bbox x=${region.x1} y=${region.y1} w=${region.x2 - region.x1} h=${region.y2 - region.y1} pixels=${region.pixelCount}`);

    regionsInfo.push({
      id: i + 1,
      name,
      file: `${name}.png`,
      bbox: { x: region.x1, y: region.y1, w: region.x2 - region.x1, h: region.y2 - region.y1 },
      crop: { x: cropX, y: cropY, w: cropW, h: cropH },
      pixelCount: region.pixelCount
    });

    await sharp(imagePath).extract({ left: cropX, top: cropY, width: cropW, height: cropH }).png().toFile(filePath);
  }

  const infoPath = path.join(outputDir, `${outputPrefix}_green_regions.json`);
  fs.writeFileSync(infoPath, JSON.stringify({ sourceImage: path.basename(imagePath), totalRegions: regions.length, regions: regionsInfo }, null, 2));
  console.log(`\n已保存: ${outputPrefix}_green_regions.json`);
}

main().catch(err => { console.error('错误:', err.message); process.exit(1); });
