import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import WebSocket from 'ws';
import {VERSION} from '../game.js';
const port=33109,base='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:port},stdio:['ignore','pipe','inherit']});
const peers=[];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn){
 for(let i=0;i<160;i++){const x=fn();if(x)return x;await wait(25)}
 throw Error('Timeout waiting on room');
}
async function open(sessionToken){
 const w=new WebSocket('ws://127.0.0.1:'+port+'/ws');peers.push(w);
 w.emitData=(type,x={})=>w.send(JSON.stringify({type,clientVersion:VERSION,gun:18,callsign:'Ranger',...x}));
 w.action=(op,x={})=>w.emitData('room:action',{code:w.state.code,op,...x});
 w.on('message',raw=>{const m=JSON.parse(raw);if(m.state)w.state=m.state;if(m.uid){w.uid=m.uid;w.token=m.sessionToken}if(m.type==='shot:reject')w.rejected=true;if(m.type==='room:error')w.error=m.message});
 await once(w,'open');w.emitData('hello',{sessionToken});await poll(()=>w.uid);return w;
}
try{
 await once(server.stdout,'data');
 for(const route of ['/api/health','/api/version','/api/firebase-config','/api/network-info','/manifest.webmanifest','/sw.js','/'])assert.equal((await fetch(base+route)).status,200,route);
 const p=await Promise.all(Array.from({length:11},()=>open()));
 const h=p[0];h.emitData('room:create',{size:5,cap:10,visibility:'public'});await poll(()=>h.state);
 const code=h.state.code;
 for(const w of p.slice(1,10)){w.emitData('room:join',{code});await poll(()=>w.state)}
 p[10].emitData('room:join',{code});await poll(()=>p[10].error);
 const before=p[3].uid;p[3].close();await once(p[3],'close');p[3]=await open(p[3].token);p[3].emitData('room:join',{code});await poll(()=>p[3].state);assert.equal(before,p[3].uid);assert.equal(p[3].state.players[before].team,'B');
 for(const w of p.slice(0,10))w.action('ready',{ready:true});
 await poll(()=>Object.values(h.state.players).every(x=>x.ready));
 h.action('start');await poll(()=>h.state.start);await wait(4100);
 const x={shotId:1,lockAge:10,aim:{x:.5,y:.5,w:.25,h:.25,conf:.95}};
 h.action('hit',{...x,targetUid:p[2].uid});await poll(()=>h.rejected);assert.equal(h.state.players[p[2].uid].hp,100);
 h.action('hit',{...x,targetUid:p[1].uid});await poll(()=>h.state.players[p[1].uid].hp===56);
 for(const i of [1,3,5,7,9])p[i].action('leave');
 await poll(()=>h.state.winningTeam==='A');assert.equal(h.state.aliveCount,5);
 console.log('PASS Express APIs, WebSocket 5v5, seat limit, token reconnect, friendly fire, damage and team result');
}finally{peers.forEach(w=>w.terminate());server.kill()}
