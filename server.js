import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

import {VERSION as APP_VERSION,change,view,summary,makeCode,people,alive,seat,result} from './game.js';
app.disable('x-powered-by');
app.set('trust proxy', 1);
// Serve static PWA files cleanly
const publicDir = path.join(__dirname, 'public');

app.get('/sw.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(path.join(publicDir, 'sw.js'));
});

app.get('/manifest.webmanifest', (_req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(publicDir, 'manifest.webmanifest'));
});

app.use(express.static(publicDir, {
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.webmanifest') || filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  },
}));

app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.json({ ok: true, version: APP_VERSION, ws: true });
});

app.get('/api/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: 'Solo FFA and 1v1 through 5v5 teams. Everyone must update before joining.',
  });
});

app.get('/api/network-info', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.json({
    ok: true,
    nearbyOnly: false,
  });
});

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCwFfsnr68CVZd6RvZxo3VJ30MXKbyP9Qo',
  authDomain: 'caller-bf493.firebaseapp.com',
  databaseURL: 'https://caller-bf493-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'caller-bf493',
  storageBucket: 'caller-bf493.firebasestorage.app',
  messagingSenderId: '59793763212',
  appId: '1:59793763212:web:49fe6158234b50483b04a9',
  measurementId: 'G-BXN6FVBF4L',
};

app.get('/api/firebase-config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const apiKey = process.env.FIREBASE_API_KEY || DEFAULT_FIREBASE_CONFIG.apiKey;
  if (!apiKey) {
    return res.status(200).json({ configured: false });
  }
  res.json({
    configured: true,
    apiKey,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || DEFAULT_FIREBASE_CONFIG.authDomain,
    databaseURL: process.env.FIREBASE_DATABASE_URL || DEFAULT_FIREBASE_CONFIG.databaseURL,
    projectId: process.env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_CONFIG.projectId,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || DEFAULT_FIREBASE_CONFIG.storageBucket,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || DEFAULT_FIREBASE_CONFIG.messagingSenderId,
    appId: process.env.FIREBASE_APP_ID || DEFAULT_FIREBASE_CONFIG.appId,
    measurementId: process.env.FIREBASE_MEASUREMENT_ID || DEFAULT_FIREBASE_CONFIG.measurementId,
  });
});

app.use('/lan', express.static(path.join(__dirname,'dist/lan')));
const indexPath = path.join(__dirname, 'index.html');

app.get(['/', '/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(indexPath);
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path === '/ws') return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(indexPath);
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

// Local WebSocket identities are issued by this process, separate from Firebase UIDs.
const rooms=new Map(),sessions=new Map();
const send=(ws,type,body={})=>{if(ws.readyState===1)ws.send(JSON.stringify({type,serverNow:Date.now(),...body}))};
function list(ws){
 const rows=[];
 for(const [code,s] of rooms)if(s.public&&!s.start&&Date.now()-s.p0.seen<30000)rows.push(summary(s,code));
 send(ws,'rooms:public',{rooms:rows.slice(-50)});
}
function apply(code,s,joiner){
 const prev=rooms.get(code);
 rooms.set(code,s);
 const state=view(s,code);
 for(const ws of wss.clients){
  if(ws.code===code){
   if(!seat(s,ws.uid)){ws.code=null;send(ws,'room:error',{message:'Seat expired. Rejoin.'});continue}
   send(ws,ws===joiner?'room:joined':'room:state',{state});
  }else if(ws.uid&&!ws.code&&s.public&&(!prev||!prev.start&&s.action!=='ping'))list(ws);
 }
}
wss.on('connection',(ws,req)=>{
 const hosts=[req.headers.host,...String(req.headers['x-forwarded-host']||'').split(',').map(s=>s.trim())].filter(Boolean);
 if(req.headers.origin&&!hosts.some(h=>req.headers.origin==='http://'+h||req.headers.origin==='https://'+h)){ws.close(4000);return}
 let since=Date.now(),count=0;
 const fail=message=>send(ws,'room:error',{message});
 ws.on('message',raw=>{
  const now=Date.now();
  if(now-since>1000){count=0;since=now}
  if(++count>40)return ws.close(4000);
  let m;try{m=JSON.parse(raw)}catch{return}
  if(!m||typeof m.type!=='string')return;
  if(m.type==='hello'){
   if(ws.uid)return;
   if(m.clientVersion!==APP_VERSION){send(ws,'mandatory_update',{version:APP_VERSION});return ws.close(4000)}
   let session=sessions.get(m.sessionToken);
   if(session?.socket?.readyState===1)return ws.close(4000);
   if(!session){
    const token=crypto.randomBytes(32).toString('hex');
    session={uid:crypto.randomUUID(),token};sessions.set(token,session);
   }
   session.socket=ws;ws.session=session;ws.uid=session.uid;
   send(ws,'hello:ack',{uid:ws.uid,sessionToken:session.token});list(ws);return;
  }
  if(!ws.uid)return ws.close(4000);
  if(m.type==='rooms:list')return list(ws);
  if(m.type==='room:create'||m.type==='room:join'){
   if(ws.code)return fail('Already in a room.');
   const create=m.type==='room:create';
   let code=create?makeCode():m.code;
   if(typeof code!=='string'||!/^[A-Z2-9]{8}$/.test(code))return fail('Invalid code');
   const old=rooms.get(code),k=old&&seat(old,ws.uid);
   if(!create&&k&&now-old[k].seen<=30000){
    ws.code=code;apply(code,change(old,ws.uid,{},'ping',now)||old,ws);return;
   }
   if(ws.session.code&&seat(rooms.get(ws.session.code)||{},ws.uid))return fail('Session already used.');
   const s=change(old,ws.uid,m,create?'create':'join',now,m);
   if(!s)return fail('Room unavailable, full or started.');
   ws.code=ws.session.code=code;apply(code,s,ws);return;
  }
  if(m.type!=='room:action'||!ws.code||m.code!==ws.code||!['start','gun','ping','ready','hit','miss','pill','stim','leave','reload'].includes(m.op))return;
  const code=ws.code,s=change(rooms.get(code),ws.uid,{},m.op,now,m);
  if(!s){send(ws,'shot:reject',{op:m.op});return}
  if(m.op==='leave')ws.code=null;
  apply(code,s);
 });
 ws.on('error',()=>ws.terminate());
 ws.on('close',()=>{if(ws.session?.socket===ws){ws.session.socket=null;ws.session.last=Date.now()}});
});
setInterval(()=>{
 const now=Date.now();
 for(const [token,session] of sessions)if(!session.socket&&now-session.last>30000)sessions.delete(token);
 for(const [code,s] of rooms){
  if(now-s.created>1800000){rooms.delete(code);for(const ws of wss.clients)if(ws.code===code){ws.code=null;send(ws,'room:error',{message:'Room expired.'})}continue}
  if(result(s))continue;
  const active=alive(s).find(k=>now-s[k].seen<30000),stale=alive(s).find(k=>now-s[k].seen>30000);
  if(!active){rooms.delete(code);continue}
  if(stale){const next=change(s,s[active].uid,{},'timeout',now,{targetUid:s[stale].uid});if(next)apply(code,next)}
 }
},2000).unref();
server.listen(PORT,HOST,()=>console.log('Strikebeam AR',APP_VERSION,PORT));
