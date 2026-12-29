import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

process.chdir(new URL('.', import.meta.url).pathname);
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/fonts', { recursive: true });
await build({ absWorkingDir: process.cwd(), entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: 'dist/app.js', legalComments: 'none' });
cpSync('src/icon.svg', 'dist/icon.svg');
// Leaflet's own styles go in front of ours (its image-based controls aren't used).
writeFileSync('dist/style.css', readFileSync('node_modules/leaflet/dist/leaflet.css', 'utf8').replace(/[^{}]*\{[^{}]*url\([^{}]*\}/g, '') + readFileSync('src/style.css', 'utf8'));
cpSync('../../web/fonts/RobotoFlex-latin.woff2', 'dist/fonts/RobotoFlex-latin.woff2');
// Stamp the page with a hash of its files so browsers never run a stale copy after an update.
const version = createHash('sha256').update(readFileSync('dist/app.js')).update(readFileSync('dist/style.css')).digest('hex').slice(0, 10);
writeFileSync('dist/index.html', readFileSync('src/index.html', 'utf8').replaceAll('__V__', version));
console.log('built dist/', version);
