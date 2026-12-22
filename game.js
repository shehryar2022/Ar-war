export const damage=[14,11,32,44,19,16],interval=[270,230,730,950,380,330];
const letters='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const makeCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>letters[n%32]).join('');
export const slots=Array.from({length:10},(_,i)=>'p'+i);
export const people=s=>slots.filter(k=>s[k]?.uid&&s[k].uid!=='-');
export const alive=s=>people(s).filter(k=>s[k].hp>0);
export const seat=(s,uid)=>people(s).find(k=>s[k].uid===uid);
export const VERSION='3.0.2';
export const weapons=[30,1640,28,2050,36,1850,32,1400,27,1680,32,1920,38,1350,44,1580,48,1880,32,1100,30,1520,39,1650,8,2000,6,1800,12,2450,8,2350,10,2180,5,1720,6,2200,14,2050,5,2850,9,2170,21,1750,7,2470,17,1020,6,1670,24,1280,12,1260,5,1590,15,1100,75,3340,120,3840,10,2680,80,3440,100,3690,14,2920];
const gunOK=g=>Number.isInteger(g)&&g>=0&&g<36;
const clean=(v,n)=>String(v||'').replace(/[^a-zA-Z0-9 _-]/g,'').trim().slice(0,n)||'Ranger';
const player=(uid,p,seen)=>({uid,name:clean(p.callsign,14),gun:p.gun,hp:100,pill:1,stim:1,healAt:0,shot:0,seen,ready:false,ammo:weapons[2*p.gun],reload:0,seq:0,by:'-'});
const empty=()=>player('-',{gun:0},0);
export const team=(s,k)=>!s.size?null:slots.includes(k)?(+k[1]%2?'B':'A'):null;
export const side=(s,k)=>s.size?team(s,k):k;
export const formatMode=size=>size?size+'v'+size:'Solo FFA';
export function result(s){
 if(s.start<0)return '__closed__';
 if(!s.start)return '';
 const left=new Set(alive(s).map(k=>side(s,k)));
 return left.size===1?[...left][0]:left.size?'':'__closed__';
}
export const enemy=(s,a,b)=>!!(a&&b&&a!==b&&s[a]?.hp&&s[b]?.hp&&s[a].uid!=='-'&&s[b].uid!=='-'&&side(s,a)&&side(s,b)&&side(s,a)!==side(s,b));
export const eligible=(s,t)=>!s.start&&people(s).length>=2&&(!s.size||people(s).length===s.cap)&&people(s).every(k=>s[k].ready&&t-s[k].seen<30000);
export function validAim(v){
 return !!v&&[v.x,v.y,v.w,v.h,v.conf].every(Number.isFinite)&&v.conf>=.45&&v.conf<=1&&v.w>=.02&&v.w<=1&&v.h>=.02&&v.h<=1&&Math.abs(v.x-.5)<=v.w/2&&Math.abs(v.y-.5)<=v.h/2;
}
export function change(old,uid,p,op,t,x={}){
 if(!uid||uid==='-'||!Number.isSafeInteger(t))return;
 if(op==='create'){
  const {size=0,cap=10}=x;
  if(old||!gunOK(p.gun)||!Number.isInteger(size)||size<0||size>5||!Number.isInteger(cap)||cap<2||cap>10||size&&cap!==size*2)return;
  const s={size,cap,title:clean(x.title||p.callsign,24),created:t,public:x.visibility==='public',start:0,rev:1,action:op,actor:'p0',target:'p0'};
  slots.forEach(k=>s[k]=empty());s.p0=player(uid,p,t);return s;
 }
 if(!old||result(old)||t-old.created>1800000)return;
 const a=seat(old,uid),keys=people(old),s={...old,action:op,rev:old.rev+1,actor:a,target:a};
 if(op==='join'){
  if(a||s.start||t-s.p0.seen>30000||!gunOK(p.gun)||keys.length>=s.cap)return;
  const diff=keys.reduce((n,k)=>n+(team(s,k)==='A'?1:-1),0);
  const k=slots.slice(0,s.cap).find(k=>s[k].uid==='-'&&(!s.size||!diff||team(s,k)===(diff>0?'B':'A')));
  if(!k)return;
  s.actor=s.target=k;s[k]=player(uid,p,t);return s;
 }
 if(!a||!old[a].hp)return;
 const me=s[a]={...old[a]},b=seat(s,x.targetUid);
 if(op==='leave'||op==='timeout'){
  const k=op==='leave'?a:b;
  if(op==='timeout'&&(!k||k===a||!s[k].hp||t-s[k].seen<=30000||t-me.seen>30000))return;
  s.target=k;
  if(!s.start){if(k==='p0')s.start=-1;else s[k]=empty()}
  else s[k]={...old[k],hp:0};
  return s;
 }
 if(t-me.seen>30000)return;
 if(op==='ping'){me.seen=t;return s}
 if(op==='start'){if(a!=='p0'||!eligible(s,t))return;s.start=t+4000;return s}
 if(op==='ready'&&!s.start&&typeof x.ready==='boolean'){me.ready=x.ready;return s}
 if(op==='gun'&&!s.start&&gunOK(x.gun)){me.gun=x.gun;me.ammo=weapons[2*x.gun];me.ready=false;return s}
 if(!s.start||t<s.start)return;
 if(op==='hit'||op==='miss'){
  const cat=Math.floor(me.gun/6);
  if(x.shotId!==me.seq+1||me.ammo<1||t<me.reload||t-me.shot<interval[cat])return;
  if(op==='hit'){
   if(!enemy(old,a,b)||t-old[b].seen>30000||!(x.lockAge>=0&&x.lockAge<280)||!validAim(x.aim))return;
   s.target=b;s[b]={...old[b],hp:Math.max(0,old[b].hp-damage[cat])};
   if(!s[b].hp)s[b].by=a;
  }
  me.seq++;me.ammo--;me.shot=t;
 }else if(op==='reload'){
  if(t<me.reload||me.ammo>=weapons[me.gun*2])return;
  me.reload=t+weapons[me.gun*2+1];me.ammo=weapons[me.gun*2];
 }else if(op==='pill'||op==='stim'){
  if(me.hp>=100||!me[op]||t-me.healAt<6000)return;
  me.hp=Math.min(100,me.hp+(op==='pill'?25:40));me[op]=0;me.healAt=t;
 }else return;
 return s;
}
export function summary(s,code){
 return {code,title:s.title,hostName:s.p0.name,playerCount:people(s).length,maxPlayers:s.cap,size:s.size,seen:s.p0.seen};
}
export function view(s,code){
 const players=Object.create(null),keys=people(s),win=result(s);
 for(const k of keys){
  const pl=s[k];
  players[pl.uid]={...pl,slot:+k[1],team:team(s,k),alive:pl.hp>0,kills:keys.filter(j=>s[j].by===k).length};
 }
 const winner=win==='__closed__'?win:win?alive(s).map(k=>s[k].uid)[0]:'';
 return {...summary(s,code),hostUid:s.p0.uid,visibility:s.public?'public':'private',start:s.start,rev:s.rev,players,actor:s[s.actor].uid,target:s[s.target].uid,action:s.action,aliveCount:alive(s).length,winnerUid:winner,winningTeam:s.size&&winner?win:'',canStart:eligible(s,Date.now())};
}
