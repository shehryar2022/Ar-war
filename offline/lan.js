import QR from 'qrcode';
import jsQR from 'jsqr';
import {Link,uid,wire,decode,stamp} from './link.js';
import {create,Round,credit,ops,idOK,profileOK,fresh} from './round.js';
const $=k=>document.getElementById(k),device=uid(),wallet=new Map();
const balance=()=>[...wallet.values()].reduce((a,b)=>a+b,0);
const listOK=l=>Array.isArray(l)&&l.length>0&&l.length<=10&&l.every(p=>profileOK(p)&&idOK(p.uid))&&new Set(l.map(p=>p.uid)).size===l.length;
function validState(s,room,me){
 if(s?.code!==room||!Number.isSafeInteger(s.rev)||!Number.isSafeInteger(s.start)||!s.players?.[me])return false;
 const l=Object.values(s.players);
 if(!listOK(l)||l.length<2||![0,l.length/2].includes(s.size)||!Number.isInteger(s.size)||s.playerCount!==l.length||s.aliveCount!==l.filter(p=>p.alive).length)return false;
 if(!['start','link','forfeit','fire','hit','miss','swap','reload','pill','stim','end'].includes(s.action))return false;
 if(s.winnerUid){
  const live=l.filter(p=>p.alive);
  if(s.action!=='end'||s.winnerUid!==(live[0]?.uid||'draw')||s.winningTeam!==(live[0]?.team||'')||new Set(live.map(p=>p.team||p.uid)).size>1)return false;
 }else if(s.action==='end'||s.winningTeam!=='')return false;
 return s.hostUid===l[0].uid&&l.every((p,i)=>s.players[p.uid]===p&&p.slot===i&&p.team===(s.size?(i%2?'B':'A'):null)&&p.alive===(p.hp>0)&&p.hp<=100&&p.kills<l.length&&p.ammo<=120&&p.reserve<=120&&[0,1].includes(p.pill)&&[0,1].includes(p.stim)&&typeof p.online==='boolean'&&[p.hp,p.kills,p.seq,p.shot,p.reload,p.ammo,p.reserve,p.healAt].every(x=>Number.isSafeInteger(x)&&x>=0))&&(!s.winnerUid||s.winnerUid==='draw'||idOK(s.winnerUid)&&s.players[s.winnerUid]?.alive);
}
export function localMenu(P,{popup,close,toast,quit,DuelBattle,GUNS,liveCredits}){
 let host=false,teams=false,room='',me='',self,roster=[],pending,up,round,battle,ended=false,closed=false;
 let seq=0,frame=0,lastMotion=0,scanning,output='',lastPing=0,settle,tick;
 const peers=new Map(),motions=new Map(),timers=new AbortController();
 const status=t=>{if($('lanStatus'))$('lanStatus').textContent=t};
 const send=(p,m)=>wire(p?.events,m);
 const multicast=m=>{for(const p of peers.values())send(p,m)};
 const stopScan=()=>{scanning?.getTracks().forEach(t=>t.stop());scanning=null;if($('scanView'))$('scanView').hidden=true};
 function disconnect(){pending?.destroy();up?.destroy();for(const p of peers.values())p.destroy();peers.clear()}
 function dispose(){
  stopScan();clearInterval(tick);clearInterval(settle);timers.abort();battle?.destroy();battle=null;
  $('match').hidden=true;
 }
 function exit(){
  if(closed)return;closed=true;
  if(!ended){if(host)multicast({k:'stop'});else send(up,{k:'bye'})}
  dispose();setTimeout(disconnect,400);quit();
 }
 function stop(){
  if(ended||closed)return;ended=true;dispose();disconnect();
  popup('Session closed','<p>Host ended the game or timed out. No reward.</p><button class="primary" id="lanExit">Back</button>','lan');
  $('lanExit').onclick=exit;
 }
 function finish(s){
  if(ended||closed)return;ended=true;
  const coins=credit(s,me,wallet,liveCredits);
  const who=s.winnerUid==='draw'?'Draw':s.size?'Team '+s.winningTeam+' wins':s.players[s.winnerUid].name+' wins';
  dispose();
  popup('Local results',`<div class="duelIntro"><h3>${who}</h3><div class="duelBoard">${Object.values(s.players).sort((a,b)=>b.hp-a.hp||b.kills-a.kills).map(p=>`<div class="${p.uid===me?'you':''}"><span>${p.name} ${p.uid===me?'· You':''}</span><span>${p.kills} KO · ${p.hp} HP</span></div>`).join('')}</div><p>+${coins} local credits · ${balance()} this session</p><small>Only on this tab. Separate from account credits.</small><button class="primary" id="lanExit">Done</button></div>`,'lan');
  $('lanExit').onclick=exit;setTimeout(disconnect,2000);
 }
 const client={local:true,connected:true,uid:'',state:null,offset:0,now:()=>stamp()+(host?0:up?.offset||0),
  nextShotId:()=>client.state.players[me].seq+1,
  pair(to){if(host)round.pair(me,to);else send(up,{k:'pair',to})},
  sendAction(op,x={}){
   if(!client.connected||ended||closed||!ops.includes(op))return false;
   const m={...x,k:'action',op,n:++seq,t:client.now(),gun:client.state.players[me].gun};
   if(host){queueMicrotask(()=>action(me,m));return true}
   if(send(up,m))return true;
   queueMicrotask(()=>reject(op));return false;
  }
 };
 function reject(op){battle?.onAck({type:'shot:reject',op})}
 function action(id,m){
  if(!round||ended||closed)return;
  const now=stamp();round.flush(now,publish);
  if(!round.act(id,m,now)){if(id===me)reject(m.op);else send(peers.get(id),{k:'reject',op:m.op});return}
  publish();
 }
 function publish(){
  if(ended||closed)return;
  multicast({k:'state',s:round.s});accept(structuredClone(round.s));
 }
 function accept(s){
  if(ended||closed||!validState(s,room,me)||s.rev<=(client.state?.rev||0))return;
  const old=client.state;
  if(!host&&(!old&&s.action!=='start'||Object.values(s.players).some(p=>roster[p.slot]?.uid!==p.uid||roster[p.slot]?.name!==p.name)))return;
  client.state=s;client.uid=me;
  if(s.winnerUid){finish(s);return}
  if(!old){
   stopScan();close();$('lobby').hidden=true;$('match').hidden=false;
   const leave=()=>{popup(host?'End local game?':'Leave match?',`<div class="duelIntro"><p>${host?'Ends the match for everyone without rewards.':'Leaving counts as a forfeit.'}</p><button id="lanStay" class="primary">Keep playing</button><button id="lanEnd" class="panel">Disconnect</button></div>`,'lan');$('lanStay').onclick=close;$('lanEnd').onclick=exit};
   battle=new DuelBattle({...P,gun:s.players[me].gun,spare:s.players[me].spare},client,{toast,pause:leave,exit});
   battle.facing='environment';battle.start();if(P.options.gyro)battle.enableMotion();
   $('hud').insertAdjacentHTML('beforeend','<div id="lanPing"></div>');
  }
  battle.sync(s,old);
 }
 function stateList(){
  roster=[self,...Array.from(peers.values(),p=>({...p.player,online:!p.off&&p.events.readyState==='open'}))];
  multicast({k:'list',roster,teams});paint();
 }
 function paint(){
  if(!$('lanList'))return;
  $('lanList').innerHTML=roster.map((p,i)=>`<div class="rosterItem"><span>${teams?(i%2?'B · ':'A · '):''}${p.name} ${!i?'· Host':''}${p.uid===me?' · You':''}</span><b>${p.online?'Ready':'Connecting…'}</b></div>`).join('');
  $('lanInfo').textContent=(room?room.slice(1,9).toUpperCase()+' · ':'')+roster.length+'/10 · '+(teams?'Teams':'FFA');
  if(host){
   $('lanStart').disabled=!!pending||roster.length<2||roster.some(p=>!p.online)||!!(teams&&roster.length%2);
   $('lanOffer').disabled=!!pending||roster.length>=10;
  }
 }
 function drop(p){
  const id=p.player.uid;p.destroy();peers.delete(id);
  if(!round){stateList();return}
  const a=round.s.players[id];a.online=false;
  if(a.alive){a.hp=0;a.alive=false;round.s.aliveCount--}
  round.update('forfeit',id);publish();round.finish(publish);
 }
 function connection(p,ok){
  if(closed||ended||p.dead)return;
  if(!ok)p.off ||= stamp();
  else{p.off=0;p.last=stamp()}
  if(host){
   if(!p.player)return;
   if(round){
    const a=round.s.players[p.player.uid];a.online=ok;round.update('link',a.uid);publish();round.finish(publish);
   }else{
    if(ok)send(p,{k:'id',id:p.player.uid});
    if(ok&&pending===p){pending=null;resetExchange();status('Connected. Add another player or start.')}
    stateList();
   }
  }else{
   client.connected=ok;battle?.onConnection(ok);
   status(ok?'Connected to host':'Host disconnected · recovering for 30s');
   if(ok)resetExchange();
  }
 }
 function message(p,m){
  if(ended||closed||p.dead)return;
  if(m.k==='move'){
   const id=host?p.player?.uid:m.id;
   if(!idOK(id)||!client.state?.players[id]?.alive||id===me||!fresh(m,motions.get(id)?.n||0,client.now())||![m.x,m.y,m.ax,m.ay].every(v=>Number.isFinite(v)&&Math.abs(v)<=1))return;
   const prev=motions.get(id);
   motions.set(id,{...m,px:prev?.x??m.x,py:prev?.y??m.y,at:stamp()});
   if(host)for(const q of peers.values())if(q!==p)wire(q.motion,{k:'move',id,n:m.n,t:m.t,x:m.x,y:m.y,ax:m.ax,ay:m.ay});
   return;
  }
  if(host){
   if(!p.player||peers.get(p.player.uid)!==p)return;
   const id=p.player.uid;
   if(m.k==='bye'){drop(p);return}
   if(m.k==='pair'&&idOK(m.to))round?.pair(id,m.to);
   if(m.k==='action'&&ops.includes(m.op))action(id,m);
  }else if(p===up){
   if(m.k==='id'&&idOK(m.id)&&!me)me=m.id;
   if(m.k==='stop')stop();
   if(m.k==='list'&&listOK(m.roster)&&typeof m.teams==='boolean'&&!battle){
    roster=m.roster;teams=m.teams;paint();
   }
   if(m.k==='state'&&m.s&&me)accept(m.s);
   if(m.k==='reject'&&ops.includes(m.op))reject(m.op);
  }
 }
 function pump(){
  if(ended||closed)return;
  const t=stamp();
  if(t-lastPing>1100){
   lastPing=t;
   const links=host?[...peers.values()]:up?[up]:[];
   for(const p of links){
    if(p.events.readyState==='open')p.ping();
    if(!p.off&&t-p.last>6500&&p.events.readyState==='open')connection(p,false);
    if(p.off&&t-p.off>30000){
     if(host){if(pending===p){pending=null;resetExchange()}drop(p)}
     else{stop();return}
    }
   }
   const label=host?'Host · '+(links.filter(p=>!p.off).length)+' peers':up?.off?'Reconnecting…':'Host';
   const rtt=links.filter(p=>!p.off&&p.rtt!=null).map(p=>p.rtt);
   const el=$('lanPing')||$('lanRTT');
   if(el)el.textContent=label+' · '+(rtt.length?(host?'max ':'')+Math.max(...rtt)+' ms RTT':'RTT pending');
  }
  if(!battle||!client.connected||!client.state.players[me].alive)return;
  const s=battle.s,rect=battle.tracker?.rect;
  const unit=v=>Math.round(Math.max(-1,Math.min(1,v||0))*100)/100;
  if(t-lastMotion>95){
   lastMotion=t;
   const m={k:'move',n:++frame,id:me,t:client.now(),x:unit(s.yaw/Math.PI),y:unit(s.pitch),ax:unit(rect?rect.x*2-1:0),ay:unit(rect?rect.y*2-1:0)};
   for(const q of host?peers.values():[up])wire(q.motion,m);
  }
  for(const [id,m] of motions){
   const chip=$('targetStrip')?.querySelector('[data-uid="'+id+'"]');
   if(!chip)continue;
   const f=Math.min(1,(t-m.at)/105);
   const x=m.px+(m.x-m.px)*f,y=m.py+(m.y-m.py)*f;
   const dot=chip.querySelector('.dot');
   if(dot)dot.style.transform=t-m.at>650?'':`translate(${4*x+2*m.ax}px,${4*y+2*m.ay}px)`;
  }
 }


 function resetExchange(){
  stopScan();output='';if($('lanText'))$('lanText').value='';
  if($('lanExchange')){$('lanExchange').hidden=true;$('lanDecision').hidden=true;$('lanOutput').hidden=true;$('lanInput').value=''}
 }
 async function showCode(code){
  if(closed||!$('lanExchange'))return;
  output=code;$('lanExchange').hidden=false;$('lanOutput').hidden=false;$('lanText').value=code;
  $('lanQR').hidden=false;
  try{await QR.toCanvas($('lanQR'),code,{errorCorrectionLevel:'L',width:500,margin:4})}
  catch{$('lanQR').hidden=true;status('Use Copy code for this larger connection.')}
  $('lanOutput').scrollIntoView({block:'nearest'});
 }
 function fail(e){status(e.message||'Invalid code');toast(e.message||'Try again')}
 function bind(id,fn){
  $(id).onclick=async e=>{const b=e.currentTarget;b.disabled=true;try{await fn()}catch(err){fail(err)}finally{b.disabled=false;paint()}};
 }
 async function offer(){
  if(pending||peers.size>=9||round)return;
  const p=pending=new Link(message,connection);paint();status('Gathering local candidates…');
  try{const code=await p.local('offer',{room});if(pending!==p)return;
   status('Guest scans this offer. Then import their answer.');await showCode(code);
  }catch(e){p.destroy();pending=null;throw e}
 }
 async function imported(raw){
  const m=await decode(raw.trim(),host?'answer':'offer');
  if(closed||ended)return;
  stopScan();
  if(host){
   if(!pending||pending.player||m.room!==room||m.nonce!==pending.nonce)throw Error('Answer does not match the current offer.');
   if(m.device===device||[...peers.values()].some(p=>p.device===m.device)||roster.some(p=>p.name.toLowerCase()===m.player.name.toLowerCase()))throw Error('Duplicate player. Use another device and a unique callsign.');
   $('lanDecision').hidden=false;$('lanName').textContent=m.player.name+' wants to join';
   $('lanDecision').scrollIntoView({block:'nearest'});
   bind('approve',async()=>{
    if(!pending||pending.player||m.nonce!==pending.nonce||peers.size>=9||round)return;
    const p=pending;
    p.device=m.device;p.player={name:m.player.name,gun:m.player.gun,spare:m.player.spare,uid:uid()};
    peers.set(p.player.uid,p);
    try{await p.remote(m)}catch(e){peers.delete(p.player.uid);pending=null;p.destroy();resetExchange();throw e}
    status('Approved · connecting…');$('lanDecision').hidden=true;
   });
   bind('deny',()=>{cancel();status('Request rejected. Tell guest to cancel their answer.')});
  }else{
   if(up)throw Error('Cancel the previous exchange first.');
   const p=up=new Link(message,connection);room=m.room;p.nonce=m.nonce;
   try{await p.remote(m);const code=await p.local('answer',{room,device,player:self});
    status('Host scans this answer and approves your callsign.');await showCode(code);
   }catch(e){p.destroy();up=null;throw e}
  }
 }
 function cancel(){
  if(host){if(pending?.player)peers.delete(pending.player.uid);pending?.destroy();pending=null;stateList()}
  else{up?.destroy();up=null;room=''}
  resetExchange();if(!host){me='';$('lanExchange').hidden=false;}
  status(host?'Ready to add a player':'Import the host offer');
 }
 async function scan(){
  if(scanning){stopScan();return}
  const video=$('scanView'),canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const track=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false});
  if(closed||ended||!video.isConnected){track.getTracks().forEach(t=>t.stop());return}
  scanning=track;video.srcObject=track;video.hidden=false;try{await video.play()}catch(e){stopScan();throw e}video.scrollIntoView({block:'nearest'});
  const poll=async()=>{
   if(scanning!==track)return;
   if(video.videoWidth){
    const w=canvas.width=Math.min(850,video.videoWidth),h=canvas.height=Math.round(w*video.videoHeight/video.videoWidth);
    ctx.drawImage(video,0,0,w,h);
    const found=jsQR(ctx.getImageData(0,0,w,h).data,w,h,{inversionAttempts:'dontInvert'});
    if(found?.data?.startsWith('SB4.')){stopScan();await imported(found.data).catch(fail);return}
   }
   setTimeout(()=>poll().catch(e=>{stopScan();fail(e)}),210);
  };poll().catch(fail);
 }
 function setup(isHost){
  if(!window.RTCPeerConnection||!window.isSecureContext)throw Error('Use HTTPS or an installed PWA in a WebRTC browser.');
  if(P.options.gyro&&typeof window.DeviceOrientationEvent?.requestPermission==='function')window.DeviceOrientationEvent.requestPermission().catch(()=>{});
  const name=$('lanCall').value.trim();
  self={name,gun:+$('lanPrimary').value,spare:+$('lanBackup').value};
  if(!profileOK(self))throw Error('Choose two different guns and a unique callsign (1–14 letters or numbers).');
  try{localStorage.setItem('sb.lan.kit',JSON.stringify(self))}catch{}
  teams=$('lanTeams').checked;host=isHost;
  if(host){room=uid();me=uid();self.uid=me;self.online=true;roster=[self]}
  popup(host?'Host local game':'Join local game',`<div class="localHostUi" id="lan">
   <div class="lhHead"><b id="lanInfo"></b><small id="lanRTT">RTT pending</small></div>
   <div id="lanList" class="lhList"></div>
   ${host?'<div class="lhActions"><button id="lanOffer" class="panel">Add player</button><button id="lanStart" class="primary">Start match</button></div>':''}
   <p id="lanStatus" role="status"></p>
   <section id="lanExchange" ${host?'hidden':''}>
    <div id="lanOutput" hidden><canvas id="lanQR"></canvas><textarea id="lanText" aria-label="Outgoing code" readonly></textarea><button id="lanCopy" class="panel">Copy code</button></div>
    <video id="scanView" autoplay playsinline muted hidden></video>
    <textarea id="lanInput" aria-label="Incoming code" placeholder="Paste ${host?'answer':'offer'} here" autocapitalize="none" spellcheck="false"></textarea>
    <div class="lhActions"><button class="panel" id="lanScan">Scan / stop</button><button class="primary" id="lanImport">Import ${host?'answer':'offer'}</button></div>
    <div id="lanDecision" hidden><h3 id="lanName"></h3><div class="lhActions"><button id="approve" class="primary">Approve</button><button id="deny" class="panel">Reject</button></div></div>
    <button id="lanCancel" class="panel">Cancel exchange</button>
   </section>
   <button id="lanExit" class="panel">Disconnect</button>
  </div>`,'lan');
  status(host?'Add one guest at a time. Teams need an even count.':'Scan or paste the host offer.');
  bind('lanExit',exit);bind('lanImport',()=>imported($('lanInput').value));bind('lanScan',scan);
  bind('lanCancel',cancel);bind('lanCopy',async()=>{try{await navigator.clipboard.writeText(output);toast('Code copied')}catch{$('lanText').select();toast('Copy the selected code')}});
  if(host){
   bind('lanOffer',offer);
   bind('lanStart',()=>{
    if(round||pending||roster.some(x=>!x.online))return;
    round=new Round(create(room,roster,teams,stamp()));
    publish();settle=setInterval(()=>round.flush(stamp(),publish),20);
   });
  }
  paint();tick=setInterval(pump,55);
 }
 const kit={name:P.callsign,gun:P.gun,spare:P.gun===24?0:24};
 try{const old=JSON.parse(localStorage.getItem('sb.lan.kit'));if(profileOK(old))Object.assign(kit,old)}catch{}
 const choices=id=>GUNS.map(g=>`<option value="${g.id}" ${g.id===id?'selected':''}>${g.name}</option>`).join('');
 popup('Local Wi-Fi',`<div id="lan" class="localHostUi">
 <div class="lhWarn">Same Wi-Fi or hotspot · 2–10 players · no internet needed after setup. Exchange a QR or code both ways with each guest.</div>
 <label>Callsign <input maxlength="14" id="lanCall"></label>
 <div class="kit"><label>Primary<select id="lanPrimary">${choices(kit.gun)}</select></label><label>Backup<select id="lanBackup">${choices(kit.spare)}</select></label></div>
 <label><input type="checkbox" id="lanTeams"> Host teams · otherwise free-for-all</label>
 <div class="lhActions"><button class="primary" id="lanHost">Host local game</button><button class="panel" id="lanJoin">Join local game</button></div>
 <p id="lanStatus"></p><small>${balance()} local credits this session · winner only. Wear distinct shirts and pair each opponent before firing.</small>
 </div>`,'lan');
 $('lanCall').value=kit.name;
 bind('lanHost',()=>setup(true));bind('lanJoin',()=>setup(false));
 window.addEventListener('pagehide',exit,{signal:timers.signal});
 return {exit};
}
