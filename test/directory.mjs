import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {directory} from '../scripts/directory.mjs';

const server=createServer(),wss=directory(server);
server.listen(0,'127.0.0.1');
await once(server,'listening');
const address='127.0.0.1:'+server.address().port;
const send=(s,k,m={})=>s.send(JSON.stringify({k,...m}));
const read=(s,k)=>new Promise((resolve,reject)=>{
 const timer=setTimeout(()=>reject(Error('Missing '+k)),2500);
 function receive(data){
  const msg=JSON.parse(data);
  if(msg.k===k){clearTimeout(timer);s.off('message',receive);resolve(msg)}
 }
 s.on('message',receive);
});
async function seat(){
 const s=new WebSocket('ws://'+address+'/wifi',{origin:'http://'+address});
 const {rows}=await read(s,'list');
 return {s,rows};
}
try{
 for(const visible of [true,false]){
  const {s:h}=await seat();
  send(h,'create',{public:visible,name:'Ace',teams:false});
  const {code}=await read(h,'created');
  assert.match(code,/^[A-F0-9]{8}$/);
  const {s:g,rows}=await seat();
  assert.equal(rows.some(r=>r.code===code),visible);
  send(g,'join',{code:'wrong'});await read(g,'error');
  send(g,'join',{code});await read(h,'request');
  const {s:other}=await seat();
  send(other,'join',{code});assert.match((await read(other,'error')).error,/busy/);
  send(h,'cancel');await read(g,'error');
  send(g,'join',{code});await read(h,'request');
  const offer='SB4.'+'a'.repeat(55),answer='SB4.'+'b'.repeat(65);
  send(h,'offer',{code:offer});assert.equal((await read(g,'offer')).code,offer);
  send(g,'answer',{code:answer});assert.equal((await read(h,'answer')).code,answer);
  send(h,'done');send(h,'count',{count:10});
  await new Promise(r=>setTimeout(r,25));
  send(other,'join',{code});await read(other,'error');
  h.close();await once(h,'close');
  send(other,'join',{code});assert.match((await read(other,'error')).error,/unavailable/);
  g.close();other.close();
 }
 console.log('PASS LAN public/private visibility, codes, approval exchange, rejection, busy/full and cleanup');
}finally{for(const c of wss.clients)c.terminate();wss.close();server.close()}

