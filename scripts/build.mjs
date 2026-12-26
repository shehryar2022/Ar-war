import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');
const apiDir = path.join(root, 'api');

const filesToCheck = [path.join(root, 'server.js')];
if (fs.existsSync(apiDir)) {
  for (const entry of fs.readdirSync(apiDir)) {
    if (entry.endsWith('.js')) filesToCheck.push(path.join(apiDir, entry));
  }
}

for (const file of filesToCheck) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

const source=fs.readFileSync(path.join(root,'index.html'),'utf8');
if(!source.includes(fs.readFileSync(path.join(root,'game.js'),'utf8')))throw Error('Embedded game logic does not match game.js');
for(const match of source.matchAll(/data-module="([^"]+)">([\s\S]*?)<\/script>/g)){
  execFileSync(process.execPath,['--input-type=module','--check'],{input:match[2]});
}
for(const item of JSON.parse(fs.readFileSync(path.join(publicDir,'manifest.webmanifest'),'utf8')).icons){
  if(!fs.existsSync(path.join(publicDir,item.src)))throw Error('Missing PWA icon '+item.src);
}
execFileSync(process.execPath,['--check',path.join(publicDir,'sw.js')]);
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

fs.copyFileSync(path.join(root, 'index.html'), path.join(distDir, 'index.html'));

if (fs.existsSync(publicDir)) {
  fs.cpSync(publicDir, distDir, { recursive: true });
}

console.log(`Built Strikebeam AR static bundle in ${distDir}`);
await import('./offline.mjs');
