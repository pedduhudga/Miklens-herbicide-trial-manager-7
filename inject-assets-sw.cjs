const fs = require('fs');
const path = require('path');

function walkDir(dir, fileList = []) {
  const files = fs.readdirSync(dir);
  files.forEach(file => {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      walkDir(filePath, fileList);
    } else {
      fileList.push(filePath);
    }
  });
  return fileList;
}

const distDir = path.join(__dirname, 'dist');
if (!fs.existsSync(distDir)) {
  console.error('Error: dist directory does not exist. Run vite build first.');
  process.exit(1);
}

// Gather all files in dist
const allFiles = walkDir(distDir);

const ON_DEMAND_CHUNK_PREFIXES = [
  'vendor-pdf',
  'vendor-excel',
  'vendor-pptx',
  'vendor-docx',
  'vendor-ai',
  'vendor-charts',
  'vendor-qr',
  'pdfReportRenderer',
  'excelReportRenderer',
  'docxReportRenderer',
  'pptxReportRenderer',
  'institutionalReportRenderer',
  'institutionalReportBridge',
  'trialReports',
  'advancedReportGenerator',
  'largeScaleReportService',
  'projectGreenhousePdf',
  'compareReports',
  'statsExporter',
  'armExporter',
];

const ON_DEMAND_FILES = new Set([
  'field_banner.jpg',
]);

// Filter out files we don't want to precache upfront (sourcemaps, sw.js, and heavy on-demand report/AI/chart/QR chunks)
const assetsToCache = allFiles
  .map(file => path.relative(distDir, file).replace(/\\/g, '/'))
  .filter(file => {
    // Don't cache sourcemaps or service worker itself
    if (file.endsWith('.map')) return false;
    if (file === 'sw.js') return false;
    // Exclude heavy lazy report/office/AI/chart/QR chunks from upfront SW precache (cached on first use by cacheFirstImmutable)
    const baseName = path.posix.basename(file);
    if (ON_DEMAND_FILES.has(baseName)) return false;
    if (ON_DEMAND_CHUNK_PREFIXES.some(prefix => baseName.startsWith(`${prefix}-`) || baseName.startsWith(`${prefix}.`))) {
      return false;
    }
    return true;
  });

// Format as relative paths matching base url
const cacheList = [
  './',
  './index.html',
  './manifest.json',
  ...assetsToCache.map(file => `./${file}`)
];

// De-duplicate
const uniqueCacheList = [...new Set(cacheList)];

// Update sw.js in dist
const swPath = path.join(distDir, 'sw.js');
if (fs.existsSync(swPath)) {
  let swContent = fs.readFileSync(swPath, 'utf8');
  
  // Replace the STATIC_ASSETS array definition
  const staticAssetsRegex = /const\s+STATIC_ASSETS\s*=\s*\[[\s\S]*?\];/;
  const newArrayCode = `const STATIC_ASSETS = ${JSON.stringify(uniqueCacheList, null, 2)};`;
  swContent = swContent.replace(staticAssetsRegex, newArrayCode);

  // Bump cache version with build timestamp so client auto-detects new release
  const buildTimestamp = Date.now();
  swContent = swContent.replace(/const\s+CACHE_NAME\s*=\s*['"][^'"]+['"];/, `const CACHE_NAME = 'trial-manager-v3.0.${buildTimestamp}';`);
  swContent = swContent.replace(/const\s+STATIC_CACHE\s*=\s*['"][^'"]+['"];/, `const STATIC_CACHE = 'static-v3.0.${buildTimestamp}';`);
  swContent = swContent.replace(/const\s+DYNAMIC_CACHE\s*=\s*['"][^'"]+['"];/, `const DYNAMIC_CACHE = 'dynamic-v3.0.${buildTimestamp}';`);
  swContent = swContent.replace(/const\s+IMAGE_CACHE\s*=\s*['"][^'"]+['"];/, `const IMAGE_CACHE = 'images-v3.0.${buildTimestamp}';`);

  fs.writeFileSync(swPath, swContent, 'utf8');
  console.log(`🚀 Successfully injected ${uniqueCacheList.length} assets and stamped v3.0.${buildTimestamp} into dist/sw.js for full offline support!`);
} else {
  console.error('Error: dist/sw.js not found!');
  process.exit(1);
}
