// pack-for-colleague.js - Product-Requirements packaging script
// Usage: node scripts/pack-for-colleague.js (run from project root)

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const PROJECT_DIR = __dirname; // scripts/
const ROOT_DIR = path.dirname(PROJECT_DIR);
const OUTPUT_ZIP = path.join(ROOT_DIR, 'Product-Requirements-Package.zip');
const TEMP_DIR = path.join(ROOT_DIR, '_pack_temp');

console.log('=== Product-Requirements Packaging ===');
console.log('Project:', ROOT_DIR);
console.log('Output: ', OUTPUT_ZIP);

// Clean old temp
if (fs.existsSync(TEMP_DIR)) {
    console.log('Cleaning old temp dir...');
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
}

// Create temp structure
const dirs = [
    'scripts',
    '.trae/rules',
    'prd',
    'figma_images',
    'config',
    'python_libs',
    'paddleocr_models'
];

for (const d of dirs) {
    fs.mkdirSync(path.join(TEMP_DIR, d), { recursive: true });
}

// ============================================================
// Helper: copy file or directory
// ============================================================
function copyItem(src, dst) {
    if (!fs.existsSync(src)) return false;
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
        fs.cpSync(src, dst, { recursive: true });
    } else {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
    }
    return true;
}

function copyIfExists(src, dstDir) {
    const name = path.basename(src);
    const dst = path.join(dstDir, name);
    if (fs.existsSync(src)) {
        copyItem(src, dst);
        console.log('  OK ' + name);
        return true;
    }
    return false;
}

// ============================================================
// 1. Copy scripts
// ============================================================
console.log('\n[1/8] Copying scripts...');
const scriptFiles = [
    'ocr_paddle.py',
    'ocr_paddle.js',
    'ocr_paddle_warmup.py',
    'ocr_upscale.js',
    'ocr_single_region.js',
    'ocr_images.js',
    'ocr_with_chinese.js',
    'ocr_regions.js',
    'detect_red_boxes.js',
    'upload_via_node3.js',
    'fix_and_save.js',
    'render_mermaid.js',
    'axure-to-prd.js',
    'fetch_figma.js',
    'parse_figma.js'
];

for (const f of scriptFiles) {
    copyIfExists(path.join(ROOT_DIR, 'scripts', f), path.join(TEMP_DIR, 'scripts'));
}

// ============================================================
// 2. Copy agent rules
// ============================================================
console.log('\n[2/8] Copying agent rules...');
const ruleFiles = [
    'screenshot-ocr-prd-agent.md',
    'confluence-sync-agent.md',
    'axure-to-prd-agent.md',
    'figma-to-prd-agent.md',
    'product-manager.md'
];

for (const f of ruleFiles) {
    copyIfExists(path.join(ROOT_DIR, '.trae', 'rules', f), path.join(TEMP_DIR, '.trae', 'rules'));
}

// ============================================================
// 3. Copy PRD docs
// ============================================================
console.log('\n[3/8] Copying PRD docs...');
const prdFiles = [
    'PRD规范.md',
    '日志管理_PRD_v2.md',
    '编辑工单类型_PRD.md',
    '证件认证自动审核规则_PRD.md'
];

for (const f of prdFiles) {
    copyIfExists(path.join(ROOT_DIR, 'prd', f), path.join(TEMP_DIR, 'prd'));
}

// ============================================================
// 4. Copy images
// ============================================================
console.log('\n[4/8] Copying images...');
const imgSrcDir = path.join(ROOT_DIR, 'figma_images');
const imgFiles = [];

// Main images
const mainImgs = ['编辑工单类型.png', '证件认证自动审核规则.png'];
for (const f of mainImgs) {
    if (fs.existsSync(path.join(imgSrcDir, f))) imgFiles.push(f);
}

// Region crops
if (fs.existsSync(imgSrcDir)) {
    const regionFiles = fs.readdirSync(imgSrcDir).filter(f => f.includes('_region') && f.endsWith('.png'));
    imgFiles.push(...regionFiles);
    
    const paddleOcrFiles = fs.readdirSync(imgSrcDir).filter(f => f.includes('paddle_ocr') && f.endsWith('.json'));
    imgFiles.push(...paddleOcrFiles);
}

for (const f of imgFiles) {
    copyIfExists(path.join(imgSrcDir, f), path.join(TEMP_DIR, 'figma_images'));
}

// ============================================================
// 5. Copy config template
// ============================================================
console.log('\n[5/8] Copying config template...');
copyIfExists(path.join(ROOT_DIR, 'config', 'config.json.example'), path.join(TEMP_DIR, 'config'));

// ============================================================
// 6. Copy Python offline dependencies
// ============================================================
console.log('\n[6/8] Copying Python offline deps (may take a few minutes)...');

const excludeDirs = [
    'modelscope',
    'visualdl',
    'Cython',
    'hf_xet',
    'paddlex',
    'aistudio_sdk',
    'baidubce',
    'paddlepaddle-3.3.1.dist-info',
    'paddleocr-3.7.0.dist-info'
];

const pythonLibsSrc = path.join(ROOT_DIR, 'python_libs');
const pythonLibsDst = path.join(TEMP_DIR, 'python_libs');

if (fs.existsSync(pythonLibsSrc)) {
    let copiedCount = 0;
    let excludedCount = 0;
    
    const items = fs.readdirSync(pythonLibsSrc);
    for (const item of items) {
        const srcPath = path.join(pythonLibsSrc, item);
        const stat = fs.statSync(srcPath);
        
        if (stat.isDirectory()) {
            if (excludeDirs.includes(item)) {
                excludedCount++;
                console.log('  EXCLUDE: ' + item);
            } else {
                copyItem(srcPath, path.join(pythonLibsDst, item));
                copiedCount++;
                if (copiedCount % 5 === 0) {
                    console.log('  Copied ' + copiedCount + ' packages...');
                }
            }
        } else {
            // Copy root-level files (DLLs, etc.)
            copyItem(srcPath, path.join(pythonLibsDst, item));
        }
    }
    console.log('  OK Copied ' + copiedCount + ' packages, excluded ' + excludedCount);
    
    // Clean __pycache__
    let pycacheCount = 0;
    function cleanPyCache(dir) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === '__pycache__') {
                    fs.rmSync(fullPath, { recursive: true, force: true });
                    pycacheCount++;
                } else {
                    cleanPyCache(fullPath);
                }
            }
        }
    }
    cleanPyCache(pythonLibsDst);
    if (pycacheCount > 0) {
        console.log('  OK Cleaned ' + pycacheCount + ' __pycache__ dirs');
    }
} else {
    console.log('  SKIP python_libs not found');
}

// ============================================================
// 7. Copy PaddleOCR model cache
// ============================================================
console.log('\n[7/8] Copying PaddleOCR model cache...');
const paddleCache = path.join(process.env.USERPROFILE || process.env.HOME, '.paddleocr');
if (fs.existsSync(paddleCache)) {
    copyItem(paddleCache, path.join(TEMP_DIR, 'paddleocr_models'));
    const modelSize = calcDirSize(path.join(TEMP_DIR, 'paddleocr_models'));
    console.log('  OK Model cache (' + (modelSize / 1024 / 1024).toFixed(1) + ' MB)');
} else {
    console.log('  SKIP PaddleOCR model cache not found');
}

function calcDirSize(dir) {
    if (!fs.existsSync(dir)) return 0;
    let size = 0;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isFile()) {
            size += fs.statSync(fullPath).size;
        } else if (entry.isDirectory()) {
            size += calcDirSize(fullPath);
        }
    }
    return size;
}

// ============================================================
// 8. Create README and root files
// ============================================================
console.log('\n[8/8] Creating README...');

// Copy root files
copyIfExists(path.join(ROOT_DIR, 'package.json'), TEMP_DIR);
copyIfExists(path.join(ROOT_DIR, 'package-lock.json'), TEMP_DIR);
copyIfExists(path.join(ROOT_DIR, '.gitignore'), TEMP_DIR);

// Create README
const readmeContent = `# Product-Requirements PRD Generation Toolkit

## Quick Start

### 1. Install Node.js deps
\`\`\`
npm install
\`\`\`

### 2. Install Python deps (first time)
\`\`\`
python -m pip install paddlepaddle==2.6.2 paddleocr==2.7.3 "numpy<2.0"
\`\`\`

### 3. Warmup PaddleOCR model
\`\`\`
python scripts/ocr_paddle_warmup.py
\`\`\`

### 4. Setup Confluence (optional)
Copy config/config.json.example to config/config.json and fill in API credentials.

## Core Workflow: Red Box -> Auto PRD

\`\`\`
# Step 1: Red box detection + region cropping
node scripts/detect_red_boxes.js "figma_images/xxx.png" "xxx_prefix"

# Step 2: PaddleOCR recognition
node scripts/ocr_paddle.js --batch "xxx_prefix_region_1.png" "xxx_prefix_region_2.png" --output "xxx_prefix_ocr.json"

# Step 3: Generate PRD with visual analysis + OCR results
\`\`\`

## Scripts

| Script | Description |
|--------|-------------|
| ocr_paddle.js | PaddleOCR wrapper (recommended, 97%+ accuracy) |
| ocr_paddle.py | PaddleOCR Python implementation |
| ocr_paddle_warmup.py | Model warmup (first run download) |
| ocr_upscale.js | Compat wrapper (internally calls ocr_paddle.js) |
| detect_red_boxes.js | Red box detection + auto region cropping |
| upload_via_node3.js | Confluence image upload |

## Notes

- PaddleOCR model auto-downloads on first run (approx 100MB), included in package
- Windows Chinese paths use spawnSync array args to avoid shell escaping issues
- For Confluence sync, configure API Token in config/config.json

## Directory Structure

\`\`\`
Product-Requirements/
  scripts/              Core scripts
  .trae/rules/         Agent rules (reference)
  prd/                 PRD document examples
  figma_images/        Reference images
  config/              Config template
  python_libs/         Python offline deps
  paddleocr_models/    PaddleOCR model cache
  package.json         Node.js deps
  README.md            This file
\`\`\`
`;

fs.writeFileSync(path.join(TEMP_DIR, 'README.md'), readmeContent, 'utf8');
console.log('  OK README.md created');

// ============================================================
// Package as ZIP
// ============================================================
console.log('\n=== Packaging as ZIP ===');

// Remove old zip
if (fs.existsSync(OUTPUT_ZIP)) {
    fs.unlinkSync(OUTPUT_ZIP);
}

// Use PowerShell Compress-Archive for reliability
try {
    execSync(`powershell -Command "Compress-Archive -Path '${TEMP_DIR}\\*' -DestinationPath '${OUTPUT_ZIP}' -CompressionLevel Optimal"`, {
        maxBuffer: 50 * 1024 * 1024,
        timeout: 300000 // 5 minutes
    });
} catch (e) {
    // Fallback: use .NET ZIP
    console.log('PowerShell Compress failed, using .NET fallback...');
    const { execSync: execSync2 } = require('child_process');
    // Use tar as alternative
    try {
        execSync2(`tar -a -c -f "${OUTPUT_ZIP}" -C "${TEMP_DIR}" .`, {
            maxBuffer: 50 * 1024 * 1024,
            timeout: 300000
        });
    } catch (e2) {
        console.error('Both compression methods failed:', e2.message);
        process.exit(1);
    }
}

const zipSize = fs.statSync(OUTPUT_ZIP).size / 1024 / 1024;
console.log('\nDone!');
console.log('  Output:', OUTPUT_ZIP);
console.log('  Size:', zipSize.toFixed(2), 'MB');

// Clean temp
console.log('\nCleaning temp...');
fs.rmSync(TEMP_DIR, { recursive: true, force: true });

console.log('\n=== Complete ===');
console.log('Share Product-Requirements-Package.zip with your colleague.');
