/**
 * Chrome plėtinio (pletinys/) prekės atpažinimo failas pletinys/extract.js iš src/lib/import-extract.ts.
 * Paleidimas: npm run pletinys (po import-extract.ts pakeitimų). Žr. docs/importas.md.
 */
import fs from 'node:fs';
import ts from 'typescript';

const src = fs.readFileSync('src/lib/import-extract.ts', 'utf8').replace(/^export /gm, '');
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2019, removeComments: true } }).outputText;
fs.writeFileSync('pletinys/extract.js', `/* SUGENERUOTA iš src/lib/import-extract.ts (npm run pletinys) – neredaguokite */\n${js}`);
console.log('pletinys/extract.js atnaujintas');
