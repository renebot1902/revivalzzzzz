/* =====================================================================
 * SECTOR OVERRIDE – client.js
 * Alles, was nur im Browser läuft:
 *  1. Grafik (2.5D-Renderer)  2. Sound & Musik  3. Steuerung PC/Handy
 *  4. Karteneditor  5. Online-Netcode  6. Menüs, HUD & Spielablauf
 * ===================================================================== */

/* #####################################################################
 * ###  1. GRAFIK
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – renderer.js
 * Prozedurales High-DPI-2.5D-Rendering (Agent 2). Keine externen Bilder:
 * Terrain wird in Chunks gestochen scharf in der aktuellen Zoomstufe
 * vorgerendert, Einheiten/Gebäude/Effekte werden live gezeichnet.
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const T = SO.T, U = SO.util;
  const CH = 8;           // Chunk-Größe in Tiles
  const RH = 0.42;        // Felshöhe (2.5D)
  const MAX_PIXELS = 30e6;  // ~120 MB Terrain-Cache

  const PAL = {
    delta: {
      grass: ['#7cc96a', '#72bf61', '#88d276'], swamp: '#6b8f50', swampWater: '#4c7b5a', water: '#3b9fe6', deep: '#2a7fcc', shallow: '#68c3f1', foam: '#e3f6ff',
      sand: '#eadb9f', rockTop: '#b0ab9f', rockTop2: '#a29d90', rockSide: '#7d786d', rockDark: '#5d594f', road: '#ddd3b6', roadEdge: '#bcae8b', roadLine: '#fff8e6',
      bridge: '#c8965f', bridgeDark: '#8f6436', rail: '#6d4a29', deco: ['#ffe45c', '#ffffff', '#ff8fb8'], bg: '#123b5e', tuft: '#5aa64c'
    },
    canyon: {
      grass: ['#eecb8e', '#e7c083', '#f3d49b'], swamp: '#a29f62', swampWater: '#6f9178', water: '#2bb8be', deep: '#1c95a3', shallow: '#66d6d0', foam: '#eafffb',
      sand: '#f6e1b0', rockTop: '#d68e57', rockTop2: '#c97f4b', rockSide: '#a65d33', rockDark: '#7b4224', road: '#cdb38b', roadEdge: '#ad916a', roadLine: '#fbefd6',
      bridge: '#9aa0a8', bridgeDark: '#62666e', rail: '#454b53', deco: ['#5f9e57', '#c86b3a', '#efe5cf'], bg: '#5a3520', tuft: '#c9a46a'
    },
    archipel: {
      grass: ['#a8de7d', '#9dd672', '#b2e489'], swamp: '#7aa86a', swampWater: '#4fa59a', water: '#22c3d8', deep: '#138dbd', shallow: '#68e1e6', foam: '#f2ffff',
      sand: '#f7e8b9', rockTop: '#d2ccbd', rockTop2: '#c4bdac', rockSide: '#9c9584', rockDark: '#787160', road: '#efe6cc', roadEdge: '#d4c8a4', roadLine: '#ffffff',
      bridge: '#ece6d8', bridgeDark: '#aca596', rail: '#5d8fa9', deco: ['#2b5f9e', '#ffffff', '#ffd34d'], bg: '#0b5f86', tuft: '#7fc45c'
    },
    zitadelle: {
      grass: ['#cbd3dd', '#c3ccd7', '#d3dbe4'], swamp: '#8c9e92', swampWater: '#5f8a86', water: '#3fb5ff', deep: '#2b87d6', shallow: '#82d5ff', foam: '#ecf9ff',
      sand: '#e2e8ef', rockTop: '#717c8e', rockTop2: '#667183', rockSide: '#4d5667', rockDark: '#383f4c', road: '#9ca9b8', roadEdge: '#7f8c9d', roadLine: '#3ff0ff',
      bridge: '#adb9c7', bridgeDark: '#6f7b8b', rail: '#36e0ff', deco: ['#36e0ff', '#ff5ac8', '#ffffff'], bg: '#1d2531', tuft: '#aeb8c4'
    }
  };
  SO.PALETTES = PAL;

  const isWaterish = t => t === T.WATER || t === T.BRIDGE || t === T.BROKEN;
  const isLandT = t => t === T.GRASS || t === T.ROAD || t === T.SWAMP;
  function tc(team, k) {
    if (team < 0 || team === undefined) return k === 'dark' ? '#8a8376' : k === 'light' ? '#f6f1e7' : k === 'glow' ? 'rgba(230,222,206,' : SO.NEUTRAL_COLOR;
    return SO.TEAMS[team][k || 'color'];
  }
  SO.teamColor = tc;

  class Renderer {
    constructor(canvas) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.cam = { x: 24, y: 18, zoom: 32 };
      this.world = null;
      this.chunks = new Map();
      this.chunkScale = 0;
      this.lastZoomChange = 0;
      this.tracers = []; this.parts = []; this.decals = []; this.floaters = []; this.rings = []; this.markers = []; this.pings = [];
      this.time = 0;
      this.quality = 'high';
      this.iconCache = new Map();
      this.resize();
    }

    /* ---------------------------- Grundlagen ---------------------------- */
    resize() {
      const dpr = Math.min(G.devicePixelRatio || 1, 3);
      const r = this.cv.getBoundingClientRect();
      this.W = Math.max(1, r.width); this.H = Math.max(1, r.height); this.dpr = dpr;
      this.cv.width = Math.round(this.W * dpr); this.cv.height = Math.round(this.H * dpr);
    }
    setWorld(world) {
      this.world = world;
      this.pal = PAL[world.biome] || PAL.delta;
      this.chunks.clear();
      this._tv = -1; this._sv = -1;
      this.tracers.length = 0; this.parts.length = 0; this.decals.length = 0; this.floaters.length = 0; this.rings.length = 0; this.markers.length = 0; this.pings.length = 0;
      this._mmBase = null;
      this._prepStatic();
    }
    worldToScreen(x, y) { const z = this.cam.zoom; return [(x - this.cam.x) * z + this.W / 2, (y - this.cam.y) * z + this.H / 2]; }
    screenToWorld(sx, sy) { const z = this.cam.zoom; return [(sx - this.W / 2) / z + this.cam.x, (sy - this.H / 2) / z + this.cam.y]; }
    clampCam() {
      const W = this.world;
      if (!W) return;
      const c = this.cam;
      c.zoom = U.clamp(c.zoom, this.minZoom(), 72);
      const hw = this.W / 2 / c.zoom, hh = this.H / 2 / c.zoom;
      const mx = Math.min(2, W.w / 2), my = Math.min(2.5, W.h / 2);
      c.x = hw * 2 > W.w + mx * 2 ? W.w / 2 : U.clamp(c.x, hw - mx, W.w - hw + mx);
      c.y = hh * 2 > W.h + my * 2 ? W.h / 2 : U.clamp(c.y, hh - my, W.h - hh + my);
    }
    minZoom() { const W = this.world; if (!W) return 8; return Math.max(7, Math.min(this.W / (W.w + 6), this.H / (W.h + 6))); }
    zoomAt(sx, sy, factor) {
      const [wx, wy] = this.screenToWorld(sx, sy);
      this.cam.zoom = U.clamp(this.cam.zoom * factor, this.minZoom(), 72);
      const [nx, ny] = this.screenToWorld(sx, sy);
      this.cam.x += wx - nx; this.cam.y += wy - ny;
      this.lastZoomChange = performance.now();
      this.clampCam();
    }
    centerOn(x, y) { this.cam.x = x; this.cam.y = y; this.clampCam(); }

    _prepStatic(keepChunks) {
      const W = this.world, w = W.w, h = W.h, ter = W.terrain;
      this._tv = W.terrainVersion || 0;
      // Wassertiefe (Abstand zum Land, max 4)
      const depth = new Uint8Array(w * h).fill(9);
      const q = [];
      for (let i = 0; i < w * h; i++) if (!isWaterish(ter[i])) { depth[i] = 0; q.push(i); }
      for (let qi = 0; qi < q.length; qi++) {
        const i = q[qi], x = i % w, y = (i / w) | 0, d = depth[i];
        if (d >= 4) continue;
        for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
          if (n >= 0 && depth[n] > d + 1) { depth[n] = d + 1; q.push(n); }
        }
      }
      this.depth = depth;
      // Wasser-Tiefenbild (1 Pixel = 1 Tile) → bilinear hochskaliert = weiche Verläufe
      if (typeof document !== 'undefined') {
        const P = PAL[W.biome] || PAL.delta;
        const wc = document.createElement('canvas');
        wc.width = w; wc.height = h;
        const wx = wc.getContext('2d');
        const img = wx.createImageData(w, h);
        const hex = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
        const cs = hex(P.shallow), cw = hex(P.water), cd = hex(P.deep);
        for (let i = 0; i < w * h; i++) {
          const d = depth[i];
          const col = d <= 1 ? cs : d === 2 ? cw : cd;
          img.data[i * 4] = col[0]; img.data[i * 4 + 1] = col[1]; img.data[i * 4 + 2] = col[2]; img.data[i * 4 + 3] = 255;
        }
        wx.putImageData(img, 0, 0);
        this.waterImg = wc;
      }
      // Brücken-Ausrichtung
      this.bridgeDir = new Int8Array(w * h);
      const comps = W.bridges && W.bridges.length ? W.bridges : this._bridgeCompsFromTerrain();
      for (const br of comps) {
        let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
        for (const t of br.tiles) { const x = t % w, y = (t / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        const dir = (x1 - x0) >= (y1 - y0) ? 1 : 2;
        for (const t of br.tiles) this.bridgeDir[t] = dir;
      }
      if (!keepChunks) this.chunks.clear();
      this._mmBase = null;
    }
    /** Editor: nur einen Bereich neu zeichnen */
    markDirty(x0, y0, x1, y1) {
      this._prepStatic(true);
      const cx0 = Math.floor((x0 - 2) / CH), cx1 = Math.floor((x1 + 2) / CH), cy0 = Math.floor((y0 - 2) / CH), cy1 = Math.floor((y1 + 2) / CH);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) this.chunks.delete(cx + ',' + cy);
    }
    _bridgeCompsFromTerrain() {
      const W = this.world, w = W.w, h = W.h, ter = W.terrain;
      const seen = new Uint8Array(w * h), out = [];
      for (let i = 0; i < w * h; i++) {
        if (seen[i] || (ter[i] !== T.BRIDGE && ter[i] !== T.BROKEN)) continue;
        const tiles = [], st = [i]; seen[i] = 1;
        while (st.length) {
          const c = st.pop(); tiles.push(c);
          const x = c % w, y = (c / w) | 0;
          for (const n of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, y > 0 ? c - w : -1, y < h - 1 ? c + w : -1])
            if (n >= 0 && !seen[n] && (ter[n] === T.BRIDGE || ter[n] === T.BROKEN)) { seen[n] = 1; st.push(n); }
        }
        out.push({ tiles });
      }
      return out;
    }
    invalidateTerrain() { this._tv = -2; }

    /* ------------------------------ Chunks ------------------------------ */
    _chunk(cx, cy, scale) {
      const key = cx + ',' + cy;
      let ch = this.chunks.get(key);
      if (ch && ch.scale === scale) { ch.used = this.frame; return ch; }
      if (this._renders <= 0 && ch) { ch.used = this.frame; return ch; }
      if (this._renders <= 0 && !ch && this._anyChunk) return null;
      this._renders--;
      const size = Math.ceil(CH * scale);
      const cv = ch ? ch.cv : (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : document.createElement('canvas'));
      cv.width = size; cv.height = size;
      const c = cv.getContext('2d');
      c.setTransform(scale, 0, 0, scale, -cx * CH * scale, -cy * CH * scale);
      c.beginPath(); c.rect(cx * CH, cy * CH, CH, CH); c.clip();
      this._paintTerrain(c, cx * CH, cy * CH);
      ch = { cv, scale, used: this.frame, px: size * size };
      this.chunks.set(key, ch);
      // Speicherbudget (Pixel) – nie Chunks des aktuellen Frames verwerfen
      let total = 0;
      for (const v of this.chunks.values()) total += v.px;
      while (total > MAX_PIXELS && this.chunks.size > 1) {
        let oldK = null, oldU = 1e18;
        for (const [k, v] of this.chunks) if (v.used < oldU && v.used !== this.frame) { oldU = v.used; oldK = k; }
        if (!oldK) break;
        total -= this.chunks.get(oldK).px;
        this.chunks.delete(oldK);
      }
      return ch;
    }

    _paintTerrain(c, x0, y0) {
      const W = this.world, P = this.pal, w = W.w, h = W.h, ter = W.terrain, blk = W.blocked;
      const xa = Math.max(0, x0 - 1), xb = Math.min(w - 1, x0 + CH), ya = Math.max(0, y0 - 1), yb = Math.min(h - 1, y0 + CH + 1);
      const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? T.ROCK : ter[y * w + x];
      const H2 = U.hash2;
      const biome = W.biome;
      // 1) Grundfläche
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const t = ter[y * w + x];
        if (isWaterish(t)) c.fillStyle = P.water;
        else if (t === T.SWAMP) c.fillStyle = P.swamp;
        else if (t === T.ROCK) c.fillStyle = P.rockDark;
        else c.fillStyle = P.grass[0];
        c.fillRect(x - 0.01, y - 0.01, 1.02, 1.02);
      }
      // weiche Wassertiefen (bilinear skaliertes Tiefenbild statt Kacheln)
      if (this.waterImg) {
        c.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in c) c.imageSmoothingQuality = 'high';
        c.drawImage(this.waterImg, 0, 0, w, h);
      }
      // Land über dem Wasser-Überlauf wiederherstellen
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const t = ter[y * w + x];
        if (isWaterish(t)) continue;
        c.fillStyle = t === T.SWAMP ? P.swamp : t === T.ROCK ? P.rockDark : P.grass[0];
        c.fillRect(x - 0.01, y - 0.01, 1.02, 1.02);
      }
      // Gras-Flecken (organisch)
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const t = ter[y * w + x];
        if (t !== T.GRASS && t !== T.ROAD) continue;
        const r = H2(x, y, 1);
        if (r < 0.45) continue;
        c.fillStyle = r > 0.75 ? P.grass[2] : P.grass[1];
        c.globalAlpha = 0.75;
        c.beginPath(); c.arc(x + 0.5 + (H2(x, y, 2) - 0.5) * 0.5, y + 0.5 + (H2(x, y, 3) - 0.5) * 0.5, 0.45 + H2(x, y, 4) * 0.35, 0, 6.283); c.fill();
        c.globalAlpha = 1;
      }
      if (biome === 'zitadelle') {
        c.strokeStyle = 'rgba(70,85,105,0.18)'; c.lineWidth = 0.03;
        c.beginPath();
        for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) if (isLandT(ter[y * w + x]) && ter[y * w + x] !== T.SWAMP) { c.rect(x + 0.03, y + 0.03, 0.94, 0.94); }
        c.stroke();
      }
      // 2) Sumpf
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        if (ter[y * w + x] !== T.SWAMP) continue;
        c.fillStyle = P.swampWater;
        for (let k = 0; k < 2; k++) {
          const px = x + 0.2 + H2(x, y, 10 + k) * 0.6, py = y + 0.2 + H2(x, y, 20 + k) * 0.6;
          c.beginPath(); c.ellipse(px, py, 0.18 + H2(x, y, 30 + k) * 0.15, 0.1 + H2(x, y, 40 + k) * 0.08, 0, 0, 6.283); c.fill();
        }
        c.strokeStyle = '#3f6233'; c.lineWidth = 0.04;
        c.beginPath();
        const rx = x + H2(x, y, 50) * 0.8 + 0.1, ry = y + H2(x, y, 51) * 0.8 + 0.1;
        for (let k = 0; k < 3; k++) { c.moveTo(rx + k * 0.07, ry + 0.15); c.lineTo(rx + k * 0.07 - 0.04 + k * 0.03, ry - 0.12); }
        c.stroke();
      }
      // 3) Ufer: Sand auf Landseite, Schaum auf Wasserseite
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const t = ter[y * w + x];
        if (!isLandT(t)) continue;
        const L = isWaterish(at(x - 1, y)) && at(x - 1, y) !== T.ROCK, R = isWaterish(at(x + 1, y)), Up = isWaterish(at(x, y - 1)), Dn = isWaterish(at(x, y + 1));
        if (!(L || R || Up || Dn)) continue;
        c.fillStyle = P.sand;
        const s = 0.3;
        if (L) c.fillRect(x, y, s, 1);
        if (R) c.fillRect(x + 1 - s, y, s, 1);
        if (Up) c.fillRect(x, y, 1, s);
        if (Dn) c.fillRect(x, y + 1 - s, 1, s);
        c.beginPath();
        if (L && Up) c.arc(x + s, y + s, s, 0, 6.283);
        if (R && Up) c.arc(x + 1 - s, y + s, s, 0, 6.283);
        if (L && Dn) c.arc(x + s, y + 1 - s, s, 0, 6.283);
        if (R && Dn) c.arc(x + 1 - s, y + 1 - s, s, 0, 6.283);
        c.fill();
      }
      c.strokeStyle = P.foam; c.lineWidth = 0.06; c.globalAlpha = 0.65;
      c.beginPath();
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const t = ter[y * w + x];
        if (!isWaterish(t)) continue;
        if (isLandT(at(x - 1, y))) { c.moveTo(x + 0.06, y); c.lineTo(x + 0.06, y + 1); }
        if (isLandT(at(x + 1, y))) { c.moveTo(x + 0.94, y); c.lineTo(x + 0.94, y + 1); }
        if (isLandT(at(x, y - 1))) { c.moveTo(x, y + 0.06); c.lineTo(x + 1, y + 0.06); }
        if (isLandT(at(x, y + 1))) { c.moveTo(x, y + 0.94); c.lineTo(x + 1, y + 0.94); }
      }
      c.stroke(); c.globalAlpha = 1;
      // 4) Straßen
      const roadish = t => t === T.ROAD || t === T.BRIDGE;
      const roadPass = (width, color) => {
        c.strokeStyle = color; c.fillStyle = color; c.lineWidth = width; c.lineCap = 'round';
        c.beginPath();
        for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
          if (ter[y * w + x] !== T.ROAD) continue;
          const cx = x + 0.5, cy = y + 0.5;
          let n = 0;
          for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1]]) {
            const nt = at(x + dx, y + dy);
            if (!roadish(nt)) continue;
            if (dx && dy && (roadish(at(x + dx, y)) || roadish(at(x, y + dy)))) continue;
            c.moveTo(cx, cy); c.lineTo(cx + dx * (nt === T.BRIDGE ? 0.5 : 1), cy + dy * (nt === T.BRIDGE ? 0.5 : 1)); n++;
          }
          if (!n) { c.moveTo(cx - 0.01, cy); c.lineTo(cx + 0.01, cy); }
        }
        c.stroke();
      };
      const roadBlocks = (pad, color) => {
        c.fillStyle = color;
        for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
          if (ter[y * w + x] !== T.ROAD) continue;
          if (roadish(at(x + 1, y)) && roadish(at(x, y + 1)) && roadish(at(x + 1, y + 1))) c.fillRect(x + 0.5 - pad, y + 0.5 - pad, 1 + pad * 2, 1 + pad * 2);
        }
      };
      roadPass(0.66, P.roadEdge);
      roadBlocks(0.33, P.roadEdge);
      roadPass(0.54, P.road);
      roadBlocks(0.27, P.road);
      c.setLineDash([0.18, 0.22]); c.lineDashOffset = 0;
      roadPass(0.05, P.roadLine);
      c.setLineDash([]);
      // 5) Brücken
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const i = y * w + x, t = ter[i];
        if (t !== T.BRIDGE && t !== T.BROKEN) continue;
        const hor = this.bridgeDir[i] !== 2;
        if (t === T.BRIDGE) {
          c.fillStyle = 'rgba(0,30,60,0.25)';
          if (hor) c.fillRect(x, y + 0.2, 1.02, 0.75); else c.fillRect(x + 0.18, y + 0.08, 0.75, 1.02);
          c.fillStyle = P.bridge;
          if (hor) c.fillRect(x - 0.01, y + 0.1, 1.02, 0.8); else c.fillRect(x + 0.1, y - 0.01, 0.8, 1.02);
          c.strokeStyle = P.bridgeDark; c.lineWidth = 0.035;
          c.beginPath();
          for (let k = 0.1; k < 1; k += 0.2) { if (hor) { c.moveTo(x + k, y + 0.12); c.lineTo(x + k, y + 0.88); } else { c.moveTo(x + 0.12, y + k); c.lineTo(x + 0.88, y + k); } }
          c.stroke();
          c.strokeStyle = P.rail; c.lineWidth = 0.07;
          c.beginPath();
          if (hor) { c.moveTo(x, y + 0.12); c.lineTo(x + 1, y + 0.12); c.moveTo(x, y + 0.88); c.lineTo(x + 1, y + 0.88); }
          else { c.moveTo(x + 0.12, y); c.lineTo(x + 0.12, y + 1); c.moveTo(x + 0.88, y); c.lineTo(x + 0.88, y + 1); }
          c.stroke();
        } else {
          // gesprengt: Pfeiler + Trümmer
          c.fillStyle = P.bridgeDark;
          if (hor) { c.fillRect(x + 0.4, y + 0.08, 0.2, 0.16); c.fillRect(x + 0.4, y + 0.76, 0.2, 0.16); }
          else { c.fillRect(x + 0.08, y + 0.4, 0.16, 0.2); c.fillRect(x + 0.76, y + 0.4, 0.16, 0.2); }
          c.fillStyle = P.bridge;
          for (let k = 0; k < 2; k++) {
            c.save();
            c.translate(x + 0.2 + H2(x, y, 60 + k) * 0.6, y + 0.2 + H2(x, y, 70 + k) * 0.6);
            c.rotate(H2(x, y, 80 + k) * 3);
            c.fillRect(-0.16, -0.05, 0.32, 0.1);
            c.restore();
          }
          c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 0.03;
          c.beginPath(); c.arc(x + 0.5, y + 0.5, 0.25, 0, 6.283); c.stroke();
        }
      }
      // 6) Dekoration
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const i = y * w + x, t = ter[i];
        if (t !== T.GRASS || (blk && blk[i])) continue;
        const r = H2(x, y, 90);
        const px = x + 0.2 + H2(x, y, 91) * 0.6, py = y + 0.25 + H2(x, y, 92) * 0.55;
        const nearWater = isWaterish(at(x - 1, y)) || isWaterish(at(x + 1, y)) || isWaterish(at(x, y - 1)) || isWaterish(at(x, y + 1));
        if (biome === 'delta') {
          if (r < 0.22) { c.strokeStyle = P.tuft; c.lineWidth = 0.05; c.beginPath(); c.moveTo(px - 0.08, py + 0.06); c.lineTo(px - 0.1, py - 0.1); c.moveTo(px, py + 0.06); c.lineTo(px, py - 0.14); c.moveTo(px + 0.08, py + 0.06); c.lineTo(px + 0.11, py - 0.09); c.stroke(); }
          else if (r < 0.3) { c.fillStyle = P.deco[(H2(x, y, 93) * 3) | 0]; for (let k = 0; k < 3; k++) { c.beginPath(); c.arc(px + (k - 1) * 0.12, py + (k % 2) * 0.08, 0.04, 0, 6.283); c.fill(); } }
          else if (r < 0.34) { c.fillStyle = 'rgba(0,0,0,0.15)'; c.beginPath(); c.ellipse(px + 0.06, py + 0.1, 0.24, 0.12, 0, 0, 6.283); c.fill(); c.fillStyle = '#4f9a45'; c.beginPath(); c.arc(px, py, 0.2, 0, 6.283); c.fill(); c.fillStyle = '#6cba5b'; c.beginPath(); c.arc(px - 0.05, py - 0.05, 0.11, 0, 6.283); c.fill(); }
        } else if (biome === 'canyon') {
          if (r < 0.14) { c.fillStyle = 'rgba(120,70,30,0.35)'; c.beginPath(); c.ellipse(px, py, 0.12, 0.07, 0, 0, 6.283); c.fill(); }
          else if (r < 0.19) {
            c.fillStyle = 'rgba(0,0,0,0.15)'; c.beginPath(); c.ellipse(px + 0.08, py + 0.16, 0.16, 0.06, 0, 0, 6.283); c.fill();
            c.strokeStyle = '#4f8a49'; c.lineCap = 'round'; c.lineWidth = 0.1;
            c.beginPath(); c.moveTo(px, py + 0.15); c.lineTo(px, py - 0.22); c.moveTo(px - 0.12, py - 0.02); c.lineTo(px - 0.12, py - 0.12); c.moveTo(px - 0.12, py - 0.02); c.lineTo(px, py - 0.02); c.moveTo(px + 0.12, py - 0.06); c.lineTo(px + 0.12, py - 0.16); c.moveTo(px + 0.12, py - 0.06); c.lineTo(px, py - 0.06); c.stroke();
          } else if (r < 0.32) { c.strokeStyle = 'rgba(160,110,60,0.25)'; c.lineWidth = 0.035; c.beginPath(); c.moveTo(x + 0.1, py); c.quadraticCurveTo(x + 0.5, py - 0.1, x + 0.9, py); c.stroke(); }
        } else if (biome === 'archipel') {
          if (nearWater && r < 0.28) {
            c.fillStyle = 'rgba(0,0,0,0.16)'; c.beginPath(); c.ellipse(px + 0.15, py + 0.12, 0.3, 0.12, 0, 0, 6.283); c.fill();
            c.strokeStyle = '#9a6a3c'; c.lineWidth = 0.07; c.beginPath(); c.moveTo(px, py + 0.12); c.quadraticCurveTo(px + 0.08, py - 0.1, px + 0.02, py - 0.3); c.stroke();
            c.strokeStyle = '#3f9f4b'; c.lineWidth = 0.08; c.lineCap = 'round'; c.beginPath();
            for (let k = 0; k < 5; k++) { const a = k * 1.26 + H2(x, y, 94); c.moveTo(px + 0.02, py - 0.3); c.quadraticCurveTo(px + 0.02 + Math.cos(a) * 0.2, py - 0.34 + Math.sin(a) * 0.12, px + 0.02 + Math.cos(a) * 0.3, py - 0.26 + Math.sin(a) * 0.2); }
            c.stroke();
          } else if (r < 0.05) {
            c.fillStyle = '#5c6470'; c.fillRect(px - 0.3, py - 0.18, 0.6, 0.36);
            c.fillStyle = '#2b5f9e'; c.fillRect(px - 0.27, py - 0.15, 0.54, 0.3);
            c.strokeStyle = 'rgba(180,220,255,0.6)'; c.lineWidth = 0.02; c.beginPath(); for (let k = 1; k < 4; k++) { c.moveTo(px - 0.27 + k * 0.135, py - 0.15); c.lineTo(px - 0.27 + k * 0.135, py + 0.15); } c.moveTo(px - 0.27, py); c.lineTo(px + 0.27, py); c.stroke();
          } else if (r < 0.16) { c.fillStyle = P.deco[2]; c.beginPath(); c.arc(px, py, 0.045, 0, 6.283); c.fill(); }
        } else if (biome === 'zitadelle') {
          if (r < 0.06) { c.fillStyle = '#7b8798'; c.fillRect(px - 0.18, py - 0.12, 0.36, 0.24); c.strokeStyle = '#4c5667'; c.lineWidth = 0.03; c.beginPath(); for (let k = -1; k <= 1; k++) { c.moveTo(px - 0.13, py + k * 0.06); c.lineTo(px + 0.13, py + k * 0.06); } c.stroke(); }
          else if (r < 0.1) { c.fillStyle = P.deco[(H2(x, y, 95) * 2) | 0]; c.globalAlpha = 0.8; c.fillRect(x + 0.05, y + 0.48, 0.9, 0.04); c.globalAlpha = 1; }
        }
      }
      // 7) Felsen (erhöht) – Schatten, Seitenflächen, Oberseiten
      c.fillStyle = 'rgba(0,0,0,0.16)';
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        if (ter[y * w + x] !== T.ROCK) continue;
        if (at(x + 1, y) !== T.ROCK && x + 1 < w) c.fillRect(x + 1, y - RH + 0.2, 0.28, 1);
      }
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        if (ter[y * w + x] !== T.ROCK) continue;
        const top = y - RH;
        const dn = at(x, y + 1) === T.ROCK && y + 1 < h;
        c.fillStyle = H2(x, y, 100) > 0.5 ? P.rockTop : P.rockTop2;
        c.fillRect(x - 0.01, top - 0.01, 1.02, 1.02);
        if (!dn) {
          const g = c.createLinearGradient(0, top + 1, 0, top + 1 + RH);
          g.addColorStop(0, P.rockSide); g.addColorStop(1, P.rockDark);
          c.fillStyle = g; c.fillRect(x - 0.01, top + 1, 1.02, RH + 0.01);
          c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 0.03;
          c.beginPath(); c.moveTo(x + 0.35, top + 1.02); c.lineTo(x + 0.3, top + 1 + RH); c.moveTo(x + 0.72, top + 1.02); c.lineTo(x + 0.76, top + 1 + RH * 0.8); c.stroke();
        }
        c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 0.05;
        c.beginPath();
        if (at(x, y - 1) !== T.ROCK) { c.moveTo(x, top + 0.03); c.lineTo(x + 1, top + 0.03); }
        if (at(x - 1, y) !== T.ROCK) { c.moveTo(x + 0.03, top); c.lineTo(x + 0.03, top + 1); }
        c.stroke();
        c.strokeStyle = 'rgba(0,0,0,0.22)'; c.lineWidth = 0.04;
        c.beginPath();
        if (at(x + 1, y) !== T.ROCK) { c.moveTo(x + 0.98, top); c.lineTo(x + 0.98, top + 1); }
        c.stroke();
        const r = H2(x, y, 101);
        if (r < 0.35) { c.strokeStyle = 'rgba(0,0,0,0.18)'; c.lineWidth = 0.035; c.beginPath(); c.moveTo(x + 0.2 + r, top + 0.25); c.lineTo(x + 0.45 + r * 0.5, top + 0.5); c.lineTo(x + 0.4 + r, top + 0.75); c.stroke(); }
        if (r > 0.7) { c.fillStyle = 'rgba(255,255,255,0.12)'; c.beginPath(); c.arc(x + 0.5, top + 0.45, 0.22, 0, 6.283); c.fill(); }
      }
    }

    /* ------------------------------- Effekte ------------------------------- */
    addEvents(evs, myTeam) {
      const W = this.world;
      if (!W) return;
      for (const e of evs) {
        switch (e[0]) {
          case 'f': {
            const wt = SO.WEAPON_LIST[e[6]], dur = Math.max(0.04, e[7] || 0.1);
            this.tracers.push({ x: e[2], y: e[3], tx: e[4], ty: e[5], w: wt, t0: this.time, dur, src: e[1] });
            if (wt !== 'emp') this._flash(e[2], e[3], e[4], e[5], wt);
            break;
          }
          case 'h': {
            const wt = SO.WEAPON_LIST[e[3]];
            if (wt === 'rail') { this._sparks(e[1], e[2], 10, '#9ff6ff'); this._decal(e[1], e[2], 0.25); }
            else this._explode(e[1], e[2], wt === 'cannon' ? 0.7 : 0.55);
            break;
          }
          case 'x': this._explode(e[1], e[2], [0.35, 1.0, 1.5, 2.6][e[3]] || 0.5, e[3] === 0); break;
          case 'c': {
            const s = W.sectors[e[1]];
            if (s && s.flag) {
              this.rings.push({ x: s.flag.x, y: s.flag.y, t0: this.time, dur: 1.2, r: 3.2, color: tc(e[2]), w: 0.12 });
              this.floaters.push({ x: s.flag.x, y: s.flag.y - 1.4, text: 'Sektor ' + e[1], color: tc(e[2]), t0: this.time, dur: 1.8 });
            }
            break;
          }
          case 'd': { const u = W.unitById && W.unitById.get(e[1]); if (u) { this.floaters.push({ x: u.x, y: u.y - 0.9, text: 'Fahrer ✕', color: '#ffd24a', t0: this.time, dur: 1.6 }); this._sparks(u.x, u.y, 6, '#ffe9a6'); } break; }
          case 'k': { const u = W.unitById && W.unitById.get(e[1]); if (u) { this.rings.push({ x: u.x, y: u.y, t0: this.time, dur: 0.8, r: 1.4, color: tc(e[2]), w: 0.1 }); this.floaters.push({ x: u.x, y: u.y - 0.9, text: 'Gekapert!', color: tc(e[2]), t0: this.time, dur: 1.6 }); } break; }
          case 'b': {
            const br = W.bridges[e[1]];
            if (br) {
              for (const t of br.tiles) {
                const x = t % W.w + 0.5, y = ((t / W.w) | 0) + 0.5;
                if (e[2] === 0) { this._splash(x, y); } else this._sparkle(x, y, '#ffe27a');
              }
              this.invalidateTerrain();
            }
            break;
          }
          case 'r': { const ba = W.barriers[e[1]]; if (ba) { this._debris(ba.x + 0.5, ba.y + 0.5, 12, this.pal.rockTop); } this.invalidateTerrain(); break; }
          case 'e':
            this.rings.push({ x: e[1], y: e[2], t0: this.time, dur: 0.6, r: 1.8, color: '#5fd0ff', w: 0.14 });
            this._sparks(e[1], e[2], 14, '#8fe3ff');
            break;
          case 'j': { const u = W.unitById && W.unitById.get(e[1]); if (u) { this._dust(u.x, u.y, 8); } break; }
          case 'p': this._sparkle(e[1], e[2], '#8dffb0'); break;
          case 's': { const u = W.unitById && W.unitById.get(e[1]); if (u) this.rings.push({ x: u.x, y: u.y, t0: this.time, dur: 0.5, r: 0.9, color: tc(e[2]), w: 0.06 }); break; }
          case 't': if (e[2] === 1) { const b = W.buildings[e[1]]; if (b) this._sparkle(b.cx, b.cy, '#8dffb0'); } break;
        }
      }
    }
    _p(o) { if (this.parts.length < (this.quality === 'high' ? 900 : 350)) this.parts.push(o); }
    _flash(x, y, tx, ty, wt) {
      const a = Math.atan2(ty - y, tx - x);
      const big = wt === 'cannon' || wt === 'rail' || wt === 'rocket';
      this._p({ k: 'flash', x: x + Math.cos(a) * 0.35, y: y + Math.sin(a) * 0.35, a, t0: this.time, dur: big ? 0.12 : 0.06, s: big ? 0.55 : 0.28, color: wt === 'rail' ? '#bffaff' : '#ffe9a0' });
      if (wt === 'cannon') for (let k = 0; k < 3; k++) this._p({ k: 'smoke', x: x + Math.cos(a) * 0.5, y: y + Math.sin(a) * 0.5, vx: Math.cos(a) * 0.6 + (Math.random() - 0.5) * 0.4, vy: Math.sin(a) * 0.6 + (Math.random() - 0.5) * 0.4, t0: this.time, dur: 0.7, s: 0.25, g: 0.75 });
    }
    _explode(x, y, size, small) {
      const n = small ? 5 : Math.round(8 + size * 10);
      if (!small) {
        this._p({ k: 'boom', x, y, t0: this.time, dur: 0.35 + size * 0.15, s: size });
        this._decal(x, y, size * 0.7);
        this._debris(x, y, Math.round(size * 6), '#3b3b3b');
      }
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283, sp = (0.4 + Math.random()) * size * 1.6;
        this._p({ k: small ? 'dust' : 'fire', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t0: this.time, dur: 0.3 + Math.random() * 0.4, s: size * (0.25 + Math.random() * 0.3) });
      }
      for (let i = 0; i < (small ? 2 : 4 + size * 3); i++) {
        const a = Math.random() * 6.283;
        this._p({ k: 'smoke', x: x + Math.cos(a) * 0.2, y: y + Math.sin(a) * 0.2, vx: Math.cos(a) * 0.3, vy: Math.sin(a) * 0.3 - 0.3, t0: this.time + Math.random() * 0.2, dur: 1.2 + Math.random() * 1.2, s: size * 0.4, g: small ? 0.8 : 0.35 });
      }
    }
    _sparks(x, y, n, color) {
      for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, sp = 2 + Math.random() * 3; this._p({ k: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t0: this.time, dur: 0.25 + Math.random() * 0.25, color }); }
    }
    _sparkle(x, y, color) {
      for (let i = 0; i < 3; i++) this._p({ k: 'plus', x: x + (Math.random() - 0.5) * 0.8, y: y + (Math.random() - 0.5) * 0.6, vx: 0, vy: -0.8, t0: this.time + i * 0.08, dur: 0.7, color });
    }
    _dust(x, y, n) { for (let i = 0; i < n; i++) { const a = Math.random() * 6.283; this._p({ k: 'dust', x, y, vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 1.2, t0: this.time, dur: 0.5, s: 0.25 }); } }
    _debris(x, y, n, color) {
      for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, sp = 1 + Math.random() * 2.5; this._p({ k: 'debris', x, y, z: 0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 2 + Math.random() * 3, t0: this.time, dur: 0.9, color, r: Math.random() * 6 }); }
    }
    _splash(x, y) { for (let i = 0; i < 4; i++) { const a = Math.random() * 6.283; this._p({ k: 'drop', x, y, z: 0, vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 1.2, vz: 3 + Math.random() * 2, t0: this.time, dur: 0.8 }); } this.rings.push({ x, y, t0: this.time, dur: 0.7, r: 0.9, color: '#e9f8ff', w: 0.06 }); }
    _decal(x, y, r) { this.decals.push({ x, y, r: r * (0.8 + Math.random() * 0.4), t0: this.time, rot: Math.random() * 3 }); if (this.decals.length > 70) this.decals.shift(); }
    addMarker(x, y, kind) { this.markers.push({ x, y, kind: kind || 'move', t0: this.time }); if (this.markers.length > 12) this.markers.shift(); }
    addPing(x, y, team, label) { this.pings.push({ x, y, team, label: label || '', t0: this.time }); if (this.pings.length > 8) this.pings.shift(); }

    update(dt) {
      this.time += dt;
      const now = this.time;
      // Raketen-Rauchspur
      for (const tr of this.tracers) {
        if (tr.w !== 'rocket' || this.quality !== 'high') continue;
        const p = (now - tr.t0) / tr.dur;
        if (p < 0 || p > 1) continue;
        if (Math.random() < 0.6) this._p({ k: 'smoke', x: tr.x + (tr.tx - tr.x) * p, y: tr.y + (tr.ty - tr.y) * p, vx: 0, vy: -0.15, t0: now, dur: 0.6, s: 0.14, g: 0.85 });
      }
      this.tracers = this.tracers.filter(t => now - t.t0 < t.dur + (t.w === 'rail' ? 0.18 : 0));
      let j = 0;
      for (const p of this.parts) {
        if (now - p.t0 > p.dur) continue;
        if (now >= p.t0) {
          if (p.vx !== undefined) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94; }
          if (p.vz !== undefined) { p.z += p.vz * dt; p.vz -= 12 * dt; if (p.z < 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.6; p.vy *= 0.6; } }
        }
        this.parts[j++] = p;
      }
      this.parts.length = j;
      this.rings = this.rings.filter(r => now - r.t0 < r.dur);
      this.floaters = this.floaters.filter(f => now - f.t0 < f.dur);
      this.markers = this.markers.filter(m => now - m.t0 < 0.9);
      this.pings = this.pings.filter(p => now - p.t0 < 4);
      this.decals = this.decals.filter(d => now - d.t0 < 25);
    }

    /* =============================== Zeichnen =============================== */
    draw(alpha, o) {
      o = o || {};
      const W = this.world, ctx = this.ctx, dpr = this.dpr, cam = this.cam;
      this.frame = (this.frame || 0) + 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = this.pal ? this.pal.bg : '#14202c';
      ctx.fillRect(0, 0, this.cv.width, this.cv.height);
      if (!W) return;
      if ((W.terrainVersion || 0) !== this._tv) this._prepStatic();
      const z = cam.zoom;
      const ox = this.W / 2 - cam.x * z, oy = this.H / 2 - cam.y * z;
      // Chunk-Auflösung (quantisiert, verzögert beim Zoomen)
      let desired = U.clamp(z * dpr, 6, 84);
      desired = Math.pow(2, Math.round(Math.log2(desired) * 3) / 3);
      if (!this.chunkScale) this.chunkScale = desired;
      if (desired !== this.chunkScale && performance.now() - this.lastZoomChange > 220) this.chunkScale = desired;
      const scale = this.chunkScale;
      this._renders = this.chunks.size ? 6 : 96;
      this._anyChunk = this.chunks.size > 0;
      const vx0 = cam.x - this.W / 2 / z - 1, vx1 = cam.x + this.W / 2 / z + 1;
      const vy0 = cam.y - this.H / 2 / z - 1, vy1 = cam.y + this.H / 2 / z + 1.5;
      this.view = { x0: vx0, x1: vx1, y0: vy0, y1: vy1 };
      const cx0 = Math.max(0, Math.floor(vx0 / CH)), cx1 = Math.min(Math.ceil(W.w / CH) - 1, Math.floor(vx1 / CH));
      const cy0 = Math.max(0, Math.floor(vy0 / CH)), cy1 = Math.min(Math.ceil(W.h / CH) - 1, Math.floor(vy1 / CH));
      ctx.imageSmoothingEnabled = true;
      // nahe Chunks zuerst
      const order = [];
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) order.push([cx, cy, Math.hypot((cx + 0.5) * CH - cam.x, (cy + 0.5) * CH - cam.y)]);
      order.sort((a, b) => a[2] - b[2]);
      for (const [cx, cy] of order) {
        const ch = this._chunk(cx, cy, scale);
        if (!ch) continue;
        const sx = (ox + cx * CH * z) * dpr, sy = (oy + cy * CH * z) * dpr, sz = CH * z * dpr;
        ctx.drawImage(ch.cv, Math.floor(sx), Math.floor(sy), Math.ceil(sz) + 1, Math.ceil(sz) + 1);
      }
      // ---- ab hier Welt-Koordinaten (1 Einheit = 1 Tile)
      ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * oy);
      this.px = 1 / z; // 1 CSS-Pixel in Tiles
      this._waterShimmer(ctx);
      this._territory(ctx, o);
      this._drawDecals(ctx);
      this._drawFlags(ctx, o);
      this._drawBarriers(ctx);
      // Gebäude & Einheiten tiefensortiert
      const items = [];
      for (const b of W.buildings) if (b.x + b.w >= vx0 && b.x <= vx1 && b.y + b.h >= vy0 && b.y - 1.5 <= vy1) items.push({ y: b.y + b.h - 0.2, b });
      const myTeam = o.myTeam === undefined ? 0 : o.myTeam;
      for (const u of W.units) {
        if (u.dead || u.boarded) continue;
        const x = u.px + (u.x - u.px) * alpha, y = u.py + (u.y - u.py) * alpha;
        if (x < vx0 - 1 || x > vx1 + 1 || y < vy0 - 1 || y > vy1 + 2) continue;
        if (u.cloaked && u.team !== myTeam && !(u.det & (1 << myTeam)) && !o.revealAll) continue;
        items.push({ y, u, x });
      }
      items.sort((a, b) => a.y - b.y);
      for (const it of items) if (it.b) this._shadowBuilding(ctx, it.b);
      for (const it of items) {
        if (it.b) this._drawBuilding(ctx, it.b, o);
        else this._drawUnit(ctx, it.u, it.x, it.y, alpha, o, myTeam);
      }
      this._drawProjectiles(ctx);
      this._drawParticles(ctx);
      this._drawRings(ctx);
      this._drawMarkers(ctx, o);
      if (o.editorOverlay) o.editorOverlay(ctx, this);
      // ---- Bildschirm-Koordinaten
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._drawFloaters(ctx);
      this._drawPings(ctx);
      if (o.box) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.fillStyle = 'rgba(255,255,255,0.08)'; const b = o.box; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.setLineDash([]); }
      if (o.lasso && o.lasso.length > 1) {
        ctx.beginPath(); ctx.moveTo(o.lasso[0][0], o.lasso[0][1]);
        for (const p of o.lasso) ctx.lineTo(p[0], p[1]);
        ctx.closePath(); ctx.fillStyle = 'rgba(120,220,255,0.12)'; ctx.fill();
        ctx.strokeStyle = '#8fe6ff'; ctx.lineWidth = 2; ctx.setLineDash([7, 5]); ctx.stroke(); ctx.setLineDash([]);
      }
    }

    _waterShimmer(ctx) {
      if (this.cam.zoom < 13 || this.quality !== 'high') return;
      const W = this.world, v = this.view, ter = W.terrain, w = W.w;
      const x0 = Math.max(0, v.x0 | 0), x1 = Math.min(W.w - 1, v.x1 | 0), y0 = Math.max(0, v.y0 | 0), y1 = Math.min(W.h - 1, v.y1 | 0);
      const t = this.time;
      ctx.strokeStyle = 'rgba(255,255,255,0.32)';
      ctx.lineWidth = 0.05; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const tt = ter[y * w + x];
        if (tt !== T.WATER && tt !== T.BROKEN) continue;
        const h = U.hash2(x, y, 7);
        if (h > 0.45) continue;
        const ph = t * 1.4 + h * 20;
        const a = (Math.sin(ph) + 1) * 0.5;
        if (a < 0.35) continue;
        const px = x + 0.15 + h * 1.3, py = y + 0.3 + ((h * 7) % 1) * 0.5 + Math.sin(ph * 0.5) * 0.06;
        ctx.moveTo(px, py); ctx.quadraticCurveTo(px + 0.15, py - 0.07 * a, px + 0.3, py);
      }
      ctx.stroke();
    }

    _territory(ctx, o) {
      const W = this.world;
      const sv = (W.sectorVersion || 0) + ':' + (W.terrainVersion || 0);
      if (this._sv !== sv) this._buildSectorPaths();
      const pulse = 0.5 + Math.sin(this.time * 2.2) * 0.5;
      for (const s of W.sectorList || []) {
        const p = this.secPaths[s.id];
        if (!p) continue;
        if (s.team >= 0) {
          ctx.fillStyle = SO.TEAMS[s.team].glow + (o.editor ? 0.12 : 0.1) + ')';
          ctx.fill(p.fill);
        } else if (o.editor) {
          ctx.fillStyle = 'hsla(' + (s.id * 47 % 360) + ',70%,60%,0.16)';
          ctx.fill(p.fill);
        }
      }
      for (const s of W.sectorList || []) {
        const p = this.secPaths[s.id];
        if (!p) continue;
        if (s.team >= 0) {
          ctx.strokeStyle = SO.TEAMS[s.team].glow + (0.35 + pulse * 0.15) + ')';
          ctx.lineWidth = Math.max(0.12, 5 * this.px);
          ctx.stroke(p.edge);
          ctx.strokeStyle = SO.TEAMS[s.team].light;
          ctx.lineWidth = Math.max(0.04, 1.6 * this.px);
          ctx.stroke(p.edge);
        } else {
          ctx.strokeStyle = o.editor ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.45)';
          ctx.lineWidth = Math.max(0.035, 1.2 * this.px);
          ctx.setLineDash([0.22, 0.16]);
          ctx.stroke(p.edge);
          ctx.setLineDash([]);
        }
      }
    }
    _buildSectorPaths() {
      const W = this.world, w = W.w, h = W.h, so = W.sectorOf;
      this._sv = (W.sectorVersion || 0) + ':' + (W.terrainVersion || 0);
      this.secPaths = {};
      const mk = id => (this.secPaths[id] = this.secPaths[id] || { fill: new Path2D(), edge: new Path2D() });
      for (let y = 0; y < h; y++) {
        let run = -1, rs = 0;
        for (let x = 0; x <= w; x++) {
          const s = x < w ? so[y * w + x] : -1;
          if (s !== run) { if (run > 0) mk(run).fill.rect(rs, y, x - rs, 1); run = s; rs = x; }
        }
      }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const s = so[y * w + x];
        if (!s) continue;
        const p = mk(s).edge;
        if (x < w - 1 && so[y * w + x + 1] !== s) { p.moveTo(x + 1, y); p.lineTo(x + 1, y + 1); }
        if (x > 0 && so[y * w + x - 1] !== s) { p.moveTo(x, y); p.lineTo(x, y + 1); }
        if (y < h - 1 && so[(y + 1) * w + x] !== s) { p.moveTo(x, y + 1); p.lineTo(x + 1, y + 1); }
        if (y > 0 && so[(y - 1) * w + x] !== s) { p.moveTo(x, y); p.lineTo(x + 1, y); }
      }
    }

    _drawDecals(ctx) {
      for (const d of this.decals) {
        const a = Math.max(0, 1 - (this.time - d.t0) / 25) * 0.4;
        ctx.fillStyle = 'rgba(30,24,20,' + a + ')';
        ctx.beginPath(); ctx.ellipse(d.x, d.y, d.r, d.r * 0.7, d.rot, 0, 6.283); ctx.fill();
      }
    }

    _drawFlags(ctx, o) {
      const W = this.world, v = this.view;
      for (const s of W.sectorList || []) {
        if (!s.flag || s.isHQ) continue;
        const { x, y } = s.flag;
        if (x < v.x0 || x > v.x1 || y < v.y0 || y > v.y1 + 1) continue;
        this._flag(ctx, x, y, s.team, s.id, o);
      }
      for (const f of W.hqFlags || []) {
        const b = W.buildings[f.b];
        if (b && b.alive) this._flag(ctx, f.x, f.y, f.team, '★', o, true);
      }
    }
    _flag(ctx, x, y, team, label, o, special) {
      const col = tc(team), light = tc(team, 'light');
      ctx.strokeStyle = team >= 0 ? SO.TEAMS[team].glow + '0.5)' : 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 0.05;
      ctx.setLineDash([0.15, 0.12]);
      ctx.beginPath(); ctx.ellipse(x, y, SO.C.FLAG_RADIUS, SO.C.FLAG_RADIUS * 0.75, 0, 0, 6.283); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath(); ctx.ellipse(x + 0.18, y + 0.04, 0.3, 0.12, 0, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#4a4f57';
      ctx.beginPath(); ctx.ellipse(x, y, 0.22, 0.12, 0, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#e8edf2'; ctx.lineWidth = 0.06;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 1.15); ctx.stroke();
      const t = this.time * 4 + x;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(x, y - 1.12);
      ctx.quadraticCurveTo(x + 0.3, y - 1.12 + Math.sin(t) * 0.06, x + 0.62, y - 1.0 + Math.sin(t + 1) * 0.05);
      ctx.quadraticCurveTo(x + 0.32, y - 0.86 + Math.sin(t + 2) * 0.05, x, y - 0.74);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = team >= 0 ? SO.TEAMS[team].dark : '#9b9488'; ctx.lineWidth = 0.025; ctx.stroke();
      if (this.cam.zoom >= 18) {
        ctx.fillStyle = team >= 0 ? light : '#5b554b';
        ctx.font = 'bold 0.26px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = team >= 0 ? '#ffffff' : '#4a463e';
        ctx.fillText(String(label), x + 0.25, y - 0.95);
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(x, y - 1.16, 0.06, 0, 6.283); ctx.fill();
    }

    _drawBarriers(ctx) {
      const W = this.world, P = this.pal;
      for (const b of W.barriers || []) {
        if (!b.alive) continue;
        const x = b.x, y = b.y;
        ctx.fillStyle = 'rgba(0,0,0,0.2)';
        ctx.beginPath(); ctx.ellipse(x + 0.62, y + 0.78, 0.5, 0.22, 0, 0, 6.283); ctx.fill();
        const shapes = [[0.3, 0.6, 0.3], [0.68, 0.62, 0.28], [0.5, 0.36, 0.3]];
        for (const [sx, sy, r] of shapes) {
          ctx.fillStyle = P.rockSide;
          ctx.beginPath(); ctx.arc(x + sx, y + sy + 0.06, r, 0, 6.283); ctx.fill();
          ctx.fillStyle = P.rockTop;
          ctx.beginPath(); ctx.arc(x + sx - 0.03, y + sy - 0.02, r * 0.85, 0, 6.283); ctx.fill();
        }
        ctx.strokeStyle = '#ffcf4a'; ctx.lineWidth = 0.05; ctx.setLineDash([0.1, 0.08]);
        ctx.strokeRect(x + 0.06, y + 0.06, 0.88, 0.88); ctx.setLineDash([]);
        if (b.hp < b.maxHp) this._bar(ctx, x + 0.5, y - 0.2, 0.8, b.hp / b.maxHp);
      }
    }

    /* ------------------------------ Gebäude ------------------------------ */
    _shadowBuilding(ctx, b) {
      const hgt = { hq: 1.1, barracks: 0.7, factory: 0.85, lab: 0.8, turret: 0.5 }[b.kind] || 0.6;
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.moveTo(b.x + b.w - 0.1, b.y + 0.2 - hgt * 0.4);
      ctx.lineTo(b.x + b.w + hgt * 0.55, b.y + 0.2);
      ctx.lineTo(b.x + b.w + hgt * 0.55, b.y + b.h + 0.1);
      ctx.lineTo(b.x + 0.2, b.y + b.h + 0.1);
      ctx.lineTo(b.x + b.w - 0.1, b.y + b.h - 0.1);
      ctx.closePath(); ctx.fill();
    }
    _box(ctx, x, y, w, h, hgt, top, side, edge) {
      ctx.fillStyle = side;
      ctx.fillRect(x, y + h - hgt, w, hgt);
      ctx.fillStyle = top;
      ctx.fillRect(x, y - hgt, w, h);
      ctx.strokeStyle = edge || 'rgba(0,0,0,0.25)'; ctx.lineWidth = 0.035;
      ctx.strokeRect(x, y - hgt, w, h);
      ctx.beginPath(); ctx.moveTo(x, y + h - hgt); ctx.lineTo(x, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - hgt); ctx.stroke();
    }
    _drawBuilding(ctx, b, o) {
      const team = b.team, col = tc(team), dark = tc(team, 'dark'), light = tc(team, 'light');
      const x = b.x, y = b.y, w = b.w, h = b.h;
      const sel = o.selBuilding === b.id;
      // Bodenplatte
      ctx.fillStyle = '#8b9299';
      ctx.fillRect(x + 0.04, y + 0.04, w - 0.08, h - 0.08);
      ctx.fillStyle = '#a9b0b7';
      ctx.fillRect(x + 0.1, y + 0.1, w - 0.2, h - 0.2);
      if (sel) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(0.05, 2 * this.px);
        ctx.setLineDash([0.2, 0.12]); ctx.lineDashOffset = -this.time * 0.6;
        ctx.strokeRect(x - 0.08, y - 0.08, w + 0.16, h + 0.16); ctx.setLineDash([]);
      }
      if (b.kind === 'turret') return this._drawTurret(ctx, b, o);
      if (!b.alive) {
        ctx.fillStyle = '#3d3a36';
        ctx.beginPath(); ctx.ellipse(b.cx, b.cy, w * 0.45, h * 0.38, 0, 0, 6.283); ctx.fill();
        if (Math.random() < 0.15) this._p({ k: 'smoke', x: b.cx + (Math.random() - 0.5) * w * 0.5, y: b.cy, vx: 0, vy: -0.4, t0: this.time, dur: 1.5, s: 0.4, g: 0.3 });
        return;
      }
      const m = 0.18;
      if (b.kind === 'hq') {
        this._box(ctx, x + m, y + m, w - 2 * m, h - 2 * m, 1.0, '#dfe4ea', '#9ea8b3');
        ctx.fillStyle = col;
        ctx.fillRect(x + m, y + h - m - 0.45, w - 2 * m, 0.18);
        ctx.fillStyle = dark;
        ctx.fillRect(x + m + 0.2, y + m - 1.0 + 0.2, w - 2 * m - 0.4, h - 2 * m - 0.4);
        ctx.fillStyle = light;
        ctx.beginPath();
        const cx = b.cx, cy = b.cy - 1.0;
        if (team === 0) { ctx.moveTo(cx, cy - 0.5); ctx.lineTo(cx + 0.42, cy - 0.25); ctx.lineTo(cx + 0.32, cy + 0.3); ctx.lineTo(cx, cy + 0.5); ctx.lineTo(cx - 0.32, cy + 0.3); ctx.lineTo(cx - 0.42, cy - 0.25); }
        else if (team === 1) { ctx.moveTo(cx - 0.45, cy - 0.4); ctx.lineTo(cx - 0.15, cy - 0.4); ctx.lineTo(cx, cy + 0.05); ctx.lineTo(cx + 0.15, cy - 0.4); ctx.lineTo(cx + 0.45, cy - 0.4); ctx.lineTo(cx, cy + 0.5); }
        else { ctx.arc(cx, cy, 0.4, 0, 6.283); }
        ctx.closePath(); ctx.fill();
        // Radar
        const ra = this.time * 1.5;
        ctx.strokeStyle = '#f0f4f8'; ctx.lineWidth = 0.07;
        ctx.beginPath(); ctx.moveTo(x + w - 0.5, y + 0.5 - 1.0); ctx.lineTo(x + w - 0.5 + Math.cos(ra) * 0.3, y + 0.5 - 1.0 + Math.sin(ra) * 0.15); ctx.stroke();
        ctx.fillStyle = '#ff5252'; ctx.beginPath(); ctx.arc(x + 0.45, y + 0.45 - 1.0, 0.06 + (Math.sin(this.time * 6) > 0 ? 0.02 : 0), 0, 6.283); ctx.fill();
        // Kanone
        this._gun(ctx, b.cx, b.cy - 1.05, b.paim !== undefined ? b.aim : b.aim, 0.75, 0.28, col, b.fireT > 0);
        this._bar(ctx, b.cx, y - 1.35, w * 0.9, b.hp / b.maxHp, team);
      } else if (b.kind === 'barracks') {
        this._box(ctx, x + m, y + m, w - 2 * m, h - 2 * m, 0.7, '#cfd6cf', '#8f9a90');
        ctx.fillStyle = col; ctx.fillRect(x + m, y + h - m - 0.7 + 0.05, w - 2 * m, 0.14);
        ctx.fillStyle = '#56606a'; ctx.fillRect(b.cx - 0.22, y + h - m - 0.42, 0.44, 0.42);
        ctx.fillStyle = dark;
        for (let k = 0; k < 3; k++) ctx.fillRect(x + m + 0.2 + k * 0.45, y + m - 0.7 + 0.25, 0.3, 0.9);
        this._kindIcon(ctx, b.cx, b.cy - 0.75, 'inf', light);
      } else if (b.kind === 'factory') {
        this._box(ctx, x + m, y + m, w - 2 * m, h - 2 * m, 0.85, '#d6d0c4', '#968f82');
        ctx.fillStyle = col; ctx.fillRect(x + m, y + h - m - 0.85 + 0.05, w - 2 * m, 0.14);
        ctx.fillStyle = '#4c535b'; ctx.fillRect(b.cx - 0.38, y + h - m - 0.55, 0.76, 0.55);
        ctx.strokeStyle = '#ffcf4a'; ctx.lineWidth = 0.05; ctx.beginPath();
        for (let k = 0; k < 4; k++) { ctx.moveTo(b.cx - 0.38 + k * 0.2, y + h - m - 0.55); ctx.lineTo(b.cx - 0.28 + k * 0.2, y + h - m - 0.45); }
        ctx.stroke();
        ctx.fillStyle = '#7a7f86'; ctx.fillRect(x + w - m - 0.42, y + m - 1.25, 0.24, 0.55);
        if (Math.random() < 0.04 && this.quality === 'high') this._p({ k: 'smoke', x: x + w - m - 0.3, y: y + m - 1.3, vx: 0.1, vy: -0.4, t0: this.time, dur: 1.8, s: 0.18, g: 0.85 });
        this._kindIcon(ctx, b.cx - 0.15, b.cy - 0.9, 'veh', light);
      } else if (b.kind === 'lab') {
        this._box(ctx, x + m, y + m, w - 2 * m, h - 2 * m, 0.6, '#e6ecf3', '#a1acb9');
        ctx.fillStyle = col; ctx.fillRect(x + m, y + h - m - 0.6 + 0.05, w - 2 * m, 0.12);
        const glow = 0.5 + Math.sin(this.time * 3) * 0.2;
        const g = ctx.createRadialGradient(b.cx - 0.12, b.cy - 0.85, 0.05, b.cx, b.cy - 0.7, 0.6);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, 'rgba(90,230,255,' + (0.7 + glow * 0.3) + ')'); g.addColorStop(1, 'rgba(30,140,200,0.9)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(b.cx, b.cy - 0.62, 0.52, Math.PI, 0); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = light; ctx.lineWidth = 0.04; ctx.beginPath(); ctx.arc(b.cx, b.cy - 0.62, 0.52, Math.PI, 0); ctx.stroke();
      }
      // Produktionsanzeige (eigenes Team)
      if (b.prod && team >= 0 && (team === o.myTeam || o.showAllProd)) {
        const def = SO.UNITS[b.prod.type];
        const frac = Math.min(1, b.prod.t / def.build);
        ctx.fillStyle = 'rgba(10,16,24,0.7)';
        ctx.fillRect(x + 0.15, y + h + 0.05, w - 0.3, 0.16);
        ctx.fillStyle = b.prod.blocked ? '#ff6b6b' : col;
        ctx.fillRect(x + 0.17, y + h + 0.07, (w - 0.34) * frac, 0.12);
        if (sel && b.rally) {
          ctx.strokeStyle = light; ctx.lineWidth = 0.05; ctx.setLineDash([0.18, 0.12]);
          ctx.beginPath(); ctx.moveTo(b.cx, b.cy); ctx.lineTo(b.rally.x, b.rally.y); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = col; ctx.beginPath(); ctx.arc(b.rally.x, b.rally.y, 0.2, 0, 6.283); ctx.fill();
        }
      }
      if (b.stun > 0) this._zap(ctx, b.cx, b.cy - 0.5, 0.8);
    }
    _kindIcon(ctx, x, y, k, color) {
      ctx.fillStyle = color; ctx.globalAlpha = 0.9;
      if (k === 'inf') { ctx.beginPath(); ctx.arc(x, y - 0.14, 0.1, 0, 6.283); ctx.fill(); ctx.fillRect(x - 0.12, y - 0.02, 0.24, 0.22); }
      else { ctx.fillRect(x - 0.22, y - 0.08, 0.44, 0.2); ctx.beginPath(); ctx.arc(x, y - 0.1, 0.1, 0, 6.283); ctx.fill(); ctx.fillRect(x, y - 0.13, 0.28, 0.05); }
      ctx.globalAlpha = 1;
    }
    _drawTurret(ctx, b, o) {
      const x = b.cx, y = b.cy;
      if (!b.alive) {
        ctx.fillStyle = '#4b4742'; ctx.beginPath(); ctx.ellipse(x, y, 0.42, 0.3, 0, 0, 6.283); ctx.fill();
        ctx.strokeStyle = '#2c2a27'; ctx.lineWidth = 0.08; ctx.beginPath(); ctx.moveTo(x - 0.1, y - 0.1); ctx.lineTo(x + 0.35, y + 0.15); ctx.stroke();
        if (b.repair > 0) this._bar(ctx, x, y - 0.6, 0.8, b.repair, -2);
        if (Math.random() < 0.05) this._p({ k: 'smoke', x, y, vx: 0, vy: -0.3, t0: this.time, dur: 1.4, s: 0.2, g: 0.4 });
        return;
      }
      const col = tc(b.team);
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(x + 0.12, y + 0.12, 0.45, 0.32, 0, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#6e767f'; ctx.beginPath(); ctx.arc(x, y, 0.42, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#9aa3ad'; ctx.beginPath(); ctx.arc(x, y - 0.12, 0.38, 0, 6.283); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y - 0.12, 0.24, 0, 6.283); ctx.fill();
      this._gun(ctx, x, y - 0.14, b.aim, 0.55, 0.2, col, b.fireT > 0);
      if (b.team < 0 && this.cam.zoom >= 16) {
        ctx.fillStyle = 'rgba(20,20,20,0.6)'; ctx.font = 'bold 0.22px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('inaktiv', x, y + 0.58);
      }
      if (b.hp < b.maxHp) this._bar(ctx, x, y - 0.68, 0.8, b.hp / b.maxHp, b.team);
      if (b.stun > 0) this._zap(ctx, x, y - 0.1, 0.5);
    }
    _gun(ctx, x, y, a, len, r, col, firing) {
      ctx.save();
      ctx.translate(x, y); ctx.rotate(a);
      ctx.fillStyle = '#3d434b';
      ctx.fillRect(0, -0.055, len, 0.11);
      ctx.fillStyle = '#5c636c'; ctx.fillRect(len - 0.12, -0.07, 0.12, 0.14);
      ctx.fillStyle = '#d7dde3'; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, r * 0.6, 0, 6.283); ctx.fill();
      ctx.restore();
    }
    _bar(ctx, x, y, w, f, team) {
      f = U.clamp(f, 0, 1);
      ctx.fillStyle = 'rgba(8,12,18,0.75)';
      ctx.fillRect(x - w / 2 - 0.02, y - 0.02, w + 0.04, 0.13);
      ctx.fillStyle = team === -2 ? '#7fe3ff' : f > 0.6 ? '#5fe37a' : f > 0.3 ? '#ffd24a' : '#ff5a5a';
      ctx.fillRect(x - w / 2, y, w * f, 0.09);
    }
    _zap(ctx, x, y, r) {
      ctx.strokeStyle = 'rgba(140,230,255,0.9)'; ctx.lineWidth = 0.04;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        let a = Math.random() * 6.283, px = x + Math.cos(a) * r * 0.3, py = y + Math.sin(a) * r * 0.3;
        ctx.moveTo(px, py);
        for (let s = 0; s < 3; s++) { a += (Math.random() - 0.5) * 1.5; px += Math.cos(a) * r * 0.25; py += Math.sin(a) * r * 0.25; ctx.lineTo(px, py); }
      }
      ctx.stroke();
    }

    /* ------------------------------ Einheiten ------------------------------ */
    _drawUnit(ctx, u, x, y, alpha, o, myTeam) {
      const d = u.def;
      const z = (u.pz || 0) + ((u.z || 0) - (u.pz || 0)) * alpha;
      const ang = u.pangle !== undefined ? U.angleLerp(u.pangle, u.angle, alpha) : u.angle;
      const aim = u.paim !== undefined ? U.angleLerp(u.paim, u.aim, alpha) : u.aim;
      const sel = o.selection && o.selection.has(u.id);
      const team = u.crew === false ? -1 : u.team;
      const yy = y - z * 0.8;
      // Schatten
      ctx.fillStyle = 'rgba(0,0,0,' + (0.28 - Math.min(0.15, z * 0.08)) + ')';
      ctx.beginPath(); ctx.ellipse(x + 0.08 + z * 0.3, y + 0.1, d.radius * (1 + z * 0.1), d.radius * 0.55, 0, 0, 6.283); ctx.fill();
      if (d.shield && u.crew && team >= 0) {
        const r = d.shield.radius;
        ctx.strokeStyle = SO.TEAMS[team].glow + (0.18 + Math.sin(this.time * 2) * 0.05) + ')';
        ctx.lineWidth = 0.05; ctx.setLineDash([0.25, 0.2]); ctx.lineDashOffset = this.time * 0.4;
        ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = SO.TEAMS[team].glow + '0.05)'; ctx.fill();
      }
      if (sel) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(0.045, 1.8 * this.px);
        ctx.beginPath(); ctx.ellipse(x, y + 0.04, d.radius + 0.12, (d.radius + 0.12) * 0.7, 0, 0, 6.283); ctx.stroke();
        ctx.strokeStyle = 'rgba(120,255,170,0.6)'; ctx.lineWidth = Math.max(0.03, 1 * this.px);
        ctx.beginPath(); ctx.ellipse(x, y + 0.04, d.radius + 0.2, (d.radius + 0.2) * 0.7, 0, 0, 6.283); ctx.stroke();
      }
      let ga = 1;
      if (u.cloaked) ga = u.team === myTeam ? 0.42 + Math.sin(this.time * 5) * 0.08 : 0.55;
      ctx.globalAlpha = ga;
      if (d.cls === 'inf') this._drawInf(ctx, u, x, yy, ang, aim, team);
      else this._drawVeh(ctx, u, x, yy, ang, aim, team);
      ctx.globalAlpha = 1;
      if (u.shield && !d.shield) { ctx.strokeStyle = 'rgba(160,230,255,0.45)'; ctx.lineWidth = 0.03; ctx.beginPath(); ctx.arc(x, yy, d.radius + 0.1, 0, 6.283); ctx.stroke(); }
      if (u.stun > 0) this._zap(ctx, x, yy, d.radius * 2);
      if (u.team < 0) {
        if (this.cam.zoom >= 14) {
          ctx.fillStyle = 'rgba(20,24,30,0.75)'; ctx.fillRect(x - 0.32, yy - d.radius - 0.42, 0.64, 0.24);
          ctx.fillStyle = '#ffd24a'; ctx.font = 'bold 0.17px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('LEER', x, yy - d.radius - 0.3);
        }
      } else if (sel || u.hp < u.maxHp * 0.999) {
        this._bar(ctx, x, yy - d.radius - 0.28, d.cls === 'veh' ? 0.8 : 0.5, u.hp / u.maxHp, u.team);
      }
      if (u.cargoN > 0) {
        for (let k = 0; k < u.cargoN; k++) { ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x - 0.16 + k * 0.16, yy + d.radius + 0.12, 0.05, 0, 6.283); ctx.fill(); }
      }
      if (d.jump && u.team === myTeam && sel && u.jumpCd > 0) {
        ctx.strokeStyle = 'rgba(255,200,80,0.8)'; ctx.lineWidth = 0.04;
        ctx.beginPath(); ctx.arc(x, yy, d.radius + 0.06, -Math.PI / 2, -Math.PI / 2 + 6.283 * (1 - u.jumpCd / d.jump.cd)); ctx.stroke();
      }
    }
    _drawInf(ctx, u, x, y, ang, aim, team) {
      const col = tc(team), dark = tc(team, 'dark'), light = tc(team, 'light');
      const k = u.type;
      const bob = u.moving ? Math.sin(this.time * 14 + u.id) * 0.03 : 0;
      ctx.save();
      ctx.translate(x, y + bob);
      // Jetpack-Flamme
      if (k === 'jetpack' && (u.z > 0.05 || u.jumping)) {
        ctx.fillStyle = 'rgba(255,170,60,0.9)';
        ctx.beginPath(); ctx.moveTo(-0.08, 0.1); ctx.lineTo(0, 0.45 + Math.random() * 0.15); ctx.lineTo(0.08, 0.1); ctx.fill();
      }
      ctx.rotate(ang);
      // Beine/Körper
      ctx.fillStyle = dark;
      ctx.beginPath(); ctx.ellipse(-0.02, 0, 0.13, 0.19, 0, 0, 6.283); ctx.fill();
      if (k === 'pioneer') { ctx.fillStyle = '#ffb02e'; ctx.fillRect(-0.2, -0.12, 0.12, 0.24); }
      if (k === 'jetpack') { ctx.fillStyle = '#c9d1db'; ctx.fillRect(-0.22, -0.15, 0.1, 0.12); ctx.fillRect(-0.22, 0.03, 0.1, 0.12); }
      if (k === 'emp') { ctx.fillStyle = '#4fd3ff'; ctx.beginPath(); ctx.arc(-0.16, 0, 0.07, 0, 6.283); ctx.fill(); }
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.ellipse(0, 0, 0.12, 0.16, 0, 0, 6.283); ctx.fill();
      ctx.restore();
      // Waffe in Zielrichtung
      ctx.save();
      ctx.translate(x, y + bob);
      ctx.rotate(aim);
      ctx.strokeStyle = '#2e3238'; ctx.lineCap = 'round';
      const wl = k === 'marksman' ? 0.42 : k === 'gunner' ? 0.32 : k === 'rocket' ? 0.34 : 0.26;
      ctx.lineWidth = k === 'gunner' ? 0.09 : k === 'rocket' ? 0.1 : 0.055;
      ctx.beginPath(); ctx.moveTo(0.02, 0.06); ctx.lineTo(0.02 + wl, 0.06); ctx.stroke();
      if (k === 'rocket') { ctx.fillStyle = '#5b6b3d'; ctx.fillRect(-0.06, -0.11, 0.38, 0.11); ctx.fillStyle = '#ff6b3d'; ctx.fillRect(0.3, -0.1, 0.05, 0.09); }
      if (k === 'marksman') { ctx.fillStyle = '#9fe8ff'; ctx.beginPath(); ctx.arc(0.18, 0.02, 0.03, 0, 6.283); ctx.fill(); }
      if (u.fireT > 0) { ctx.fillStyle = '#fff1b0'; ctx.beginPath(); ctx.arc(0.04 + wl, 0.06, 0.07, 0, 6.283); ctx.fill(); }
      ctx.restore();
      // Kopf/Helm
      ctx.fillStyle = '#f1d3b3';
      ctx.beginPath(); ctx.arc(x, y + bob - 0.02, 0.085, 0, 6.283); ctx.fill();
      ctx.fillStyle = k === 'pioneer' ? '#ffcf3a' : light;
      ctx.beginPath(); ctx.arc(x, y + bob - 0.04, 0.085, Math.PI * 1.05, Math.PI * 1.95); ctx.fill();
      if (k === 'gunner') { ctx.strokeStyle = dark; ctx.lineWidth = 0.03; ctx.beginPath(); ctx.arc(x, y + bob, 0.17, 0, 6.283); ctx.stroke(); }
    }
    _drawVeh(ctx, u, x, y, ang, aim, team) {
      const col = tc(team), dark = tc(team, 'dark'), light = tc(team, 'light');
      const k = u.type;
      ctx.save();
      ctx.translate(x, y);
      if (k === 'hover') {
        const hov = Math.sin(this.time * 4 + u.id) * 0.03;
        ctx.translate(0, hov - 0.06);
      }
      ctx.rotate(ang);
      const R = (rx, ry, rw, rh, c) => { ctx.fillStyle = c; ctx.fillRect(rx, ry, rw, rh); };
      if (k === 'buggy') {
        R(-0.3, -0.27, 0.16, 0.1, '#25282d'); R(0.14, -0.27, 0.16, 0.1, '#25282d'); R(-0.3, 0.17, 0.16, 0.1, '#25282d'); R(0.14, 0.17, 0.16, 0.1, '#25282d');
        ctx.fillStyle = col; this._rr(ctx, -0.32, -0.19, 0.64, 0.38, 0.1); ctx.fill();
        ctx.fillStyle = light; this._rr(ctx, -0.12, -0.13, 0.26, 0.26, 0.05); ctx.fill();
        ctx.strokeStyle = dark; ctx.lineWidth = 0.04; ctx.strokeRect(-0.16, -0.15, 0.3, 0.3);
      } else if (k === 'tank' || k === 'titan' || k === 'phantom') {
        const s = k === 'titan' ? 1.25 : 1;
        R(-0.46 * s, -0.36 * s, 0.92 * s, 0.14 * s, '#2a2e33'); R(-0.46 * s, 0.22 * s, 0.92 * s, 0.14 * s, '#2a2e33');
        ctx.strokeStyle = '#4a5058'; ctx.lineWidth = 0.025; ctx.beginPath();
        const off = (u.moving ? this.time * 2 : 0) % 0.12;
        for (let t = -0.44 * s + off; t < 0.46 * s; t += 0.12) { ctx.moveTo(t, -0.36 * s); ctx.lineTo(t, -0.22 * s); ctx.moveTo(t, 0.22 * s); ctx.lineTo(t, 0.36 * s); }
        ctx.stroke();
        ctx.fillStyle = k === 'phantom' ? dark : col;
        if (k === 'phantom') { ctx.beginPath(); ctx.moveTo(-0.44, -0.24); ctx.lineTo(0.36, -0.2); ctx.lineTo(0.5, 0); ctx.lineTo(0.36, 0.2); ctx.lineTo(-0.44, 0.24); ctx.closePath(); ctx.fill(); }
        else { this._rr(ctx, -0.44 * s, -0.25 * s, 0.88 * s, 0.5 * s, 0.07); ctx.fill(); }
        ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(-0.4 * s, -0.22 * s, 0.8 * s, 0.08 * s);
        if (k === 'titan') { ctx.fillStyle = dark; ctx.fillRect(-0.5, -0.12, 0.14, 0.24); }
      } else if (k === 'apc') {
        for (let i = 0; i < 3; i++) { R(-0.36 + i * 0.28, -0.3, 0.16, 0.08, '#25282d'); R(-0.36 + i * 0.28, 0.22, 0.16, 0.08, '#25282d'); }
        ctx.fillStyle = col; this._rr(ctx, -0.48, -0.24, 0.96, 0.48, 0.08); ctx.fill();
        ctx.fillStyle = dark; ctx.fillRect(-0.4, -0.16, 0.42, 0.32);
        ctx.fillStyle = light; ctx.fillRect(0.2, -0.18, 0.16, 0.36);
      } else if (k === 'hover') {
        ctx.fillStyle = 'rgba(120,230,255,0.35)';
        ctx.beginPath(); ctx.ellipse(0, 0, 0.5, 0.36, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#30353c'; ctx.beginPath(); ctx.ellipse(0, 0, 0.46, 0.32, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(0.02, 0, 0.38, 0.25, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = light; ctx.beginPath(); ctx.ellipse(0.12, 0, 0.14, 0.1, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#9ff1ff'; ctx.fillRect(-0.44, -0.16, 0.08, 0.1); ctx.fillRect(-0.44, 0.06, 0.08, 0.1);
      } else if (k === 'drone') {
        ctx.fillStyle = '#2a2e33';
        ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.lineTo(Math.cos(a) * 0.56, Math.sin(a) * 0.48); } ctx.closePath(); ctx.fill();
        ctx.fillStyle = col;
        ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.lineTo(Math.cos(a) * 0.48, Math.sin(a) * 0.4); } ctx.closePath(); ctx.fill();
        ctx.fillStyle = light; ctx.beginPath(); ctx.arc(-0.06, 0, 0.18, 0, 6.283); ctx.fill();
        ctx.strokeStyle = dark; ctx.lineWidth = 0.04; ctx.beginPath(); ctx.arc(-0.06, 0, 0.12, 0, 6.283); ctx.stroke();
      }
      ctx.restore();
      // Turm / Waffe
      if (k === 'tank') this._gun(ctx, x, y, aim, 0.58, 0.2, col, u.fireT > 0);
      else if (k === 'titan') {
        ctx.save(); ctx.translate(x, y); ctx.rotate(aim);
        ctx.fillStyle = '#3d434b'; ctx.fillRect(0, -0.13, 0.78, 0.09); ctx.fillRect(0, 0.04, 0.78, 0.09);
        ctx.fillStyle = '#d7dde3'; this._rr(ctx, -0.26, -0.24, 0.5, 0.48, 0.08); ctx.fill();
        ctx.fillStyle = col; this._rr(ctx, -0.18, -0.16, 0.34, 0.32, 0.06); ctx.fill();
        ctx.restore();
      } else if (k === 'phantom') {
        ctx.save(); ctx.translate(x, y); ctx.rotate(aim);
        ctx.fillStyle = '#2f343b'; ctx.fillRect(-0.1, -0.05, 0.85, 0.1);
        ctx.fillStyle = 'rgba(100,240,255,' + (0.6 + Math.sin(this.time * 8) * 0.3) + ')';
        for (let i = 0; i < 3; i++) ctx.fillRect(0.2 + i * 0.16, -0.07, 0.05, 0.14);
        ctx.fillStyle = light; ctx.beginPath(); ctx.arc(-0.05, 0, 0.14, 0, 6.283); ctx.fill();
        ctx.restore();
      } else if (k === 'buggy' || k === 'apc' || k === 'hover') {
        ctx.save(); ctx.translate(x + (k === 'apc' ? Math.cos(ang) * 0.1 : 0), y + (k === 'apc' ? Math.sin(ang) * 0.1 : 0)); ctx.rotate(aim);
        ctx.fillStyle = '#2f343b'; ctx.fillRect(0, -0.035, 0.32, 0.07);
        ctx.fillStyle = '#5b626b'; ctx.beginPath(); ctx.arc(0, 0, 0.08, 0, 6.283); ctx.fill();
        if (u.fireT > 0) { ctx.fillStyle = '#fff1b0'; ctx.beginPath(); ctx.arc(0.36, 0, 0.07, 0, 6.283); ctx.fill(); }
        ctx.restore();
      } else if (k === 'drone') {
        for (let i = 0; i < 3; i++) {
          const a = this.time * 1.6 + i * 2.094 + u.id;
          const dx = x + Math.cos(a) * 0.8, dy = y + Math.sin(a) * 0.55 - 0.35;
          ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.beginPath(); ctx.ellipse(dx + 0.15, dy + 0.45, 0.09, 0.05, 0, 0, 6.283); ctx.fill();
          ctx.fillStyle = light; ctx.beginPath(); ctx.arc(dx, dy, 0.075, 0, 6.283); ctx.fill();
          ctx.strokeStyle = dark; ctx.lineWidth = 0.02; ctx.beginPath(); ctx.moveTo(dx - 0.12, dy); ctx.lineTo(dx + 0.12, dy); ctx.stroke();
        }
      }
    }
    _rr(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
    }

    /* ----------------------- Projektile & Partikel ----------------------- */
    _drawProjectiles(ctx) {
      const now = this.time;
      for (const t of this.tracers) {
        const p = (now - t.t0) / t.dur;
        const dx = t.tx - t.x, dy = t.ty - t.y, L = Math.hypot(dx, dy) || 1;
        const nx = dx / L, ny = dy / L;
        if (t.w === 'rail') {
          const a = Math.max(0, 1 - (now - t.t0) / (t.dur + 0.18));
          ctx.strokeStyle = 'rgba(120,245,255,' + a + ')'; ctx.lineWidth = 0.12 * a + 0.03;
          ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(t.tx, t.ty); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,' + a + ')'; ctx.lineWidth = 0.035;
          ctx.stroke();
          continue;
        }
        if (p < 0 || p > 1) continue;
        const cx = t.x + dx * p, cy = t.y + dy * p;
        if (t.w === 'bullet') {
          ctx.strokeStyle = 'rgba(255,232,140,0.95)'; ctx.lineWidth = 0.05;
          ctx.beginPath(); ctx.moveTo(cx - nx * 0.35, cy - ny * 0.35); ctx.lineTo(cx, cy); ctx.stroke();
        } else if (t.w === 'sniper') {
          ctx.strokeStyle = 'rgba(220,250,255,0.95)'; ctx.lineWidth = 0.04;
          ctx.beginPath(); ctx.moveTo(cx - nx * 0.9, cy - ny * 0.9); ctx.lineTo(cx, cy); ctx.stroke();
        } else if (t.w === 'rocket') {
          ctx.fillStyle = '#ffb347'; ctx.beginPath(); ctx.arc(cx, cy, 0.09, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(cx, cy, 0.04, 0, 6.283); ctx.fill();
        } else if (t.w === 'cannon') {
          ctx.fillStyle = 'rgba(255,210,120,0.5)'; ctx.beginPath(); ctx.arc(cx, cy, 0.13, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#2b2b2b'; ctx.beginPath(); ctx.arc(cx, cy, 0.07, 0, 6.283); ctx.fill();
        } else if (t.w === 'emp') {
          const h = Math.sin(p * Math.PI) * 0.9;
          ctx.fillStyle = 'rgba(90,210,255,0.4)'; ctx.beginPath(); ctx.arc(cx, cy - h, 0.18, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#c9f4ff'; ctx.beginPath(); ctx.arc(cx, cy - h, 0.08, 0, 6.283); ctx.fill();
        }
      }
    }
    _drawParticles(ctx) {
      const now = this.time;
      for (const p of this.parts) {
        if (now < p.t0) continue;
        const f = (now - p.t0) / p.dur, a = 1 - f;
        switch (p.k) {
          case 'flash':
            ctx.fillStyle = p.color; ctx.globalAlpha = a;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (0.6 + f * 0.6), 0, 6.283); ctx.fill();
            ctx.globalAlpha = 1; break;
          case 'boom': {
            const r = p.s * (0.4 + f * 1.1);
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
            g.addColorStop(0, 'rgba(255,255,220,' + a + ')'); g.addColorStop(0.35, 'rgba(255,190,80,' + a + ')'); g.addColorStop(0.75, 'rgba(255,90,40,' + a * 0.7 + ')'); g.addColorStop(1, 'rgba(120,40,20,0)');
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.283); ctx.fill();
            break;
          }
          case 'fire':
            ctx.fillStyle = 'rgba(255,' + Math.round(200 - f * 150) + ',60,' + a + ')';
            ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (1 - f * 0.5), 0, 6.283); ctx.fill(); break;
          case 'smoke': {
            const gcol = Math.round(70 + (p.g || 0.5) * 120);
            ctx.fillStyle = 'rgba(' + gcol + ',' + gcol + ',' + gcol + ',' + a * 0.45 + ')';
            ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (0.6 + f * 1.6), 0, 6.283); ctx.fill(); break;
          }
          case 'dust':
            ctx.fillStyle = 'rgba(210,195,160,' + a * 0.5 + ')';
            ctx.beginPath(); ctx.arc(p.x, p.y, (p.s || 0.2) * (0.5 + f), 0, 6.283); ctx.fill(); break;
          case 'spark':
            ctx.strokeStyle = p.color; ctx.globalAlpha = a; ctx.lineWidth = 0.035;
            ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04); ctx.stroke(); ctx.globalAlpha = 1; break;
          case 'plus':
            ctx.strokeStyle = p.color; ctx.globalAlpha = a; ctx.lineWidth = 0.05;
            ctx.beginPath(); ctx.moveTo(p.x - 0.08, p.y); ctx.lineTo(p.x + 0.08, p.y); ctx.moveTo(p.x, p.y - 0.08); ctx.lineTo(p.x, p.y + 0.08); ctx.stroke(); ctx.globalAlpha = 1; break;
          case 'debris':
            ctx.fillStyle = p.color; ctx.globalAlpha = Math.min(1, a * 2);
            ctx.save(); ctx.translate(p.x, p.y - p.z * 0.3); ctx.rotate(p.r + f * 8); ctx.fillRect(-0.05, -0.04, 0.1, 0.08); ctx.restore(); ctx.globalAlpha = 1; break;
          case 'drop':
            ctx.fillStyle = 'rgba(230,248,255,' + a + ')'; ctx.beginPath(); ctx.arc(p.x, p.y - p.z * 0.3, 0.06, 0, 6.283); ctx.fill(); break;
        }
      }
    }
    _drawRings(ctx) {
      for (const r of this.rings) {
        const f = (this.time - r.t0) / r.dur;
        ctx.strokeStyle = r.color; ctx.globalAlpha = 1 - f; ctx.lineWidth = r.w * (1 - f * 0.5);
        ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r * (0.2 + f * 0.8), r.r * (0.2 + f * 0.8) * 0.75, 0, 0, 6.283); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    _drawMarkers(ctx, o) {
      for (const m of this.markers) {
        const f = (this.time - m.t0) / 0.9;
        const col = m.kind === 'attack' ? '#ff5a5a' : m.kind === 'special' ? '#ffd24a' : '#7dffa5';
        ctx.strokeStyle = col; ctx.globalAlpha = 1 - f; ctx.lineWidth = 0.07;
        const r = 0.5 * (1 - f * 0.6);
        ctx.beginPath(); ctx.ellipse(m.x, m.y, r, r * 0.7, 0, 0, 6.283); ctx.stroke();
        if (m.kind === 'attack') { ctx.beginPath(); ctx.moveTo(m.x - r * 0.6, m.y - r * 0.6); ctx.lineTo(m.x + r * 0.6, m.y + r * 0.6); ctx.moveTo(m.x + r * 0.6, m.y - r * 0.6); ctx.lineTo(m.x - r * 0.6, m.y + r * 0.6); ctx.stroke(); }
        ctx.globalAlpha = 1;
      }
      if (o.hoverTile) {
        const h = o.hoverTile;
        ctx.strokeStyle = h.color || 'rgba(255,255,255,0.6)'; ctx.lineWidth = 0.05;
        ctx.strokeRect(h.x, h.y, h.w || 1, h.h || 1);
      }
    }
    _drawFloaters(ctx) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const f of this.floaters) {
        const p = (this.time - f.t0) / f.dur;
        const [sx, sy] = this.worldToScreen(f.x, f.y - p * 0.8);
        ctx.globalAlpha = 1 - p * p;
        ctx.font = '800 ' + Math.round(12 + Math.min(6, this.cam.zoom * 0.12)) + 'px system-ui, sans-serif';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.strokeText(f.text, sx, sy);
        ctx.fillStyle = f.color; ctx.fillText(f.text, sx, sy);
        ctx.globalAlpha = 1;
      }
    }
    _drawPings(ctx) {
      for (const p of this.pings) {
        const age = this.time - p.t0;
        const [sx, sy] = this.worldToScreen(p.x, p.y);
        const col = tc(p.team);
        for (let k = 0; k < 2; k++) {
          const f = ((age * 1.2 + k * 0.5) % 1);
          ctx.strokeStyle = col; ctx.globalAlpha = (1 - f) * Math.max(0, 1 - age / 4); ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(sx, sy, 8 + f * 34, 0, 6.283); ctx.stroke();
        }
        ctx.globalAlpha = Math.max(0, 1 - age / 4);
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - 9, sy - 18); ctx.lineTo(sx + 9, sy - 18); ctx.closePath(); ctx.fill();
        if (p.label) { ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.strokeText(p.label, sx, sy - 28); ctx.fillStyle = '#fff'; ctx.fillText(p.label, sx, sy - 28); }
        ctx.globalAlpha = 1;
      }
    }

    /* ------------------------------ Minimap ------------------------------ */
    drawMinimap(mc, o) {
      const W = this.world;
      if (!W || !mc) return;
      const c = mc.getContext('2d');
      const cw = mc.width, chh = mc.height;
      const sc = Math.min(cw / W.w, chh / W.h);
      const offx = (cw - W.w * sc) / 2, offy = (chh - W.h * sc) / 2;
      this._mm = { sc, offx, offy };
      if (!this._mmBase || this._mmBaseV !== (W.terrainVersion || 0) + ':' + (W.sectorVersion || 0)) {
        this._mmBaseV = (W.terrainVersion || 0) + ':' + (W.sectorVersion || 0);
        const cv = document.createElement('canvas');
        cv.width = W.w; cv.height = W.h;
        const cc = cv.getContext('2d');
        const img = cc.createImageData(W.w, W.h);
        const P = this.pal;
        const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
        const cols = [hex(P.grass[0]), hex(P.water), hex(P.rockTop), hex(P.road), hex(P.swamp), hex(P.bridge), hex(P.shallow)];
        for (let i = 0; i < W.w * W.h; i++) {
          const col = cols[W.terrain[i]];
          img.data[i * 4] = col[0]; img.data[i * 4 + 1] = col[1]; img.data[i * 4 + 2] = col[2]; img.data[i * 4 + 3] = 255;
        }
        cc.putImageData(img, 0, 0);
        this._mmBase = cv;
        this._mmSec = null;
      }
      c.fillStyle = '#0b121a'; c.fillRect(0, 0, cw, chh);
      c.imageSmoothingEnabled = false;
      c.drawImage(this._mmBase, offx, offy, W.w * sc, W.h * sc);
      // Sektorbesitz
      if (!this.secPaths) this._buildSectorPaths();
      c.save();
      c.translate(offx, offy); c.scale(sc, sc);
      for (const s of W.sectorList || []) {
        const p = this.secPaths && this.secPaths[s.id];
        if (!p || s.team < 0) continue;
        c.fillStyle = SO.TEAMS[s.team].glow + '0.38)';
        c.fill(p.fill);
      }
      for (const b of W.buildings) {
        if (!b.alive && b.kind !== 'turret') continue;
        c.fillStyle = b.team >= 0 ? SO.TEAMS[b.team].light : '#ffffff';
        c.fillRect(b.x, b.y, b.w, b.h);
        c.strokeStyle = '#000'; c.lineWidth = 0.4; c.strokeRect(b.x, b.y, b.w, b.h);
      }
      for (const s of W.sectorList || []) if (s.flag && !s.isHQ) { c.fillStyle = s.team >= 0 ? SO.TEAMS[s.team].color : '#ffffff'; c.beginPath(); c.arc(s.flag.x, s.flag.y, 0.9, 0, 6.283); c.fill(); }
      const myTeam = o && o.myTeam !== undefined ? o.myTeam : 0;
      for (const u of W.units) {
        if (u.dead || u.boarded) continue;
        if (u.cloaked && u.team !== myTeam && !(u.det & (1 << myTeam))) continue;
        c.fillStyle = u.team >= 0 ? SO.TEAMS[u.team].color : '#d0d0d0';
        const r = u.def.cls === 'veh' ? 0.9 : 0.6;
        c.fillRect(u.x - r, u.y - r, r * 2, r * 2);
      }
      for (const p of this.pings) { c.strokeStyle = '#ffe14a'; c.lineWidth = 0.8; c.beginPath(); c.arc(p.x, p.y, 2 + ((this.time - p.t0) * 3) % 3, 0, 6.283); c.stroke(); }
      // Kamera
      const z = this.cam.zoom;
      c.strokeStyle = '#ffffff'; c.lineWidth = 0.7;
      c.strokeRect(this.cam.x - this.W / 2 / z, this.cam.y - this.H / 2 / z, this.W / z, this.H / z);
      c.restore();
    }
    minimapToWorld(mx, my) {
      const m = this._mm || { sc: 1, offx: 0, offy: 0 };
      return [(mx - m.offx) / m.sc, (my - m.offy) / m.sc];
    }

    /** Vorschaubild einer Karte (für Menüs) */
    static mapThumb(mapData, size) {
      const p = SO.parseMap(mapData);
      const P = PAL[p.biome] || PAL.delta;
      const cv = document.createElement('canvas');
      const sc = Math.max(1, Math.floor(size / Math.max(p.w, p.h)));
      cv.width = p.w * sc; cv.height = p.h * sc;
      const c = cv.getContext('2d');
      const cols = [P.grass[0], P.water, P.rockTop, P.road, P.swamp, P.bridge, P.shallow];
      for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { c.fillStyle = cols[p.terrain[y * p.w + x]]; c.fillRect(x * sc, y * sc, sc, sc); }
      for (const o of p.objects) {
        const d = SO.BUILDINGS[o.k];
        c.fillStyle = o.k === 'hq' ? SO.TEAMS[o.team].color : o.k === 'barrier' ? '#6b5b4b' : '#f4f4f4';
        c.fillRect(o.x * sc, o.y * sc, d.w * sc, d.h * sc);
      }
      for (const f of p.flags) { c.fillStyle = '#ffffff'; c.fillRect(f.x * sc - sc, f.y * sc - sc, sc * 2.5, sc * 2.5); c.fillStyle = '#222'; c.fillRect(f.x * sc - sc * 0.4, f.y * sc - sc * 0.4, sc, sc); }
      return cv;
    }

    /** Einheiten-Icon für HUD-Buttons */
    unitIcon(type, team, px) {
      const key = type + ':' + team + ':' + px;
      if (this.iconCache.has(key)) return this.iconCache.get(key);
      const cv = document.createElement('canvas');
      const dpr = Math.min(G.devicePixelRatio || 1, 3);
      cv.width = cv.height = Math.round(px * dpr);
      const c = cv.getContext('2d');
      const d = SO.UNITS[type];
      const s = px * dpr / (d.cls === 'inf' ? 0.52 : 1.25);
      c.setTransform(s, 0, 0, s, px * dpr / 2, px * dpr / 2 + (d.cls === 'inf' ? 0.04 * s : 0));
      const fake = { id: 7, type, def: d, team, moving: false, fireT: 0, z: 0, cargoN: 0, jumping: false };
      const keepT = this.time; this.time = 0.3;
      if (d.cls === 'inf') this._drawInf(c, fake, 0, 0, -0.6, -0.6, team);
      else this._drawVeh(c, fake, 0, 0, -0.5, -0.5, team);
      this.time = keepT;
      this.iconCache.set(key, cv);
      return cv;
    }
  }

  SO.Renderer = Renderer;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  2. SOUND & MUSIK
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – audio.js
 * Prozedurale Soundeffekte & treibender Taktik-Soundtrack über die
 * Web Audio API (Agent 2). Keine Audiodateien – alles synthetisiert.
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};

  const A = SO.Audio = {
    ctx: null, master: null, sfx: null, music: null,
    enabled: { music: true, sfx: true }, muted: false,
    listener: { x: 0, y: 0, zoom: 32 },
    last: {}, playing: 0, noise: null,
    musicOn: false, intensity: 0.3, step: 0, nextT: 0, timer: null, mode: 'menu',

    load() {
      try {
        const s = JSON.parse(localStorage.getItem('so_audio') || '{}');
        if (typeof s.music === 'boolean') this.enabled.music = s.music;
        if (typeof s.sfx === 'boolean') this.enabled.sfx = s.sfx;
        if (typeof s.muted === 'boolean') this.muted = s.muted;
      } catch (e) { /* ignorieren */ }
    },
    save() { try { localStorage.setItem('so_audio', JSON.stringify({ music: this.enabled.music, sfx: this.enabled.sfx, muted: this.muted })); } catch (e) { /* voll */ } },

    /** Muss aus einer Nutzer-Geste heraus aufgerufen werden (Autoplay-Regeln) */
    unlock() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = G.AudioContext || G.webkitAudioContext;
      if (!AC) return;
      const ctx = this.ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
      comp.connect(ctx.destination);
      this.master = ctx.createGain(); this.master.connect(comp);
      this.sfx = ctx.createGain(); this.sfx.gain.value = 0.8; this.sfx.connect(this.master);
      this.music = ctx.createGain(); this.music.gain.value = 0.32; this.music.connect(this.master);
      const len = ctx.sampleRate;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.apply();
      if (this.musicOn) this._startSeq();
    },
    apply() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.master.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.05);
      this.sfx.gain.setTargetAtTime(this.enabled.sfx ? 0.8 : 0, t, 0.05);
      this.music.gain.setTargetAtTime(this.enabled.music ? 0.32 : 0, t, 0.2);
    },
    toggleMute() { this.muted = !this.muted; this.apply(); this.save(); return this.muted; },
    setListener(x, y, zoom) { this.listener.x = x; this.listener.y = y; this.listener.zoom = zoom; },

    /* ---------------------------- Bausteine ---------------------------- */
    _env(g, t, a, peak, dec) {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
      g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
    },
    _osc(type, f0, f1, t, dur, vol, dest, a) {
      const c = this.ctx, o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      this._env(g, t, a || 0.005, vol, dur);
      o.connect(g); g.connect(dest || this.sfx);
      o.start(t); o.stop(t + dur + (a || 0.005) + 0.05);
    },
    _noise(t, dur, vol, ftype, f0, f1, q, dest, a) {
      const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.noise; s.loop = true;
      f.type = ftype || 'lowpass'; f.frequency.setValueAtTime(f0, t);
      if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      f.Q.value = q || 0.7;
      this._env(g, t, a || 0.003, vol, dur);
      s.connect(f); f.connect(g); g.connect(dest || this.sfx);
      s.start(t, Math.random() * 0.5); s.stop(t + dur + (a || 0.003) + 0.05);
    },
    _spatial(x, y) {
      if (x === undefined) return 1;
      const L = this.listener;
      const d = Math.hypot(x - L.x, y - L.y);
      const range = Math.max(14, 900 / Math.max(8, L.zoom));
      if (d > range * 1.6) return 0;
      return Math.max(0, 1 / (1 + (d / range) * (d / range) * 2.5));
    },
    _ok(name, gap, max) {
      const now = this.ctx.currentTime;
      if (this.last[name] && now - this.last[name] < gap) return false;
      this.last[name] = now;
      return true;
    },

    play(name, x, y, vol) {
      if (!this.ctx || this.muted || !this.enabled.sfx) return;
      const sp = this._spatial(x, y) * (vol === undefined ? 1 : vol);
      if (sp < 0.03) return;
      const t = this.ctx.currentTime + 0.005;
      const r = 0.92 + Math.random() * 0.16;
      switch (name) {
        case 'bullet': if (!this._ok(name, 0.035)) return;
          this._noise(t, 0.05, 0.25 * sp, 'highpass', 1800 * r, 900, 0.8); this._osc('square', 180 * r, 60, t, 0.04, 0.06 * sp); break;
        case 'sniper': if (!this._ok(name, 0.05)) return;
          this._noise(t, 0.08, 0.45 * sp, 'highpass', 3000, 1500, 1); this._osc('sine', 2400, 300, t, 0.12, 0.12 * sp); break;
        case 'rocket': if (!this._ok(name, 0.06)) return;
          this._noise(t, 0.45, 0.25 * sp, 'bandpass', 400 * r, 1800, 2.5, null, 0.03); break;
        case 'cannon': if (!this._ok(name, 0.06)) return;
          this._osc('sine', 130 * r, 38, t, 0.3, 0.6 * sp); this._noise(t, 0.25, 0.35 * sp, 'lowpass', 1200, 200, 0.7); break;
        case 'rail': if (!this._ok(name, 0.08)) return;
          this._osc('sawtooth', 2200, 180, t, 0.3, 0.22 * sp); this._noise(t, 0.2, 0.2 * sp, 'highpass', 4000, 2000, 1); break;
        case 'emp': if (!this._ok(name, 0.1)) return;
          this._osc('square', 900, 60, t, 0.5, 0.14 * sp); this._osc('sine', 120, 40, t, 0.4, 0.25 * sp); break;
        case 'empThrow': this._osc('triangle', 500, 900, t, 0.12, 0.08 * sp); break;
        case 'boomS': if (!this._ok(name, 0.05)) return;
          this._noise(t, 0.35, 0.45 * sp, 'lowpass', 1500, 120, 0.8); this._osc('sine', 90, 35, t, 0.3, 0.4 * sp); break;
        case 'boomL': if (!this._ok(name, 0.08)) return;
          this._noise(t, 1.1, 0.7 * sp, 'lowpass', 900, 60, 0.7, null, 0.01); this._osc('sine', 70, 25, t, 0.9, 0.7 * sp); break;
        case 'death': if (!this._ok(name, 0.06)) return;
          this._noise(t, 0.12, 0.18 * sp, 'bandpass', 700, 300, 1.2); break;
        case 'capture': this._chord(t, [523.3, 659.3, 784], 0.09, 0.18 * sp); break;
        case 'lost': this._chord(t, [440, 349.2, 293.7], 0.11, 0.16 * sp); break;
        case 'hijack': this._osc('triangle', 440, 880, t, 0.18, 0.15 * sp); this._osc('triangle', 660, 1320, t + 0.1, 0.18, 0.12 * sp); break;
        case 'driver': this._osc('sine', 1400, 1400, t, 0.15, 0.14 * sp); this._osc('sine', 1050, 1050, t + 0.08, 0.2, 0.1 * sp); break;
        case 'jump': this._noise(t, 0.4, 0.2 * sp, 'bandpass', 300, 2400, 3, null, 0.02); break;
        case 'spawn': if (!this._ok(name, 0.25)) return; this._osc('triangle', 660, 990, t, 0.08, 0.06); break;
        case 'heal': if (!this._ok(name, 0.4)) return; this._osc('sine', 880, 1320, t, 0.18, 0.05 * sp); break;
        case 'repair': this._chord(t, [392, 523.3, 659.3, 784], 0.07, 0.15); break;
        case 'select': if (!this._ok(name, 0.05)) return; this._osc('triangle', 1200, 1500, t, 0.04, 0.07); break;
        case 'order': if (!this._ok(name, 0.06)) return; this._osc('triangle', 900, 900, t, 0.04, 0.07); this._osc('triangle', 1350, 1350, t + 0.05, 0.05, 0.06); break;
        case 'attackOrder': if (!this._ok(name, 0.06)) return; this._osc('square', 500, 500, t, 0.04, 0.05); this._osc('square', 380, 380, t + 0.05, 0.06, 0.05); break;
        case 'click': this._osc('triangle', 1600, 1100, t, 0.03, 0.06); break;
        case 'alert': if (!this._ok(name, 2.5)) return; for (let i = 0; i < 2; i++) { this._osc('square', 880, 880, t + i * 0.3, 0.12, 0.08); this._osc('square', 660, 660, t + i * 0.3 + 0.14, 0.12, 0.08); } break;
        case 'ping': this._osc('sine', 1760, 1760, t, 0.12, 0.12); this._osc('sine', 2640, 2640, t + 0.09, 0.18, 0.08); break;
        case 'error': this._osc('square', 220, 160, t, 0.15, 0.06); break;
        case 'win': this._chord(t, [523.3, 659.3, 784, 1046.5], 0.16, 0.2, 'sawtooth'); break;
        case 'lose': this._chord(t, [392, 311.1, 261.6, 196], 0.25, 0.18, 'sawtooth'); break;
      }
    },
    _chord(t, notes, gap, vol, type) {
      notes.forEach((f, i) => this._osc(type || 'triangle', f, f, t + i * gap, 0.35, vol));
    },

    /** Engine-Ereignisse → Sounds */
    handleEvents(evs, myTeam, world) {
      if (!this.ctx) return;
      let combat = 0;
      for (const e of evs) {
        switch (e[0]) {
          case 'f': {
            const w = SO.WEAPON_LIST[e[6]];
            combat++;
            this.play(w === 'emp' ? 'empThrow' : w, e[2], e[3], 0.8);
            break;
          }
          case 'h': this.play(SO.WEAPON_LIST[e[3]] === 'cannon' ? 'boomS' : 'boomS', e[1], e[2], 0.6); break;
          case 'x': this.play(e[3] === 0 ? 'death' : e[3] >= 2 ? 'boomL' : 'boomS', e[1], e[2]); combat += 3; break;
          case 'c': this.play(e[2] === myTeam ? 'capture' : 'lost'); break;
          case 'k': this.play('hijack'); break;
          case 'd': this.play('driver'); break;
          case 'j': { const u = world && world.unitById && world.unitById.get(e[1]); this.play('jump', u ? u.x : undefined, u ? u.y : undefined); break; }
          case 'e': this.play('emp', e[1], e[2]); break;
          case 'b': if (e[2] === 1) this.play('repair'); break;
          case 'q': if (e[1] === myTeam) this.play('alert'); break;
          case 'p': this.play('heal', e[1], e[2], 0.6); break;
          case 's': if (e[2] === myTeam) this.play('spawn'); break;
        }
      }
      this.intensity = Math.min(1, this.intensity * 0.995 + combat * 0.004);
    },

    /* ------------------------------- Musik ------------------------------- */
    startMusic(mode) {
      this.mode = mode || 'game';
      this.musicOn = true;
      if (this.ctx && !this.timer) this._startSeq();
    },
    stopMusic() { this.musicOn = false; if (this.timer) { clearInterval(this.timer); this.timer = null; } },
    _startSeq() {
      this.step = 0; this.nextT = this.ctx.currentTime + 0.1;
      this.timer = setInterval(() => this._sched(), 25);
    },
    _sched() {
      if (!this.ctx || !this.musicOn) return;
      const bpm = this.mode === 'menu' ? 96 : 116;
      const stepDur = 60 / bpm / 4;
      while (this.nextT < this.ctx.currentTime + 0.14) {
        this._playStep(this.step, this.nextT, stepDur);
        this.step++; this.nextT += stepDur;
      }
    },
    _playStep(s, t, sd) {
      if (!this.enabled.music || this.muted) return;
      const M = this.music;
      const bar = Math.floor(s / 16) % 4, st = s % 16;
      // Am – F – C – G
      const roots = [110, 87.31, 130.81, 98.0];
      const chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [261.6, 329.6, 392], [196, 246.9, 293.7]];
      const root = roots[bar];
      const inten = this.mode === 'menu' ? 0.25 : this.intensity;
      // Bass: treibende Achtel
      if (st % 2 === 0) {
        const oct = (st === 6 || st === 14) ? 2 : 1;
        this._bass(root * oct, t, sd * 1.6, 0.22);
      }
      // Kick
      if (this.mode !== 'menu' ? (st % 4 === 0) : (st === 0 || st === 8)) {
        this._osc('sine', 150, 42, t, 0.22, 0.55, M);
      }
      // Snare
      if (this.mode !== 'menu' && (st === 4 || st === 12)) this._noise(t, 0.14, 0.22, 'bandpass', 1800, 900, 0.8, M);
      // Hi-Hats (mehr bei Intensität)
      if (st % 2 === 1 || (inten > 0.5 && this.mode !== 'menu')) this._noise(t, 0.03, 0.05 + inten * 0.04, 'highpass', 7000, 7000, 0.7, M);
      // Arpeggio
      if (inten > 0.15 && st % 2 === 0) {
        const ch = chords[bar];
        const f = ch[(st / 2) % 3] * (st >= 8 ? 2 : 1);
        this._osc('triangle', f, f, t, sd * 1.2, 0.035 + inten * 0.03, M, 0.004);
      }
      // Pad am Taktanfang
      if (st === 0) {
        for (const f of chords[bar]) this._pad(f, t, sd * 16, 0.028);
      }
    },
    _bass(f, t, dur, vol) {
      const c = this.ctx, o = c.createOscillator(), fl = c.createBiquadFilter(), g = c.createGain();
      o.type = 'sawtooth'; o.frequency.value = f;
      fl.type = 'lowpass'; fl.frequency.setValueAtTime(900, t); fl.frequency.exponentialRampToValueAtTime(180, t + dur); fl.Q.value = 6;
      this._env(g, t, 0.006, vol, dur);
      o.connect(fl); fl.connect(g); g.connect(this.music);
      o.start(t); o.stop(t + dur + 0.05);
    },
    _pad(f, t, dur, vol) {
      const c = this.ctx, g = c.createGain(), fl = c.createBiquadFilter();
      fl.type = 'lowpass'; fl.frequency.value = 1400;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.6); g.gain.linearRampToValueAtTime(0.0001, t + dur);
      for (const det of [-6, 6]) {
        const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det;
        o.connect(fl); o.start(t); o.stop(t + dur + 0.1);
      }
      fl.connect(g); g.connect(this.music);
    }
  };
  A.load();
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  3. STEUERUNG
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – controls.js
 * Hybrid-Steuerung PC & Smartphone (Agent 3).
 *  PC:    Links-Klick/Rahmen = Auswahl, Rechts-Klick = Kontext-Aktion,
 *         Rechts-/Mittel-Ziehen = Kamera, Mausrad = Zoom, WASD/Pfeile &
 *         Kanten-Scrolling, Mittelklick/Alt-Klick = Team-Ping
 *  Touch: 1 Finger ziehen = Auswahl-Lasso (oder Kamera, umschaltbar),
 *         Tippen = Auswahl/Kontext-Aktion, lange drücken = Ping,
 *         2 Finger = Pinch-Zoom & Verschieben
 *  Editor: 1 Finger/Linksklick = malen, 2 Finger/Rechtsklick-Ziehen = Kamera
 * Die Spiellogik bekommt nur semantische Ereignisse über this.h.*
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};

  class Controls {
    constructor(canvas, renderer) {
      this.cv = canvas;
      this.r = renderer;
      this.mode = 'off';
      this.h = {};
      this.touchSel = 'lasso';
      this.edgeScroll = true;
      this.pointers = new Map();
      this.keys = new Set();
      this.mouse = { x: -1, y: -1, inside: false };
      this.g = null;          // aktuelle Geste
      this.lastTap = { t: 0, x: 0, y: 0 };
      this.lasso = null; this.box = null;
      this._bind();
    }
    _pos(e) { const b = this.cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
    _bind() {
      const cv = this.cv;
      cv.addEventListener('pointerdown', e => this._down(e));
      cv.addEventListener('pointermove', e => this._move(e));
      cv.addEventListener('pointerup', e => this._up(e));
      cv.addEventListener('pointercancel', e => this._cancel(e));
      cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') this.mouse.inside = false; });
      cv.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') this.mouse.inside = true; });
      cv.addEventListener('contextmenu', e => e.preventDefault());
      cv.addEventListener('wheel', e => {
        if (this.mode === 'off') return;
        e.preventDefault();
        const [x, y] = this._pos(e);
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        this.r.zoomAt(x, y, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016)));
      }, { passive: false });
      G.addEventListener('keydown', e => {
        if (this.mode === 'off') return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        this.keys.add(e.code);
        if (this.h.onKey && this.h.onKey(e) === true) e.preventDefault();
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].indexOf(e.code) >= 0) e.preventDefault();
      });
      G.addEventListener('keyup', e => this.keys.delete(e.code));
      G.addEventListener('blur', () => { this.keys.clear(); this.pointers.clear(); this.g = null; this.lasso = null; this.box = null; });
    }

    _down(e) {
      if (this.mode === 'off') return;
      if (this.h.onAnyInput) this.h.onAnyInput();
      const [x, y] = this._pos(e);
      try { this.cv.setPointerCapture(e.pointerId); } catch (err) { /* egal */ }
      this.pointers.set(e.pointerId, { x, y, sx: x, sy: y, type: e.pointerType, t: performance.now(), button: e.button });
      if (e.pointerType === 'mouse') { this.mouse.x = x; this.mouse.y = y; this.mouse.inside = true; this._mouseDown(e, x, y); return; }
      // Touch / Stift
      if (this.pointers.size === 2) {
        // Wechsel zu Pinch/Pan
        if (this.g && this.g.kind === 'paint' && this.h.onPaintEnd) this.h.onPaintEnd();
        if (this.g && this.g.longT) clearTimeout(this.g.longT);
        if (this.g && this.g.paintT) clearTimeout(this.g.paintT);
        const ps = [...this.pointers.values()];
        this.g = { kind: 'pinch', d0: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y), z0: this.r.cam.zoom, mx: (ps[0].x + ps[1].x) / 2, my: (ps[0].y + ps[1].y) / 2 };
        this.lasso = null;
        return;
      }
      if (this.pointers.size > 2) return;
      const g = this.g = { kind: 'touch1', x0: x, y0: y, moved: false, t0: performance.now() };
      if (this.mode === 'game') {
        g.longT = setTimeout(() => {
          if (this.g === g && !g.moved) { g.kind = 'done'; if (navigator.vibrate) navigator.vibrate(30); const [wx, wy] = this.r.screenToWorld(x, y); if (this.h.onPing) this.h.onPing(wx, wy); }
        }, 550);
      } else if (this.mode === 'editor') {
        g.paintT = setTimeout(() => { if (this.g === g && g.kind === 'touch1') this._startPaint(g, x, y); }, 70);
      }
    }
    _startPaint(g, x, y) {
      g.kind = 'paint';
      const [wx, wy] = this.r.screenToWorld(x, y);
      if (this.h.onPaintStart) this.h.onPaintStart(wx, wy);
    }
    _mouseDown(e, x, y) {
      const btn = e.button;
      if (btn === 1 || (btn === 0 && e.altKey && this.mode === 'game')) { this.g = { kind: 'mpan', x0: x, y0: y, cx: this.r.cam.x, cy: this.r.cam.y, moved: false, ping: true }; e.preventDefault(); return; }
      if (btn === 2) { this.g = { kind: 'mpan', x0: x, y0: y, cx: this.r.cam.x, cy: this.r.cam.y, moved: false, context: true, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey }; return; }
      if (btn === 0) {
        if (this.mode === 'editor') { this.g = { kind: 'paint' }; const [wx, wy] = this.r.screenToWorld(x, y); if (this.h.onPaintStart) this.h.onPaintStart(wx, wy); return; }
        this.g = { kind: 'mleft', x0: x, y0: y, moved: false, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
      }
    }
    _move(e) {
      if (this.mode === 'off') return;
      const [x, y] = this._pos(e);
      if (e.pointerType === 'mouse') { this.mouse.x = x; this.mouse.y = y; this.mouse.inside = true; if (this.h.onHover) { const [wx, wy] = this.r.screenToWorld(x, y); this.h.onHover(wx, wy, x, y); } }
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      p.x = x; p.y = y;
      const g = this.g;
      if (!g) return;
      if (g.kind === 'pinch') {
        const ps = [...this.pointers.values()];
        if (ps.length < 2) return;
        const d = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
        const mx = (ps[0].x + ps[1].x) / 2, my = (ps[0].y + ps[1].y) / 2;
        const cam = this.r.cam;
        cam.x -= (mx - g.mx) / cam.zoom; cam.y -= (my - g.my) / cam.zoom;
        g.mx = mx; g.my = my;
        const target = g.z0 * d / Math.max(10, g.d0);
        this.r.zoomAt(mx, my, target / cam.zoom);
        return;
      }
      if (g.kind === 'mpan') {
        const dx = x - g.x0, dy = y - g.y0;
        if (Math.hypot(dx, dy) > 5) g.moved = true;
        if (g.moved) { this.r.cam.x = g.cx - dx / this.r.cam.zoom; this.r.cam.y = g.cy - dy / this.r.cam.zoom; this.r.clampCam(); }
        return;
      }
      if (g.kind === 'paint') { const [wx, wy] = this.r.screenToWorld(x, y); if (this.h.onPaintMove) this.h.onPaintMove(wx, wy); return; }
      if (g.kind === 'mleft') {
        if (Math.hypot(x - g.x0, y - g.y0) > 6) g.moved = true;
        if (g.moved) this.box = { x0: Math.min(g.x0, x), y0: Math.min(g.y0, y), x1: Math.max(g.x0, x), y1: Math.max(g.y0, y) };
        return;
      }
      if (g.kind === 'touch1') {
        const dist = Math.hypot(x - g.x0, y - g.y0);
        if (!g.moved && dist > 10) {
          g.moved = true;
          if (g.longT) clearTimeout(g.longT);
          if (this.mode === 'editor') { if (g.paintT) clearTimeout(g.paintT); this._startPaint(g, g.x0, g.y0); const [wx, wy] = this.r.screenToWorld(x, y); if (this.h.onPaintMove) this.h.onPaintMove(wx, wy); return; }
          if (this.mode === 'game' && this.touchSel === 'lasso') { g.kind = 'lasso'; this.lasso = [[g.x0, g.y0]]; }
          else { g.kind = 'tpan'; g.cx = this.r.cam.x; g.cy = this.r.cam.y; }
        }
        return;
      }
      if (g.kind === 'lasso') {
        const l = this.lasso, last = l[l.length - 1];
        if (Math.hypot(x - last[0], y - last[1]) > 5) l.push([x, y]);
        return;
      }
      if (g.kind === 'tpan') {
        this.r.cam.x = g.cx - (x - g.x0) / this.r.cam.zoom; this.r.cam.y = g.cy - (y - g.y0) / this.r.cam.zoom; this.r.clampCam();
      }
    }
    _up(e) {
      const p = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (this.mode === 'off' || !p) return;
      const [x, y] = this._pos(e);
      const g = this.g;
      if (!g) return;
      if (g.kind === 'pinch') { if (this.pointers.size === 0) this.g = null; return; }
      if (g.longT) clearTimeout(g.longT);
      if (g.paintT) clearTimeout(g.paintT);
      const [wx, wy] = this.r.screenToWorld(x, y);
      const mods = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, touch: e.pointerType !== 'mouse' };
      switch (g.kind) {
        case 'mpan':
          if (!g.moved) {
            if (g.ping && this.h.onPing) this.h.onPing(wx, wy);
            else if (g.context && this.h.onContext) this.h.onContext(wx, wy, { shift: g.shift, ctrl: g.ctrl, touch: false });
          }
          break;
        case 'mleft':
          if (g.moved && this.box) { if (this.h.onBox) this.h.onBox(this.box, { shift: g.shift, ctrl: g.ctrl }); }
          else this._tap(x, y, wx, wy, { shift: g.shift, ctrl: g.ctrl, touch: false });
          this.box = null;
          break;
        case 'paint': if (this.h.onPaintEnd) this.h.onPaintEnd(); break;
        case 'touch1':
          if (this.mode === 'editor') { this._startPaint(g, x, y); if (this.h.onPaintEnd) this.h.onPaintEnd(); }
          else this._tap(x, y, wx, wy, mods);
          break;
        case 'lasso':
          if (this.lasso && this.lasso.length > 2 && this.h.onLasso) this.h.onLasso(this.lasso.map(([sx, sy]) => this.r.screenToWorld(sx, sy)), mods);
          this.lasso = null;
          break;
      }
      this.g = null;
    }
    _cancel(e) {
      this.pointers.delete(e.pointerId);
      if (this.g && this.g.kind === 'paint' && this.h.onPaintEnd) this.h.onPaintEnd();
      if (this.g && this.g.longT) clearTimeout(this.g.longT);
      this.g = null; this.lasso = null; this.box = null;
    }
    _tap(sx, sy, wx, wy, mods) {
      const now = performance.now();
      const dbl = now - this.lastTap.t < 320 && Math.hypot(sx - this.lastTap.x, sy - this.lastTap.y) < 24;
      this.lastTap = { t: dbl ? 0 : now, x: sx, y: sy };
      mods.double = dbl;
      if (this.h.onTap) this.h.onTap(wx, wy, mods);
    }

    update(dt) {
      if (this.mode !== 'game' && this.mode !== 'editor' && this.mode !== 'menu') return;
      const cam = this.r.cam;
      let vx = 0, vy = 0;
      const k = this.keys;
      if (this.mode !== 'menu') {
        if (k.has('KeyW') || k.has('ArrowUp')) vy -= 1;
        if (k.has('KeyS') || k.has('ArrowDown')) vy += 1;
        if (k.has('KeyA') || k.has('ArrowLeft')) vx -= 1;
        if (k.has('KeyD') || k.has('ArrowRight')) vx += 1;
        if (this.edgeScroll && this.mouse.inside && !this.g && document.hasFocus && document.hasFocus()) {
          const m = 14, W = this.r.W, H = this.r.H;
          if (this.mouse.x >= 0 && this.mouse.x < m) vx -= 1;
          if (this.mouse.x > W - m && this.mouse.x <= W) vx += 1;
          if (this.mouse.y >= 0 && this.mouse.y < m) vy -= 1;
          if (this.mouse.y > H - m && this.mouse.y <= H) vy += 1;
        }
      }
      if (vx || vy) {
        const sp = 760 / cam.zoom * dt * (k.has('ShiftLeft') || k.has('ShiftRight') ? 2 : 1);
        cam.x += vx * sp; cam.y += vy * sp;
        this.r.clampCam();
      }
    }
  }

  /** Punkt-in-Polygon (Lasso-Auswahl) */
  SO.pointInPoly = function (x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
  };

  SO.Controls = Controls;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  4. KARTENEDITOR
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – map-editor.js
 * Karteneditor für PC & Smartphone (Agent 5):
 * Terrain-Pinsel, Sektoren (manuell + Auto-Voronoi), Flaggen, Gebäude,
 * Brücken, Barrieren, Türme, Start-Einheiten, Spiegel-Helper, Undo/Redo,
 * Plausibilitäts-Check, localStorage, Map-Code/JSON Export & Import,
 * 1-Klick-Testfunktion.
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const T = SO.T;
  const $ = s => document.querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TCH = { g: T.GRASS, w: T.WATER, r: T.ROCK, s: T.ROAD, m: T.SWAMP };
  const secColor = s => s ? 'hsl(' + (s * 47 % 360) + ',70%,55%)' : '#333';

  const CATS = [
    { id: 'terrain', name: 'Terrain' },
    { id: 'sector', name: 'Sektoren' },
    { id: 'objects', name: 'Gebäude & Objekte' },
    { id: 'units', name: 'Einheiten' }
  ];

  class Editor {
    constructor(app) {
      this.app = app;
      this.r = app.r;
      this.cat = 'terrain'; this.tool = 'w'; this.brush = 2; this.team = 0; this.mirror = 'none';
      this.undoStack = []; this.redoStack = [];
      this.map = null; this.id = null; this.dirty = false;
      this.hover = null; this.painting = false;
      this._bindUI();
    }

    /* ----------------------------- Öffnen ----------------------------- */
    newMap(size, biome) {
      const s = SO.C.MAP_SIZES[size || 'M'];
      const w = s.w, h = s.h;
      const p = {
        v: 1, name: 'Neue Karte', biome: biome || 'delta', author: this.app.settings.name || '', w, h,
        terrain: new Uint8Array(w * h), sector: new Uint8Array(w * h), flags: [], objects: [], units: []
      };
      const my = Math.floor(h / 2) - 1;
      p.objects.push({ k: 'hq', team: 0, x: 3, y: my }, { k: 'hq', team: 1, x: w - 6, y: my });
      p.flags.push({ x: Math.round(w * 0.25), y: Math.round(h * 0.3) }, { x: Math.round(w * 0.25), y: Math.round(h * 0.7) },
        { x: Math.round(w * 0.75), y: Math.round(h * 0.3) }, { x: Math.round(w * 0.75), y: Math.round(h * 0.7) }, { x: Math.round(w / 2), y: Math.round(h / 2) });
      p.units.push({ u: 'striker', team: 0, x: 8, y: my }, { u: 'striker', team: 0, x: 8, y: my + 2 }, { u: 'buggy', team: 0, x: 9, y: my + 1 },
        { u: 'striker', team: 1, x: w - 9, y: my }, { u: 'striker', team: 1, x: w - 9, y: my + 2 }, { u: 'buggy', team: 1, x: w - 10, y: my + 1 });
      SO.autoSectors(p);
      return p;
    }
    open(mapData, id) {
      this.map = mapData ? SO.cloneParsed(SO.parseMap(mapData)) : this.newMap('M');
      this.id = id || null;
      this.undoStack = []; this.redoStack = []; this.dirty = false;
      this._world(true);
      const r = this.r;
      r.cam.zoom = Math.max(r.minZoom() * 1.05, 10);
      r.centerOn(this.map.w / 2, this.map.h / 2);
      this.app.show('editor');
      this._buildBar();
      this._refreshTop();
    }
    resume() {
      if (!this.map) return this.open(null);
      this._world(true);
      this.app.show('editor');
      this._buildBar();
      this._refreshTop();
    }

    /* ------------------------- Welt für den Renderer ------------------------- */
    _world(full) {
      const p = this.map, w = p.w, h = p.h;
      const occ = new Uint8Array(w * h);
      const buildings = [], barriers = [];
      for (const o of p.objects) {
        const d = SO.BUILDINGS[o.k];
        for (const [x, y] of SO.footprint(o)) if (x >= 0 && y >= 0 && x < w && y < h) occ[y * w + x] = 1;
        if (o.k === 'barrier') barriers.push({ id: barriers.length, x: o.x, y: o.y, alive: true, hp: 1, maxHp: 1 });
        else buildings.push({ id: buildings.length, kind: o.k, def: d, x: o.x, y: o.y, w: d.w, h: d.h, cx: o.x + d.w / 2, cy: o.y + d.h / 2, team: o.k === 'hq' ? o.team : o.k === 'turret' ? o.team : -1, alive: true, hp: 1, maxHp: 1, prod: null, aim: Math.PI / 2, fireT: 0, stun: 0, repair: 0 });
      }
      const sectors = [], sectorList = [];
      const cnt = {}, sx = {}, sy = {};
      for (let i = 0; i < w * h; i++) { const s = p.sector[i]; if (!s) continue; cnt[s] = (cnt[s] || 0) + 1; sx[s] = (sx[s] || 0) + i % w; sy[s] = (sy[s] || 0) + ((i / w) | 0); }
      for (const k of Object.keys(cnt)) { const s = +k; const sec = { id: s, team: -1, flag: null, isHQ: false, cx: sx[s] / cnt[s] + 0.5, cy: sy[s] / cnt[s] + 0.5 }; sectors[s] = sec; sectorList.push(sec); }
      for (const o of p.objects) if (o.k === 'hq') { const s = sectors[p.sector[(o.y + 1) * w + o.x + 1]]; if (s) { s.isHQ = true; s.team = o.team; } }
      const looseFlags = [];
      for (const f of p.flags) {
        const s = sectors[p.sector[f.y * w + f.x]];
        if (s && !s.flag && !s.isHQ) s.flag = { x: f.x + 0.5, y: f.y + 0.5 };
        else looseFlags.push(f);
      }
      const units = p.units.map((u, i) => {
        const d = SO.UNITS[u.u], a = u.team === 1 ? Math.PI : 0;
        return { id: i + 1, type: u.u, def: d, team: u.team, owner: u.team, x: u.x + 0.5, y: u.y + 0.5, px: u.x + 0.5, py: u.y + 0.5, z: 0, pz: 0, angle: a, pangle: a, aim: a, paim: a, hp: d.hp, maxHp: d.hp, crew: u.team >= 0, cargoN: 0, moving: false, fireT: 0, stun: 0, det: 0 };
      });
      const W = this.world || {};
      Object.assign(W, {
        w, h, biome: p.biome, terrain: p.terrain, sectorOf: p.sector, blocked: occ, sectors, sectorList, buildings, barriers, bridges: [], units,
        unitById: new Map(units.map(u => [u.id, u])), hqFlags: [], looseFlags,
        terrainVersion: W.terrainVersion || 1, sectorVersion: (W.sectorVersion || 1)
      });
      this.world = W;
      if (full || this.r.world !== W || this._biome !== p.biome) { this._biome = p.biome; this.r.setWorld(W); }
    }
    _terrainChanged(x0, y0, x1, y1) {
      this.world.terrainVersion++;
      this.r.markDirty(x0, y0, x1, y1);
    }
    _sectorChanged() { this.world.sectorVersion++; }

    /* ------------------------------ Undo ------------------------------ */
    _snap() {
      this.undoStack.push(SO.cloneParsed(this.map));
      if (this.undoStack.length > 60) this.undoStack.shift();
      this.redoStack.length = 0;
      this.dirty = true;
    }
    undo() {
      if (!this.undoStack.length) return;
      this.redoStack.push(SO.cloneParsed(this.map));
      this.map = this.undoStack.pop();
      this.world.terrainVersion++; this.world.sectorVersion++;
      this._world(true); this._refreshTop();
    }
    redo() {
      if (!this.redoStack.length) return;
      this.undoStack.push(SO.cloneParsed(this.map));
      this.map = this.redoStack.pop();
      this.world.terrainVersion++; this.world.sectorVersion++;
      this._world(true); this._refreshTop();
    }

    /* ------------------------------ Malen ------------------------------ */
    paintStart(wx, wy) {
      if (!this.map) return;
      this._snap();
      this.painting = true;
      this._changed = false;
      const tx = Math.floor(wx), ty = Math.floor(wy);
      this.last = [tx, ty];
      this._applyAt(tx, ty, true);
      this._after();
    }
    paintMove(wx, wy) {
      this.hover = [wx, wy];
      if (!this.painting) return;
      const tx = Math.floor(wx), ty = Math.floor(wy);
      if (!this._drags()) return;
      const [lx, ly] = this.last;
      const n = Math.max(Math.abs(tx - lx), Math.abs(ty - ly));
      for (let i = 1; i <= n; i++) this._applyAt(Math.round(lx + (tx - lx) * i / n), Math.round(ly + (ty - ly) * i / n), false);
      this.last = [tx, ty];
      this._after();
    }
    paintEnd() {
      if (!this.painting) return;
      this.painting = false;
      if (!this._changed) { this.undoStack.pop(); }
      this._after(true);
    }
    _drags() {
      return this.cat === 'terrain' || this.cat === 'sector' && this.tool !== 'flag' || this.tool === 'bridge' || this.tool === 'bridgeX' || this.tool === 'erase' || this.tool === 'barrier' || this.cat === 'units';
    }
    _mirrorPts(x, y, bw, bh) {
      const p = this.map; bw = bw || 1; bh = bh || 1;
      if (this.mirror === 'point') return [[p.w - x - bw, p.h - y - bh]];
      if (this.mirror === 'h') return [[p.w - x - bw, y]];
      if (this.mirror === 'v') return [[x, p.h - y - bh]];
      return [];
    }
    _applyAt(tx, ty, first) {
      const p = this.map;
      if (tx < 0 || ty < 0 || tx >= p.w || ty >= p.h) return;
      const pts = [[tx, ty]].concat(this._mirrorPts(tx, ty));
      const t = this.tool;
      if (this.cat === 'terrain') { for (const [x, y] of pts) this._brushTerrain(x, y, TCH[t]); return; }
      if (this.cat === 'sector') {
        if (t === 'flag') { if (first) { this._placeFlag(tx, ty); for (const [x, y] of this._mirrorPts(tx, ty)) this._placeFlag(x, y, true); } return; }
        this._brushSector(tx, ty, +t);
        return;
      }
      if (t === 'bridge' || t === 'bridgeX') { for (const [x, y] of pts) this._brushBridge(x, y, t === 'bridgeX'); return; }
      if (t === 'erase') { for (const [x, y] of pts) this._erase(x, y); return; }
      if (this.cat === 'units') {
        this._placeUnit(t, this.team, tx, ty, first);
        for (const [x, y] of this._mirrorPts(tx, ty)) this._placeUnit(t, this.team < 0 ? -1 : 1 - this.team, x, y, false, true);
        return;
      }
      // Objekte
      if (!first && t !== 'barrier') return;
      const d = SO.BUILDINGS[t.replace(/[01n]$/, '')];
      const k = t.startsWith('hq') ? 'hq' : t.startsWith('turret') ? 'turret' : t;
      const team = t === 'hq0' ? 0 : t === 'hq1' ? 1 : t === 'turretn' ? -1 : t === 'turret0' ? 0 : t === 'turret1' ? 1 : -1;
      const bw = SO.BUILDINGS[k].w, bh = SO.BUILDINGS[k].h;
      const ox = Math.max(0, Math.min(p.w - bw, tx - Math.floor(bw / 2))), oy = Math.max(0, Math.min(p.h - bh, ty - Math.floor(bh / 2)));
      if (this._placeObj(k, ox, oy, team, !first && t === 'barrier')) {
        for (const [x, y] of this._mirrorPts(ox, oy, bw, bh)) this._placeObj(k, x, y, team < 0 ? -1 : 1 - team, true);
      }
      void d;
    }
    _brushTerrain(cx, cy, val) {
      const p = this.map, r = this.brush - 1;
      const occ = this.world.blocked;
      let ch = false;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= p.w || y >= p.h) continue;
        if (r >= 2 && Math.hypot(x - cx, y - cy) > r + 0.5) continue;
        const i = y * p.w + x;
        if (occ[i] && !SO.isLand(val)) continue;
        if (p.terrain[i] !== val) { p.terrain[i] = val; ch = true; }
      }
      if (ch) {
        this._changed = true;
        p.units = p.units.filter(u => SO.NAV[SO.UNITS[u.u].nav][p.terrain[u.y * p.w + u.x]] > 0);
        this._dirtyRect(cx - r, cy - r, cx + r, cy + r);
      }
    }
    _brushBridge(cx, cy, broken) {
      const p = this.map, r = Math.max(0, this.brush - 2);
      let ch = false;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= p.w || y >= p.h) continue;
        const i = y * p.w + x, t = p.terrain[i];
        if (t !== T.WATER && t !== T.BRIDGE && t !== T.BROKEN) continue;
        const v = broken ? T.BROKEN : T.BRIDGE;
        if (t !== v) { p.terrain[i] = v; ch = true; }
      }
      if (ch) { this._changed = true; this._dirtyRect(cx - r, cy - r, cx + r, cy + r); }
      else if (!this._warnedBridge) { this._warnedBridge = true; this.app.toast('Brücken werden über Wasser gemalt.', 'warn'); setTimeout(() => { this._warnedBridge = false; }, 3000); }
    }
    _dirtyRect(x0, y0, x1, y1) {
      if (!this._dr) this._dr = [x0, y0, x1, y1];
      else { this._dr[0] = Math.min(this._dr[0], x0); this._dr[1] = Math.min(this._dr[1], y0); this._dr[2] = Math.max(this._dr[2], x1); this._dr[3] = Math.max(this._dr[3], y1); }
      for (const [mx, my] of this._mirrorPts(x0, y0, x1 - x0 + 1, y1 - y0 + 1)) {
        this._dr[0] = Math.min(this._dr[0], mx); this._dr[1] = Math.min(this._dr[1], my);
        this._dr[2] = Math.max(this._dr[2], mx + (x1 - x0)); this._dr[3] = Math.max(this._dr[3], my + (y1 - y0));
      }
    }
    _brushSector(cx, cy, s) {
      const p = this.map, r = this.brush - 1;
      let ch = false;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= p.w || y >= p.h) continue;
        const i = y * p.w + x;
        if (p.sector[i] !== s) { p.sector[i] = s; ch = true; }
      }
      if (ch) { this._changed = true; this._secCh = true; }
    }
    _placeFlag(x, y, quiet) {
      const p = this.map;
      if (!SO.isLand(p.terrain[y * p.w + x])) { if (!quiet) this.app.toast('Flaggen gehören auf festen Boden.', 'warn'); return; }
      const s = p.sector[y * p.w + x];
      p.flags = p.flags.filter(f => !(f.x === x && f.y === y) && !(s && p.sector[f.y * p.w + f.x] === s));
      p.flags.push({ x, y });
      this._changed = true;
      if (!s && !quiet) this.app.toast('Flagge gesetzt – dieses Feld hat noch keinen Sektor. Tipp: „Auto-Sektoren“.', 'warn', 3500);
    }
    _placeObj(k, x, y, team, quiet) {
      const p = this.map, d = SO.BUILDINGS[k];
      if (x < 0 || y < 0 || x + d.w > p.w || y + d.h > p.h) return false;
      const fp = SO.footprint({ k, x, y });
      for (const [fx, fy] of fp) {
        if (!SO.isLand(p.terrain[fy * p.w + fx])) { if (!quiet) this.app.toast(d.name + ' braucht festen Boden.', 'warn'); return false; }
        for (const o of p.objects) if (SO.footprint(o).some(([ox, oy]) => ox === fx && oy === fy)) { if (!quiet) this.app.toast('Platz belegt – erst entfernen.', 'warn'); return false; }
      }
      if (k === 'hq' && p.objects.filter(o => o.k === 'hq' && o.team === team).length >= 2) { if (!quiet) this.app.toast('Maximal 2 Kommandozentralen pro Team.', 'warn'); return false; }
      const o = { k, x, y }; if (k === 'hq' || k === 'turret') o.team = team;
      p.objects.push(o);
      p.units = p.units.filter(u => !fp.some(([fx, fy]) => fx === u.x && fy === u.y));
      p.flags = p.flags.filter(f => !fp.some(([fx, fy]) => fx === f.x && fy === f.y));
      this._changed = true;
      return true;
    }
    _placeUnit(type, team, x, y, first, quiet) {
      const p = this.map, d = SO.UNITS[type];
      if (x < 0 || y < 0 || x >= p.w || y >= p.h) return;
      if (team < 0 && d.cls === 'inf') { if (first && !quiet) this.app.toast('Nur Fahrzeuge können leer/neutral sein.', 'warn'); return; }
      if (!SO.NAV[d.nav][p.terrain[y * p.w + x]] || this.world.blocked[y * p.w + x]) { if (first && !quiet) this.app.toast(d.name + ' kann hier nicht stehen.', 'warn'); return; }
      if (p.units.some(u => u.x === x && u.y === y)) return;
      if (p.units.length >= 160) { if (!quiet) this.app.toast('Maximal 160 Start-Einheiten.', 'warn'); return; }
      p.units.push({ u: type, team, x, y });
      this._changed = true;
    }
    _erase(x, y) {
      const p = this.map;
      const nu = p.units.length, no = p.objects.length, nf = p.flags.length;
      p.units = p.units.filter(u => !(u.x === x && u.y === y));
      if (p.units.length === nu) p.objects = p.objects.filter(o => !SO.footprint(o).some(([ox, oy]) => ox === x && oy === y));
      p.flags = p.flags.filter(f => !(f.x === x && f.y === y));
      if (p.units.length !== nu || p.objects.length !== no || p.flags.length !== nf) this._changed = true;
    }
    _after(end) {
      if (this._dr) { const d = this._dr; this._dr = null; this._world(false); this._terrainChanged(d[0], d[1], d[2], d[3]); }
      else this._world(false);
      if (this._secCh) { this._secCh = false; this._sectorChanged(); }
      if (end) this._refreshTop();
    }
    autoSectors() {
      const p = this.map;
      if (!p.flags.length && !p.objects.some(o => o.k === 'hq')) { this.app.toast('Setze zuerst Flaggen und Kommandozentralen.', 'warn'); return; }
      this._snap();
      const n = SO.autoSectors(p);
      const total = p.flags.length + p.objects.filter(o => o.k === 'hq').length;
      this._sectorChanged(); this._world(false); this._refreshTop();
      this.app.toast(n + ' Sektoren berechnet' + (total > n ? ' – ' + (total - n) + ' Flaggen zu viel (max. 12 Sektoren inkl. Kommandozentralen)' : ''), total > n ? 'warn' : '', 3500);
    }
    mirrorAll(mode) {
      const p = this.map, w = p.w, h = p.h, N = w * h;
      if (!mode || mode === 'none') return;
      this._snap();
      const inSecond = (x, y) => mode === 'point' ? (y * w + x) > (N - 1) / 2 : mode === 'h' ? x >= Math.ceil(w / 2) : y >= Math.ceil(h / 2);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inSecond(x, y)) {
        const mx = mode === 'v' ? x : w - 1 - x, my = mode === 'h' ? y : h - 1 - y;
        p.terrain[y * w + x] = p.terrain[my * w + mx];
      }
      const mp = (x, y, bw, bh) => mode === 'point' ? [w - x - bw, h - y - bh] : mode === 'h' ? [w - x - bw, y] : [x, h - y - bh];
      const center = o => { const d = SO.BUILDINGS[o.k]; return [o.x + (d.w - 1) / 2, o.y + (d.h - 1) / 2]; };
      const firstHalf = (cx, cy) => !inSecond(Math.floor(cx), Math.floor(cy)) || (mode === 'point' && Math.abs(cx - (w - 1) / 2) < 0.6 && Math.abs(cy - (h - 1) / 2) < 0.6);
      const objs = p.objects.filter(o => firstHalf(...center(o)));
      p.objects = objs.slice();
      for (const o of objs) {
        const d = SO.BUILDINGS[o.k];
        const [x, y] = mp(o.x, o.y, d.w, d.h);
        const n = { k: o.k, x, y };
        if (o.team !== undefined) n.team = o.team < 0 ? -1 : 1 - o.team;
        if (!(x === o.x && y === o.y)) p.objects.push(n);
      }
      const units = p.units.filter(u => !inSecond(u.x, u.y));
      p.units = units.slice();
      for (const u of units) { const [x, y] = mp(u.x, u.y, 1, 1); p.units.push({ u: u.u, team: u.team < 0 ? -1 : 1 - u.team, x, y }); }
      const flags = p.flags.filter(f => !inSecond(f.x, f.y));
      p.flags = flags.slice();
      for (const f of flags) { const [x, y] = mp(f.x, f.y, 1, 1); if (!(x === f.x && y === f.y)) p.flags.push({ x, y }); }
      SO.autoSectors(p);
      this.world.terrainVersion++; this.world.sectorVersion++;
      this._world(true); this._refreshTop();
      this.app.toast('Karte gespiegelt & Sektoren neu berechnet');
    }
    resize(sizeKey) {
      const s = SO.C.MAP_SIZES[sizeKey];
      const p = this.map;
      if (!s || (s.w === p.w && s.h === p.h)) return;
      this._snap();
      const nt = new Uint8Array(s.w * s.h), ns = new Uint8Array(s.w * s.h);
      for (let y = 0; y < Math.min(p.h, s.h); y++) for (let x = 0; x < Math.min(p.w, s.w); x++) { nt[y * s.w + x] = p.terrain[y * p.w + x]; ns[y * s.w + x] = p.sector[y * p.w + x]; }
      p.terrain = nt; p.sector = ns; p.w = s.w; p.h = s.h;
      p.objects = p.objects.filter(o => { const d = SO.BUILDINGS[o.k]; return o.x + d.w <= s.w && o.y + d.h <= s.h; });
      p.units = p.units.filter(u => u.x < s.w && u.y < s.h);
      p.flags = p.flags.filter(f => f.x < s.w && f.y < s.h);
      this.world.terrainVersion++; this.world.sectorVersion++;
      this._world(true);
      this.r.cam.zoom = Math.max(this.r.minZoom() * 1.05, 10); this.r.centerOn(p.w / 2, p.h / 2);
      this._refreshTop();
    }

    /* ------------------------------ Overlay ------------------------------ */
    draw() {
      this.r.draw(1, { myTeam: 0, editor: true, editorOverlay: (ctx, r) => this._overlay(ctx, r) });
    }
    _overlay(ctx, r) {
      const p = this.map, W = this.world;
      if (r.cam.zoom >= 14) {
        ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = r.px;
        ctx.beginPath();
        const v = r.view;
        for (let x = Math.max(0, Math.floor(v.x0)); x <= Math.min(p.w, Math.ceil(v.x1)); x++) { ctx.moveTo(x, Math.max(0, v.y0)); ctx.lineTo(x, Math.min(p.h, v.y1)); }
        for (let y = Math.max(0, Math.floor(v.y0)); y <= Math.min(p.h, Math.ceil(v.y1)); y++) { ctx.moveTo(Math.max(0, v.x0), y); ctx.lineTo(Math.min(p.w, v.x1), y); }
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2 * r.px; ctx.strokeRect(0, 0, p.w, p.h);
      // Sektor-Nummern
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const fs = Math.max(0.5, 14 / r.cam.zoom);
      ctx.font = '800 ' + fs + 'px system-ui, sans-serif';
      for (const s of W.sectorList) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath(); ctx.arc(s.cx, s.cy, fs * 0.9, 0, 6.283); ctx.fill();
        ctx.fillStyle = s.isHQ ? SO.TEAMS[s.team].light : secColor(s.id);
        ctx.fillText(s.isHQ ? 'HQ' : String(s.id), s.cx, s.cy + fs * 0.05);
      }
      // Lose Flaggen (ohne Sektor / doppelt)
      for (const f of W.looseFlags) {
        ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 0.08;
        ctx.beginPath(); ctx.moveTo(f.x + 0.2, f.y + 0.2); ctx.lineTo(f.x + 0.8, f.y + 0.8); ctx.moveTo(f.x + 0.8, f.y + 0.2); ctx.lineTo(f.x + 0.2, f.y + 0.8); ctx.stroke();
      }
      // Spiegelachse
      if (this.mirror !== 'none') {
        ctx.strokeStyle = 'rgba(255,210,74,0.75)'; ctx.lineWidth = 2 * r.px; ctx.setLineDash([0.4, 0.3]);
        ctx.beginPath();
        if (this.mirror === 'h') { ctx.moveTo(p.w / 2, 0); ctx.lineTo(p.w / 2, p.h); }
        else if (this.mirror === 'v') { ctx.moveTo(0, p.h / 2); ctx.lineTo(p.w, p.h / 2); }
        else { ctx.arc(p.w / 2, p.h / 2, 0.6, 0, 6.283); ctx.moveTo(0, 0); ctx.lineTo(p.w, p.h); }
        ctx.stroke(); ctx.setLineDash([]);
      }
      // Pinsel-Vorschau
      if (this.hover) {
        const tx = Math.floor(this.hover[0]), ty = Math.floor(this.hover[1]);
        let x0 = tx, y0 = ty, ww = 1, hh = 1;
        if (this.cat === 'terrain' || (this.cat === 'sector' && this.tool !== 'flag')) { const rr = this.brush - 1; x0 = tx - rr; y0 = ty - rr; ww = hh = rr * 2 + 1; }
        if (this.cat === 'objects' && !['bridge', 'bridgeX', 'erase', 'barrier'].includes(this.tool)) {
          const k = this.tool.startsWith('hq') ? 'hq' : this.tool.startsWith('turret') ? 'turret' : this.tool;
          const d = SO.BUILDINGS[k]; x0 = tx - Math.floor(d.w / 2); y0 = ty - Math.floor(d.h / 2); ww = d.w; hh = d.h;
        }
        ctx.strokeStyle = this.tool === 'erase' ? '#ff6b6b' : '#ffe14a'; ctx.lineWidth = 2 * r.px;
        ctx.strokeRect(x0, y0, ww, hh);
        for (const [mx, my] of this._mirrorPts(x0, y0, ww, hh)) { ctx.strokeStyle = 'rgba(255,225,74,0.45)'; ctx.strokeRect(mx, my, ww, hh); }
      }
    }

    /* ------------------------------ UI ------------------------------ */
    _bindUI() {
      $('#ed-exit').onclick = () => {
        const go = () => { this.app.show('menu'); };
        if (this.dirty) this.app.confirm('Ungespeicherte Änderungen verwerfen?', go); else go();
      };
      $('#ed-undo').onclick = () => this.undo();
      $('#ed-redo').onclick = () => this.redo();
      $('#ed-name').onclick = () => this.settingsDialog();
      $('#ed-set').onclick = () => this.settingsDialog();
      $('#ed-check').onclick = () => this.checkDialog();
      $('#ed-save').onclick = () => this.save();
      $('#ed-test').onclick = () => this.test();
      $('#ed-share').onclick = () => this.shareDialog();
      $('#ed-open').onclick = () => this.openDialog();
    }
    onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { if (e.shiftKey) this.redo(); else this.undo(); return true; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { this.redo(); return true; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { this.save(); return true; }
      if (/^Digit[1-3]$/.test(e.code)) { this.brush = +e.code.slice(5); this._buildBar(); return true; }
      return false;
    }
    _refreshTop() {
      $('#ed-name').textContent = (this.map.name || 'Neue Karte') + (this.dirty ? ' •' : '');
      $('#ed-undo').disabled = !this.undoStack.length;
      $('#ed-redo').disabled = !this.redoStack.length;
      this._hint();
    }
    _hint() {
      const H = {
        terrain: 'Terrain malen – Wasser ist nur für Hover-Skimmer passierbar, Fels ist unpassierbar, Straßen sind schneller.',
        sector: this.tool === 'flag' ? 'Flagge setzen – eine pro Sektor. Danach „Auto-Sektoren“ für automatische Grenzen.' : 'Sektor ' + (this.tool === '0' ? 'löschen' : this.tool) + ' malen – oder „Auto-Sektoren“ aus Flaggen berechnen.',
        objects: this.tool === 'erase' ? 'Radierer: Einheiten, Gebäude & Flaggen entfernen' : this.tool.startsWith('bridge') ? 'Brücke über Wasser malen' : 'Tippen zum Platzieren',
        units: 'Start-Einheiten setzen (Team: ' + (this.team === 0 ? 'Blau' : this.team === 1 ? 'Rot' : 'leer/neutral') + ')'
      };
      const pinch = (G.matchMedia && G.matchMedia('(pointer: coarse)').matches) ? ' · 2 Finger: Kamera' : ' · Rechte Maustaste ziehen: Kamera';
      $('#ed-hint').textContent = H[this.cat] + pinch;
    }
    _buildBar() {
      const cats = $('#ed-cats'), items = $('#ed-items'), extra = $('#ed-extra');
      cats.innerHTML = ''; items.innerHTML = ''; extra.innerHTML = '';
      for (const c of CATS) {
        const b = el('button', c.id === this.cat ? 'on' : '', c.name);
        b.onclick = () => { this.cat = c.id; this.tool = { terrain: 'w', sector: 'flag', objects: 'hq0', units: 'striker' }[c.id]; this._buildBar(); };
        cats.appendChild(b);
      }
      const P = SO.PALETTES[this.map.biome] || SO.PALETTES.delta;
      const add = (id, label, swatch, canvas) => {
        const b = el('button', id === this.tool ? 'on' : '');
        if (canvas) b.appendChild(canvas);
        else b.appendChild(el('div', 'sw', swatch.txt || '')).style.background = swatch.bg;
        b.appendChild(el('span', '', esc(label)));
        b.onclick = () => { this.tool = id; this._buildBar(); };
        items.appendChild(b);
      };
      if (this.cat === 'terrain') {
        add('g', 'Gras / Boden', { bg: P.grass[0] }); add('w', 'Wasser', { bg: P.water }); add('r', 'Fels / Schlucht', { bg: P.rockTop });
        add('s', 'Straße', { bg: P.road }); add('m', 'Sumpf', { bg: P.swamp });
      } else if (this.cat === 'sector') {
        add('flag', 'Flagge', { bg: '#ffffff', txt: '⚑' });
        for (let s = 1; s <= 12; s++) add(String(s), 'Sektor ' + s, { bg: secColor(s), txt: s });
        add('0', 'Sektor löschen', { bg: '#333', txt: '∅' });
      } else if (this.cat === 'objects') {
        add('hq0', 'Kommando­zentrale Blau', { bg: SO.TEAMS[0].color, txt: 'HQ' }); add('hq1', 'Kommando­zentrale Rot', { bg: SO.TEAMS[1].color, txt: 'HQ' });
        add('barracks', 'Kaserne', { bg: '#cfd6cf', txt: '⌂' }); add('factory', 'Fahrzeug-Werk', { bg: '#d6d0c4', txt: '⚙' }); add('lab', 'Tech-Lab', { bg: '#7fe0ff', txt: '◒' });
        add('bridge', 'Brücke', { bg: P.bridge, txt: '═' }); add('bridgeX', 'Brücke gesprengt', { bg: P.water, txt: '╳' });
        add('barrier', 'Fels-Barriere', { bg: P.rockSide, txt: '▲' });
        add('turretn', 'Turm neutral', { bg: SO.NEUTRAL_COLOR, txt: '◎' }); add('turret0', 'Turm Blau', { bg: SO.TEAMS[0].color, txt: '◎' }); add('turret1', 'Turm Rot', { bg: SO.TEAMS[1].color, txt: '◎' });
        add('erase', 'Radierer', { bg: '#552222', txt: '✕' });
      } else if (this.cat === 'units') {
        for (const k of SO.UNIT_KEYS) add(k, SO.UNITS[k].name, null, this.r.unitIcon(k, this.team, 34));
        add('erase', 'Radierer', { bg: '#552222', txt: '✕' });
      }
      const xb = (label, on, fn) => { const b = el('button', on ? 'on' : '', label); b.onclick = fn; extra.appendChild(b); return b; };
      if (this.cat === 'terrain' || this.cat === 'sector' || this.tool.startsWith('bridge')) {
        extra.appendChild(el('span', '', 'Pinsel'));
        for (const n of [1, 2, 3, 4]) xb(String(n), this.brush === n, () => { this.brush = n; this._buildBar(); });
      }
      if (this.cat === 'units') {
        extra.appendChild(el('span', '', 'Team'));
        xb('Blau', this.team === 0, () => { this.team = 0; this._buildBar(); });
        xb('Rot', this.team === 1, () => { this.team = 1; this._buildBar(); });
        xb('Leer (neutral)', this.team === -1, () => { this.team = -1; if (SO.UNITS[this.tool] && SO.UNITS[this.tool].cls === 'inf') this.tool = 'tank'; this._buildBar(); });
      }
      if (this.cat === 'sector') xb('⚡ Auto-Sektoren', false, () => this.autoSectors());
      extra.appendChild(el('span', '', 'Spiegeln'));
      const mm = el('select');
      mm.style.width = 'auto'; mm.style.minHeight = '36px'; mm.style.padding = '4px 8px';
      mm.innerHTML = '<option value="none">Aus</option><option value="point">Punkt (diagonal)</option><option value="h">Links ↔ Rechts</option><option value="v">Oben ↔ Unten</option>';
      mm.value = this.mirror;
      mm.onchange = () => { this.mirror = mm.value; this.app.toast(this.mirror === 'none' ? 'Spiegeln aus' : 'Live-Spiegeln an – alles wird für faire Karten gespiegelt (Teams getauscht)'); };
      extra.appendChild(mm);
      this._hint();
    }

    /* ------------------------------ Dialoge ------------------------------ */
    _valHtml(v) {
      let h = '<div class="vlist">';
      if (v.ok && !v.warnings.length) h += '<div class="ok">✔ Alles in Ordnung – die Karte ist spielbereit.</div>';
      for (const e of v.errors) h += '<div class="e">✖ ' + esc(e) + '</div>';
      for (const w of v.warnings) h += '<div class="w">⚠ ' + esc(w) + '</div>';
      if (v.info && v.info.sectors !== undefined) h += '<div class="muted small" style="margin-top:6px">' + v.info.w + '×' + v.info.h + ' · ' + v.info.sectors + ' Sektoren · ' + v.info.flags + ' Flaggen</div>';
      return h + '</div>';
    }
    serialized() { return SO.serializeMap(this.map); }
    checkDialog() {
      const v = SO.validateMap(this.serialized());
      this.app.modal('<h3>Plausibilitäts-Check</h3>' + this._valHtml(v) + '<button class="wide" id="x1">Schließen</button>', b => b.querySelector('#x1').onclick = () => this.app.closeModal());
      return v;
    }
    save(quiet) {
      const data = this.serialized();
      const v = SO.validateMap(data);
      const doSave = () => {
        const list = SO.Store.get('so_maps', []);
        if (!this.id) this.id = 'c' + Date.now().toString(36);
        const entry = { id: this.id, name: this.map.name || 'Neue Karte', updated: Date.now(), data };
        const i = list.findIndex(x => x.id === this.id);
        if (i >= 0) list[i] = entry; else list.unshift(entry);
        SO.Store.set('so_maps', list);
        this.dirty = false; this._refreshTop();
        if (!quiet) this.app.toast(v.ok ? 'Karte gespeichert ✔' : 'Als Entwurf gespeichert (noch nicht spielbar)', v.ok ? '' : 'warn');
      };
      if (!v.ok && !quiet) {
        this.app.modal('<h3>Die Karte hat noch Fehler</h3>' + this._valHtml(v) + '<p class="muted">Entwürfe kannst du speichern, aber erst ohne Fehler spielen.</p><div class="btnrow"><button id="s-no">Abbrechen</button><button class="primary" id="s-yes">Als Entwurf speichern</button></div>', b => {
          b.querySelector('#s-no').onclick = () => this.app.closeModal();
          b.querySelector('#s-yes').onclick = () => { this.app.closeModal(); doSave(); };
        });
        return;
      }
      if (v.warnings.length && !quiet) this.app.toast(v.warnings.length + ' Hinweis(e) – siehe ✔ Prüfen', 'warn');
      doSave();
    }
    test() {
      const data = this.serialized();
      const v = SO.validateMap(data);
      if (!v.ok) { this.app.modal('<h3>Test nicht möglich</h3>' + this._valHtml(v) + '<button class="wide" id="x2">OK</button>', b => b.querySelector('#x2').onclick = () => this.app.closeModal()); return; }
      if (this.dirty) this.save(true);
      this.app.startSkirmish(data, { editorTest: true, diff: 'taktiker', team: 0, mode: '1v1' });
    }
    settingsDialog() {
      const p = this.map;
      const sizeKey = Object.keys(SO.C.MAP_SIZES).find(k => SO.C.MAP_SIZES[k].w === p.w && SO.C.MAP_SIZES[k].h === p.h) || '';
      this.app.modal('<h3>Karten-Einstellungen</h3>' +
        '<label>Kartenname<input id="es-name" maxlength="40" value="' + esc(p.name) + '"></label>' +
        '<label>Biom<select id="es-biome">' + Object.keys(SO.BIOMES).map(k => '<option value="' + k + '"' + (k === p.biome ? ' selected' : '') + '>' + SO.BIOMES[k].name + '</option>').join('') + '</select></label>' +
        '<label>Kartengröße<select id="es-size">' + (sizeKey ? '' : '<option value="">' + p.w + '×' + p.h + ' (benutzerdefiniert)</option>') + Object.keys(SO.C.MAP_SIZES).map(k => '<option value="' + k + '"' + (k === sizeKey ? ' selected' : '') + '>' + SO.C.MAP_SIZES[k].label + ' – ' + SO.C.MAP_SIZES[k].w + '×' + SO.C.MAP_SIZES[k].h + '</option>').join('') + '</select></label>' +
        '<label>Symmetrie-Helfer<select id="es-mir"><option value="point">Punkt (diagonal)</option><option value="h">Links ↔ Rechts</option><option value="v">Oben ↔ Unten</option></select></label>' +
        '<button class="wide" id="es-mirror">Erste Hälfte jetzt auf die zweite spiegeln</button>' +
        '<div class="btnrow" style="margin-top:12px"><button id="es-x">Abbrechen</button><button class="primary" id="es-ok">Übernehmen</button></div>', b => {
          b.querySelector('#es-x').onclick = () => this.app.closeModal();
          b.querySelector('#es-mirror').onclick = () => { const m = b.querySelector('#es-mir').value; this.app.closeModal(); this.mirrorAll(m); };
          b.querySelector('#es-ok').onclick = () => {
            const name = b.querySelector('#es-name').value.trim() || 'Neue Karte';
            const biome = b.querySelector('#es-biome').value;
            const size = b.querySelector('#es-size').value;
            if (name !== p.name || biome !== p.biome) { this._snap(); p.name = name; p.biome = biome; this._world(true); this._buildBar(); }
            if (size) this.resize(size);
            this.app.closeModal(); this._refreshTop();
          };
        });
    }
    openDialog() {
      const list = SO.Store.get('so_maps', []);
      let h = '<h3>Karte öffnen</h3><div class="btnrow"><button id="od-newS">Neu klein</button><button id="od-newM">Neu mittel</button><button id="od-newL">Neu groß</button></div>';
      h += '<div class="obj-h" style="margin-top:10px">Eigene Karten</div><div class="savedlist" id="od-list">' + (list.length ? '' : '<div class="muted">Noch keine gespeicherten Karten.</div>') + '</div>';
      h += '<div class="obj-h">Standardkarte als Vorlage</div><div class="savedlist" id="od-std"></div><button class="wide" id="od-x">Schließen</button>';
      this.app.modal(h, b => {
        const go = (fn) => { const run = () => { this.app.closeModal(); fn(); }; if (this.dirty) this.app.confirm('Ungespeicherte Änderungen verwerfen?', run); else run(); };
        b.querySelector('#od-x').onclick = () => this.app.closeModal();
        for (const k of ['S', 'M', 'L']) b.querySelector('#od-new' + k).onclick = () => go(() => { this.map = this.newMap(k, this.map ? this.map.biome : 'delta'); this.id = null; this.undoStack = []; this.redoStack = []; this.dirty = false; this.world.terrainVersion++; this.world.sectorVersion++; this.open(SO.serializeMap(this.map)); });
        const mk = (box, name, sub, data, actions) => {
          const row = el('div', 'saved');
          row.appendChild(SO.Renderer.mapThumb(data, 64));
          row.appendChild(el('div', 't', esc(name) + '<small>' + esc(sub) + '</small>'));
          for (const [label, fn, cls] of actions) { const bt = el('button', cls || '', label); bt.onclick = fn; row.appendChild(bt); }
          box.appendChild(row);
        };
        const lb = b.querySelector('#od-list');
        for (const m of list) {
          let ok = false; try { ok = SO.validateMap(m.data).ok; } catch (e) { ok = false; }
          mk(lb, m.name, (ok ? 'spielbereit' : 'Entwurf') + ' · ' + new Date(m.updated).toLocaleDateString('de-AT'), m.data, [
            ['Öffnen', () => go(() => this.open(m.data, m.id)), 'primary'],
            ['🗑', () => this.app.confirm('„' + m.name + '“ löschen?', () => { SO.Store.set('so_maps', SO.Store.get('so_maps', []).filter(x => x.id !== m.id)); if (this.id === m.id) this.id = null; this.openDialog(); }), 'danger']
          ]);
        }
        const sb = b.querySelector('#od-std');
        for (const m of SO.STANDARD_MAPS) mk(sb, m.name, m.size + ' · ' + SO.BIOMES[m.biome].name, m.data, [['Als Vorlage', () => go(() => { const d = JSON.parse(JSON.stringify(m.data)); d.name = m.name + ' (Kopie)'; this.open(d, null); this.dirty = true; this._refreshTop(); })]]);
      });
    }
    shareDialog() {
      const data = this.serialized();
      const code = SO.MapCode.encode(data);
      const v = SO.validateMap(data);
      this.app.modal('<h3>Karte teilen</h3>' + (v.ok ? '' : '<div class="vlist"><div class="w">⚠ Die Karte hat noch Fehler – Empfänger können sie erst nach dem Beheben spielen.</div></div>') +
        '<label>Map-Code (' + Math.round(code.length / 1024 * 10) / 10 + ' KB)<textarea readonly id="sh-code">' + esc(code) + '</textarea></label>' +
        '<div class="btnrow"><button id="sh-copy" class="primary">Code kopieren</button><button id="sh-share">Teilen (WhatsApp …)</button><button id="sh-dl">JSON herunterladen</button></div>' +
        '<div class="obj-h" style="margin-top:14px">Importieren</div>' +
        '<textarea id="sh-in" placeholder="Map-Code (SO1:…) oder JSON hier einfügen"></textarea>' +
        '<div class="btnrow"><button id="sh-imp" class="primary">Code importieren</button><label class="btnlike" style="flex:1;margin:0"><button id="sh-filebtn" style="width:100%">JSON-Datei wählen</button><input type="file" id="sh-file" accept=".json,application/json,text/plain" class="hidden"></label></div>' +
        '<button class="wide" id="sh-x">Schließen</button>', b => {
          b.querySelector('#sh-x').onclick = () => this.app.closeModal();
          b.querySelector('#sh-copy').onclick = () => {
            const ta = b.querySelector('#sh-code');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(() => this.app.toast('Map-Code kopiert!'), () => { ta.select(); document.execCommand('copy'); });
            else { ta.select(); document.execCommand('copy'); this.app.toast('Map-Code kopiert!'); }
          };
          b.querySelector('#sh-share').onclick = () => {
            const text = 'SECTOR OVERRIDE Karte „' + this.map.name + '“ – im Karteneditor unter ⇪ → Importieren einfügen:\n' + code;
            if (navigator.share) navigator.share({ title: 'SECTOR OVERRIDE Karte', text }).catch(() => {});
            else window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
          };
          b.querySelector('#sh-dl').onclick = () => {
            const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = (this.map.name || 'karte').replace(/[^\wäöüÄÖÜß\- ]+/g, '').replace(/\s+/g, '_') + '.sector.json';
            document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
          };
          const doImport = text => {
            try {
              const m = SO.MapCode.decode(text);
              this.app.closeModal();
              this.open(m, null); this.dirty = true; this._refreshTop();
              const vv = SO.validateMap(m);
              this.app.toast('Karte „' + (m.name || '') + '“ importiert' + (vv.ok ? '' : ' (mit Fehlern)'), vv.ok ? '' : 'warn');
            } catch (e) { this.app.toast('Ungültiger Map-Code / JSON', 'warn'); }
          };
          b.querySelector('#sh-imp').onclick = () => doImport(b.querySelector('#sh-in').value);
          const fi = b.querySelector('#sh-file');
          b.querySelector('#sh-filebtn').onclick = () => fi.click();
          fi.onchange = () => { const f = fi.files && fi.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => doImport(String(rd.result)); rd.readAsText(f); };
        });
    }
  }

  SO.Editor = Editor;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  5. ONLINE-NETCODE
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – netcode.js
 * Client-Netcode (Agent 6): WebSocket-Verbindung mit automatischem
 * Reconnect (Mobile-App-Wechsel), Token-basierter Wiederaufnahme und
 * Snapshot-Interpolation (Server 20 Ticks/s, 10 Snapshots/s → 60 FPS).
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const C = SO.C;

  const Net = SO.Net = {
    ws: null, state: 'idle', want: false, token: null, id: null, name: '',
    handlers: {}, queue: [], retry: 0, timer: null, lastMsg: 0,

    init() {
      try { this.token = localStorage.getItem('so_token') || null; } catch (e) { this.token = null; }
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.want && (!this.ws || this.ws.readyState > 1)) { this.retry = 0; clearTimeout(this.timer); this._open(); }
      });
      G.addEventListener('online', () => { if (this.want && (!this.ws || this.ws.readyState > 1)) { this.retry = 0; this._open(); } });
    },
    available() { return location.protocol === 'http:' || location.protocol === 'https:'; },
    url() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; },
    on(t, fn) { (this.handlers[t] = this.handlers[t] || []).push(fn); },
    emit(t, m) { (this.handlers[t] || []).forEach(f => { try { f(m); } catch (e) { console.error(e); } }); },
    connect(name) {
      this.want = true;
      if (name) this.name = name;
      if (this.ws && this.ws.readyState <= 1) return;
      this._open();
    },
    _open() {
      if (!this.available()) { this.emit('state', { state: 'unavailable' }); return; }
      this.state = 'connecting';
      this.emit('state', { state: this.state });
      let ws;
      try { ws = new WebSocket(this.url()); } catch (e) { this._retry(); return; }
      this.ws = ws;
      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.state = 'open'; this.retry = 0;
        this._raw({ t: 'hello', token: this.token, name: this.name, v: C.VERSION });
        const q = this.queue.splice(0);
        q.forEach(m => this._raw(m));
        this.emit('state', { state: 'open' });
      };
      ws.onmessage = ev => {
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        this.lastMsg = Date.now();
        if (m.t === 'welcome') {
          this.token = m.token; this.id = m.id;
          try { localStorage.setItem('so_token', m.token); } catch (e) { /* egal */ }
        }
        this.emit(m.t, m);
      };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null; this.state = 'closed';
        this.emit('state', { state: 'closed' });
        if (this.want) this._retry();
      };
      ws.onerror = () => { /* onclose folgt */ };
    },
    _retry() {
      clearTimeout(this.timer);
      const d = Math.min(4000, 400 * Math.pow(1.5, this.retry++));
      this.timer = setTimeout(() => { if (this.want) this._open(); }, d);
    },
    _raw(m) { try { this.ws.send(JSON.stringify(m)); } catch (e) { /* Verbindung weg */ } },
    send(m) {
      if (this.ws && this.ws.readyState === 1) this._raw(m);
      else if (this.want && m.t !== 'cmd' && m.t !== 'ping') this.queue.push(m);
    },
    disconnect() {
      this.want = false; clearTimeout(this.timer);
      const ws = this.ws; this.ws = null;
      if (ws) try { ws.close(); } catch (e) { /* egal */ }
      this.state = 'idle'; this.queue.length = 0;
    },
    rememberRoom(code) { try { if (code) localStorage.setItem('so_room', JSON.stringify({ code, t: Date.now() })); else localStorage.removeItem('so_room'); } catch (e) { /* egal */ } },
    recentRoom() {
      try {
        const r = JSON.parse(localStorage.getItem('so_room') || 'null');
        if (r && Date.now() - r.t < 10 * 60 * 1000) return r.code;
      } catch (e) { /* egal */ }
      return null;
    }
  };

  /* ----------------- Snapshot-Puffer & Interpolation ----------------- */
  const KEEP_WHEN_SKIPPING = { c: 1, g: 1, q: 1, w: 1, k: 1, d: 1 };
  class NetGame {
    constructor(engine) {
      this.e = engine;
      this.buf = [];
      this.prevK = 0; this.curK = -1;
      this.renderK = null;
      this.delay = C.INTERP_DELAY / 1000 * C.TICK_RATE; // in Ticks
    }
    push(s) {
      if (!s || typeof s.k !== 'number') return;
      if (this.buf.length && s.k <= this.buf[this.buf.length - 1].k) return;
      this.buf.push(s);
      if (this.buf.length > 200) this.buf.splice(0, this.buf.length - 200);
    }
    update(dt) {
      const out = [];
      if (this.renderK === null) {
        if (!this.buf.length) return { alpha: 1, events: out };
        const s = this.buf.shift();
        this.e.applySnapshot(s);
        this.prevK = this.curK = s.k;
        this.renderK = s.k;
        for (const ev of s.ev) out.push(ev);
        return { alpha: 1, events: out };
      }
      const latest = this.buf.length ? this.buf[this.buf.length - 1].k : this.curK;
      this.renderK += dt * C.TICK_RATE;
      const target = latest - this.delay;
      const diff = target - this.renderK;
      let skipping = false;
      if (diff > 30) { this.renderK = target; skipping = true; }
      else if (diff < -12) this.renderK = Math.max(this.curK, target);
      else this.renderK += diff * 0.06;
      while (this.buf.length && this.renderK >= this.curK) {
        const s = this.buf.shift();
        if (s.k <= this.curK) continue;
        const ff = skipping && this.buf.length > 1;
        this.e.applySnapshot(s);
        this.prevK = this.curK; this.curK = s.k;
        for (const ev of s.ev) if (!ff || KEEP_WHEN_SKIPPING[ev[0]]) out.push(ev);
        if (ff) { for (const u of this.e.units) { u.px = u.x; u.py = u.y; } }
      }
      const span = Math.max(1, this.curK - this.prevK);
      const alpha = U_clamp((this.renderK - this.prevK) / span, 0, 1);
      return { alpha, events: out };
    }
  }
  function U_clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  SO.NetGame = NetGame;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  6. MENÜS, HUD & SPIELABLAUF
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – main.js
 * Integration (Agent 7): Menüs, Kampagne, Gefecht, Online-Lobby, HUD,
 * Auswahl & Kontext-Befehle, Spielende, Fortschritt.
 * ===================================================================== */
(function () {
  'use strict';
  const SO = window.SO, U = SO.util, C = SO.C;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.prototype.slice.call(document.querySelectorAll(s));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const Store = SO.Store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* Speicher voll */ } }
  };
  const REASON = { hq: 'Kommandozentrale zerstört', flag: 'Basis-Flagge erobert', territory: 'Gebietssieg', time: 'Zeitlimit erreicht' };
  const BONUS_CHECK = {
    sectorsBy: (st, b) => st.reach[b.n] >= 0 && st.reach[b.n] <= b.t,
    holdSectors: (st, b) => st.maxSectors >= b.n,
    hijack: (st, b) => st.hijacks >= b.n,
    repair: (st, b) => st.repairs >= b.n,
    hqHealth: (st, b) => st.hqMinFrac >= b.frac,
    losses: (st, b) => st.losses <= b.max
  };

  /* ================================================================== */
  /* Sitzungen                                                          */
  /* ================================================================== */
  class SoloSession {
    constructor(cfg) {
      this.kind = 'solo';
      this.cfg = cfg;
      this.engine = new SO.Engine(cfg.map, { players: cfg.players, seed: cfg.seed || ((Math.random() * 1e9) | 0), rules: cfg.rules, mode: cfg.mode });
      this.mySlot = cfg.mySlot;
      this.myTeam = this.engine.players[this.mySlot].team;
      this.acc = 0; this.paused = false; this.alpha = 1;
    }
    update(dt) {
      if (this.paused || this.engine.winner !== -1) return this.alpha;
      this.acc += dt;
      let n = 0;
      while (this.acc >= C.DT && n < 5) {
        this.engine.step();
        this.acc -= C.DT; n++;
        const ev = this.engine.drainEvents();
        if (ev.length) App.onEvents(ev);
      }
      if (n >= 5) this.acc = 0;
      this.alpha = U.clamp(this.acc / C.DT, 0, 1);
      return this.alpha;
    }
    send(c) { this.engine.command(this.mySlot, c); }
  }
  class OnlineSession {
    constructor(st) {
      this.kind = 'online';
      this.cfg = st;
      this.engine = new SO.Engine(st.map, { players: st.players, rules: st.rules, mode: st.mode, view: true, seed: st.seed });
      this.mySlot = st.slot;
      const me = this.engine.players[this.mySlot];
      this.myTeam = me ? me.team : 0;
      this.ng = new SO.NetGame(this.engine);
      if (st.snap) this.ng.push(st.snap);
      this.paused = false;
    }
    update(dt) {
      const r = this.ng.update(dt);
      if (r.events.length) App.onEvents(r.events);
      return r.alpha;
    }
    send(c) { SO.Net.send({ t: 'cmd', c }); }
  }

  /* ================================================================== */
  /* App                                                                */
  /* ================================================================== */
  const App = SO.App = {
    settings: Object.assign({ name: '', edge: true, hq: true, unlockAll: false }, Store.get('so_settings', {})),
    progress: Store.get('so_campaign', { done: {} }),
    screen: 'menu', session: null, sel: new Set(), selB: null, info: null, pending: null, groups: {},
    lobby: null, lobbyMap: null, lobbyMapSrc: '', skMap: null, last: 0, hudT: 0, demo: null,

    init() {
      this.cv = $('#cv');
      this.r = new SO.Renderer(this.cv);
      this.ctl = new SO.Controls(this.cv, this.r);
      this.editor = new SO.Editor(this);
      this.r.quality = this.settings.hq ? 'high' : 'low';
      this.ctl.edgeScroll = this.settings.edge;
      SO.Net.init();
      addEventListener('resize', () => { this.r.resize(); this._sizeMinimap(); if (this.r.world) this.r.clampCam(); });
      const unlock = () => { SO.Audio.unlock(); };
      document.addEventListener('pointerdown', unlock, { capture: true });
      document.addEventListener('keydown', unlock, { capture: true });
      this._bindMenus();
      this._bindHud();
      this._bindNet();
      this._bindControls();
      this._fillRuleSelects();
      $('#st-ver').textContent = C.VERSION;
      this._sizeMinimap();
      // Einladungslink ?room=1234
      const q = new URLSearchParams(location.search);
      const room = q.get('room');
      this.show('menu');
      if (room && /^\d{4}$/.test(room)) {
        history.replaceState(null, '', location.pathname);
        this.show('online');
        $('#on-code').value = room;
        if (this.settings.name) this._join(room);
        else $('#on-status').textContent = 'Gib deinen Namen ein und tippe auf „Beitreten“.';
      } else {
        const recent = SO.Net.recentRoom();
        if (recent && this.settings.name) { SO.Net.connect(this.settings.name); }
      }
      requestAnimationFrame(t => this.loop(t));
    },
    saveSettings() { Store.set('so_settings', this.settings); },
    saveProgress() { Store.set('so_campaign', this.progress); },

    /* ------------------------------ Schleife ------------------------------ */
    loop(t) {
      const dt = Math.min(0.1, Math.max(0, (t - (this.last || t)) / 1000));
      this.last = t;
      try { this.frame(dt); } catch (e) { console.error(e); }
      requestAnimationFrame(tt => this.loop(tt));
    },
    frame(dt) {
      this.ctl.update(dt);
      const s = this.session;
      if (s) {
        const alpha = s.update(dt);
        this.r.update(dt);
        this._cleanSel();
        const myTeam = s.myTeam;
        this.r.draw(alpha, {
          myTeam, selection: this.sel, selBuilding: this.selB, box: this.ctl.box,
          lasso: this.ctl.lasso, revealAll: s.engine.winner !== -1
        });
        this.hudT -= dt;
        this._updateTop();
        if (this.hudT <= 0) { this.hudT = 0.2; this._updatePanels(); this.r.drawMinimap(this.mm, { myTeam }); }
        else this._updateFacBar();
      } else if (this.screen === 'editor') {
        this.r.update(dt);
        this.editor.draw();
      } else {
        this._demoFrame(dt);
      }
      SO.Audio.setListener(this.r.cam.x, this.r.cam.y, this.r.cam.zoom);
    },

    /* ------------------------- Menü-Hintergrund ------------------------- */
    _demoFrame(dt) {
      if (!this.demo || this.demo.e.winner !== -1 || this.demo.e.time > 420) {
        const maps = SO.STANDARD_MAPS;
        const m = maps[(Math.random() * maps.length) | 0];
        const e = new SO.Engine(m.data, { players: [{ slot: 0, team: 0, bot: true, diff: 'taktiker' }, { slot: 1, team: 1, bot: true, diff: 'taktiker' }], seed: (Math.random() * 1e9) | 0 });
        for (let i = 0; i < 20 * 25; i++) { e.step(); e.drainEvents(); }
        this.demo = { e, acc: 0, t: Math.random() * 100 };
        this.r.setWorld(e);
        this.r.cam.zoom = Math.max(this.r.minZoom() * 1.6, 22);
      }
      const d = this.demo;
      d.acc += dt; d.t += dt;
      let n = 0;
      while (d.acc >= C.DT && n < 3) { d.e.step(); d.acc -= C.DT; n++; const ev = d.e.drainEvents(); this.r.addEvents(ev, 0); }
      if (n >= 3) d.acc = 0;
      const W = d.e;
      this.r.cam.x = W.w / 2 + Math.sin(d.t * 0.05) * W.w * 0.28;
      this.r.cam.y = W.h / 2 + Math.cos(d.t * 0.037) * W.h * 0.25;
      this.r.clampCam();
      this.r.update(dt);
      this.r.draw(U.clamp(d.acc / C.DT, 0, 1), { myTeam: 0 });
    },

    /* ------------------------------- Screens ------------------------------- */
    show(name) {
      this.screen = name;
      $$('.screen').forEach(s => s.classList.toggle('on', s.id === 's-' + name));
      const inGame = name === 'game';
      $('#hud').classList.toggle('hidden', !inGame);
      this.ctl.mode = inGame ? 'game' : name === 'editor' ? 'editor' : 'off';
      if (name === 'solo') this._buildSolo();
      if (name === 'settings') this._buildSettings();
      if (name === 'help') this._buildHelp();
      if (name === 'online') { $('#on-name').value = this.settings.name || ''; }
      if (name === 'menu' || name === 'solo' || name === 'online' || name === 'lobby') { SO.Audio.startMusic('menu'); }
    },
    toast(msg, cls, ms) {
      const box = $('#toasts');
      const t = el('div', 'toast ' + (cls || ''), esc(msg));
      box.appendChild(t);
      while (box.children.length > 4) box.removeChild(box.firstChild);
      setTimeout(() => { t.style.transition = 'opacity .4s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 450); }, ms || 2800);
    },
    modal(html, onReady) {
      $('#modal-body').innerHTML = html;
      $('#ov-modal').classList.remove('hidden');
      if (onReady) onReady($('#modal-body'));
    },
    closeModal() { $('#ov-modal').classList.add('hidden'); $('#modal-body').innerHTML = ''; },
    confirm(text, yes, no) {
      this.modal('<h3>' + esc(text) + '</h3><div class="btnrow"><button id="cf-no">Abbrechen</button><button class="primary" id="cf-yes">OK</button></div>', b => {
        b.querySelector('#cf-yes').onclick = () => { this.closeModal(); if (yes) yes(); };
        b.querySelector('#cf-no').onclick = () => { this.closeModal(); if (no) no(); };
      });
    },

    _bindMenus() {
      $$('[data-go]').forEach(b => b.addEventListener('click', () => {
        SO.Audio.play('click');
        const go = b.getAttribute('data-go');
        if (go === 'editor') this.openEditor(null);
        else this.show(go);
      }));
      $$('.tab').forEach(t => t.addEventListener('click', () => {
        $$('.tab').forEach(x => x.classList.toggle('on', x === t));
        $('#tab-campaign').classList.toggle('hidden', t.dataset.tab !== 'campaign');
        $('#tab-skirmish').classList.toggle('hidden', t.dataset.tab !== 'skirmish');
      }));
      $('#sk-start').onclick = () => this._startSkirmishFromUI();
      $('#br-start').onclick = () => { if (this.briefLevel) this.startCampaign(this.briefLevel); };
      // Online
      $('#on-create').onclick = () => {
        const name = this._takeName(); if (!name) return;
        if (!SO.Net.available()) return this._onStatus('Online-Modus braucht den Server (npm start).', true);
        this._onStatus('Verbinde …');
        SO.Net.connect(name);
        SO.Net.send({ t: 'create', name });
      };
      $('#on-join').onclick = () => { const code = $('#on-code').value.trim(); this._join(code); };
      $('#on-code').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); if (e.target.value.length === 4) this._join(e.target.value); });
      $('#lb-leave').onclick = () => { SO.Net.send({ t: 'leave' }); SO.Net.rememberRoom(null); this.lobby = null; this.show('online'); };
      $('#lb-copy').onclick = () => this._copyInvite();
      $('#lb-share').onclick = () => this._shareInvite();
      $$('#lb-mode button').forEach(b => b.onclick = () => SO.Net.send({ t: 'mode', mode: b.dataset.mode }));
      $('#lb-map').onchange = () => this._lobbyPickMap($('#lb-map').value);
      ['lb-hqflag', 'lb-territory', 'lb-time', 'lb-speed'].forEach(id => $('#' + id).onchange = () => SO.Net.send({ t: 'rules', rules: this._readRules('lb') }));
      $('#lb-start').onclick = () => SO.Net.send({ t: 'start' });
      // Einstellungen
      $('#st-name').onchange = e => { this.settings.name = e.target.value.trim().slice(0, 16); this.saveSettings(); };
      $('#st-music').onchange = e => { SO.Audio.enabled.music = e.target.checked; SO.Audio.apply(); SO.Audio.save(); };
      $('#st-sfx').onchange = e => { SO.Audio.enabled.sfx = e.target.checked; SO.Audio.apply(); SO.Audio.save(); };
      $('#st-edge').onchange = e => { this.settings.edge = e.target.checked; this.ctl.edgeScroll = e.target.checked; this.saveSettings(); };
      $('#st-hq').onchange = e => { this.settings.hq = e.target.checked; this.r.quality = e.target.checked ? 'high' : 'low'; this.saveSettings(); };
      $('#st-unlock').onchange = e => { this.settings.unlockAll = e.target.checked; this.saveSettings(); };
      $('#st-reset').onclick = () => this.confirm('Kampagnen-Fortschritt wirklich löschen?', () => { this.progress = { done: {} }; this.saveProgress(); this.toast('Fortschritt zurückgesetzt'); });
      // Pause / Ende
      $('#pz-resume').onclick = () => this.resume();
      $('#pz-restart').onclick = () => { this.resume(); this.restart(); };
      $('#pz-editor').onclick = () => { this.resume(); this.backToEditor(); };
      $('#pz-help').onclick = () => { this.modal('<h3>Steuerung</h3>' + this._controlsHelp() + '<button class="wide" id="hx">Schließen</button>', b => b.querySelector('#hx').onclick = () => this.closeModal()); };
      $('#pz-quit').onclick = () => { this.resume(); this.quitGame(); };
      $('#pz-full').onclick = () => {
        const d = document;
        if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
        else { const e = d.documentElement; const f = e.requestFullscreen || e.webkitRequestFullscreen; if (f) { const pr = f.call(e); if (pr && pr.catch) pr.catch(() => this.toast('Vollbild wird von diesem Browser nicht unterstützt', 'warn')); } else this.toast('Tipp: „Zum Home-Bildschirm hinzufügen“ für Vollbild', 'warn'); }
        this.resume();
      };
    },
    _takeName() {
      let name = ($('#on-name').value || '').trim().slice(0, 16);
      if (!name) { this._onStatus('Bitte gib zuerst einen Namen ein.', true); $('#on-name').focus(); return null; }
      this.settings.name = name; this.saveSettings();
      return name;
    },
    _join(code) {
      if (!/^\d{4}$/.test(code)) return this._onStatus('Der Raumcode hat 4 Ziffern.', true);
      const name = this._takeName(); if (!name) return;
      if (!SO.Net.available()) return this._onStatus('Online-Modus braucht den Server (npm start).', true);
      this._onStatus('Trete Raum ' + code + ' bei …');
      SO.Net.connect(name);
      SO.Net.send({ t: 'join', code, name });
    },
    _onStatus(msg, err) { const s = $('#on-status'); s.textContent = msg; s.classList.toggle('err', !!err); },
    _fillRuleSelects() {
      for (const p of ['sk', 'lb']) {
        $('#' + p + '-territory').innerHTML = SO.RULE_OPTIONS.territory.map(o => '<option value="' + o.v + '">' + o.name + '</option>').join('');
        $('#' + p + '-time').innerHTML = SO.RULE_OPTIONS.timeLimit.map(o => '<option value="' + o.v + '">' + o.name + '</option>').join('');
      }
    },
    _readRules(p) {
      return SO.normalizeRules({ hqFlag: $('#' + p + '-hqflag').value === '1', territory: +$('#' + p + '-territory').value, timeLimit: +$('#' + p + '-time').value, speed: $('#' + p + '-speed').value });
    },

    /* ------------------------------ Solo-Menü ------------------------------ */
    _levelUnlocked(id) { return this.settings.unlockAll || id === 1 || !!(this.progress.done[id - 1]); },
    _starsHtml(n) { let s = ''; for (let i = 0; i < 3; i++) s += i < n ? '★' : '<span class="off">★</span>'; return s; },
    _buildSolo() {
      const box = $('#levels');
      box.innerHTML = '';
      for (const l of SO.CAMPAIGN) {
        const done = this.progress.done[l.id];
        const ok = this._levelUnlocked(l.id);
        const b = el('button', 'lvl' + (ok ? '' : ' locked'));
        const th = SO.Renderer.mapThumb(SO.getLevelMap(l), 180);
        b.appendChild(th);
        b.appendChild(el('div', 'num', String(l.id)));
        const body = el('div', 'lvl-b', '<div class="lvl-n">' + esc(l.name) + '</div><div class="lvl-s">' + esc(l.subtitle) + ' · KI: ' + SO.DIFFICULTIES[l.difficulty].name + '</div><div class="stars">' + this._starsHtml(done ? done.stars : 0) + '</div>');
        b.appendChild(body);
        b.onclick = () => { if (!ok) { SO.Audio.play('error'); this.toast('Schließe zuerst Mission ' + (l.id - 1) + ' ab.', 'warn'); return; } this.openBriefing(l); };
        box.appendChild(b);
      }
      // Gefecht
      const list = $('#sk-maps');
      list.innerHTML = '';
      const maps = this.allMaps(true);
      if (!this.skMap || !maps.find(m => m.id === this.skMap)) this.skMap = maps[0].id;
      for (const m of maps) {
        const c = el('button', 'mapc' + (m.id === this.skMap ? ' on' : ''));
        c.appendChild(SO.Renderer.mapThumb(m.data, 160));
        c.appendChild(el('div', '', '<b>' + esc(m.name) + '</b>' + esc(m.custom ? 'Eigene Karte · ' + m.size : m.desc)));
        c.onclick = () => { this.skMap = m.id; $$('.mapc').forEach(x => x.classList.remove('on')); c.classList.add('on'); };
        list.appendChild(c);
      }
    },
    allMaps(onlyValid) {
      const out = SO.STANDARD_MAPS.map(m => ({ id: m.id, name: m.name, data: m.data, desc: m.desc, size: m.size, custom: false }));
      for (const c of this.customMaps()) {
        let ok = true;
        if (onlyValid) { try { ok = SO.validateMap(c.data).ok; } catch (e) { ok = false; } }
        if (!ok) continue;
        const p = SO.parseMap(c.data);
        out.push({ id: c.id, name: c.name, data: c.data, desc: '', size: p.w + '×' + p.h, custom: true });
      }
      return out;
    },
    customMaps() { return Store.get('so_maps', []); },
    openBriefing(l) {
      this.briefLevel = l;
      $('#br-title').textContent = 'Mission ' + l.id + ': ' + l.name;
      $('#br-sub').textContent = l.subtitle + ' · KI: ' + SO.DIFFICULTIES[l.difficulty].name;
      const done = this.progress.done[l.id];
      $('#br-stars').innerHTML = this._starsHtml(done ? done.stars : 0);
      $('#br-best').textContent = done && done.best ? 'Bestzeit: ' + U.fmtTime(done.best) : 'Noch nicht abgeschlossen';
      $('#br-text').textContent = l.briefing;
      $('#br-primary').textContent = l.objectives.primary;
      $('#br-bonus').textContent = l.objectives.bonus.text;
      $('#br-par').textContent = 'Gewinne in unter ' + U.fmtTime(l.parTime) + ' (Spielzeit).';
      $('#br-tips').innerHTML = l.tips.map(t => '<li>' + esc(t) + '</li>').join('');
      const th = SO.Renderer.mapThumb(SO.getLevelMap(l), 260);
      const cv = $('#br-thumb'); cv.width = th.width; cv.height = th.height; cv.getContext('2d').drawImage(th, 0, 0);
      this.show('brief');
    },

    /* ------------------------------ Spielstart ------------------------------ */
    startCampaign(l) {
      const players = l.players.map(p => p.human ? { slot: p.slot, team: p.team, name: this.settings.name || 'Du' } : { slot: p.slot, team: p.team, bot: true, diff: p.diff, bias: p.bias, cap: p.cap, name: 'Vanguard KI' });
      this._start(new SoloSession({ map: SO.getLevelMap(l), players, rules: l.rules, mode: '1v1', mySlot: 0, campaign: l }));
    },
    _startSkirmishFromUI() {
      const m = this.allMaps(true).find(x => x.id === this.skMap);
      if (!m) return;
      this.startSkirmish(m.data, { diff: $('#sk-diff').value, team: +$('#sk-team').value, mode: $('#sk-mode').value, rules: this._readRules('sk'), label: m.name });
    },
    startSkirmish(map, o) {
      o = o || {};
      const team = o.team || 0, diff = o.diff || 'taktiker';
      let players, mySlot;
      if (o.mode === '2v2') {
        const mine = team === 0 ? 0 : 2;
        players = [0, 1, 2, 3].map(s => ({ slot: s, team: s < 2 ? 0 : 1, bot: s !== mine, diff: s < 2 === (team === 0) ? 'taktiker' : diff, name: s === mine ? (this.settings.name || 'Du') : 'KI ' + (s + 1) }));
        mySlot = mine;
      } else {
        players = [{ slot: 0, team: 0 }, { slot: 1, team: 1 }].map(p => p.team === team ? { ...p, name: this.settings.name || 'Du' } : { ...p, bot: true, diff, name: 'KI' });
        mySlot = team === 0 ? 0 : 1;
      }
      this.lastSkirmish = { map, o };
      this._start(new SoloSession({ map, players, rules: o.rules, mode: o.mode === '2v2' ? '2v2' : '1v1', mySlot, editorTest: !!o.editorTest }));
    },
    startOnline(st) { this._start(new OnlineSession(st)); },
    _start(sess) {
      this.session = sess;
      this.sel.clear(); this.selB = null; this.info = null; this.pending = null; this.groups = {};
      this._secPrev = null;
      this.r.setWorld(sess.engine);
      const hq = sess.engine.buildings.find(b => b.kind === 'hq' && b.team === sess.myTeam && b.ctrl === sess.mySlot) || sess.engine.buildings.find(b => b.kind === 'hq' && b.team === sess.myTeam);
      this.r.cam.zoom = U.clamp(Math.min(this.r.W, this.r.H) / 15, 24, 44);
      if (hq) this.r.centerOn(hq.cx, hq.cy + 2); else this.r.centerOn(sess.engine.w / 2, sess.engine.h / 2);
      $('#ov-end').classList.add('hidden'); $('#ov-pause').classList.add('hidden');
      $('#q-radio').classList.toggle('hidden', sess.kind !== 'online');
      $('#radio').classList.add('hidden');
      $('#pz-restart').classList.toggle('hidden', sess.kind !== 'solo');
      $('#pz-editor').classList.toggle('hidden', !(sess.cfg && sess.cfg.editorTest));
      $('#pz-quit').textContent = sess.kind === 'online' ? 'Spiel verlassen' : 'Aufgeben & Menü';
      $('#h-mute').textContent = SO.Audio.muted ? '🔇' : '🔊';
      this.show('game');
      SO.Audio.intensity = 0.3;
      SO.Audio.startMusic('game');
      this._updatePanels(true);
      if (sess.cfg && sess.cfg.campaign) this.toast('Mission ' + sess.cfg.campaign.id + ': ' + sess.cfg.campaign.name, 't0', 3500);
    },
    restart() {
      const s = this.session;
      if (!s || s.kind !== 'solo') return;
      if (s.cfg.campaign) this.startCampaign(s.cfg.campaign);
      else this._start(new SoloSession(Object.assign({}, s.cfg, { seed: (Math.random() * 1e9) | 0 })));
    },
    pause() {
      const s = this.session; if (!s) return;
      if (s.kind === 'solo') s.paused = true;
      $('#pz-rules').textContent = SO.describeRules(s.engine.rules);
      $('#ov-pause').classList.remove('hidden');
    },
    resume() { const s = this.session; if (s && s.kind === 'solo') s.paused = false; $('#ov-pause').classList.add('hidden'); },
    quitGame() {
      const s = this.session;
      if (s && s.kind === 'online') { SO.Net.send({ t: 'leave' }); SO.Net.rememberRoom(null); this.lobby = null; }
      const wasTest = s && s.cfg && s.cfg.editorTest;
      this.session = null;
      $('#ov-end').classList.add('hidden');
      if (wasTest) return this.backToEditor();
      this.show('menu');
    },
    backToEditor() { this.session = null; $('#ov-end').classList.add('hidden'); this.editor.resume(); },
    openEditor(map) { this.session = null; this.editor.open(map); },

    /* ------------------------------ Ereignisse ------------------------------ */
    onEvents(evs) {
      const s = this.session; if (!s) return;
      const E = s.engine, my = s.myTeam;
      this.r.addEvents(evs, my);
      SO.Audio.handleEvents(evs, my, E);
      for (const e of evs) {
        switch (e[0]) {
          case 'c': {
            const prev = this._secPrev && this._secPrev[e[1]];
            if (e[2] === my) this.toast((e[3] === s.mySlot ? '' : (E.players[e[3]] ? E.players[e[3]].name + ': ' : '')) + 'Sektor ' + e[1] + ' erobert', 't' + my, 1800);
            else if (prev === my) this.toast('Sektor ' + e[1] + ' verloren!', 'warn');
            break;
          }
          case 'd': if (e[2] === my) this.toast('Fahrer ausgeschaltet – Fahrzeug verloren!', 'warn'); else this.toast('Fahrer ausgeschaltet! Jetzt mit Infanterie kapern.', 't' + my); break;
          case 'k': if (e[2] === my) this.toast('Fahrzeug gekapert!', 't' + my); else this.toast('Der Gegner hat ein Fahrzeug gekapert', 'warn'); break;
          case 'b': this.toast(e[2] ? 'Brücke repariert' : 'Brücke gesprengt!', e[2] ? '' : 'warn', 2000); break;
          case 'q': if (e[1] === my) { this.toast('Kommandozentrale wird angegriffen!', 'warn'); const b = E.buildings[e[2]]; if (b) this.r.addPing(b.cx, b.cy, my, 'Angriff!'); } break;
          case 'w': this.toast((e[1] === my ? 'Gebietssieg in ' : 'Gegner-Gebietssieg in ') + C.TERRITORY_HOLD + ' s – halte die Sektoren!', 'warn', 4000); break;
          case 'g': setTimeout(() => this.onGameOver(), 1400); break;
        }
      }
      this._secPrev = E.sectors.map(x => x ? x.team : -1);
    },
    onGameOver() {
      const s = this.session; if (!s) return;
      const E = s.engine;
      const win = E.winner === s.myTeam, draw = E.winner === -2;
      SO.Audio.play(win ? 'win' : 'lose');
      SO.Audio.stopMusic();
      const t = $('#end-title');
      t.textContent = draw ? 'Unentschieden' : win ? 'Sieg!' : 'Niederlage';
      t.className = draw ? '' : win ? 'win' : 'lose';
      $('#end-reason').textContent = (REASON[E.winReason] || '') + ' · Spielzeit ' + U.fmtTime(E.time);
      const st = E.stats[s.myTeam], so = E.stats[1 - s.myTeam];
      const rows = [['Zerstört', 'kills'], ['Verluste', 'losses'], ['Eroberungen', 'captures'], ['Gekapert', 'hijacks'], ['Fahrer ausgeschaltet', 'driverKills'], ['Brücken repariert', 'repairs'], ['Einheiten gebaut', 'built'], ['Max. Sektoren', 'maxSectors']];
      const tb = s.myTeam === 0 ? 'b' : 'r', tr = s.myTeam === 0 ? 'r' : 'b';
      $('#end-stats').innerHTML = '<tr><th></th><th class="' + tb + '">' + SO.TEAMS[s.myTeam].short + '</th><th class="' + tr + '">' + SO.TEAMS[1 - s.myTeam].short + '</th></tr>' +
        rows.map(r => '<tr><td>' + r[0] + '</td><td>' + st[r[1]] + '</td><td>' + so[r[1]] + '</td></tr>').join('');
      const btns = $('#end-btns'); btns.innerHTML = '';
      const add = (txt, cls, fn) => { const b = el('button', 'big wide ' + (cls || ''), txt); b.onclick = fn; btns.appendChild(b); };
      $('#end-stars').innerHTML = ''; $('#end-crit').innerHTML = '';
      const lv = s.cfg && s.cfg.campaign;
      if (lv) {
        const bonusOk = win && (BONUS_CHECK[lv.objectives.bonus.type] || (() => false))(st, lv.objectives.bonus);
        const timeOk = win && E.time <= lv.parTime;
        const stars = win ? 1 + (bonusOk ? 1 : 0) + (timeOk ? 1 : 0) : 0;
        $('#end-stars').innerHTML = this._starsHtml(stars);
        $('#end-crit').innerHTML = '<div>' + (win ? '✔' : '✖') + ' ' + esc(lv.objectives.primary) + '</div><div>' + (bonusOk ? '✔' : '✖') + ' ' + esc(lv.objectives.bonus.text) + '</div><div>' + (timeOk ? '✔' : '✖') + ' Bestzeit unter ' + U.fmtTime(lv.parTime) + '</div>';
        if (win) {
          const prev = this.progress.done[lv.id] || { stars: 0, best: 0 };
          this.progress.done[lv.id] = { stars: Math.max(prev.stars, stars), best: prev.best ? Math.min(prev.best, Math.round(E.time)) : Math.round(E.time) };
          this.saveProgress();
          const next = SO.getLevel(lv.id + 1);
          if (next) add('Nächste Mission: ' + next.name, 'primary', () => { $('#ov-end').classList.add('hidden'); this.session = null; this.openBriefing(next); });
          else $('#end-crit').innerHTML += '<div class="ok">Kampagne abgeschlossen – gratuliere, Kommandant!</div>';
        }
        add('Nochmal', win ? '' : 'primary', () => { $('#ov-end').classList.add('hidden'); this.startCampaign(lv); });
        add('Missionsübersicht', '', () => { $('#ov-end').classList.add('hidden'); this.session = null; this.show('solo'); });
      } else if (s.cfg && s.cfg.editorTest) {
        add('Zurück zum Editor', 'primary', () => this.backToEditor());
        add('Nochmal testen', '', () => { $('#ov-end').classList.add('hidden'); this.restart(); });
      } else if (s.kind === 'online') {
        if (this.lobby && this.lobby.isHost) add('Zurück zur Lobby', 'primary', () => SO.Net.send({ t: 'lobby' }));
        else add('Warte auf den Host …', '', () => {});
        add('Spiel verlassen', 'danger', () => this.quitGame());
      } else {
        add('Revanche', 'primary', () => { $('#ov-end').classList.add('hidden'); this.restart(); });
        add('Hauptmenü', '', () => this.quitGame());
      }
      $('#ov-end').classList.remove('hidden');
    },

    /* ======================= Steuerung & Befehle ======================= */
    _bindControls() {
      const h = this.ctl.h;
      h.onTap = (x, y, m) => this.onTap(x, y, m);
      h.onContext = (x, y, m) => this.contextCommand(x, y, m);
      h.onBox = (b, m) => this.boxSelect(b, m);
      h.onLasso = (p, m) => this.lassoSelect(p, m);
      h.onPing = (x, y) => this.doPing(x, y);
      h.onKey = e => this.onKey(e);
      h.onHover = (x, y) => this._hover(x, y);
      h.onPaintStart = (x, y) => this.editor.paintStart(x, y);
      h.onPaintMove = (x, y) => this.editor.paintMove(x, y);
      h.onPaintEnd = () => this.editor.paintEnd();
    },
    _myUnits() { const s = this.session; return s ? s.engine.units.filter(u => u.owner === s.mySlot && !u.dead && !u.boarded) : []; },
    _selUnits() { const s = this.session; if (!s) return []; const out = []; for (const id of this.sel) { const u = s.engine.unitById.get(id); if (u && u.owner === s.mySlot) out.push(u); } return out; },
    _cleanSel() {
      const s = this.session; if (!s) return;
      for (const id of [...this.sel]) { const u = s.engine.unitById.get(id); if (!u || u.owner !== s.mySlot || u.dead || u.boarded) this.sel.delete(id); }
      if (this.selB !== null) { const b = s.engine.buildings[this.selB]; if (!b || (b.kind === 'turret' && !b.alive)) this.selB = null; }
    },
    _pick(x, y, touch, filter) {
      const s = this.session; if (!s) return null;
      const r = (touch ? 22 : 10) / this.r.cam.zoom;
      let best = null, bd = 1e9;
      for (const u of s.engine.near(x, y, r + 1)) {
        if (u.dead || u.boarded) continue;
        if (u.cloaked && u.team !== s.myTeam && !(u.det & (1 << s.myTeam))) continue;
        if (filter && !filter(u)) continue;
        const d = Math.hypot(u.x - x, u.y - (u.z || 0) * 0.8 - y) - u.def.radius;
        if (d < r && d < bd) { bd = d; best = u; }
      }
      return best;
    },
    onTap(x, y, m) {
      const s = this.session; if (!s) return;
      const E = s.engine;
      if (this.pending) {
        const p = this.pending; this._setPending(null);
        if (p === 'ping') return this.doPing(x, y);
        if (p === 'rally' && this.selB !== null) { s.send({ t: 'rally', b: this.selB, x, y }); this.r.addMarker(x, y, 'special'); SO.Audio.play('order'); return; }
        if (p === 'demolish') {
          const ids = this._selUnits().map(u => u.id);
          const br = E.bridgeAt(x, y), ba = E.barrierAtXY(x, y);
          if (br && br.state === 1) { s.send({ t: 'attack', ids, ref: { k: 'br', id: br.id } }); this.r.addMarker(x, y, 'attack'); SO.Audio.play('attackOrder'); }
          else if (ba) { s.send({ t: 'attack', ids, ref: { k: 'ba', id: ba.id } }); this.r.addMarker(x, y, 'attack'); SO.Audio.play('attackOrder'); }
          else { SO.Audio.play('error'); this.toast('Tippe auf eine intakte Brücke oder Barriere.', 'warn'); }
          return;
        }
      }
      const own = this._pick(x, y, m.touch, u => u.owner === s.mySlot);
      if (own) {
        if (m.double) {
          const v = this.r.view;
          this.sel.clear();
          for (const u of this._myUnits()) if (u.type === own.type && u.x >= v.x0 && u.x <= v.x1 && u.y >= v.y0 && u.y <= v.y1) this.sel.add(u.id);
        } else if (m.shift || m.ctrl) { if (this.sel.has(own.id)) this.sel.delete(own.id); else this.sel.add(own.id); }
        else if (m.touch && this.sel.size && !this.sel.has(own.id) && own.def.capacity && this._selUnits().some(u => u.def.cls === 'inf')) { return this.contextCommand(x, y, m); }
        else { this.sel.clear(); this.sel.add(own.id); }
        this.selB = null; this.info = null;
        SO.Audio.play('select');
        this._updatePanels(true);
        return;
      }
      const b = E.buildingAt(x, y);
      if (m.touch && this.sel.size) return this.contextCommand(x, y, m);
      if (b && b.prod && b.alive) {
        this.sel.clear(); this.selB = b.id; this.info = null;
        SO.Audio.play('select'); this._updatePanels(true);
        return;
      }
      if (!m.touch && this.sel.size && !m.shift) { this.sel.clear(); }
      const other = this._pick(x, y, m.touch);
      this.selB = null;
      this.info = other ? { k: 'u', id: other.id } : b ? { k: 'b', id: b.id } : null;
      this._updatePanels(true);
    },
    contextCommand(x, y, m) {
      const s = this.session; if (!s) return;
      const E = s.engine, my = s.myTeam;
      const units = this._selUnits();
      if (!units.length) {
        if (this.selB !== null) { s.send({ t: 'rally', b: this.selB, x, y }); this.r.addMarker(x, y, 'special'); SO.Audio.play('order'); }
        return;
      }
      const ids = units.map(u => u.id);
      const hasInf = units.some(u => u.def.cls === 'inf');
      const pio = units.some(u => u.type === 'pioneer');
      const tu = this._pick(x, y, m && m.touch);
      const atk = ref => { s.send({ t: 'attack', ids, ref }); this.r.addMarker(x, y, 'attack'); SO.Audio.play('attackOrder'); };
      if (tu) {
        if (tu.team >= 0 && tu.team !== my) return atk({ k: 'u', id: tu.id });
        if (tu.team < 0 && hasInf) { s.send({ t: 'enter', ids, target: tu.id }); this.r.addMarker(tu.x, tu.y, 'special'); SO.Audio.play('order'); return; }
        if (tu.team === my && tu.def.capacity && hasInf && !this.sel.has(tu.id)) { s.send({ t: 'enter', ids, target: tu.id }); this.r.addMarker(tu.x, tu.y, 'special'); SO.Audio.play('order'); return; }
      }
      const b = E.buildingAt(x, y);
      if (b) {
        if (b.kind === 'turret' && !b.alive && pio) { s.send({ t: 'repairT', ids, target: b.id }); this.r.addMarker(x, y, 'special'); SO.Audio.play('order'); this.toast('Pionier reaktiviert den Turm …'); return; }
        if ((b.kind === 'hq' || b.kind === 'turret') && b.alive && b.team >= 0 && b.team !== my) return atk({ k: 'b', id: b.id });
      }
      const ba = E.barrierAtXY(x, y);
      if (ba) return atk({ k: 'ba', id: ba.id });
      const br = E.bridgeAt(x, y);
      if (br && br.state === 0) {
        if (pio) { s.send({ t: 'repair', ids, bridge: br.id }); this.r.addMarker(x, y, 'special'); SO.Audio.play('order'); this.toast('Pionier repariert die Brücke …'); return; }
        if (!units.some(u => u.def.nav === 'hover' || u.def.jump)) this.toast('Gesprengte Brücke – ein Tech-Pionier kann sie reparieren.', 'warn');
      }
      s.send({ t: 'move', ids, x, y });
      this.r.addMarker(x, y, 'move');
      SO.Audio.play('order');
    },
    boxSelect(b, m) {
      const s = this.session; if (!s) return;
      if (!m.shift) this.sel.clear();
      for (const u of this._myUnits()) {
        const [sx, sy] = this.r.worldToScreen(u.x, u.y);
        if (sx >= b.x0 && sx <= b.x1 && sy >= b.y0 && sy <= b.y1) this.sel.add(u.id);
      }
      this.selB = null; this.info = null;
      if (this.sel.size) SO.Audio.play('select');
      this._updatePanels(true);
    },
    lassoSelect(poly, m) {
      const s = this.session; if (!s) return;
      const pre = this.sel.size;
      const hits = this._myUnits().filter(u => SO.pointInPoly(u.x, u.y, poly));
      if (!hits.length) {
        // Lasso ohne Treffer: als Kamera-Geste ignorieren
        return;
      }
      if (!m.shift) this.sel.clear();
      hits.forEach(u => this.sel.add(u.id));
      this.selB = null; this.info = null;
      if (this.sel.size !== pre || hits.length) SO.Audio.play('select');
      this._updatePanels(true);
    },
    doPing(x, y) {
      const s = this.session; if (!s) return;
      this.r.addPing(x, y, s.myTeam, '');
      SO.Audio.play('ping');
      if (s.kind === 'online') SO.Net.send({ t: 'ping', x, y });
    },
    selectAll() {
      this.sel.clear();
      for (const u of this._myUnits()) if (u.def.weapon && u.type !== 'pioneer') this.sel.add(u.id);
      if (!this.sel.size) for (const u of this._myUnits()) this.sel.add(u.id);
      this.selB = null; this.info = null;
      SO.Audio.play('select'); this._updatePanels(true);
    },
    nextFactory() {
      const s = this.session; if (!s) return;
      const fs = s.engine.buildings.filter(b => b.prod && b.alive && b.ctrl === s.mySlot);
      if (!fs.length) { this.toast('Du hast keine Fabriken.', 'warn'); return; }
      const i = fs.findIndex(b => b.id === this.selB);
      const b = fs[(i + 1) % fs.length];
      this.sel.clear(); this.selB = b.id; this.info = null;
      this.r.centerOn(b.cx, b.cy + 1.5);
      SO.Audio.play('select'); this._updatePanels(true);
    },
    _setPending(p) {
      this.pending = p;
      $('#q-ping').classList.toggle('on', p === 'ping');
      $$('[data-act="demolish"]').forEach(b => b.classList.toggle('on', p === 'demolish'));
      $$('[data-act="rally"]').forEach(b => b.classList.toggle('on', p === 'rally'));
      if (p === 'ping') this.toast('Tippe auf die Karte für einen Team-Ping');
      if (p === 'demolish') this.toast('Tippe auf eine Brücke oder Barriere zum Sprengen', 'warn');
      if (p === 'rally') this.toast('Tippe auf die Karte für den Sammelpunkt');
    },
    onKey(e) {
      const s = this.session;
      if (this.screen === 'editor') return this.editor.onKey(e);
      if (!s) return false;
      const k = e.code;
      if (k === 'Escape') { if (this.pending) { this._setPending(null); return true; } if (this.sel.size || this.selB !== null) { this.sel.clear(); this.selB = null; this.info = null; this._updatePanels(true); return true; } if ($('#ov-pause').classList.contains('hidden')) this.pause(); else this.resume(); return true; }
      if (/^Digit[1-9]$/.test(k)) {
        const d = k.slice(5);
        if (e.ctrlKey || e.metaKey) { this.groups[d] = [...this.sel]; this.toast('Gruppe ' + d + ' gespeichert'); return true; }
        const g = this.groups[d];
        if (g && g.length) {
          const now = performance.now();
          this.sel = new Set(g.filter(id => s.engine.unitById.has(id)));
          if (this._lastGroup === d && now - this._lastGroupT < 350) { const us = this._selUnits(); if (us.length) this.r.centerOn(us.reduce((a, u) => a + u.x, 0) / us.length, us.reduce((a, u) => a + u.y, 0) / us.length); }
          this._lastGroup = d; this._lastGroupT = now;
          this.selB = null; this._updatePanels(true);
        }
        return true;
      }
      switch (k) {
        case 'KeyQ': this.selectAll(); return true;
        case 'KeyF': case 'Tab': this.nextFactory(); return true;
        case 'KeyX': if (this.sel.size) { s.send({ t: 'stop', ids: [...this.sel] }); SO.Audio.play('order'); } return true;
        case 'KeyE': if (this.sel.size) s.send({ t: 'unload', ids: [...this.sel] }); return true;
        case 'KeyB': if (this.sel.size) this._setPending(this.pending === 'demolish' ? null : 'demolish'); return true;
        case 'KeyR': if (this.selB !== null) this._setPending('rally'); return true;
        case 'KeyG': { if (this.ctl.mouse.inside) { const [wx, wy] = this.r.screenToWorld(this.ctl.mouse.x, this.ctl.mouse.y); this.doPing(wx, wy); } else this._setPending('ping'); return true; }
        case 'KeyM': $('#h-mute').textContent = SO.Audio.toggleMute() ? '🔇' : '🔊'; return true;
        case 'KeyH': { const hq = s.engine.buildings.find(b => b.kind === 'hq' && b.team === s.myTeam && b.alive); if (hq) this.r.centerOn(hq.cx, hq.cy); return true; }
        case 'Space': { const us = this._selUnits(); if (us.length) this.r.centerOn(us[0].x, us[0].y); else if (this.selB !== null) { const b = s.engine.buildings[this.selB]; this.r.centerOn(b.cx, b.cy); } return true; }
      }
      return false;
    },
    _hover(x, y) {
      if (this.screen === 'editor') { this.editor.hover = [x, y]; this.cv.style.cursor = 'crosshair'; return; }
      const s = this.session; if (!s) { this.cv.style.cursor = ''; return; }
      if (this._hoverT && performance.now() - this._hoverT < 60) return;
      this._hoverT = performance.now();
      let cur = 'default';
      if (this.sel.size) {
        const tu = this._pick(x, y, false);
        const b = s.engine.buildingAt(x, y);
        if ((tu && tu.team >= 0 && tu.team !== s.myTeam) || (b && b.alive && b.team >= 0 && b.team !== s.myTeam && b.def.hp) || s.engine.barrierAtXY(x, y)) cur = 'crosshair';
        else if (tu && tu.team < 0) cur = 'alias';
        else cur = 'pointer';
      }
      if (this.pending) cur = 'cell';
      this.cv.style.cursor = cur;
    },

    /* =============================== HUD =============================== */
    _sizeMinimap() {
      const mm = this.mm = $('#minimap');
      const r = mm.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      mm.width = Math.max(60, Math.round(r.width * dpr)); mm.height = Math.max(45, Math.round(r.height * dpr));
    },
    _bindHud() {
      $('#h-pause').onclick = () => this.pause();
      $('#h-mute').onclick = () => { $('#h-mute').textContent = SO.Audio.toggleMute() ? '🔇' : '🔊'; };
      $('#q-all').onclick = () => this.selectAll();
      $('#q-fac').onclick = () => this.nextFactory();
      $('#q-ping').onclick = () => this._setPending(this.pending === 'ping' ? null : 'ping');
      $('#q-map').onclick = () => { this.mm.classList.toggle('hidden'); };
      $('#q-sel').onclick = () => {
        this.ctl.touchSel = this.ctl.touchSel === 'lasso' ? 'pan' : 'lasso';
        const pan = this.ctl.touchSel === 'pan';
        $('#q-sel').innerHTML = pan ? '<b>✋</b><span>Kamera</span>' : '<b>⬚</b><span>Lasso</span>';
        this.toast(pan ? '1 Finger verschiebt jetzt die Kamera' : '1 Finger zieht jetzt ein Auswahl-Lasso');
      };
      $('#q-radio').onclick = () => {
        const r = $('#radio');
        r.innerHTML = SO.RADIO.map((t, i) => '<button data-i="' + i + '">' + esc(t) + '</button>').join('');
        r.classList.toggle('hidden');
        r.querySelectorAll('button').forEach(b => b.onclick = () => { SO.Net.send({ t: 'radio', i: +b.dataset.i }); r.classList.add('hidden'); });
      };
      const mm = $('#minimap');
      const jump = e => { const b = mm.getBoundingClientRect(); const sx = (e.clientX - b.left) / b.width * mm.width, sy = (e.clientY - b.top) / b.height * mm.height; const [wx, wy] = this.r.minimapToWorld(sx, sy); this.r.centerOn(wx, wy); };
      mm.addEventListener('pointerdown', e => { e.preventDefault(); mm.setPointerCapture(e.pointerId); this._mmDrag = true; jump(e); });
      mm.addEventListener('pointermove', e => { if (this._mmDrag) jump(e); });
      mm.addEventListener('pointerup', () => { this._mmDrag = false; });
      mm.addEventListener('contextmenu', e => e.preventDefault());
    },
    _updateTop() {
      const s = this.session, E = s.engine;
      const total = Math.max(1, E.sectorList.length);
      const sb = E.teamSectors[0], sr = E.teamSectors[1];
      $('#h-sb').textContent = sb; $('#h-sr').textContent = sr;
      $('#h-bb').style.width = (sb / total * 100) + '%'; $('#h-br').style.width = (sr / total * 100) + '%';
      const lim = E.rules.timeLimit;
      $('#h-time').textContent = lim ? '⏱ ' + U.fmtTime(lim - E.time) : U.fmtTime(E.time);
      const sp = E.teamSpeed[s.myTeam] || 1;
      const pct = Math.round(sp * 100);
      const pe = $('#h-prod');
      pe.textContent = 'Fabrik-Tempo ' + pct + ' %';
      pe.style.color = pct >= 100 ? '' : '#ffd9a0';
      const ban = $('#h-banner');
      let txt = '';
      for (const t of [0, 1]) if (E.territoryHold[t] > 0) txt = 'Gebietssieg für ' + SO.TEAMS[t].short + ' in ' + Math.ceil(C.TERRITORY_HOLD - E.territoryHold[t]) + ' s';
      if (!txt && lim && lim - E.time < 60 && E.winner === -1) txt = 'Zeitlimit: noch ' + Math.ceil(lim - E.time) + ' s – mehr Sektoren gewinnt!';
      ban.textContent = txt; ban.classList.toggle('hidden', !txt);
    },
    _updatePanels(force) {
      const s = this.session; if (!s) return;
      const sp = $('#sel-panel'), fp = $('#fac-panel');
      if (this.selB !== null) {
        sp.classList.add('hidden'); fp.classList.remove('hidden');
        this._buildFac(force);
        return;
      }
      fp.classList.add('hidden'); this._facSig = null;
      const units = this._selUnits();
      if (!units.length && !this.info) { sp.classList.add('hidden'); this._selSig = null; return; }
      sp.classList.remove('hidden');
      const sig = units.length ? units.map(u => u.id + ':' + Math.round(u.hp / u.maxHp * 10) + ':' + u.cargoN).join(',') : 'i' + JSON.stringify(this.info) + (this.info ? this._infoHp() : '');
      if (!force && sig === this._selSig) return;
      this._selSig = sig;
      if (!units.length) return this._buildInfo();
      const groups = {};
      for (const u of units) { const g = groups[u.type] = groups[u.type] || { n: 0, hp: 0, mhp: 0 }; g.n++; g.hp += u.hp; g.mhp += u.maxHp; }
      const row = el('div', 'sp-row');
      for (const k of Object.keys(groups)) {
        const g = groups[k];
        const b = el('button', 'ucard');
        b.title = SO.UNITS[k].name;
        b.appendChild(this.r.unitIcon(k, s.myTeam, 40));
        b.appendChild(el('span', 'n', g.n > 1 ? '×' + g.n : ''));
        const hb = el('div', 'hb'); const hi = el('i'); hi.style.width = (g.hp / g.mhp * 100) + '%'; hi.style.background = g.hp / g.mhp > 0.6 ? '#5fe37a' : g.hp / g.mhp > 0.3 ? '#ffd24a' : '#ff5a5a'; hb.appendChild(hi); b.appendChild(hb);
        b.onclick = () => { this.sel = new Set(units.filter(u => u.type === k).map(u => u.id)); this._updatePanels(true); };
        row.appendChild(b);
      }
      const one = units.length === 1 ? units[0] : null;
      const info = el('div', 'sp-info', one ? '<b>' + esc(one.def.name) + '</b>' + Math.ceil(one.hp) + ' / ' + one.maxHp + ' HP' + (one.cargo && one.cargoN ? ' · ' + one.cargoN + ' an Bord' : '') + (one.def.jump ? ' · Sprung ' + (one.jumpCd > 0 ? Math.ceil(one.jumpCd) + ' s' : 'bereit') : '')
        : '<b>' + units.length + ' Einheiten</b>' + Object.keys(groups).length + ' Typen');
      row.appendChild(info);
      const acts = el('div', 'sp-acts');
      const act = (txt, key, fn) => { const b = el('button', '', txt); b.dataset.act = key; b.onclick = fn; acts.appendChild(b); return b; };
      act('■ Stopp', 'stop', () => { s.send({ t: 'stop', ids: units.map(u => u.id) }); SO.Audio.play('order'); });
      if (units.some(u => u.cargoN > 0)) act('⇩ Aussteigen', 'unload', () => { s.send({ t: 'unload', ids: units.map(u => u.id) }); SO.Audio.play('order'); });
      if (units.some(u => u.def.weapon && SO.MULT[u.def.weapon.type].bridge > 0.3)) { const b = act('✹ Sprengen', 'demolish', () => this._setPending(this.pending === 'demolish' ? null : 'demolish')); b.classList.toggle('on', this.pending === 'demolish'); }
      act('✕', 'close', () => { this.sel.clear(); this._updatePanels(true); });
      row.appendChild(acts);
      sp.innerHTML = ''; sp.appendChild(row);
    },
    _infoHp() { const t = this._infoTarget(); return t ? Math.round(t.hp) : ''; },
    _infoTarget() {
      const s = this.session; if (!s || !this.info) return null;
      return this.info.k === 'u' ? s.engine.unitById.get(this.info.id) : s.engine.buildings[this.info.id];
    },
    _buildInfo() {
      const s = this.session, t = this._infoTarget(), sp = $('#sel-panel');
      if (!t) { this.info = null; sp.classList.add('hidden'); return; }
      const team = t.team;
      const owner = team < 0 ? (this.info.k === 'u' ? 'Leeres Fahrzeug – mit Infanterie kapern' : 'Neutral') : SO.TEAMS[team].name;
      const name = this.info.k === 'u' ? t.def.name : t.def.name;
      const hp = t.def.hp ? Math.ceil(t.hp) + ' / ' + (t.maxHp || t.def.hp) + ' HP' : 'unzerstörbar';
      const row = el('div', 'sp-row');
      if (this.info.k === 'u') row.appendChild(this.r.unitIcon(t.type, t.crew === false ? -1 : team, 40));
      row.appendChild(el('div', 'sp-info', '<b>' + esc(name) + '</b>' + esc(owner) + ' · ' + hp + '<br><span class="muted">' + esc(t.def.desc || '') + '</span>'));
      const x = el('button', 'x', '✕'); x.onclick = () => { this.info = null; this._updatePanels(true); };
      row.appendChild(x);
      sp.innerHTML = ''; sp.appendChild(row);
    },
    _buildFac(force) {
      const s = this.session, E = s.engine, b = E.buildings[this.selB], fp = $('#fac-panel');
      if (!b) { this.selB = null; return; }
      const mine = b.ctrl === s.mySlot && b.team === s.myTeam;
      const sig = b.id + ':' + b.team + ':' + b.ctrl + ':' + (b.prod ? b.prod.type : '') + ':' + Math.round((E.teamSpeed[b.team] || 0) * 20);
      if (!force && sig === this._facSig) return this._updateFacBar();
      this._facSig = sig;
      const sec = E.sectors[b.sector];
      const owner = b.team < 0 ? 'Neutral – erobere die Flagge im Sektor' : mine ? 'Deine Fabrik' : b.team === s.myTeam ? 'Fabrik von ' + (E.players[b.ctrl] ? E.players[b.ctrl].name : 'Teamkamerad') : SO.TEAMS[b.team].name;
      fp.innerHTML = '';
      const head = el('div', 'fp-head');
      head.appendChild(el('div', 't', '<b>' + esc(b.def.name) + '</b><div>' + esc(owner) + (sec ? ' · Sektor ' + sec.id : '') + '</div>'));
      if (mine) { const rb = el('button', '', '⚑ Sammelpunkt'); rb.dataset.act = 'rally'; rb.onclick = () => this._setPending('rally'); head.appendChild(rb); }
      const x = el('button', 'x', '✕'); x.onclick = () => { this.selB = null; this._updatePanels(true); };
      head.appendChild(x);
      fp.appendChild(head);
      const info = el('div', 'muted small'); info.id = 'fp-info'; fp.appendChild(info);
      const bar = el('div', 'fp-bar'); bar.id = 'fp-bar'; bar.appendChild(el('i')); fp.appendChild(bar);
      if (mine && b.prod) {
        const grid = el('div', 'fp-grid');
        const pi = E.prodInfo(b);
        for (const k of b.def.produces) {
          const d = SO.UNITS[k];
          const btn = el('button', 'pbtn' + (b.prod.type === k ? ' on' : ''));
          btn.title = d.desc;
          btn.appendChild(this.r.unitIcon(k, s.myTeam, 40));
          btn.appendChild(el('span', '', esc(d.name)));
          const secs = pi && pi.rate > 0 ? d.build / pi.rate / E.speed : d.build;
          btn.appendChild(el('small', '', Math.round(secs) + ' s'));
          btn.onclick = () => { s.send({ t: 'produce', b: b.id, u: k }); SO.Audio.play('click'); if (s.kind === 'solo') this._updatePanels(true); else { grid.querySelectorAll('.pbtn').forEach(x2 => x2.classList.remove('on')); btn.classList.add('on'); } };
          grid.appendChild(btn);
        }
        fp.appendChild(grid);
      }
      this._updateFacBar();
    },
    _updateFacBar() {
      const s = this.session; if (!s || this.selB === null) return;
      const E = s.engine, b = E.buildings[this.selB];
      const bar = document.getElementById('fp-bar'), info = document.getElementById('fp-info');
      if (!b || !bar) return;
      const pi = E.prodInfo(b);
      if (!pi || b.team < 0) { bar.style.display = 'none'; if (info) info.textContent = b.def.desc; return; }
      bar.style.display = '';
      bar.firstChild.style.width = (pi.frac * 100) + '%';
      bar.classList.toggle('blocked', pi.blocked);
      const pl = E.players[b.ctrl];
      if (info) info.textContent = pi.blocked ? 'Einheitenlimit erreicht (' + (pl ? pl.cap : '') + ')' : SO.UNITS[pi.type].name + ' · noch ' + Math.ceil(pi.left) + ' s · Tempo ×' + pi.rate.toFixed(2).replace('.', ',');
    },

    /* ============================ Online-Lobby ============================ */
    _bindNet() {
      const N = SO.Net;
      N.on('state', m => {
        if (m.state === 'closed' && this.session && this.session.kind === 'online') this.toast('Verbindung unterbrochen – verbinde neu …', 'warn', 2500);
        if (m.state === 'unavailable') this._onStatus('Online-Modus braucht den Server.', true);
      });
      N.on('room', m => {
        this.lobby = m;
        N.rememberRoom(m.code);
        if (m.state === 'lobby') {
          if (this.session && this.session.kind === 'online') { this.session = null; $('#ov-end').classList.add('hidden'); }
          if (!this.session && this.screen !== 'lobby') this.show('lobby');
        }
        if (!this.session) this._renderLobby();
      });
      N.on('mapData', m => { this.lobbyMap = m.map; this.lobbyMapSrc = m.src || ''; this._renderLobbyMap(); });
      N.on('start', m => { this.closeModal(); this.startOnline(m); });
      N.on('snap', m => { if (this.session && this.session.kind === 'online') this.session.ng.push(m); });
      N.on('ping', m => { if (!this.session || m.slot === this.session.mySlot) return; this.r.addPing(m.x, m.y, m.team, m.name); SO.Audio.play('ping'); });
      N.on('radio', m => { if (!this.session) return; this.toast(m.name + ': ' + (SO.RADIO[m.i] || ''), 't' + m.team, 3000); SO.Audio.play('ping'); });
      N.on('status', m => this.toast(m.msg, m.warn ? 'warn' : '', 3200));
      N.on('error', m => { if (this.screen === 'online') this._onStatus(m.msg, true); else this.toast(m.msg, 'warn'); SO.Audio.play('error'); });
      N.on('left', () => { this.lobby = null; N.rememberRoom(null); if (!this.session) this.show('online'); });
    },
    _renderLobby() {
      const L = this.lobby; if (!L) return;
      $('#lb-code').textContent = L.code;
      const host = L.isHost;
      $$('#lb-mode button').forEach(b => { b.classList.toggle('on', b.dataset.mode === L.mode); b.disabled = !host; });
      const box = $('#lb-slots'); box.innerHTML = '';
      for (const sl of L.slots) {
        const d = el('div', 'slot t' + sl.team + (sl.me ? ' me' : ''));
        let nm;
        if (sl.kind === 'human') nm = '<span class="dot' + (sl.conn ? '' : ' off') + '"></span> ' + esc(sl.name) + (sl.host ? ' 👑' : '') + '<small>' + (sl.me ? 'Du' : sl.conn ? 'verbunden' : 'Verbindung unterbrochen …') + '</small>';
        else if (sl.kind === 'bot') nm = '🤖 KI-Bot<small>' + SO.DIFFICULTIES[sl.diff].name + '</small>';
        else nm = '<span class="muted">Freier Platz</span><small>' + SO.TEAMS[sl.team].short + '</small>';
        d.appendChild(el('div', 'nm', nm));
        if (sl.kind === 'open') {
          const mv = el('button', '', 'Hierher'); mv.onclick = () => SO.Net.send({ t: 'slot', slot: sl.i }); d.appendChild(mv);
          if (host) { const add = el('button', '', '+ KI'); add.onclick = () => SO.Net.send({ t: 'bot', slot: sl.i, diff: 'taktiker' }); d.appendChild(add); }
        } else if (sl.kind === 'bot' && host) {
          const sel = el('select'); sel.innerHTML = Object.keys(SO.DIFFICULTIES).map(k => '<option value="' + k + '"' + (k === sl.diff ? ' selected' : '') + '>' + SO.DIFFICULTIES[k].name + '</option>').join('');
          sel.onchange = () => SO.Net.send({ t: 'bot', slot: sl.i, diff: sel.value });
          d.appendChild(sel);
          const rm = el('button', '', '✕'); rm.onclick = () => SO.Net.send({ t: 'bot', slot: sl.i, diff: null }); d.appendChild(rm);
        }
        box.appendChild(d);
      }
      // Kartenwahl
      const ms = $('#lb-map');
      const maps = this.allMaps(true);
      const cur = L.mapSrc;
      ms.innerHTML = '<optgroup label="Standardkarten">' + maps.filter(m => !m.custom).map(m => '<option value="std:' + m.id + '">' + esc(m.name) + ' (' + m.size + ')</option>').join('') + '</optgroup>' +
        (maps.some(m => m.custom) ? '<optgroup label="Eigene Karten">' + maps.filter(m => m.custom).map(m => '<option value="custom:' + m.id + '">' + esc(m.name) + '</option>').join('') + '</optgroup>' : '');
      if (!host) ms.innerHTML = '<option>' + esc(L.mapName || '—') + '</option>';
      else if (cur && ms.querySelector('option[value="' + cur + '"]')) ms.value = cur;
      else if (cur && cur.indexOf('custom:') === 0) { ms.insertAdjacentHTML('beforeend', '<option value="' + esc(cur) + '">' + esc(L.mapName) + '</option>'); ms.value = cur; }
      ms.disabled = !host;
      const r = L.rules;
      $('#lb-hqflag').value = r.hqFlag ? '1' : '0'; $('#lb-territory').value = String(r.territory); $('#lb-time').value = String(r.timeLimit); $('#lb-speed').value = r.speed;
      ['lb-hqflag', 'lb-territory', 'lb-time', 'lb-speed'].forEach(id => { $('#' + id).disabled = !host; });
      const st = $('#lb-start');
      st.classList.toggle('hidden', !host);
      const teams = [0, 1].map(t => L.slots.some(x => x.team === t && x.kind !== 'open'));
      st.disabled = !(teams[0] && teams[1]);
      $('#lb-status').textContent = host ? (teams[0] && teams[1] ? 'Bereit – du bist der Host.' : 'Fülle freie Plätze mit Mitspielern oder KI-Bots.') : 'Warte, bis der Host die Schlacht startet …';
      this._renderLobbyMap();
    },
    _renderLobbyMap() {
      const L = this.lobby;
      const cv = $('#lb-thumb');
      if (!this.lobbyMap) { cv.width = 1; cv.height = 1; return; }
      const th = SO.Renderer.mapThumb(this.lobbyMap, 220);
      cv.width = th.width; cv.height = th.height; cv.getContext('2d').drawImage(th, 0, 0);
      const p = SO.parseMap(this.lobbyMap);
      $('#lb-mapinfo').textContent = (L ? L.mapName : p.name) + ' · ' + p.w + '×' + p.h + ' · ' + SO.BIOMES[p.biome].name;
    },
    _lobbyPickMap(val) {
      if (!val) return;
      if (val.indexOf('std:') === 0) SO.Net.send({ t: 'map', src: val });
      else {
        const id = val.slice(7);
        const m = this.customMaps().find(x => x.id === id);
        if (m) SO.Net.send({ t: 'map', src: val, map: m.data, name: m.name });
      }
    },
    _inviteUrl() { return location.origin + location.pathname + '?room=' + (this.lobby ? this.lobby.code : ''); },
    _copyInvite() {
      const url = this._inviteUrl();
      const done = () => this.toast('Einladungslink kopiert!');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => this._showText('Einladungslink', url));
      else this._showText('Einladungslink', url);
    },
    _shareInvite() {
      const url = this._inviteUrl();
      const text = 'SECTOR OVERRIDE – komm in meinen Raum ' + (this.lobby ? this.lobby.code : '') + '!';
      if (navigator.share) navigator.share({ title: 'SECTOR OVERRIDE', text, url }).catch(() => {});
      else window.open('https://wa.me/?text=' + encodeURIComponent(text + ' ' + url), '_blank');
    },
    _showText(title, text) {
      this.modal('<h3>' + esc(title) + '</h3><textarea readonly id="tx">' + esc(text) + '</textarea><button class="wide" id="tx-c">Schließen</button>', b => {
        const ta = b.querySelector('#tx'); ta.focus(); ta.select();
        b.querySelector('#tx-c').onclick = () => this.closeModal();
      });
    },

    /* ======================= Einstellungen & Hilfe ======================= */
    _buildSettings() {
      $('#st-name').value = this.settings.name || '';
      $('#st-music').checked = SO.Audio.enabled.music;
      $('#st-sfx').checked = SO.Audio.enabled.sfx;
      $('#st-edge').checked = !!this.settings.edge;
      $('#st-hq').checked = !!this.settings.hq;
      $('#st-unlock').checked = !!this.settings.unlockAll;
    },
    _controlsHelp() {
      return '<table><tr><th>PC</th><th>Handy</th></tr>' +
        '<tr><td>Linksklick / Rahmen ziehen: auswählen</td><td>Einheit antippen / mit 1 Finger Lasso ziehen</td></tr>' +
        '<tr><td>Rechtsklick: bewegen, angreifen, einsteigen, kapern, reparieren</td><td>Mit Auswahl auf Ziel tippen</td></tr>' +
        '<tr><td>Mausrad: Zoom · WASD/Pfeile/Bildschirmrand: Kamera · Rechts-Ziehen: Kamera</td><td>2 Finger: Zoom & Kamera · Knopf „Lasso/Kamera“ schaltet 1 Finger um</td></tr>' +
        '<tr><td>Mittelklick / Alt+Klick / <kbd>G</kbd>: Team-Ping</td><td>Lange drücken oder Knopf „Ping“</td></tr>' +
        '<tr><td><kbd>Q</kbd> alle Einheiten · <kbd>F</kbd> nächste Fabrik · <kbd>X</kbd> Stopp · <kbd>E</kbd> aussteigen · <kbd>B</kbd> sprengen · <kbd>R</kbd> Sammelpunkt · <kbd>H</kbd> Basis · <kbd>Strg</kbd>+<kbd>1-9</kbd> Gruppe · <kbd>M</kbd> Ton · <kbd>Esc</kbd> Menü</td><td>Doppeltipp auf Einheit: alle dieses Typs · Fabrik antippen: Produktion wählen</td></tr></table>';
    },
    _buildHelp() {
      const box = $('#help-body');
      if (box.dataset.built) return;
      box.dataset.built = '1';
      let h = '<h3>Das Prinzip</h3><p>Kein Rohstoffabbau, kein Basisbau – <b>nur Territorium und Tempo zählen</b>. Berührt eine deiner Einheiten die Flagge eines Sektors, gehört dir sofort der ganze Sektor samt Fabriken und Türmen. Je mehr Sektoren du hältst, desto schneller produzieren <b>alle</b> deine Fabriken (bis 2,5×). Fabriken bauen die gewählte Einheit endlos weiter.</p>' +
        '<p><b>Sieg:</b> Zerstöre die feindliche Kommandozentrale. Optional (Gefecht/Lobby): Basis-Flagge berühren, Gebietssieg (75 %/100 % für 20 s halten) oder Zeitlimit.</p>' +
        '<p><b>Fahrer & Kapern:</b> Marksmen schießen Fahrer aus Fahrzeugen – das leere Fahrzeug (Schild „LEER“) kann jede Infanterie übernehmen. <b>Brücken</b> werden von Titan, Raketen & Railgun gesprengt und von Tech-Pionieren repariert. Neutrale Geschütztürme sind inaktiv, bis jemand ihren Sektor erobert.</p>';
      h += '<h3>Steuerung</h3>' + this._controlsHelp();
      h += '<h3>Einheiten</h3><table><tr><th>Einheit</th><th>HP</th><th>Waffe</th><th>Bauzeit</th><th>Beschreibung</th></tr>';
      for (const k of SO.UNIT_KEYS) {
        const d = SO.UNITS[k];
        h += '<tr><td><div class="ucell"><span data-icon="' + k + '"></span>' + esc(d.name) + '</div></td><td>' + d.hp + '</td><td>' + SO.WEAPON_NAMES[d.weapon.type] + ' ' + d.weapon.dmg + ' · ' + d.weapon.range + ' R</td><td>' + d.build + ' s</td><td>' + esc(d.desc) + '</td></tr>';
      }
      h += '</table><h3>Konter-Tabelle (Schadensfaktor)</h3><table><tr><th>Waffe</th><th>Infanterie</th><th>Leicht</th><th>Schwer</th><th>Gebäude</th><th>Brücke</th></tr>';
      for (const w of ['bullet', 'sniper', 'rocket', 'cannon', 'rail']) { const m = SO.MULT[w]; h += '<tr><td>' + SO.WEAPON_NAMES[w] + '</td><td>' + m.inf + '</td><td>' + m.light + '</td><td>' + m.heavy + '</td><td>' + m.building + '</td><td>' + m.bridge + '</td></tr>'; }
      h += '</table><h3>Gebäude</h3><ul>';
      for (const k of Object.keys(SO.BUILDINGS)) { const b = SO.BUILDINGS[k]; h += '<li><b>' + esc(b.name) + ':</b> ' + esc(b.desc) + (b.produces ? ' Baut: ' + b.produces.map(u => SO.UNITS[u].name).join(', ') + '.' : '') + '</li>'; }
      h += '</ul>';
      box.innerHTML = h;
      box.querySelectorAll('[data-icon]').forEach(sp => sp.appendChild(this.r.unitIcon(sp.dataset.icon, 0, 30)));
    }
  };

  window.addEventListener('DOMContentLoaded', () => App.init());
})();
