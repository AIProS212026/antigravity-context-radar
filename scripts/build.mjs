import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
const hooksDir = path.join(root, 'hooks');
const skillScriptsDir = path.join(root, 'skills', 'context-radar', 'scripts');

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(hooksDir, { recursive: true });
fs.mkdirSync(skillScriptsDir, { recursive: true });

// 1. Bundle browser UI and inject into self-contained dist/app.html
const uiResult = await esbuild.build({
  entryPoints: [path.join(root, 'src', 'ui', 'app.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  minify: true,
});

const bundledJs = uiResult.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
new Function(bundledJs);
const templateHtml = fs.readFileSync(path.join(root, 'src', 'ui', 'template.html'), 'utf8');
const finalHtml = templateHtml.replace(
  '<!-- __INLINE_SCRIPT__ -->',
  () => `<script>\n${bundledJs}\n</script>`,
);
if (finalHtml.includes('<!-- __INLINE_SCRIPT__ -->')) {
  throw new Error('Build verification failed: placeholder token still present in dist/app.html');
}
const scriptMatches = [...finalHtml.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)];
if (scriptMatches.length < 2) {
  throw new Error(`Build verification failed: expected >= 2 <script> blocks, found ${scriptMatches.length}`);
}
for (const [, body] of scriptMatches) {
  new Function(body);
}
fs.writeFileSync(path.join(distDir, 'app.html'), finalHtml, 'utf8');

// 2. Bundle MCP server to dist/server.cjs (no runtime node_modules required)
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'server.mjs')],
  outfile: path.join(distDir, 'server.cjs'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
});

// 3. Bundle timing + sound hook into hooks/record_timing.mjs (zero external imports)
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'hook_timing.mjs')],
  outfile: path.join(hooksDir, 'record_timing.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
});

// 4. Bundle standalone CLI helper into skills/context-radar/scripts/radar_report.mjs
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'cli.mjs')],
  outfile: path.join(skillScriptsDir, 'radar_report.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
});

console.log(
  'Built dist/app.html, dist/server.cjs, hooks/record_timing.mjs, and skills/context-radar/scripts/radar_report.mjs',
);
