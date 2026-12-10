// ocr_paddle.js - PaddleOCR Node.js 包装器
// 用法:
//   单图: node scripts/ocr_paddle.js <imagePath> [outputJsonPath]
//   批处理: node scripts/ocr_paddle.js --batch <img1> <img2> ... [--output <out.json>]
//
// 输出格式与 ocr_upscale.js / ocr_single_region.js 完全对齐:
//   { image, confidence, text, words: [{text, confidence, bbox: {x0,y0,x1,y1}}] }

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PYTHON = process.env.PYTHON || 'python';
const SCRIPT_DIR = __dirname;
const PROJECT_DIR = path.dirname(SCRIPT_DIR);
const PYTHON_LIBS = path.join(PROJECT_DIR, 'python_libs');
const OCR_SCRIPT = path.join(SCRIPT_DIR, 'ocr_paddle.py');

/**
 * 调用 PaddleOCR Python 脚本
 * @param {string[]} imagePaths - 图片路径数组
 * @param {string|null} outputPath - 输出 JSON 文件路径
 * @param {boolean} batch - 是否批处理模式
 * @returns {object|array} OCR 结果
 */
function runPaddleOCR(imagePaths, outputPath = null, batch = false) {
  const args = [];

  if (batch || imagePaths.length > 1) {
    args.push('--batch');
  }

  imagePaths.forEach(p => args.push(p));

  if (outputPath) {
    args.push('--output', outputPath);
  }

  // 设置 PYTHONPATH 环境变量
  const env = { ...process.env };
  if (fs.existsSync(PYTHON_LIBS)) {
    const existing = env.PYTHONPATH || '';
    env.PYTHONPATH = existing ? `${PYTHON_LIBS}${path.delimiter}${existing}` : PYTHON_LIBS;
  }

  // 用 spawnSync 避免中文路径 shell 转义问题
  const result = spawnSync(PYTHON, [OCR_SCRIPT, ...args], {
    cwd: PROJECT_DIR,
    env,
    encoding: 'utf-8',
    timeout: 120000, // 2 分钟超时
    maxBuffer: 10 * 1024 * 1024, // 10MB
  });

  if (result.error) {
    throw new Error(`Python 调用失败: ${result.error.message}`);
  }

  if (result.status !== 0) {
    const stderr = result.stderr || '';
    throw new Error(`PaddleOCR 执行失败 (exit ${result.status}):\n${stderr}`);
  }

  // 从 stdout 中提取 JSON (哨兵分隔)
  const stdout = result.stdout || '';
  const sentinel = '===OCR_JSON===';
  const sentinelIdx = stdout.indexOf(sentinel);

  if (sentinelIdx === -1) {
    throw new Error(`未找到 JSON 哨兵分隔符。stdout:\n${stdout.substring(0, 500)}`);
  }

  // 跳过哨兵和换行符 (\n 或 \r\n)
  let jsonStart = sentinelIdx + sentinel.length;
  while (jsonStart < stdout.length && (stdout[jsonStart] === '\r' || stdout[jsonStart] === '\n')) {
    jsonStart++;
  }
  const jsonStr = stdout.substring(jsonStart).trim();
  return JSON.parse(jsonStr);
}

// CLI 入口
function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.error('用法: node scripts/ocr_paddle.js <imagePath> [outputJsonPath]');
    console.error('批处理: node scripts/ocr_paddle.js --batch <img1> <img2> ... [--output <out.json>]');
    process.exit(1);
  }

  let batch = false;
  let outputPath = null;
  let imagePaths = [];

  let i = 0;
  while (i < args.length) {
    if (args[i] === '--batch') {
      batch = true;
      i++;
    } else if (args[i] === '--output') {
      outputPath = args[i + 1];
      i += 2;
    } else {
      imagePaths.push(args[i]);
      i++;
    }
  }

  // 单图模式: 第一个参数是图片，第二个是可选的输出路径（.json 结尾判定为输出路径）
  if (!batch && imagePaths.length === 2 && imagePaths[1].endsWith('.json')) {
    outputPath = imagePaths[1];
    imagePaths = [imagePaths[0]];
  }

  // 重新判断是否需要 batch 模式（移除输出路径后可能只剩一张图）
  batch = batch || imagePaths.length > 1;

  // 验证图片路径
  for (const p of imagePaths) {
    if (!fs.existsSync(p)) {
      console.error(`错误: 图片不存在: ${p}`);
      process.exit(1);
    }
  }

  try {
    const result = runPaddleOCR(imagePaths, outputPath, batch);

    if (Array.isArray(result)) {
      // 批处理模式
      result.forEach((r, idx) => {
        console.log(`\n=== [${idx + 1}/${result.length}] ${r.image} ===`);
        console.log('OCR TEXT:');
        console.log(r.text);
        console.log(`--- confidence: ${r.confidence}, words: ${r.words.length}`);
      });
    } else {
      // 单图模式
      console.log('\n=== OCR: ' + result.image + ' ===');
      console.log('OCR TEXT:');
      console.log(result.text);
      console.log('--- confidence: ' + result.confidence);
      console.log('words: ' + result.words.length);
    }
  } catch (err) {
    console.error('OCR error:', err.message);
    process.exit(1);
  }
}

module.exports = { runPaddleOCR };

// 仅在直接运行时执行 CLI 入口（避免被 require 时误触发参数解析）
if (require.main === module) {
  main();
}
