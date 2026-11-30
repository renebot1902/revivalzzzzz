/* =====================================================================
 * SECTOR OVERRIDE – client.js
 * Alles, was nur im Browser läuft (als ES-Modul geladen):
 *  1. 3D-Grafik (WebGL / Three.js)  2. Sound & Musik  3. Steuerung PC/Handy
 *  4. Karteneditor  5. Online-Netcode  6. Menüs, HUD & Spielablauf
 * ===================================================================== */
import * as THREE from 'three';

/* #####################################################################
 * ###  1. 3D-GRAFIK
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – 3D-Renderer (WebGL / Three.js)
 * Echtes 3D: Höhengelände mit Klippen, prozedurale HD-Bodentextur,
 * Wasser-Shader (Wellen, Spiegelung, Schaum), Sonnenlicht mit Schatten,
 * instanzierte 3D-Einheiten, modellierte Gebäude, Partikel-Effekte mit
 * dynamischem Licht. Ein 2D-Overlay zeichnet HUD-Elemente gestochen scharf.
 * Öffentliche API kompatibel zu Steuerung, Editor und Spielablauf.
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const T = SO.T, U = SO.util;
  const V3 = THREE.Vector3;
  const RES = 2;                 // Gelände-Vertices pro Tile
  const WATER_Y = -0.14;
  const BRIDGE_Y = 0.12;
  const PITCH = 56 * Math.PI / 180, PITCH_ED = 70 * Math.PI / 180, FOV = 36;

  /* --------------------------- Paletten --------------------------- */
  const PAL = {
    delta: { grass: ['#6f9648', '#5f873c', '#86a659'], dirt: '#8f7c55', sand: '#d6c596', bed: '#6b8460', bedDeep: '#2e4a47', rockTop: '#9a958a', rockSide: '#6f6a60', road: '#b4ac95', road2: '#8e8775', roadLine: '#efe9d6', swamp: '#62743f', puddle: '#3f5440', water: '#2f7f99', shallow: '#4aa3b5', deep: '#164f69', foam: '#eef7f4', bridge: '#a27a4f', bridgeDark: '#6e5034', bg: '#121c17', skirt: '#3d3326', sky: 0xbcd7e8, hemiG: 0x5c5a3c, sun: 0xfff0da, tree: 0x4f7a34, tree2: 0x3f6a2c, bush: 0x5d8a3a },
    canyon: { grass: ['#c7a06c', '#b8915f', '#d4b07e'], dirt: '#a27a4e', sand: '#e0c592', bed: '#7c947a', bedDeep: '#2f5c5d', rockTop: '#b5734a', rockSide: '#8b4f2f', road: '#a59276', road2: '#86745a', roadLine: '#f0e4c8', swamp: '#7d7a4e', puddle: '#46503f', water: '#2e8f92', shallow: '#47b1aa', deep: '#13585f', foam: '#f4f7ee', bridge: '#8d939b', bridgeDark: '#5c6168', bg: '#1d140d', skirt: '#5a3a24', sky: 0xf1dcc2, hemiG: 0x7a5a3a, sun: 0xffe7c8, tree: 0x4f8a49, tree2: 0x6b7a3a, bush: 0x8a7a45 },
    archipel: { grass: ['#7aac52', '#689c45', '#8fbd64'], dirt: '#9a8b62', sand: '#ecdcaa', bed: '#d2c491', bedDeep: '#256f86', rockTop: '#b2ad9f', rockSide: '#878275', road: '#ddd4bc', road2: '#c3b89c', roadLine: '#ffffff', swamp: '#5c8a55', puddle: '#3a6a60', water: '#2aa7bf', shallow: '#5cd0cf', deep: '#0d5480', foam: '#ffffff', bridge: '#e6dfcf', bridgeDark: '#a39c8c', bg: '#07202d', skirt: '#4a4434', sky: 0xcde6f2, hemiG: 0x4f7048, sun: 0xfff3e2, tree: 0x4a9a44, tree2: 0x3c8a3a, bush: 0x5aa04a },
    zitadelle: { grass: ['#9ca5ae', '#8f98a1', '#aab2ba'], dirt: '#7f8790', sand: '#bcc2c8', bed: '#56666f', bedDeep: '#1f2f3c', rockTop: '#646c78', rockSide: '#4a515c', road: '#727a84', road2: '#5e656e', roadLine: '#7fd8ff', swamp: '#6b7b71', puddle: '#3a4846', water: '#2f7aa0', shallow: '#4f9ec0', deep: '#123754', foam: '#e2f3ff', bridge: '#a5b0bd', bridgeDark: '#6d7783', bg: '#0d1117', skirt: '#2c3139', sky: 0xd4dce6, hemiG: 0x555d66, sun: 0xf3f6ff, tree: 0x5d7a6a, tree2: 0x4d6a5a, bush: 0x6a7a70 }
  };
  SO.PALETTES = PAL;
  // Gut unterscheidbare Sektor-Farben für den Editor (bewusst ohne Grüntöne)
  SO.SECTOR_COLORS = ['#ffcc33', '#ff6b6b', '#4dabf7', '#b197fc', '#ff922b', '#22d3ee', '#f783ac', '#f1f3f5', '#7950f2', '#e599f7', '#fd7e14', '#c9a227'];
  SO.sectorColor = id => id ? SO.SECTOR_COLORS[(id - 1) % 12] : '#333333';
  const isWaterish = t => t === T.WATER || t === T.BRIDGE || t === T.BROKEN;
  const isLandT = t => t === T.GRASS || t === T.ROAD || t === T.SWAMP;
  function tc(team, k) {
    if (team < 0 || team === undefined) return k === 'dark' ? '#8a8376' : k === 'light' ? '#f6f1e7' : k === 'glow' ? 'rgba(230,222,206,' : '#c9c3b6';
    return SO.TEAMS[team][k || 'color'];
  }
  SO.teamColor = tc;
  const col = h => new THREE.Color(h);

  /* ======================= Geometrie-Baukasten ======================= */
  const GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 14),
    cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
    cyl8: new THREE.CylinderGeometry(1, 1, 1, 8),
    cone: new THREE.ConeGeometry(1, 1, 12),
    sph: new THREE.SphereGeometry(1, 14, 10),
    ico: new THREE.IcosahedronGeometry(1, 1),
    dod: new THREE.DodecahedronGeometry(1, 0),
    tor: new THREE.TorusGeometry(1, 0.12, 8, 24),
    half: new THREE.CylinderGeometry(1, 1, 1, 16, 1, false, 0, Math.PI)
  };
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new V3(), _s = new V3();
  function prep(geo, color, pos, rot, scl) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.deleteAttribute('uv');
    _e.set(rot ? rot[0] : 0, rot ? rot[1] : 0, rot ? rot[2] : 0);
    _q.setFromEuler(_e);
    _m.compose(_v.set(pos[0], pos[1], pos[2]), _q, _s.set(scl[0], scl[1], scl[2]));
    g.applyMatrix4(_m);
    const n = g.attributes.position.count, c = new Float32Array(n * 3), cc = col(color);
    for (let i = 0; i < n; i++) { c[i * 3] = cc.r; c[i * 3 + 1] = cc.g; c[i * 3 + 2] = cc.b; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  }
  function merge(list) {
    if (!list.length) return null;
    let n = 0;
    for (const g of list) n += g.attributes.position.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3);
    let o = 0;
    for (const g of list) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
    geo.computeBoundingSphere();
    return geo;
  }
  class PB {
    constructor() { this.p = { team: [], neutral: [], glow: [] }; }
    add(kind, geo, color, pos, scl, rot) { this.p[kind].push(prep(GEO[geo] || geo, color, pos, rot, scl)); return this; }
    build() { return { team: merge(this.p.team), neutral: merge(this.p.neutral), glow: merge(this.p.glow) }; }
  }

  /* --------------------------- Einheiten-Modelle --------------------------- */
  const DARK = '#3a3f46', DARKER = '#25292e', METAL = '#7c838c', SKIN = '#e2b996', GLOW_C = '#7ff3ff';
  function infantry(kind) {
    const h = new PB(), t = new PB();
    h.add('neutral', 'box', DARK, [0, 0.085, 0.045], [0.07, 0.17, 0.06]).add('neutral', 'box', DARK, [0, 0.085, -0.045], [0.07, 0.17, 0.06]);
    h.add('team', 'box', '#ffffff', [0, 0.25, 0], [0.13, 0.17, 0.16]);
    h.add('team', 'box', '#c8c8c8', [0, 0.32, 0], [0.12, 0.04, 0.2]);
    h.add('neutral', 'sph', SKIN, [0.01, 0.38, 0], [0.055, 0.055, 0.055]);
    h.add('team', 'sph', '#d9d9d9', [-0.005, 0.395, 0], [0.065, 0.05, 0.065]);
    h.add('glow', 'box', GLOW_C, [0.05, 0.385, 0], [0.02, 0.018, 0.07]);
    if (kind === 'pioneer') { h.add('neutral', 'box', '#f08a24', [-0.1, 0.27, 0], [0.08, 0.15, 0.13]); h.add('neutral', 'cyl', '#ffd34a', [-0.005, 0.43, 0], [0.065, 0.02, 0.065]); }
    if (kind === 'emp') { h.add('neutral', 'box', DARK, [-0.09, 0.26, 0], [0.07, 0.13, 0.12]); h.add('glow', 'sph', '#56d8ff', [-0.13, 0.3, 0], [0.045, 0.045, 0.045]); }
    if (kind === 'jetpack') { h.add('neutral', 'cyl', METAL, [-0.1, 0.27, 0.045], [0.035, 0.17, 0.035]).add('neutral', 'cyl', METAL, [-0.1, 0.27, -0.045], [0.035, 0.17, 0.035]); h.add('glow', 'cyl', '#ffb347', [-0.1, 0.175, 0.045], [0.026, 0.02, 0.026]).add('glow', 'cyl', '#ffb347', [-0.1, 0.175, -0.045], [0.026, 0.02, 0.026]); }
    if (kind === 'gunner') h.add('team', 'box', '#bdbdbd', [0, 0.26, 0], [0.16, 0.12, 0.22]);
    // Waffe (dreht mit Zielrichtung)
    t.add('neutral', 'box', DARK, [0.06, 0.25, 0.08], [0.05, 0.05, 0.05]);
    if (kind === 'marksman') { t.add('neutral', 'box', DARKER, [0.17, 0.27, 0.07], [0.34, 0.03, 0.03]); t.add('glow', 'box', '#a8f0ff', [0.12, 0.3, 0.07], [0.05, 0.02, 0.02]); }
    else if (kind === 'gunner') { t.add('neutral', 'box', DARKER, [0.14, 0.24, 0.08], [0.26, 0.06, 0.06]); t.add('neutral', 'box', '#5b6440', [0.05, 0.2, 0.11], [0.08, 0.06, 0.04]); }
    else if (kind === 'rocket') { t.add('neutral', 'cyl', '#58603f', [0.1, 0.33, 0.06], [0.04, 0.32, 0.04], [0, 0, Math.PI / 2]); t.add('glow', 'cyl', '#ff8a4a', [0.26, 0.33, 0.06], [0.03, 0.01, 0.03], [0, 0, Math.PI / 2]); }
    else t.add('neutral', 'box', DARKER, [0.13, 0.25, 0.08], [0.2, 0.035, 0.035]);
    return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0], inf: true };
  }
  function wheels(pb, xs, z, r, w, y) { for (const x of xs) for (const s of [-1, 1]) pb.add('neutral', 'cyl', DARKER, [x, y || r, s * z], [r, w, r], [Math.PI / 2, 0, 0]); }
  function tracks(pb, len, z, h, w) { for (const s of [-1, 1]) { pb.add('neutral', 'box', DARKER, [0, h / 2, s * z], [len, h, w]); pb.add('neutral', 'box', '#4a5058', [0, h * 0.62, s * (z + w * 0.51)], [len * 0.92, h * 0.35, 0.01]); } }
  const UNIT_MODELS = {
    striker: () => infantry('striker'), gunner: () => infantry('gunner'), marksman: () => infantry('marksman'), rocket: () => infantry('rocket'),
    pioneer: () => infantry('pioneer'), emp: () => infantry('emp'), jetpack: () => infantry('jetpack'),
    buggy() {
      const h = new PB(), t = new PB();
      wheels(h, [-0.22, 0.22], 0.2, 0.1, 0.08);
      h.add('team', 'box', '#ffffff', [0, 0.17, 0], [0.62, 0.1, 0.34]);
      h.add('team', 'box', '#cfcfcf', [0.24, 0.2, 0], [0.16, 0.06, 0.3], [0, 0, -0.35]);
      h.add('neutral', 'box', DARK, [-0.05, 0.28, 0], [0.22, 0.02, 0.28]);
      for (const z of [-0.12, 0.12]) h.add('neutral', 'box', DARK, [-0.05, 0.25, z], [0.02, 0.1, 0.02]).add('neutral', 'box', DARK, [0.06, 0.25, z], [0.02, 0.1, 0.02]);
      h.add('glow', 'box', '#fff6c8', [0.31, 0.18, 0.11], [0.01, 0.03, 0.05]).add('glow', 'box', '#fff6c8', [0.31, 0.18, -0.11], [0.01, 0.03, 0.05]);
      t.add('neutral', 'cyl', METAL, [-0.08, 0.32, 0], [0.05, 0.05, 0.05]).add('neutral', 'box', DARKER, [0.05, 0.34, 0], [0.24, 0.035, 0.035]);
      return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0] };
    },
    tank() {
      const h = new PB(), t = new PB();
      tracks(h, 0.92, 0.24, 0.17, 0.15);
      h.add('team', 'box', '#ffffff', [-0.02, 0.21, 0], [0.8, 0.13, 0.42]);
      h.add('team', 'box', '#d0d0d0', [0.38, 0.19, 0], [0.12, 0.08, 0.4], [0, 0, -0.5]);
      h.add('neutral', 'box', DARK, [-0.38, 0.24, 0], [0.06, 0.08, 0.3]);
      t.add('team', 'cyl', '#e6e6e6', [0, 0.32, 0], [0.18, 0.11, 0.18]);
      t.add('team', 'box', '#ffffff', [0.02, 0.33, 0], [0.26, 0.09, 0.26]);
      t.add('neutral', 'box', DARKER, [0.34, 0.33, 0], [0.42, 0.05, 0.05]).add('neutral', 'box', DARK, [0.56, 0.33, 0], [0.06, 0.07, 0.07]);
      t.add('neutral', 'cyl', DARK, [-0.06, 0.4, 0.06], [0.04, 0.03, 0.04]);
      return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0] };
    },
    titan() {
      const h = new PB(), t = new PB();
      tracks(h, 1.18, 0.32, 0.22, 0.2);
      h.add('team', 'box', '#ffffff', [-0.02, 0.27, 0], [1.04, 0.16, 0.58]);
      h.add('team', 'box', '#cccccc', [0.5, 0.24, 0], [0.14, 0.1, 0.56], [0, 0, -0.5]);
      h.add('neutral', 'box', DARK, [-0.46, 0.3, 0], [0.1, 0.12, 0.42]);
      t.add('team', 'box', '#ffffff', [-0.02, 0.43, 0], [0.48, 0.17, 0.42]);
      t.add('team', 'box', '#d6d6d6', [0.2, 0.42, 0], [0.12, 0.14, 0.38], [0, 0, -0.5]);
      for (const z of [-0.08, 0.08]) t.add('neutral', 'box', DARKER, [0.55, 0.44, z], [0.64, 0.06, 0.06]);
      t.add('neutral', 'box', DARK, [0.86, 0.44, 0], [0.08, 0.08, 0.26]);
      t.add('glow', 'box', '#ff7a5a', [-0.1, 0.52, 0.12], [0.06, 0.02, 0.06]);
      return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0] };
    },
    apc() {
      const h = new PB(), t = new PB();
      wheels(h, [-0.3, 0, 0.3], 0.24, 0.11, 0.08);
      h.add('team', 'box', '#ffffff', [0, 0.27, 0], [0.96, 0.24, 0.44]);
      h.add('team', 'box', '#cfcfcf', [0.44, 0.24, 0], [0.14, 0.14, 0.42], [0, 0, -0.6]);
      h.add('neutral', 'box', DARK, [-0.1, 0.4, 0], [0.5, 0.03, 0.3]);
      h.add('glow', 'box', '#bff4ff', [0.5, 0.31, 0], [0.01, 0.05, 0.3]);
      t.add('neutral', 'cyl', METAL, [0.15, 0.44, 0], [0.07, 0.05, 0.07]).add('neutral', 'box', DARKER, [0.3, 0.46, 0], [0.26, 0.03, 0.03]);
      return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0] };
    },
    hover() {
      const h = new PB(), t = new PB();
      h.add('neutral', 'sph', DARK, [0, 0.12, 0], [0.48, 0.07, 0.33]);
      h.add('team', 'sph', '#ffffff', [0.02, 0.18, 0], [0.42, 0.1, 0.27]);
      h.add('glow', 'tor', '#62f3ff', [0, 0.08, 0], [0.47, 0.32, 0.4], [Math.PI / 2, 0, 0]);
      h.add('neutral', 'cyl', DARK, [-0.36, 0.22, 0.12], [0.07, 0.1, 0.07]).add('neutral', 'cyl', DARK, [-0.36, 0.22, -0.12], [0.07, 0.1, 0.07]);
      h.add('glow', 'cyl', '#9ff6ff', [-0.36, 0.28, 0.12], [0.05, 0.01, 0.05]).add('glow', 'cyl', '#9ff6ff', [-0.36, 0.28, -0.12], [0.05, 0.01, 0.05]);
      h.add('neutral', 'sph', '#88c8e0', [0.14, 0.26, 0], [0.1, 0.05, 0.08]);
      for (const z of [-0.05, 0.05]) t.add('neutral', 'box', DARKER, [0.2, 0.28, z], [0.22, 0.03, 0.03]);
      t.add('neutral', 'cyl', METAL, [0.05, 0.27, 0], [0.05, 0.04, 0.05]);
      return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0] };
    },
    phantom() {
      const h = new PB(), t = new PB();
      tracks(h, 0.86, 0.22, 0.15, 0.13);
      const sh = new THREE.Shape();
      sh.moveTo(-0.42, -0.21); sh.lineTo(0.3, -0.18); sh.lineTo(0.48, 0); sh.lineTo(0.3, 0.18); sh.lineTo(-0.42, 0.21); sh.closePath();
      const ex = new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
      h.add('team', ex, '#9a9a9a', [0, 0.14, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
      t.add('team', 'cyl8', '#b8b8b8', [-0.04, 0.3, 0], [0.15, 0.08, 0.15]);
      t.add('neutral', 'box', DARKER, [0.36, 0.31, 0], [0.82, 0.045, 0.06]);
      for (let i = 0; i < 3; i++) t.add('glow', 'box', '#66f2ff', [0.18 + i * 0.16, 0.31, 0], [0.04, 0.07, 0.09]);
      return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0] };
    },
    drone() {
      const h = new PB(), t = new PB();
      tracks(h, 0.92, 0.3, 0.16, 0.14);
      h.add('team', 'cyl6', '#ffffff', [0, 0.25, 0], [0.5, 0.16, 0.44]);
      h.add('neutral', 'cyl6', DARK, [0, 0.35, 0], [0.38, 0.04, 0.34]);
      h.add('glow', 'tor', '#8ff0ff', [0, 0.34, 0], [0.42, 0.36, 0.5], [Math.PI / 2, 0, 0]);
      t.add('neutral', 'cyl', METAL, [-0.05, 0.42, 0], [0.06, 0.12, 0.06]);
      t.add('team', 'sph', '#e0e0e0', [-0.05, 0.5, 0], [0.16, 0.05, 0.16]);
      t.add('glow', 'sph', '#bff8ff', [-0.05, 0.53, 0], [0.04, 0.04, 0.04]);
      t.add('neutral', 'box', DARKER, [0.2, 0.42, 0], [0.24, 0.03, 0.03]);
      return { hull: h.build(), turret: t.build(), pivot: [0, 0, 0] };
    }
  };

  /* =========================== Renderer =========================== */
  class Renderer {
    constructor(canvas) {
      this.cv = canvas;
      this.cam = { x: 24, y: 18, zoom: 32 };
      this.world = null;
      this.time = 0;
      this._q = 'high';
      this.pitch = PITCH;
      this.iconCache = new Map();
      this.tracers = []; this.parts = []; this.floaters = []; this.pings = []; this.decals = []; this.rings = []; this.beams = [];
      this.ok = true;
      try {
        this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
      } catch (e) { this.ok = false; console.error(e); return; }
      const gl = this.gl;
      gl.toneMapping = THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure = 1.05;
      gl.shadowMap.enabled = true;
      gl.shadowMap.type = THREE.PCFShadowMap;
      this.maxAniso = gl.capabilities.getMaxAnisotropy();
      // 2D-Overlay für scharfe HUD-Elemente
      this.ov = document.getElementById('ov2d');
      if (!this.ov) {
        this.ov = document.createElement('canvas');
        this.ov.id = 'ov2d';
        this.ov.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;height:100dvh;pointer-events:none;';
        canvas.parentNode.insertBefore(this.ov, canvas.nextSibling);
      }
      this.octx = this.ov.getContext('2d');
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.3, 400);
      this.ray = new THREE.Raycaster();
      this.plane = new THREE.Plane(new V3(0, 1, 0), 0);
      this.hemi = new THREE.HemisphereLight(0xbcd7e8, 0x5c5a3c, 1.15);
      this.scene.add(this.hemi);
      this.sun = new THREE.DirectionalLight(0xfff0da, 2.7);
      this.sun.castShadow = true;
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.03;
      this.scene.add(this.sun); this.scene.add(this.sun.target);
      this.lights = [];
      for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffaa55, 0, 7, 2); l.userData = { t0: -9, dur: 0.3, peak: 0 }; this.scene.add(l); this.lights.push(l); }
      this._initMaterials();
      this._initFx();
      this.resize();
    }

    /* ---------------------------- Grundlagen ---------------------------- */
    resize() {
      const r = this.cv.getBoundingClientRect();
      this.W = Math.max(1, r.width); this.H = Math.max(1, r.height);
      this.dpr = Math.min(G.devicePixelRatio || 1, this.quality === 'high' ? 2 : 1.25);
      if (!this.ok) return;
      this.gl.setPixelRatio(this.dpr);
      this.gl.setSize(this.W, this.H, false);
      this.camera.aspect = this.W / this.H;
      this.camera.updateProjectionMatrix();
      const odpr = Math.min(G.devicePixelRatio || 1, 2);
      this.ov.width = Math.round(this.W * odpr); this.ov.height = Math.round(this.H * odpr);
      this.odpr = odpr;
      if (this.fx) this.fx.pts.forEach(p => { p.material.uniforms.uScale.value = this.H * this.dpr / (2 * Math.tan(FOV * Math.PI / 360)); });
    }
    get quality() { return this._q; }
    set quality(q) { if (q === this._q) return; this._q = q; if (this.ok && this.gl) this.setQuality(q); }
    setQuality(q) {
      this._q = q;
      if (!this.ok) return;
      this.resize();
      this.sun.castShadow = q === 'high';
      const ms = q === 'high' ? 2048 : 1024;
      if (this.sun.shadow.mapSize.x !== ms) { this.sun.shadow.mapSize.set(ms, ms); if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; } }
    }
    setEditorView(on) { this.pitch = on ? PITCH_ED : PITCH; }
    _dist() { return this.H / (2 * this.cam.zoom * Math.tan(FOV * Math.PI / 360)); }
    _updateCamera() {
      const c = this.cam, D = this._dist();
      this.camera.position.set(c.x, D * Math.sin(this.pitch), c.y + D * Math.cos(this.pitch));
      this.camera.lookAt(c.x, 0, c.y);
      this.camera.updateMatrixWorld();
    }
    worldToScreen(x, y, h) {
      _v.set(x, h || 0, y).project(this.camera);
      return [(_v.x + 1) / 2 * this.W, (1 - _v.y) / 2 * this.H, _v.z];
    }
    get panY() { return 1 / Math.sin(this.pitch); }
    _planeHit(sx, sy, h) {
      this.ray.setFromCamera({ x: sx / this.W * 2 - 1, y: -(sy / this.H * 2 - 1) }, this.camera);
      this.plane.constant = -(h || 0);
      const p = this.ray.ray.intersectPlane(this.plane, _s);
      this.plane.constant = 0;
      return p ? [p.x, p.z] : null;
    }
    screenToWorld(sx, sy) {
      this._updateCamera();
      let p = this._planeHit(sx, sy, 0);
      if (!p) return [this.cam.x, this.cam.y];
      if (this.hgt && this.world) {
        // Höhe des Geländes berücksichtigen (Klippen, Ufer)
        for (let k = 0; k < 4; k++) {
          const h = Math.max(this.heightAt(p[0], p[1]), WATER_Y);
          const q = this._planeHit(sx, sy, h);
          if (!q) break;
          p = [(p[0] + q[0]) / 2 + (q[0] - p[0]) * 0.25, (p[1] + q[1]) / 2 + (q[1] - p[1]) * 0.25];
        }
      }
      return p;
    }
    clampCam() {
      const W = this.world;
      if (!W) return;
      const c = this.cam, m = 0.5;
      c.zoom = U.clamp(c.zoom, this.minZoom(), 90);
      this._updateCamera();
      const hw = this.W / 2 / c.zoom;
      if (hw * 2 >= W.w + 2 * m) c.x = W.w / 2; else c.x = U.clamp(c.x, hw - m, W.w - hw + m);
      // Obere Leiste (Spiel/Editor) nicht über die Karte legen: Kartenrand darf bis unter die Leiste scrollen
      const pt = this._padTop();
      const top = this._planeHit(this.W / 2, pt, 0), bot = this._planeHit(this.W / 2, this.H, 0);
      if (top && bot) {
        const up = c.y - top[1], down = bot[1] - c.y;
        if (up + down >= W.h + 2 * m) c.y = W.h / 2 + (up - down) / 2;
        else c.y = U.clamp(c.y, up - m, W.h - down + m);
      } else c.y = U.clamp(c.y, 0, W.h);
      this._updateCamera();
    }
    _padTop() {
      for (const sel of ['#hud-top', '.ed-top']) {
        const e = document.querySelector(sel);
        if (e && e.offsetParent) { const r = e.getBoundingClientRect(); if (r.height) return Math.min(this.H * 0.3, r.bottom + 4); }
      }
      return 0;
    }
    minZoom() { const W = this.world; if (!W) return 8; return Math.max(6, Math.min(this.W / (W.w + 3), this.H / ((W.h + 4) * 0.95))); }
    zoomAt(sx, sy, factor) {
      this._updateCamera();
      const [wx, wy] = this._planeHit(sx, sy, 0) || [this.cam.x, this.cam.y];
      this.cam.zoom = U.clamp(this.cam.zoom * factor, this.minZoom(), 90);
      this._updateCamera();
      const [nx, ny] = this._planeHit(sx, sy, 0) || [this.cam.x, this.cam.y];
      this.cam.x += wx - nx; this.cam.y += wy - ny;
      this.clampCam();
    }
    centerOn(x, y) { this.cam.x = x; this.cam.y = y; this.clampCam(); }

    /* ----------------------------- Materialien ----------------------------- */
    _initMaterials() {
      this.mat = {
        unitTeam: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.3 }),
        unitNeutral: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 }),
        unitGlow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
        ghost: new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.32, roughness: 0.3, metalness: 0.8, depthWrite: false }),
        disc: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.38, depthWrite: false }),
        ring: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
        concrete: new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.85, metalness: 0.05 }),
        concreteDark: new THREE.MeshStandardMaterial({ color: 0x8e949b, roughness: 0.9 }),
        metal: new THREE.MeshStandardMaterial({ color: 0x6b7178, roughness: 0.42, metalness: 0.7 }),
        dark: new THREE.MeshStandardMaterial({ color: 0x33383f, roughness: 0.6, metalness: 0.4 }),
        glass: new THREE.MeshStandardMaterial({ color: 0x7fe0ff, emissive: 0x2aa8d8, emissiveIntensity: 0.9, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.82 }),
        window: new THREE.MeshBasicMaterial({ color: 0xbdf4ff, toneMapped: false }),
        hazard: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 }),
        rubble: new THREE.MeshStandardMaterial({ color: 0x4a4540, roughness: 1 }),
        rock: new THREE.MeshStandardMaterial({ color: 0x8a8478, roughness: 0.95, flatShading: true }),
        white: new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.5, metalness: 0.3 })
      };
      this.teamMat = [0, 1, -1].reduce((o, t) => {
        const c = col(tc(t)), l = col(tc(t, 'light'));
        o[t] = {
          accent: new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: t < 0 ? 0 : 0.28, roughness: 0.4, metalness: 0.3 }),
          glow: new THREE.MeshBasicMaterial({ color: l, toneMapped: false }),
          cloth: new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: t < 0 ? 0.05 : 0.2, roughness: 0.8, side: THREE.DoubleSide }),
          ring: new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: t < 0 ? 0.25 : 0.42, depthWrite: false, side: THREE.DoubleSide })
        };
        return o;
      }, {});
      this.teamCol = { 0: col(SO.TEAMS[0].color), 1: col(SO.TEAMS[1].color), '-1': col('#b6b1a6') };
    }

    /* ============================== Welt ============================== */
    setWorld(world) {
      this.world = world;
      if (!this.ok) return;
      this.pal = PAL[world.biome] || PAL.delta;
      const P = this.pal;
      this.scene.background = col(P.bg);
      this.hemi.color.set(P.sky); this.hemi.groundColor.set(P.hemiG);
      this.sun.color.set(P.sun);
      this.setQuality(this.quality);
      this.tracers.length = 0; this.parts.length = 0; this.floaters.length = 0; this.pings.length = 0; this.decals.length = 0;
      for (const m of this.rings) m.visible = false;
      for (const m of this.beams) m.visible = false;
      this.rings.length = 0; this.beams.length = 0;
      for (const l of this.lights) { l.intensity = 0; l.userData.t0 = -9; }
      this._clearGroup('worldGroup');
      this.worldGroup = new THREE.Group();
      this.scene.add(this.worldGroup);
      this.bld = new Map(); this.flg = new Map(); this.bar = new Map(); this.brg = new Map();
      this.unitMeshes = {};
      this._mmBase = null;
      this._buildTerrain();
      this._buildWater();
      this._buildDecor();
      this._tv = world.terrainVersion || 0;
      this._sv = null;
    }
    _clearGroup(name) {
      const g = this[name];
      if (!g) return;
      this.scene.remove(g);
      g.traverse(o => { if (o.geometry && !Object.values(GEO).includes(o.geometry) && !o.userData.sharedGeo) o.geometry.dispose(); });
    }

    /* ---------- Gelände: Höhen ---------- */
    _tileH(tx, ty) {
      const W = this.world;
      tx = U.clamp(tx, 0, W.w - 1); ty = U.clamp(ty, 0, W.h - 1);
      return W.terrain[ty * W.w + tx];
    }
    _computeDepth() {
      const W = this.world, w = W.w, h = W.h, ter = W.terrain;
      const depth = new Uint8Array(w * h).fill(9), q = [];
      for (let i = 0; i < w * h; i++) if (!isWaterish(ter[i])) { depth[i] = 0; q.push(i); }
      for (let qi = 0; qi < q.length; qi++) {
        const i = q[qi], x = i % w, y = (i / w) | 0, d = depth[i];
        if (d >= 6) continue;
        for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (n >= 0 && depth[n] > d + 1) { depth[n] = d + 1; q.push(n); }
      }
      this.depth = depth;
    }
    _vertexHeight(vx, vz) {
      // bilinear über Tile-Mittelpunkte
      const fx = vx - 0.5, fz = vz - 0.5, x0 = Math.floor(fx), z0 = Math.floor(fz), ax = fx - x0, az = fz - z0;
      let wf = 0, rf = 0, sf = 0, rd = 0, dp = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const wgt = (i ? ax : 1 - ax) * (j ? az : 1 - az);
        const tx = U.clamp(x0 + i, 0, this.world.w - 1), tz = U.clamp(z0 + j, 0, this.world.h - 1);
        const t = this.world.terrain[tz * this.world.w + tx];
        if (isWaterish(t)) { wf += wgt; dp += wgt * Math.min(4, this.depth[tz * this.world.w + tx]); }
        else if (t === T.ROCK) rf += wgt;
        else if (t === T.SWAMP) sf += wgt;
        else if (t === T.ROAD) rd += wgt;
      }
      const n1 = noise2(vx * 0.55, vz * 0.55, 3), n2 = noise2(vx * 1.7, vz * 1.7, 5);
      let hgt = (1 - rd) * ((n1 - 0.5) * 0.08 + (n2 - 0.5) * 0.03);
      hgt += (0.82 + n1 * 0.34 + n2 * 0.14) * smooth(0.28, 0.7, rf);
      hgt -= (0.32 + dp * 0.1) * smooth(0.32, 0.72, wf);
      hgt -= 0.05 * sf;
      return hgt;
    }
    heightAt(x, y) {
      const W = this.world;
      if (!this.hgt || !W) return 0;
      const nx = W.w * RES + 1;
      const fx = U.clamp(x * RES, 0, W.w * RES - 0.001), fz = U.clamp(y * RES, 0, W.h * RES - 0.001);
      const x0 = fx | 0, z0 = fz | 0, ax = fx - x0, az = fz - z0;
      const h = this.hgt;
      const a = h[z0 * nx + x0], b = h[z0 * nx + x0 + 1], c = h[(z0 + 1) * nx + x0], d = h[(z0 + 1) * nx + x0 + 1];
      return (a * (1 - ax) + b * ax) * (1 - az) + (c * (1 - ax) + d * ax) * az;
    }
    _groundY(x, y, nav) {
      const W = this.world;
      const tx = x | 0, ty = y | 0;
      const t = (tx >= 0 && ty >= 0 && tx < W.w && ty < W.h) ? W.terrain[ty * W.w + tx] : T.GRASS;
      if (t === T.BRIDGE) return BRIDGE_Y;
      const g = this.heightAt(x, y);
      if (nav === 'hover') return Math.max(g, WATER_Y) + 0.06;
      return Math.max(g, WATER_Y - 0.02);
    }
    _buildTerrain() {
      const W = this.world, w = W.w, h = W.h;
      this._computeDepth();
      const nx = w * RES + 1, nz = h * RES + 1;
      const hgt = this.hgt = new Float32Array(nx * nz);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) hgt[j * nx + i] = this._vertexHeight(i / RES, j / RES);
      const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        pos[k * 3] = i / RES; pos[k * 3 + 1] = hgt[k]; pos[k * 3 + 2] = j / RES;
        uv[k * 2] = i / RES / w; uv[k * 2 + 1] = 1 - j / RES / h;
      }
      const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
      let o = 0;
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        if ((i + j) % 2) { idx[o++] = a; idx[o++] = c; idx[o++] = b; idx[o++] = b; idx[o++] = c; idx[o++] = d; }
        else { idx[o++] = a; idx[o++] = c; idx[o++] = d; idx[o++] = a; idx[o++] = d; idx[o++] = b; }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeVertexNormals();
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nx * nz * 3), 3));
      this.terrainGeo = geo;
      this._terrainColors();
      // Bodentextur
      const maxDim = this.gl.capabilities.maxTextureSize || 4096;
      const S = this.texS = Math.max(8, Math.min(this.quality === 'high' ? 32 : 18, Math.floor(Math.min(maxDim, 4096) / Math.max(w, h))));
      this.texCv = document.createElement('canvas');
      this.texCv.width = w * S; this.texCv.height = h * S;
      this._paintGround(0, 0, w - 1, h - 1);
      const tex = this.groundTex = new THREE.CanvasTexture(this.texCv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, this.maxAniso);
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0, vertexColors: true });
      const mesh = this.terrain = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      this.worldGroup.add(mesh);
      // Sektor-Overlay (gleiche Geometrie)
      this.secCv = document.createElement('canvas');
      const ss = this.secS = Math.max(8, Math.min(28, Math.floor(3072 / Math.max(w, h))));
      this.secCv.width = w * ss; this.secCv.height = h * ss;
      this.secTex = new THREE.CanvasTexture(this.secCv);
      this.secTex.colorSpace = THREE.SRGBColorSpace;
      this.secTex.anisotropy = Math.min(4, this.maxAniso);
      const sm = new THREE.MeshBasicMaterial({ map: this.secTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false });
      this.secMesh = new THREE.Mesh(geo, sm);
      this.secMesh.renderOrder = 2;
      this.secMesh.userData.sharedGeo = true;
      this.worldGroup.add(this.secMesh);
      // Kartenrand (Diorama-Sockel)
      const P = this.pal;
      const sk = [];
      const edge = (pts) => {
        for (let k = 0; k < pts.length - 1; k++) {
          const [x1, z1] = pts[k], [x2, z2] = pts[k + 1];
          const h1 = this.heightAt(x1, z1), h2 = this.heightAt(x2, z2);
          sk.push(x1, h1, z1, x2, h2, z2, x2, -0.55, z2, x1, h1, z1, x2, -0.55, z2, x1, -0.55, z1);
        }
      };
      const top = [], bot = [], lef = [], rig = [];
      for (let i = 0; i <= w * RES; i++) { top.push([i / RES, 0]); bot.push([(w * RES - i) / RES, h]); }
      for (let j = 0; j <= h * RES; j++) { rig.push([w, j / RES]); lef.push([0, (h * RES - j) / RES]); }
      edge(top.slice().reverse()); edge(rig.slice().reverse()); edge(bot.slice().reverse()); edge(lef.slice().reverse());
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sk), 3));
      sg.computeVertexNormals();
      const skirt = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: col(P.skirt), roughness: 0.95, side: THREE.DoubleSide }));
      this.worldGroup.add(skirt);
      // Umland außerhalb der Karte: gedämpft, damit kein schwarzer Rand entsteht
      const outer = W.biome === 'archipel' ? col(P.deep).lerp(col(P.bg), 0.35) : col(P.grass[1]).lerp(col(P.bg), 0.55);
      const base = new THREE.Mesh(new THREE.PlaneGeometry(w + 400, h + 400), new THREE.MeshStandardMaterial({ color: outer, roughness: 1 }));
      base.rotation.x = -Math.PI / 2; base.position.set(w / 2, -0.55, h / 2); base.receiveShadow = true;
      this.worldGroup.add(base);
    }
    _updateTerrainRegion(x0, y0, x1, y1) {
      const W = this.world, w = W.w, h = W.h;
      this._computeDepth();
      const nx = w * RES + 1;
      const pos = this.terrainGeo.attributes.position.array;
      const i0 = Math.max(0, (x0 - 2) * RES), i1 = Math.min(w * RES, (x1 + 3) * RES), j0 = Math.max(0, (y0 - 2) * RES), j1 = Math.min(h * RES, (y1 + 3) * RES);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * nx + i, v = this._vertexHeight(i / RES, j / RES);
        this.hgt[k] = v; pos[k * 3 + 1] = v;
      }
      this.terrainGeo.attributes.position.needsUpdate = true;
      this.terrainGeo.computeVertexNormals();
      this._terrainColors();
      this._paintGround(Math.max(0, x0 - 2), Math.max(0, y0 - 2), Math.min(w - 1, x1 + 2), Math.min(h - 1, y1 + 2));
      this.groundTex.needsUpdate = true;
      this._buildWaterDepth();
      this._buildDecor();
    }
    _terrainColors() {
      const geo = this.terrainGeo, n = geo.attributes.normal.array, cl = geo.attributes.color.array, P = this.pal;
      const top = col(P.rockTop), side = col(P.rockSide);
      const tr = U.clamp(side.r / Math.max(0.05, top.r), 0.3, 1.1), tg = U.clamp(side.g / Math.max(0.05, top.g), 0.3, 1.1), tb = U.clamp(side.b / Math.max(0.05, top.b), 0.3, 1.1);
      const pos = geo.attributes.position.array;
      for (let i = 0, k = 0; i < cl.length; i += 3, k++) {
        const ny = n[i + 1], st = smooth(0.93, 0.5, ny), hy = pos[i + 1];
        // Klippenwände dunkler & wärmer, Fuß der Klippe leicht verschattet
        const ao = hy > 0.25 ? 1 : 1 - 0.18 * st;
        const f = 1 - 0.15 * st;
        cl[i] = (1 + (tr - 1) * st) * f * ao; cl[i + 1] = (1 + (tg - 1) * st) * f * ao; cl[i + 2] = (1 + (tb - 1) * st) * f * ao;
      }
      geo.attributes.color.needsUpdate = true;
    }
    markDirty(x0, y0, x1, y1) {
      if (!this.ok || !this.world) return;
      this._dirty = this._dirty ? [Math.min(this._dirty[0], x0), Math.min(this._dirty[1], y0), Math.max(this._dirty[2], x1), Math.max(this._dirty[3], y1)] : [x0, y0, x1, y1];
      this._tv = this.world.terrainVersion || 0;
    }
    invalidateTerrain() { this._bridgeDirty = true; }

    /* ---------- prozedurale HD-Bodentextur ---------- */
    _blurField(w, h, fn) {
      const gw = w + 2, gh = h + 2, F = new Float32Array(gw * gh), Tm = new Float32Array(gw * gh), B = new Float32Array(gw * gh);
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) F[j * gw + i] = fn(U.clamp(j - 1, 0, h - 1) * w + U.clamp(i - 1, 0, w - 1));
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) Tm[j * gw + i] = (F[j * gw + Math.max(0, i - 1)] + 2 * F[j * gw + i] + F[j * gw + Math.min(gw - 1, i + 1)]) / 4;
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) B[j * gw + i] = (Tm[Math.max(0, j - 1) * gw + i] + 2 * Tm[j * gw + i] + Tm[Math.min(gh - 1, j + 1) * gw + i]) / 4;
      return B;
    }
    _paintGround(x0, y0, x1, y1) {
      const W = this.world, P = this.pal, S = this.texS, w = W.w, h = W.h, ter = W.terrain, plain = W.decor === false;
      const c = this.texCv.getContext('2d');
      const H2 = U.hash2;
      const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? -1 : ter[y * w + x];
      c.save();
      c.beginPath(); c.rect(x0 * S, y0 * S, (x1 - x0 + 1) * S, (y1 - y0 + 1) * S); c.clip();
      c.setTransform(S, 0, 0, S, 0, 0);
      // 1) weiche Farbkarte (2 Pixel pro Tile, bilinear hochskaliert)
      const lw = w * 2, lh = h * 2;
      if (!this._low || this._low.width !== lw) { this._low = document.createElement('canvas'); this._low.width = lw; this._low.height = lh; }
      const lc = this._low.getContext('2d');
      const img = lc.createImageData(lw, lh);
      const hex = s => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
      const cG = P.grass.map(hex), cSand = hex(P.sand), cBed = hex(P.bed), cBedD = hex(P.bedDeep), cRock = hex(P.rockTop), cSw = hex(P.swamp), cRoad = hex(P.road), cDirt = hex(P.dirt);
      const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      for (let py = 0; py < lh; py++) for (let px = 0; px < lw; px++) {
        const tx = px >> 1, ty = py >> 1, t = ter[ty * w + tx];
        let cc;
        if (isWaterish(t)) { const d = this.depth[ty * w + tx]; cc = d <= 1 ? mix(cSand, cBed, 0.55) : mix(cBed, cBedD, U.clamp((d - 1) / 3, 0, 1)); }
        else if (t === T.ROCK) cc = mix(cRock, cDirt, noise2(px * 0.3, py * 0.3, 7) * 0.35);
        else if (t === T.SWAMP) cc = cSw;
        else {
          const n = noise2(px * 0.09, py * 0.09, 11), n2 = noise2(px * 0.31, py * 0.31, 13);
          if (plain) cc = cG[0];
          else {
            cc = n < 0.4 ? mix(cG[1], cG[0], n / 0.4) : mix(cG[0], cG[2], (n - 0.4) / 0.6);
            cc = mix(cc, cDirt, Math.max(0, n2 - 0.72) * 0.9);
          }
          if (t === T.ROAD) cc = mix(cc, cRoad, 0.15);
          // Strand neben Wasser (halbe Tiles)
          const sx = px & 1 ? 1 : -1, sy = py & 1 ? 1 : -1;
          if (isWaterish(at(tx + sx, ty)) || isWaterish(at(tx, ty + sy)) || isWaterish(at(tx + sx, ty + sy))) cc = mix(cc, cSand, 0.85);
        }
        const k = (py * lw + px) * 4;
        img.data[k] = cc[0]; img.data[k + 1] = cc[1]; img.data[k + 2] = cc[2]; img.data[k + 3] = 255;
      }
      lc.putImageData(img, 0, 0);
      c.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in c) c.imageSmoothingQuality = 'high';
      c.drawImage(this._low, 0, 0, w, h);
      // 2) Körnung (Detail-Rauschen)
      if (!this._grain) this._grain = makeGrain(256);
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'overlay';
      c.globalAlpha = plain ? 0.14 : 0.32;
      const gp = c.createPattern(this._grain, 'repeat');
      c.fillStyle = gp;
      c.fillRect(x0 * S, y0 * S, (x1 - x0 + 1) * S, (y1 - y0 + 1) * S);
      c.restore();
      const yy0 = Math.max(0, y0 - 1), yy1 = Math.min(h - 1, y1 + 1), xx0 = Math.max(0, x0 - 1), xx1 = Math.min(w - 1, x1 + 1);
      // 3) Gras-/Bodendetails
      const biome = W.biome;
      if (this.quality === 'high' && !plain) {
        const dark = biome === 'canyon' ? 'rgba(120,80,40,0.22)' : biome === 'zitadelle' ? 'rgba(40,50,60,0.18)' : 'rgba(30,60,20,0.28)';
        const light = biome === 'canyon' ? 'rgba(255,235,190,0.18)' : biome === 'zitadelle' ? 'rgba(255,255,255,0.14)' : 'rgba(210,240,150,0.22)';
        for (const [colr, seed] of [[dark, 21], [light, 22]]) {
          c.strokeStyle = colr; c.lineWidth = 1.2 / S; c.lineCap = 'round';
          c.beginPath();
          for (let y = yy0; y <= yy1; y++) for (let x = xx0; x <= xx1; x++) {
            const t = ter[y * w + x];
            if (t !== T.GRASS) continue;
            if (biome === 'zitadelle') continue;
            for (let k = 0; k < 7; k++) {
              const px = x + H2(x * 7 + k, y, seed), py = y + H2(x, y * 7 + k, seed + 1);
              const a = -1.2 - H2(x + k, y - k, seed + 2) * 0.7, l = biome === 'canyon' ? 0.05 : 0.09;
              c.moveTo(px, py); c.lineTo(px + Math.cos(a) * l * 0.4, py + Math.sin(a) * l);
            }
          }
          c.stroke();
        }
      }
      // Zitadelle: Bodenplatten
      if (biome === 'zitadelle') {
        c.strokeStyle = 'rgba(40,48,58,0.13)'; c.lineWidth = 1.2 / S;
        c.beginPath();
        for (let y = yy0 - (yy0 % 2); y <= yy1; y += 2) for (let x = xx0 - (xx0 % 2); x <= xx1; x += 2) if (ter[y * w + x] === T.GRASS) c.rect(x + 0.03, y + 0.03, 1.94, 1.94);
        c.stroke();
        for (let y = yy0 - (yy0 % 2); y <= yy1; y += 2) for (let x = xx0 - (xx0 % 2); x <= xx1; x += 2) if (ter[y * w + x] === T.GRASS) { const r = H2(x, y, 31); if (!plain && r < 0.3) { c.fillStyle = r < 0.15 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.035)'; c.fillRect(x + 0.05, y + 0.05, 1.9, 1.9); } }
      }
      // 4) Sumpf
      for (let y = yy0; y <= yy1; y++) for (let x = xx0; x <= xx1; x++) {
        if (ter[y * w + x] !== T.SWAMP) continue;
        for (let k = 0; k < 2; k++) {
          if (H2(x, y, 30 + k) < 0.35) continue;
          const px = x + 0.2 + H2(x, y, 40 + k) * 0.6, py = y + 0.2 + H2(x, y, 50 + k) * 0.6, rx = 0.2 + H2(x, y, 60 + k) * 0.18;
          const g = c.createRadialGradient(px, py, 0, px, py, rx);
          g.addColorStop(0, P.puddle); g.addColorStop(0.7, P.puddle); g.addColorStop(1, 'rgba(0,0,0,0)');
          c.fillStyle = g; c.globalAlpha = 0.34;
          c.beginPath(); c.ellipse(px, py, rx, rx * 0.6, H2(x, y, 80 + k) * 3, 0, 6.283); c.fill();
        }
        c.globalAlpha = 1;
      }
      // 5) Fels-Struktur
      c.strokeStyle = 'rgba(40,30,20,0.28)'; c.lineWidth = 1.3 / S;
      c.beginPath();
      for (let y = yy0; y <= yy1; y++) for (let x = xx0; x <= xx1; x++) {
        if (ter[y * w + x] !== T.ROCK) continue;
        const r = H2(x, y, 90);
        c.moveTo(x + r * 0.6 + 0.1, y + 0.15); c.lineTo(x + 0.4 + r * 0.2, y + 0.5); c.lineTo(x + 0.3 + r * 0.5, y + 0.9);
      }
      c.stroke();
      // 6) Straßen: geglättetes Feld + Marching Squares → saubere Diagonalen statt Treppen
      const roadish = t => t === T.ROAD || t === T.BRIDGE;
      const RF = this._blurField(w, h, i => roadish(ter[i]) ? 1 : 0);
      const pR = new Path2D(), pE = new Path2D();
      msFill(pE, RF, w + 2, h + 2, 0.385, xx0 - 1, yy0 - 1, xx1 + 2, yy1 + 2);
      msFill(pR, RF, w + 2, h + 2, 0.425, xx0 - 1, yy0 - 1, xx1 + 2, yy1 + 2);
      c.globalAlpha = 0.6; c.fillStyle = P.road2; c.fill(pE);
      c.globalAlpha = 1; c.fillStyle = P.road; c.fill(pR);
      // Mittelstreifen nur auf geraden, einspurigen Abschnitten
      c.strokeStyle = P.roadLine; c.lineWidth = 1.6 / S; c.globalAlpha = 0.5; c.setLineDash([0.2, 0.3]);
      c.beginPath();
      for (let y = yy0; y <= yy1; y++) for (let x = xx0; x <= xx1; x++) {
        if (ter[y * w + x] !== T.ROAD) continue;
        const L = roadish(at(x - 1, y)), R = roadish(at(x + 1, y)), Up = roadish(at(x, y - 1)), D = roadish(at(x, y + 1));
        if (L && R && !Up && !D) { c.moveTo(x, y + 0.5); c.lineTo(x + 1, y + 0.5); }
        else if (Up && D && !L && !R) { c.moveTo(x + 0.5, y); c.lineTo(x + 0.5, y + 1); }
      }
      c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
      // 7) Deko-Details am Boden
      if (!plain) for (let y = yy0; y <= yy1; y++) for (let x = xx0; x <= xx1; x++) {
        if (ter[y * w + x] !== T.GRASS) continue;
        const r = H2(x, y, 95), px = x + 0.2 + H2(x, y, 96) * 0.6, py = y + 0.2 + H2(x, y, 97) * 0.6;
        if (biome === 'delta' && r < 0.06) { c.fillStyle = ['#f3e27a', '#ffffff', '#e9a3c4'][(H2(x, y, 98) * 3) | 0]; c.globalAlpha = 0.7; for (let k = 0; k < 4; k++) c.fillRect(px + (H2(x, k, 99) - 0.5) * 0.3, py + (H2(k, y, 99) - 0.5) * 0.3, 0.035, 0.035); c.globalAlpha = 1; }
        if (biome === 'canyon' && r < 0.12) { c.strokeStyle = 'rgba(150,100,50,0.18)'; c.lineWidth = 1.2 / S; c.beginPath(); c.moveTo(x + 0.05, py); c.quadraticCurveTo(x + 0.5, py - 0.08, x + 0.95, py); c.stroke(); }
      }
      c.restore();
    }

    /* ---------- Wasser ---------- */
    _buildWaterDepth() {
      const W = this.world, w = W.w, h = W.h;
      const data = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) { const d = Math.min(4, this.depth[i]); data[i * 4] = Math.round(d / 4 * 255); data[i * 4 + 3] = 255; }
      if (!this.depthTex) {
        this.depthTex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
        this.depthTex.magFilter = THREE.LinearFilter; this.depthTex.minFilter = THREE.LinearFilter;
      } else { this.depthTex.image.data.set(data); }
      this.depthTex.needsUpdate = true;
    }
    _buildWater() {
      const W = this.world, P = this.pal;
      this.depthTex = null;
      this._buildWaterDepth();
      const geo = new THREE.PlaneGeometry(W.w, W.h, 1, 1);
      geo.rotateX(-Math.PI / 2);
      const sunDir = new V3(-0.55, 1, -0.4).normalize();
      this.waterMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: {
          uTime: { value: 0 }, uDepth: { value: this.depthTex }, uSize: { value: new THREE.Vector2(W.w, W.h) },
          uShallow: { value: col(P.shallow) }, uDeep: { value: col(P.deep) }, uFoam: { value: col(P.foam) },
          uSky: { value: new THREE.Color(P.sky) }, uSun: { value: sunDir }, uSunCol: { value: new THREE.Color(P.sun) }
        },
        vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
        fragmentShader: [
          'uniform float uTime; uniform sampler2D uDepth; uniform vec2 uSize; uniform vec3 uShallow, uDeep, uFoam, uSky, uSun, uSunCol; varying vec3 vW;',
          'float hgt(vec2 p){ return sin(p.x*1.7+uTime*1.3)*0.5 + sin(p.y*2.3-uTime*1.1)*0.4 + sin((p.x+p.y)*3.1+uTime*1.9)*0.25 + sin((p.x-p.y)*5.3-uTime*2.4)*0.12; }',
          'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }',
          'float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }',
          'void main(){',
          '  vec2 p = vW.xz; float e = 0.05;',
          '  float h0 = hgt(p), hx = hgt(p+vec2(e,0.0)), hz = hgt(p+vec2(0.0,e));',
          '  vec3 n = normalize(vec3(-(hx-h0)/e*0.035, 1.0, -(hz-h0)/e*0.035));',
          '  float d = texture2D(uDepth, vW.xz / uSize).r;',
          '  vec3 V = normalize(cameraPosition - vW);',
          '  vec3 c = mix(uShallow, uDeep, smoothstep(0.15, 0.85, d));',
          '  float dif = 0.75 + 0.25*max(dot(n, uSun), 0.0);',
          '  c *= dif;',
          '  float fr = pow(1.0 - max(dot(n, V), 0.0), 3.0);',
          '  c = mix(c, uSky, fr*0.45);',
          '  float sp = pow(max(dot(reflect(-uSun, n), V), 0.0), 160.0);',
          '  c += uSunCol * sp * 0.35;',
          '  float fn = vnoise(p*2.2 + vec2(uTime*0.25, -uTime*0.18));',
          '  float band = smoothstep(0.155, 0.127, d);',
          '  float foam = band * (0.7 + 0.3*sin(uTime*1.2 + fn*5.0)) * 0.55;',
          '  c = mix(c, uFoam, clamp(foam, 0.0, 1.0)*0.7);',
          '  float a = mix(0.5, 0.9, smoothstep(0.1, 0.6, d));',
          '  a = max(a, clamp(foam,0.0,1.0)*0.8);',
          '  gl_FragColor = vec4(c, a);',
          '  #include <tonemapping_fragment>',
          '  #include <colorspace_fragment>',
          '}'
        ].join('\n')
      });
      const m = new THREE.Mesh(geo, this.waterMat);
      m.position.set(W.w / 2, WATER_Y, W.h / 2);
      m.renderOrder = 1;
      this.worldGroup.add(m);
      this.water = m;
    }

    /* ---------- Dekoration (instanziert) ---------- */
    _buildDecor() {
      if (this.decorGroup) { this.worldGroup.remove(this.decorGroup); this.decorGroup.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); }
      const W = this.world, P = this.pal, w = W.w, h = W.h, ter = W.terrain, H2 = U.hash2;
      const g = this.decorGroup = new THREE.Group();
      this.worldGroup.add(g);
      const near = (x, y, r, pred) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const tx = x + dx, ty = y + dy; if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue; if (pred(ter[ty * w + tx], ty * w + tx)) return true; } return false; };
      const flags = (W.sectorList || []).filter(s => s.flag).map(s => s.flag);
      const blocked = W.blocked;
      const pts = { a: [], b: [], rock: [], reed: [] };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, t = ter[i];
        if (t === T.ROCK) { if (H2(x, y, 201) < 0.32) pts.rock.push([x + 0.2 + H2(x, y, 202) * 0.6, y + 0.2 + H2(x, y, 203) * 0.6, 0.18 + H2(x, y, 204) * 0.22, H2(x, y, 205)]); continue; }
        if (t === T.SWAMP) { if (H2(x, y, 220) < 0.5 && !(blocked && blocked[i])) pts.reed.push([x + 0.2 + H2(x, y, 221) * 0.6, y + 0.2 + H2(x, y, 222) * 0.6, 0.7 + H2(x, y, 223) * 0.6, H2(x, y, 224)]); continue; }
        if (t !== T.GRASS || (blocked && blocked[i]) || W.decor === false) continue;
        if (near(x, y, 1, (tt, ii) => tt === T.ROAD || tt === T.BRIDGE || (blocked && blocked[ii]))) continue;
        if (flags.some(f => Math.hypot(f.x - x - 0.5, f.y - y - 0.5) < 2.6)) continue;
        const r = H2(x, y, 210);
        const dens = { delta: 0.07, canyon: 0.06, archipel: 0.07, zitadelle: 0.014 }[W.biome] || 0.07;
        if (r < dens) pts.a.push([x + 0.25 + H2(x, y, 211) * 0.5, y + 0.25 + H2(x, y, 212) * 0.5, 0.75 + H2(x, y, 213) * 0.6, H2(x, y, 214)]);
        else if (r < dens * 1.8) pts.b.push([x + 0.2 + H2(x, y, 215) * 0.6, y + 0.2 + H2(x, y, 216) * 0.6, 0.6 + H2(x, y, 217) * 0.6, H2(x, y, 218)]);
      }
      const inst = (geo, mat, list, place, shadow) => {
        if (!list.length) return;
        const m = new THREE.InstancedMesh(geo, mat, list.length);
        m.castShadow = shadow !== false; m.receiveShadow = true;
        m.userData.sharedGeo = true;
        const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new V3(), Pp = new V3();
        list.forEach((p, k) => { place(p, Pp, Q, S); M.compose(Pp, Q, S); m.setMatrixAt(k, M); });
        m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
        g.add(m);
        return m;
      };
      const yAt = (x, y) => this.heightAt(x, y);
      const B = W.biome;
      const matA = new THREE.MeshStandardMaterial({ color: P.tree, roughness: 0.85, flatShading: true });
      const matA2 = new THREE.MeshStandardMaterial({ color: P.tree2, roughness: 0.85, flatShading: true });
      const trunk = new THREE.MeshStandardMaterial({ color: B === 'zitadelle' ? 0x4a525c : 0x6e5136, roughness: 0.9 });
      const bushM = new THREE.MeshStandardMaterial({ color: P.bush, roughness: 0.9, flatShading: true });
      const rockM = new THREE.MeshStandardMaterial({ color: col(P.rockTop), roughness: 0.95, flatShading: true });
      const rot = (Q, a) => Q.setFromAxisAngle(_v.set(0, 1, 0), a * 6.283);
      if (B === 'delta' || B === 'archipel') {
        const palms = B === 'archipel';
        if (palms) {
          inst(new THREE.CylinderGeometry(0.035, 0.05, 1, 6), trunk, pts.a, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.4 * p[2], p[1]); Q.setFromEuler(_e.set(0.15 * (p[3] - 0.5), p[3] * 6, 0.18)); S.set(1, 0.8 * p[2], 1); });
          const leaf = new THREE.ConeGeometry(0.42, 0.18, 7, 1, true);
          inst(leaf, matA, pts.a, (p, Pp, Q, S) => { Pp.set(p[0] + 0.14 * p[2], yAt(p[0], p[1]) + 0.82 * p[2], p[1]); rot(Q, p[3]); S.set(p[2], p[2], p[2]); });
        } else {
          inst(new THREE.CylinderGeometry(0.05, 0.07, 1, 6), trunk, pts.a, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.18 * p[2], p[1]); rot(Q, p[3]); S.set(p[2], 0.36 * p[2], p[2]); });
          const crown = new THREE.IcosahedronGeometry(0.32, 0);
          inst(crown, matA, pts.a.filter(p => p[3] < 0.6), (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.55 * p[2], p[1]); rot(Q, p[3]); S.set(p[2], p[2] * 1.15, p[2]); });
          const cone = new THREE.ConeGeometry(0.3, 0.9, 7);
          inst(cone, matA2, pts.a.filter(p => p[3] >= 0.6), (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.6 * p[2], p[1]); rot(Q, p[3]); S.set(p[2], p[2], p[2]); });
        }
        inst(new THREE.IcosahedronGeometry(0.17, 0), bushM, pts.b, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.08, p[1]); rot(Q, p[3]); S.set(p[2], p[2] * 0.75, p[2]); });
      } else if (B === 'canyon') {
        const cact = new THREE.MeshStandardMaterial({ color: 0x5d8a4a, roughness: 0.8 });
        inst(new THREE.CylinderGeometry(0.06, 0.07, 0.6, 7), cact, pts.a, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.3 * p[2], p[1]); rot(Q, p[3]); S.set(p[2], p[2], p[2]); });
        inst(new THREE.CylinderGeometry(0.04, 0.045, 0.28, 6), cact, pts.a, (p, Pp, Q, S) => { Pp.set(p[0] + 0.09 * p[2], yAt(p[0], p[1]) + 0.36 * p[2], p[1]); Q.setFromEuler(_e.set(0, 0, -0.25)); S.set(p[2], p[2], p[2]); });
        inst(new THREE.DodecahedronGeometry(0.16, 0), rockM, pts.b, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.04, p[1]); rot(Q, p[3]); S.set(p[2], p[2] * 0.6, p[2] * 0.9); });
      } else {
        const lamp = new THREE.MeshStandardMaterial({ color: 0x4d5560, roughness: 0.5, metalness: 0.6 });
        inst(new THREE.BoxGeometry(0.16, 0.3, 0.16), lamp, pts.a, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.15, p[1]); rot(Q, p[3]); S.set(1, 1, 1); });
        inst(new THREE.BoxGeometry(0.17, 0.04, 0.17), new THREE.MeshBasicMaterial({ color: 0x8fe8ff, toneMapped: false }), pts.a, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.25, p[1]); rot(Q, p[3]); S.set(1, 1, 1); }, false);
        const crate = new THREE.MeshStandardMaterial({ color: 0x7d8792, roughness: 0.6, metalness: 0.4 });
        inst(new THREE.BoxGeometry(0.28, 0.2, 0.28), crate, pts.b, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.1, p[1]); rot(Q, p[3]); S.set(p[2], p[2], p[2]); });
      }
      if (pts.reed.length) {
        const rc = B === 'zitadelle' ? '#6f8a72' : B === 'canyon' ? '#8c8a4e' : '#7a8f45';
        const parts = [];
        for (let k = 0; k < 5; k++) { const a = k * 1.3, r = 0.06 + (k % 2) * 0.05; parts.push(prep(GEO.cone, k % 2 ? rc : '#5d7038', [Math.cos(a) * r, 0.12 + (k % 3) * 0.02, Math.sin(a) * r], [0.1 * (k % 2 ? 1 : -1), 0, 0.12 * (k % 3 - 1)], [0.018, 0.26 + (k % 3) * 0.06, 0.018])); }
        inst(merge(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), pts.reed, (p, Pp, Q, S) => { Pp.set(p[0], Math.max(yAt(p[0], p[1]), WATER_Y), p[1]); rot(Q, p[3]); S.set(p[2], p[2], p[2]); });
      }
      inst(new THREE.DodecahedronGeometry(0.4, 0), rockM, pts.rock, (p, Pp, Q, S) => { Pp.set(p[0], yAt(p[0], p[1]) + 0.05, p[1]); rot(Q, p[3]); S.set(p[2] * 1.4, p[2] * 0.9, p[2] * 1.2); });
    }

    /* ---------- Sektor-Overlay ---------- */
    _paintSectors(mode) {
      const editor = mode !== 'game', fill = mode !== 'edit';
      const W = this.world, w = W.w, h = W.h, so = W.sectorOf, ss = this.secS;
      const c = this.secCv.getContext('2d');
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, this.secCv.width, this.secCv.height);
      const list = W.sectorList || [];
      const team = {};
      for (const s of list) team[s.id] = s.team;
      // 1) Flächen: weiche Tönung (Tile-Auflösung, bilinear hochskaliert)
      if (!this._secLow || this._secLow.width !== w || this._secLow.height !== h) { this._secLow = document.createElement('canvas'); this._secLow.width = w; this._secLow.height = h; }
      const lc = this._secLow.getContext('2d'), img = lc.createImageData(w, h);
      const rgb = {};
      for (const s of list) {
        let cc = null, a = 0;
        if (!fill) continue;
        if (s.team >= 0 && !editor) { cc = hexRGB(SO.TEAMS[s.team].color); a = W.biome === 'zitadelle' ? 0.055 : 0.07; }
        else if (editor) { cc = hexRGB(s.isHQ && s.team >= 0 ? SO.TEAMS[s.team].color : SO.sectorColor(s.id)); a = 0.3; }
        if (cc) rgb[s.id] = [cc[0], cc[1], cc[2], a * 255];
      }
      for (let i = 0; i < w * h; i++) { const v = rgb[so[i]]; if (!v) continue; img.data[i * 4] = v[0]; img.data[i * 4 + 1] = v[1]; img.data[i * 4 + 2] = v[2]; img.data[i * 4 + 3] = v[3]; }
      lc.putImageData(img, 0, 0);
      c.imageSmoothingEnabled = true;
      c.drawImage(this._secLow, 0, 0, w * ss, h * ss);
      // 2) Grenzen: Marching Squares auf geglättetem Feld → runde, ruhige Linien
      c.setTransform(ss, 0, 0, ss, 0, 0);
      c.lineCap = 'round'; c.lineJoin = 'round';
      const gw = w + 2, gh = h + 2, F = new Float32Array(gw * gh), B = new Float32Array(gw * gh), Tm = new Float32Array(gw * gh);
      const L = 0.6;
      const secAt = (x, y) => { const tx = U.clamp(Math.floor(x), 0, w - 1), ty = U.clamp(Math.floor(y), 0, h - 1); return so[ty * w + tx]; };
      for (const s of list) {
        const id = s.id;
        for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const tx = U.clamp(i - 1, 0, w - 1), ty = U.clamp(j - 1, 0, h - 1); F[j * gw + i] = so[ty * w + tx] === id ? 1 : 0; }
        for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const l = F[j * gw + Math.max(0, i - 1)], r = F[j * gw + Math.min(gw - 1, i + 1)]; Tm[j * gw + i] = (l + 2 * F[j * gw + i] + r) / 4; }
        for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const u = Tm[Math.max(0, j - 1) * gw + i], d = Tm[Math.min(gh - 1, j + 1) * gw + i]; B[j * gw + i] = (u + 2 * Tm[j * gw + i] + d) / 4; }
        const strong = new Path2D(), weak = new Path2D();
        let nStrong = 0, nWeak = 0;
        const own = s.team;
        const seg = (x1, y1, x2, y2, gx, gy) => {
          const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, gl = Math.hypot(gx, gy) || 1;
          const nb = secAt(mx - gx / gl * 0.7, my - gy / gl * 0.7);
          const nt = nb ? team[nb] : -9;
          let path;
          if (editor) path = strong;
          else if (own >= 0) path = (nt === own) ? weak : strong;
          else { if (nt >= 0) return; path = weak; }
          path.moveTo(x1, y1); path.lineTo(x2, y2);
          if (path === strong) nStrong++; else nWeak++;
        };
        for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
          const a = B[j * gw + i], bb = B[j * gw + i + 1], cc = B[(j + 1) * gw + i + 1], d = B[(j + 1) * gw + i];
          const code = (a > L ? 8 : 0) | (bb > L ? 4 : 0) | (cc > L ? 2 : 0) | (d > L ? 1 : 0);
          if (code === 0 || code === 15) continue;
          const x = i - 0.5, y = j - 0.5;
          const top = () => [x + (L - a) / (bb - a), y], right = () => [x + 1, y + (L - bb) / (cc - bb)];
          const bot = () => [x + (L - d) / (cc - d), y + 1], left = () => [x, y + (L - a) / (d - a)];
          const gx = ((bb + cc) - (a + d)) / 2, gy = ((d + cc) - (a + bb)) / 2;
          const S2 = (p, q) => seg(p[0], p[1], q[0], q[1], gx, gy);
          switch (code) {
            case 1: case 14: S2(left(), bot()); break;
            case 2: case 13: S2(bot(), right()); break;
            case 3: case 12: S2(left(), right()); break;
            case 4: case 11: S2(top(), right()); break;
            case 6: case 9: S2(top(), bot()); break;
            case 7: case 8: S2(left(), top()); break;
            case 5: S2(top(), right()); S2(left(), bot()); break;
            case 10: S2(left(), top()); S2(bot(), right()); break;
          }
        }
        if (editor) {
          c.strokeStyle = fill ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.28)'; c.lineWidth = fill ? 0.08 : 0.045; c.stroke(strong);
        } else if (own >= 0) {
          const T0 = SO.TEAMS[own];
          if (nStrong) {
            c.strokeStyle = T0.glow + '0.22)'; c.lineWidth = 0.34; c.stroke(strong);
            c.strokeStyle = T0.light; c.globalAlpha = 0.95; c.lineWidth = 0.085; c.stroke(strong); c.globalAlpha = 1;
          }
          if (nWeak) { c.strokeStyle = T0.glow + '0.38)'; c.lineWidth = 0.05; c.stroke(weak); }
        } else if (nWeak) {
          c.strokeStyle = 'rgba(255,255,255,0.3)'; c.lineWidth = 0.05; c.stroke(weak);
        }
      }
      this.secTex.needsUpdate = true;
    }

    /* ---------- Gebäude, Flaggen, Barrieren, Brücken ---------- */
    _bKey(b) { return b.kind + ':' + b.x + ':' + b.y; }
    _syncObjects() {
      const W = this.world;
      // Gebäude
      const seen = new Set();
      for (const b of W.buildings) {
        const k = this._bKey(b) + (b.alive ? '' : ':x');
        seen.add(k);
        let r = this.bld.get(k);
        if (!r) { r = this._makeBuilding(b); this.bld.set(k, r); this.worldGroup.add(r.group); }
        r.b = b;
        if (r.team !== b.team) { r.team = b.team; const tm = this.teamMat[b.team >= 0 ? b.team : -1]; for (const m of r.accents) m.material = tm.accent; for (const m of r.glows) m.material = tm.glow; }
      }
      for (const [k, r] of this.bld) if (!seen.has(k)) { this.worldGroup.remove(r.group); this.bld.delete(k); }
      // Barrieren
      const bs = new Set();
      for (const ba of W.barriers || []) {
        if (!ba.alive) continue;
        const k = ba.x + ':' + ba.y; bs.add(k);
        if (!this.bar.has(k)) { const g = this._makeBarrier(ba); this.bar.set(k, g); this.worldGroup.add(g); }
      }
      for (const [k, g] of this.bar) if (!bs.has(k)) { this.worldGroup.remove(g); this.bar.delete(k); }
      // Flaggen
      const fs = new Set();
      const flagList = [];
      for (const s of W.sectorList || []) if (s.flag && !s.isHQ) flagList.push({ k: 's' + s.id + ':' + s.flag.x + ':' + s.flag.y, x: s.flag.x, y: s.flag.y, team: s.team, label: s.id });
      for (const f of W.hqFlags || []) { const b = W.buildings[f.b]; if (b && b.alive) flagList.push({ k: 'h' + f.b, x: f.x, y: f.y, team: f.team, label: '★', hq: true }); }
      for (const f of flagList) {
        fs.add(f.k);
        let r = this.flg.get(f.k);
        if (!r) { r = this._makeFlag(f); this.flg.set(f.k, r); this.worldGroup.add(r.group); }
        r.f = f;
        if (r.team !== f.team) { r.team = f.team; const tm = this.teamMat[f.team >= 0 ? f.team : -1]; r.cloth.material = tm.cloth; r.ring.material = tm.ring; r.cap.material = tm.glow; }
      }
      for (const [k, r] of this.flg) if (!fs.has(k)) { this.worldGroup.remove(r.group); this.flg.delete(k); }
      // Brücken
      const comps = W.bridges && W.bridges.length ? W.bridges : this._bridgeCompsFromTerrain();
      const brs = new Set();
      for (const br of comps) {
        const k = br.tiles[0] + ':' + br.tiles.length + ':' + (br.state === undefined ? (W.terrain[br.tiles[0]] === T.BRIDGE ? 1 : 0) : br.state);
        brs.add(k);
        if (!this.brg.has(k)) { const g = this._makeBridge(br, k.endsWith(':1')); this.brg.set(k, g); this.worldGroup.add(g); }
      }
      for (const [k, g] of this.brg) if (!brs.has(k)) { this.worldGroup.remove(g); this.brg.delete(k); }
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
        tiles.sort((a, b) => a - b);
        out.push({ tiles, state: tiles.every(t => ter[t] === T.BRIDGE) ? 1 : 0 });
      }
      return out;
    }
    _mesh(geo, mat, pos, scl, rot, shadow) {
      const m = new THREE.Mesh(GEO[geo] || geo, mat);
      m.position.set(pos[0], pos[1], pos[2]);
      if (scl) m.scale.set(scl[0], scl[1], scl[2]);
      if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
      m.castShadow = shadow !== false; m.receiveShadow = true;
      return m;
    }
    _makeBuilding(b) {
      const M = this.mat, tm = this.teamMat[b.team >= 0 ? b.team : -1];
      const g = new THREE.Group();
      const r = { group: g, accents: [], glows: [], team: b.team, gun: null, radar: null };
      const acc = m => { m.material = tm.accent; r.accents.push(m); return m; };
      const glo = m => { m.material = tm.glow; r.glows.push(m); m.castShadow = false; return m; };
      const cx = b.x + b.w / 2, cz = b.y + b.h / 2;
      const gy = Math.max(0, this.heightAt(cx, cz));
      g.position.set(cx, gy, cz);
      const add = m => { g.add(m); return m; };
      if (!b.alive) {
        for (let i = 0; i < 6; i++) add(this._mesh('dod', M.rubble, [(U.hash2(i, b.x, 1) - 0.5) * b.w * 0.6, 0.12, (U.hash2(b.y, i, 2) - 0.5) * b.h * 0.6], [0.25 + U.hash2(i, i, 3) * 0.25, 0.18, 0.3]));
        add(this._mesh('box', M.dark, [0, 0.04, 0], [b.w * 0.8, 0.08, b.h * 0.8]));
        return r;
      }
      add(this._mesh('box', M.concreteDark, [0, 0.06, 0], [b.w - 0.08, 0.12, b.h - 0.08]));
      if (b.kind === 'hq') {
        add(this._mesh('cyl8', M.concrete, [0, 0.5, 0], [1.18, 0.76, 1.18], [0, Math.PI / 8, 0]));
        add(acc(this._mesh('cyl8', null, [0, 0.66, 0], [1.21, 0.12, 1.21], [0, Math.PI / 8, 0])));
        add(this._mesh('cyl8', M.metal, [0, 1.02, 0], [0.8, 0.32, 0.8], [0, Math.PI / 8, 0]));
        add(glo(this._mesh('cyl8', null, [0, 1.2, 0], [0.82, 0.05, 0.82], [0, Math.PI / 8, 0])));
        for (const [dx, dz] of [[-1.15, -1.15], [1.15, -1.15], [-1.15, 1.15], [1.15, 1.15]]) {
          add(this._mesh('box', M.metal, [dx, 0.35, dz], [0.22, 0.7, 0.22]));
          add(glo(this._mesh('box', null, [dx, 0.72, dz], [0.24, 0.06, 0.24])));
        }
        add(this._mesh('box', M.dark, [0, 0.4, 1.19], [0.7, 0.5, 0.08]));
        const radar = new THREE.Group(); radar.position.set(0.55, 1.2, -0.45);
        radar.add(this._mesh('cyl', M.metal, [0, 0.12, 0], [0.04, 0.24, 0.04]));
        radar.add(this._mesh('half', M.white, [0, 0.3, 0], [0.26, 0.05, 0.26], [Math.PI / 2, 0, 0]));
        g.add(radar); r.radar = radar;
        const gun = new THREE.Group(); gun.position.set(-0.15, 1.24, 0.1);
        gun.add(acc(this._mesh('cyl', null, [0, 0.1, 0], [0.26, 0.18, 0.26])));
        gun.add(this._mesh('box', M.dark, [0.42, 0.14, 0], [0.62, 0.09, 0.09]));
        gun.add(this._mesh('box', M.dark, [0.42, 0.14, 0.12], [0.62, 0.07, 0.07]));
        g.add(gun); r.gun = gun;
      } else if (b.kind === 'barracks') {
        add(this._mesh('box', M.concrete, [0, 0.36, 0], [1.6, 0.6, 1.3]));
        add(this._mesh('box', M.metal, [0, 0.72, 0], [1.66, 0.1, 1.36]));
        add(acc(this._mesh('box', null, [0, 0.5, 0.66], [1.62, 0.12, 0.02])));
        add(this._mesh('box', M.dark, [0, 0.22, 0.66], [0.4, 0.38, 0.03]));
        for (const x of [-0.55, 0.55]) add(glo(this._mesh('box', null, [x, 0.3, 0.66], [0.3, 0.08, 0.02])));
        add(this._mesh('box', M.metal, [0.45, 0.85, -0.25], [0.3, 0.16, 0.3]));
        add(acc(this._mesh('cyl', null, [-0.5, 0.95, -0.3], [0.03, 0.4, 0.03])));
      } else if (b.kind === 'factory') {
        add(this._mesh('half', M.metal, [0, 0.12, 0], [0.72, 1.55, 0.72], [0, 0, Math.PI / 2]));
        add(this._mesh('box', M.concrete, [0, 0.3, 0], [1.56, 0.36, 1.44]));
        add(this._mesh('box', M.dark, [0, 0.33, 0.73], [0.9, 0.5, 0.04]));
        for (let i = 0; i < 5; i++) add(this._mesh('box', i % 2 ? M.dark : M.hazard, [-0.36 + i * 0.18, 0.06, 0.78], [0.18, 0.05, 0.1]));
        add(acc(this._mesh('box', null, [0, 0.62, 0.72], [1.5, 0.08, 0.03])));
        add(this._mesh('cyl', M.concreteDark, [0.55, 0.95, -0.45], [0.11, 0.9, 0.11]));
        add(acc(this._mesh('cyl', null, [0.55, 1.3, -0.45], [0.12, 0.08, 0.12])));
      } else if (b.kind === 'lab') {
        add(this._mesh('cyl', M.concrete, [0, 0.25, 0], [0.85, 0.4, 0.85]));
        add(acc(this._mesh('cyl', null, [0, 0.42, 0], [0.87, 0.07, 0.87])));
        const dome = new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.glass);
        dome.position.set(0, 0.45, 0); g.add(dome);
        add(this._mesh('cyl', M.metal, [0.6, 0.6, 0.55], [0.03, 0.9, 0.03]));
        add(glo(this._mesh('sph', null, [0.6, 1.07, 0.55], [0.05, 0.05, 0.05])));
      } else if (b.kind === 'turret') {
        add(this._mesh('cyl', M.dark, [0, 0.2, 0], [0.4, 0.3, 0.4]));
        add(acc(this._mesh('cyl', null, [0, 0.37, 0], [0.42, 0.06, 0.42])));
        const gun = new THREE.Group(); gun.position.set(0, 0.42, 0);
        gun.add(this._mesh('box', M.metal, [0, 0.1, 0], [0.42, 0.2, 0.34]));
        gun.add(this._mesh('box', M.dark, [0.4, 0.12, 0.06], [0.5, 0.06, 0.06]));
        gun.add(this._mesh('box', M.dark, [0.4, 0.12, -0.06], [0.5, 0.06, 0.06]));
        gun.add(glo(this._mesh('box', null, [0.05, 0.21, 0], [0.12, 0.02, 0.12])));
        g.add(gun); r.gun = gun;
      }
      return r;
    }
    _makeBarrier(ba) {
      const g = new THREE.Group(), M = this.mat;
      g.position.set(ba.x + 0.5, Math.max(0, this.heightAt(ba.x + 0.5, ba.y + 0.5)), ba.y + 0.5);
      const rm = new THREE.MeshStandardMaterial({ color: col(this.pal.rockTop), roughness: 0.95, flatShading: true });
      for (const [x, z, s] of [[-0.18, 0.1, 0.32], [0.2, 0.12, 0.28], [0, -0.16, 0.3]]) g.add(this._mesh('dod', rm, [x, s * 0.6, z], [s, s * 1.1, s], [s, s * 3, 0]));
      for (const [x, z] of [[-0.42, -0.42], [0.42, 0.42]]) g.add(this._mesh('box', M.hazard, [x, 0.2, z], [0.06, 0.4, 0.06]));
      return g;
    }
    _makeFlag(f) {
      const tm = this.teamMat[f.team >= 0 ? f.team : -1];
      const g = new THREE.Group();
      g.position.set(f.x, Math.max(this.heightAt(f.x, f.y), 0), f.y);
      const ring = new THREE.Mesh(new THREE.RingGeometry(SO.C.FLAG_RADIUS - 0.06, SO.C.FLAG_RADIUS, 40), tm.ring);
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04; g.add(ring);
      g.add(this._mesh('cyl', this.mat.dark, [0, 0.05, 0], [0.16, 0.1, 0.16]));
      g.add(this._mesh('cyl', this.mat.white, [0, 0.7, 0], [0.022, 1.3, 0.022]));
      const cap = new THREE.Mesh(GEO.sph, tm.glow); cap.position.set(0, 1.37, 0); cap.scale.setScalar(0.045); g.add(cap);
      const cg = new THREE.PlaneGeometry(0.62, 0.38, 10, 4);
      cg.translate(0.31, 0, 0);
      const cloth = new THREE.Mesh(cg, tm.cloth);
      cloth.position.set(0.01, 1.15, 0); cloth.castShadow = true;
      g.add(cloth);
      return { group: g, cloth, ring, cap, team: f.team, base: cg.attributes.position.array.slice() };
    }
    _makeBridge(br, intact) {
      const W = this.world, w = W.w, g = new THREE.Group(), P = this.pal;
      let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (const t of br.tiles) { const x = t % w, y = (t / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const hor = (x1 - x0) >= (y1 - y0);
      const deck = new THREE.MeshStandardMaterial({ color: col(P.bridge), roughness: 0.75, metalness: 0.15 });
      const dark = new THREE.MeshStandardMaterial({ color: col(P.bridgeDark), roughness: 0.7, metalness: 0.3 });
      for (const t of br.tiles) {
        const x = t % w + 0.5, z = ((t / w) | 0) + 0.5;
        const k = hor ? x : z;
        if (intact) {
          g.add(this._mesh('box', deck, [x, BRIDGE_Y - 0.03, z], hor ? [1.02, 0.08, 0.92] : [0.92, 0.08, 1.02]));
          for (const s of [-1, 1]) g.add(this._mesh('box', dark, hor ? [x, BRIDGE_Y + 0.08, z + s * 0.44] : [x + s * 0.44, BRIDGE_Y + 0.08, z], hor ? [1.02, 0.05, 0.05] : [0.05, 0.05, 1.02]));
          if (Math.round(k * 2) % 3 === 0) for (const s of [-1, 1]) g.add(this._mesh('box', dark, hor ? [x, BRIDGE_Y + 0.04, z + s * 0.44] : [x + s * 0.44, BRIDGE_Y + 0.04, z], [0.05, 0.14, 0.05]));
        } else {
          for (const s of [-1, 1]) g.add(this._mesh('box', dark, hor ? [x, -0.2, z + s * 0.36] : [x + s * 0.36, -0.2, z], [0.14, 0.42, 0.14]));
          if (U.hash2(t, 3, 7) < 0.6) g.add(this._mesh('box', deck, [x + (U.hash2(t, 1, 1) - 0.5) * 0.3, WATER_Y + 0.02, z + (U.hash2(t, 2, 1) - 0.5) * 0.3], [0.5, 0.05, 0.22], [0.1, U.hash2(t, 4, 2) * 3, 0.15]));
        }
        if (Math.round(k) % 2 === 0) for (const s of [-1, 1]) g.add(this._mesh('cyl', dark, hor ? [x, -0.3, z + s * 0.38] : [x + s * 0.38, -0.3, z], [0.07, 0.6, 0.07]));
      }
      return g;
    }

    /* ---------- Einheiten (instanziert) ---------- */
    _um(type) {
      let r = this.unitMeshes[type];
      if (r) return r;
      const model = (UNIT_MODELS[type] || UNIT_MODELS.striker)();
      r = this.unitMeshes[type] = { model, cap: 0, parts: {} };
      this._allocUnit(r, 32);
      return r;
    }
    _allocUnit(r, cap) {
      for (const k of Object.keys(r.parts)) { this.worldGroup.remove(r.parts[k]); r.parts[k].dispose(); }
      r.parts = {};
      r.cap = cap;
      const M = this.mat;
      const mk = (name, geo, mat, shadow) => {
        if (!geo) return;
        const m = new THREE.InstancedMesh(geo, mat, cap);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.frustumCulled = false; m.castShadow = !!shadow; m.receiveShadow = shadow !== false;
        m.count = 0; m.userData.sharedGeo = true;
        if (mat === M.unitTeam) { m.setColorAt(0, this.teamCol[0]); }
        this.worldGroup.add(m);
        r.parts[name] = m;
      };
      const md = r.model;
      mk('hT', md.hull.team, M.unitTeam, true); mk('hN', md.hull.neutral, M.unitNeutral, true); mk('hG', md.hull.glow, M.unitGlow, false);
      mk('tT', md.turret.team, M.unitTeam, true); mk('tN', md.turret.neutral, M.unitNeutral, true); mk('tG', md.turret.glow, M.unitGlow, false);
    }
    _initUnitExtras() {
      if (this.ux) return;
      const M = this.mat;
      const cap = 400;
      const disc = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), M.disc, cap);
      disc.frustumCulled = false; disc.count = 0; disc.renderOrder = 3; disc.setColorAt(0, this.teamCol[0]);
      const ring = new THREE.InstancedMesh(new THREE.RingGeometry(0.86, 1, 32).rotateX(-Math.PI / 2), M.ring, 200);
      ring.frustumCulled = false; ring.count = 0; ring.renderOrder = 4; ring.setColorAt(0, new THREE.Color(1, 1, 1));
      const drone = new THREE.InstancedMesh(merge([prep(GEO.box, '#ffffff', [0, 0, 0], null, [0.12, 0.03, 0.12]), prep(GEO.box, '#bbbbbb', [0, 0, 0], null, [0.26, 0.015, 0.03]), prep(GEO.box, '#bbbbbb', [0, 0, 0], null, [0.03, 0.015, 0.26])]), M.unitTeam, 60);
      drone.frustumCulled = false; drone.count = 0; drone.castShadow = true; drone.setColorAt(0, this.teamCol[0]);
      this.ux = { disc, ring, drone };
      this.scene.add(disc); this.scene.add(ring); this.scene.add(drone);
    }
    _drawUnits(alpha, o) {
      const W = this.world, myTeam = o.myTeam === undefined ? 0 : o.myTeam;
      this._initUnitExtras();
      for (const k of Object.keys(this.unitMeshes)) { const r = this.unitMeshes[k]; for (const p of Object.values(r.parts)) p.count = 0; r.n = 0; if (r.ghost) for (const p of Object.values(r.ghost)) p.count = 0; r.gn = 0; }
      const ux = this.ux;
      ux.disc.count = 0; ux.ring.count = 0; ux.drone.count = 0;
      const M = new THREE.Matrix4(), Mt = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new V3(1, 1, 1), Pp = new V3(), up = new V3(0, 1, 0);
      const v = this.view;
      const sel = o.selection;
      this.vis = [];
      for (const u of W.units) {
        if (u.dead || u.boarded) continue;
        const x = u.px + (u.x - u.px) * alpha, y = u.py + (u.y - u.py) * alpha;
        if (v && (x < v.x0 - 2 || x > v.x1 + 2 || y < v.y0 - 2 || y > v.y1 + 2)) continue;
        if (u.cloaked && u.team !== myTeam && !(u.det & (1 << myTeam)) && !o.revealAll) continue;
        const d = u.def;
        const r = this._um(u.type);
        const ghost = u.cloaked && u.team === myTeam;
        const z = (u.pz || 0) + ((u.z || 0) - (u.pz || 0)) * alpha;
        const ang = u.pangle !== undefined ? U.angleLerp(u.pangle, u.angle, alpha) : u.angle;
        const aim = u.paim !== undefined ? U.angleLerp(u.paim, u.aim, alpha) : u.aim;
        let gy = this._groundY(x, y, d.nav) + z * 0.9;
        if (d.cls === 'inf' && u.moving && z < 0.05) gy += Math.abs(Math.sin(this.time * 11 + u.id)) * 0.025;
        if (d.nav === 'hover') gy += Math.sin(this.time * 3 + u.id) * 0.02;
        const team = u.crew === false ? -1 : u.team;
        this.vis.push({ u, x, y, gy, team });
        // Rumpf (Modelle leicht vergrößert für bessere Lesbarkeit)
        const usc = d.cls === 'inf' ? 1.5 : 1.22;
        S.set(usc, usc, usc);
        Q.setFromAxisAngle(up, -ang); Pp.set(x, gy, y); M.compose(Pp, Q, S);
        Q.setFromAxisAngle(up, -aim); Mt.compose(Pp, Q, S);
        S.set(1, 1, 1);
        let set = r.parts, idx;
        if (ghost) {
          if (!r.ghost) this._allocGhost(r);
          set = r.ghost; idx = r.gn++;
          if (idx >= r.gcap) { this._allocGhost(r, r.gcap * 2); continue; }
        } else {
          idx = r.n++;
          if (idx >= r.cap) { this._allocUnit(r, r.cap * 2); return this._drawUnits(alpha, o); }
        }
        const tcol = this.teamCol[team] || this.teamCol['-1'];
        for (const [k, m] of Object.entries(set)) {
          m.setMatrixAt(idx, k[0] === 'h' ? M : Mt);
          if (k[1] === 'T') m.setColorAt(idx, tcol);
          m.count = idx + 1;
        }
        // Team-Scheibe & Auswahl
        if (ux.disc.count < 400) {
          const rr = d.radius * 1.25;
          Pp.set(x, this._groundY(x, y, d.nav) + 0.025, y); Q.identity(); S.set(rr, 1, rr); M.compose(Pp, Q, S);
          ux.disc.setMatrixAt(ux.disc.count, M); ux.disc.setColorAt(ux.disc.count, tcol); ux.disc.count++;
          if (sel && sel.has(u.id) && ux.ring.count < 200) {
            const rs = d.radius + 0.16;
            S.set(rs, 1, rs); M.compose(Pp.setY(Pp.y + 0.01), Q, S);
            ux.ring.setMatrixAt(ux.ring.count, M); ux.ring.setColorAt(ux.ring.count, new THREE.Color(0.75, 1, 0.82)); ux.ring.count++;
          }
          S.set(1, 1, 1);
        }
        // Mini-Drohnen
        if (d.shield && ux.drone.count < 57) {
          for (let k = 0; k < 3; k++) {
            const a = this.time * 1.6 + k * 2.094 + u.id;
            Pp.set(x + Math.cos(a) * 0.75, gy + 0.85 + Math.sin(this.time * 3 + k) * 0.06, y + Math.sin(a) * 0.75);
            Q.setFromAxisAngle(up, -a); M.compose(Pp, Q, S);
            ux.drone.setMatrixAt(ux.drone.count, M); ux.drone.setColorAt(ux.drone.count, tcol); ux.drone.count++;
          }
        }
      }
      for (const r of Object.values(this.unitMeshes)) {
        for (const m of Object.values(r.parts)) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
        if (r.ghost) for (const m of Object.values(r.ghost)) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      }
      for (const m of [ux.disc, ux.ring, ux.drone]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    }
    _allocGhost(r, cap) {
      cap = cap || 8;
      if (r.ghost) for (const m of Object.values(r.ghost)) { this.worldGroup.remove(m); m.dispose(); }
      r.ghost = {}; r.gcap = cap;
      const md = r.model;
      for (const [k, geo] of [['hT', md.hull.team], ['hN', md.hull.neutral], ['tT', md.turret.team], ['tN', md.turret.neutral]]) {
        if (!geo) continue;
        const m = new THREE.InstancedMesh(geo, this.mat.ghost, cap);
        m.frustumCulled = false; m.count = 0; m.userData.sharedGeo = true;
        if (k[1] === 'T') m.setColorAt(0, this.teamCol[0]);
        this.worldGroup.add(m); r.ghost[k] = m;
      }
    }

    /* ============================ Effekte ============================ */
    _initFx() {
      const mk = (additive) => {
        const cap = 2600;
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(cap * 3), colr = new Float32Array(cap * 3), a = new Float32Array(cap), s = new Float32Array(cap);
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute('pcol', new THREE.BufferAttribute(colr, 3).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute('palpha', new THREE.BufferAttribute(a, 1).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute('psize', new THREE.BufferAttribute(s, 1).setUsage(THREE.DynamicDrawUsage));
        geo.setDrawRange(0, 0);
        const mat = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
          uniforms: { uScale: { value: 600 } },
          vertexShader: 'attribute vec3 pcol; attribute float palpha; attribute float psize; uniform float uScale; varying vec3 vC; varying float vA; void main(){ vC = pcol; vA = palpha; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = min(256.0, psize * uScale / -mv.z); gl_Position = projectionMatrix * mv; }',
          fragmentShader: (additive
            ? 'varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d)*2.0; float f = smoothstep(1.0, 0.0, r); f = f*f; gl_FragColor = vec4(vC * f * vA, 1.0); }'
            : 'varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d)*2.0; float f = pow(clamp(1.0 - r, 0.0, 1.0), 1.3); gl_FragColor = vec4(vC, f * vA); }')
        });
        if (additive) { mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneFactor; }
        const p = new THREE.Points(geo, mat);
        p.frustumCulled = false; p.renderOrder = additive ? 6 : 5;
        this.scene.add(p);
        return p;
      };
      this.fx = { add: mk(true), alpha: mk(false) };
      this.fx.pts = [this.fx.add, this.fx.alpha];
      // Decals (Brandflecken)
      const dc = document.createElement('canvas'); dc.width = dc.height = 64;
      const dctx = dc.getContext('2d');
      const grd = dctx.createRadialGradient(32, 32, 2, 32, 32, 31);
      grd.addColorStop(0, 'rgba(22,22,24,0.42)'); grd.addColorStop(0.5, 'rgba(26,26,28,0.2)'); grd.addColorStop(1, 'rgba(26,26,28,0)');
      dctx.fillStyle = grd; dctx.fillRect(0, 0, 64, 64);
      const dt = new THREE.CanvasTexture(dc);
      this.decalMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: dt, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 80);
      this.decalMesh.frustumCulled = false; this.decalMesh.count = 0; this.decalMesh.renderOrder = 2;
      this.scene.add(this.decalMesh);
      // Ringe & Strahlen (Pools)
      this.ringPool = [];
      for (let i = 0; i < 24; i++) {
        const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, toneMapped: false }));
        m.visible = false; m.renderOrder = 6; this.scene.add(m); this.ringPool.push(m);
      }
      this.beamPool = [];
      for (let i = 0; i < 8; i++) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x9ff8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
        m.visible = false; m.renderOrder = 6; this.scene.add(m); this.beamPool.push(m);
      }
    }
    _p(o) { if (this.parts.length < (this.quality === 'high' ? 2400 : 900)) this.parts.push(o); }
    _light(x, y, z, color, peak, dur) {
      let best = this.lights[0];
      for (const l of this.lights) if (this.time - l.userData.t0 > l.userData.dur) { best = l; break; }
      best.position.set(x, y, z); best.color.set(color);
      best.userData = { t0: this.time, dur, peak };
    }
    addEvents(evs, myTeam) {
      const W = this.world;
      if (!W || !this.ok) return;
      for (const e of evs) {
        switch (e[0]) {
          case 'f': {
            const wt = SO.WEAPON_LIST[e[6]], dur = Math.max(0.04, e[7] || 0.1);
            const sy = this._groundY(e[2], e[3]) + (wt === 'cannon' || wt === 'rail' ? 0.42 : 0.3);
            const ty = this._groundY(e[4], e[5]) + 0.22;
            this.tracers.push({ x: e[2], y: e[3], sy, tx: e[4], ty: e[5], tyy: ty, w: wt, t0: this.time, dur });
            if (wt !== 'emp') this._flash(e[2], sy, e[3], e[4], e[5], wt);
            if (wt === 'rail') this._beam(e[2], sy, e[3], e[4], ty, e[5]);
            break;
          }
          case 'h': {
            const wt = SO.WEAPON_LIST[e[3]], gy = this._groundY(e[1], e[2]);
            if (wt === 'rail') this._sparks(e[1], gy + 0.25, e[2], 14, [0.6, 0.97, 1]);
            else this._explode(e[1], gy, e[2], wt === 'cannon' ? 0.75 : 0.6);
            break;
          }
          case 'x': this._explode(e[1], this._groundY(e[1], e[2]), e[2], [0.35, 1.0, 1.5, 2.6][e[3]] || 0.5, e[3] === 0); break;
          case 'c': {
            const s = W.sectors[e[1]];
            if (s && s.flag) {
              this._ring(s.flag.x, this._groundY(s.flag.x, s.flag.y) + 0.06, s.flag.y, 3.4, tc(e[2], 'light'), 1.1);
              this.floaters.push({ x: s.flag.x, y: s.flag.y, h: 1.7, text: 'Sektor ' + e[1], color: tc(e[2], 'light'), t0: this.time, dur: 1.8 });
            }
            break;
          }
          case 'd': { const u = W.unitById && W.unitById.get(e[1]); if (u) { this.floaters.push({ x: u.x, y: u.y, h: 0.9, text: 'Fahrer ✕', color: '#ffd24a', t0: this.time, dur: 1.6 }); this._sparks(u.x, this._groundY(u.x, u.y) + 0.4, u.y, 8, [1, 0.9, 0.6]); } break; }
          case 'k': { const u = W.unitById && W.unitById.get(e[1]); if (u) { this._ring(u.x, this._groundY(u.x, u.y) + 0.05, u.y, 1.4, tc(e[2], 'light'), 0.7); this.floaters.push({ x: u.x, y: u.y, h: 0.9, text: 'Gekapert!', color: tc(e[2], 'light'), t0: this.time, dur: 1.6 }); } break; }
          case 'b': {
            const br = W.bridges[e[1]];
            if (br) for (const t of br.tiles) { const x = t % W.w + 0.5, y = ((t / W.w) | 0) + 0.5; if (e[2] === 0) { this._splash(x, y); this._explode(x, BRIDGE_Y, y, 0.7); } else this._sparkle(x, BRIDGE_Y + 0.2, y, [1, 0.9, 0.5]); }
            break;
          }
          case 'r': { const ba = W.barriers[e[1]]; if (ba) this._debris(ba.x + 0.5, 0.3, ba.y + 0.5, 14, [0.55, 0.5, 0.45]); break; }
          case 'e':
            this._ring(e[1], this._groundY(e[1], e[2]) + 0.1, e[2], 1.9, '#6fdcff', 0.6);
            this._sparks(e[1], this._groundY(e[1], e[2]) + 0.3, e[2], 18, [0.55, 0.88, 1]);
            this._light(e[1], 1, e[2], 0x66ccff, 6, 0.35);
            break;
          case 'j': { const u = W.unitById && W.unitById.get(e[1]); if (u) this._dust(u.x, this._groundY(u.x, u.y), u.y, 10); break; }
          case 'p': this._sparkle(e[1], this._groundY(e[1], e[2]) + 0.3, e[2], [0.55, 1, 0.7]); break;
          case 's': { const u = W.unitById && W.unitById.get(e[1]); if (u) this._ring(u.x, this._groundY(u.x, u.y) + 0.04, u.y, 0.9, tc(e[2], 'light'), 0.5); break; }
          case 't': if (e[2] === 1) { const b = W.buildings[e[1]]; if (b) this._sparkle(b.cx, 0.6, b.cy, [0.55, 1, 0.7]); } break;
        }
      }
    }
    _flash(x, y, z, tx, tz, wt) {
      const a = Math.atan2(tz - z, tx - x);
      const big = wt === 'cannon' || wt === 'rail' || wt === 'rocket';
      const fx = x + Math.cos(a) * (big ? 0.55 : 0.3), fz = z + Math.sin(a) * (big ? 0.55 : 0.3);
      this._p({ add: 1, x: fx, y, z: fz, t0: this.time, dur: big ? 0.12 : 0.06, s0: big ? 0.9 : 0.4, s1: big ? 1.3 : 0.5, c: wt === 'rail' ? [0.7, 1, 1] : [1, 0.85, 0.5], a0: 1.6 });
      if (wt === 'cannon') {
        this._light(fx, y + 0.2, fz, 0xffbb66, 4, 0.12);
        for (let k = 0; k < 4; k++) this._p({ x: fx, y, z: fz, vx: Math.cos(a) * 0.8 + (Math.random() - 0.5) * 0.5, vy: 0.3 + Math.random() * 0.3, vz: Math.sin(a) * 0.8 + (Math.random() - 0.5) * 0.5, t0: this.time, dur: 0.9, s0: 0.25, s1: 0.8, c: [0.7, 0.7, 0.7], a0: 0.5, drag: 0.92 });
      }
    }
    _beam(x, y, z, tx, ty, tz) {
      const m = this.beamPool.find(b => !b.visible) || this.beamPool[0];
      const dx = tx - x, dy = ty - y, dz = tz - z, L = Math.hypot(dx, dy, dz) || 1;
      m.position.set((x + tx) / 2, (y + ty) / 2, (z + tz) / 2);
      m.scale.set(L, 0.04, 0.04);
      m.rotation.set(0, -Math.atan2(dz, dx), Math.asin(dy / L));
      m.visible = true; m.userData = { t0: this.time, dur: 0.25 };
      this.beams.push(m);
      this._light(tx, ty + 0.2, tz, 0x88f6ff, 5, 0.2);
    }
    _explode(x, y, z, size, small) {
      const n = small ? 6 : Math.round(10 + size * 12);
      if (!small) {
        this._p({ add: 1, x, y: y + 0.2 * size, z, t0: this.time, dur: 0.22 + size * 0.08, s0: size * 2.2, s1: size * 3.2, c: [1, 0.85, 0.55], a0: 1.8 });
        this._light(x, y + 0.6 * size, z, 0xffa040, 5 + size * 5, 0.25 + size * 0.15);
        this._decal(x, z, size * 0.9);
        this._debris(x, y + 0.1, z, Math.round(size * 7), [0.25, 0.23, 0.22]);
        this._ring(x, y + 0.05, z, size * 1.6, '#ffcf8a', 0.35);
      }
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283, sp = (0.3 + Math.random()) * size * 1.4;
        this._p({ add: small ? 0 : 1, x, y: y + 0.15, z, vx: Math.cos(a) * sp, vy: (0.4 + Math.random() * 0.9) * size, vz: Math.sin(a) * sp, t0: this.time, dur: 0.35 + Math.random() * 0.35, s0: size * (0.4 + Math.random() * 0.4), s1: size * 0.15, c: small ? [0.72, 0.71, 0.69] : [1, 0.6, 0.2], a0: small ? 0.4 : 1.4, drag: 0.9, fire: !small });
      }
      for (let i = 0; i < (small ? 2 : 3 + size * 3); i++) {
        const a = Math.random() * 6.283;
        this._p({ x: x + Math.cos(a) * 0.2 * size, y: y + 0.2, z: z + Math.sin(a) * 0.2 * size, vx: Math.cos(a) * 0.25, vy: 0.4 + Math.random() * 0.4, vz: Math.sin(a) * 0.25, t0: this.time + Math.random() * 0.15, dur: 1.2 + Math.random() * 1.1, s0: size * 0.5, s1: size * 1.5, c: small ? [0.72, 0.69, 0.62] : [0.5, 0.49, 0.47], a0: small ? 0.3 : 0.36, drag: 0.96 });
      }
    }
    _sparks(x, y, z, n, c) { for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, sp = 1.5 + Math.random() * 2.5; this._p({ add: 1, x, y, z, vx: Math.cos(a) * sp, vy: 1 + Math.random() * 2, vz: Math.sin(a) * sp, grav: 6, t0: this.time, dur: 0.3 + Math.random() * 0.3, s0: 0.09, s1: 0.03, c, a0: 1.5 }); } }
    _sparkle(x, y, z, c) { for (let i = 0; i < 4; i++) this._p({ add: 1, x: x + (Math.random() - 0.5) * 0.7, y: y + Math.random() * 0.2, z: z + (Math.random() - 0.5) * 0.7, vy: 0.7, t0: this.time + i * 0.07, dur: 0.7, s0: 0.16, s1: 0.04, c, a0: 1.3 }); }
    _dust(x, y, z, n) { for (let i = 0; i < n; i++) { const a = Math.random() * 6.283; this._p({ x, y: y + 0.05, z, vx: Math.cos(a) * 1.3, vy: 0.2, vz: Math.sin(a) * 1.3, t0: this.time, dur: 0.6, s0: 0.25, s1: 0.6, c: [0.78, 0.72, 0.6], a0: 0.5, drag: 0.9 }); } }
    _debris(x, y, z, n, c) { for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, sp = 1 + Math.random() * 2.2; this._p({ x, y, z, vx: Math.cos(a) * sp, vy: 2 + Math.random() * 3, vz: Math.sin(a) * sp, grav: 10, bounce: 1, t0: this.time, dur: 1.1, s0: 0.1, s1: 0.08, c, a0: 1 }); } }
    _splash(x, z) { for (let i = 0; i < 6; i++) { const a = Math.random() * 6.283; this._p({ x, y: WATER_Y, z, vx: Math.cos(a) * 1.1, vy: 2.5 + Math.random() * 2, vz: Math.sin(a) * 1.1, grav: 9, t0: this.time, dur: 0.8, s0: 0.14, s1: 0.06, c: [0.9, 0.97, 1], a0: 0.9 }); } this._ring(x, WATER_Y + 0.02, z, 1, '#e9f8ff', 0.6); }
    _decal(x, z, r) {
      this.decals.push({ x, z, r: r * (0.55 + Math.random() * 0.3), t0: this.time, rot: Math.random() * 3, y: this.heightAt(x, z) });
      if (this.decals.length > 80) this.decals.shift();
    }
    _ring(x, y, z, r, color, dur) {
      const m = this.ringPool.find(q => !q.visible) || this.ringPool[0];
      m.visible = true; m.position.set(x, y, z); m.material.color.set(color);
      m.userData = { t0: this.time, dur, r };
      this.rings.push(m);
    }
    addMarker(x, y, kind) { this._ring(x, this._groundY(x, y) + 0.05, y, 0.55, kind === 'attack' ? '#ff6b6b' : kind === 'special' ? '#ffd24a' : '#8dffb0', 0.6); }
    addPing(x, y, team, label) { this.pings.push({ x, y, team, label: label || '', t0: this.time }); if (this.pings.length > 8) this.pings.shift(); }

    update(dt) {
      this.time += dt;
      const now = this.time;
      // Raketen-Rauchspur
      for (const tr of this.tracers) {
        if (tr.w !== 'rocket') continue;
        const p = (now - tr.t0) / tr.dur;
        if (p < 0 || p > 1 || Math.random() > 0.7) continue;
        this._p({ x: tr.x + (tr.tx - tr.x) * p, y: tr.sy + (tr.tyy - tr.sy) * p, z: tr.y + (tr.ty - tr.y) * p, vy: 0.15, t0: now, dur: 0.7, s0: 0.12, s1: 0.4, c: [0.75, 0.75, 0.75], a0: 0.45 });
      }
      this.tracers = this.tracers.filter(t => now - t.t0 < t.dur);
      let j = 0;
      for (const p of this.parts) {
        if (now - p.t0 > p.dur) continue;
        if (now >= p.t0) {
          const dr = p.drag || 1;
          if (p.vx) { p.x += p.vx * dt; p.vx *= dr; }
          if (p.vz) { p.z += p.vz * dt; p.vz *= dr; }
          if (p.vy) { p.y += p.vy * dt; p.vy -= (p.grav || 0) * dt; p.vy *= (p.grav ? 1 : dr); }
          if (p.bounce && p.y < 0.02) { p.y = 0.02; p.vy = Math.abs(p.vy) * 0.3; p.vx *= 0.6; p.vz *= 0.6; }
        }
        this.parts[j++] = p;
      }
      this.parts.length = j;
      this.floaters = this.floaters.filter(f => now - f.t0 < f.dur);
      this.pings = this.pings.filter(p => now - p.t0 < 4);
      this.decals = this.decals.filter(d => now - d.t0 < 30);
      this.rings = this.rings.filter(m => { const u = m.userData; const f = (now - u.t0) / u.dur; if (f >= 1) { m.visible = false; return false; } const s = u.r * (0.25 + f * 0.75); m.scale.set(s, 1, s); m.material.opacity = (1 - f) * (1 - f) * 0.75; return true; });
      this.beams = this.beams.filter(m => { const f = (now - m.userData.t0) / m.userData.dur; if (f >= 1) { m.visible = false; return false; } m.material.opacity = 1 - f; return true; });
      for (const l of this.lights) { const u = l.userData, f = (now - u.t0) / u.dur; l.intensity = f >= 1 || f < 0 ? 0 : u.peak * (1 - f) * (1 - f); }
    }
    _writeFx() {
      const now = this.time;
      const fills = [{ p: this.fx.add, n: 0 }, { p: this.fx.alpha, n: 0 }];
      const push = (add, x, y, z, s, r, g, b, a) => {
        const F = fills[add ? 0 : 1];
        if (F.n >= 2600) return;
        const geo = F.p.geometry, i = F.n++;
        geo.attributes.position.array[i * 3] = x; geo.attributes.position.array[i * 3 + 1] = y; geo.attributes.position.array[i * 3 + 2] = z;
        geo.attributes.pcol.array[i * 3] = r; geo.attributes.pcol.array[i * 3 + 1] = g; geo.attributes.pcol.array[i * 3 + 2] = b;
        geo.attributes.palpha.array[i] = a; geo.attributes.psize.array[i] = s;
      };
      for (const p of this.parts) {
        if (now < p.t0) continue;
        const f = (now - p.t0) / p.dur;
        const s = p.s0 + (p.s1 - p.s0) * f;
        let c = p.c;
        if (p.fire) c = [1, 0.85 - f * 0.55, 0.45 - f * 0.4];
        push(p.add, p.x, p.y, p.z, s, c[0], c[1], c[2], p.a0 * (1 - f) * (p.add ? 1 : (f < 0.1 ? f * 10 : 1)));
      }
      // Projektile
      for (const t of this.tracers) {
        const p = (now - t.t0) / t.dur;
        if (p < 0 || p > 1) continue;
        const X = k => t.x + (t.tx - t.x) * k, Y = k => t.sy + (t.tyy - t.sy) * k, Z = k => t.y + (t.ty - t.y) * k;
        if (t.w === 'bullet') { for (let k = 0; k < 4; k++) { const q = Math.max(0, p - k * 0.05); push(1, X(q), Y(q), Z(q), 0.12 - k * 0.02, 1, 0.86, 0.5, 1.4 - k * 0.3); } }
        else if (t.w === 'sniper') { for (let k = 0; k < 8; k++) { const q = Math.max(0, p - k * 0.04); push(1, X(q), Y(q), Z(q), 0.1, 0.8, 0.97, 1, 1.5 - k * 0.17); } }
        else if (t.w === 'rocket') { push(1, X(p), Y(p), Z(p), 0.32, 1, 0.6, 0.25, 1.6); push(1, X(p), Y(p), Z(p), 0.12, 1, 1, 0.9, 2); }
        else if (t.w === 'cannon') { push(1, X(p), Y(p) + Math.sin(p * Math.PI) * 0.25, Z(p), 0.26, 1, 0.75, 0.4, 1.5); }
        else if (t.w === 'emp') { const h = Math.sin(p * Math.PI) * 1.1; push(1, X(p), Y(p) + h, Z(p), 0.45, 0.35, 0.8, 1, 1.3); push(1, X(p), Y(p) + h, Z(p), 0.15, 0.9, 1, 1, 2); }
      }
      for (const F of fills) {
        const g = F.p.geometry;
        g.setDrawRange(0, F.n);
        for (const k of ['position', 'pcol', 'palpha', 'psize']) { g.attributes[k].needsUpdate = true; g.attributes[k].clearUpdateRanges && g.attributes[k].clearUpdateRanges(); }
      }
      // Decals
      const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new V3(), Pp = new V3();
      let n = 0;
      for (const d of this.decals) {
        const a = Math.max(0, 1 - (now - d.t0) / 30);
        Q.setFromAxisAngle(_v.set(0, 1, 0), d.rot); S.set(d.r * 2 * (0.6 + 0.4 * a), 1, d.r * 2 * (0.6 + 0.4 * a)); Pp.set(d.x, Math.max(d.y, WATER_Y) + 0.03, d.z);
        M.compose(Pp, Q, S); this.decalMesh.setMatrixAt(n++, M);
      }
      this.decalMesh.count = n; this.decalMesh.instanceMatrix.needsUpdate = true;
    }

    /* ============================== Zeichnen ============================== */
    draw(alpha, o) {
      o = o || {};
      if (!this.ok) return;
      const W = this.world;
      this.frame = (this.frame || 0) + 1;
      if (!W) { this.gl.render(this.scene, this.camera); return; }
      this.pitch = o.editor ? PITCH_ED : PITCH;
      // Welt-Änderungen
      if ((W.terrainVersion || 0) !== this._tv) { this._tv = W.terrainVersion || 0; this._bridgeDirty = true; }
      if (this._dirty && (!this._dirtyT || performance.now() - this._dirtyT > 120)) { const d = this._dirty; this._dirty = null; this._dirtyT = performance.now(); this._updateTerrainRegion(d[0], d[1], d[2], d[3]); }
      const secMode = o.editor ? (o.editor === 'sec' ? 'sec' : 'edit') : 'game';
      const secSig = (W.sectorVersion || 0) + '|' + (W.sectorList || []).map(s => s.team).join(',') + '|' + secMode;
      if (secSig !== this._sv) { this._sv = secSig; this._paintSectors(secMode); }
      this._syncObjects();
      this._updateCamera();
      this._computeView();
      // Sonne & Schatten folgen der Kamera
      const c = this.cam, ext = Math.max(this.view.x1 - this.view.x0, this.view.y1 - this.view.y0) * 0.62 + 4;
      this.sun.position.set(c.x - 14, 24, c.y - 10);
      this.sun.target.position.set(c.x, 0, c.y);
      const sc = this.sun.shadow.camera;
      sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 70;
      sc.updateProjectionMatrix();
      // Animationen
      for (const r of this.bld.values()) {
        if (r.radar) r.radar.rotation.y = this.time * 1.2;
        if (r.gun && r.b) r.gun.rotation.y = -(r.b.aim || 0);
      }
      for (const r of this.flg.values()) {
        const arr = r.cloth.geometry.attributes.position.array, base = r.base;
        for (let i = 0; i < arr.length; i += 3) {
          const x = base[i];
          arr[i + 2] = Math.sin(this.time * 4 + x * 9 + r.f.x) * 0.06 * x / 0.62;
          arr[i + 1] = base[i + 1] + Math.sin(this.time * 3 + x * 6) * 0.015 * x;
        }
        r.cloth.geometry.attributes.position.needsUpdate = true;
        r.cloth.geometry.computeVertexNormals();
      }
      if (this.waterMat) this.waterMat.uniforms.uTime.value = this.time;
      this._drawUnits(alpha, o);
      this._writeFx();
      this.gl.render(this.scene, this.camera);
      this._overlay(alpha, o);
    }
    _computeView() {
      const pts = [[0, 0], [this.W, 0], [this.W, this.H], [0, this.H]].map(([sx, sy]) => {
        this.ray.setFromCamera({ x: sx / this.W * 2 - 1, y: -(sy / this.H * 2 - 1) }, this.camera);
        const p = this.ray.ray.intersectPlane(this.plane, new V3());
        return p ? [p.x, p.z] : [this.cam.x, this.cam.y - 60];
      });
      this.viewPoly = pts;
      this.view = { x0: Math.min(...pts.map(p => p[0])), x1: Math.max(...pts.map(p => p[0])), y0: Math.min(...pts.map(p => p[1])), y1: Math.max(...pts.map(p => p[1])) };
      this.px = 1 / this.cam.zoom;
    }

    /* ---------------------------- 2D-Overlay ---------------------------- */
    _overlay(alpha, o) {
      const ctx = this.octx, k = this.odpr, W = this.world;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.ov.width, this.ov.height);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      const myTeam = o.myTeam === undefined ? 0 : o.myTeam;
      const zoom = this.cam.zoom;
      // Einheiten: Lebensbalken & Hinweise
      for (const it of this.vis || []) {
        const u = it.u, d = u.def;
        const [sx, sy, sz] = this.worldToScreen(it.x, it.y, it.gy + (d.cls === 'veh' ? 0.75 : 0.6));
        if (sz > 1) continue;
        const sel = o.selection && o.selection.has(u.id);
        if (u.team < 0) {
          if (zoom >= 14) this._badge(ctx, sx, sy - 4, 'LEER', '#ffd24a');
        } else if (sel || u.hp < u.maxHp * 0.999) {
          const bw = Math.max(18, Math.min(46, (d.cls === 'veh' ? 0.9 : 0.55) * zoom));
          this._bar(ctx, sx, sy - 6, bw, u.hp / u.maxHp, u.team);
        }
        if (u.cargoN > 0) { ctx.fillStyle = '#fff'; for (let q = 0; q < u.cargoN; q++) { ctx.beginPath(); ctx.arc(sx - 6 + q * 6, sy + 2, 2.2, 0, 6.283); ctx.fill(); } }
        if (u.stun > 0) this._zap(ctx, sx, sy + 10, 14);
        if (d.jump && sel && u.jumpCd > 0 && u.team === myTeam) { ctx.strokeStyle = 'rgba(255,200,80,0.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy + 12, 9, -Math.PI / 2, -Math.PI / 2 + 6.283 * (1 - u.jumpCd / d.jump.cd)); ctx.stroke(); }
      }
      // Gebäude: Lebensbalken, Produktion, Sammelpunkt
      for (const b of W.buildings) {
        const hgt = b.kind === 'hq' ? 1.7 : b.kind === 'turret' ? 0.9 : 1.25;
        const [sx, sy, sz] = this.worldToScreen(b.cx, b.cy, hgt);
        if (sz > 1 || sx < -60 || sy < -60 || sx > this.W + 60 || sy > this.H + 60) continue;
        if (b.def && b.def.hp && b.alive && b.hp < b.maxHp) this._bar(ctx, sx, sy - 6, Math.max(30, Math.min(80, b.w * zoom * 0.7)), b.hp / b.maxHp, b.team);
        if (b.kind === 'turret' && !b.alive && b.repair > 0) this._bar(ctx, sx, sy - 6, 34, b.repair, -2);
        if (b.kind === 'turret' && b.alive && b.team < 0 && zoom >= 18) this._badge(ctx, sx, sy - 2, 'inaktiv', '#d8d2c4');
        if (b.prod && b.alive && b.team >= 0 && (b.team === myTeam || o.showAllProd) && !o.editor) {
          const def = SO.UNITS[b.prod.type];
          const frac = Math.min(1, b.prod.t / def.build);
          const [bx, by] = this.worldToScreen(b.cx, b.y + b.h + 0.15, 0.05);
          const bw = Math.max(28, Math.min(70, b.w * zoom * 0.6));
          ctx.fillStyle = 'rgba(8,12,18,0.72)'; this._rr(ctx, bx - bw / 2 - 2, by - 3, bw + 4, 7, 3); ctx.fill();
          ctx.fillStyle = b.prod.blocked ? '#ff6b6b' : tc(b.team, 'light');
          this._rr(ctx, bx - bw / 2, by - 1, bw * frac, 3, 1.5); ctx.fill();
        }
        if (o.selBuilding === b.id) {
          const corners = [[b.x - 0.1, b.y - 0.1], [b.x + b.w + 0.1, b.y - 0.1], [b.x + b.w + 0.1, b.y + b.h + 0.1], [b.x - 0.1, b.y + b.h + 0.1]].map(([x, y]) => this.worldToScreen(x, y, 0.05));
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.setLineDash([7, 5]); ctx.lineDashOffset = -this.time * 20;
          ctx.beginPath(); corners.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
          if (b.rally) {
            const [ax, ay] = this.worldToScreen(b.cx, b.cy, 0.1), [rx, ry] = this.worldToScreen(b.rally.x, b.rally.y, 0.05);
            ctx.strokeStyle = tc(b.team, 'light'); ctx.setLineDash([6, 5]); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(rx, ry); ctx.stroke(); ctx.setLineDash([]);
            ctx.fillStyle = tc(b.team); ctx.beginPath(); ctx.arc(rx, ry, 6, 0, 6.283); ctx.fill();
          }
        }
      }
      // Flaggen-Nummern
      if (zoom >= 20 && !o.editor) {
        for (const r of this.flg.values()) {
          const [sx, sy, sz] = this.worldToScreen(r.f.x, r.f.y, 1.72);
          if (sz > 1) continue;
          ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(8,12,18,0.6)'; ctx.beginPath(); ctx.arc(sx, sy, 9, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.fillText(String(r.f.label), sx, sy + 0.5);
        }
      }
      // Schwebetexte
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const f of this.floaters) {
        const p = (this.time - f.t0) / f.dur;
        const [sx, sy] = this.worldToScreen(f.x, f.y, f.h + p * 0.8);
        ctx.globalAlpha = 1 - p * p;
        ctx.font = '800 15px system-ui, sans-serif';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.strokeText(f.text, sx, sy);
        ctx.fillStyle = f.color; ctx.fillText(f.text, sx, sy);
        ctx.globalAlpha = 1;
      }
      // Pings
      for (const p of this.pings) {
        const age = this.time - p.t0;
        const [sx, sy] = this.worldToScreen(p.x, p.y, 0.1);
        const colr = tc(p.team, 'light');
        for (let q = 0; q < 2; q++) {
          const f = ((age * 1.2 + q * 0.5) % 1);
          ctx.strokeStyle = colr; ctx.globalAlpha = (1 - f) * Math.max(0, 1 - age / 4); ctx.lineWidth = 3;
          ctx.beginPath(); ctx.ellipse(sx, sy, 8 + f * 34, (8 + f * 34) * 0.6, 0, 0, 6.283); ctx.stroke();
        }
        ctx.globalAlpha = Math.max(0, 1 - age / 4);
        ctx.fillStyle = colr; ctx.beginPath(); ctx.moveTo(sx, sy - 4); ctx.lineTo(sx - 9, sy - 22); ctx.lineTo(sx + 9, sy - 22); ctx.closePath(); ctx.fill();
        if (p.label) { ctx.font = '700 13px system-ui, sans-serif'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.strokeText(p.label, sx, sy - 32); ctx.fillStyle = '#fff'; ctx.fillText(p.label, sx, sy - 32); }
        ctx.globalAlpha = 1;
      }
      if (o.editorOverlay) o.editorOverlay(ctx, this);
      if (o.box) { const b = o.box; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.setLineDash([]); }
      if (o.lasso && o.lasso.length > 1) {
        ctx.beginPath(); ctx.moveTo(o.lasso[0][0], o.lasso[0][1]);
        for (const p of o.lasso) ctx.lineTo(p[0], p[1]);
        ctx.closePath(); ctx.fillStyle = 'rgba(120,220,255,0.12)'; ctx.fill();
        ctx.strokeStyle = '#8fe6ff'; ctx.lineWidth = 2; ctx.setLineDash([7, 5]); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    _rr(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
    }
    _bar(ctx, x, y, w, f, team) {
      f = U.clamp(f, 0, 1);
      ctx.fillStyle = 'rgba(8,12,18,0.75)'; this._rr(ctx, x - w / 2 - 2, y - 2, w + 4, 7, 3); ctx.fill();
      ctx.fillStyle = team === -2 ? '#7fe3ff' : f > 0.6 ? '#62e07e' : f > 0.3 ? '#ffd24a' : '#ff5a5a';
      this._rr(ctx, x - w / 2, y, Math.max(2, w * f), 3, 1.5); ctx.fill();
    }
    _badge(ctx, x, y, txt, colr) {
      ctx.font = '800 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(txt).width + 10;
      ctx.fillStyle = 'rgba(12,16,22,0.8)'; this._rr(ctx, x - w / 2, y - 8, w, 15, 4); ctx.fill();
      ctx.fillStyle = colr; ctx.fillText(txt, x, y);
    }
    _zap(ctx, x, y, r) {
      ctx.strokeStyle = 'rgba(140,230,255,0.95)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let q = 0; q < 3; q++) {
        let a = Math.random() * 6.283, px = x + Math.cos(a) * r * 0.3, py = y + Math.sin(a) * r * 0.3;
        ctx.moveTo(px, py);
        for (let s = 0; s < 3; s++) { a += (Math.random() - 0.5) * 1.5; px += Math.cos(a) * r * 0.3; py += Math.sin(a) * r * 0.3; ctx.lineTo(px, py); }
      }
      ctx.stroke();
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
      const P = this.pal || PAL.delta;
      if (!this._mmBase || this._mmBaseV !== (W.terrainVersion || 0)) {
        this._mmBaseV = W.terrainVersion || 0;
        const cv = document.createElement('canvas');
        cv.width = W.w; cv.height = W.h;
        const cc = cv.getContext('2d');
        const img = cc.createImageData(W.w, W.h);
        const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
        const cols = [hex(P.grass[0]), hex(P.water), hex(P.rockTop), hex(P.road), hex(P.swamp), hex(P.bridge), hex(P.shallow)];
        for (let i = 0; i < W.w * W.h; i++) { const cl = cols[W.terrain[i]]; img.data[i * 4] = cl[0]; img.data[i * 4 + 1] = cl[1]; img.data[i * 4 + 2] = cl[2]; img.data[i * 4 + 3] = 255; }
        cc.putImageData(img, 0, 0);
        this._mmBase = cv;
      }
      c.fillStyle = '#0b121a'; c.fillRect(0, 0, cw, chh);
      c.imageSmoothingEnabled = true;
      c.drawImage(this._mmBase, offx, offy, W.w * sc, W.h * sc);
      c.save();
      c.translate(offx, offy); c.scale(sc, sc);
      const so = W.sectorOf;
      for (const s of W.sectorList || []) {
        if (s.team < 0) continue;
        c.fillStyle = SO.TEAMS[s.team].glow + '0.35)';
        c.beginPath();
        for (let y = 0; y < W.h; y++) { let run = -1; for (let x = 0; x <= W.w; x++) { const inS = x < W.w && so[y * W.w + x] === s.id; if (inS && run < 0) run = x; if (!inS && run >= 0) { c.rect(run, y, x - run, 1); run = -1; } } }
        c.fill();
      }
      for (const b of W.buildings) {
        if (!b.alive && b.kind !== 'turret') continue;
        c.fillStyle = b.team >= 0 ? SO.TEAMS[b.team].light : '#ffffff';
        c.fillRect(b.x, b.y, b.w, b.h);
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
      if (this.viewPoly) {
        c.strokeStyle = '#ffffff'; c.lineWidth = 0.7;
        c.beginPath(); this.viewPoly.forEach((p, i) => i ? c.lineTo(U.clamp(p[0], -1, W.w + 1), U.clamp(p[1], -1, W.h + 1)) : c.moveTo(U.clamp(p[0], -1, W.w + 1), U.clamp(p[1], -1, W.h + 1))); c.closePath(); c.stroke();
      }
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

    /** 3D-gerendertes Einheiten-Icon für HUD-Buttons */
    unitIcon(type, team, px) {
      const key = type + ':' + team + ':' + px;
      if (this.iconCache.has(key)) return this._cloneCanvas(this.iconCache.get(key));
      const dpr = Math.min(G.devicePixelRatio || 1, 2);
      const S = Math.round(px * dpr);
      const out = document.createElement('canvas'); out.width = out.height = S;
      if (this.ok) {
        try {
          if (!this.iconR) {
            this.iconR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
            this.iconR.toneMapping = THREE.ACESFilmicToneMapping;
            this.iconScene = new THREE.Scene();
            this.iconScene.add(new THREE.HemisphereLight(0xdfefff, 0x3a3a3a, 1.6));
            const dl = new THREE.DirectionalLight(0xffffff, 2.6); dl.position.set(-2, 4, 3); this.iconScene.add(dl);
            this.iconCam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
          }
          const R = this.iconR;
          R.setPixelRatio(1); R.setSize(S, S, false);
          const md = (UNIT_MODELS[type] || UNIT_MODELS.striker)();
          const grp = new THREE.Group();
          const tmat = this.mat.unitTeam.clone(); tmat.color = this.teamCol[team] ? this.teamCol[team].clone() : this.teamCol['-1'].clone();
          for (const part of [md.hull, md.turret]) {
            if (part.team) grp.add(new THREE.Mesh(part.team, tmat));
            if (part.neutral) grp.add(new THREE.Mesh(part.neutral, this.mat.unitNeutral));
            if (part.glow) grp.add(new THREE.Mesh(part.glow, this.mat.unitGlow));
          }
          grp.rotation.y = 0.65;
          this.iconScene.add(grp);
          const inf = SO.UNITS[type].cls === 'inf';
          const dist = inf ? 0.95 : (type === 'titan' || type === 'drone' ? 2.3 : 1.9), hgt = inf ? 0.24 : 0.22;
          this.iconCam.position.set(0, hgt + dist * 0.55, dist * 0.85); this.iconCam.lookAt(0, hgt, 0);
          R.render(this.iconScene, this.iconCam);
          out.getContext('2d').drawImage(R.domElement, 0, 0, S, S);
          this.iconScene.remove(grp);
          tmat.dispose();
        } catch (e) { /* Icon optional */ }
      }
      out.style.width = px + 'px'; out.style.height = px + 'px';
      this.iconCache.set(key, out);
      return this._cloneCanvas(out);
    }
    _cloneCanvas(src) {
      const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
      c.getContext('2d').drawImage(src, 0, 0);
      c.style.width = src.style.width; c.style.height = src.style.height;
      return c;
    }
  }

  /* --------------------------- Hilfsfunktionen --------------------------- */
  /** Füllt die Fläche, in der das Feld B (Gitter gw×gh, Punkt (i,j) ↔ Welt (i-0.5, j-0.5)) über L liegt. */
  function msFill(path, B, gw, gh, L, wx0, wy0, wx1, wy1) {
    const i0 = Math.max(0, Math.floor(wx0)), i1 = Math.min(gw - 2, Math.ceil(wx1) + 1), j0 = Math.max(0, Math.floor(wy0)), j1 = Math.min(gh - 2, Math.ceil(wy1) + 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const a = B[j * gw + i], b = B[j * gw + i + 1], c = B[(j + 1) * gw + i + 1], d = B[(j + 1) * gw + i];
      const A = a > L, Bq = b > L, Cq = c > L, D = d > L;
      if (!A && !Bq && !Cq && !D) continue;
      const x = i - 0.5, y = j - 0.5;
      if (A && Bq && Cq && D) { path.rect(x, y, 1, 1); continue; }
      const p = [];
      if (A) p.push(x, y);
      if (A !== Bq) p.push(x + (L - a) / (b - a), y);
      if (Bq) p.push(x + 1, y);
      if (Bq !== Cq) p.push(x + 1, y + (L - b) / (c - b));
      if (Cq) p.push(x + 1, y + 1);
      if (Cq !== D) p.push(x + (L - d) / (c - d), y + 1);
      if (D) p.push(x, y + 1);
      if (D !== A) p.push(x, y + (L - a) / (d - a));
      path.moveTo(p[0], p[1]);
      for (let k = 2; k < p.length; k += 2) path.lineTo(p[k], p[k + 1]);
      path.closePath();
    }
  }
  function hexRGB(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  function hsl2rgb(h, s, l) {
    const f = n => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
    return [f(0), f(8), f(4)];
  }
  function smooth(a, b, x) { const t = U.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function noise2(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const s = t => t * t * (3 - 2 * t);
    const a = U.hash2(xi, yi, seed), b = U.hash2(xi + 1, yi, seed), c = U.hash2(xi, yi + 1, seed), d = U.hash2(xi + 1, yi + 1, seed);
    const u = s(xf), v = s(yf);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function makeGrain(n) {
    const cv = document.createElement('canvas'); cv.width = cv.height = n;
    const c = cv.getContext('2d');
    const img = c.createImageData(n, n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = 128 + (noise2(x * 0.08, y * 0.08, 1) - 0.5) * 70 + (noise2(x * 0.3, y * 0.3, 2) - 0.5) * 50 + (Math.random() - 0.5) * 40;
      const k = (y * n + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = U.clamp(v, 0, 255); img.data[k + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    return cv;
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
 *  Touch: 1 Finger ziehen = Karte verschieben (mit Schwung),
 *         Tippen = Auswahl/Kontext-Aktion, lange drücken = Ping,
 *         2 Finger = Pinch-Zoom & Verschieben, Knopf „Lasso“ = nächster
 *         Zug mit 1 Finger zeichnet ein Auswahl-Lasso
 *  Editor: 1 Finger/Linksklick = malen, 2 Finger/Rechtsklick-Ziehen = Kamera
 * Die Spiellogik bekommt nur semantische Ereignisse über this.h.*
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const U = SO.util;
  // Über diesen Elementen wird nicht am Rand gescrollt (Buttons, Panels, Minimap)
  const NO_EDGE = 'button, input, select, textarea, label, #minimap, #sel-panel, #fac-panel, .sheet, .ed-bottom, .dlg, #radio';

  class Controls {
    constructor(canvas, renderer) {
      this.cv = canvas;
      this.r = renderer;
      this.mode = 'off';
      this.h = {};
      this.touchSel = 'pan';      // 1 Finger = Karte verschieben; 'lasso' nur einmalig per Knopf
      this.fling = null;          // Nachschwung nach dem Wischen
      this.onLassoDone = null;
      this.edgeScroll = true;
      this.pointers = new Map();
      this.keys = new Set();
      this.mouse = { x: -1, y: -1, inside: false };
      this.edge = { x: -1, y: -1, on: false };   // Mausposition im ganzen Fenster (für Kanten-Scrolling)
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
      // Kanten-Scrolling: Position im gesamten Fenster verfolgen – auch über Leisten und Buttons
      document.addEventListener('pointermove', e => {
        if (e.pointerType !== 'mouse') return;
        this.edge.x = e.clientX; this.edge.y = e.clientY;
        this.edge.on = !(e.target && e.target.closest && e.target.closest(NO_EDGE));
      }, { passive: true });
      document.addEventListener('mouseout', e => {
        if (e.relatedTarget) return;
        // Maus hat das Fenster verlassen: am Rand „festhalten“, damit Überschießen weiter scrollt
        const W = G.innerWidth, H = G.innerHeight;
        this.edge.x = U.clamp(e.clientX, 0, W - 1); this.edge.y = U.clamp(e.clientY, 0, H - 1);
        const z = 26;
        this.edge.on = this.edge.x < z || this.edge.y < z || this.edge.x > W - z || this.edge.y > H - z;
      });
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
      G.addEventListener('blur', () => { this.keys.clear(); this.pointers.clear(); this.g = null; this.lasso = null; this.box = null; this.edge.on = false; });
    }

    _down(e) {
      if (this.mode === 'off') return;
      if (this.h.onAnyInput) this.h.onAnyInput();
      this.fling = null;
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
        cam.x -= (mx - g.mx) / cam.zoom; cam.y -= (my - g.my) / cam.zoom * (this.r.panY || 1);
        g.mx = mx; g.my = my;
        const target = g.z0 * d / Math.max(10, g.d0);
        this.r.zoomAt(mx, my, target / cam.zoom);
        return;
      }
      if (g.kind === 'mpan') {
        const dx = x - g.x0, dy = y - g.y0;
        if (Math.hypot(dx, dy) > 5) g.moved = true;
        if (g.moved) { this.r.cam.x = g.cx - dx / this.r.cam.zoom; this.r.cam.y = g.cy - dy / this.r.cam.zoom * (this.r.panY || 1); this.r.clampCam(); }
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
          else { g.kind = 'tpan'; g.x0 = x; g.y0 = y; g.cx = this.r.cam.x; g.cy = this.r.cam.y; g.hist = [{ t: performance.now(), x: this.r.cam.x, y: this.r.cam.y }]; }
        }
        return;
      }
      if (g.kind === 'lasso') {
        const l = this.lasso, last = l[l.length - 1];
        if (Math.hypot(x - last[0], y - last[1]) > 5) l.push([x, y]);
        return;
      }
      if (g.kind === 'tpan') {
        this.r.cam.x = g.cx - (x - g.x0) / this.r.cam.zoom; this.r.cam.y = g.cy - (y - g.y0) / this.r.cam.zoom * (this.r.panY || 1); this.r.clampCam();
        // Verlauf der letzten ~120 ms für den Nachschwung merken
        const now = performance.now();
        g.hist.push({ t: now, x: this.r.cam.x, y: this.r.cam.y });
        while (g.hist.length > 2 && now - g.hist[0].t > 120) g.hist.shift();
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
            else if (g.context && this.h.onContext) this.h.onContext(wx, wy, { shift: g.shift, ctrl: g.ctrl, touch: false, sx: x, sy: y });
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
          // Lasso gilt nur für einen Zug – danach wieder Karte verschieben
          this.touchSel = 'pan';
          if (this.onLassoDone) this.onLassoDone();
          break;
        case 'tpan': {
          const hs = g.hist, a = hs[0], z = hs[hs.length - 1], now = performance.now();
          const el = (z.t - a.t) / 1000;
          if (hs.length > 1 && now - z.t < 100 && el > 0.02) {
            let vx = (z.x - a.x) / el, vy = (z.y - a.y) / el;
            const vmax = 2600 / this.r.cam.zoom, v = Math.hypot(vx, vy);
            if (v > vmax) { vx *= vmax / v; vy *= vmax / v; }
            if (v > 2) this.fling = { vx, vy };
          }
          break;
        }
      }
      this.g = null;
    }
    _cancel(e) {
      this.pointers.delete(e.pointerId);
      if (this.g && this.g.kind === 'paint' && this.h.onPaintEnd) this.h.onPaintEnd();
      if (this.g && this.g.longT) clearTimeout(this.g.longT);
      this.g = null; this.lasso = null; this.box = null;
    }
    _overDialog() {
      // Kein Kanten-Scrolling, solange ein Dialog/Menü offen ist
      return !!document.querySelector('.overlay:not(.hidden)');
    }
    _tap(sx, sy, wx, wy, mods) {
      const now = performance.now();
      const dbl = now - this.lastTap.t < 320 && Math.hypot(sx - this.lastTap.x, sy - this.lastTap.y) < 24;
      this.lastTap = { t: dbl ? 0 : now, x: sx, y: sy };
      mods.double = dbl; mods.sx = sx; mods.sy = sy;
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
        const ed = this.edge;
        if (this.edgeScroll && ed.on && (!this.g || this.g.kind === 'mleft') && !this._overDialog() && (!document.hasFocus || document.hasFocus())) {
          const z = 26, W = G.innerWidth, H = G.innerHeight;
          const ramp = d => 1 + U.clamp((z - d) / z, 0, 1) * 1.2;   // je näher am Rand, desto schneller
          if (ed.x < z) vx -= ramp(ed.x);
          if (ed.x > W - 1 - z) vx += ramp(W - 1 - ed.x);
          if (ed.y < z) vy -= ramp(ed.y);
          if (ed.y > H - 1 - z) vy += ramp(H - 1 - ed.y);
        }
      }
      if (this.fling && this.mode !== 'off') {
        const f = this.fling;
        cam.x += f.vx * dt; cam.y += f.vy * dt;
        const decay = Math.exp(-dt * 4.5);
        f.vx *= decay; f.vy *= decay;
        this.r.clampCam();
        if (Math.hypot(f.vx, f.vy) < 0.3) this.fling = null;
      }
      if (vx || vy) {
        const sp = 760 / cam.zoom * dt * (k.has('ShiftLeft') || k.has('ShiftRight') ? 2 : 1);
        cam.x += vx * sp; cam.y += vy * sp * (this.r.panY || 1);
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
  const T = SO.T, U = SO.util;
  const $ = s => document.querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TCH = { g: T.GRASS, w: T.WATER, r: T.ROCK, s: T.ROAD, m: T.SWAMP };
  const secColor = s => SO.sectorColor ? SO.sectorColor(s) : '#333';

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
      this.autoSec = true;          // Sektorgrenzen automatisch aus Flaggen & Basen berechnen
      this.guideOpen = !(G.innerHeight && G.innerHeight < 600);
      this._bindUI();
    }

    /* ----------------------------- Öffnen ----------------------------- */
    newMap(size, biome, starter) {
      const s = SO.C.MAP_SIZES[size || 'M'];
      const w = s.w, h = s.h;
      const p = {
        v: 1, name: 'Neue Karte', biome: biome || 'delta', author: this.app.settings.name || '', w, h, decor: false,
        terrain: new Uint8Array(w * h), sector: new Uint8Array(w * h), flags: [], objects: [], units: []
      };
      if (starter) {
        // Grundaufbau: 2 Kommandozentralen, 5 Flaggen, je 3 Start-Einheiten
        const my = Math.floor(h / 2) - 1;
        p.objects.push({ k: 'hq', team: 0, x: 3, y: my }, { k: 'hq', team: 1, x: w - 6, y: my });
        p.flags.push({ x: Math.round(w * 0.25), y: Math.round(h * 0.3) }, { x: Math.round(w * 0.25), y: Math.round(h * 0.7) },
          { x: Math.round(w * 0.75), y: Math.round(h * 0.3) }, { x: Math.round(w * 0.75), y: Math.round(h * 0.7) }, { x: Math.round(w / 2), y: Math.round(h / 2) });
        p.units.push({ u: 'striker', team: 0, x: 8, y: my }, { u: 'striker', team: 0, x: 8, y: my + 2 }, { u: 'buggy', team: 0, x: 9, y: my + 1 },
          { u: 'striker', team: 1, x: w - 9, y: my }, { u: 'striker', team: 1, x: w - 9, y: my + 2 }, { u: 'buggy', team: 1, x: w - 10, y: my + 1 });
        SO.autoSectors(p);
      }
      return p;
    }
    /** Prüft, ob die Sektoren einer Karte genau der Automatik entsprechen */
    _isAuto(p) {
      if (!p.flags.length && !p.objects.some(o => o.k === 'hq')) return !p.sector.some(v => v);
      const c = SO.cloneParsed(p);
      SO.autoSectors(c);
      for (let i = 0; i < p.sector.length; i++) if (c.sector[i] !== p.sector[i]) return false;
      return true;
    }
    _recalcSectors(quiet) {
      const p = this.map;
      const n = SO.autoSectors(p);
      const total = p.flags.length + p.objects.filter(o => o.k === 'hq').length;
      this._secCh = true;
      if (!quiet && total > n) this.app.toast('Zu viele Flaggen: maximal 12 Sektoren (inkl. Kommandozentralen).', 'warn', 3500);
      return n;
    }
    open(mapData, id) {
      this.map = mapData ? SO.cloneParsed(SO.parseMap(mapData)) : this.newMap('M');
      this.id = id || null;
      this.autoSec = this._isAuto(this.map);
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
        w, h, biome: p.biome, decor: p.decor !== false, terrain: p.terrain, sectorOf: p.sector, blocked: occ, sectors, sectorList, buildings, barriers, bridges: [], units,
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
      else if (this.autoSec && !(this.cat === 'sector' && this.tool !== 'flag')) this._recalcSectors();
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
        if (this.autoSec) {
          this.autoSec = false;
          this.app.toast('Automatik aus – du malst die Sektorgrenzen jetzt selbst.', '', 3500);
          setTimeout(() => this._buildBar(), 0);
        }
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
      if (this.world.blocked[y * p.w + x]) { if (!quiet) this.app.toast('Hier steht schon ein Gebäude.', 'warn'); return; }
      if (p.flags.some(f => f.x === x && f.y === y)) {
        // Nochmal auf eine Flagge tippen = entfernen
        p.flags = p.flags.filter(f => !(f.x === x && f.y === y));
        this._changed = true;
        return;
      }
      if (this.autoSec) {
        // Automatik: jede Flagge bekommt ihr eigenes Gebiet – max. 12 inkl. Kommandozentralen
        if (p.flags.length + p.objects.filter(o => o.k === 'hq').length >= SO.C.MAX_SECTORS) { if (!quiet) this.app.toast('Maximal 12 Sektoren (inkl. Kommandozentralen) – erst eine Flagge entfernen.', 'warn', 3500); return; }
        p.flags.push({ x, y });
        this._changed = true;
        return;
      }
      const s = p.sector[y * p.w + x];
      p.flags = p.flags.filter(f => !(s && p.sector[f.y * p.w + f.x] === s));
      p.flags.push({ x, y });
      this._changed = true;
      if (!s && !quiet) this.app.toast('Flagge gesetzt – dieses Feld gehört noch zu keinem Sektor. Male es mit einem Sektor-Pinsel an oder schalte „Automatisch“ ein.', 'warn', 4500);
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
      this._snap();
      this.autoSec = true;
      const n = this._recalcSectors();
      this._secCh = false; this._sectorChanged(); this._world(false); this._refreshTop(); this._buildBar();
      this.app.toast('Automatik an' + (n ? ' – ' + n + ' Sektoren berechnet' : ' – setze jetzt Flaggen'), '', 3000);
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
      if (this.autoSec) SO.autoSectors(p);
      this.world.terrainVersion++; this.world.sectorVersion++;
      this._world(true);
      this.r.cam.zoom = Math.max(this.r.minZoom() * 1.05, 10); this.r.centerOn(p.w / 2, p.h / 2);
      this._refreshTop();
    }

    /* ------------------------------ Overlay ------------------------------ */
    draw() {
      this.r.draw(1, { myTeam: 0, editor: this.cat === 'sector' ? 'sec' : true, editorOverlay: (ctx, r) => this._overlay(ctx, r) });
    }
    _overlay(ctx, r) {
      // Zeichnet in Bildschirm-Koordinaten (3D-Projektion inkl. Geländehöhe)
      const p = this.map, W = this.world;
      const P = (x, y) => r.worldToScreen(x, y, Math.max(r.heightAt(x, y), -0.14) + 0.03);
      const walk = (pts, close) => {
        let first = true;
        for (let i = 0; i < pts.length - 1; i++) {
          const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
          const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2));
          for (let k = first ? 0 : 1; k <= n; k++) { const q = P(x1 + (x2 - x1) * k / n, y1 + (y2 - y1) * k / n); if (first) { ctx.moveTo(q[0], q[1]); first = false; } else ctx.lineTo(q[0], q[1]); }
        }
        if (close) ctx.closePath();
      };
      const rect = (x, y, w, h) => walk([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], true);
      if (r.cam.zoom >= 14) {
        ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
        ctx.beginPath();
        const v = r.view;
        const ya = Math.max(0, Math.floor(v.y0)), yb = Math.min(p.h, Math.ceil(v.y1)), xa = Math.max(0, Math.floor(v.x0)), xb = Math.min(p.w, Math.ceil(v.x1));
        for (let x = xa; x <= xb; x++) walk([[x, ya], [x, yb]]);
        for (let y = ya; y <= yb; y++) walk([[xa, y], [xb, y]]);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2;
      ctx.beginPath(); rect(0, 0, p.w, p.h); ctx.stroke();
      // Sektor-Nummern (nur im Sektor-Werkzeug, damit die Karte sonst ruhig bleibt)
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const fs = U.clamp(r.cam.zoom * 0.55, 12, 17);
      if (this.cat === 'sector') for (const s of W.sectorList) {
        const [sx, sy] = P(s.cx, s.cy);
        const label = s.isHQ ? 'Basis ' + (s.team === 1 ? 'Rot' : 'Blau') : 'Sektor ' + s.id;
        ctx.font = '800 ' + fs + 'px system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 16;
        ctx.fillStyle = 'rgba(6,10,16,0.78)'; this._rr(ctx, sx - tw / 2, sy - fs * 0.85, tw, fs * 1.7, fs * 0.6); ctx.fill();
        ctx.fillStyle = s.isHQ ? SO.TEAMS[s.team].light : secColor(s.id);
        ctx.fillText(label, sx, sy + 1);
        if (!s.isHQ && !s.flag) {
          ctx.font = '700 ' + Math.round(fs * 0.75) + 'px system-ui, sans-serif';
          const t2 = '⚠ braucht eine Flagge', w2 = ctx.measureText(t2).width + 12;
          ctx.fillStyle = 'rgba(80,14,20,0.88)'; this._rr(ctx, sx - w2 / 2, sy + fs * 1.0, w2, fs * 1.3, fs * 0.45); ctx.fill();
          ctx.fillStyle = '#ffd0d4'; ctx.fillText(t2, sx, sy + fs * 1.67);
        }
      }
      // Lose Flaggen (ohne Sektor / doppelt)
      ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 3;
      for (const f of W.looseFlags) {
        const [sx, sy] = P(f.x + 0.5, f.y + 0.5), d = Math.max(6, r.cam.zoom * 0.3);
        ctx.beginPath(); ctx.moveTo(sx - d, sy - d); ctx.lineTo(sx + d, sy + d); ctx.moveTo(sx + d, sy - d); ctx.lineTo(sx - d, sy + d); ctx.stroke();
      }
      // Spiegelachse
      if (this.mirror !== 'none') {
        ctx.strokeStyle = 'rgba(255,210,74,0.85)'; ctx.lineWidth = 2; ctx.setLineDash([10, 7]);
        ctx.beginPath();
        if (this.mirror === 'h') walk([[p.w / 2, 0], [p.w / 2, p.h]]);
        else if (this.mirror === 'v') walk([[0, p.h / 2], [p.w, p.h / 2]]);
        else { const [cx, cy] = P(p.w / 2, p.h / 2); ctx.moveTo(cx + 8, cy); ctx.arc(cx, cy, 8, 0, 6.283); walk([[0, 0], [p.w, p.h]]); }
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
        const colr = this.tool === 'erase' ? '#ff6b6b' : '#ffe14a';
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = colr; ctx.fillStyle = this.tool === 'erase' ? 'rgba(255,107,107,0.15)' : 'rgba(255,225,74,0.14)';
        ctx.beginPath(); rect(x0, y0, ww, hh); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,225,74,0.5)'; ctx.lineWidth = 2;
        for (const [mx, my] of this._mirrorPts(x0, y0, ww, hh)) { ctx.beginPath(); rect(mx, my, ww, hh); ctx.stroke(); }
      }
    }

    _rr(ctx, x, y, w, h, r) {
      ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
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
      this._guide();
    }
    /** Bauplan: Schritt-für-Schritt-Checkliste, was der Karte noch fehlt */
    _guide() {
      const box = $('#ed-guide');
      if (!box || !this.map) return;
      const p = this.map, W = this.world;
      const hq0 = p.objects.some(o => o.k === 'hq' && o.team === 0), hq1 = p.objects.some(o => o.k === 'hq' && o.team === 1);
      const flags = p.flags.length;
      const secOk = flags > 0 && W && !W.looseFlags.length && W.sectorList.every(s => s.isHQ || s.flag);
      let v = { ok: false };
      try { v = SO.validateMap(this.serialized()); } catch (e) { /* egal */ }
      const steps = [
        [hq0, 'Kommandozentrale Blau', () => { this.cat = 'objects'; this.tool = 'hq0'; }],
        [hq1, 'Kommandozentrale Rot', () => { this.cat = 'objects'; this.tool = 'hq1'; }],
        [flags > 0, flags ? flags + ' Flaggen gesetzt' : 'Flaggen setzen', () => { this.cat = 'sector'; this.tool = 'flag'; }],
        [secOk, 'Sektoren vollständig', () => { this.cat = 'sector'; this.tool = 'flag'; }],
        [v.ok, v.ok ? 'Spielbereit – ▶ testen' : 'Prüfen', () => { if (v.ok) this.test(); else this.checkDialog(); }]
      ];
      box.classList.toggle('closed', !this.guideOpen);
      box.innerHTML = '';
      const hd = el('div', 'gh', '<span>Bauplan</span><span>' + (this.guideOpen ? '▾' : '▸ ' + steps.filter(x => x[0]).length + '/' + steps.length) + '</span>');
      hd.onclick = () => { this.guideOpen = !this.guideOpen; this._guide(); };
      box.appendChild(hd);
      for (const [ok, label, fn] of steps) {
        const it = el('div', 'gi ' + (ok ? 'ok' : 'no'), '<b>' + (ok ? '✔' : '○') + '</b><span>' + esc(label) + '</span>');
        it.onclick = () => { fn(); this._buildBar(); this._guide(); };
        box.appendChild(it);
      }
    }
    _hint() {
      const H = {
        terrain: 'Terrain malen – Wasser ist nur für Hover-Skimmer passierbar, Fels ist unpassierbar, Straßen sind schneller.',
        sector: this.tool === 'flag'
          ? (this.autoSec
            ? 'Sektoren sind die Gebiete der Karte: Wer die Flagge eines Sektors berührt, erobert das ganze Gebiet samt Fabriken und Türmen. Einfach Flaggen setzen – die Grenzen entstehen automatisch (max. 12 inkl. Basen). Flagge nochmal antippen = entfernen.'
            : 'Flagge setzen – jeder Sektor braucht genau eine Flagge. Die Automatik ist aus: Grenzen mit den Sektor-Pinseln malen oder „Grenzen automatisch“ wieder einschalten.')
          : this.tool === '0' ? 'Radierer: Felder gehören danach zu keinem Sektor.'
            : 'Sektor ' + this.tool + ' von Hand malen – danach in jeden Sektor genau eine Flagge setzen. „Grenzen automatisch“ macht alles wieder automatisch.',
        objects: this.tool === 'erase' ? 'Radierer: Einheiten, Gebäude & Flaggen entfernen' : this.tool.startsWith('bridge') ? 'Brücke über Wasser malen' : 'Tippen zum Platzieren',
        units: 'Start-Einheiten setzen (Team: ' + (this.team === 0 ? 'Blau' : this.team === 1 ? 'Rot' : 'leer/neutral') + ')'
      };
      const pinch = (G.matchMedia && G.matchMedia('(pointer: coarse)').matches) ? ' · 2 Finger: Kamera' : ' · Rechte Maustaste ziehen: Kamera';
      $('#ed-hint').textContent = H[this.cat] + pinch;
      $('#ed-hint').classList.toggle('wrap', this.cat === 'sector');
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
        add('flag', 'Flagge setzen', { bg: '#ffffff', txt: '⚑' });
        const ab = el('button', 'autob' + (this.autoSec ? ' on2' : ''));
        ab.appendChild(el('div', 'sw', this.autoSec ? '⚡' : '↻')).style.background = this.autoSec ? '#36d7ff' : '#4a5260';
        ab.appendChild(el('span', '', this.autoSec ? 'Grenzen automatisch: AN' : 'Grenzen automatisch'));
        ab.title = 'Sektorgrenzen automatisch aus Flaggen und Kommandozentralen berechnen';
        ab.onclick = () => {
          if (this.autoSec) { this.autoSec = false; this.app.toast('Automatik aus – male die Grenzen mit den Sektor-Pinseln selbst.', '', 3500); this._buildBar(); }
          else this.autoSectors();
        };
        items.appendChild(ab);
        items.appendChild(el('div', 'ed-grp', 'Grenzen von Hand malen:'));
        for (let s = 1; s <= 12; s++) add(String(s), 'Sektor ' + s, { bg: secColor(s), txt: s });
        add('0', 'Radierer (kein Sektor)', { bg: '#333', txt: '∅' });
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
        '<label class="check"><input type="checkbox" id="es-decor"' + (p.decor !== false ? ' checked' : '') + '> Bäume & Deko automatisch verteilen</label>' +
        '<label>Symmetrie-Helfer<select id="es-mir"><option value="point">Punkt (diagonal)</option><option value="h">Links ↔ Rechts</option><option value="v">Oben ↔ Unten</option></select></label>' +
        '<button class="wide" id="es-mirror">Erste Hälfte jetzt auf die zweite spiegeln</button>' +
        '<div class="btnrow" style="margin-top:12px"><button id="es-x">Abbrechen</button><button class="primary" id="es-ok">Übernehmen</button></div>', b => {
          b.querySelector('#es-x').onclick = () => this.app.closeModal();
          b.querySelector('#es-mirror').onclick = () => { const m = b.querySelector('#es-mir').value; this.app.closeModal(); this.mirrorAll(m); };
          b.querySelector('#es-ok').onclick = () => {
            const name = b.querySelector('#es-name').value.trim() || 'Neue Karte';
            const biome = b.querySelector('#es-biome').value;
            const size = b.querySelector('#es-size').value;
            const decor = b.querySelector('#es-decor').checked;
            if (name !== p.name || biome !== p.biome || decor !== (p.decor !== false)) { this._snap(); p.name = name; p.biome = biome; p.decor = decor; this.world.terrainVersion++; this._world(true); this._buildBar(); }
            if (size) this.resize(size);
            this.app.closeModal(); this._refreshTop();
          };
        });
    }
    openDialog() {
      const list = SO.Store.get('so_maps', []);
      let h = '<h3>Karte öffnen</h3><div class="obj-h">Neue Karte (komplett leer)</div><div class="btnrow"><button id="od-newS">Klein</button><button id="od-newM">Mittel</button><button id="od-newL">Groß</button></div>' +
        '<label class="check"><input type="checkbox" id="od-starter"> Mit Grundaufbau (2 Kommandozentralen, 5 Flaggen, Start-Einheiten)</label>';
      h += '<div class="obj-h" style="margin-top:10px">Eigene Karten</div><div class="savedlist" id="od-list">' + (list.length ? '' : '<div class="muted">Noch keine gespeicherten Karten.</div>') + '</div>';
      h += '<div class="obj-h">Standardkarte als Vorlage</div><div class="savedlist" id="od-std"></div><button class="wide" id="od-x">Schließen</button>';
      this.app.modal(h, b => {
        const go = (fn) => { const run = () => { this.app.closeModal(); fn(); }; if (this.dirty) this.app.confirm('Ungespeicherte Änderungen verwerfen?', run); else run(); };
        b.querySelector('#od-x').onclick = () => this.app.closeModal();
        for (const k of ['S', 'M', 'L']) b.querySelector('#od-new' + k).onclick = () => { const st = b.querySelector('#od-starter').checked; go(() => { this.map = this.newMap(k, this.map ? this.map.biome : 'delta', st); this.id = null; this.undoStack = []; this.redoStack = []; this.dirty = false; this.world.terrainVersion++; this.world.sectorVersion++; this.open(SO.serializeMap(this.map)); }); };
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
  // Anonymer Besucher-Zähler (nur für den Betreiber sichtbar unter /stats)
  const Stat = {
    dev() { let d = Store.get('so_dev', ''); if (!d) { d = Math.random().toString(36).slice(2) + Date.now().toString(36); Store.set('so_dev', d); } return d; },
    hit(k, m) {
      try {
        if (localStorage.getItem('so_nocount') === '1' || location.protocol === 'file:') return;
        fetch('/api/hit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k, m, d: this.dev() }), keepalive: true }).catch(() => {});
      } catch (e) { /* egal */ }
    }
  };
  const BONUS_CHECK = {
    sectorsBy: (st, b, E) => st.reach[b.n] >= 0 && st.reach[b.n] / E.speed <= b.t,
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
      $('#br-par').textContent = 'Gewinne in unter ' + U.fmtTime(l.parTime) + ' Minuten.';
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
      this.r.cam.zoom = U.clamp(Math.min(this.r.W, this.r.H) / 12, 30, 60);
      if (hq) this.r.centerOn(hq.cx, hq.cy + 2); else this.r.centerOn(sess.engine.w / 2, sess.engine.h / 2);
      $('#ov-end').classList.add('hidden'); $('#ov-pause').classList.add('hidden');
      $('#q-radio').classList.toggle('hidden', sess.kind !== 'online');
      $('#radio').classList.add('hidden');
      $('#pz-restart').classList.toggle('hidden', sess.kind !== 'solo');
      $('#pz-editor').classList.toggle('hidden', !(sess.cfg && sess.cfg.editorTest));
      $('#pz-quit').textContent = sess.kind === 'online' ? 'Spiel verlassen' : 'Aufgeben & Menü';
      $('#h-mute').textContent = SO.Audio.muted ? '🔇' : '🔊';
      this.show('game');
      this.r.clampCam();
      Stat.hit('game', sess.kind === 'online' ? 'online' : sess.cfg && sess.cfg.editorTest ? 'editor' : 'solo');
      const touchDev = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      if (!touchDev && !this.settings.mouseHint) {
        this.settings.mouseHint = true; this.saveSettings();
        setTimeout(() => this.toast('Maus an den Bildschirmrand oder rechte Maustaste ziehen = Karte verschieben · Mausrad = Zoom', '', 7000), 900);
      }
      if (touchDev && !this.settings.touchHint) {
        this.settings.touchHint = true; this.saveSettings();
        setTimeout(() => this.toast('1 Finger wischen = Karte verschieben · 2 Finger = Zoom · Einheit antippen, dann Ziel antippen', '', 7000), 900);
      }
      this.ctl.touchSel = 'pan'; this.ctl.fling = null; $('#q-sel').classList.remove('on');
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
      $('#end-reason').textContent = (REASON[E.winReason] || '') + ' · Spielzeit ' + U.fmtTime(E.realTime());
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
        const bonusOk = win && (BONUS_CHECK[lv.objectives.bonus.type] || (() => false))(st, lv.objectives.bonus, E);
        const timeOk = win && E.realTime() <= lv.parTime;
        const stars = win ? 1 + (bonusOk ? 1 : 0) + (timeOk ? 1 : 0) : 0;
        $('#end-stars').innerHTML = this._starsHtml(stars);
        $('#end-crit').innerHTML = '<div>' + (win ? '✔' : '✖') + ' ' + esc(lv.objectives.primary) + '</div><div>' + (bonusOk ? '✔' : '✖') + ' ' + esc(lv.objectives.bonus.text) + '</div><div>' + (timeOk ? '✔' : '✖') + ' Bestzeit unter ' + U.fmtTime(lv.parTime) + '</div>';
        if (win) {
          const prev = this.progress.done[lv.id] || { stars: 0, best: 0 };
          this.progress.done[lv.id] = { stars: Math.max(prev.stars, stars), best: prev.best ? Math.min(prev.best, Math.round(E.realTime())) : Math.round(E.realTime()) };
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
    /** Gebäude in 3D antippen: auch das Dach zählt (Strahl auf Dachhöhe prüfen) */
    _pickBuilding(m) {
      const s = this.session; if (!s || m.sx === undefined || !this.r._planeHit) return null;
      const H = { hq: 1.2, factory: 1.0, barracks: 0.8, lab: 0.9, turret: 0.6 };
      let best = null, bh = -1;
      for (const b of s.engine.buildings) {
        const hh = H[b.kind] || 0.6;
        for (const f of [0.35, 0.7, 1]) {
          const p = this.r._planeHit(m.sx, m.sy, hh * f);
          if (p && p[0] >= b.x && p[0] < b.x + b.w && p[1] >= b.y && p[1] < b.y + b.h) { if (hh * f > bh) { bh = hh * f; best = b; } break; }
        }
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
      // Einheiten stehen in 3D etwas über dem Boden: auf Höhe der Einheiten nachsehen
      const hp = m.sx !== undefined && this.r._planeHit ? this.r._planeHit(m.sx, m.sy, 0.3) : null;
      const ux = hp ? hp[0] : x, uy = hp ? hp[1] : y;
      const own = this._pick(ux, uy, m.touch, u => u.owner === s.mySlot) || this._pick(x, y, m.touch, u => u.owner === s.mySlot);
      if (own) {
        if (m.double) {
          const v = this.r.view;
          this.sel.clear();
          for (const u of this._myUnits()) if (u.type === own.type && u.x >= v.x0 && u.x <= v.x1 && u.y >= v.y0 && u.y <= v.y1) this.sel.add(u.id);
        } else if (m.shift || m.ctrl) { if (this.sel.has(own.id)) this.sel.delete(own.id); else this.sel.add(own.id); }
        else if (m.touch && this.sel.size && !this.sel.has(own.id) && own.def.capacity && this._selUnits().some(u => u.def.cls === 'inf')) { return this.contextCommand(x, y, m); }
        else if (m.touch && this.sel.size) {
          // Handy: weitere Einheiten antippen = dazunehmen, nochmal antippen = wieder abwählen
          if (this.sel.has(own.id)) this.sel.delete(own.id); else this.sel.add(own.id);
        } else {
          this.sel.clear(); this.sel.add(own.id);
          if (m.touch && !this.settings.selHint) { this.settings.selHint = true; this.saveSettings(); this.toast('Tipp: weitere Einheiten antippen = dazunehmen · 2× antippen = alle dieser Art · Ziel antippen = losfahren', '', 6500); }
        }
        this.selB = null; this.info = null;
        SO.Audio.play('select');
        this._updatePanels(true);
        return;
      }
      const b = E.buildingAt(x, y) || this._pickBuilding(m);
      // Eigene (oder neutrale ohne Auswahl) Fabrik antippen öffnet immer das Produktionsmenü
      if (b && b.prod && b.alive && (b.team === s.myTeam || !this.sel.size || !m.touch)) {
        this.sel.clear(); this.selB = b.id; this.info = null;
        SO.Audio.play('select'); this._updatePanels(true);
        return;
      }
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
      const hp = m && m.sx !== undefined && this.r._planeHit ? this.r._planeHit(m.sx, m.sy, 0.3) : null;
      const tu = (hp && this._pick(hp[0], hp[1], m && m.touch)) || this._pick(x, y, m && m.touch);
      const atk = ref => { s.send({ t: 'attack', ids, ref }); this.r.addMarker(x, y, 'attack'); SO.Audio.play('attackOrder'); };
      if (tu) {
        if (tu.team >= 0 && tu.team !== my) return atk({ k: 'u', id: tu.id });
        if (tu.team < 0 && hasInf) { s.send({ t: 'enter', ids, target: tu.id }); this.r.addMarker(tu.x, tu.y, 'special'); SO.Audio.play('order'); return; }
        if (tu.team === my && tu.def.capacity && hasInf && !this.sel.has(tu.id)) { s.send({ t: 'enter', ids, target: tu.id }); this.r.addMarker(tu.x, tu.y, 'special'); SO.Audio.play('order'); return; }
      }
      const b = E.buildingAt(x, y) || (m ? this._pickBuilding(m) : null);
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
      // Lasso-Knopf: der NÄCHSTE Zug mit 1 Finger zeichnet ein Auswahl-Lasso, danach wieder Karte verschieben
      const lassoBtn = on => { $('#q-sel').classList.toggle('on', on); };
      this.ctl.onLassoDone = () => lassoBtn(false);
      $('#q-sel').onclick = () => {
        const on = this.ctl.touchSel !== 'lasso';
        this.ctl.touchSel = on ? 'lasso' : 'pan';
        lassoBtn(on);
        if (on) this.toast('Jetzt mit 1 Finger um deine Einheiten kreisen');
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
      $('#h-time').textContent = lim ? '⏱ ' + U.fmtTime(Math.max(0, lim - E.realTime())) : U.fmtTime(E.realTime());
      const sp = E.teamSpeed[s.myTeam] || 1;
      const pct = Math.round(sp * 100);
      const pe = $('#h-prod');
      pe.textContent = 'Fabrik-Tempo ' + pct + ' %';
      pe.style.color = pct >= 100 ? '' : '#ffd9a0';
      const ban = $('#h-banner');
      let txt = '';
      for (const t of [0, 1]) if (E.territoryHold[t] > 0) txt = 'Gebietssieg für ' + SO.TEAMS[t].short + ' in ' + Math.ceil(C.TERRITORY_HOLD - E.territoryHold[t]) + ' s';
      if (!txt && lim && lim - E.realTime() < 60 && E.winner === -1) txt = 'Zeitlimit: noch ' + Math.max(0, Math.ceil(lim - E.realTime())) + ' s – mehr Sektoren gewinnt!';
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
        '<tr><td>Kamera nur mit der Maus: Maus an den Bildschirmrand · rechte Maustaste gedrückt ziehen · Minimap anklicken/ziehen · Mausrad: Zoom (Tastatur optional: WASD/Pfeile)</td><td>1 Finger wischen: Karte verschieben · 2 Finger: Zoom · Knopf „Lasso“, dann um Einheiten kreisen: Gruppe auswählen</td></tr>' +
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

  const boot = () => {
    App.init();
    Stat.hit('open');
    if (App.r && !App.r.ok) {
      const d = document.createElement('div');
      d.className = 'overlay';
      d.innerHTML = '<div class="dlg"><h2>3D-Grafik nicht verfügbar</h2><p>Dein Browser hat WebGL deaktiviert. Bitte aktiviere die Hardware-Beschleunigung oder nutze einen aktuellen Chrome, Edge, Firefox oder Safari.</p></div>';
      document.body.appendChild(d);
    }
  };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot); else boot();
})();
