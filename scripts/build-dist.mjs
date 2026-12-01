import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EXPORT_ITEMS = [
  'index.html',
  '_redirects',
  'netlify.toml',
  'netlify',
  'package.json',
  '.env.example',
  'README.md',
  'server.js',
  'lib',
  'data',
  'pages',
  'css',
  'js',
  'assets',
];

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === 'node_modules') continue;
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function buildTarget(targetName) {
  const targetDir = path.join(ROOT_DIR, targetName);
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  for (const item of EXPORT_ITEMS) {
    const src = path.join(ROOT_DIR, item);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required item for packaging: ${item}`);
    }
    copyRecursive(src, path.join(targetDir, item));
  }
}

buildTarget('dist');
buildTarget('xcm-store');
console.log('XCM Store packaged into dist/ and xcm-store/ (Vanilla HTML5/CSS3/JS + Node backend + Netlify bridge).');
