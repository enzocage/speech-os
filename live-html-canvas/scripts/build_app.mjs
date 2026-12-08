import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const templatePath = path.join(rootDir, 'app', 'index.html');
const outDir = path.join(rootDir, 'app', 'dist');
const outHtmlPath = path.join(outDir, 'index.html');

const result = await esbuild.build({
  entryPoints: [path.join(rootDir, 'app', 'src', 'main.ts')],
  bundle: true,
  minify: true,
  write: false,
  outdir: outDir,
  format: 'iife',
  target: ['es2022'],
  platform: 'browser',
});

let jsCode = '';
let cssCode = '';
for (const file of result.outputFiles) {
  if (file.path.endsWith('.js')) {
    jsCode += file.text;
  } else if (file.path.endsWith('.css')) {
    cssCode += file.text;
  }
}

if (!jsCode) {
  throw new Error('esbuild produced no JavaScript bundle for app/src/main.ts');
}

// Prevent accidental premature closing of inline <script> or <style> tags.
const safeJs = jsCode.replace(/<\/script>/gi, '<\\/script>');
const safeCss = cssCode.replace(/<\/style>/gi, '<\\/style>');

let html = fs.readFileSync(templatePath, 'utf8');
html = html.replace('</head>', `  <style>\n${safeCss}\n  </style>\n</head>`);
html = html.replace(
  /<script\s+type="module"\s+src="\/src\/main\.ts"><\/script>/i,
  () => `<script>\n${safeJs}\n</script>`,
);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outHtmlPath, html, 'utf8');

const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
console.log(`Built single-file MCP App: ${path.relative(rootDir, outHtmlPath)} (${sizeKb} KB)`);
