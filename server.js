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
const RECONNECT_GRACE_MS = 15 * 1000;
const HEAL_COOLDOWN_MS = 6000;
const SHOT_ID_CACHE_MAX = 64;
const DAMAGE = [14, 11, 32, 44, 19, 16];
const INTERVAL = [270, 230, 730, 950, 380, 330];
// Matches catalog.js base mag and reload seconds (0..35).
const GUN_BASE_MAG = [
  30, 28, 36, 32, 27, 32,
  38, 44, 48, 32, 30, 39,
  8, 6, 12, 8, 10, 5,
  6, 14, 5, 9, 21, 7,
  17, 6, 24, 12, 5, 15,
  75, 120, 10, 80, 100, 14,
];
const GUN_BASE_RELOAD = [
  1.64, 2.05, 1.85, 1.4, 1.68, 1.92,
  1.35, 1.58, 1.88, 1.1, 1.52, 1.65,
  2.0, 1.8, 2.45, 2.35, 2.18, 1.72,
  2.2, 2.05, 2.85, 2.17, 1.75, 2.47,
  1.02, 1.67, 1.28, 1.26, 1.59, 1.1,
  3.34, 3.84, 2.68, 3.44, 3.69, 2.92,
];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '64kb' }));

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

function cleanUid(raw) {
  const s = String(raw || '');
  return /^[A-Za-z0-9_-]{4,48}$/.test(s) ? s : '';
}

function cleanToken(raw) {
  const s = String(raw || '');
  return /^[A-Za-z0-9_-]{16,96}$/.test(s) ? s : '';
}

function makeToken() {
  return crypto.randomBytes(16).toString('hex');
}

function maxMagForGun(gunId) {
  const base = GUN_BASE_MAG[gunId] ?? 30;
  // Allow Gunsmith Drum mag (+80%) while enforcing an authoritative ceiling.
  return Math.max(1, Math.round(base * 1.8));
}

function minReloadMsForGun(gunId) {
  const base = GUN_BASE_RELOAD[gunId] ?? 1.6;
  // Allow Quick Swap (-30%) with a small latency allowance.
  return Math.max(450, Math.round(base * 1000 * 0.65));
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
// uid -> sessionToken for currently claimed active sessions
const sessions = new Map();

function ensureCombat(room, uid, gunId) {
  if (!room.combat) room.combat = new Map();
  let c = room.combat.get(uid);
  const maxAmmo = maxMagForGun(gunId);
  if (!c) {
    c = {
      ammo: maxAmmo,
      maxAmmo,
      reloadingUntil: 0,
      shotIds: new Set(),
      shotOrder: [],
      disconnectAt: 0,
      graceTimer: null,
    };
    room.combat.set(uid, c);
  } else if (room.start === 0 && c.maxAmmo !== maxAmmo) {
    c.maxAmmo = maxAmmo;
    c.ammo = maxAmmo;
    c.reloadingUntil = 0;
  }
  return c;
}

function clearGrace(room, uid) {
  const c = room.combat?.get(uid);
  if (!c) return;
  if (c.graceTimer) {
    clearTimeout(c.graceTimer);
    c.graceTimer = null;
  }
  c.disconnectAt = 0;
}

function rememberShotId(combat, shotId) {
  combat.shotIds.add(shotId);
  combat.shotOrder.push(shotId);
  while (combat.shotOrder.length > SHOT_ID_CACHE_MAX) {
    const old = combat.shotOrder.shift();
    combat.shotIds.delete(old);
  }
}

function bindSocket(room, uid, client) {
  if (!room.sockets) room.sockets = new Map();
  const prev = room.sockets.get(uid);
  if (prev && prev !== client) {
    // Supersede stale socket so its close/timeout never eliminates the active player.
    prev.superseded = true;
    prev.roomCode = '';
    try {
      if (prev.ws.readyState === 1) prev.ws.close(4000, 'Reconnected');
    } catch {}
  }
  room.sockets.set(uid, client);
  clearGrace(room, uid);
}

function roomSummary(room) {
  const players = Object.values(room.players);
  return {
    code: room.code,
    title: room.title,
    visibility: room.visibility,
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
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {}
}

function getPublicRooms() {
  const now = Date.now();
  const list = [];
  for (const room of rooms.values()) {
    if (
      room.visibility === 'public' &&
      !room.winnerUid &&
      now - room.created < ROOM_TTL_MS &&
      Object.keys(room.players).length > 0
    ) {
      list.push(roomSummary(room));
    }
  }
  list.sort((a, b) => b.updated - a.updated);
  return list;
}

function broadcastPublicRooms() {
  const list = getPublicRooms();
  for (const c of clients) {
    if (!c.superseded) sendJson(c.ws, { type: 'rooms:public', rooms: list });
  }
}

function broadcastRoom(room) {
  const payload = { type: 'room:state', state: serializeRoom(room), serverNow: Date.now() };
  for (const c of clients) {
    if (!c.superseded && c.roomCode === room.code && room.players[c.uid]) {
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

function disposeRoom(code) {
  const room = rooms.get(code);
  if (room?.combat) {
    for (const c of room.combat.values()) {
      if (c.graceTimer) clearTimeout(c.graceTimer);
    }
  }
  const departedUids = room?.players ? Object.keys(room.players) : [];
  rooms.delete(code);
  for (const uid of departedUids) {
    const activeSocket = Array.from(clients).some((c) => !c.superseded && c.uid === uid);
    const inOtherRoom = Array.from(rooms.values()).some((r) => !r.winnerUid && r.players[uid]);
    if (!activeSocket && !inOtherRoom) sessions.delete(uid);
  }
}

function finalizePlayerRemoval(room, uid, op) {
  const player = room.players[uid];
  if (!player) return;
  const code = room.code;
  const now = Date.now();
  clearGrace(room, uid);
  room.sockets?.delete(uid);

  if (room.winnerUid) {
    delete room.players[uid];
    room.combat?.delete(uid);
    const anyLeft = Array.from(clients).some((c) => !c.superseded && c.roomCode === code);
    if (!anyLeft || Object.keys(room.players).length === 0) {
      disposeRoom(code);
    }
    broadcastPublicRooms();
    return;
  }

  const live = room.start > 0 && now >= room.start;
  room.rev += 1;
  room.updated = now;
  room.actor = uid;
  room.target = uid;
  room.action = op;

  if (!live) {
    delete room.players[uid];
    room.combat?.delete(uid);
    const remaining = Object.keys(room.players);
    if (remaining.length === 0) {
      room.winnerUid = '__closed__';
      disposeRoom(code);
      broadcastPublicRooms();
      return;
    }
    if (room.hostUid === uid) {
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
    broadcastPublicRooms();
    return;
  }

  // Live match leave or expired grace timeout: eliminate player, check last-player-standing.
  player.alive = false;
  player.hp = 0;
  const remainingCount = Object.keys(room.players).length;
  const alive = Object.values(room.players).filter((p) => p.alive);
  if (remainingCount <= 1 || alive.length === 0) {
    room.winnerUid = '__closed__';
    disposeRoom(code);
    broadcastPublicRooms();
    return;
  }
  if (alive.length === 1) {
    room.winnerUid = alive[0].uid;
  }
  broadcastRoom(room);
  broadcastPublicRooms();
}

function removePlayerFromRoom(client, op = 'leave', allowGrace = false) {
  if (client.superseded) return;
  const code = client.roomCode;
  if (!code) return;
  client.roomCode = '';
  const room = rooms.get(code);
  if (!room || !room.players[client.uid]) return;

  // Ignore closes from sockets that are no longer the active socket for this uid.
  const active = room.sockets?.get(client.uid);
  if (active && active !== client) return;

  const now = Date.now();
  const live = room.start > 0 && now >= room.start;
  const player = room.players[client.uid];

  // Give mobile 4G players a grace window to reconnect without being eliminated on brief drops.
  if (allowGrace && live && !room.winnerUid && player.alive && op !== 'leave') {
    room.sockets?.delete(client.uid);
    const combat = ensureCombat(room, client.uid, player.gun);
    clearGrace(room, client.uid);
    combat.disconnectAt = now;
    combat.graceTimer = setTimeout(() => {
      combat.graceTimer = null;
      const curRoom = rooms.get(code);
      if (!curRoom || curRoom.winnerUid || !curRoom.players[client.uid]) return;
      if (curRoom.sockets?.has(client.uid)) return;
      finalizePlayerRemoval(curRoom, client.uid, 'timeout');
    }, RECONNECT_GRACE_MS);
    return;
  }

  finalizePlayerRemoval(room, client.uid, op);
}

function validateAim(aim) {
  if (!aim || typeof aim !== 'object') return { ok: false, reason: 'missing_aim' };
  if (aim.inBox !== true) return { ok: false, reason: 'out_of_hitbox' };
  const x = Number(aim.x);
  const y = Number(aim.y);
  const w = Number(aim.w);
  const h = Number(aim.h);
  const dx = Number(aim.dx);
  const dy = Number(aim.dy);
  const conf = aim.conf === undefined ? 1 : Number(aim.conf);
  if (![x, y, w, h, dx, dy, conf].every(Number.isFinite)) {
    return { ok: false, reason: 'invalid_aim' };
  }
  if (x < 0 || x > 1 || y < 0 || y > 1) return { ok: false, reason: 'out_of_bounds' };
  if (w < 0.02 || w > 0.95 || h < 0.02 || h > 0.95) return { ok: false, reason: 'invalid_box' };
  // Reticle center must fall strictly within the detected target hitbox bounds.
  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) return { ok: false, reason: 'missed_hitbox' };
  if (conf < 0.45) return { ok: false, reason: 'low_confidence' };
  return { ok: true, head: aim.head === true };
}

function canClaimUid(uid, providedToken, currentClient) {
  const existingToken = sessions.get(uid);
  if (!existingToken) return true;
  if (currentClient.uid === uid && currentClient.sessionToken === existingToken) return true;
  if (providedToken && providedToken === existingToken) return true;
  // Allow reclaiming only if no active socket and no live room holds this uid.
  for (const c of clients) {
    if (!c.superseded && c !== currentClient && c.uid === uid) return false;
  }
  for (const room of rooms.values()) {
    if (!room.winnerUid && room.players[uid]) return false;
  }
  return true;
}

function claimUid(client, rawUid, rawToken) {
  const requested = cleanUid(rawUid);
  const token = cleanToken(rawToken);
  if (!requested) return { ok: true };
  if (!canClaimUid(requested, token, client)) return { ok: false };
  const existingToken = sessions.get(requested);
  client.uid = requested;
  if (existingToken && (token === existingToken || client.sessionToken === existingToken)) {
    client.sessionToken = existingToken;
  } else {
    client.sessionToken = makeToken();
    sessions.set(requested, client.sessionToken);
  }
  return { ok: true };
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
    releaseNotes: '10-Player Live Shooting Rooms, Hardened Hit Validation, Mobile HUD, and AR Stability Upgrade.',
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

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/ws', 'http://localhost');
  const queryVersion = url.searchParams.get('v') || '';

  const defaultUid = 'P-' + crypto.randomBytes(6).toString('hex').toUpperCase();
  const defaultToken = makeToken();
  sessions.set(defaultUid, defaultToken);

  const client = {
    ws,
    uid: defaultUid,
    sessionToken: defaultToken,
    callsign: 'Ranger',
    gun: 0,
    roomCode: '',
    isAlive: true,
    superseded: false,
  };
  clients.add(client);

  ws.on('error', () => {
    clients.delete(client);
    removePlayerFromRoom(client, 'timeout', true);
  });

  sendJson(ws, {
    type: 'system:version',
    version: APP_VERSION,
    mandatory: true,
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

  sendJson(ws, { type: 'rooms:public', rooms: getPublicRooms() });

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
      const claim = claimUid(client, msg.uid, msg.sessionToken);
      if (!claim.ok) {
        sendJson(ws, { type: 'room:error', message: 'Player session is active on another connection.' });
        return;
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
        sessionToken: client.sessionToken,
        version: APP_VERSION,
        serverNow: now,
      });
      sendJson(ws, { type: 'rooms:public', rooms: getPublicRooms() });
      return;
    }

    if (msg.type === 'rooms:list') {
      sendJson(ws, { type: 'rooms:public', rooms: getPublicRooms() });
      return;
    }

    if (msg.type === 'room:create') {
      if (msg.clientVersion && msg.clientVersion !== APP_VERSION) {
        sendJson(ws, { type: 'mandatory_update', version: APP_VERSION, mandatory: true });
        return;
      }
      const claim = claimUid(client, msg.uid, msg.sessionToken);
      if (!claim.ok) {
        sendJson(ws, { type: 'room:error', message: 'Player session is active on another connection.' });
        return;
      }
      if (client.roomCode) removePlayerFromRoom(client, 'leave', false);
      client.callsign = cleanCallsign(msg.callsign ?? client.callsign);
      client.gun = cleanGun(msg.gun ?? client.gun);
      const visibility = msg.visibility === 'private' ? 'private' : 'public';
      const code = makeRoomCode();
      const room = {
        code,
        title: cleanTitle(msg.title, client.callsign),
        visibility,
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
        combat: new Map(),
        sockets: new Map(),
      };
      ensureCombat(room, client.uid, client.gun);
      bindSocket(room, client.uid, client);
      rooms.set(code, room);
      client.roomCode = code;
      sendJson(ws, { type: 'room:joined', state: serializeRoom(room), serverNow: now });
      broadcastPublicRooms();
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
      const claim = claimUid(client, msg.uid, msg.sessionToken);
      if (!claim.ok) {
        sendJson(ws, { type: 'room:error', message: 'Player session is active on another connection.' });
        return;
      }
      client.callsign = cleanCallsign(msg.callsign ?? client.callsign);
      client.gun = cleanGun(msg.gun ?? client.gun);

      if (client.roomCode && client.roomCode !== code) {
        removePlayerFromRoom(client, 'leave', false);
      }

      const existing = room.players[client.uid];
      if (!existing) {
        if (Object.keys(room.players).length >= room.maxPlayers) {
          sendJson(ws, { type: 'room:error', message: 'Room is full (10/10 players).' });
          return;
        }
        const slot = nextSlot(room);
        if (slot < 0) {
          sendJson(ws, { type: 'room:error', message: 'Room is full (10/10 players).' });
          return;
        }
        const np = makePlayer(client.uid, client.callsign, client.gun, slot, now);
        if (room.start > 0) np.ready = true;
        room.players[client.uid] = np;
        ensureCombat(room, client.uid, np.gun);
      } else {
        existing.seen = now;
        existing.name = client.callsign;
        if (!room.start) existing.gun = client.gun;
        ensureCombat(room, client.uid, existing.gun);
      }
      bindSocket(room, client.uid, client);
      room.rev += 1;
      room.updated = now;
      room.actor = client.uid;
      room.target = client.uid;
      room.action = existing ? 'reconnect' : 'join';
      client.roomCode = code;

      sendJson(ws, { type: 'room:joined', state: serializeRoom(room), serverNow: now });
      broadcastRoom(room);
      broadcastPublicRooms();
      return;
    }

    if (msg.type === 'room:action') {
      const code = String(msg.code || client.roomCode || '').toUpperCase();
      const room = rooms.get(code);
      if (!room || !room.players[client.uid]) return;
      if (room.sockets?.get(client.uid) && room.sockets.get(client.uid) !== client) return;
      const op = String(msg.op || '');
      const me = room.players[client.uid];
      const live = room.start > 0 && now >= room.start;
      const combat = ensureCombat(room, client.uid, me.gun);

      if (op === 'leave') {
        removePlayerFromRoom(client, 'leave', false);
        return;
      }

      if (room.winnerUid || now - room.created > ROOM_TTL_MS) return;

      if (op === 'ping') {
        me.seen = now;
        sendJson(ws, { type: 'pong', serverNow: now });
        return;
      }

      if (op === 'gun' && !room.start) {
        me.gun = cleanGun(msg.gun);
        me.seen = now;
        combat.maxAmmo = maxMagForGun(me.gun);
        combat.ammo = combat.maxAmmo;
        combat.reloadingUntil = 0;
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
        broadcastPublicRooms();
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
        broadcastPublicRooms();
        return;
      }

      if (!live || !me.alive || me.hp <= 0) {
        if (op === 'hit' || op === 'pill' || op === 'stim' || op === 'reload') {
          sendJson(ws, { type: 'shot:reject', op, reason: !live ? 'not_live' : 'player_down', shotId: String(msg.shotId || '') });
        }
        return;
      }

      if (op === 'reload') {
        if (combat.reloadingUntil > 0 && now < combat.reloadingUntil) return;
        if (combat.ammo >= combat.maxAmmo) {
          sendJson(ws, { type: 'reload:ack', ammo: combat.ammo, maxAmmo: combat.maxAmmo, reloadingUntil: 0 });
          return;
        }
        const dur = minReloadMsForGun(me.gun);
        combat.reloadingUntil = now + dur;
        me.seen = now;
        sendJson(ws, { type: 'reload:ack', ammo: combat.ammo, maxAmmo: combat.maxAmmo, reloadingUntil: combat.reloadingUntil });
        return;
      }

      if (op === 'hit') {
        const shotId = String(msg.shotId || '').slice(0, 64);
        const reject = (reason) => sendJson(ws, { type: 'shot:reject', op: 'hit', reason, shotId });

        if (!/^[A-Za-z0-9:_-]{4,64}$/.test(shotId)) return reject('invalid_shot_id');
        if (combat.shotIds.has(shotId)) return reject('duplicate_shot');

        const targetUid = String(msg.targetUid || '');
        const lockAge = Number(msg.lockAge);
        const target = room.players[targetUid];
        if (!target || targetUid === client.uid) return reject('invalid_target');
        if (!target.alive || target.hp <= 0) return reject('target_down');
        if (!Number.isFinite(lockAge) || lockAge < 0 || lockAge > 450) return reject('stale_lock');

        // Resolve completed reloads before validating ammo.
        if (combat.reloadingUntil > 0) {
          if (now < combat.reloadingUntil) return reject('reloading');
          combat.reloadingUntil = 0;
          combat.ammo = combat.maxAmmo;
        }
        if (combat.ammo <= 0) return reject('empty_mag');

        const aimCheck = validateAim(msg.aim);
        if (!aimCheck.ok) return reject(aimCheck.reason);

        const cat = Math.floor(me.gun / 6);
        const minInterval = INTERVAL[cat] ?? 270;
        if (now - me.shot < minInterval - 20) return reject('cooldown');

        // Record shotId only after validation checks pass so we never double-apply damage.
        rememberShotId(combat, shotId);
        combat.ammo = Math.max(0, combat.ammo - 1);

        const dmg = DAMAGE[cat] ?? 14;
        me.shot = now;
        me.seen = now;
        target.hp = Math.max(0, target.hp - dmg);
        room.rev += 1;
        room.updated = now;
        room.actor = client.uid;
        room.target = targetUid;
        room.action = 'hit';

        let killed = false;
        if (target.hp === 0) {
          killed = true;
          target.alive = false;
          target.deaths += 1;
          me.kills += 1;
          const alive = Object.values(room.players).filter((p) => p.alive);
          if (alive.length <= 1) {
            room.winnerUid = alive[0]?.uid || client.uid;
          }
        }
        sendJson(ws, {
          type: 'hit:ack',
          shotId,
          targetUid,
          dmg,
          targetHp: target.hp,
          ammo: combat.ammo,
          maxAmmo: combat.maxAmmo,
          killed,
          serverNow: now,
        });
        broadcastRoom(room);
        if (room.winnerUid) broadcastPublicRooms();
        return;
      }

      if (op === 'pill' || op === 'stim') {
        if (me.hp >= 100) return sendJson(ws, { type: 'shot:reject', op, reason: 'full_hp' });
        if (!me[op]) return sendJson(ws, { type: 'shot:reject', op, reason: 'already_used' });
        if (now - me.healAt < HEAL_COOLDOWN_MS) return sendJson(ws, { type: 'shot:reject', op, reason: 'cooldown' });
        const before = me.hp;
        me.hp = Math.min(100, me.hp + (op === 'pill' ? 25 : 40));
        me[op] = 0;
        me.healAt = now;
        me.seen = now;
        room.rev += 1;
        room.updated = now;
        room.actor = client.uid;
        room.target = client.uid;
        room.action = op;
        sendJson(ws, {
          type: 'heal:ack',
          op,
          hp: me.hp,
          gained: me.hp - before,
          nextHealAt: me.healAt + HEAL_COOLDOWN_MS,
          serverNow: now,
        });
        broadcastRoom(room);
      }
    }
  });

  ws.on('close', () => {
    clients.delete(client);
    removePlayerFromRoom(client, 'timeout', true);
  });
});

// Heartbeat & stale room cleanup
setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (!c.isAlive) {
      try { c.ws.terminate(); } catch {}
      clients.delete(c);
      removePlayerFromRoom(c, 'timeout', true);
      continue;
    }
    c.isAlive = false;
    try {
      c.ws.ping();
    } catch {}
  }

  for (const [code, room] of rooms.entries()) {
    const anyConnected = Array.from(clients).some((c) => !c.superseded && c.roomCode === code);
    if (
      now - room.created > ROOM_TTL_MS ||
      Object.keys(room.players).length === 0 ||
      (room.winnerUid && (!anyConnected || now - room.updated > 60000)) ||
      (!anyConnected && now - room.updated > 120000)
    ) {
      disposeRoom(code);
      broadcastPublicRooms();
    }
  }
}, 20000);

server.listen(PORT, HOST, () => {
  console.log(`Strikebeam AR v${APP_VERSION} listening on http://${HOST}:${PORT}`);
});
