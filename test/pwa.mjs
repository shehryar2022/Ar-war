import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const events={},removed=[],saved=new Map(),cache={add:async u=>{assert(fs.existsSync('dist'+(u==='/'?'/index.html':u)))},match:async u=>saved.get(u),put:async(u,v)=>saved.set(u,v)};
const self={location:{origin:'https://game.test'},addEventListener:(k,f)=>events[k]=f,skipWaiting(){},clients:{claim(){}}};
const caches={open:async()=>cache,keys:async()=>['unrelated','strikebeam-v2.0.1','strikebeam-v3.0.2'],delete:async k=>removed.push(k),match:cache.match};
let offline=false;
vm.runInNewContext(fs.readFileSync('dist/sw.js','utf8'),{self,caches,URL,Response,fetch:async()=>{if(offline)throw Error();return {ok:true,type:'basic',clone:()=>({body:'version3'})}}});
for(const k of ['install','activate'])await new Promise((ok,no)=>events[k]({waitUntil:p=>p.then(ok,no)}));
assert.deepEqual(removed,['strikebeam-v2.0.1']);
function get(path){let req;events.fetch({request:{url:new URL(path,self.location.origin),method:'GET',mode:'navigate'},respondWith:p=>req=p});return req}
assert(!get('/api/version'));assert(!get('https://other.test/'));await get('/');offline=true;assert.equal((await get('/')).body,'version3');
console.log('PASS PWA shell, cache scope, API bypass and offline fallback');
