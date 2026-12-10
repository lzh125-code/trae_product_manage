
const fs = require('fs');
const path = require('path');

// Read the full Figma response
const figmaData = JSON.parse(fs.readFileSync(path.join(__dirname, 'figma_full_response.json'), 'utf8'));

function extractText(node) {
  if (node.type === 'TEXT' && node.characters) {
    return node.characters;
  }
  if (node.children) {
    return node.children.map(extractText).filter(t => t).join(' ');
  }
  return null;
}

function findFrames(node, frames = []) {
  if (node.type === 'FRAME' || node.type === 'INSTANCE') {
    frames.push({
      id: node.id,
      name: node.name,
      type: node.type,
      width: node.absoluteBoundingBox?.width,
      height: node.absoluteBoundingBox?.height,
      x: node.absoluteBoundingBox?.x,
      y: node.absoluteBoundingBox?.y,
      text: extractText(node),
      children: node.children ? node.children.length : 0
    });
  }
  if (node.children) {
    node.children.forEach(child =&gt; findFrames(child, frames));
  }
  return frames;
}

function findAllTextNodes(node, texts = []) {
  if (node.type === 'TEXT' &amp;&amp; node.characters) {
    texts.push({
      id: node.id,
      text: node.characters,
      fontSize: node.style?.fontSize,
      fontWeight: node.style?.fontWeight,
      x: node.absoluteBoundingBox?.x,
      y: node.absoluteBoundingBox?.y,
      width: node.absoluteBoundingBox?.width,
      height: node.absoluteBoundingBox?.height
    });
  }
  if (node.children) {
    node.children.forEach(child =&gt; findAllTextNodes(child, texts));
  }
  return texts;
}

function analyzeLayout(node, depth = 0) {
  const indent = '  '.repeat(depth);
  let result = '';
  
  if (node.name &amp;&amp; !node.name.includes('Vector') &amp;&amp; !node.name.includes('SVG')) {
    result += `${indent}- ${node.name} (${node.type})\n`;
    
    if (node.type === 'TEXT' &amp;&amp; node.characters) {
      result += `${indent}  Text: "${node.characters}"\n`;
    }
  }
  
  if (node.children) {
    node.children.forEach(child =&gt; {
      result += analyzeLayout(child, depth + 1);
    });
  }
  
  return result;
}

// Main analysis
console.log('=== Figma Design Analysis ===\n');
console.log(`File Name: ${figmaData.name}`);
console.log(`Last Modified: ${figmaData.lastModified}`);
console.log(`Version: ${figmaData.version}\n`);

// Find all frames
const frames = findFrames(figmaData.document);
console.log(`=== Found ${frames.length} Frames ===`);
frames.slice(0, 20).forEach(f =&gt; {
  console.log(`- ${f.name} [${f.type}] - ${f.width}x${f.height}`);
  if (f.text &amp;&amp; f.text.length &gt; 50) {
    console.log(`  Text: ${f.text.substring(0, 50)}...`);
  } else if (f.text) {
    console.log(`  Text: ${f.text}`);
  }
});

// Find all text nodes
const textNodes = findAllTextNodes(figmaData.document);
console.log(`\n=== Found ${textNodes.length} Text Nodes ===`);
textNodes.forEach(t =&gt; {
  console.log(`- "${t.text}" (${t.fontSize}px, weight: ${t.fontWeight})`);
});

// Analyze layout structure
console.log('\n=== Layout Structure ===');
console.log(analyzeLayout(figmaData.document));

// Save detailed analysis
const analysis = {
  fileInfo: {
    name: figmaData.name,
    lastModified: figmaData.lastModified,
    version: figmaData.version
  },
  frames: frames,
  textNodes: textNodes
};

fs.writeFileSync(path.join(__dirname, 'figma_analysis.json'), JSON.stringify(analysis, null, 2), 'utf8');
console.log('\nAnalysis saved to figma_analysis.json');
