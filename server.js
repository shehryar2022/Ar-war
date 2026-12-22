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

export const APP_VERSION = process.env.APP_VERSION || '2.0.0';
const MAX_PLAYERS = 10;
const ROOM_TTL_MS = 30 * 60 * 1000;
const DAMAGE = [14, 11, 32, 44, 19, 16];
const INTERVAL = [270, 230, 730, 950, 380, 330];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '64kb' }));

function normalizeIp(raw) {
  let ip = String(raw || '').split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1' || !ip) ip = '127.0.0.1';
  // Strip IPv4 port if present
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.split(':')[0];
  return ip;
}

function deriveNetId(req) {
  const ip = normalizeIp(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '');
  let scope = ip;
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    const isPrivate =
      a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31);
    scope = isPrivate ? `${v4[1]}.${v4[2]}.${v4[3]}.0/24` : ip;
  } else if (ip.includes(':')) {
    scope = ip.split(':').slice(0, 4).join(':') + '::/64';
  }
  const hash = crypto.createHash('sha256').update('strikebeam-net:' + scope).digest('hex').slice(0, 8).toUpperCase();
  return { netId: `NET-${hash}`, scope };
}

function cleanCallsign(raw) {
  return String(raw || 'Ranger').replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 14) || 'Ranger';
}

function cleanTitle(raw, hostName) {
  const s = String(raw || '').replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 24);
  return s || `${hostName}'s Room`;
}

function cleanGun(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n >= 36) return 0;
  return n;
}

function makeRoomCode() {
  let code = '';
  do {
    const bytes = crypto.randomBytes(8);
    code = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
  } while (rooms.has(code));
  return code;
}

// Authoritative room storage
const rooms = new Map();
const clients = new Set();

function roomSummary(room) {
  const players = Object.values(room.players);
  return {
    code: room.code,
    title: room.title,
    visibility: room.visibility,
    netId: room.netId,
    hostUid: room.hostUid,
    hostName: room.players[room.hostUid]?.name || 'Host',
    playerCount: players.length,
    aliveCount: players.filter((p) => p.alive).length,
    maxPlayers: room.maxPlayers,
    started: room.start > 0,
    created: room.created,
    updated: room.updated,
  };
}

function serializeRoom(room) {
  return {
    code: room.code,
    title: room.title,
    visibility: room.visibility,
    netId: room.netId,
    maxPlayers: room.maxPlayers,
    hostUid: room.hostUid,
    created: room.created,
    updated: room.updated,
    start: room.start,
    rev: room.rev,
    actor: room.actor,
    target: room.target,
    action: room.action,
    winnerUid: room.winnerUid,
    players: room.players,
    playerCount: Object.keys(room.players).length,
    aliveCount: Object.values(room.players).filter((p) => p.alive).length,
  };
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function getPublicRoomsForNet(netId) {
  const now = Date.now();
  const list = [];
  for (const room of rooms.values()) {
    if (
      room.visibility === 'public' &&
      room.netId === netId &&
      !room.winnerUid &&
      !room.start &&
      now - room.created < ROOM_TTL_MS &&
      Object.keys(room.players).length > 0
    ) {
      list.push(roomSummary(room));
    }
  }
  list.sort((a, b) => b.updated - a.updated);
  return list;
}

function broadcastPublicRooms(netId) {
  const list = getPublicRoomsForNet(netId);
  for (const c of clients) {
    if (c.netId === netId) {
      sendJson(c.ws, { type: 'rooms:public', netId, rooms: list });
    }
  }
}

function broadcastRoom(room) {
  const payload = { type: 'room:state', state: serializeRoom(room), serverNow: Date.now() };
  for (const c of clients) {
    if (c.roomCode === room.code && room.players[c.uid]) {
      sendJson(c.ws, payload);
    }
  }
}

function makePlayer(uid, name, gun, slot, now) {
  return {
    uid,
    name: cleanCallsign(name),
    gun: cleanGun(gun),
    slot,
    hp: 100,
    alive: true,
    kills: 0,
    deaths: 0,
    pill: 1,
    stim: 1,
    healAt: 0,
    shot: 0,
    seen: now,
    ready: false,
  };
}

function nextSlot(room) {
  const used = new Set(Object.values(room.players).map((p) => p.slot));
  for (let i = 0; i < MAX_PLAYERS; i++) {
    if (!used.has(i)) return i;
  }
  return -1;
}

function removePlayerFromRoom(client, op = 'leave') {
  const code = client.roomCode;
  if (!code) return;
  client.roomCode = '';
  const room = rooms.get(code);
  if (!room || !room.players[client.uid]) return;

  const now = Date.now();
  const player = room.players[client.uid];

  if (room.winnerUid) {
    const anyLeft = Array.from(clients).some((c) => c.roomCode === code);
    if (!anyLeft) {
      rooms.delete(code);
      broadcastPublicRooms(room.netId);
    }
    return;
  }

  const live = room.start > 0 && now >= room.start;
  room.rev += 1;
  room.updated = now;
  room.actor = client.uid;
  room.target = client.uid;
  room.action = op;

  if (!live) {
    delete room.players[client.uid];
    const remaining = Object.keys(room.players);
    if (remaining.length === 0) {
      room.winnerUid = '__closed__';
      rooms.delete(code);
      broadcastPublicRooms(room.netId);
      return;
    }
    if (room.hostUid === client.uid) {
      room.hostUid = remaining[0];
    }
    const list = Object.values(room.players);
    if (room.start > 0 && list.length < 2) {
      room.start = 0;
      for (const p of list) p.ready = false;
    } else if (list.length >= 2 && list.every((p) => p.ready) && !room.start) {
      room.start = now + 3500;
    }
    broadcastRoom(room);
    broadcastPublicRooms(room.netId);
    return;
  }

  // Live match leave/timeout: eliminate player, check last-player-standing
  player.alive = false;
  player.hp = 0;
  const alive = Object.values(room.players).filter((p) => p.alive);
  if (alive.length <= 1) {
    room.winnerUid = alive[0]?.uid || '__closed__';
  }
  broadcastRoom(room);
  broadcastPublicRooms(room.netId);
}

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
    releaseNotes: '10-Player Live Shooting Rooms, Public & Private Nearby Rooms, Solo Drone Training, and Mobile PWA Install.',
  });
});

app.get('/api/network-info', (req, res) => {
  const { netId } = deriveNetId(req);
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.json({
    netId,
    nearbyOnly: true,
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
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  const { netId } = deriveNetId(req);
  const url = new URL(req.url || '/ws', 'http://localhost');
  const queryVersion = url.searchParams.get('v') || '';

  const client = {
    ws,
    netId,
    uid: 'P-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
    callsign: 'Ranger',
    gun: 0,
    roomCode: '',
    isAlive: true,
  };
  clients.add(client);

  sendJson(ws, {
    type: 'system:version',
    version: APP_VERSION,
    mandatory: true,
    netId: client.netId,
    serverNow: Date.now(),
  });

  if (queryVersion && queryVersion !== APP_VERSION) {
    sendJson(ws, {
      type: 'mandatory_update',
      version: APP_VERSION,
      clientVersion: queryVersion,
      mandatory: true,
    });
  }

  sendJson(ws, { type: 'rooms:public', netId: client.netId, rooms: getPublicRoomsForNet(client.netId) });

  ws.on('pong', () => {
    client.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const now = Date.now();

    if (msg.type === 'hello') {
      if (msg.uid && /^[A-Za-z0-9_-]{4,48}$/.test(String(msg.uid))) {
        client.uid = String(msg.uid);
      }
      client.callsign = cleanCallsign(msg.callsign);
      client.gun = cleanGun(msg.gun);
      if (msg.clientVersion && msg.clientVersion !== APP_VERSION) {
        sendJson(ws, {
          type: 'mandatory_update',
          version: APP_VERSION,
          clientVersion: String(msg.clientVersion),
          mandatory: true,
        });
      }
      sendJson(ws, {
        type: 'hello:ack',
        uid: client.uid,
        netId: client.netId,
        version: APP_VERSION,
        serverNow: now,
      });
      sendJson(ws, { type: 'rooms:public', netId: client.netId, rooms: getPublicRoomsForNet(client.netId) });
      return;
    }

    if (msg.type === 'rooms:list') {
      sendJson(ws, { type: 'rooms:public', netId: client.netId, rooms: getPublicRoomsForNet(client.netId) });
      return;
    }

    if (msg.type === 'room:create') {
      if (msg.clientVersion && msg.clientVersion !== APP_VERSION) {
        sendJson(ws, { type: 'mandatory_update', version: APP_VERSION, mandatory: true });
        return;
      }
      if (client.roomCode) removePlayerFromRoom(client, 'leave');
      if (msg.uid && /^[A-Za-z0-9_-]{4,48}$/.test(String(msg.uid))) client.uid = String(msg.uid);
      client.callsign = cleanCallsign(msg.callsign ?? client.callsign);
      client.gun = cleanGun(msg.gun ?? client.gun);
      const visibility = msg.visibility === 'private' ? 'private' : 'public';
      const code = makeRoomCode();
      const room = {
        code,
        title: cleanTitle(msg.title, client.callsign),
        visibility,
        netId: client.netId,
        maxPlayers: MAX_PLAYERS,
        hostUid: client.uid,
        created: now,
        updated: now,
        start: 0,
        rev: 1,
        actor: client.uid,
        target: '',
        action: 'create',
        winnerUid: '',
        players: {
          [client.uid]: makePlayer(client.uid, client.callsign, client.gun, 0, now),
        },
      };
      rooms.set(code, room);
      client.roomCode = code;
      sendJson(ws, { type: 'room:joined', state: serializeRoom(room), serverNow: now });
      broadcastPublicRooms(client.netId);
      return;
    }

    if (msg.type === 'room:join') {
      if (msg.clientVersion && msg.clientVersion !== APP_VERSION) {
        sendJson(ws, { type: 'mandatory_update', version: APP_VERSION, mandatory: true });
        return;
      }
      const code = String(msg.code || '').toUpperCase().replace(/[^A-Z2-9]/g, '');
      if (!/^[A-Z2-9]{8}$/.test(code)) {
        sendJson(ws, { type: 'room:error', message: 'Enter all 8 characters of the room code.' });
        return;
      }
      const room = rooms.get(code);
      if (!room || room.winnerUid || now - room.created > ROOM_TTL_MS) {
        sendJson(ws, { type: 'room:error', message: 'Room not found or already closed.' });
        return;
      }
      if (room.netId !== client.netId) {
        sendJson(ws, {
          type: 'room:error',
          message: 'Nearby network only: connect all players to the same Wi-Fi or hotspot to join.',
        });
        return;
      }
      if (msg.uid && /^[A-Za-z0-9_-]{4,48}$/.test(String(msg.uid))) client.uid = String(msg.uid);
      client.callsign = cleanCallsign(msg.callsign ?? client.callsign);
      client.gun = cleanGun(msg.gun ?? client.gun);

      if (client.roomCode && client.roomCode !== code) {
        removePlayerFromRoom(client, 'leave');
      }

      const existing = room.players[client.uid];
      if (!existing) {
        if (room.start > 0) {
          sendJson(ws, { type: 'room:error', message: 'Match already started. Create or join a waiting room.' });
          return;
        }
        if (Object.keys(room.players).length >= room.maxPlayers) {
          sendJson(ws, { type: 'room:error', message: 'Room is full (10/10 players).' });
          return;
        }
        const slot = nextSlot(room);
        if (slot < 0) {
          sendJson(ws, { type: 'room:error', message: 'Room is full (10/10 players).' });
          return;
        }
        room.players[client.uid] = makePlayer(client.uid, client.callsign, client.gun, slot, now);
      } else {
        existing.seen = now;
        existing.name = client.callsign;
        if (!room.start) existing.gun = client.gun;
      }
      room.rev += 1;
      room.updated = now;
      room.actor = client.uid;
      room.target = client.uid;
      room.action = 'join';
      client.roomCode = code;

      sendJson(ws, { type: 'room:joined', state: serializeRoom(room), serverNow: now });
      broadcastRoom(room);
      broadcastPublicRooms(room.netId);
      return;
    }

    if (msg.type === 'room:action') {
      const code = String(msg.code || client.roomCode || '').toUpperCase();
      const room = rooms.get(code);
      if (!room || !room.players[client.uid]) return;
      const op = String(msg.op || '');
      const me = room.players[client.uid];
      const live = room.start > 0 && now >= room.start;

      if (op === 'leave') {
        removePlayerFromRoom(client, 'leave');
        return;
      }

      if (room.winnerUid || now - room.created > ROOM_TTL_MS) return;

      if (op === 'ping') {
        me.seen = now;
        room.updated = now;
        sendJson(ws, { type: 'pong', serverNow: now });
        return;
      }

      if (op === 'gun' && !room.start) {
        me.gun = cleanGun(msg.gun);
        me.seen = now;
        room.rev += 1;
        room.updated = now;
        room.actor = client.uid;
        room.action = 'gun';
        broadcastRoom(room);
        return;
      }

      if (op === 'ready') {
        if (room.start) return;
        me.ready = Boolean(msg.ready !== undefined ? msg.ready : !me.ready);
        me.seen = now;
        room.rev += 1;
        room.updated = now;
        room.actor = client.uid;
        room.action = 'ready';
        const list = Object.values(room.players);
        if (list.length >= 2 && list.every((p) => p.ready)) {
          room.start = now + 3500;
          room.action = 'start';
        }
        broadcastRoom(room);
        broadcastPublicRooms(room.netId);
        return;
      }

      if (op === 'start') {
        if (room.hostUid !== client.uid || room.start) return;
        const list = Object.values(room.players);
        if (list.length < 2) {
          sendJson(ws, { type: 'room:error', message: 'Need at least 2 players in the room to start.' });
          return;
        }
        me.ready = true;
        room.start = now + 3500;
        room.rev += 1;
        room.updated = now;
        room.actor = client.uid;
        room.action = 'start';
        broadcastRoom(room);
        broadcastPublicRooms(room.netId);
        return;
      }

      if (!live || !me.alive || me.hp <= 0) return;

      if (op === 'hit') {
        const targetUid = String(msg.targetUid || '');
        const lockAge = Number(msg.lockAge);
        const target = room.players[targetUid];
        if (!target || targetUid === client.uid || !target.alive || target.hp <= 0) return;
        if (!Number.isFinite(lockAge) || lockAge < 0 || lockAge > 450) return;
        const cat = Math.floor(me.gun / 6);
        const minInterval = INTERVAL[cat] ?? 270;
        if (now - me.shot < minInterval - 20) return;

        const dmg = DAMAGE[cat] ?? 14;
        me.shot = now;
        me.seen = now;
        target.hp = Math.max(0, target.hp - dmg);
        room.rev += 1;
        room.updated = now;
        room.actor = client.uid;
        room.target = targetUid;
        room.action = 'hit';

        if (target.hp === 0) {
          target.alive = false;
          target.deaths += 1;
          me.kills += 1;
          const alive = Object.values(room.players).filter((p) => p.alive);
          if (alive.length <= 1) {
            room.winnerUid = alive[0]?.uid || client.uid;
          }
        }
        broadcastRoom(room);
        if (room.winnerUid) broadcastPublicRooms(room.netId);
        return;
      }

      if (op === 'pill' || op === 'stim') {
        if (me.hp >= 100 || !me[op] || now - me.healAt < 6000) return;
        me.hp = Math.min(100, me.hp + (op === 'pill' ? 25 : 40));
        me[op] = 0;
        me.healAt = now;
        me.seen = now;
        room.rev += 1;
        room.updated = now;
        room.actor = client.uid;
        room.target = client.uid;
        room.action = op;
        broadcastRoom(room);
      }
    }
  });

  ws.on('close', () => {
    clients.delete(client);
    removePlayerFromRoom(client, 'leave');
  });
});

// Heartbeat & stale room cleanup
setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (!c.isAlive) {
      c.ws.terminate();
      clients.delete(c);
      removePlayerFromRoom(c, 'timeout');
      continue;
    }
    c.isAlive = false;
    try {
      c.ws.ping();
    } catch {}
  }

  for (const [code, room] of rooms.entries()) {
    const anyConnected = Array.from(clients).some((c) => c.roomCode === code);
    if (
      now - room.created > ROOM_TTL_MS ||
      Object.keys(room.players).length === 0 ||
      (room.winnerUid && (!anyConnected || now - room.updated > 60000)) ||
      (!anyConnected && now - room.updated > 120000)
    ) {
      const netId = room.netId;
      rooms.delete(code);
      broadcastPublicRooms(netId);
    }
  }
}, 20000);

server.listen(PORT, HOST, () => {
  console.log(`Strikebeam AR v${APP_VERSION} listening on http://${HOST}:${PORT}`);
});
