import {idOK,profileOK} from './round.js';
export const uid=()=> 'L'+Array.from(crypto.getRandomValues(new Uint8Array(8)),x=>x.toString(16).padStart(2,'0')).join('');
export const stamp=()=>Math.round(performance.timeOrigin+performance.now());
export const wire=(ch,v)=>{
 if(ch?.readyState!=='open'||ch.bufferedAmount>(ch.ordered?196608:4096))return false;
 const data=JSON.stringify(v);
 if(data.length>12000)return false;
 try{ch.send(data);return true}catch{return false}
};
export function parse(raw,max){
 if(typeof raw!=='string'||raw.length>max)return;
 try{const m=JSON.parse(raw);if(m&&typeof m.k==='string'&&m.k.length<16)return m}catch{}
}
export async function encode(m){
 const data=new Blob([JSON.stringify(m)]).stream().pipeThrough(new CompressionStream('gzip'));
 return 'SB4.'+btoa(String.fromCharCode(...new Uint8Array(await new Response(data).arrayBuffer())));
}
export async function decode(raw,type){
 if(!/^SB4\.[a-zA-Z0-9+/=]{40,12000}$/.test(raw))throw Error('Paste a complete Strikebeam code.');
 const bytes=Uint8Array.from(atob(raw.slice(4)),x=>x.charCodeAt(0));
 const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
 let data='',size=0;
 const decoder=new TextDecoder();
 for(;;){const r=await stream.read();if(r.done)break;size+=r.value.length;if(size>18000){stream.cancel();throw Error('Oversize code')}data+=decoder.decode(r.value,{stream:true})}
 const m=JSON.parse(data+decoder.decode());
 if(m.type!==type||!idOK(m.room)||!idOK(m.nonce)||typeof m.sdp!=='string'||!/^m=application /m.test(m.sdp)||m.sdp.match(/^m=/gm)?.length!==1||!/^a=candidate:/m.test(m.sdp)||/^a=candidate:.* typ (?!host\b)/m.test(m.sdp))throw Error('Invalid or incomplete LAN '+type);
 if(type==='answer'&&(!idOK(m.device)||!profileOK(m.player)))throw Error('Invalid loadout');
 return m;
}
export class Link{
 constructor(onMessage,onStatus){
  const pc=this.pc=new RTCPeerConnection({iceServers:[],iceCandidatePoolSize:0});
  this.nonce=uid();this.last=stamp();this.rtt=null;this.offset=0;
  this.events=pc.createDataChannel('events',{negotiated:true,id:0,ordered:true});
  this.motion=pc.createDataChannel('motion',{negotiated:true,id:2,ordered:false,maxRetransmits:0});
  this.events.onopen=()=>{this.last=stamp();this.ping();onStatus(this,true)};
  this.events.onclose=()=>{if(!this.dead)onStatus(this,false)};
  pc.onconnectionstatechange=()=>{
   if(!this.dead&&['failed','disconnected'].includes(pc.connectionState))onStatus(this,false);
   if(!this.dead&&pc.connectionState==='connected'&&this.events.readyState==='open')onStatus(this,true);
  };
  for(const ch of [this.events,this.motion]){
   let since=0,count=0;
   ch.onmessage=({data})=>{
    const now=stamp();
    if(now-since>=1000){since=now;count=0}
    if(++count>85)return;
    const m=parse(data,ch.ordered?12000:512);if(!m||this.dead)return;
    if(!ch.ordered){if(m.k==='move')onMessage(this,m);return}
    if(m.k==='move')return;
    if(m.k==='ping'&&Number.isSafeInteger(m.t)){wire(ch,{k:'pong',t:m.t,clock:now});return}
    if(m.k==='pong'&&Number.isSafeInteger(m.t)&&this.sent===m.t&&Number.isSafeInteger(m.clock)){
     this.rtt=now-m.t;this.sent=null;this.offset=Math.round(m.clock+this.rtt/2-now);this.last=now;
     if(this.off)onStatus(this,true);
     return;
    }
    onMessage(this,m);
   };
  }
 }
 ping(){this.sent=stamp();wire(this.events,{k:'ping',t:this.sent})}
 async local(type,extra){
  const pc=this.pc;
  await pc.setLocalDescription(type==='offer'?await pc.createOffer():await pc.createAnswer());
  if(pc.iceGatheringState!=='complete')await new Promise((ok,no)=>{
   const timer=setTimeout(()=>no(Error('ICE timed out. Check local network permission.')),9000);
   pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete'){clearTimeout(timer);ok()}};
  });
  const sdp=pc.localDescription.sdp;
  if(!/^a=candidate:/m.test(sdp))throw Error('No local candidate. Allow LAN and camera access.');
  return encode({type,sdp,nonce:this.nonce,...extra});
 }
 remote(m){return this.pc.setRemoteDescription({type:m.type,sdp:m.sdp})}
 destroy(){this.dead=true;this.pc.close()}
}
