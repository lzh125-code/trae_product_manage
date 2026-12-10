﻿# Pack project for colleagues (offline, no internet needed)
$projectDir = "d:\Product-Requirements"
$outputZip  = "d:\Product-Requirements\Product-Requirements-Package.zip"

$include = @(
    "scripts",
    ".trae",
    "prd",
    "figma_images",
    "config\config.json.example",
    "package.json",
    "package-lock.json",
    ".gitignore",
    "tessdata",
    "chi_sim.traineddata",
    "eng.traineddata"
)

Write-Host "=== Packing PRD Project ===" -ForegroundColor Cyan

# Temp dir
$tempDir = "$env:TEMP\prd-package"
if (Test-Path $tempDir) { Remove-Item $tempDir -Recurse -Force }
New-Item -ItemType Directory -Path "$tempDir\Product-Requirements" -Force | Out-Null

# Copy project files
Write-Host "[1/4] Copying project files..." -ForegroundColor Yellow
foreach ($item in $include) {
    $src = Join-Path $projectDir $item
    $dst = "$tempDir\Product-Requirements\$item"
    if (Test-Path $src) {
        $parent = Split-Path $dst -Parent
        if (!(Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
        Copy-Item -Path $src -Destination $dst -Recurse -Force
        Write-Host "  OK $item"
    }
}

# Include actual config.json.example (exclude .env and config.json which have secrets)
Copy-Item -Path "$projectDir\config\config.json.example" -Destination "$tempDir\Product-Requirements\config\config.json.example" -Force
Write-Host "  OK config\config.json.example"

# Copy node_modules
Write-Host "[2/4] Copying node_modules..." -ForegroundColor Yellow
$nmSrc = "$projectDir\node_modules"
$nmDst = "$tempDir\Product-Requirements\node_modules"
if (Test-Path $nmSrc) {
    Write-Host "  (this may take a while...)" -ForegroundColor Gray
    Copy-Item -Path $nmSrc -Destination $nmDst -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "  OK node_modules"
} else {
    Write-Host "  WARN node_modules not found, run 'npm install' first" -ForegroundColor Red
}

# Copy agent-browser
Write-Host "[3/4] Copying agent-browser..." -ForegroundColor Yellow
$agentSrc = "C:\Users\Administrator\AppData\Roaming\npm\node_modules\agent-browser"
$agentDst = "$tempDir\Product-Requirements\node_modules\agent-browser"
$npmDir   = "$tempDir\Product-Requirements\npm-bin"
$npmSrc   = "C:\Users\Administrator\AppData\Roaming\npm"

if (Test-Path $agentSrc) {
    Copy-Item -Path $agentSrc -Destination $agentDst -Recurse -Force
    New-Item -ItemType Directory -Path $npmDir -Force | Out-Null
    Copy-Item "$npmSrc\agent-browser*" -Destination $npmDir -Force
    Write-Host "  OK agent-browser bundled"
} else {
    Write-Host "  WARN agent-browser not found, run 'npm install -g agent-browser' first" -ForegroundColor Red
}

# Create README
Write-Host "[4/4] Creating README..." -ForegroundColor Yellow
$readme = @'
=== Product-Requirements 快速开始 ===

1. 解压后，将整个目录复制到 D:\Product-Requirements
   （或其他路径，但 Agent 规则中引用了绝对路径，建议保持一致）

2. 配置凭据：
   复制 config\config.json.example 为 config\config.json
   编辑填入你的 Confluence 用户名密码和 Figma Token

3. 注册 agent-browser（只需一次）：
   $env:PATH += ";$PWD\npm-bin"
   .\npm-bin\agent-browser.cmd install

4. 验证：
   node scripts\render_mermaid.js
   agent-browser --version

=== 打包内容 ===
- .trae/rules/    — Figma-to-PRD-Agent + Confluence-Sync-Agent
- scripts/        — 所有自动化脚本
- prd/            — PRD 文档
- figma_images/   — PRD 配图
- config/         — 配置模板（需自行填写凭据）
- node_modules/   — Node.js 依赖（离线可用）
- npm-bin/        — agent-browser CLI（离线可用）
- tessdata/ + traineddata — OCR 中文/英文语言包（离线可用）
'@

$readme | Out-File -FilePath "$tempDir\Product-Requirements\README.txt" -Encoding utf8

# Zip it
Write-Host "[Done] Creating ZIP..." -ForegroundColor Green
if (Test-Path $outputZip) { Remove-Item $outputZip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($tempDir, $outputZip)

# Cleanup
Remove-Item $tempDir -Recurse -Force

# Result
$size = [math]::Round((Get-Item $outputZip).Length / 1MB, 1)
Write-Host "`n=== Done ===" -ForegroundColor Green
Write-Host "File: $outputZip" -ForegroundColor Cyan
Write-Host "Size: $size MB" -ForegroundColor Cyan
Write-Host "Send this ZIP to colleagues. They just need to unzip and read README.txt"
