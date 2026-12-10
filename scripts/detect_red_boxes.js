/**
 * 红框检测 + 区域裁切脚本
 *
 * 用法：
 *   node scripts/detect_red_boxes.js <imagePath> [outputPrefix]
 *
 * 示例：
 *   node scripts/detect_red_boxes.js "figma_images/编辑工单类型.png" "编辑工单类型"
 *
 * 流程：
 *   1. 读取图片，检测红色像素区域
 *   2. 通过连通域分析提取红框轮廓
 *   3. 按位置排序裁切各区域
 *   4. 输出裁切坐标和独立截图
 */

const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

// ─── 参数解析 ──────────────────────────────────────────────
const imagePath = process.argv[2];
const outputPrefix = process.argv[3] || 'region';

if (!imagePath || !fs.existsSync(imagePath)) {
  console.error('用法: node scripts/detect_red_boxes.js <imagePath> [outputPrefix]');
  console.error('示例: node scripts/detect_red_boxes.js "figma_images/编辑工单类型.png" "编辑工单类型"');
  process.exit(1);
}

const outputDir = path.join(__dirname, '..', 'figma_images');
const baseName = path.basename(imagePath, path.extname(imagePath));

// ─── 红框检测核心逻辑 ──────────────────────────────────────

/**
 * 判断像素是否为红色
 * 红色在 RGB 空间的特征：R 通道显著高于 G 和 B
 */
function isRedPixel(r, g, b) {
  // 条件1: R 通道足够高
  // 条件2: R 远大于 G 和 B（差值 > 阈值）
  // 条件3: 排除暗色和灰色
  return r > 140 && (r - g) > 40 && (r - b) > 40 && g < 130 && b < 130;
}

/**
 * 从二值化的红色掩码中提取连通区域
 * 使用简单的行列扫描 + 区域合并策略
 */
function extractRegions(width, height, isRedAt) {
  // 第一阶段：按行扫描，找出每行的红色像素区间
  const rowIntervals = [];
  for (let y = 0; y < height; y++) {
    const intervals = [];
    let inRed = false;
    let startX = 0;
    for (let x = 0; x < width; x++) {
      if (isRedAt(x, y)) {
        if (!inRed) {
          startX = x;
          inRed = true;
        }
      } else {
        if (inRed) {
          intervals.push({ x1: startX, x2: x - 1 });
          inRed = false;
        }
      }
    }
    if (inRed) {
      intervals.push({ x1: startX, x2: width - 1 });
    }
    if (intervals.length > 0) {
      rowIntervals.push({ y, intervals });
    }
  }

  // 第二阶段：将相邻行的重叠区间合并成区域
  // 使用 Union-Find 思想：相邻行的区间如果 x 轴有重叠，则合并
  const regionMap = new Map(); // regionId -> {x1, y1, x2, y2, pixelCount}
  const pixelToRegion = new Map(); // "x,y" -> regionId
  let regionId = 0;

  for (const rowData of rowIntervals) {
    const { y, intervals } = rowData;
    const mergedThisRow = []; // {x1, x2, regionIds: Set}
    
    for (const interval of intervals) {
      const { x1, x2 } = interval;
      const ids = new Set();
      
      // 查找上一行中与当前区间有重叠的区间
      if (y > 0) {
        const prevRow = rowIntervals.find(r => r.y === y - 1);
        if (prevRow) {
          for (const prevInt of prevRow.intervals) {
            // 检查 x 轴是否重叠或接近（允许 5px 间隙）
            if (prevInt.x2 >= x1 - 5 && prevInt.x1 <= x2 + 5) {
              // 查找上一行区间所属的 region
              const key = `${Math.floor((prevInt.x1 + prevInt.x2) / 2)},${y - 1}`;
              const rid = pixelToRegion.get(key);
              if (rid !== undefined) {
                ids.add(rid);
              }
            }
          }
        }
      }
      
      mergedThisRow.push({ x1, x2, ids });
    }
    
    // 合并同一行中有共享 regionId 的区间
    const mergedRows = mergeIntervals(mergedThisRow);
    
    for (const merged of mergedRows) {
      const { x1, x2, ids } = merged;
      
      // 如果没有关联的 regionId，创建新区域
      if (ids.size === 0) {
        regionMap.set(regionId, { x1, y1: y, x2, y2: y, pixelCount: 0 });
        ids.add(regionId);
        regionId++;
      }
      
      // 合并所有关联的 region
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
        // 标记 other 为已合并
        regionMap.delete(idArr[i]);
      }
      
      // 更新主区域
      primary.x1 = Math.min(primary.x1, x1);
      primary.x2 = Math.max(primary.x2, x2);
      primary.y2 = y;
      primary.pixelCount += (x2 - x1 + 1);
      
      // 记录像素到 region 的映射
      for (let x = x1; x <= x2; x++) {
        pixelToRegion.set(`${x},${y}`, primaryId);
      }
    }
  }

  return [...regionMap.values()];
}

/**
 * 合并同一行中重叠或共享 regionId 的区间
 */
function mergeIntervals(intervals) {
  if (intervals.length === 0) return [];
  
  // 按 x1 排序
  const sorted = [...intervals].sort((a, b) => a.x1 - b.x1);
  const result = [];
  let current = { ...sorted[0], ids: new Set(sorted[0].ids) };
  
  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i];
    // 检查是否重叠或共享 regionId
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

/**
 * 过滤和优化区域：
 * - 最小像素数阈值（过滤噪点）
 * - 填充面积比（红框应该是线条，不是实心块）
 * - 合并距离过近的区域
 */
function optimizeRegions(regions, width, height) {
  const MIN_PIXELS = 100; // 最小红色像素数
  const MIN_AREA = 2000;  // 最小 bounding box 面积
  
  let filtered = regions.filter(r => 
    r.pixelCount >= MIN_PIXELS && 
    (r.x2 - r.x1) * (r.y2 - r.y1) >= MIN_AREA
  );
  
  // 合并距离过近的区域（可能是同一个框被拆成了上下两段）
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < filtered.length; i++) {
      for (let j = i + 1; j < filtered.length; j++) {
        const a = filtered[i];
        const b = filtered[j];
        
        // 计算两个区域的距离
        const dx = Math.max(0, Math.max(a.x1, b.x1) - Math.min(a.x2, b.x2));
        const dy = Math.max(0, Math.max(a.y1, b.y1) - Math.min(a.y2, b.y2));
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        // 如果距离很近（< 30px），合并
        if (distance < 30) {
          filtered[i] = {
            x1: Math.min(a.x1, b.x1),
            y1: Math.min(a.y1, b.y1),
            x2: Math.max(a.x2, b.x2),
            y2: Math.max(a.y2, b.y2),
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
  
  // 按 y 坐标排序（从上到下）
  filtered.sort((a, b) => a.y1 - b.y1);
  
  return filtered;
}

// ─── 主流程 ──────────────────────────────────────────────

async function main() {
  console.log('=== 红框检测与区域裁切 ===');
  console.log(`输入: ${imagePath}`);
  
  // 1. 读取图片并获取原始像素数据
  console.log('\n[1/4] 读取图片...');
  const metadata = await sharp(imagePath).metadata();
  const { width, height } = metadata;
  console.log(`  尺寸: ${width} x ${height}`);
  
  const { data } = await sharp(imagePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  
  // 2. 检测红色像素
  console.log('\n[2/4] 检测红色像素...');
  const redMask = []; // 存储红色像素坐标
  let redPixelCount = 0;
  
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      
      if (isRedPixel(r, g, b)) {
        redMask.push({ x, y });
        redPixelCount++;
      }
    }
  }
  console.log(`  检测到 ${redPixelCount} 个红色像素`);
  
  if (redPixelCount === 0) {
    console.log('  ❌ 未检测到红色像素，请确认图片中是否有红框标注');
    process.exit(0);
  }
  
  // 3. 提取连通区域
  console.log('\n[3/4] 提取红框区域...');
  
  const isRedAt = (x, y) => {
    const idx = (y * width + x) * 4;
    return isRedPixel(data[idx], data[idx + 1], data[idx + 2]);
  };
  
  const rawRegions = extractRegions(width, height, isRedAt);
  console.log(`  原始连通区域数: ${rawRegions.length}`);
  
  const optimizedRegions = optimizeRegions(rawRegions, width, height);
  console.log(`  优化后区域数: ${optimizedRegions.length}`);
  
  // 4. 裁切并保存各区域
  console.log('\n[4/4] 裁切并保存区域...');
  
  const regionsInfo = [];
  
  for (let i = 0; i < optimizedRegions.length; i++) {
    const region = optimizedRegions[i];
    
    // 计算内边距（红框内部区域，需要减去红框线条宽度）
    // 红框宽度约 3-5px，向内收缩 4px 获取内容区域
    const pad = 4;
    const cropX = region.x1 + pad;
    const cropY = region.y1 + pad;
    const cropW = Math.max(10, (region.x2 - pad) - cropX);
    const cropH = Math.max(10, (region.y2 - pad) - cropY);
    
    const regionName = `${outputPrefix}_region_${i + 1}`;
    const regionPath = path.join(outputDir, `${regionName}.png`);
    
    console.log(`\n  区域 ${i + 1}:`);
    console.log(`    红框 bbox: x=${region.x1}, y=${region.y1}, w=${region.x2 - region.x1}, h=${region.y2 - region.y1}`);
    console.log(`    裁切区域: x=${cropX}, y=${cropY}, w=${cropW}, h=${cropH}`);
    console.log(`    红色像素: ${region.pixelCount}`);
    
    regionsInfo.push({
      id: i + 1,
      name: regionName,
      file: `${regionName}.png`,
      bbox: { x: region.x1, y: region.y1, w: region.x2 - region.x1, h: region.y2 - region.y1 },
      crop: { x: cropX, y: cropY, w: cropW, h: cropH },
      pixelCount: region.pixelCount
    });
    
    // 裁切并保存
    await sharp(imagePath)
      .extract({ left: cropX, top: cropY, width: cropW, height: cropH })
      .png()
      .toFile(regionPath);
    
    console.log(`    已保存: ${regionName}.png`);
  }
  
  // 5. 生成区域信息 JSON
  const infoPath = path.join(outputDir, `${outputPrefix}_regions.json`);
  fs.writeFileSync(infoPath, JSON.stringify({
    sourceImage: path.basename(imagePath),
    timestamp: new Date().toISOString(),
    totalRegions: regionsInfo.length,
    regions: regionsInfo
  }, null, 2));
  console.log(`\n  区域信息已保存: ${outputPrefix}_regions.json`);
  
  console.log('\n=== 红框检测完成 ===');
  console.log(`共检测到 ${regionsInfo.length} 个红框区域`);
  console.log('下一步: 对各区域进行 OCR 识别');
}

main().catch(err => {
  console.error('错误:', err.message);
  process.exit(1);
});