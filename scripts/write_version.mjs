import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const VERSION_PATH = path.join(PUBLIC_DIR, 'version.json');

fs.mkdirSync(PUBLIC_DIR, { recursive: true });
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const payload = {
  version: pkg.version || '2.0.0',
  builtAt: new Date().toISOString(),
};
fs.writeFileSync(VERSION_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log(`Wrote ${VERSION_PATH}: ${payload.builtAt}`);
