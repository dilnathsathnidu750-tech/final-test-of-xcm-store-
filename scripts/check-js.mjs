import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const jsTargets = [];

function collectJs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === 'xcm-store' || entry === 'storage') continue;
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      collectJs(full);
    } else if (entry.endsWith('.js') || entry.endsWith('.mjs')) {
      jsTargets.push(full);
    }
  }
}

const serverFile = path.join(ROOT_DIR, 'server.js');
if (fs.existsSync(serverFile)) jsTargets.push(serverFile);
collectJs(path.join(ROOT_DIR, 'lib'));
collectJs(path.join(ROOT_DIR, 'js'));
collectJs(path.join(ROOT_DIR, 'netlify'));
collectJs(path.join(ROOT_DIR, 'scripts'));

const FORBIDDEN_PATTERNS = [
  /firebase-firestore\.js/i,
  /firebase-storage\.js/i,
  /firebase-functions\.js/i,
];

for (const file of jsTargets) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  const src = fs.readFileSync(file, 'utf8');
  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.test(src)) {
      throw new Error(`Forbidden Firestore/Storage/Functions import found in ${path.relative(ROOT_DIR, file)}: ${pat}`);
    }
  }
}

console.log(`Syntax & architecture check passed for ${jsTargets.length} JavaScript files (zero Firestore/Storage imports).`);
