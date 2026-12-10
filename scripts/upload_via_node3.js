// Upload images as Confluence attachments with CSRF token (fixed)
const http = require('http');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

// Load config
const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
const { host, username, password } = config.confluence;

// pageId 从命令行参数传入：node upload_via_node3.js <pageId> [maxWidth]
const pageId = process.argv[2];
const maxWidth = parseInt(process.argv[3]) || 700; // default 700px
if (!pageId) {
  console.error('用法: node upload_via_node3.js <pageId> [maxWidth]');
  console.error('示例: node upload_via_node3.js 93931037 500');
  process.exit(1);
}

const HOST = host;
const PAGE_ID = pageId;
const imageDir = path.join(__dirname, '..', 'figma_images');
const tempDir = path.join(__dirname, '..', 'figma_images', '_temp_resized');

// Ensure temp directory exists
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

// Resize image with sharp before uploading
async function resizeImage(filePath, outputPath, targetWidth) {
  const metadata = await sharp(filePath).metadata();
  const srcWidth = metadata.width;
  
  if (srcWidth <= targetWidth) {
    // No resize needed, keep original (≤800px)
    fs.copyFileSync(filePath, outputPath);
    return { resized: false, srcWidth, finalWidth: srcWidth };
  }
  
  // Resize to target width, maintain aspect ratio (>800px → 700px)
  await sharp(filePath)
    .resize(targetWidth, null, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toFile(outputPath);
  
  return { resized: true, srcWidth, finalWidth: targetWidth };
}

function httpGet(cookie, urlPath) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: HOST,
      path: urlPath,
      method: 'GET',
      headers: { 'Cookie': cookie }
    };
    http.get(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

function login() {
  return new Promise((resolve, reject) => {
    const postData = `os_username=${username}&os_password=${password}`;
    const options = {
      hostname: HOST,
      path: '/dologin.action',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    const req = http.request(options, (res) => {
      const setCookie = res.headers['set-cookie'];
      if (setCookie) {
        const cookies = setCookie.map(c => c.split(';')[0]).join('; ');
        resolve(cookies);
      } else {
        reject(new Error('No cookies'));
      }
      res.resume();
    });
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

function uploadFile(cookie, filePath, atlToken) {
  return new Promise((resolve, reject) => {
    const fileName = path.basename(filePath);
    const fileContent = fs.readFileSync(filePath);
    const boundary = '----' + Date.now() + Math.random().toString(36).slice(2);
    const CRLF = '\r\n';
    
    // Build multipart body: file + atl_token
    let body = '';
    // File part
    body += '--' + boundary + CRLF;
    body += 'Content-Disposition: form-data; name="file_0"; filename="' + fileName + '"' + CRLF;
    body += 'Content-Type: image/png' + CRLF;
    body += CRLF;
    const headerBuf = Buffer.from(body, 'utf8');
    
    // Token part  
    let tokenPart = CRLF;
    tokenPart += '--' + boundary + CRLF;
    tokenPart += 'Content-Disposition: form-data; name="atl_token"' + CRLF;
    tokenPart += CRLF;
    tokenPart += atlToken + CRLF;
    tokenPart += '--' + boundary + '--' + CRLF;
    const footerBuf = Buffer.from(tokenPart, 'utf8');
    
    const fullBody = Buffer.concat([headerBuf, fileContent, footerBuf]);

    const options = {
      hostname: HOST,
      path: '/pages/doattachfile.action?pageId=' + PAGE_ID,
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data; boundary=' + boundary,
        'Content-Length': fullBody.length,
        'Cookie': cookie
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        console.log('Upload ' + fileName + ' status:', res.statusCode);
        if (res.statusCode === 302 || res.statusCode === 200) {
          console.log('  SUCCESS!');
          resolve();
        } else {
          console.log('  FAILED. Response:', data.substring(0, 300));
          reject(new Error('Upload failed'));
        }
      });
    });
    req.on('error', reject);
    req.write(fullBody);
    req.end();
  });
}

async function main() {
  try {
    const cookie = await login();
    console.log('Logged in');
    
    // Get attachments page to extract CSRF token
    const html = await httpGet(cookie, '/pages/viewpageattachments.action?pageId=' + PAGE_ID);
    
    // Extract atl_token
    const tokenMatch = html.match(/atl_token[^>]*value=["']([^"']+)["']/);
    const atlToken = tokenMatch ? tokenMatch[1] : '';
    console.log('ATL Token:', atlToken.substring(0, 40) + (atlToken.length > 40 ? '...' : ''));
    
    if (!atlToken) {
      console.log('Could not find atl_token!');
      return;
    }
    
    // Step 1: Resize images before uploading
    console.log(`\nResizing images to max ${maxWidth}px width...`);
    const allFiles = fs.readdirSync(imageDir)
      .filter(f => f.endsWith('.png') || f.endsWith('.svg') || f.endsWith('.jpg'))
      .map(f => path.join(imageDir, f))
      .filter(f => fs.statSync(f).isFile());
    
    const resizedFiles = [];
    for (const filePath of allFiles) {
      const fileName = path.basename(filePath);
      // Skip files already in temp directory
      if (filePath.includes('_temp_resized')) continue;
      
      const tempPath = path.join(tempDir, fileName);
      try {
        const result = await resizeImage(filePath, tempPath, maxWidth);
        const action = result.resized ? `resized ${result.srcWidth}→${result.finalWidth}px` : `kept ${result.srcWidth}px`;
        console.log(`  ${fileName}: ${action}`);
        resizedFiles.push(tempPath);
      } catch (e) {
        console.log(`  ${fileName}: resize failed (${e.message}), using original`);
        resizedFiles.push(filePath);
      }
    }
    
    // Step 2: Upload resized files
    console.log(`\nUploading ${resizedFiles.length} files...`);
    for (const f of resizedFiles) {
      await uploadFile(cookie, f, atlToken);
    }
    
    // Step 3: Cleanup temp files
    console.log('\nCleaning up temp files...');
    for (const f of resizedFiles) {
      if (f.startsWith(tempDir)) {
        try { fs.unlinkSync(f); } catch (e) {}
      }
    }
    try { fs.rmdirSync(tempDir); } catch (e) {}
    
    // Verify
    console.log('\nVerifying attachments...');
    const verHtml = await httpGet(cookie, '/rest/api/content/' + PAGE_ID + '/child/attachment');
    try {
      const data = JSON.parse(verHtml);
      console.log('Total attachments:', data.results.length);
      data.results.forEach(a => console.log(' -', a.title));
    } catch(e) {
      console.log('Verify error:', e.message);
    }
    
  } catch (err) {
    console.error('Error:', err.message);
  }
}

main();
