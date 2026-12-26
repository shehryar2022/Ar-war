import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
const dir=path.resolve('offline'),out=path.resolve('dist/lan');
fs.mkdirSync(out,{recursive:true});
const require=createRequire(path.join(dir,'package.json'));
if(!fs.existsSync(dir+'/node_modules/esbuild'))execFileSync('npm',['ci','--no-audit','--no-fund'],{cwd:dir,stdio:'inherit'});
require('esbuild').buildSync({entryPoints:['offline/lan.js'],bundle:true,platform:'browser',format:'esm',outfile:out+'/play.js',minify:true,legalComments:'inline'});
const root=dir+'/node_modules/@mediapipe/tasks-vision';
fs.copyFileSync(root+'/vision_bundle.mjs',out+'/vision_bundle.mjs');
fs.cpSync(root+'/wasm',out+'/wasm',{recursive:true});
const model=process.env.SB_POSE_FILE||dir+'/node_modules/pose.task';
if(!fs.existsSync(model)){
 const res=await fetch('https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',{signal:AbortSignal.timeout(90000)});
 if(!res.ok)throw Error('Could not download MediaPipe model');
 fs.writeFileSync(model,Buffer.from(await res.arrayBuffer()));
}
if(createHash('sha256').update(fs.readFileSync(model)).digest('hex')!=='59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a')throw Error('Unexpected pose model digest');
fs.copyFileSync(model,out+'/pose.task');
let licenses='MediaPipe Tasks Vision and pose landmarker lite, Google, Apache-2.0\n';
for(const item of fs.readdirSync(dir+'/node_modules')){
 const folder=dir+'/node_modules/'+item;
 if(item.startsWith('.')||!fs.statSync(folder).isDirectory())continue;
 const file=fs.readdirSync(folder).find(k=>/^license(\.md|\.txt)?$/i.test(k));
 if(file)licenses+='\n'+item+'\n'+fs.readFileSync(folder+'/'+file,'utf8')+'\n';
}
fs.writeFileSync(out+'/licenses.txt',licenses);
