const https = require('https');
const fs = require('fs');
const path = require('path');

// Configuration
// fileKey 从命令行参数传入：node fetch_figma.js <fileKey>
const fileKey = process.argv[2];
if (!fileKey) {
  console.error('用法: node fetch_figma.js <fileKey>');
  console.error('示例: node fetch_figma.js SlQADTCy39Z5ZR0Jt5Xjdc');
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
const FIGMA_TOKEN = config.figma.accessToken;

// Fetch Figma file
function fetchFigmaFile(fileKey) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.figma.com',
      port: 443,
      path: `/v1/files/${fileKey}`,
      method: 'GET',
      headers: {
        'X-Figma-Token': FIGMA_TOKEN
      }
    };

    const req = https.request(options, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        if (res.statusCode === 200) {
          try {
            resolve(JSON.parse(data));
          } catch (error) {
            reject(error);
          }
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${data}`));
        }
      });
    });

    req.on('error', (error) => {
      reject(error);
    });

    req.end();
  });
}

// Extract relevant design information
function extractDesignInfo(figmaData) {
  const info = {
    fileName: figmaData.name,
    lastModified: figmaData.lastModified,
    version: figmaData.version,
    pages: []
  };

  // Process each page
  figmaData.document.children.forEach(page => {
    const pageInfo = {
      name: page.name,
      frames: []
    };

    // Process each frame in the page
    page.children.forEach(child => {
      if (child.type === 'FRAME' || child.type === 'GROUP' || child.type === 'INSTANCE') {
        const frameInfo = {
          id: child.id,
          name: child.name,
          type: child.type,
          width: child.absoluteBoundingBox?.width,
          height: child.absoluteBoundingBox?.height,
          x: child.absoluteBoundingBox?.x,
          y: child.absoluteBoundingBox?.y,
          children: extractChildren(child.children || [])
        };
        pageInfo.frames.push(frameInfo);
      }
    });

    info.pages.push(pageInfo);
  });

  return info;
}

// Extract child elements recursively
function extractChildren(children) {
  return children.map(child => {
    const info = {
      id: child.id,
      name: child.name,
      type: child.type,
      width: child.absoluteBoundingBox?.width,
      height: child.absoluteBoundingBox?.height
    };

    if (child.children) {
      info.children = extractChildren(child.children);
    }

    // Extract text content
    if (child.type === 'TEXT' && child.characters) {
      info.text = child.characters;
      info.fontSize = child.style?.fontSize;
      info.fontWeight = child.style?.fontWeight;
    }

    // Extract component info
    if (child.type === 'INSTANCE') {
      info.componentId = child.componentId;
    }

    return info;
  });
}

// Main function
async function main() {
  try {
    console.log('Fetching Figma file...');
    const figmaData = await fetchFigmaFile(fileKey);
    
    console.log('Extracting design information...');
    const designInfo = extractDesignInfo(figmaData);
    
    // Save full response
    const fullResponsePath = path.join(__dirname, 'figma_full_response.json');
    fs.writeFileSync(fullResponsePath, JSON.stringify(figmaData, null, 2), 'utf8');
    console.log(`Full Figma response saved to: ${fullResponsePath}`);
    
    // Save extracted info
    const extractedPath = path.join(__dirname, 'figma_extracted_info.json');
    fs.writeFileSync(extractedPath, JSON.stringify(designInfo, null, 2), 'utf8');
    console.log(`Extracted design info saved to: ${extractedPath}`);
    
    console.log('\nDesign Summary:');
    console.log(`File: ${designInfo.fileName}`);
    console.log(`Pages: ${designInfo.pages.length}`);
    
    designInfo.pages.forEach(page => {
      console.log(`- ${page.name}: ${page.frames.length} frames`);
    });
    
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

main();
