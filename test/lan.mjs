import assert from 'node:assert/strict';
import {Round,create,credit} from '../offline/round.js';
import {uid,parse,encode,decode} from '../offline/link.js';
import {readFileSync} from 'node:fs';
const html=readFileSync('index.html','utf8');
const {liveCredits}=await import('data:text/javascript;base64,'+Buffer.from(html.split('data-module="catalog.js">')[1].split('</script>')[0]).toString('base64'));
const base=100000,roster=n=>Array.from({length:n},(_,i)=>({uid:uid(),name:'Ranger'+i,gun:18,spare:6}));
const setup=(n,teams=false)=>{const players=roster(n),s=create(uid(),players,teams,base-5000),r=new Round(s);return [r,...players.map(p=>p.uid)]};
const aim={x:.5,y:.5,w:.3,h:.3,conf:.92,inBox:true};
const shot=(targetUid,n,t)=>({op:'hit',n,shotId:n,lockAge:60,targetUid,t,aim,gun:18});
const noop=()=>{};
assert.throws(()=>setup(11));assert.throws(()=>setup(3,true));assert(!parse('x'.repeat(600),512));
const code={room:uid(),nonce:uid(),type:'offer',sdp:'m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 UDP 1 127.0.0.1 5000 typ host\r\n'};
assert.deepEqual(await decode(await encode(code),'offer'),code);await assert.rejects(decode('bad','offer'));
for(const count of [2,4,6,10]){
 const [r,a,...others]=setup(count);
 let n=1,t=base;
 for(const b of others){
  assert(!r.act(a,shot(b,n,t),t));r.pair(a,b);
  for(let i=0;i<3;i++){
   const p=r.s.players[a];if(!p.ammo){assert(r.act(a,{op:'reload',n:200+n*2-1,t},t));t+=3500}
   const m={...shot(b,n,t),n:200+n*2};
   if(!r.act(a,m,t))throw Error('shot '+n);
   assert(!r.act(a,m,t));r.flush(t+90,noop);n++;t+=1000;
  }
  assert(!r.act(b,shot(a,1,t),t));
 }
 assert.equal(r.s.winnerUid,a);assert.equal(r.s.players[a].kills,count-1);
 const wallet=new Map();assert.equal(credit(r.s,others[0],wallet,liveCredits),0);
 assert.equal(credit(r.s,a,wallet,liveCredits),liveCredits(true,count-1));assert.equal(credit(r.s,a,wallet,liveCredits),0);
 console.log('PASS host FFA',count,'seats and single local reward');
}
{
 const [r,a,b]=setup(2);r.pair(a,b);r.pair(b,a);
 for(let n=1;n<=3;n++){
  const t=base+n*1000;assert(r.act(a,shot(b,n,t),t));assert(r.act(b,shot(a,n,t),t+30));r.flush(t+85,noop);
 }
 assert.equal(r.s.winnerUid,'draw');assert.equal(credit(r.s,a,new Map(),liveCredits),0);
}
{
 const [r,a,b,c,d]=setup(4,true);r.pair(a,c);assert(!r.act(a,shot(c,1,base),base));
 r.pair(a,b);assert(!r.act(a,{...shot(b,1,base),n:2,aim:{...aim,x:.95}},base));
 assert(!r.act(a,{...shot(b,1,base),n:3},base+3000));
 assert(r.act(a,{...shot(b,1,base),n:4},base));r.flush(base+90,noop);
 assert(r.act(b,{op:'pill',t:base+100,n:1},base+100));assert.equal(r.s.players[b].hp,405);
 assert(r.act(a,{op:'swap',n:5,t:base+200},base+200));
 assert.equal(r.s.players[a].gun,6);assert.equal(r.s.players[a].reserve,5);
 assert(!r.act(a,{op:'kill',n:6,t:base+250},base+250));
}
for(const ms of [20,50,100,200,400]){
 const [r,a,b]=setup(2);r.pair(a,b);
 let lost=0;
 for(let i=1;i<=3;i++){
  const sent=base+i*1500,at=sent+ms+[0,10,-8,18][i];
  const m=shot(b,i,sent);
  if(i===2)lost++; // First copy lost, then reliable retransmission.
  const delivery=at+(i===2?ms:0);
  assert(r.act(a,m,delivery));assert(!r.act(a,m,delivery+10));r.flush(delivery+81,noop);
 }
 assert.equal(r.s.winnerUid,a);console.log('SIM',ms,'ms one-way + jitter,',lost,'lost then retransmitted; result OK');
}
{
 const [r,a,b]=setup(2);r.pair(a,b);
 assert.equal(r.s.players[a].hp,500);
 assert(r.act(a,shot(b,1,base),base));r.flush(base+90,noop);
 assert.equal(r.s.players[b].hp,280);
 assert(r.act(b,{op:'stim',n:1,t:base+100},base+100));assert.equal(r.s.players[b].hp,480);
 for(let i=0;i<8;i++){
  const t=base+200*(i+1);
  assert(r.act(a,{op:'swap',n:2+i,t},t));
  assert.equal(r.s.players[a].ammo,i%2?5:38);
 }
 console.log('PASS LAN 500 HP, damage, injector and 8 consecutive swaps with separate ammo');
}
