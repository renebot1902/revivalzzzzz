/* =====================================================================
 * SECTOR OVERRIDE – server.js
 * Node.js-Backend (Agent 6): Express (statische Dateien) + WebSocket-Lobby
 * mit 4-stelligen Raumcodes, autoritativer Game-Loop (20 Ticks/s, 10
 * Snapshots/s), Custom-Map-Sync, KI-Bots als Lückenfüller, 30 s
 * Platzreservierung bei Verbindungsabbruch (Mobile-Reconnect).
 * Start: npm install && npm start   (Port: process.env.PORT || 3000)
 * Dateien (alle im selben Ordner): package.json, server.js, index.html,
 * game.js (Spielkern, auch hier im Server genutzt), client.js
 * ===================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');

require('./game.js');
const SO = globalThis.SO;
const C = SO.C;

const PORT = process.env.PORT || 3000;
const MAX_ROOMS = 200;
const GRACE_MS = C.RECONNECT_GRACE * 1000;

/* ------------------------------- HTTP ------------------------------- */
const app = express();
app.disable('x-powered-by');
// Dateien beim Start einlesen und gzip-komprimieren (3D-Bibliothek Three.js kommt aus node_modules)
const THREE_DIR = path.dirname(require.resolve('three'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const FILES = {
  '/': [path.join(__dirname, 'index.html'), 'no-cache'],
  '/index.html': [path.join(__dirname, 'index.html'), 'no-cache'],
  '/game.js': [path.join(__dirname, 'game.js'), 'no-cache'],
  '/client.js': [path.join(__dirname, 'client.js'), 'no-cache'],
  '/vendor/three/three.module.js': [path.join(THREE_DIR, 'three.module.js'), 'public, max-age=604800'],
  '/vendor/three/three.core.js': [path.join(THREE_DIR, 'three.core.js'), 'public, max-age=604800']
};
const CACHE = new Map();
for (const [route, [file, cc]] of Object.entries(FILES)) {
  const raw = fs.readFileSync(file);
  CACHE.set(route, { raw, gz: zlib.gzipSync(raw, { level: 9 }), type: TYPES[path.extname(file)] || 'application/octet-stream', cc, etag: '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16) + '"' });
}
app.get(Object.keys(FILES), (req, res) => {
  const f = CACHE.get(req.path);
  res.setHeader('Content-Type', f.type);
  res.setHeader('Cache-Control', f.cc);
  res.setHeader('ETag', f.etag);
  res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === f.etag) return res.status(304).end();
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) { res.setHeader('Content-Encoding', 'gzip'); return res.end(f.gz); }
  res.end(f.raw);
});
app.get('/health', (req, res) => res.json({ ok: true, version: C.VERSION, rooms: rooms.size, clients: clients.size, uptime: Math.round(process.uptime()) }));

/* ------------------- Besucher-Zähler (nur für den Betreiber) -------------------
 * Zählt pro Tag (Wiener Zeit): Spiel geöffnet, verschiedene Geräte, gestartete
 * Solo-/Online-Partien. Keine IP-Adressen, nur eine zufällige Geräte-ID.
 * Ansehen: /stats?key=<STATS_KEY>   (STATS_KEY als Railway-Variable setzen)
 * Speicherort: /data (Railway-Volume) – sonst im App-Ordner (geht bei Redeploy verloren).
 * ------------------------------------------------------------------------------ */
const STATS_KEY = process.env.STATS_KEY || '';
const STATS_DIR = process.env.STATS_DIR || (fs.existsSync('/data') ? '/data' : __dirname);
const STATS_FILE = path.join(STATS_DIR, 'so-stats.json');
let stats = { days: {}, devDay: '', devs: [] };
try { stats = Object.assign(stats, JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'))); } catch (e) { /* neu */ }
let devSet = new Set(stats.devs || []), statsDirty = false;
const viennaDay = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(d || new Date());
function statDay() {
  const d = viennaDay();
  if (stats.devDay !== d) { stats.devDay = d; devSet = new Set(); }
  return stats.days[d] || (stats.days[d] = { opens: 0, devices: 0, solo: 0, online: 0, editor: 0 });
}
function saveStats() {
  if (!statsDirty) return;
  statsDirty = false;
  stats.devs = [...devSet];
  // nur die letzten 400 Tage behalten
  const keys = Object.keys(stats.days).sort();
  while (keys.length > 400) delete stats.days[keys.shift()];
  fs.writeFile(STATS_FILE, JSON.stringify(stats), err => { if (err) console.error('Statistik speichern fehlgeschlagen:', err.message); });
}
setInterval(saveStats, 20000).unref();
process.on('SIGTERM', () => { saveStats(); setTimeout(() => process.exit(0), 300); });
const hitRate = new Map();
app.post('/api/hit', express.json({ limit: '2kb' }), (req, res) => {
  res.status(204).end();
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now(), r = hitRate.get(ip) || { t: now, n: 0 };
  if (now - r.t > 60000) { r.t = now; r.n = 0; }
  if (++r.n > 30) return;
  hitRate.set(ip, r);
  const b = req.body || {}, day = statDay();
  const dev = typeof b.d === 'string' ? b.d.slice(0, 40) : '';
  if (b.k === 'open') {
    day.opens++;
    if (dev && !devSet.has(dev)) { devSet.add(dev); day.devices = devSet.size; }
  } else if (b.k === 'game') {
    if (b.m === 'online') day.online++; else if (b.m === 'editor') day.editor++; else day.solo++;
  } else return;
  statsDirty = true;
});
setInterval(() => { const now = Date.now(); for (const [k, v] of hitRate) if (now - v.t > 120000) hitRate.delete(k); }, 60000).unref();
app.get('/stats', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (!STATS_KEY || req.query.key !== STATS_KEY) return res.status(404).send('Nicht gefunden');
  statDay();
  const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const keys = Object.keys(stats.days).sort().reverse();
  const sum = (k, n) => keys.slice(0, n).reduce((a, d) => a + (stats.days[d][k] || 0), 0);
  const fmt = d => { const [y, m, dd] = d.split('-'); const wd = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(d + 'T12:00:00Z').getUTCDay()]; return wd + ' ' + dd + '.' + m + '.' + y; };
  const today = viennaDay(), t = stats.days[today] || {};
  const rows = keys.slice(0, 60).map(d => { const x = stats.days[d]; return '<tr' + (d === today ? ' class="td"' : '') + '><td>' + fmt(d) + '</td><td>' + (x.opens || 0) + '</td><td>' + (x.devices || 0) + '</td><td>' + (x.solo || 0) + '</td><td>' + (x.online || 0) + '</td></tr>'; }).join('');
  let online = 0; for (const c of clients.values()) if (c.ws && c.ws.readyState === WebSocket.OPEN) online++;
  res.type('html').send('<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">' +
    '<title>SECTOR OVERRIDE – Statistik</title><style>body{margin:0;background:#0c1420;color:#eef4fb;font:15px system-ui,sans-serif;padding:16px}h1{font-size:20px;margin:0 0 4px}.m{color:#9fb0c4;font-size:13px}' +
    '.cards{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0}.c{background:#16233a;border:1px solid #23344f;border-radius:12px;padding:10px 14px;min-width:120px}.c b{display:block;font-size:26px}' +
    'table{border-collapse:collapse;width:100%;max-width:620px}th,td{text-align:right;padding:7px 8px;border-bottom:1px solid #1d2b42}th:first-child,td:first-child{text-align:left}th{color:#9fb0c4;font-weight:600;font-size:13px}tr.td td{color:#7dffb0;font-weight:700}' +
    'button{font:inherit;color:#eef4fb;background:#1b2a44;border:1px solid #2b4266;border-radius:10px;padding:8px 12px;margin-top:14px;cursor:pointer}</style></head><body>' +
    '<h1>SECTOR OVERRIDE – Statistik</h1><div class="m">Stand ' + esc(new Date().toLocaleString('de-AT', { timeZone: 'Europe/Vienna' })) + ' · Version ' + esc(C.VERSION) + '</div>' +
    '<div class="cards"><div class="c">Heute geöffnet<b>' + (t.opens || 0) + '</b></div><div class="c">Heute Geräte<b>' + (t.devices || 0) + '</b></div><div class="c">Heute Partien<b>' + ((t.solo || 0) + (t.online || 0)) + '</b></div>' +
    '<div class="c">Gerade online<b>' + online + '</b></div><div class="c">Offene Räume<b>' + rooms.size + '</b></div><div class="c">7 Tage geöffnet<b>' + sum('opens', 7) + '</b></div><div class="c">30 Tage geöffnet<b>' + sum('opens', 30) + '</b></div></div>' +
    '<table><tr><th>Tag</th><th>Geöffnet</th><th>Geräte</th><th>Solo-Partien</th><th>Online-Partien</th></tr>' + (rows || '<tr><td colspan="5">Noch keine Daten</td></tr>') + '</table>' +
    '<p class="m">„Geöffnet“ zählt jedes Laden der Seite, „Geräte“ verschiedene Handys/PCs pro Tag. Online-Partien werden pro Spieler gezählt.' +
    (STATS_DIR === '/data' ? '' : ' <b style="color:#ffd24a">Hinweis: Kein dauerhafter Speicher eingerichtet – Zahlen gehen bei einem Neustart verloren.</b>') + '</p>' +
    '<button id="me">Dieses Gerät nicht mitzählen</button> <span class="m" id="st"></span>' +
    '<script>var b=document.getElementById("me"),st=document.getElementById("st");function u(){var on=localStorage.getItem("so_nocount")==="1";b.textContent=on?"Dieses Gerät wieder mitzählen":"Dieses Gerät nicht mitzählen";st.textContent=on?"Dieses Gerät wird nicht gezählt.":"";}' +
    'b.onclick=function(){if(localStorage.getItem("so_nocount")==="1")localStorage.removeItem("so_nocount");else localStorage.setItem("so_nocount","1");u();};u();</script></body></html>');
});
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 400 * 1024 });

/* ------------------------------ Zustand ------------------------------ */
const clients = new Map(); // token → { token, id, name, ws, room, rate, rateT }
const rooms = new Map();   // code → room
let nextClientId = 1;

const cleanName = n => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Kommandant';
const send = (c, m) => { if (c && c.ws && c.ws.readyState === WebSocket.OPEN) { try { c.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch (e) { /* weg */ } } };
const roomClients = room => room.slots.filter(s => s.kind === 'human').map(s => clients.get(s.token)).filter(Boolean);
const broadcast = (room, m) => { const str = JSON.stringify(m); for (const c of roomClients(room)) send(c, str); };

function newCode() {
  for (let i = 0; i < 500; i++) {
    const c = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(c)) return c;
  }
  return null;
}
function makeSlots(mode) {
  return mode === '2v2'
    ? [0, 1, 2, 3].map(i => ({ i, team: i < 2 ? 0 : 1, kind: 'open' }))
    : [{ i: 0, team: 0, kind: 'open' }, { i: 1, team: 1, kind: 'open' }];
}
function setStdMap(room, id) {
  const m = SO.getStandardMap(id) || SO.STANDARD_MAPS[0];
  room.map = m.data; room.mapName = m.name; room.mapSrc = 'std:' + m.id;
}
function lobbyState(room, c) {
  return {
    t: 'room', code: room.code, state: room.state, mode: room.mode, rules: room.rules, mapSrc: room.mapSrc, mapName: room.mapName,
    isHost: c.token === room.host,
    slots: room.slots.map(s => ({
      i: s.i, team: s.team, kind: s.kind, name: s.kind === 'human' ? s.name : s.kind === 'bot' ? 'KI' : '',
      diff: s.diff || 'taktiker', conn: s.kind === 'human' ? !s.discAt : true, host: s.token === room.host, me: s.token === c.token
    }))
  };
}
function sendLobby(room) { for (const c of roomClients(room)) send(c, lobbyState(room, c)); }
function sendMap(room, c) {
  const m = { t: 'mapData', map: room.map, src: room.mapSrc };
  if (c) send(c, m); else broadcast(room, m);
}
function slotOf(room, token) { return room.slots.find(s => s.kind === 'human' && s.token === token) || null; }
function pickHost(room) {
  const h = room.slots.find(s => s.kind === 'human' && !s.discAt) || room.slots.find(s => s.kind === 'human');
  room.host = h ? h.token : null;
}

/* ------------------------------- Räume ------------------------------- */
function createRoom(c) {
  if (rooms.size >= MAX_ROOMS) return send(c, { t: 'error', msg: 'Server voll – bitte später erneut versuchen.' });
  const code = newCode();
  if (!code) return send(c, { t: 'error', msg: 'Kein freier Raumcode.' });
  leaveRoom(c, true);
  const room = { code, host: c.token, mode: '1v1', slots: makeSlots('1v1'), rules: SO.normalizeRules({}), state: 'lobby', engine: null, ev: [], cmds: [], created: Date.now(), emptySince: 0 };
  setStdMap(room, 'std-delta');
  Object.assign(room.slots[0], { kind: 'human', token: c.token, name: c.name });
  Object.assign(room.slots[1], { kind: 'bot', diff: 'taktiker' });
  rooms.set(code, room);
  c.room = code;
  sendLobby(room); sendMap(room, c);
  console.log('[Raum] ' + code + ' erstellt von ' + c.name);
}
function joinRoom(c, code) {
  code = String(code || '').replace(/\D/g, '').slice(0, 4);
  const room = rooms.get(code);
  if (!room) return send(c, { t: 'error', msg: 'Raum ' + code + ' existiert nicht.' });
  const mine = slotOf(room, c.token);
  if (mine) { c.room = code; return resumeClient(c, room, mine); }
  if (room.state !== 'lobby') return send(c, { t: 'error', msg: 'In diesem Raum läuft bereits eine Schlacht.' });
  const counts = [0, 1].map(t => room.slots.filter(s => s.team === t && s.kind !== 'open').length);
  const open = room.slots.filter(s => s.kind === 'open').sort((a, b) => counts[a.team] - counts[b.team]);
  let slot = open[0];
  if (!slot) slot = room.slots.find(s => s.kind === 'bot');
  if (!slot) return send(c, { t: 'error', msg: 'Der Raum ist voll.' });
  leaveRoom(c, true);
  Object.assign(slot, { kind: 'human', token: c.token, name: c.name, discAt: 0, botTakeover: false });
  c.room = code;
  sendLobby(room); sendMap(room, c);
  broadcast(room, { t: 'status', msg: c.name + ' ist beigetreten' });
}
function leaveRoom(c, silent) {
  const room = rooms.get(c.room);
  c.room = null;
  if (!room) return;
  const s = slotOf(room, c.token);
  if (s) {
    if (room.state === 'playing' && room.engine) {
      room.engine.setBot(s.i, 'taktiker');
      Object.assign(s, { kind: 'bot', diff: 'taktiker', token: null, leftName: s.name });
      if (!silent) broadcast(room, { t: 'status', msg: s.leftName + ' hat das Spiel verlassen – KI übernimmt.', warn: true });
    } else {
      Object.assign(s, { kind: 'open', token: null, name: '', discAt: 0 });
    }
  }
  send(c, { t: 'left' });
  if (room.host === c.token) pickHost(room);
  if (!room.slots.some(x => x.kind === 'human')) { closeRoom(room); return; }
  sendLobby(room);
}
function closeRoom(room) {
  rooms.delete(room.code);
  for (const s of room.slots) if (s.kind === 'human') { const c = clients.get(s.token); if (c && c.room === room.code) c.room = null; }
  console.log('[Raum] ' + room.code + ' geschlossen');
}
function resumeClient(c, room, slot) {
  slot.discAt = 0; slot.name = c.name || slot.name;
  if (room.state === 'playing' && room.engine) {
    if (slot.botTakeover) { room.engine.removeBot(slot.i); slot.botTakeover = false; }
    send(c, startMsg(room, slot.i));
    broadcast(room, { t: 'status', msg: slot.name + ' ist wieder da' });
  }
  sendLobby(room);
  if (room.state === 'lobby') sendMap(room, c);
}
function setMode(room, mode) {
  if (mode !== '1v1' && mode !== '2v2') return;
  if (mode === room.mode) return;
  const occ = room.slots.filter(s => s.kind !== 'open');
  const humans = occ.filter(s => s.kind === 'human');
  const nslots = makeSlots(mode);
  if (humans.length > nslots.length) return 'Zu viele Spieler für ' + mode + '.';
  for (const h of humans) {
    const free = nslots.find(s => s.kind === 'open' && s.team === h.team) || nslots.find(s => s.kind === 'open');
    Object.assign(free, { kind: 'human', token: h.token, name: h.name, discAt: h.discAt || 0 });
  }
  for (const b of occ.filter(s => s.kind === 'bot')) {
    const free = nslots.find(s => s.kind === 'open' && s.team === b.team);
    if (free) Object.assign(free, { kind: 'bot', diff: b.diff });
  }
  // Im 2v2 leere Plätze automatisch mit KI auffüllen
  if (mode === '2v2') for (const s of nslots) if (s.kind === 'open') Object.assign(s, { kind: 'bot', diff: 'taktiker' });
  room.slots = nslots; room.mode = mode;
  return null;
}
function startMsg(room, slotIdx) {
  return {
    t: 'start', code: room.code, map: room.map, mapName: room.mapName, rules: room.rules, mode: room.mode, seed: room.seed,
    slot: slotIdx, players: room.players, snap: room.engine.encodeSnapshot([])
  };
}
function startGame(room) {
  const teams = [0, 1].map(t => room.slots.some(s => s.team === t && s.kind !== 'open'));
  if (!teams[0] || !teams[1]) return 'Beide Teams brauchen mindestens einen Spieler oder KI-Bot.';
  const v = SO.validateMap(room.map);
  if (!v.ok) return 'Karte ungültig: ' + v.errors[0];
  room.players = room.slots.filter(s => s.kind !== 'open').map(s => ({ slot: s.i, team: s.team, name: s.kind === 'human' ? s.name : 'KI ' + (s.i + 1), bot: s.kind === 'bot', diff: s.diff || 'taktiker' }));
  room.seed = (Math.random() * 1e9) >>> 0;
  try {
    room.engine = new SO.Engine(room.map, { players: room.players, seed: room.seed, rules: room.rules, mode: room.mode });
  } catch (e) {
    console.error(e);
    return 'Die Karte konnte nicht geladen werden.';
  }
  room.state = 'playing'; room.ev = []; room.cmds = [];
  for (const s of room.slots) if (s.kind === 'human') { s.botTakeover = false; const c = clients.get(s.token); send(c, startMsg(room, s.i)); }
  sendLobby(room);
  console.log('[Raum] ' + room.code + ' Spiel gestartet (' + room.mode + ', ' + room.mapName + ')');
  return null;
}
function backToLobby(room) {
  room.state = 'lobby'; room.engine = null; room.ev = []; room.cmds = [];
  for (const s of room.slots) {
    if (s.kind === 'bot' && s.leftName) { Object.assign(s, { kind: 'open', leftName: null }); }
    if (s.kind === 'human') s.botTakeover = false;
  }
  sendLobby(room); sendMap(room);
}

/* ------------------------------ Game-Loop ------------------------------ */
function stepRoom(room) {
  const e = room.engine;
  if (!e) return;
  for (const [slot, cmd] of room.cmds) { try { e.command(slot, cmd); } catch (err) { /* ungültig */ } }
  room.cmds.length = 0;
  e.step();
  const evs = e.drainEvents();
  for (const x of evs) room.ev.push(x);
  if (e.tick % C.SNAP_EVERY === 0 || e.winner !== -1) {
    const snap = e.encodeSnapshot(room.ev);
    room.ev = [];
    snap.t = 'snap';
    broadcast(room, snap);
  }
  if (e.winner !== -1 && room.state === 'playing') {
    room.state = 'ended';
    broadcast(room, { t: 'end', winner: e.winner, reason: e.winReason, stats: e.stats, time: e.realTime() });
    sendLobby(room);
    console.log('[Raum] ' + room.code + ' Spielende – Sieger: Team ' + e.winner);
  }
}
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  let n = 0;
  while (now - lastTick >= 50 && n < 4) {
    lastTick += 50; n++;
    for (const room of rooms.values()) if (room.state === 'playing') { try { stepRoom(room); } catch (err) { console.error('[Engine]', err); } }
  }
  if (now - lastTick > 400) lastTick = now;
}, 20);

// Verbindungsabbrüche & Aufräumen (jede Sekunde)
setInterval(() => {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    let changed = false;
    for (const s of room.slots) {
      if (s.kind !== 'human' || !s.discAt) continue;
      if (now - s.discAt < GRACE_MS) continue;
      if (room.state === 'playing' && room.engine) {
        if (!s.botTakeover) { room.engine.setBot(s.i, 'taktiker'); s.botTakeover = true; broadcast(room, { t: 'status', msg: s.name + ' ist offline – die KI übernimmt vorübergehend.', warn: true }); changed = true; }
      } else if (room.state === 'lobby') {
        const c = clients.get(s.token); if (c && c.room === room.code) c.room = null;
        Object.assign(s, { kind: 'open', token: null, name: '', discAt: 0 }); changed = true;
        if (room.host && !room.slots.some(x => x.token === room.host)) pickHost(room);
      }
    }
    const connected = room.slots.some(s => s.kind === 'human' && !s.discAt);
    if (!connected) { if (!room.emptySince) room.emptySince = now; else if (now - room.emptySince > 90000) { closeRoom(room); continue; } }
    else room.emptySince = 0;
    if (!room.slots.some(s => s.kind === 'human')) { closeRoom(room); continue; }
    if (changed) sendLobby(room);
  }
  for (const [tok, c] of clients) if (!c.ws && !c.room && now - (c.lastSeen || 0) > 10 * 60 * 1000) clients.delete(tok);
}, 1000);

/* ----------------------------- WebSocket ----------------------------- */
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let client = null;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    try {
      if (m.t === 'hello') {
        let c = m.token && clients.get(String(m.token));
        if (c) { if (c.ws && c.ws !== ws) { try { c.ws.close(4000, 'replaced'); } catch (e) { /* egal */ } } }
        else { c = { token: crypto.randomBytes(16).toString('hex'), id: nextClientId++, room: null }; clients.set(c.token, c); }
        c.ws = ws; c.name = cleanName(m.name || c.name); c.lastSeen = Date.now(); c.rate = 0; c.rateT = Date.now();
        client = c;
        send(c, { t: 'welcome', token: c.token, id: c.id, version: C.VERSION });
        const room = c.room && rooms.get(c.room);
        const slot = room && slotOf(room, c.token);
        if (room && slot) resumeClient(c, room, slot);
        else c.room = null;
        return;
      }
      if (!client) return;
      const c = client;
      c.lastSeen = Date.now();
      const room = c.room && rooms.get(c.room);
      const isHost = room && room.host === c.token;
      switch (m.t) {
        case 'create': c.name = cleanName(m.name || c.name); createRoom(c); break;
        case 'join': c.name = cleanName(m.name || c.name); joinRoom(c, m.code); break;
        case 'leave': leaveRoom(c); break;
        case 'name': c.name = cleanName(m.name); if (room) { const s = slotOf(room, c.token); if (s) s.name = c.name; sendLobby(room); } break;
        case 'slot': {
          if (!room || room.state !== 'lobby') break;
          const target = room.slots[m.slot | 0];
          const mine = slotOf(room, c.token);
          if (!target || target.kind !== 'open' || !mine) break;
          Object.assign(target, { kind: 'human', token: c.token, name: mine.name, discAt: 0 });
          Object.assign(mine, { kind: 'open', token: null, name: '' });
          sendLobby(room);
          break;
        }
        case 'bot': {
          if (!room || !isHost || room.state !== 'lobby') break;
          const s = room.slots[m.slot | 0];
          if (!s || s.kind === 'human') break;
          if (m.diff && SO.DIFFICULTIES[m.diff]) Object.assign(s, { kind: 'bot', diff: m.diff });
          else Object.assign(s, { kind: 'open', diff: null });
          sendLobby(room);
          break;
        }
        case 'mode': {
          if (!room || !isHost || room.state !== 'lobby') break;
          const err = setMode(room, m.mode);
          if (err) send(c, { t: 'error', msg: err });
          sendLobby(room);
          break;
        }
        case 'rules': if (room && isHost && room.state === 'lobby') { room.rules = SO.normalizeRules(m.rules); sendLobby(room); } break;
        case 'map': {
          if (!room || !isHost || room.state !== 'lobby') break;
          const src = String(m.src || '');
          if (src.indexOf('std:') === 0) setStdMap(room, src.slice(4));
          else {
            const v = SO.validateMap(m.map);
            if (!v.ok) { send(c, { t: 'error', msg: 'Karte ungültig: ' + v.errors[0] }); break; }
            const p = SO.parseMap(m.map);
            room.map = SO.serializeMap(p); room.mapName = cleanName(m.name || p.name).slice(0, 40) || p.name; room.mapSrc = src.slice(0, 64);
          }
          sendLobby(room); sendMap(room);
          broadcast(room, { t: 'status', msg: 'Karte: ' + room.mapName });
          break;
        }
        case 'start': {
          if (!room || !isHost || room.state !== 'lobby') break;
          const err = startGame(room);
          if (err) send(c, { t: 'error', msg: err });
          break;
        }
        case 'lobby': if (room && isHost && room.state !== 'lobby') backToLobby(room); break;
        case 'cmd': {
          if (!room || room.state !== 'playing' || !m.c || typeof m.c !== 'object') break;
          const s = slotOf(room, c.token);
          if (!s) break;
          const now = Date.now();
          if (now - c.rateT > 1000) { c.rateT = now; c.rate = 0; }
          if (++c.rate > 40) break;
          room.cmds.push([s.i, m.c]);
          break;
        }
        case 'ping': {
          if (!room || room.state !== 'playing') break;
          const s = slotOf(room, c.token);
          if (!s || typeof m.x !== 'number' || typeof m.y !== 'number') break;
          const msg = JSON.stringify({ t: 'ping', x: m.x, y: m.y, slot: s.i, team: s.team, name: s.name });
          for (const o of room.slots) if (o.kind === 'human' && o.team === s.team) send(clients.get(o.token), msg);
          break;
        }
        case 'radio': {
          if (!room) break;
          const s = slotOf(room, c.token);
          const i = m.i | 0;
          if (!s || i < 0 || i >= SO.RADIO.length) break;
          const msg = JSON.stringify({ t: 'radio', i, slot: s.i, team: s.team, name: s.name });
          const all = SO.RADIO[i] === 'GG!';
          for (const o of room.slots) if (o.kind === 'human' && (all || o.team === s.team)) send(clients.get(o.token), msg);
          break;
        }
      }
    } catch (err) { console.error('[WS]', err); }
  });
  ws.on('close', () => {
    if (!client || client.ws !== ws) return;
    client.ws = null;
    client.lastSeen = Date.now();
    const room = client.room && rooms.get(client.room);
    const s = room && slotOf(room, client.token);
    if (s) {
      s.discAt = Date.now();
      if (room.state === 'playing') broadcast(room, { t: 'status', msg: s.name + ' hat die Verbindung verloren – Platz bleibt 30 s reserviert.', warn: true });
      sendLobby(room);
    }
  });
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { try { ws.terminate(); } catch (e) { /* egal */ } continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) { /* egal */ }
  }
}, 15000);

server.listen(PORT, () => console.log('SECTOR OVERRIDE läuft auf Port ' + PORT + ' (http://localhost:' + PORT + ')'));
