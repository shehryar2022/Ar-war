import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import * as rtdb from 'firebase/database';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const html=readFileSync('index.html','utf8');
const code=html.split('data-module="rooms.js">')[1].split('</script>')[0];
const env=await initializeTestEnvironment({projectId:'demo-strikebeam',database:{host:'127.0.0.1',port:9022,rules:readFileSync('firebase/database.rules.json','utf8')}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async f=>{for(let j=0;j<180;j++){if(f())return;await sleep(30)}throw Error('Timeout')};
const players=[];
try{
 await env.clearDatabase();
 for(let i=0;i<4;i++){
  const uid='client'+i,db=env.authenticatedContext(uid).database();
  const {RoomClient,inject}=await import('data:text/javascript;base64,'+Buffer.from(code+'\nexport function inject(m){loaded=m;prepareLogin=async()=>m}; //'+i).toString('base64'));
  inject({auth:{currentUser:{uid}},rtdb,db});
  const c=new RoomClient({gun:18,callsign:uid},{onError:m=>console.log('Error',m),onPublicRooms:rows=>c.rows=rows});players.push(c);
  c.detectTransport=async()=>'rtdb';await c.connect();await wait(()=>c.connected);
  if(i===0)await c.createRoom({size:2,cap:4,visibility:'public'});
  else{
   await c.listPublicRooms();await wait(()=>c.rows?.length);await c.joinRoom(players[0].code);
  }
  c.sendAction('ready',{ready:true});
 }
 const [host,b,a]=players;
 await wait(()=>Object.keys(host.state.players).length===4&&Object.values(host.state.players).every(p=>p.ready));
 host.sendAction('start');await wait(()=>a.state.start>0);await sleep(4100);
 const hit={shotId:1,aim:{x:.5,y:.5,w:.3,h:.5,conf:.98},lockAge:30};
 host.sendAction('hit',{...hit,targetUid:a.uid});await sleep(200);assert.equal(a.state.players[a.uid].hp,100);
 host.sendAction('hit',{...hit,targetUid:b.uid});await wait(()=>b.state.players[b.uid].hp===56);
 b.sendAction('pill');await wait(()=>a.state.players[b.uid].hp===81);
 b.close();players[3].close();await wait(()=>host.state.winningTeam==='A');
 console.log('PASS real RTDB client listeners, public list, transactions, 2v2, hit and heal sync, exit and win');
}finally{for(const c of players)c.close();await sleep(250);await env.cleanup()}
