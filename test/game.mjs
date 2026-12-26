import assert from 'node:assert/strict';
import {change,people,view,alive,result,seat,side,damage,interval,enemy,weapons} from '../game.js';
import {readFileSync} from 'node:fs';
const html=readFileSync('index.html','utf8');
assert(html.includes(readFileSync('game.js','utf8')));
const mod=(k)=>html.split('data-module="'+k+'.js">')[1].split('</script>')[0];
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const catalog=url(mod('catalog'));
const {GUNS,newPlayer}=await import(catalog);
const {Simulation}=await import(url(mod('sim').replace('./catalog.js',catalog)));
const {Tracker,chest,visibleCenter}=await import(url(mod('vision')));
const aim={x:.5,y:.5,w:.2,h:.35,conf:.9},uid=i=>'player-'+i;
let now=Date.now(),cases=0;
function setup(size,cap,g=0){
 let s=change(null,uid(0),{gun:g},'create',now,{size,cap});
 assert(s);for(let i=1;i<cap;i++){
  assert(!change(s,uid(0),{},'start',now));
  s=change(s,uid(i),{gun:g},'join',now);
 }
 assert(!change(s,uid(99),{gun:g},'join',now));
 for(let i=0;i<cap;i++)s=change(s,uid(i),{},'ready',now,{ready:true});
 assert(!change(s,uid(1),{},'start',now));
 s=change(s,uid(0),{},'start',now);assert(s);now+=4100;return s;
}
function shot(s,i,j,opts={}){
 return change(s,uid(i),{},'hit',now,{aim,lockAge:40,targetUid:uid(j),shotId:s['p'+i].seq+1,...opts});
}
for(let size=0;size<=5;size++){
 const cap=size?2*size:10;let s=setup(size,cap,18);
 assert(!change(s,uid(0),{},'gun',now,{gun:1}));
 for(let i=0;i<cap;i++)for(let j=0;j<cap;j++){
  const next=shot(s,i,j);cases++;
  assert.equal(!!next,size?i%2!==j%2:i!==j);
  if(next)assert.equal(next['p'+j].hp,56);
 }
 assert(!shot(s,0,1,{aim:{...aim,x:.85,inBox:true}}));assert(!shot(s,0,1,{lockAge:400}));
 const team=side(s,'p0');
 for(let j=1;j<cap;j+=size?2:1){
  for(let n=0;n<3;n++){
   for(const k of alive(s))s=change(s,s[k].uid,{},'ping',now);
   if(!s.p0.ammo){s=change(s,uid(0),{},"reload",now);now+=3000}
   s=shot(s,0,j);assert(s);now+=1000;
  }
  assert(!shot(s,j,0));
 }
 assert.equal(result(s),team);assert.equal(view(s,'X').players[uid(0)].kills,size||9);
 assert(!shot(s,0,1));
}
for(const g of GUNS){
 let s=setup(1,2,g.id);assert.equal(g.mag,weapons[g.id*2]);assert.equal(Math.round(1000*g.time),weapons[g.id*2+1]);
 const hit=shot(s,0,1);assert.equal(hit.p1.hp,100-damage[g.cat]);assert(!shot(hit,0,1));
 now+=1000;assert(!shot(hit,0,1,{shotId:1}));
 const med=change(hit,uid(1),{},'pill',now);assert.equal(med.p1.hp,Math.min(100,hit.p1.hp+25));assert(!change(med,uid(1),{},'stim',now));
 s=change(hit,uid(0),{},'reload',now);assert(!shot(s,0,1));now+=4000;assert(shot(s,0,1));
 const p=newPlayer();p.gun=g.id;const sim=new Simulation(p,()=>{});sim.tick(.01,false);sim.fire();assert.equal(sim.ammo,g.mag-1);
}
for(let cap=2;cap<=10;cap++)assert.equal(people(setup(0,cap)).length,cap);
const sim=new Simulation(newPlayer(),()=>{});for(let i=0;i<60;i++)sim.tick(.02,false);assert(sim.targets.length);
const multi=new Simulation(newPlayer(),()=>{});multi.multiplayer=true;for(let i=0;i<500;i++)multi.tick(.05,false);assert(!multi.targets.length&&!multi.end);
const pose=[];for(const [k,x,y] of [[11,.35,.3],[12,.65,.3],[23,.38,.8],[24,.62,.8]])pose[k]={x,y,visibility:.92};
assert(chest([pose]));assert(!chest([pose,pose]));assert(!chest([]));
const px=new Float32Array(81).fill(1),mask={width:9,height:9,getAsFloat32Array:()=>px};assert(visibleCenter(mask));px[40]=0;assert(!visibleCenter(mask));
const t=Object.create(Tracker.prototype),color=[.8,-.4,-.4,.33];t.targets=new Map([['a',{color}],['b',{color}]]);assert(t.findMatch(color,color).ambiguous);
console.log('PASS',cases,'ordered shooter/target checks, all six formats, 36 guns, locked loadouts, healing, expiry, reload, KO, training isolation, pose and occlusion mask');

const {liveCredits,trainingCredits,missions}=await import(catalog);
assert.equal(newPlayer().balance,50);
assert.deepEqual(missions.map(m=>m[4]),[5,10,15,20,25]);
assert.deepEqual([0,1,4,9].map(n=>liveCredits(true,n)),[15,17,23,23]);
assert.deepEqual([0,1,4,9].map(n=>liveCredits(false,n)),[3,5,9,9]);
assert.equal(trainingCredits(false,0),0);
assert.equal(trainingCredits(true,100),8);
console.log('PASS capped rewards, missions and new balances');
const trainer=new Simulation(newPlayer(),()=>{});
assert.equal(trainer.health,500);
trainer.health=275;assert.equal(trainer.heal('pill'),125);
trainer.healCooldown=0;assert.equal(trainer.heal('stim'),100);assert.equal(trainer.health,500);
assert.equal(new Set(GUNS.map(g=>g.name)).size,36);
assert(!html.includes('id="localQuick"')&&!html.includes('data-do="localHost"'));
console.log('PASS 500 HP training, limited healing, unique names and clean menu');
const modeFor=async(deviceMemory,hardwareConcurrency)=>{
 const module=await import(url('const navigator={deviceMemory:'+deviceMemory+',hardwareConcurrency:'+hardwareConcurrency+'};'+mod('catalog')));
 return module.lightMode;
};
const constrained=await modeFor(2,8);
assert(constrained('Auto'));assert(!constrained('High'));assert(!constrained('Medium'));
assert((await modeFor(8,4))('Auto'));
const fast=await modeFor(8,8);
assert(!fast('Auto'));assert(fast('Low'));
assert(!(await modeFor(undefined,undefined))('Auto'));
console.log('PASS graphics auto selection and manual override');
