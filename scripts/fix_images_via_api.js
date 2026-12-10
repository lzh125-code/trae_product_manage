const http = require('http');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

// Load config
const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
const { host, username, password } = config.confluence;

// pageId 从命令行参数传入
const pageId = process.argv[2];
if (!pageId) {
  console.error('用法: node fix_images_via_api.js <pageId>');
  console.error('示例: node fix_images_via_api.js 93931037');
  process.exit(1);
}

const base64 = Buffer.from(`${username}:${password}`).toString('base64');

function getStorage() {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: host,
      path: `/rest/api/content/${pageId}?expand=body.storage,version`,
      method: 'GET',
      headers: { 'Authorization': `Basic ${base64}` }
    };
    http.get(opts, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        const d = JSON.parse(data);
        resolve(d);
      });
    }).on('error', reject);
  });
}

function updatePage(doc) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      id: doc.id,
      type: 'page',
      title: doc.title,
      version: { number: doc.version.number + 1 },
      body: {
        storage: {
          value: doc.body.storage.value,
          representation: 'storage'
        }
      }
    });

    const opts = {
      hostname: host,
      path: `/rest/api/content/${pageId}`,
      method: 'PUT',
      headers: {
        'Authorization': `Basic ${base64}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    };
    const req = http.request(opts, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const d = JSON.parse(data);
          resolve({ status: res.statusCode, data: d });
        } catch(e) {
          resolve({ status: res.statusCode, raw: data.substring(0, 500) });
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

/**
 * Convert an HTML string to Confluence-compatible XHTML storage format.
 * This handles all the tricky XHTML requirements of Confluence's XML parser.
 */
function htmlToConfluenceStorage(htmlContent) {
  // Extract body content
  const bodyMatch = htmlContent.match(/<body>([\s\S]*)<\/body>/);
  if (!bodyMatch) {
    console.error('Could not find <body> in HTML file');
    process.exit(1);
  }
  let content = bodyMatch[1];

  // --- Step 1: Self-close all XHTML void elements ---
  // These tags MUST be self-closed in Confluence storage format
  const voidElements = ['hr', 'br', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr'];
  for (const tag of voidElements) {
    // Match opening tag that is NOT already self-closed
    const regex = new RegExp(`<${tag}(\\s[^>]*)?(?<!/)>`, 'gi');
    content = content.replace(regex, (match) => {
      // Insert / before the closing >
      return match.slice(0, -1) + ' />';
    });
  }

  // --- Step 2: Remove style attributes from all tags ---
  // Confluence storage format doesn't accept style attributes
  content = content.replace(/\s+style="[^"]*"/gi, '');

  // --- Step 3: Replace <img> tags with Confluence <ac:image> format ---
  // IMPORTANT: URL-decode the filename because Confluence stores attachments
  // with original (non-URL-encoded) filenames (e.g. "交易" not "%E4%BA%A4%E6%98%93")
  // Read actual image dimensions and set display width in tiers:
  //   source width > 800px → display 700px
  //   source width <= 800px → no width attr (keep original)
  const imageDir = path.join(__dirname, '..', 'figma_images');
  const widthCache = {}; // cache to avoid reading same file twice

  function getDisplayWidth(filename) {
    if (widthCache[filename] !== undefined) return widthCache[filename];
    try {
      const filePath = path.join(imageDir, filename);
      if (fs.existsSync(filePath)) {
        const srcWidth = getPngWidthSync(filePath);
        if (srcWidth) {
          let displayWidth;
          if (srcWidth > 800) {
            displayWidth = 700;
          } else {
            displayWidth = null; // keep original
          }
          console.log(`  ${filename}: source=${srcWidth}px → display=${displayWidth || 'original'}px`);
          widthCache[filename] = displayWidth;
          return displayWidth;
        }
      }
    } catch (e) {
      console.log(`  ${filename}: could not read dimensions (${e.message}), using default 700px`);
    }
    widthCache[filename] = 700;
    return 700;
  }

  // Sync PNG width reader (reads IHDR chunk from PNG file header)
  function getPngWidthSync(filePath) {
    try {
      const fd = fs.openSync(filePath, 'r');
      const buf = Buffer.alloc(24);
      fs.readSync(fd, buf, 0, 24, 0);
      fs.closeSync(fd);
      // PNG signature: 8 bytes, then IHDR chunk starts at offset 8
      // Width is at bytes 16-19 (big-endian uint32)
      const width = buf.readUInt32BE(16);
      if (width > 0 && width < 100000) return width;
      return null;
    } catch (e) {
      return null;
    }
  }

  content = content.replace(
    /<img[^>]*src="http:\/\/files\.wdcmall\.com\/download\/attachments\/\d+\/([^"]+)"[^>]*\/?>/g,
    (match, filename) => {
      const decodedFilename = decodeURIComponent(filename);
      const displayWidth = getDisplayWidth(decodedFilename);
      const widthAttr = displayWidth ? ` width="${displayWidth}"` : '';
      return `<ac:image${widthAttr}><ri:attachment ri:filename="${decodedFilename}" /></ac:image>`;
    }
  );

  // --- Step 4: Ensure <ac:image> is well-formed ---
  // Make sure there's no extra whitespace or attributes in <ac:image>
  content = content.replace(/<ac:image\s*>/g, '<ac:image>');

  // --- Step 5: Clean up any remaining issues ---
  // Remove empty paragraphs (optional, but keeps content clean)
  content = content.replace(/<p>\s*<\/p>/g, '');

  // --- Step 6: NEW - Handle the mermaid code block ---
  // Confluence's XHTML parser may choke on arrow symbols like -->
  // inside <pre><code> blocks. Replace --> with a safe alternative
  // inside code blocks. Actually, &gt; is already encoded, so this should be fine.
  // But let's double-check the mermaid content doesn't have raw < or >
  // that could be interpreted as XML tags.
  content = content.replace(
    /(<pre><code[^>]*>)([\s\S]*?)(<\/code><\/pre>)/gi,
    (match, openTag, codeContent, closeTag) => {
      // In the code content, &gt; and &lt; are already HTML-encoded by marked
      // But we should check for any unescaped < or > that could cause XML parsing issues
      return openTag + codeContent + closeTag;
    }
  );

  const imageCount = (content.match(/ri:attachment/g) || []).length;
  console.log(`Replaced ${imageCount} image references`);
  
  // Print first 200 chars of content for debugging
  console.log('Content starts with:', content.substring(0, 200).replace(/\n/g, '\\n'));

  return content;
}

async function main() {
  console.log('Reading generated HTML...');
  const htmlPath = path.join(__dirname, '..', 'prd_preview_v2.html');
  let htmlContent = fs.readFileSync(htmlPath, 'utf8');

  // Convert to Confluence storage format
  let content = htmlToConfluenceStorage(htmlContent);

  // Get current Confluence page to get version number and current format
  console.log('Fetching current page info...');
  const doc = await getStorage();
  console.log('Current title:', doc.title, '| version:', doc.version.number);
  
  // DEBUG: Show first 500 chars of current storage content
  console.log('\n--- Current page storage (first 500 chars) ---');
  console.log(doc.body.storage.value.substring(0, 500));
  console.log('--- End current storage ---\n');

  // Set the new content
  doc.body.storage.value = content;

  console.log('Updating page...');
  const result = await updatePage(doc);
  console.log('Update result:', JSON.stringify(result.data ? {
    status: result.status,
    version: result.data.version?.number,
    statusCode: result.status
  } : result));

  if (result.status === 200) {
    console.log('SUCCESS! Page updated');
  } else {
    console.log('FAILED!');
    if (result.data) console.log(JSON.stringify(result.data, null, 2));
    if (result.raw) console.log('Raw response:', result.raw);
    
    // If failed, try to show what's at around line 604 of content
    console.log('\n--- Content around line 604 (debugging) ---');
    const lines = content.split('\n');
    const startLine = Math.max(0, Math.min(lines.length - 10, 595));
    for (let i = startLine; i < Math.min(lines.length, startLine + 20); i++) {
      console.log(`${i + 1}: ${lines[i].substring(0, 200)}`);
    }
    console.log('--- End context ---');
    console.log(`Total lines in content: ${lines.length}`);
  }
}

main().catch(console.error);
