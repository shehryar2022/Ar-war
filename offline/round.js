import {damage,interval,weapons,validAim} from '../game.js';
export const gunOK=n=>Number.isInteger(n)&&n>=0&&n<36;
export const nameOK=n=>typeof n==='string'&&/^[A-Za-z0-9 _-]{1,14}$/.test(n)&&!!n.trim();
export const idOK=s=>typeof s==='string'&&/^L[a-f0-9]{16}$/.test(s);
export const profileOK=p=>p&&nameOK(p.name)&&gunOK(p.gun)&&gunOK(p.spare)&&p.gun!==p.spare;
export const shoot=k=>k==='hit'||k==='miss';
export const ops=['hit','miss','swap','reload','pill','stim'];
export const fresh=(m,n,t)=>Number.isSafeInteger(m.n)&&m.n>n&&Number.isSafeInteger(m.t)&&m.t>=t-1800&&m.t<=t+650;
export function profile(uid,p,slot,teams){
 if(!profileOK(p)||!idOK(uid))throw Error('Invalid player or loadout');
 return {uid,name:p.name,slot,team:teams?(slot%2?'B':'A'):null,gun:p.gun,spare:p.spare,
  ammo:weapons[2*p.gun],reserve:weapons[2*p.spare],hp:500,alive:true,kills:0,shot:0,seq:0,
  reload:0,pill:1,stim:1,healAt:0,ready:true,online:true};
}
export function create(code,roster,teams,now){
 if(roster.length<2||roster.length>10||teams&&roster.length%2||new Set(roster.map(p=>p.uid)).size!==roster.length)throw Error('Check player count');
 const players=Object.fromEntries(roster.map((p,i)=>[p.uid,profile(p.uid,p,i,teams)]));
 return {code,players,hostUid:roster[0].uid,size:teams?roster.length/2:0,rev:1,playerCount:roster.length,aliveCount:roster.length,start:now+5000,action:'start',actor:'',target:'',winnerUid:'',winningTeam:''};
}
// Resolve hits received in one short host window together. Damage is never supplied by the shooter.
export class Round{
 constructor(state){this.s=state;this.last=new Map();this.paired=new Map();this.batch=[]}
 pair(id,to){
  if(!this.s.players[id]?.alive||!this.s.players[to]?.alive||id===to)return false;
  if(!this.paired.has(id))this.paired.set(id,new Set());
  this.paired.get(id).add(to);return true;
 }
 update(action,actor,target=''){
  Object.assign(this.s,{action,actor,target,rev:this.s.rev+1});
 }
 act(id,m,t){
  const s=this.s,a=s.players[id],k=m.op;
  if(s.winnerUid||!a?.alive||!a.online||t<s.start||!ops.includes(k)||!fresh(m,this.last.get(id)||0,t))return false;
  this.last.set(id,m.n);
  const cat=Math.floor(a.gun/6),b=s.players[m.targetUid];
  if(shoot(k)){
   if(!a.ammo||a.reload>t||m.shotId!==a.seq+1||t-a.shot<interval[cat]||m.gun!==a.gun)return false;
   if(k==='hit'){
    if(!idOK(m.targetUid)||!b?.alive||!b.online||a===b||s.size&&a.team===b.team||!this.paired.get(id)?.has(b.uid))return false;
    if(!Number.isFinite(m.lockAge)||m.lockAge<0||m.lockAge>=280||!validAim(m.aim)||m.aim.inBox!==true||m.aim.conf<.45)return false;
    this.batch.push({a,b,d:damage[cat]*5,at:t});
   }
   a.ammo--;a.shot=t;a.seq++;
  }else if(k==='swap'){
   if(t<a.reload)return false;
   [a.gun,a.spare]=[a.spare,a.gun];[a.ammo,a.reserve]=[a.reserve,a.ammo];a.reload=t+180;
  }else if(k==='reload'){
   if(t<a.reload||a.ammo>=weapons[a.gun*2])return false;
   a.ammo=weapons[a.gun*2];a.reload=t+weapons[a.gun*2+1];
  }else{
   if(!a[k]||a.hp===500||t-a.healAt<6000||this.batch.some(x=>x.b===a))return false;
   a.hp=Math.min(500,a.hp+(k==='stim'?200:125));a[k]=0;a.healAt=t;
  }
  this.update(k==='hit'?'fire':k,id);
  return true;
 }
 flush(t,notify){
  if(!this.batch.length||t-this.batch[0].at<80)return;
  for(const {a,b,d} of this.batch.splice(0)){
   if(!b.alive)continue;
   b.hp=Math.max(0,b.hp-d);
   if(!b.hp){a.kills++;b.alive=false;this.s.aliveCount--}
   this.update('hit',a.uid,b.uid);notify();
  }
  this.finish(notify);
 }
 finish(notify){
  const s=this.s,left=Object.values(s.players).filter(p=>p.alive);
  if(s.winnerUid||this.batch.length||new Set(left.map(p=>p.team||p.uid)).size>1||left.some(p=>!p.online))return;
  s.winnerUid=left[0]?.uid||'draw';s.winningTeam=left[0]?.team||'';
  this.update('end','');notify();
 }
}
export function credit(s,id,store,amount){
 const a=s.players[id];
 if(!a||s.action!=='end'||!s.winnerUid||s.winnerUid==='draw'||!a.online||!(s.size?s.winningTeam===a.team:s.winnerUid===id)||store.has(s.code))return 0;
 const value=amount(true,a.kills);
 store.set(s.code,value);return value;
}
