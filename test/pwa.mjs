import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const events={},removed=[],saved=new Map(),cache={add:async u=>{assert(fs.existsSync('dist'+(u==='/'?'/index.html':u)))},match:async u=>saved.get(u),put:async(u,v)=>saved.set(u,v)};
const self={location:{origin:'https://game.test'},addEventListener:(k,f)=>events[k]=f,skipWaiting(){},clients:{claim(){}}};
const caches={open:async()=>cache,keys:async()=>['unrelated','strikebeam-v2.0.1','strikebeam-v3.0.1','strikebeam-v3.0.2','strikebeam-v4.1.0'],delete:async k=>removed.push(k),match:cache.match};
let offline=false;
vm.runInNewContext(fs.readFileSync('dist/sw.js','utf8'),{self,caches,URL,Response,fetch:async()=>{if(offline)throw Error();return {ok:true,type:'basic',clone:()=>({body:'version3'})}}});
for(const k of ['install','activate'])await new Promise((ok,no)=>events[k]({waitUntil:p=>p.then(ok,no)}));
assert.deepEqual(removed,['strikebeam-v2.0.1','strikebeam-v3.0.1','strikebeam-v3.0.2']);
function get(path){let req;events.fetch({request:{url:new URL(path,self.location.origin),method:'GET',mode:'navigate'},respondWith:p=>req=p});return req}
assert(!get('/api/version'));assert(!get('https://other.test/'));await get('/');offline=true;assert.equal((await get('/')).body,'version3');
console.log('PASS PWA shell, cache scope, API bypass and offline fallback');

// Exercise the same diagnostic bootstrap that runs before the game modules load.
const source=fs.readFileSync('dist/index.html','utf8').split('<script>').find(s=>s.includes('window.sbReport=report;'));
assert(source);
const nodes={},storage=new Map(),listeners={},window={};
let copied;
const context={window,innerWidth:390,innerHeight:844,console:{error(){}},navigator:{onLine:true,clipboard:{writeText:t=>copied=t}},
 localStorage:{setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)},
 document:{getElementById:k=>nodes[k]??={showModal(){this.open=true},addEventListener(){}}},
 addEventListener:(k,v)=>listeners[k]=v,setTimeout(){},clearTimeout(){}};
vm.runInNewContext(source.split('</script>')[0],context);
for(let i=0;i<44;i++)window.sbReport('Game','fault '+i);
listeners.unhandledrejection({reason:'Rejected user@example.com token=secret'});
assert.equal(nodes.faultAlert.hidden,false);
nodes.faultAlert.onclick();
await nodes.faultCopy.onclick();
assert.match(copied,/Rejected/);
assert(!/example.com|secret/.test(copied));
assert.equal(JSON.parse(storage.get('strikebeam.errors.1')).length,40);
nodes.faultClear.onclick();
assert.equal(storage.get('strikebeam.errors.1'),'[]');
console.log('PASS error alert, storage limit, redaction, copy and clear');
