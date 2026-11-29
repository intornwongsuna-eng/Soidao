// Serve dist/ exactly like Render will: same headers (read from render.yaml) and the SPA rewrite.
// Use it to check the production build locally:  npm run build && node scripts/serve-prod.mjs
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT || 4173);
const yaml = readFileSync(new URL('../render.yaml', import.meta.url), 'utf-8');

// tiny parser for the "headers:" list in render.yaml (path / name / value triples)
const rules = [];
for (const m of yaml.matchAll(/- path: (\S+)\s+name: ([^\n]+)\s+value: ([^\n]+)/g)) {
  rules.push({ path: m[1], name: m[2].trim(), value: m[3].trim().replace(/^"(.*)"$/, '$1') });
}
const matches = (pattern, url) => pattern.endsWith('*') ? url.startsWith(pattern.slice(0, -1)) : url === pattern;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

createServer((req, res) => {
  let url = decodeURI((req.url || '/').split('?')[0]);
  let file = normalize(join(root, url));
  if (!file.startsWith(normalize(root)) || !existsSync(file) || statSync(file).isDirectory()) { url = '/index.html'; file = join(root, 'index.html'); }
  for (const r of rules) if (matches(r.path, url)) res.setHeader(r.name, r.value);
  res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
}).listen(port, () => console.log(`production build on http://localhost:${port} with ${rules.length} headers from render.yaml`));
