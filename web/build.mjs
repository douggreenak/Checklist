import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/fonts', { recursive: true });
await build({ entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: 'dist/app.js', legalComments: 'none' });
for (const f of ['style.css', 'icon.svg']) cpSync('src/' + f, 'dist/' + f);
cpSync('fonts/RobotoFlex-latin.woff2', 'dist/fonts/RobotoFlex-latin.woff2');
// The page and the offline cache are stamped with a hash of the files, so an update replaces both together.
const version = createHash('sha256').update(readFileSync('dist/app.js')).update(readFileSync('dist/style.css')).digest('hex').slice(0, 10);
for (const f of ['index.html', 'sw.js']) writeFileSync('dist/' + f, readFileSync('src/' + f, 'utf8').replaceAll('__V__', version));
console.log('built dist/', version);
