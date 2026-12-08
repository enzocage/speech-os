import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const targetRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'live-html-canvas');

const COPY_ITEMS = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  path.join('assets', 'logo.svg'),
  path.join('rules', 'AGENTS.md'),
  path.join('skills', 'live-html-editor', 'SKILL.md'),
  path.join('hooks', 'inject_attention.mjs'),
  path.join('hooks', 'clear_busy.mjs'),
  path.join('server', 'dist', 'server.cjs'),
  path.join('app', 'dist', 'index.html'),
];

for (const relPath of COPY_ITEMS) {
  const src = path.join(projectRoot, relPath);
  if (!fs.existsSync(src)) {
    throw new Error(`Fehlende Build-/Plugin-Datei: ${src} (bitte zuerst npm run build ausführen).`);
  }
}

fs.mkdirSync(targetRoot, { recursive: true });

for (const relPath of COPY_ITEMS) {
  const src = path.join(projectRoot, relPath);
  const dst = path.join(targetRoot, relPath);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

console.log(`Deployed live-html-canvas (${COPY_ITEMS.length} Dateien) -> ${targetRoot}`);
