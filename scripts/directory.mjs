import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import express from 'express';
import {WebSocketServer} from 'ws';
import {fileURLToPath,pathToFileURL} from 'node:url';

export function directory(server){
 const rooms=new Map(),wss=new WebSocketServer({server,path:'/wifi',maxPayload:16000,perMessageDeflate:false,
  verifyClient:({origin,req})=>origin==='https://strikebeam-ar.vercel.app'||origin===(req.socket.encrypted?'https://':'http://')+req.headers.host});
 function send(s,msg){if(s?.readyState===1&&s.bufferedAmount<64000)s.send(JSON.stringify(msg))}
 function list(){
  const rows=[...rooms.values()].filter(r=>r.public).map(({code,name,teams,count,busy})=>({code,name,teams,count,busy}));
  for(const s of wss.clients)if(!s.room&&!s.target)send(s,{k:'list',rows});
 }
 function clear(r,error){
  if(!r?.guest)return;
  const g=r.guest;clearTimeout(r.timer);r.guest=null;g.target=null;r.busy=false;
  if(error){send(g,{k:'error',error});send(r.host,{k:'cancel'})}
  list();
 }
 const pulse=setInterval(()=>{for(const s of wss.clients){if(!s.live)s.terminate();else{s.live=false;s.ping()}}},10000);
 wss.on('close',()=>clearInterval(pulse));
 wss.on('connection',s=>{
  if(wss.clients.size>80)return s.close();
  s.live=true;s.on('pong',()=>s.live=true);s.on('error',()=>s.terminate());
  let since=0,n=0;
  const fail=error=>send(s,{k:'error',error});
  s.on('close',()=>{
   if(s.room){rooms.delete(s.room.code);clear(s.room,'Room closed');list()}
   else if(s.target)clear(s.target,'Guest left');
  });
  s.on('message',(buf,binary)=>{
   if(Date.now()-since>1000){since=Date.now();n=0}
   if(binary||++n>18)return s.close();
   let m;try{m=JSON.parse(buf.toString())}catch{return s.close()}
   if(!m||typeof m.k!=='string')return s.close();
   if(!s.room&&!s.target){
    if(m.k==='create'&&rooms.size<32&&typeof m.name==='string'&&/^[a-zA-Z0-9 _-]{1,14}$/.test(m.name)&&typeof m.teams==='boolean'&&typeof m.public==='boolean'){
     let code;do{code=randomBytes(4).toString('hex').toUpperCase()}while(rooms.has(code));
     s.room={host:s,code,name:m.name,public:m.public,teams:m.teams,count:1,busy:false};
     rooms.set(code,s.room);send(s,{k:'created',code});list();return;
    }
    if(m.k==='join'){
     const r=rooms.get(m.code);
     if(!r)return fail('Room unavailable');
     if(r.busy||r.count>=10)return fail('Room busy or full. Try again shortly.');
     s.target=r;r.guest=s;r.busy=true;r.step='offer';r.timer=setTimeout(()=>clear(r,'Request expired'),65000);
     send(r.host,{k:'request'});list();return;
    }
    return fail('Cannot create room');
   }
   const r=s.room||s.target;
   if(s.room&&m.k==='count'&&Number.isInteger(m.count)&&m.count>=1&&m.count<=10){
    r.count=m.count;list();return;
   }
   if(!r.guest)return;
   if(m.k==='cancel')return clear(r,'Connection cancelled');
   if(s.room&&m.k==='done')return clear(r);
   if(m.k===r.step&&((s.room&&m.k==='offer')||(s.target&&m.k==='answer'))&&typeof m.code==='string'&&/^SB4\.[a-zA-Z0-9+/=]{40,12000}$/.test(m.code)){
    r.step=s.room?'answer':'waiting';send(s.room?r.guest:r.host,{k:m.k,code:m.code});
   }
  });
  list();
 });
 return wss;
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const app=express();app.use(express.static(fileURLToPath(new URL('../dist/',import.meta.url)),{maxAge:0}));
 const {LAN_KEY,LAN_CERT,PORT}=process.env;
 const server=LAN_KEY&&LAN_CERT?https.createServer({key:fs.readFileSync(LAN_KEY),cert:fs.readFileSync(LAN_CERT)},app):http.createServer(app);
 directory(server);
 server.listen(PORT||8443,LAN_KEY&&LAN_CERT?'0.0.0.0':'127.0.0.1',()=>console.log(LAN_KEY&&LAN_CERT?'LAN HTTPS on port '+(PORT||8443):'Loopback testing only. Set LAN_KEY and LAN_CERT to enable phones.'));
}
