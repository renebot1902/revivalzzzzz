/* =====================================================================
 * SECTOR OVERRIDE – game.js
 * Gemeinsamer Spielkern für Browser UND Server:
 *  1. Regelwerk & Einheitenwerte (Balancing hier anpassen)
 *  2. Karten-Builder & Standardkarten
 *  3. KAMPAGNE (5 Level + Level-Template zum Erweitern)
 *  4. Engine (Simulation, Pathfinding)
 *  5. Bot-KI
 * ===================================================================== */

/* #####################################################################
 * ###  1. REGELWERK & EINHEITENWERTE
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – shared-config.js
 * Gemeinsames Regelwerk (Agent 1): Konstanten, Einheiten- & Gebäudewerte,
 * Konter-Matrix, Map-Format (RLE), Map-Code (Teilen), Validierung,
 * Auto-Sektoren (geodätisches Voronoi).
 * Läuft im Browser (window.SO) UND in Node (require → globalThis.SO).
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};

  /* ------------------------------------------------------------------ */
  /* Grundkonstanten                                                     */
  /* ------------------------------------------------------------------ */
  const C = SO.C = {
    VERSION: '2.0.0',
    TICK_RATE: 20,             // Simulationsschritte pro Sekunde (Server & Solo)
    DT: 1 / 20,
    SNAP_EVERY: 2,             // Server sendet jedes 2. Tick ein Snapshot (10/s)
    INTERP_DELAY: 120,         // ms Puffer für Client-Interpolation
    MAX_SECTORS: 12,
    NEUTRAL: -1,
    FLAG_RADIUS: 0.8,          // Berührungsradius der Sektor-Flagge (Tiles)
    UNIT_CAP_1V1: 40,          // Einheitenlimit pro Spieler im 1v1
    UNIT_CAP_2V2: 26,          // … im 2v2
    RECONNECT_GRACE: 30,       // Sekunden Platzreservierung bei Verbindungsabbruch
    PROD_BASE: 0.7,            // Produktionstempo = BASE + SCALE * Sektoranteil
    PROD_SCALE: 1.3,
    BRIDGE_HP: 450,
    BRIDGE_REPAIR_TIME: 5,     // Sekunden für 1 Pionier
    TURRET_REPAIR_TIME: 4,
    TERRITORY_HOLD: 20,        // Sekunden, die ein Gebietssieg gehalten werden muss
    MAP_MIN: 24,
    MAP_MAX: 96,
    MAP_SIZES: {
      S: { w: 48, h: 36, label: 'Klein (1v1)' },
      M: { w: 64, h: 48, label: 'Mittel (1v1 / 2v2)' },
      L: { w: 80, h: 60, label: 'Groß (2v2)' }
    }
  };

  /* ------------------------------------------------------------------ */
  /* Fraktionen                                                          */
  /* ------------------------------------------------------------------ */
  SO.TEAMS = [
    { id: 0, key: 'blue', name: 'Aegis Directorate', short: 'Aegis', color: '#2f9bff', light: '#9cd4ff', dark: '#155fae', glow: 'rgba(47,155,255,' },
    { id: 1, key: 'red', name: 'Vanguard Syndicate', short: 'Vanguard', color: '#ff4257', light: '#ffa1ac', dark: '#a91d2e', glow: 'rgba(255,66,87,' }
  ];
  SO.NEUTRAL_COLOR = '#e3d9c6';

  /* ------------------------------------------------------------------ */
  /* Terrain                                                             */
  /* ------------------------------------------------------------------ */
  const T = SO.T = { GRASS: 0, WATER: 1, ROCK: 2, ROAD: 3, SWAMP: 4, BRIDGE: 5, BROKEN: 6 };
  SO.T_CHARS = 'gwrsmbx';            // RLE-Alphabet Terrain (Index = Terrain-ID)
  SO.S_CHARS = 'ABCDEFGHIJKLM';      // RLE-Alphabet Sektoren (A = kein Sektor, B = 1 … M = 12)
  SO.TERRAIN_NAMES = ['Gras / Boden', 'Wasser', 'Fels / Schlucht', 'Straße', 'Sumpf', 'Brücke', 'Brücke (gesprengt)'];

  // Geschwindigkeitsfaktor je Bewegungsprofil und Terrain (0 = unpassierbar)
  SO.NAV = {
    //       Gras  Wasser Fels Straße Sumpf Brücke Gesprengt
    inf:   [1.0,  0,     0,   1.15,  0.6,  1.0,   0],
    veh:   [1.0,  0,     0,   1.35,  0.45, 1.0,   0],
    hover: [1.0,  0.95,  0,   1.3,   0.9,  1.0,   0.95]
  };
  SO.NAV_MAX = { inf: 1.15, veh: 1.35, hover: 1.3 };

  SO.BIOMES = {
    delta: { name: 'Grasdelta' },
    canyon: { name: 'Wüsten-Canyon' },
    archipel: { name: 'Solar-Archipel' },
    zitadelle: { name: 'Tech-Zitadelle' }
  };

  /* ------------------------------------------------------------------ */
  /* Konter-Matrix: Schadensmultiplikator Waffe → Panzerung              */
  /* ------------------------------------------------------------------ */
  SO.MULT = {
    //          inf   light heavy building bridge barrier
    bullet: { inf: 1.0, light: 0.55, heavy: 0.15, building: 0.08, bridge: 0, barrier: 0.1 },
    sniper: { inf: 2.2, light: 0.25, heavy: 0.1, building: 0, bridge: 0, barrier: 0 },
    rocket: { inf: 0.35, light: 1.25, heavy: 1.5, building: 1.3, bridge: 0.7, barrier: 1.2 },
    cannon: { inf: 0.7, light: 1.1, heavy: 1.0, building: 1.1, bridge: 0.8, barrier: 1.4 },
    rail: { inf: 0.6, light: 1.4, heavy: 1.7, building: 0.8, bridge: 0.4, barrier: 0.7 },
    emp: { inf: 0, light: 0, heavy: 0, building: 0, bridge: 0, barrier: 0 }
  };
  SO.WEAPON_NAMES = { bullet: 'Maschinenwaffe', sniper: 'Präzisionsgewehr', rocket: 'Raketen', cannon: 'Kanone', rail: 'Railgun', emp: 'EMP' };

  /* ------------------------------------------------------------------ */
  /* Einheiten                                                           */
  /* speed: Tiles/s · range: Tiles · cd: Sekunden · build: Sekunden      */
  /* exposure: Chance, dass ein Marksman-Treffer den Fahrer ausschaltet  */
  /* ------------------------------------------------------------------ */
  SO.UNITS = {
    // ---------------- Infanterie ----------------
    striker: {
      name: 'Striker-Trupp', cls: 'inf', nav: 'inf', armor: 'inf', hp: 90, speed: 1.9, radius: 0.28, build: 11, value: 1,
      weapon: { type: 'bullet', dmg: 9, range: 4.0, cd: 0.8, speed: 24 },
      desc: 'Allrounder, schnell gebaut. Ideal zum Flaggen-Sprint und zum Kapern leerer Fahrzeuge.'
    },
    gunner: {
      name: 'Heavy Gunner', cls: 'inf', nav: 'inf', armor: 'inf', hp: 140, speed: 1.35, radius: 0.3, build: 19, value: 1.6,
      weapon: { type: 'bullet', dmg: 6, range: 4.5, cd: 0.25, speed: 26 },
      desc: 'Sperrfeuer – zerlegt Infanterie, stark in der Verteidigung, langsam.'
    },
    marksman: {
      name: 'Marksman', cls: 'inf', nav: 'inf', armor: 'inf', hp: 75, speed: 1.7, radius: 0.27, build: 21, value: 1.8,
      weapon: { type: 'sniper', dmg: 45, range: 7.0, cd: 2.4, speed: 45 },
      driverKill: true,
      desc: 'Scharfschütze – schaltet Fahrer aus, ohne das Fahrzeug zu zerstören. Danach kapern!'
    },
    rocket: {
      name: 'Rocket-Trooper', cls: 'inf', nav: 'inf', armor: 'inf', hp: 100, speed: 1.6, radius: 0.28, build: 20, value: 1.7,
      weapon: { type: 'rocket', dmg: 55, range: 5.0, cd: 2.2, speed: 10 },
      desc: 'Panzer- und Gebäudejäger. Sprengt auch Brücken.'
    },
    pioneer: {
      name: 'Tech-Pionier', cls: 'inf', nav: 'inf', armor: 'inf', hp: 90, speed: 1.8, radius: 0.28, build: 18, value: 1.2,
      weapon: { type: 'bullet', dmg: 5, range: 3.5, cd: 1.0, speed: 22 },
      heal: 14, tech: true,
      desc: 'Repariert Brücken, heilt Fahrzeuge & Türme, reaktiviert zerstörte Geschütztürme.'
    },
    emp: {
      name: 'EMP-Saboteur', cls: 'inf', nav: 'inf', armor: 'inf', hp: 80, speed: 1.8, radius: 0.28, build: 22, value: 1.6,
      weapon: { type: 'bullet', dmg: 5, range: 3.5, cd: 1.0, speed: 22 },
      empAbility: { range: 4.5, radius: 1.6, dur: 4.0, cd: 11 }, tech: true,
      desc: 'Wirft EMP-Granaten: friert Fahrzeuge und Türme für 4 Sekunden ein.'
    },
    jetpack: {
      name: 'Jetpack-Springer', cls: 'inf', nav: 'inf', armor: 'inf', hp: 80, speed: 2.2, radius: 0.28, build: 20, value: 1.5,
      weapon: { type: 'bullet', dmg: 8, range: 3.8, cd: 0.8, speed: 24 },
      jump: { range: 7, cd: 10 }, tech: true,
      desc: 'Springt automatisch über Flüsse und Schluchten (Abklingzeit 10 s) – perfekt zum Flaggen-Klau.'
    },
    // ---------------- Fahrzeuge ----------------
    buggy: {
      name: 'Recon-Buggy', cls: 'veh', nav: 'veh', armor: 'light', hp: 210, speed: 4.0, radius: 0.42, build: 18, value: 1.6,
      weapon: { type: 'bullet', dmg: 8, range: 4.5, cd: 0.35, speed: 26 }, exposure: 0.45,
      desc: 'Ultraschnell für den frühen Sektor-Rush.'
    },
    tank: {
      name: 'Strike-Tank', cls: 'veh', nav: 'veh', armor: 'heavy', hp: 570, speed: 2.4, radius: 0.5, build: 35, value: 3.2,
      weapon: { type: 'cannon', dmg: 42, range: 5.5, cd: 1.6, speed: 15, splash: 0.7 }, exposure: 0.22,
      desc: 'Ausgewogener Kampfpanzer.'
    },
    titan: {
      name: 'Titan-Tank', cls: 'veh', nav: 'veh', armor: 'heavy', hp: 1125, speed: 1.4, radius: 0.62, build: 60, value: 5.5,
      weapon: { type: 'cannon', dmg: 85, range: 6.5, cd: 2.6, speed: 13, splash: 1.1 }, exposure: 0.12, demolish: 1.8,
      desc: 'Schwerer Belagerungspanzer – zerstört Brücken, Barrieren und Verteidigungslinien.'
    },
    apc: {
      name: 'Truppentransporter', cls: 'veh', nav: 'veh', armor: 'light', hp: 390, speed: 3.0, radius: 0.5, build: 25, value: 2.2,
      weapon: { type: 'bullet', dmg: 7, range: 4.0, cd: 0.5, speed: 24 }, exposure: 0.3, capacity: 3,
      desc: 'Transportiert bis zu 3 Infanterie-Einheiten (Infanterie auswählen → APC antippen).'
    },
    hover: {
      name: 'Hover-Skimmer', cls: 'veh', nav: 'hover', armor: 'light', hp: 300, speed: 3.4, radius: 0.45, build: 28, value: 2.2,
      weapon: { type: 'bullet', dmg: 11, range: 4.5, cd: 0.4, speed: 26 }, exposure: 0.35, tech: true,
      desc: 'Amphibien-Gleiter – schwebt über Wasser, unabhängig von Brücken.'
    },
    phantom: {
      name: 'Phantom-Railgun', cls: 'veh', nav: 'veh', armor: 'heavy', hp: 360, speed: 2.0, radius: 0.5, build: 48, value: 4,
      weapon: { type: 'rail', dmg: 110, range: 8.5, cd: 3.2, speed: 70 }, exposure: 0.2,
      cloak: { delay: 2.0 }, tech: true,
      desc: 'Tarnt sich nach 2 s Stillstand. Enorme Reichweite für Hinterhalte an Engpässen.'
    },
    drone: {
      name: 'Aegis-Drohnenträger', cls: 'veh', nav: 'veh', armor: 'heavy', hp: 630, speed: 2.0, radius: 0.58, build: 52, value: 4,
      weapon: { type: 'bullet', dmg: 7, range: 5.0, cd: 0.4, speed: 22 }, exposure: 0.18,
      shield: { radius: 3.5, mult: 0.6 }, detect: 7, tech: true,
      desc: 'Energieschild (−40 % Schaden) für Verbündete in der Nähe, Drohnen enttarnen Phantome.'
    }
  };
  SO.UNIT_KEYS = Object.keys(SO.UNITS);
  SO.UNIT_INDEX = {};
  SO.UNIT_KEYS.forEach((k, i) => { SO.UNIT_INDEX[k] = i; SO.UNITS[k].key = k; SO.UNITS[k].idx = i; });
  SO.INFANTRY = SO.UNIT_KEYS.filter(k => SO.UNITS[k].cls === 'inf');
  SO.VEHICLES = SO.UNIT_KEYS.filter(k => SO.UNITS[k].cls === 'veh');

  /* ------------------------------------------------------------------ */
  /* Gebäude & Taktik-Objekte                                            */
  /* ------------------------------------------------------------------ */
  SO.BUILDINGS = {
    hq: {
      name: 'Kommandozentrale', w: 3, h: 3, hp: 8000, armor: 'building', team: true, regen: 12, minProd: 1.3, fortify: 0.6,
      produces: ['striker', 'pioneer', 'buggy'],
      weapon: { type: 'cannon', dmg: 65, range: 7.5, cd: 1.0, speed: 16, splash: 1.0 },
      desc: 'Command Fort. Gepanzert (−40 % Schaden), repariert sich selbst und produziert immer mit mindestens 130 % Tempo. Wird sie zerstört, ist die Schlacht verloren.'
    },
    barracks: {
      name: 'Infanterie-Kaserne', w: 2, h: 2, armor: 'building', indestructible: true,
      produces: ['striker', 'gunner', 'marksman', 'rocket'],
      desc: 'Produziert Infanterie. Gehört immer dem Besitzer des Sektors.'
    },
    factory: {
      name: 'Fahrzeug-Werk', w: 2, h: 2, armor: 'building', indestructible: true,
      produces: ['buggy', 'tank', 'titan', 'apc'],
      desc: 'Produziert Fahrzeuge.'
    },
    lab: {
      name: 'Tech-Lab', w: 2, h: 2, armor: 'building', indestructible: true,
      produces: ['pioneer', 'emp', 'jetpack', 'hover', 'phantom', 'drone'],
      desc: 'Produziert Spezialeinheiten der neuen Generation.'
    },
    turret: {
      name: 'Geschützturm', w: 1, h: 1, hp: 650, armor: 'building',
      weapon: { type: 'cannon', dmg: 30, range: 6.0, cd: 1.3, speed: 16, splash: 0.4 },
      desc: 'Verteidigt seinen Sektor. Neutrale Türme sind inaktiv, bis jemand ihren Sektor erobert.'
    },
    barrier: {
      name: 'Felsbarriere', w: 1, h: 1, hp: 350, armor: 'barrier',
      desc: 'Zerstörbares Hindernis. Titan, Raketen & Railgun räumen es weg.'
    }
  };
  SO.FACTORY_KINDS = ['hq', 'barracks', 'factory', 'lab'];

  SO.DIFFICULTIES = {
    // homeTime: so lange (Echtzeit-Sekunden) bleibt die KI auf ihrer Kartenhälfte und lässt deine Seite in Ruhe
    // enemyHalf: wie stark sie danach Sektoren auf deiner Seite bevorzugt (1 = normal, kleiner = zurückhaltender)
    // firstAttack: frühester Großangriff auf deine Kommandozentrale (Echtzeit-Sekunden)
    rekrut: { name: 'Rekrut', think: 2.2, prodMult: 0.75, captureSquads: 1, attackAt: 24, firstAttack: 540, homeTime: 300, enemyHalf: 0.35, micro: 0 },
    taktiker: { name: 'Taktiker', think: 1.0, prodMult: 0.95, captureSquads: 2, attackAt: 18, firstAttack: 360, homeTime: 150, enemyHalf: 0.6, micro: 1 },
    kommandant: { name: 'Kommandant', think: 0.5, prodMult: 1.1, captureSquads: 3, attackAt: 14, firstAttack: 240, homeTime: 60, enemyHalf: 1, micro: 2 }
  };

  /* ------------------------------------------------------------------ */
  /* Spielregeln (einstellbar in Gefecht & Lobby)                        */
  /* ------------------------------------------------------------------ */
  // Spieltempo: Faktor auf die Simulationszeit (alles läuft gleichmäßig langsamer/schneller).
  // „Normal“ ist bewusst ruhig gehalten – ähnlich dem Original Z.
  SO.SPEEDS = {
    slow: { name: 'Gemütlich', mult: 0.45 },
    normal: { name: 'Normal', mult: 0.6 },
    fast: { name: 'Zügig', mult: 0.8 }
  };
  SO.RULE_OPTIONS = {
    territory: [{ v: 0, name: 'Aus' }, { v: 75, name: '75 % der Sektoren' }, { v: 100, name: 'Alles erobert (100 %)' }],
    timeLimit: [{ v: 0, name: 'Kein Zeitlimit' }, { v: 600, name: '10 Minuten' }, { v: 900, name: '15 Minuten' }, { v: 1200, name: '20 Minuten' }],
    hqFlag: [{ v: false, name: 'Aus' }, { v: true, name: 'An' }]
  };
  SO.DEFAULT_RULES = { hqFlag: false, territory: 0, timeLimit: 0, speed: 'normal' };
  SO.normalizeRules = function (r) {
    r = r || {};
    return {
      hqFlag: !!r.hqFlag,
      territory: [0, 75, 100].indexOf(+r.territory) >= 0 ? +r.territory : 0,
      timeLimit: [0, 600, 900, 1200].indexOf(+r.timeLimit) >= 0 ? +r.timeLimit : 0,
      speed: SO.SPEEDS[r.speed] ? r.speed : 'normal'
    };
  };
  SO.describeRules = function (r) {
    r = SO.normalizeRules(r);
    const parts = ['Kommandozentrale zerstören'];
    if (r.hqFlag) parts.push('Basis-Flagge berühren');
    if (r.territory) parts.push(r.territory === 100 ? 'alles erobern' : r.territory + ' % Gebiet halten');
    if (r.timeLimit) parts.push('Zeitlimit ' + (r.timeLimit / 60) + ' Min');
    return parts.join(' · ') + ' · Tempo: ' + SO.SPEEDS[r.speed].name;
  };

  SO.RADIO = ['Angriff!', 'Sektor sichern!', 'Brauche Pionier!', 'Rückzug!', 'Gut gemacht!', 'GG!'];

  /* ------------------------------------------------------------------ */
  /* Hilfsfunktionen                                                     */
  /* ------------------------------------------------------------------ */
  const U = SO.util = {
    clamp: (v, a, b) => v < a ? a : v > b ? b : v,
    lerp: (a, b, t) => a + (b - a) * t,
    dist: (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay),
    // Deterministischer PRNG (mulberry32)
    rng(seed) {
      let a = (seed >>> 0) || 0x9e3779b9;
      const f = function () {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      f.state = () => a; f.set = s => { a = s | 0; };
      return f;
    },
    hash2(x, y, s) {
      let h = (x * 374761393 + y * 668265263 + (s || 0) * 2147483647) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    },
    angleLerp(a, b, t) {
      let d = b - a;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return a + d * t;
    },
    fmtTime(sec) {
      sec = Math.max(0, Math.floor(sec));
      const m = Math.floor(sec / 60), s = sec % 60;
      return m + ':' + (s < 10 ? '0' : '') + s;
    }
  };

  /* ------------------------------------------------------------------ */
  /* RLE                                                                 */
  /* ------------------------------------------------------------------ */
  SO.rle = {
    encode(arr, alphabet) {
      if (!arr.length) return '';
      let out = '', prev = arr[0], n = 1;
      for (let i = 1; i <= arr.length; i++) {
        const v = i < arr.length ? arr[i] : -1;
        if (v === prev) { n++; continue; }
        out += alphabet[prev] + (n > 1 ? n : '');
        prev = v; n = 1;
      }
      return out;
    },
    decode(str, alphabet, len) {
      const out = new Uint8Array(len);
      if (!str) return out;
      const re = /([A-Za-z])(\d*)/g;
      let m, i = 0;
      while ((m = re.exec(str)) && i < len) {
        const v = alphabet.indexOf(m[1]);
        const n = m[2] ? parseInt(m[2], 10) : 1;
        const val = v < 0 ? 0 : v;
        for (let k = 0; k < n && i < len; k++) out[i++] = val;
      }
      return out;
    }
  };

  /* ------------------------------------------------------------------ */
  /* Map-Format                                                          */
  /* Serialisiert (JSON, teilbar):                                       */
  /*  { v:1, name, biome, w, h, t:'<RLE Terrain>', s:'<RLE Sektoren>',   */
  /*    flags:[[x,y]...], obj:[[kind,...]...], units:[[typ,team,x,y]...] }*/
  /*  obj: ['hq',team,x,y] | ['turret',x,y,team] | [kind,x,y]            */
  /* Geparst (Laufzeit): typed Arrays + Objektlisten                     */
  /* ------------------------------------------------------------------ */
  SO.parseMap = function (m) {
    if (typeof m === 'string') m = JSON.parse(m);
    if (!m || typeof m !== 'object') throw new Error('Ungültige Kartendaten');
    if (m.terrain instanceof Uint8Array) return m; // bereits geparst
    const w = U.clamp(m.w | 0, C.MAP_MIN, C.MAP_MAX), h = U.clamp(m.h | 0, C.MAP_MIN, C.MAP_MAX);
    const terrain = SO.rle.decode(m.t || '', SO.T_CHARS, w * h);
    const sector = SO.rle.decode(m.s || '', SO.S_CHARS, w * h);
    const flags = (Array.isArray(m.flags) ? m.flags : []).filter(f => Array.isArray(f)).map(f => ({ x: f[0] | 0, y: f[1] | 0 }));
    const objects = [];
    for (const o of (Array.isArray(m.obj) ? m.obj : [])) {
      if (!Array.isArray(o) || !SO.BUILDINGS[o[0]]) continue;
      const k = o[0];
      if (k === 'hq') objects.push({ k, team: o[1] === 1 ? 1 : 0, x: o[2] | 0, y: o[3] | 0 });
      else if (k === 'turret') objects.push({ k, x: o[1] | 0, y: o[2] | 0, team: (o[3] === 0 || o[3] === 1) ? o[3] : -1 });
      else objects.push({ k, x: o[1] | 0, y: o[2] | 0 });
    }
    const units = [];
    for (const u of (Array.isArray(m.units) ? m.units : [])) {
      if (!Array.isArray(u) || !SO.UNITS[u[0]]) continue;
      const team = (u[1] === 0 || u[1] === 1) ? u[1] : -1;
      units.push({ u: u[0], team, x: u[2] | 0, y: u[3] | 0 });
    }
    return {
      v: 1, name: String(m.name || 'Unbenannte Karte').slice(0, 40), biome: SO.BIOMES[m.biome] ? m.biome : 'delta',
      author: String(m.author || '').slice(0, 24), w, h, terrain, sector, flags, objects, units,
      decor: m.decor !== false   // false = keine automatischen Bäume/Deko, einheitlicher Boden
    };
  };

  SO.serializeMap = function (p) {
    return {
      v: 1, name: p.name, biome: p.biome, author: p.author || '', w: p.w, h: p.h,
      decor: p.decor === false ? false : undefined,
      t: SO.rle.encode(p.terrain, SO.T_CHARS),
      s: SO.rle.encode(p.sector, SO.S_CHARS),
      flags: p.flags.map(f => [f.x, f.y]),
      obj: p.objects.map(o => o.k === 'hq' ? ['hq', o.team, o.x, o.y] : o.k === 'turret' ? ['turret', o.x, o.y, o.team] : [o.k, o.x, o.y]),
      units: p.units.map(u => [u.u, u.team, u.x, u.y])
    };
  };

  SO.cloneParsed = function (p) {
    return {
      v: 1, name: p.name, biome: p.biome, author: p.author, w: p.w, h: p.h, decor: p.decor !== false,
      terrain: new Uint8Array(p.terrain), sector: new Uint8Array(p.sector),
      flags: p.flags.map(f => ({ ...f })), objects: p.objects.map(o => ({ ...o })), units: p.units.map(u => ({ ...u }))
    };
  };

  /* ------------------------------------------------------------------ */
  /* Map-Code zum Teilen (WhatsApp/Telegram): "SO1:" + base64url(JSON)   */
  /* ------------------------------------------------------------------ */
  function b64encode(str) {
    let b64;
    if (typeof Buffer !== 'undefined' && typeof window === 'undefined') b64 = Buffer.from(str, 'utf8').toString('base64');
    else {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      b64 = btoa(bin);
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64decode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    while (s.length % 4) s += '=';
    if (typeof Buffer !== 'undefined' && typeof window === 'undefined') return Buffer.from(s, 'base64').toString('utf8');
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  SO.MapCode = {
    encode(serialized) { return 'SO1:' + b64encode(JSON.stringify(serialized)); },
    decode(text) {
      text = String(text || '').trim();
      const idx = text.indexOf('SO1:');
      let json;
      if (idx >= 0) {
        const code = text.slice(idx + 4).match(/^[A-Za-z0-9\-_+/=\s]+/);
        json = b64decode(code ? code[0] : '');
      } else json = text;
      const obj = JSON.parse(json);
      SO.parseMap(obj); // wirft bei Defekt
      return obj;
    }
  };

  /* ------------------------------------------------------------------ */
  /* Geodätisches Voronoi: Sektoren automatisch aus Flaggen + HQs        */
  /* ------------------------------------------------------------------ */
  SO.autoSectors = function (p) {
    const { w, h, terrain } = p;
    const N = w * h;
    const seeds = [];
    for (const o of p.objects) if (o.k === 'hq') seeds.push({ x: o.x + 1, y: o.y + 1 });
    for (const f of p.flags) seeds.push({ x: f.x, y: f.y });
    const sector = new Uint8Array(N);
    if (!seeds.length) { p.sector = sector; return 0; }
    const used = seeds.slice(0, C.MAX_SECTORS);
    const dist = new Float64Array(N).fill(1e9); // Float64: sonst Rundungsfehler → Lücken ohne Sektor
    // einfacher Binär-Heap
    const heapI = [], heapD = [];
    const push = (i, d) => {
      heapI.push(i); heapD.push(d);
      let c = heapI.length - 1;
      while (c > 0) {
        const pa = (c - 1) >> 1;
        if (heapD[pa] <= heapD[c]) break;
        [heapI[pa], heapI[c]] = [heapI[c], heapI[pa]]; [heapD[pa], heapD[c]] = [heapD[c], heapD[pa]];
        c = pa;
      }
    };
    const pop = () => {
      const ri = heapI[0], rd = heapD[0];
      const li = heapI.pop(), ld = heapD.pop();
      if (heapI.length) {
        heapI[0] = li; heapD[0] = ld;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heapI.length && heapD[l] < heapD[m]) m = l;
          if (r < heapI.length && heapD[r] < heapD[m]) m = r;
          if (m === c) break;
          [heapI[m], heapI[c]] = [heapI[c], heapI[m]]; [heapD[m], heapD[c]] = [heapD[c], heapD[m]];
          c = m;
        }
      }
      return [ri, rd];
    };
    used.forEach((s, k) => {
      const x = U.clamp(s.x, 0, w - 1), y = U.clamp(s.y, 0, h - 1);
      const i = y * w + x;
      if (dist[i] > 0) { dist[i] = 0; sector[i] = k + 1; push(i, 0); }
    });
    const cost = t => (t === T.WATER || t === T.BROKEN) ? 2.6 : t === T.ROCK ? 3.5 : t === T.BRIDGE ? 1.4 : 1;
    while (heapI.length) {
      const [i, d] = pop();
      if (d > dist[i]) continue;
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        const nd = d + cost(terrain[n]) * (dx && dy ? 1.414 : 1);
        if (nd < dist[n]) { dist[n] = nd; sector[n] = sector[i]; push(n, nd); }
      }
    }
    p.sector = sector;
    return used.length;
  };

  /* ------------------------------------------------------------------ */
  /* Footprint-Hilfen                                                    */
  /* ------------------------------------------------------------------ */
  SO.footprint = function (o) {
    const d = SO.BUILDINGS[o.k];
    const tiles = [];
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) tiles.push([o.x + x, o.y + y]);
    return tiles;
  };
  SO.isLand = t => t === T.GRASS || t === T.ROAD || t === T.SWAMP;

  /* ------------------------------------------------------------------ */
  /* Validierung (Editor, Server, Gefecht)                               */
  /* ------------------------------------------------------------------ */
  SO.validateMap = function (input) {
    const errors = [], warnings = [];
    let p;
    try { p = SO.parseMap(input); } catch (e) { return { ok: false, errors: ['Kartendaten defekt: ' + e.message], warnings, info: {} }; }
    const { w, h, terrain, sector } = p;
    const N = w * h;
    const occ = new Int16Array(N).fill(-1);
    const hqs = { 0: [], 1: [] };
    // Objekte prüfen
    p.objects.forEach((o, oi) => {
      const d = SO.BUILDINGS[o.k];
      if (o.x < 0 || o.y < 0 || o.x + d.w > w || o.y + d.h > h) { errors.push(d.name + ' liegt außerhalb der Karte.'); return; }
      for (const [x, y] of SO.footprint(o)) {
        const i = y * w + x;
        if (!SO.isLand(terrain[i])) { errors.push(d.name + ' bei (' + o.x + '|' + o.y + ') steht nicht auf festem Boden.'); return; }
        if (occ[i] >= 0) { errors.push(d.name + ' bei (' + o.x + '|' + o.y + ') überlappt ein anderes Objekt.'); return; }
        occ[i] = oi;
      }
      if (o.k === 'hq') hqs[o.team].push(o);
    });
    if (!hqs[0].length) errors.push('Kommandozentrale für Blau (Aegis) fehlt.');
    if (!hqs[1].length) errors.push('Kommandozentrale für Rot (Vanguard) fehlt.');
    if (hqs[0].length > 2 || hqs[1].length > 2) errors.push('Maximal 2 Kommandozentralen pro Team.');
    // Sektoren
    const counts = new Int32Array(C.MAX_SECTORS + 1);
    for (let i = 0; i < N; i++) counts[sector[i]]++;
    let used = 0;
    for (let s = 1; s <= C.MAX_SECTORS; s++) if (counts[s]) used++;
    if (!used) errors.push('Keine Sektoren definiert – setze Flaggen (Werkzeug „Sektoren“, Grenzen automatisch) oder male Sektoren.');
    const hqSectors = {};
    for (const t of [0, 1]) for (const o of hqs[t]) {
      const s = sector[(o.y + 1) * w + (o.x + 1)];
      if (!s) errors.push('Eine Kommandozentrale liegt in keinem Sektor.');
      else if (hqSectors[s] !== undefined && hqSectors[s] !== t) errors.push('Zwei gegnerische Kommandozentralen im selben Sektor ' + s + '.');
      else hqSectors[s] = t;
    }
    const flagOf = {};
    p.flags.forEach(f => {
      if (f.x < 0 || f.y < 0 || f.x >= w || f.y >= h) { warnings.push('Flagge außerhalb der Karte wird ignoriert.'); return; }
      const i = f.y * w + f.x;
      const s = sector[i];
      if (!s) { warnings.push('Flagge bei (' + f.x + '|' + f.y + ') liegt in keinem Sektor.'); return; }
      if (!SO.isLand(terrain[i]) && terrain[i] !== T.BRIDGE) warnings.push('Flagge in Sektor ' + s + ' steht auf unpassierbarem Feld.');
      if (occ[i] >= 0) warnings.push('Flagge in Sektor ' + s + ' wird von einem Gebäude verdeckt.');
      if (flagOf[s]) warnings.push('Sektor ' + s + ' hat mehrere Flaggen – nur die erste zählt.');
      else flagOf[s] = f;
    });
    for (let s = 1; s <= C.MAX_SECTORS; s++) {
      if (counts[s] && !flagOf[s] && hqSectors[s] === undefined) warnings.push('Sektor ' + s + ' hat keine Flagge (wird automatisch mittig gesetzt).');
    }
    // Einheiten
    p.units.forEach(u => {
      const d = SO.UNITS[u.u];
      if (u.x < 0 || u.y < 0 || u.x >= w || u.y >= h) { warnings.push(d.name + ' außerhalb der Karte wird entfernt.'); return; }
      const i = u.y * w + u.x;
      if (!SO.NAV[d.nav][terrain[i]] || occ[i] >= 0) warnings.push(d.name + ' bei (' + u.x + '|' + u.y + ') steht auf unpassierbarem Feld.');
      if (u.team < 0 && d.cls === 'inf') warnings.push('Neutrale Infanterie ist nicht möglich (' + d.name + ') – wird ignoriert.');
    });
    // Eingemauerte Spawns + Erreichbarkeit
    const passOpt = (i, optimistic) => {
      if (occ[i] >= 0) {
        const o = p.objects[occ[i]];
        return optimistic && o.k === 'barrier';
      }
      const t = terrain[i];
      if (SO.isLand(t) || t === T.BRIDGE) return true;
      return optimistic && t === T.BROKEN;
    };
    const flood = (o, optimistic) => {
      const d = SO.BUILDINGS[o.k];
      const seen = new Uint8Array(N);
      const q = [];
      for (let y = o.y - 1; y <= o.y + d.h; y++) for (let x = o.x - 1; x <= o.x + d.w; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (!seen[i] && passOpt(i, optimistic)) { seen[i] = 1; q.push(i); }
      }
      for (let qi = 0; qi < q.length; qi++) {
        const i = q[qi], x = i % w, y = (i / w) | 0;
        if (x > 0 && !seen[i - 1] && passOpt(i - 1, optimistic)) { seen[i - 1] = 1; q.push(i - 1); }
        if (x < w - 1 && !seen[i + 1] && passOpt(i + 1, optimistic)) { seen[i + 1] = 1; q.push(i + 1); }
        if (y > 0 && !seen[i - w] && passOpt(i - w, optimistic)) { seen[i - w] = 1; q.push(i - w); }
        if (y < h - 1 && !seen[i + w] && passOpt(i + w, optimistic)) { seen[i + w] = 1; q.push(i + w); }
      }
      return { seen, count: q.length };
    };
    for (const t of [0, 1]) for (const o of hqs[t]) {
      const r = flood(o, false);
      if (r.count < 12) errors.push('Spawn von ' + SO.TEAMS[t].short + ' ist komplett eingemauert.');
      else {
        const enemy = hqs[1 - t][0];
        if (enemy) {
          const ro = flood(o, true);
          let reach = false;
          for (let y = enemy.y - 1; y <= enemy.y + 3 && !reach; y++) for (let x = enemy.x - 1; x <= enemy.x + 3; x++) {
            if (x < 0 || y < 0 || x >= w || y >= h) continue;
            if (ro.seen[y * w + x]) { reach = true; break; }
          }
          if (!reach && t === 0) warnings.push('Die Kommandozentralen sind am Boden nicht verbunden – nur Hover-Skimmer & Jetpacks kommen durch.');
        }
      }
    }
    if (!p.name || p.name === 'Unbenannte Karte') warnings.push('Die Karte hat noch keinen Namen.');
    const info = {
      w, h, sectors: used, flags: Object.keys(flagOf).length, hqBlue: hqs[0].length, hqRed: hqs[1].length,
      size: w * h <= 48 * 36 ? 'S' : w * h <= 64 * 48 ? 'M' : 'L',
      maxPlayers: 4
    };
    return { ok: errors.length === 0, errors, warnings, info };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SO;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  2. KARTEN-BUILDER & STANDARDKARTEN
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – maps.js
 * MapBuilder: erzeugt Karten aus einer kompakten Form-Beschreibung
 * (Flüsse, Felsen, Straßen, Brücken …), spiegelt sie optional für faire
 * Multiplayer-Karten und berechnet die Sektoren automatisch.
 * Dazu die Standardkarten für Gefecht & Online.
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const T = SO.T, U = SO.util;
  const CH = { g: T.GRASS, w: T.WATER, r: T.ROCK, s: T.ROAD, m: T.SWAMP, b: T.BRIDGE, x: T.BROKEN };

  // Weiches Wertrauschen für organische Kanten
  function noise(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const s = t => t * t * (3 - 2 * t);
    const a = U.hash2(xi, yi, seed), b = U.hash2(xi + 1, yi, seed), c = U.hash2(xi, yi + 1, seed), d = U.hash2(xi + 1, yi + 1, seed);
    const u = s(xf), v = s(yf);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy || 1e-9;
    let t = ((px - ax) * dx + (py - ay) * dy) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  const MapBuilder = SO.MapBuilder = {
    /**
     * spec: {
     *   name, biome, w, h, base:'g', seed, mirror:'point'|'h'|'v'|null,
     *   shapes:[{t:'w', line:[[x,y],...], width, wobble, over:'g'} |
     *           {t:'r', circle:[cx,cy,r], wobble} | {t:'m', ellipse:[cx,cy,rx,ry], wobble} |
     *           {t:'s', rect:[x,y,w,h]}],
     *   bridges:[{line:[x1,y1,x2,y2], width:2, broken:false}],
     *   flags:[[x,y]...], hq:[[team,x,y]...],
     *   buildings:[['barracks',x,y], ['turret',x,y,team], ['barrier',x,y] ...],
     *   units:[['striker',team,x,y,anzahl] ...]
     * }
     * Bei mirror werden alle Objekte gespiegelt und die Teams getauscht.
     */
    build(spec) {
      const w = spec.w, h = spec.h, N = w * h;
      const seed = spec.seed || 7;
      const terrain = new Uint8Array(N).fill(CH[spec.base || 'g']);
      const paint = (shape) => {
        const val = CH[shape.t];
        const over = shape.over ? shape.over.split('').map(c => CH[c]) : null;
        const wob = shape.wobble || 0;
        const test = (x, y, inside) => {
          const i = y * w + x;
          if (over && over.indexOf(terrain[i]) < 0) return;
          if (inside) terrain[i] = val;
        };
        const nz = (x, y) => wob ? (noise(x * 0.33, y * 0.33, seed + val * 31) - 0.5) * 2 * wob : 0;
        if (shape.line) {
          const pts = shape.line, half = (shape.width || 1) / 2;
          let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
          pts.forEach(([x, y]) => { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); });
          const pad = Math.ceil(half + wob + 1);
          for (let y = Math.max(0, Math.floor(miny - pad)); y <= Math.min(h - 1, Math.ceil(maxy + pad)); y++)
            for (let x = Math.max(0, Math.floor(minx - pad)); x <= Math.min(w - 1, Math.ceil(maxx + pad)); x++) {
              let d = 1e9;
              for (let k = 0; k < pts.length - 1; k++) d = Math.min(d, segDist(x + 0.5, y + 0.5, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]));
              test(x, y, d <= half + nz(x, y));
            }
        } else if (shape.circle) {
          const [cx, cy, r] = shape.circle;
          for (let y = Math.max(0, Math.floor(cy - r - wob - 1)); y <= Math.min(h - 1, Math.ceil(cy + r + wob + 1)); y++)
            for (let x = Math.max(0, Math.floor(cx - r - wob - 1)); x <= Math.min(w - 1, Math.ceil(cx + r + wob + 1)); x++)
              test(x, y, Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r + nz(x, y));
        } else if (shape.ellipse) {
          const [cx, cy, rx, ry] = shape.ellipse;
          for (let y = Math.max(0, Math.floor(cy - ry - wob - 1)); y <= Math.min(h - 1, Math.ceil(cy + ry + wob + 1)); y++)
            for (let x = Math.max(0, Math.floor(cx - rx - wob - 1)); x <= Math.min(w - 1, Math.ceil(cx + rx + wob + 1)); x++) {
              const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
              const rr = Math.sqrt(dx * dx + dy * dy);
              test(x, y, rr <= 1 + nz(x, y) / Math.max(rx, ry));
            }
        } else if (shape.rect) {
          const [rx, ry, rw, rh] = shape.rect;
          for (let y = Math.max(0, ry); y < Math.min(h, ry + rh); y++)
            for (let x = Math.max(0, rx); x < Math.min(w, rx + rw); x++) test(x, y, true);
        }
      };
      (spec.shapes || []).forEach(paint);
      // Brücken: nur über Wasser
      (spec.bridges || []).forEach(b => {
        const [x1, y1, x2, y2] = b.line;
        const half = (b.width || 2) / 2;
        for (let y = Math.max(0, Math.floor(Math.min(y1, y2) - 2)); y <= Math.min(h - 1, Math.ceil(Math.max(y1, y2) + 2)); y++)
          for (let x = Math.max(0, Math.floor(Math.min(x1, x2) - 2)); x <= Math.min(w - 1, Math.ceil(Math.max(x1, x2) + 2)); x++) {
            const i = y * w + x;
            if (terrain[i] !== T.WATER && terrain[i] !== T.BRIDGE && terrain[i] !== T.BROKEN) continue;
            if (segDist(x + 0.5, y + 0.5, x1, y1, x2, y2) <= half) terrain[i] = b.broken ? T.BROKEN : T.BRIDGE;
          }
      });
      // Spiegeln (Terrain)
      const mir = spec.mirror;
      const mx = (x, bw) => w - x - (bw || 1), my = (y, bh) => h - y - (bh || 1);
      if (mir === 'point') { for (let i = 0; i < N; i++) if (i > (N - 1) / 2) terrain[i] = terrain[N - 1 - i]; }
      else if (mir === 'h') { for (let y = 0; y < h; y++) for (let x = Math.ceil(w / 2); x < w; x++) terrain[y * w + x] = terrain[y * w + (w - 1 - x)]; }
      else if (mir === 'v') { for (let y = Math.ceil(h / 2); y < h; y++) for (let x = 0; x < w; x++) terrain[y * w + x] = terrain[(h - 1 - y) * w + x]; }
      const mirPt = (x, y, bw, bh) => mir === 'point' ? [mx(x, bw), my(y, bh)] : mir === 'h' ? [mx(x, bw), y] : [x, my(y, bh)];

      const p = { v: 1, name: spec.name, biome: spec.biome, author: 'SECTOR OVERRIDE', w, h, terrain, sector: new Uint8Array(N), flags: [], objects: [], units: [] };
      const land = (x, y) => x >= 0 && y >= 0 && x < w && y < h && SO.isLand(terrain[y * w + x]);
      const nearestLand = (x, y) => {
        if (land(x, y)) return [x, y];
        for (let r = 1; r < 8; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (land(x + dx, y + dy)) return [x + dx, y + dy];
        }
        return [x, y];
      };
      // Flaggen (gespiegelte direkt dahinter)
      (spec.flags || []).forEach(([x, y]) => {
        const a = nearestLand(x, y); p.flags.push({ x: a[0], y: a[1] });
        if (mir) { const m = mirPt(x, y); const b = nearestLand(m[0], m[1]); p.flags.push({ x: b[0], y: b[1] }); }
      });
      (spec.hq || []).forEach(([team, x, y]) => {
        p.objects.push({ k: 'hq', team, x, y });
        if (mir) { const m = mirPt(x, y, 3, 3); p.objects.push({ k: 'hq', team: 1 - team, x: m[0], y: m[1] }); }
      });
      (spec.buildings || []).forEach(b => {
        const k = b[0], d = SO.BUILDINGS[k];
        const o = { k, x: b[1], y: b[2] };
        if (k === 'turret') o.team = b[3] === undefined ? -1 : b[3];
        p.objects.push(o);
        if (mir) {
          const m = mirPt(b[1], b[2], d.w, d.h);
          const o2 = { k, x: m[0], y: m[1] };
          if (k === 'turret') o2.team = o.team < 0 ? -1 : 1 - o.team;
          p.objects.push(o2);
        }
      });
      // Objekt-Footprints auf festen Boden zwingen (Ufer glätten)
      p.objects.forEach(o => { for (const [x, y] of SO.footprint(o)) if (x >= 0 && y >= 0 && x < w && y < h && !SO.isLand(terrain[y * w + x])) terrain[y * w + x] = T.GRASS; });
      const occ = new Uint8Array(N);
      p.objects.forEach(o => { for (const [x, y] of SO.footprint(o)) if (x >= 0 && y >= 0 && x < w && y < h) occ[y * w + x] = 1; });
      const placeUnits = (type, team, x, y, n) => {
        const d = SO.UNITS[type];
        let placed = 0;
        for (let r = 0; r < 6 && placed < n; r++) for (let dy = -r; dy <= r && placed < n; dy++) for (let dx = -r; dx <= r && placed < n; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = x + dx, ty = y + dy;
          if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
          const i = ty * w + tx;
          if (occ[i] || !SO.NAV[d.nav][terrain[i]]) continue;
          occ[i] = 1; p.units.push({ u: type, team, x: tx, y: ty }); placed++;
        }
      };
      (spec.units || []).forEach(([type, team, x, y, n]) => {
        placeUnits(type, team, x, y, n || 1);
        if (mir) { const m = mirPt(x, y); placeUnits(type, team < 0 ? -1 : 1 - team, m[0], m[1], n || 1); }
      });
      SO.autoSectors(p);
      return SO.serializeMap(p);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Standardkarten (Gefecht & Online)                                   */
  /* ------------------------------------------------------------------ */
  const STD = [
    {
      id: 'std-delta', size: 'S', players: '1v1 · 2v2',
      desc: 'Kompakte Flusskreuzung mit zwei Brücken – schnelle Duelle.',
      spec: {
        name: 'Delta-Kreuzung', biome: 'delta', w: 48, h: 36, mirror: 'point', seed: 11,
        shapes: [
          { t: 'w', line: [[17, -2], [19, 8], [24, 18]], width: 3.2, wobble: 0.8 },
          { t: 'w', line: [[24, 18], [40, 14], [50, 15]], width: 2.4, wobble: 0.8 },
          { t: 'm', circle: [9, 15, 3], wobble: 1 },
          { t: 'r', circle: [30, 4, 2.4], wobble: 1 },
          { t: 'r', circle: [40, 7, 1.8], wobble: 0.8 },
          { t: 's', line: [[5, 7], [12, 9], [18, 9.5], [26, 10], [34, 7]], width: 1, over: 'gm' },
          { t: 's', line: [[5, 7], [6, 15], [14, 21]], width: 1, over: 'gm' }
        ],
        bridges: [{ line: [15, 9.5, 23, 9.5], width: 1.8 }, { line: [33, 12.5, 33, 18.5], width: 1.8 }],
        flags: [[12, 4], [5, 19], [14, 14], [30, 9], [37, 4]],
        hq: [[0, 2, 2]],
        buildings: [['barracks', 13, 5], ['factory', 3, 24], ['lab', 38, 1], ['turret', 22, 12, -1], ['turret', 7, 2, 0]],
        units: [['striker', 0, 6, 6, 4], ['gunner', 0, 8, 7, 1], ['buggy', 0, 7, 3, 1], ['tank', -1, 27, 12, 1]]
      }
    },
    {
      id: 'std-canyon', size: 'M', players: '1v1 · 2v2',
      desc: 'Enge Canyon-Pässe, zerstörbare Felsbarrieren und eine Oase in der Mitte.',
      spec: {
        name: 'Canyon-Pass', biome: 'canyon', w: 64, h: 48, mirror: 'point', seed: 23,
        shapes: [
          { t: 'r', line: [[14, 0], [16, 8], [12, 14]], width: 3.4, wobble: 1.1 },
          { t: 'r', line: [[24, 6], [30, 12], [28, 20]], width: 3.6, wobble: 1.2 },
          { t: 'r', line: [[40, 0], [42, 8]], width: 3.2, wobble: 1 },
          { t: 'r', circle: [8, 24, 3.2], wobble: 1.2 },
          { t: 'r', circle: [50, 16, 3], wobble: 1.2 },
          { t: 'w', ellipse: [32, 24, 5, 3.2], wobble: 0.8 },
          { t: 'w', line: [[32, 24], [44, 22], [56, 26], [66, 25]], width: 2.2, wobble: 0.6 },
          { t: 'm', circle: [20, 22, 2.6], wobble: 1 },
          { t: 's', line: [[6, 9], [20, 10], [22, 16], [34, 16], [46, 12], [58, 8]], width: 1, over: 'gm' },
          { t: 's', line: [[10, 10.5], [20, 10.5]], width: 1.3, over: 'r' },
          { t: 's', line: [[24, 14.5], [34, 14.5]], width: 1.3, over: 'r' }
        ],
        bridges: [{ line: [50, 20, 50, 28], width: 2 }, { line: [40, 19.5, 40, 25.5], width: 1.6, broken: true }],
        flags: [[10, 4], [6, 16], [22, 3], [35, 6], [18, 19]],
        hq: [[0, 3, 4]],
        buildings: [['barracks', 21, 6], ['factory', 4, 17], ['lab', 46, 7], ['turret', 33, 9, -1], ['turret', 17, 15, -1], ['turret', 8, 3, 0],
          ['barrier', 14, 10], ['barrier', 29, 14]],
        units: [['striker', 0, 8, 9, 4], ['gunner', 0, 9, 10, 1], ['buggy', 0, 7, 5, 2], ['pioneer', 0, 9, 8, 1], ['buggy', -1, 36, 14, 1]]
      }
    },
    {
      id: 'std-archipel', size: 'M', players: '1v1 · 2v2',
      desc: 'Solar-Inseln, verbunden durch Brücken – Hover-Skimmer regieren das Wasser.',
      spec: {
        name: 'Solar-Archipel', biome: 'archipel', w: 64, h: 48, mirror: 'point', base: 'w', seed: 31,
        shapes: [
          { t: 'g', ellipse: [8, 8, 8, 7], wobble: 1.4 },
          { t: 'g', ellipse: [24, 6, 5, 4], wobble: 1.2 },
          { t: 'g', ellipse: [42, 7, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [8, 26, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [24, 18, 5, 4], wobble: 1.2 },
          { t: 'g', ellipse: [34, 23, 6, 4], wobble: 1.2 },
          { t: 'g', ellipse: [56, 4, 4, 3], wobble: 1 },
          { t: 'm', circle: [42, 7, 1.6], wobble: 0.6 },
          { t: 'r', circle: [24, 18, 1.4], wobble: 0.5 },
          { t: 's', line: [[6, 6], [12, 9], [18, 7], [24, 6]], width: 1, over: 'gm' }
        ],
        bridges: [{ line: [14, 8, 21, 7], width: 2 }, { line: [28, 6, 38, 7], width: 2 }, { line: [8, 13, 8, 22], width: 2 },
          { line: [13, 24, 20, 20], width: 2 }, { line: [28, 19, 30, 22], width: 2 }, { line: [24, 10, 24, 15], width: 1.6, broken: true },
          { line: [46, 6, 53, 4], width: 1.6 }],
        flags: [[13, 11], [24, 5], [42, 9], [6, 27], [23, 19]],
        hq: [[0, 3, 4]],
        buildings: [['barracks', 21, 4], ['lab', 7, 24], ['factory', 39, 4], ['turret', 33, 22, -1], ['turret', 8, 3, 0]],
        units: [['striker', 0, 8, 9, 4], ['gunner', 0, 6, 9, 1], ['hover', 0, 10, 3, 1], ['buggy', 0, 4, 9, 1], ['hover', -1, 26, 21, 1]]
      }
    },
    {
      id: 'std-zitadelle', size: 'L', players: '2v2 · 1v1',
      desc: 'Große 2v2-Festungsschlacht: zwei Kommandozentralen pro Team, Wassergräben & Tore.',
      spec: {
        name: 'Zitadellen-Ring', biome: 'zitadelle', w: 80, h: 60, mirror: 'point', seed: 47,
        shapes: [
          { t: 'w', line: [[-2, 22], [16, 20], [30, 26], [40, 30]], width: 3, wobble: 0.6 },
          { t: 'r', line: [[22, 0], [22, 10]], width: 2.2 },
          { t: 'r', line: [[0, 34], [10, 34]], width: 2.2 },
          { t: 'r', line: [[34, 8], [44, 8], [48, 14]], width: 2.4, wobble: 0.5 },
          { t: 'r', circle: [56, 22, 3], wobble: 1 },
          { t: 'm', circle: [36, 18, 3], wobble: 1 },
          { t: 's', line: [[10, 12], [28, 14], [40, 22], [40, 30]], width: 1.2, over: 'gm' },
          { t: 's', line: [[10, 12], [8, 40], [16, 48]], width: 1.2, over: 'gm' }
        ],
        bridges: [{ line: [9, 18, 9, 25], width: 2 }, { line: [27, 21, 26, 29], width: 2 }, { line: [38, 26, 38, 34], width: 2, broken: true }],
        flags: [[14, 6], [6, 28], [34, 22], [50, 4]],
        hq: [[0, 3, 3], [0, 3, 46]],
        buildings: [['barracks', 16, 7], ['factory', 4, 29], ['lab', 51, 6], ['turret', 22, 13, -1], ['barrier', 22, 11], ['barrier', 10, 34], ['turret', 8, 3, 0], ['turret', 8, 50, 0]],
        units: [['striker', 0, 8, 8, 2], ['buggy', 0, 9, 4, 1], ['striker', 0, 8, 44, 2], ['buggy', 0, 9, 49, 1], ['tank', -1, 30, 18, 1]]
      }
    }
  ];

  SO.STANDARD_MAPS = STD.map(m => {
    const data = MapBuilder.build(m.spec);
    return { id: m.id, name: m.spec.name, size: m.size, players: m.players, desc: m.desc, biome: m.spec.biome, data };
  });
  SO.getStandardMap = id => SO.STANDARD_MAPS.find(m => m.id === id) || null;

  if (typeof module !== 'undefined' && module.exports) module.exports = SO;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  3. KAMPAGNE – neue Level unten im Array SO.CAMPAIGN anhängen (Template am Ende dieses Abschnitts)
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – campaign-levels.js
 * Die Solo-Kampagne „Operation Override“ (Agent 1).
 * Jedes Level ist ein reines Datenobjekt. Neue Level einfach unten an
 * das Array anhängen – siehe kommentiertes LEVEL-TEMPLATE am Ende dieses Abschnitts.
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};

  /* Bonusziel-Typen (werden von der Engine-Statistik ausgewertet):
   *  sectorsBy   {n, t}    – n Sektoren gleichzeitig spätestens nach t Sekunden
   *  holdSectors {n}       – irgendwann n Sektoren gleichzeitig halten
   *  hijack      {n}       – n Fahrzeuge kapern (Fahrer ausgeschaltet → übernommen)
   *  repair      {n}       – n Brücken reparieren
   *  hqHealth    {frac}    – eigene Kommandozentrale fällt nie unter frac (0..1)
   *  losses      {max}     – höchstens max eigene Einheiten verlieren
   */
  SO.CAMPAIGN = [
    /* ================================================================ */
    {
      id: 1,
      name: 'Brückenkopf Delta',
      subtitle: 'Mission 1 · Grasdelta',
      biome: 'delta',
      difficulty: 'rekrut',
      parTime: 900,
      briefing: 'Kommandant, das Vanguard Syndicate hat das Flussdelta besetzt. Unsere Vorhut ist am Südufer gelandet.\n\nTempo entscheidet: Jeder Sektor, den du hältst, beschleunigt die Produktion in ALLEN deinen Fabriken. Schick deine Truppen sofort zu den Flaggen am Südufer.\n\nDanach halte die Hauptbrücke im Westen – über sie rollen die Vorstöße des Gegners. Die Ostbrücke ist gesprengt.',
      tips: [
        'Flagge berühren = Sektor gehört dir – samt Fabriken und Türmen.',
        'Buggys sind die schnellsten Flaggen-Sprinter.',
        'Tippe eine eigene Fabrik an, um ihre Produktion zu wählen.'
      ],
      objectives: {
        primary: 'Zerstöre die Kommandozentrale des Vanguard Syndicate.',
        bonus: { type: 'sectorsBy', n: 5, t: 210, text: 'Halte innerhalb von 3½ Minuten 5 Sektoren.' }
      },
      players: [
        { slot: 0, team: 0, human: true },
        { slot: 1, team: 1, diff: 'rekrut' }
      ],
      map: {
        name: 'Brückenkopf Delta', biome: 'delta', w: 64, h: 48, seed: 101,
        shapes: [
          { t: 'w', line: [[-2, 20], [14, 21], [26, 24], [38, 26], [50, 25], [66, 28]], width: 3.4, wobble: 1 },
          { t: 'w', line: [[31, 25], [33, 14], [31, 4], [33, -2]], width: 2.6, wobble: 0.8 },
          { t: 'm', circle: [12, 30, 2.4], wobble: 1 },
          { t: 'm', circle: [44, 37, 3], wobble: 1 },
          { t: 'r', circle: [26, 41, 2.4], wobble: 1 },
          { t: 'r', circle: [58, 41, 2.6], wobble: 1 },
          { t: 'r', circle: [10, 7, 2.2], wobble: 1 },
          { t: 'r', circle: [44, 18, 1.8], wobble: 0.8 },
          { t: 's', line: [[9, 38], [15, 33], [20, 29], [20, 16], [25, 10], [40, 10], [50, 8], [55, 7]], width: 1, over: 'gm' },
          { t: 's', line: [[9, 38], [30, 38], [46, 31]], width: 1, over: 'gm' }
        ],
        bridges: [{ line: [20, 17, 20, 28], width: 2 }, { line: [26, 10, 38, 10], width: 2 }, { line: [48, 21, 48, 31], width: 2, broken: true }],
        flags: [[14, 43], [16, 31], [32, 35], [46, 42], [8, 14], [24, 16], [42, 5], [47, 16]],
        hq: [[0, 5, 38], [1, 55, 5]],
        buildings: [['barracks', 18, 33], ['factory', 34, 39], ['turret', 22, 28, -1], ['barracks', 10, 15], ['turret', 24, 19, -1], ['factory', 44, 7], ['barracks', 54, 10], ['turret', 9, 36, 0], ['turret', 53, 4, 1]],
        units: [['striker', 0, 9, 37, 4], ['buggy', 0, 9, 42, 2], ['striker', 1, 52, 9, 4], ['gunner', 1, 50, 7, 1], ['buggy', 1, 58, 10, 1]]
      }
    },
    /* ================================================================ */
    {
      id: 2,
      name: 'Stahl-Hinterhalt',
      subtitle: 'Mission 2 · Wüsten-Canyon',
      biome: 'canyon',
      difficulty: 'rekrut',
      parTime: 1080,
      briefing: 'Aufklärung meldet eine schwere Panzerkolonne im Canyon. Vanguard setzt fast nur auf Stahl – Infanterie haben sie kaum.\n\nDas ist deine Chance: Marksmen schalten Fahrer aus, ohne das Fahrzeug zu zerstören. EMP-Saboteure frieren die Kolonne vorher ein. Danach steigt deine Infanterie ein – und die Panzer kämpfen für uns.\n\nIm Tal stehen außerdem zwei verlassene Strike-Tanks. Hol sie dir.',
      tips: [
        'Marksman auswählen → feindliches Fahrzeug antippen = gezielter Fahrer-Schuss.',
        'Leeres Fahrzeug (grau) mit Infanterie antippen = kapern.',
        'EMP-Saboteure werfen automatisch, sobald Fahrzeuge in Reichweite sind.'
      ],
      objectives: {
        primary: 'Zerstöre die Kommandozentrale des Vanguard Syndicate.',
        bonus: { type: 'hijack', n: 3, text: 'Kapere mindestens 3 Fahrzeuge.' }
      },
      players: [
        { slot: 0, team: 0, human: true },
        { slot: 1, team: 1, diff: 'rekrut', bias: { tank: 3, titan: 1.6, buggy: 1.2, apc: 0.4, striker: 0.35, gunner: 0.15, marksman: 0.1, rocket: 0.3, pioneer: 0.6 } }
      ],
      map: {
        name: 'Stahl-Hinterhalt', biome: 'canyon', w: 64, h: 48, seed: 202,
        shapes: [
          { t: 'r', line: [[-2, 4], [14, 7], [30, 5], [44, 8], [66, 5]], width: 4.4, wobble: 1.6 },
          { t: 'r', line: [[-2, 43], [16, 40], [32, 43], [48, 40], [66, 43]], width: 4.4, wobble: 1.6 },
          { t: 'r', circle: [22, 22, 2.8], wobble: 1.2 },
          { t: 'r', circle: [40, 25, 2.8], wobble: 1.2 },
          { t: 'r', circle: [31, 13, 2], wobble: 1 },
          { t: 'r', circle: [31, 35, 1.8], wobble: 1 },
          { t: 'w', ellipse: [32, 29, 3.2, 2], wobble: 0.6 },
          { t: 'm', circle: [18, 33, 2.2], wobble: 1 },
          { t: 's', line: [[7, 24], [18, 18], [32, 19], [45, 21], [57, 23]], width: 1, over: 'gm' }
        ],
        bridges: [],
        flags: [[14, 14], [13, 31], [25, 29], [31, 19], [38, 31], [45, 14], [48, 28]],
        hq: [[0, 3, 22], [1, 58, 21]],
        buildings: [['lab', 7, 17], ['barracks', 7, 27], ['factory', 52, 15], ['factory', 52, 28], ['turret', 34, 22, -1]],
        units: [['marksman', 0, 9, 22, 3], ['emp', 0, 10, 25, 2], ['striker', 0, 10, 20, 3],
          ['tank', 1, 46, 21, 3], ['titan', 1, 50, 22, 1], ['striker', 1, 55, 25, 1],
          ['tank', -1, 27, 24, 1], ['tank', -1, 35, 33, 1]]
      }
    },
    /* ================================================================ */
    {
      id: 3,
      name: 'Zerbrochene Passage',
      subtitle: 'Mission 3 · Wüsten-Canyon',
      biome: 'canyon',
      difficulty: 'taktiker',
      parTime: 1200,
      briefing: 'Der Fluss trennt uns vom Gegner – und alle Brücken sind gesprengt. Wer zuerst übersetzt, diktiert den Krieg.\n\nTech-Pioniere bauen gesprengte Brücken in Sekunden wieder auf. Jetpack-Springer springen über Flüsse und Schluchten und klauen unbewachte Flaggen im Hinterland.\n\nAchtung: Auch Vanguard hat Pioniere. Jede reparierte Brücke ist ein Weg in beide Richtungen.',
      tips: [
        'Pionier auswählen → gesprengte Brücke antippen = Reparatur.',
        'Jetpack-Springer springen automatisch, wenn der Fußweg zu lang ist.',
        'Titan & Rocket-Trooper können Brücken wieder sprengen (Knopf „Sprengen“).'
      ],
      objectives: {
        primary: 'Zerstöre die Kommandozentrale des Vanguard Syndicate.',
        bonus: { type: 'repair', n: 2, text: 'Repariere mindestens 2 Brücken.' }
      },
      players: [
        { slot: 0, team: 0, human: true },
        { slot: 1, team: 1, diff: 'taktiker' }
      ],
      map: {
        name: 'Zerbrochene Passage', biome: 'canyon', w: 64, h: 48, seed: 303,
        shapes: [
          { t: 'w', line: [[-2, 24], [12, 22], [24, 26], [36, 23], [48, 26], [66, 23]], width: 3.4, wobble: 0.9 },
          { t: 'r', line: [[20, -2], [21, 8], [19, 15]], width: 2.2, wobble: 0.6 },
          { t: 'r', line: [[42, 3], [44, 10], [41, 18]], width: 2.2, wobble: 0.6 },
          { t: 'r', line: [[22, 49], [23, 40], [21, 33]], width: 2.2, wobble: 0.6 },
          { t: 'r', line: [[44, 32], [46, 40], [43, 49]], width: 2.2, wobble: 0.6 },
          { t: 'r', circle: [8, 10, 2.2], wobble: 1 },
          { t: 'r', circle: [56, 38, 2.2], wobble: 1 },
          { t: 'm', circle: [32, 16, 2.2], wobble: 1 },
          { t: 'm', circle: [32, 33, 2.2], wobble: 1 },
          { t: 's', line: [[9, 40], [14, 30], [12, 19], [14, 8], [26, 4], [52, 6]], width: 1, over: 'gm' },
          { t: 's', line: [[9, 40], [32, 40], [52, 30], [52, 18], [55, 8]], width: 1, over: 'gm' }
        ],
        bridges: [{ line: [12, 18, 12, 28], width: 2, broken: true }, { line: [32, 19, 32, 30], width: 2, broken: true }, { line: [52, 19, 52, 30], width: 2, broken: true }],
        flags: [[6, 30], [30, 38], [36, 30], [54, 42], [10, 16], [30, 10], [34, 18], [56, 14]],
        hq: [[0, 5, 40], [1, 56, 5]],
        buildings: [['lab', 11, 42], ['barracks', 26, 42], ['factory', 50, 38], ['lab', 50, 4], ['barracks', 28, 4], ['factory', 6, 7], ['turret', 33, 27, -1], ['turret', 31, 20, -1]],
        units: [['pioneer', 0, 9, 38, 2], ['jetpack', 0, 11, 39, 2], ['striker', 0, 9, 42, 3],
          ['pioneer', 1, 54, 9, 1], ['striker', 1, 52, 9, 3], ['jetpack', 1, 57, 10, 1]]
      }
    },
    /* ================================================================ */
    {
      id: 4,
      name: 'Inselsturm',
      subtitle: 'Mission 4 · Solar-Archipel',
      biome: 'archipel',
      difficulty: 'taktiker',
      parTime: 1380,
      briefing: 'Das Solar-Archipel versorgt die halbe Front mit Energie. Vanguard hält die nördlichen Inseln und hat Phantom-Railguns an den Brücken versteckt.\n\nBrücken sind Todesfallen. Hover-Skimmer gleiten über das Wasser und fallen den Gegnern in die Flanke – nutze sie, um Inseln ohne Brücke zu erobern.\n\nPhantome tarnen sich im Stillstand. Nahe Einheiten oder ein Drohnenträger decken sie auf.',
      tips: [
        'Hover-Skimmer fahren über Wasser – ideal für Inseln ohne Brücke.',
        'Ein Aegis-Drohnenträger enttarnt Phantome in großem Umkreis.',
        'Getarnte Phantome verraten sich beim ersten Schuss.'
      ],
      objectives: {
        primary: 'Zerstöre die Kommandozentrale des Vanguard Syndicate.',
        bonus: { type: 'holdSectors', n: 7, text: 'Halte 7 Sektoren gleichzeitig.' }
      },
      players: [
        { slot: 0, team: 0, human: true },
        { slot: 1, team: 1, diff: 'taktiker', bias: { phantom: 2.4, hover: 1.6, tank: 1.2 } }
      ],
      map: {
        name: 'Inselsturm', biome: 'archipel', w: 80, h: 60, base: 'w', seed: 404,
        shapes: [
          { t: 'g', ellipse: [9, 50, 9, 8], wobble: 1.5 },
          { t: 'g', ellipse: [70, 9, 9, 8], wobble: 1.5 },
          { t: 'g', ellipse: [28, 50, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [12, 30, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [40, 30, 8, 6], wobble: 1.5 },
          { t: 'g', ellipse: [52, 50, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [28, 10, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [52, 10, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [68, 30, 6, 5], wobble: 1.3 },
          { t: 'g', ellipse: [72, 52, 4, 3.5], wobble: 1 },
          { t: 'r', circle: [40, 30, 2], wobble: 0.6 },
          { t: 'm', circle: [12, 30, 1.8], wobble: 0.6 },
          { t: 'm', circle: [68, 30, 1.8], wobble: 0.6 },
          { t: 's', line: [[8, 48], [16, 49], [28, 50]], width: 1, over: 'gm' },
          { t: 's', line: [[70, 10], [60, 10], [52, 10]], width: 1, over: 'gm' }
        ],
        bridges: [
          { line: [17, 50, 23, 50], width: 2 }, { line: [10, 42, 11, 35], width: 2 },
          { line: [33, 48, 36, 35], width: 2 }, { line: [57, 11, 64, 10], width: 2 },
          { line: [69, 17, 68, 25], width: 2 }, { line: [44, 25, 48, 15], width: 2 },
          { line: [33, 12, 46, 11], width: 1.6, broken: true }, { line: [57, 48, 66, 50], width: 1.6 }
        ],
        flags: [[28, 49], [12, 29], [40, 33], [52, 49], [28, 9], [52, 10], [68, 29], [72, 52]],
        hq: [[0, 4, 49], [1, 73, 6]],
        buildings: [['lab', 9, 54], ['barracks', 13, 45], ['factory', 25, 52], ['lab', 66, 4], ['factory', 66, 13], ['barracks', 50, 6],
          ['turret', 43, 29, -1], ['turret', 70, 27, -1]],
        units: [['hover', 0, 12, 51, 2], ['striker', 0, 8, 46, 3], ['buggy', 0, 11, 49, 1],
          ['phantom', 1, 46, 19, 1], ['phantom', 1, 66, 22, 1], ['striker', 1, 70, 12, 3], ['hover', 1, 72, 14, 1]]
      }
    },
    /* ================================================================ */
    {
      id: 5,
      name: 'Zitadelle Omega',
      subtitle: 'Mission 5 · Tech-Zitadelle',
      biome: 'zitadelle',
      difficulty: 'kommandant',
      parTime: 1980,
      briefing: 'Das Herz des Syndicate: Zitadelle Omega. Zwei Festungen mit eigenen Kommandozentralen, Wassergräben, Toren und einem Kommandanten, der an zwei Fronten gleichzeitig angreift.\n\nDu musst BEIDE Kommandozentralen zerstören. Halte deine Basis, während du die schwächere Festung zuerst knackst.\n\nDein Aegis-Drohnenträger schützt Verbündete mit einem Energieschild. Titans sprengen die Tor-Barrieren.',
      tips: [
        'Beide feindlichen Kommandozentralen müssen fallen.',
        'Drohnenträger-Schild: −40 % Schaden für alle Verbündeten im Umkreis.',
        'Pioniere reparieren deine Kommandozentrale und Türme.'
      ],
      objectives: {
        primary: 'Zerstöre beide Kommandozentralen der Zitadelle Omega.',
        bonus: { type: 'hqHealth', frac: 0.5, text: 'Deine Kommandozentrale behält über 50 % Struktur.' }
      },
      players: [
        { slot: 0, team: 0, human: true },
        { slot: 1, team: 1, diff: 'kommandant', cap: 22 },
        { slot: 3, team: 1, diff: 'kommandant', cap: 22 }
      ],
      map: {
        name: 'Zitadelle Omega', biome: 'zitadelle', w: 80, h: 60, seed: 505,
        shapes: [
          { t: 'r', line: [[40, -2], [40, 10], [39, 22]], width: 3.4, wobble: 1 },
          { t: 'w', line: [[-2, 17], [8, 18], [18, 16], [22, 8], [21, -2]], width: 2.6, wobble: 0.4 },
          { t: 'w', line: [[82, 17], [72, 18], [62, 16], [58, 8], [59, -2]], width: 2.6, wobble: 0.4 },
          { t: 'r', circle: [20, 38, 2.6], wobble: 1 },
          { t: 'r', circle: [60, 38, 2.6], wobble: 1 },
          { t: 'r', circle: [40, 32, 2], wobble: 1 },
          { t: 'm', circle: [12, 46, 2.6], wobble: 1 },
          { t: 'm', circle: [68, 46, 2.6], wobble: 1 },
          { t: 's', line: [[40, 50], [40, 40], [28, 30], [14, 22], [10, 10]], width: 1.2, over: 'gm' },
          { t: 's', line: [[40, 40], [52, 30], [66, 22], [70, 10]], width: 1.2, over: 'gm' }
        ],
        bridges: [{ line: [12, 14, 13, 21], width: 2 }, { line: [17, 9, 24, 10], width: 2 }, { line: [67, 14, 66, 21], width: 2 }, { line: [56, 10, 63, 9], width: 2 }],
        flags: [[28, 26], [52, 26], [8, 30], [72, 30], [26, 4], [54, 4], [24, 48], [56, 48]],
        hq: [[0, 38, 52], [1, 6, 5], [1, 70, 5]],
        buildings: [['lab', 33, 52], ['barracks', 44, 52], ['factory', 38, 46],
          ['barracks', 13, 4], ['factory', 4, 11], ['barracks', 64, 4], ['factory', 73, 11], ['lab', 46, 4],
          ['turret', 11, 12, 1], ['turret', 15, 9, 1], ['turret', 68, 12, 1], ['turret', 64, 9, 1],
          ['barrier', 12, 13], ['barrier', 67, 13], ['turret', 26, 28, -1], ['turret', 53, 28, -1], ['turret', 35, 49, 0], ['turret', 45, 49, 0]],
        units: [['drone', 0, 40, 49, 1], ['titan', 0, 40, 47, 1], ['tank', 0, 37, 48, 2], ['striker', 0, 42, 50, 4], ['pioneer', 0, 36, 50, 2], ['rocket', 0, 43, 48, 2],
          ['tank', 1, 10, 9, 1], ['striker', 1, 8, 12, 3], ['tank', 1, 70, 9, 1], ['striker', 1, 72, 12, 3]]
      }
    }
  ];

  /* Karten werden beim ersten Zugriff gebaut und gecacht */
  const cache = {};
  SO.getLevelMap = function (level) {
    if (!cache[level.id]) cache[level.id] = SO.MapBuilder.build(level.map);
    return cache[level.id];
  };
  SO.getLevel = id => SO.CAMPAIGN.find(l => l.id === id) || null;

  /* ====================================================================
   * LEVEL-TEMPLATE – zum Erweitern kopieren, ins Array oben einfügen
   * und die id fortlaufend vergeben (6, 7, 8 …). Fertig!
   * --------------------------------------------------------------------
   * {
   *   id: 6,                                   // fortlaufende Nummer
   *   name: 'Mein neues Level',
   *   subtitle: 'Mission 6 · Grasdelta',
   *   biome: 'delta',                          // delta | canyon | archipel | zitadelle
   *   difficulty: 'kommandant',                // Anzeige im Menü
   *   parTime: 900,                            // Sekunden (Echtzeit, Tempo „Normal“) für den Zeit-Stern
   *   briefing: 'Absatz 1\n\nAbsatz 2',
   *   tips: ['Tipp 1', 'Tipp 2'],
   *   rules: { hqFlag: false, territory: 0, timeLimit: 0, speed: 'normal' }, // optional
   *   objectives: {
   *     primary: 'Zerstöre die feindliche Kommandozentrale.',
   *     bonus: { type: 'losses', max: 15, text: 'Verliere höchstens 15 Einheiten.' }
   *   },
   *   players: [
   *     { slot: 0, team: 0, human: true },
   *     { slot: 1, team: 1, diff: 'kommandant', cap: 40,
   *       bias: { tank: 2, rocket: 1.5 } }      // optional: KI-Vorlieben
   *   ],
   *   map: {                                   // MapBuilder-Spezifikation (siehe maps.js)
   *     name: 'Mein neues Level', biome: 'delta', w: 64, h: 48, seed: 606,
   *     base: 'g',                             // Grundterrain: g Gras, w Wasser …
   *     shapes: [
   *       { t: 'w', line: [[0, 24], [64, 24]], width: 3, wobble: 1 },   // Fluss
   *       { t: 'r', circle: [20, 10, 3], wobble: 1 },                   // Felsen
   *       { t: 's', line: [[5, 40], [60, 8]], width: 1, over: 'gm' }    // Straße
   *     ],
   *     bridges: [{ line: [32, 20, 32, 28], width: 2, broken: false }],
   *     flags: [[10, 30], [30, 34], [50, 14]],  // Sektoren werden automatisch berechnet
   *     hq: [[0, 4, 40], [1, 57, 4]],           // [team, x, y] (3×3, linke obere Ecke)
   *     buildings: [['barracks', 12, 36], ['factory', 48, 10], ['lab', 30, 30],
   *                 ['turret', 32, 18, -1], ['barrier', 20, 24]],
   *     units: [['striker', 0, 8, 38, 3], ['tank', -1, 30, 24, 1]] // -1 = leeres Fahrzeug
   *   }
   * }
   * ==================================================================== */

  if (typeof module !== 'undefined' && module.exports) module.exports = SO;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  4. ENGINE
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – engine.js
 * Deterministische Spiel-Engine (Agent 4). Läuft identisch im Browser
 * (Solo: Kampagne, Gefecht, Editor-Test) und im Node-Server (Online).
 *  - Fester Zeitschritt (20 Ticks/s × Spieltempo)
 *  - A*-Pathfinding mit 3 Bewegungsprofilen, dynamisch bei Brücken/Barrieren
 *  - Sektoren & Flaggen, dynamische Produktion, Fahrer-Mechanik, Kapern,
 *    APC, Jetpack-Sprung, EMP, Tarnung, Energieschild, Brückenbau
 *  - Kompakte Snapshots für den Netcode
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const C = SO.C, T = SO.T, UNITS = SO.UNITS, BUILD = SO.BUILDINGS, MULT = SO.MULT, NAV = SO.NAV, U = SO.util;
  const WEAPONS = ['bullet', 'sniper', 'rocket', 'cannon', 'rail', 'emp'];
  const W_IDX = {}; WEAPONS.forEach((w, i) => { W_IDX[w] = i; });
  const ARMOR = { bridge: 'bridge', barrier: 'barrier', building: 'building' };
  const CELL = 2;

  function mkStats() {
    return { kills: 0, losses: 0, captures: 0, hijacks: 0, driverKills: 0, repairs: 0, bridgesDestroyed: 0, built: 0, maxSectors: 0, reach: new Array(C.MAX_SECTORS + 2).fill(-1), hqMinFrac: 1, jumps: 0 };
  }

  /* --------------------------- Binär-Heap ---------------------------- */
  class Heap {
    constructor(cap) { this.i = new Int32Array(cap); this.f = new Float32Array(cap); this.n = 0; }
    push(i, f) {
      if (this.n >= this.i.length) { const ni = new Int32Array(this.i.length * 2), nf = new Float32Array(this.f.length * 2); ni.set(this.i); nf.set(this.f); this.i = ni; this.f = nf; }
      let c = this.n++;
      const I = this.i, F = this.f;
      while (c > 0) { const p = (c - 1) >> 1; if (F[p] <= f) break; I[c] = I[p]; F[c] = F[p]; c = p; }
      I[c] = i; F[c] = f;
    }
    pop() {
      const I = this.i, F = this.f;
      const top = I[0];
      const n = --this.n;
      if (n > 0) {
        const li = I[n], lf = F[n];
        let c = 0;
        for (;;) {
          let l = c * 2 + 1;
          if (l >= n) break;
          if (l + 1 < n && F[l + 1] < F[l]) l++;
          if (F[l] >= lf) break;
          I[c] = I[l]; F[c] = F[l]; c = l;
        }
        I[c] = li; F[c] = lf;
      }
      return top;
    }
  }

  class Engine {
    /**
     * @param map  serialisierte Karte (JSON/Objekt) oder geparste Karte
     * @param opts {players:[{slot,team,name,bot,diff,bias,cap}], seed, rules, mode:'1v1'|'2v2', view:true}
     *             view = nur Darstellung (Online-Client): keine KI, kein step()
     */
    constructor(map, opts) {
      opts = opts || {};
      this.raw = typeof map === 'string' ? JSON.parse(map) : map;
      const p = SO.parseMap(this.raw);
      this.parsed = p;
      this.name = p.name; this.biome = p.biome; this.decor = p.decor !== false;
      this.w = p.w; this.h = p.h; this.N = p.w * p.h;
      this.terrain = new Uint8Array(p.terrain);
      this.sectorOf = new Uint8Array(p.sector);
      this.rules = SO.normalizeRules(opts.rules);
      this.speed = SO.SPEEDS[this.rules.speed].mult;
      this.dt = C.DT * this.speed;
      this.mode = opts.mode || '1v1';
      this.view = !!opts.view;
      this.seed = (opts.seed >>> 0) || 1234567;
      this.rng = U.rng(this.seed);
      this.tick = 0; this.time = 0;
      this.nextId = 1;
      this.events = [];
      this.units = []; this.unitById = new Map();
      this.buildings = []; this.bridges = []; this.barriers = [];
      this.shots = [];
      this.sectors = [];
      this.sectorList = [];
      this.players = [];
      this.ais = [];
      this.winner = -1; this.winReason = '';
      this.navVersion = 1; this.terrainVersion = 1; this.sectorVersion = 1;
      this.blocked = new Uint8Array(this.N);
      this.objAt = new Int32Array(this.N).fill(-1);       // Gebäude-ID je Tile
      this.barrierAt = new Int32Array(this.N).fill(-1);   // Barriere-ID je Tile
      this.bridgeOf = new Int16Array(this.N).fill(-1);
      this.stats = [mkStats(), mkStats()];
      this.teamSpeed = [1, 1];
      this.teamSectors = [0, 0];
      this.teamCapturable = [0, 0];
      this.territoryHold = [0, 0];
      this.capturableCount = 0;
      this.hqFlags = [];
      this.gw = Math.ceil(this.w / CELL); this.gh = Math.ceil(this.h / CELL);
      this.cells = new Array(this.gw * this.gh);
      for (let i = 0; i < this.cells.length; i++) this.cells[i] = [];
      this._compCache = {};
      this._pathBudget = 0;
      this._initPath();
      this._setupPlayers(opts.players || [{ slot: 0, team: 0, name: 'Blau' }, { slot: 1, team: 1, name: 'Rot', bot: true }]);
      this._compile(p);
      this._recount();
      if (!this.view && SO.AI) for (const pl of this.players) if (pl && pl.bot) this.setBot(pl.slot, pl.diff, pl.bias);
    }

    /* =========================== Setup =========================== */
    _setupPlayers(list) {
      this.teamPlayers = [[], []];
      for (const p of list) {
        if (!p || p.slot === undefined) continue;
        const diff = SO.DIFFICULTIES[p.diff] ? p.diff : 'taktiker';
        const team = p.team === 1 ? 1 : 0;
        this.players[p.slot] = {
          slot: p.slot, team, name: p.name || ('Spieler ' + (p.slot + 1)), bot: !!p.bot, diff, bias: p.bias || null,
          prodMult: p.bot ? SO.DIFFICULTIES[diff].prodMult : 1,
          cap: p.cap || (this.mode === '2v2' ? C.UNIT_CAP_2V2 : C.UNIT_CAP_1V1), unitCount: 0
        };
        this.teamPlayers[team].push(p.slot);
      }
      this.teamPlayers.forEach(a => a.sort((x, y) => x - y));
    }

    _ownerFor(team, k) {
      const tp = this.teamPlayers[team];
      return tp && tp.length ? tp[k % tp.length] : -1;
    }

    _compile(p) {
      const w = this.w, N = this.N, ter = this.terrain;
      // ---- Sektoren
      const cnt = new Int32Array(C.MAX_SECTORS + 1), sx = new Float64Array(C.MAX_SECTORS + 1), sy = new Float64Array(C.MAX_SECTORS + 1);
      for (let i = 0; i < N; i++) { const s = this.sectorOf[i]; if (s) { cnt[s]++; sx[s] += i % w + 0.5; sy[s] += ((i / w) | 0) + 0.5; } }
      for (let s = 1; s <= C.MAX_SECTORS; s++) if (cnt[s]) {
        const sec = { id: s, team: -1, ctrl: -1, flag: null, isHQ: false, tiles: cnt[s], cx: sx[s] / cnt[s], cy: sy[s] / cnt[s] };
        this.sectors[s] = sec; this.sectorList.push(sec);
      }
      // ---- Brücken (Zusammenhangskomponenten)
      for (let i = 0; i < N; i++) {
        if ((ter[i] !== T.BRIDGE && ter[i] !== T.BROKEN) || this.bridgeOf[i] >= 0) continue;
        const id = this.bridges.length, tiles = [], q = [i];
        this.bridgeOf[i] = id;
        let intact = true;
        while (q.length) {
          const c = q.pop(); tiles.push(c);
          if (ter[c] === T.BROKEN) intact = false;
          const x = c % w, y = (c / w) | 0;
          const nb = [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, y > 0 ? c - w : -1, y < this.h - 1 ? c + w : -1];
          for (const n of nb) if (n >= 0 && this.bridgeOf[n] < 0 && (ter[n] === T.BRIDGE || ter[n] === T.BROKEN)) { this.bridgeOf[n] = id; q.push(n); }
        }
        let cx = 0, cy = 0;
        for (const t of tiles) { ter[t] = intact ? T.BRIDGE : T.BROKEN; cx += t % w + 0.5; cy += ((t / w) | 0) + 0.5; }
        const edge = [], seen = new Set();
        for (const t of tiles) {
          const x = t % w, y = (t / w) | 0;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= this.h) continue;
            const n = ny * w + nx;
            if (SO.isLand(ter[n]) && !seen.has(n)) { seen.add(n); edge.push(n); }
          }
        }
        this.bridges.push({ id, tiles, tileSet: new Set(tiles), state: intact ? 1 : 0, hp: intact ? C.BRIDGE_HP : 0, maxHp: C.BRIDGE_HP, repair: 0, cx: cx / tiles.length, cy: cy / tiles.length, edge });
      }
      // ---- Objekte
      const hqByTeam = [[], []];
      for (const o of p.objects) {
        const d = BUILD[o.k];
        if (o.x < 0 || o.y < 0 || o.x + d.w > w || o.y + d.h > this.h) continue;
        if (o.k === 'barrier') {
          const i = o.y * w + o.x;
          if (this.blocked[i]) continue;
          const ba = { id: this.barriers.length, x: o.x, y: o.y, idx: i, hp: d.hp, maxHp: d.hp, alive: true };
          this.barriers.push(ba); this.blocked[i] = 2; this.barrierAt[i] = ba.id;
          continue;
        }
        let clash = false;
        for (const [x, y] of SO.footprint(o)) if (this.blocked[y * w + x]) clash = true;
        if (clash) continue;
        const b = {
          id: this.buildings.length, kind: o.k, def: d, x: o.x, y: o.y, w: d.w, h: d.h, cx: o.x + d.w / 2, cy: o.y + d.h / 2,
          team: -1, ctrl: -1, sector: this.sectorOf[Math.floor(o.y + d.h / 2) * w + Math.floor(o.x + d.w / 2)],
          hp: d.hp || 1, maxHp: d.hp || 1, alive: true, prod: d.produces ? { type: d.produces[0], t: 0, blocked: false } : null,
          cd: 1, stun: 0, rally: null, repair: 0, aim: Math.PI / 2, initTeam: o.k === 'hq' ? o.team : (o.team === undefined ? -1 : o.team), fireT: 0
        };
        this.buildings.push(b);
        for (const [x, y] of SO.footprint(o)) { this.blocked[y * w + x] = 1; this.objAt[y * w + x] = b.id; }
        if (o.k === 'hq') hqByTeam[o.team].push(b);
      }
      // ---- HQs → Spieler & Sektoren
      for (const t of [0, 1]) hqByTeam[t].forEach((b, k) => {
        b.team = t; b.ctrl = this._ownerFor(t, k);
        const s = this.sectors[b.sector];
        if (s && !s.isHQ) { s.isHQ = true; s.team = t; s.ctrl = b.ctrl; }
      });
      // ---- Flaggen
      for (const f of p.flags) {
        if (f.x < 0 || f.y < 0 || f.x >= w || f.y >= this.h) continue;
        const s = this.sectors[this.sectorOf[f.y * w + f.x]];
        if (s && !s.flag && !s.isHQ) s.flag = { x: f.x + 0.5, y: f.y + 0.5 };
      }
      for (const s of this.sectorList) {
        if (s.isHQ || s.flag) continue;
        let best = -1, bd = 1e9;
        for (let i = 0; i < N; i++) {
          if (this.sectorOf[i] !== s.id || this.blocked[i] || !SO.isLand(ter[i])) continue;
          const d = (i % w + 0.5 - s.cx) ** 2 + (((i / w) | 0) + 0.5 - s.cy) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
        if (best >= 0) s.flag = { x: best % w + 0.5, y: ((best / w) | 0) + 0.5 };
      }
      this.capturableCount = this.sectorList.filter(s => !s.isHQ && s.flag).length;
      // ---- Gebäude erben Sektorbesitz
      for (const b of this.buildings) {
        if (b.kind === 'hq') continue;
        const s = this.sectors[b.sector];
        if (s && s.team >= 0) { b.team = s.team; b.ctrl = s.ctrl; }
        else if (b.kind === 'turret' && b.initTeam >= 0) { b.team = b.initTeam; b.ctrl = this._ownerFor(b.initTeam, 0); }
      }
      for (const b of this.buildings) b.exit = this._findExit(b);
      // ---- Basis-Flaggen (Regel)
      if (this.rules.hqFlag) for (const b of this.buildings) if (b.kind === 'hq') this.hqFlags.push({ b: b.id, team: b.team, x: b.exit.x, y: b.exit.y + 0.6 });
      // ---- Start-Einheiten
      const k = [0, 0];
      for (const su of p.units) {
        const d = UNITS[su.u];
        if (su.x < 0 || su.y < 0 || su.x >= w || su.y >= this.h) continue;
        if (su.team < 0 && d.cls === 'inf') continue;
        if (!this.passIdx(d.nav, su.y * w + su.x)) continue;
        const owner = su.team >= 0 ? this._ownerFor(su.team, k[su.team]++) : -1;
        if (su.team >= 0 && owner < 0) continue;
        this._spawn(su.u, su.team, owner, su.x + 0.5, su.y + 0.5);
      }
    }

    _findExit(b) {
      const w = this.w;
      const ok = (x, y) => x >= 0 && y >= 0 && x < w && y < this.h && !this.blocked[y * w + x] && NAV.veh[this.terrain[y * w + x]] > 0;
      const bx = b.x + Math.floor(b.w / 2), by = b.y + b.h;
      if (ok(bx, by)) return { x: bx + 0.5, y: by + 0.5 };
      let best = null, bd = 1e9;
      for (let r = 1; r < 6 && !best; r++) {
        for (let y = b.y - r; y < b.y + b.h + r; y++) for (let x = b.x - r; x < b.x + b.w + r; x++) {
          if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) continue;
          if (!ok(x, y) && !(this.passIdx('inf', y * w + x) && x >= 0 && y >= 0 && x < w && y < this.h)) continue;
          const d = (x - bx) ** 2 + (y - by) ** 2;
          if (d < bd) { bd = d; best = { x: x + 0.5, y: y + 0.5 }; }
        }
      }
      return best || { x: b.cx, y: b.y + b.h + 0.5 };
    }

    setBot(slot, diff, bias) {
      const pl = this.players[slot];
      if (!pl || !SO.AI) return;
      this.ais = this.ais.filter(a => a.slot !== slot);
      pl.bot = true; pl.diff = SO.DIFFICULTIES[diff] ? diff : 'taktiker'; pl.bias = bias || pl.bias;
      pl.prodMult = SO.DIFFICULTIES[pl.diff].prodMult;
      this.ais.push(new SO.AI(this, slot, pl.diff, pl.bias));
    }
    removeBot(slot) {
      const pl = this.players[slot];
      this.ais = this.ais.filter(a => a.slot !== slot);
      if (pl) { pl.bot = false; pl.prodMult = 1; }
    }

    /* ====================== Navigation ====================== */
    passIdx(nav, i) { return this.blocked[i] ? 0 : NAV[nav][this.terrain[i]]; }
    passXY(nav, x, y) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
      return this.passIdx(nav, (y | 0) * this.w + (x | 0));
    }
    _initPath() {
      const N = this.N;
      this._g = new Float32Array(N);
      this._par = new Int32Array(N);
      this._stamp = new Uint32Array(N);
      this._closed = new Uint32Array(N);
      this._st = 0;
      this._heap = new Heap(4096);
    }
    _comp(nav) {
      const c = this._compCache[nav];
      if (c && c.v === this.navVersion) return c.a;
      const a = new Int32Array(this.N), w = this.w, h = this.h;
      let id = 0;
      const q = new Int32Array(this.N);
      for (let i = 0; i < this.N; i++) {
        if (a[i] || !this.passIdx(nav, i)) continue;
        id++; let qh = 0, qt = 0; q[qt++] = i; a[i] = id;
        while (qh < qt) {
          const c2 = q[qh++], x = c2 % w, y = (c2 / w) | 0;
          if (x > 0 && !a[c2 - 1] && this.passIdx(nav, c2 - 1)) { a[c2 - 1] = id; q[qt++] = c2 - 1; }
          if (x < w - 1 && !a[c2 + 1] && this.passIdx(nav, c2 + 1)) { a[c2 + 1] = id; q[qt++] = c2 + 1; }
          if (y > 0 && !a[c2 - w] && this.passIdx(nav, c2 - w)) { a[c2 - w] = id; q[qt++] = c2 - w; }
          if (y < h - 1 && !a[c2 + w] && this.passIdx(nav, c2 + w)) { a[c2 + w] = id; q[qt++] = c2 + w; }
        }
      }
      this._compCache[nav] = { v: this.navVersion, a };
      return a;
    }
    compAt(nav, x, y) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
      return this._comp(nav)[(y | 0) * this.w + (x | 0)];
    }
    _nearestInComp(comp, cid, tx, ty) {
      const w = this.w;
      // zuerst lokal suchen
      const cx = tx | 0, cy = ty | 0;
      for (let r = 0; r < 10; r++) {
        let best = -1, bd = 1e9;
        for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
          if (x < 0 || y < 0 || x >= w || y >= this.h) continue;
          const i = y * w + x;
          if (comp[i] !== cid) continue;
          const d = (x + 0.5 - tx) ** 2 + (y + 0.5 - ty) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
        if (best >= 0) return best;
      }
      let best = -1, bd = 1e18;
      for (let i = 0; i < this.N; i++) {
        if (comp[i] !== cid) continue;
        const d = (i % w + 0.5 - tx) ** 2 + (((i / w) | 0) + 0.5 - ty) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    }

    /** A* → Liste von Wegpunkten [[x,y],...] oder null */
    findPath(nav, sx, sy, tx, ty) {
      const w = this.w, h = this.h;
      tx = U.clamp(tx, 0.05, w - 0.05); ty = U.clamp(ty, 0.05, h - 0.05);
      const comp = this._comp(nav);
      let s = (sy | 0) * w + (sx | 0);
      if (s < 0 || s >= this.N) return null;
      if (!comp[s]) {
        // Start auf unpassierbarem Feld (z. B. weggeschoben): nächstes freies Feld
        let best = -1, bd = 1e9;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const x = (sx | 0) + dx, y = (sy | 0) + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const i = y * w + x;
          if (!comp[i]) continue;
          const d = (x + 0.5 - sx) ** 2 + (y + 0.5 - sy) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
        if (best < 0) return null;
        s = best;
      }
      let t = (ty | 0) * w + (tx | 0);
      let exact = true;
      if (comp[t] !== comp[s]) { t = this._nearestInComp(comp, comp[s], tx, ty); exact = false; if (t < 0) return null; }
      if (s === t) return [[exact ? tx : t % w + 0.5, exact ? ty : ((t / w) | 0) + 0.5]];
      const st = ++this._st;
      const g = this._g, par = this._par, stamp = this._stamp, closed = this._closed, heap = this._heap;
      const navArr = NAV[nav], ter = this.terrain, blk = this.blocked;
      const hmul = 1 / SO.NAV_MAX[nav];
      const txi = t % w, tyi = (t / w) | 0;
      const H = (i) => { const dx = Math.abs(i % w - txi), dy = Math.abs(((i / w) | 0) - tyi); return (dx + dy + (1.4142 - 2) * Math.min(dx, dy)) * hmul * 1.05; };
      heap.n = 0;
      g[s] = 0; stamp[s] = st; par[s] = -1;
      heap.push(s, H(s));
      let found = false, iter = 0;
      const fac = (i) => blk[i] ? 0 : navArr[ter[i]];
      while (heap.n) {
        const c = heap.pop();
        if (closed[c] === st) continue;
        closed[c] = st;
        if (c === t) { found = true; break; }
        if (++iter > this.N * 2) break;
        const cx = c % w, cy = (c / w) | 0, gc = g[c];
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= w) continue;
            const n = ny * w + nx;
            if (closed[n] === st) continue;
            const f = fac(n);
            if (!f) continue;
            if (dx && dy && (!fac(cy * w + nx) || !fac(ny * w + cx))) continue;
            const ng = gc + (dx && dy ? 1.4142 : 1) / f;
            if (stamp[n] !== st || ng < g[n]) { stamp[n] = st; g[n] = ng; par[n] = c; heap.push(n, ng + H(n)); }
          }
        }
      }
      if (!found) return null;
      const tiles = [];
      for (let c = t; c >= 0; c = par[c]) tiles.push(c);
      tiles.reverse();
      const pts = tiles.map(i => [i % w + 0.5, ((i / w) | 0) + 0.5]);
      pts[0] = [sx, sy];
      if (exact) pts[pts.length - 1] = [tx, ty];
      return this._smooth(nav, pts);
    }
    _los(nav, ax, ay, bx, by) {
      const d = Math.hypot(bx - ax, by - ay);
      const n = Math.ceil(d / 0.3);
      const f0 = this.passXY(nav, ax, ay), f1 = this.passXY(nav, bx, by);
      const minF = Math.min(f0 || 1, f1 || 1) * 0.95;
      for (let k = 1; k < n; k++) {
        const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n;
        const f = this.passXY(nav, x, y);
        if (!f || f < minF) return false;
        // Ecken nicht schneiden
        const fx = this.passXY(nav, x + 0.3, y), fx2 = this.passXY(nav, x - 0.3, y), fy = this.passXY(nav, x, y + 0.3), fy2 = this.passXY(nav, x, y - 0.3);
        if (!fx || !fx2 || !fy || !fy2) return false;
      }
      return true;
    }
    _smooth(nav, pts) {
      if (pts.length <= 2) return pts.slice(1);
      const out = [];
      let i = 0;
      while (i < pts.length - 1) {
        let j = Math.min(pts.length - 1, i + 14);
        while (j > i + 1 && !this._los(nav, pts[i][0], pts[i][1], pts[j][0], pts[j][1])) j--;
        out.push(pts[j]);
        i = j;
      }
      return out;
    }
    pathLength(sx, sy, path) {
      let L = 0, x = sx, y = sy;
      for (const p of path) { L += Math.hypot(p[0] - x, p[1] - y); x = p[0]; y = p[1]; }
      return L;
    }

    /* ====================== Einheiten ====================== */
    _spawn(type, team, owner, x, y) {
      const d = UNITS[type];
      const u = {
        id: this.nextId++, type, def: d, team, owner, x, y, px: x, py: y, z: 0, pz: 0,
        angle: team === 1 ? Math.PI : 0, aim: team === 1 ? Math.PI : 0, pangle: team === 1 ? Math.PI : 0, paim: team === 1 ? Math.PI : 0, hp: d.hp, maxHp: d.hp,
        order: null, path: null, pi: 0, goal: null, needPath: false, chaseT: 0,
        autoT: null, acqT: 0, cd: 0.2 + this.rng() * 0.5, stun: 0, jump: null, jumpCd: 0, empCd: 2,
        stillT: 0, cloaked: false, det: 0, shield: false, moving: false, fireT: 0,
        cargo: d.capacity ? [] : null, cargoN: 0, crew: d.cls === 'veh' ? team >= 0 : true,
        dead: false, boarded: false, stuckT: 0, stuckN: 0, lastX: x, lastY: y, guardX: x, guardY: y,
        healRef: null, healT: 0, sparkT: 0, task: null
      };
      this.units.push(u); this.unitById.set(u.id, u);
      return u;
    }
    _ev(a) { this.events.push(a); }
    drainEvents() { const e = this.events; this.events = []; return e; }

    _orderMove(u, x, y) {
      u.order = { t: 'move', x, y };
      u.goal = { x, y };
      u.needPath = true; u.path = null; u.stuckN = 0;
    }
    _formationSlots(x, y, n, nav) {
      const w = this.w, h = this.h;
      const slots = [];
      let start = (y | 0) * w + (x | 0);
      const ok = i => this.passIdx(nav, i) > 0;
      if (!ok(start)) {
        const comp = this._comp(nav);
        let best = -1, bd = 1e9;
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
          const xx = (x | 0) + dx, yy = (y | 0) + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const i = yy * w + xx;
          if (!comp[i]) continue;
          const d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = i; }
        }
        if (best < 0) return slots;
        start = best;
      }
      const seen = new Set([start]), q = [start];
      for (let qi = 0; qi < q.length && slots.length < n; qi++) {
        const c = q[qi];
        slots.push(c);
        const cx = c % w, cy = (c / w) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (!seen.has(ni) && ok(ni)) { seen.add(ni); q.push(ni); }
        }
      }
      return slots;
    }
    _groupMove(units, x, y) {
      if (!units.length) return;
      x = U.clamp(x, 0.1, this.w - 0.1); y = U.clamp(y, 0.1, this.h - 0.1);
      if (units.length === 1) { this._orderMove(units[0], x, y); return; }
      const groundNav = units.some(u => u.def.nav !== 'hover') ? 'inf' : 'hover';
      const slots = this._formationSlots(x, y, units.length + 4, groundNav);
      const sorted = units.slice().sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      const used = new Set();
      for (const u of sorted) {
        let pick = -1;
        for (const s of slots) if (!used.has(s) && this.passIdx(u.def.nav, s)) { pick = s; break; }
        if (pick >= 0) {
          used.add(pick);
          const jx = (U.hash2(u.id, pick, 3) - 0.5) * 0.3, jy = (U.hash2(pick, u.id, 5) - 0.5) * 0.3;
          this._orderMove(u, pick % this.w + 0.5 + jx, ((pick / this.w) | 0) + 0.5 + jy);
        } else this._orderMove(u, x, y);
      }
    }

    _computePath(u) {
      const g = u.goal;
      if (!g) return;
      const d = u.def;
      if (d.jump && u.jumpCd <= 0) {
        const direct = Math.hypot(g.x - u.x, g.y - u.y);
        if (direct > 2.5) {
          const comp = this._comp('inf');
          const cs = comp[(u.y | 0) * this.w + (u.x | 0)], ct = this.compAt('inf', g.x, g.y);
          let need = cs !== ct || !ct;
          let path = null;
          if (!need) {
            path = this.findPath('inf', u.x, u.y, g.x, g.y);
            if (!path || this.pathLength(u.x, u.y, path) > direct * 1.6 + 4) need = true;
          }
          if (need) {
            const land = this._jumpLanding(u, g.x, g.y, ct, cs);
            if (land) { this._startJump(u, land); return; }
          }
          if (path) { u.path = path; u.pi = 0; return; }
        }
      }
      u.path = this.findPath(d.nav, u.x, u.y, g.x, g.y);
      u.pi = 0;
      if (!u.path && u.order && u.order.t === 'move') u.order = null;
    }
    _jumpLanding(u, gx, gy, ct, cs) {
      const R = u.def.jump.range;
      const D = Math.hypot(gx - u.x, gy - u.y);
      const dx = (gx - u.x) / D, dy = (gy - u.y) / D;
      const comp = this._comp('inf');
      let fallback = null;
      for (let d = Math.min(R, D); d >= 1.5; d -= 0.5) {
        for (const off of [0, 0.8, -0.8, 1.6, -1.6]) {
          const x = u.x + dx * d - dy * off, y = u.y + dy * d + dx * off;
          if (x < 0 || y < 0 || x >= this.w || y >= this.h) continue;
          const i = (y | 0) * this.w + (x | 0);
          if (!comp[i]) continue;
          if (ct && comp[i] === ct) return { x: (x | 0) + 0.5, y: (y | 0) + 0.5 };
          if (!fallback && comp[i] !== cs && Math.hypot(gx - x, gy - y) < D - 2) fallback = { x: (x | 0) + 0.5, y: (y | 0) + 0.5 };
        }
      }
      return fallback;
    }
    _startJump(u, p) {
      const dist = Math.hypot(p.x - u.x, p.y - u.y);
      u.jump = { sx: u.x, sy: u.y, tx: p.x, ty: p.y, t: 0, dur: Math.max(0.55, dist / 8) };
      u.path = null;
      u.jumpCd = u.def.jump.cd;
      this.stats[u.team].jumps++;
      this._ev(['j', u.id]);
    }
    _updateJump(u, dt) {
      const j = u.jump;
      j.t += dt;
      const k = Math.min(1, j.t / j.dur);
      u.x = j.sx + (j.tx - j.sx) * k; u.y = j.sy + (j.ty - j.sy) * k;
      u.z = Math.sin(Math.PI * k) * 1.5;
      u.angle = Math.atan2(j.ty - j.sy, j.tx - j.sx);
      if (k >= 1) {
        u.jump = null; u.z = 0;
        if (u.goal && u.order && Math.hypot(u.goal.x - u.x, u.goal.y - u.y) > 0.4) u.needPath = true;
        else if (u.order && u.order.t === 'move') u.order = null;
      }
    }

    _turn(u, target, rate, dt) {
      let d = target - u.angle;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const m = rate * dt;
      u.angle += Math.abs(d) <= m ? d : Math.sign(d) * m;
    }
    _step(u, tx, ty, dt) {
      const d = u.def;
      const f = this.passXY(d.nav, u.x, u.y) || 0.6;
      const step = d.speed * f * dt;
      const dx = tx - u.x, dy = ty - u.y;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      if (d.cls === 'veh') {
        this._turn(u, ang, 7, dt);
        let diff = Math.abs(ang - u.angle) % (Math.PI * 2);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff > 1.4 && dist > 0.3) return false; // erst drehen
      } else u.angle = ang;
      if (dist <= step) { this._tryPos(u, tx, ty); return true; }
      this._tryPos(u, u.x + dx / dist * step, u.y + dy / dist * step);
      return false;
    }
    _tryPos(u, nx, ny) {
      const nav = u.def.nav;
      if (this.passXY(nav, nx, ny)) { u.x = nx; u.y = ny; return true; }
      if (this.passXY(nav, nx, u.y)) { u.x = nx; return true; }
      if (this.passXY(nav, u.x, ny)) { u.y = ny; return true; }
      return false;
    }
    _follow(u, dt) {
      if (!u.path) return true;
      const wp = u.path[u.pi];
      if (!wp) { u.path = null; return true; }
      const last = u.pi === u.path.length - 1;
      const reached = this._step(u, wp[0], wp[1], dt);
      if (reached || (!last && Math.hypot(wp[0] - u.x, wp[1] - u.y) < 0.25)) {
        u.pi++;
        if (u.pi >= u.path.length) { u.path = null; return true; }
      }
      return false;
    }
    _stuckCheck(u, dt) {
      if (!u.path) { u.stuckT = 0; return; }
      u.stuckT += dt;
      if (u.stuckT < 1.2) return;
      const prog = Math.hypot(u.x - u.lastX, u.y - u.lastY);
      u.lastX = u.x; u.lastY = u.y; u.stuckT = 0;
      if (prog < u.def.speed * 0.25) {
        u.stuckN++;
        if (u.stuckN > 3) {
          u.path = null;
          if (u.order && u.order.t === 'move') u.order = null;
          u.stuckN = 0;
        } else u.needPath = true;
      } else u.stuckN = 0;
    }

    /* ---------- Ziel-Referenzen: {k:'u'|'b'|'br'|'ba', id} ---------- */
    resolve(ref) {
      if (!ref) return null;
      switch (ref.k) {
        case 'u': { const u = this.unitById.get(ref.id); return u && !u.dead && !u.boarded ? u : null; }
        case 'b': { const b = this.buildings[ref.id]; return b && b.alive ? b : null; }
        case 'br': { const b = this.bridges[ref.id]; return b && b.state === 1 ? b : null; }
        case 'ba': { const b = this.barriers[ref.id]; return b && b.alive ? b : null; }
      }
      return null;
    }
    _armor(k, e) { return k === 'u' ? e.def.armor : k === 'b' ? 'building' : k === 'br' ? 'bridge' : 'barrier'; }
    _teamOf(k, e) { return k === 'u' || k === 'b' ? e.team : -2; }
    /** nächster Punkt des Ziels zu (fx,fy) → [x,y,radius] */
    _aimPoint(k, e, fx, fy) {
      if (k === 'u') return [e.x, e.y, e.def.radius];
      if (k === 'b') return [U.clamp(fx, e.x + 0.2, e.x + e.w - 0.2), U.clamp(fy, e.y + 0.2, e.y + e.h - 0.2), 0.3];
      if (k === 'ba') return [e.x + 0.5, e.y + 0.5, 0.45];
      let best = null, bd = 1e9;
      for (const t of e.tiles) {
        const x = t % this.w + 0.5, y = ((t / this.w) | 0) + 0.5;
        const d = (x - fx) ** 2 + (y - fy) ** 2;
        if (d < bd) { bd = d; best = [x, y, 0.45]; }
      }
      return best;
    }
    canSee(team, u) { return !u.cloaked || u.team === team || (u.det & (1 << team)) !== 0; }

    /* ---------------------- Spatial Grid ----------------------- */
    _buildGrid() {
      for (const c of this.cells) c.length = 0;
      for (const u of this.units) {
        if (u.dead) continue;
        const cx = U.clamp((u.x / CELL) | 0, 0, this.gw - 1), cy = U.clamp((u.y / CELL) | 0, 0, this.gh - 1);
        this.cells[cy * this.gw + cx].push(u);
      }
    }
    near(x, y, r, out) {
      out = out || [];
      const x0 = U.clamp(((x - r) / CELL) | 0, 0, this.gw - 1), x1 = U.clamp(((x + r) / CELL) | 0, 0, this.gw - 1);
      const y0 = U.clamp(((y - r) / CELL) | 0, 0, this.gh - 1), y1 = U.clamp(((y + r) / CELL) | 0, 0, this.gh - 1);
      const r2 = (r + 0.7) * (r + 0.7);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const cell = this.cells[cy * this.gw + cx];
        for (let k = 0; k < cell.length; k++) {
          const u = cell[k];
          if (u.dead || u.boarded) continue;
          const dx = u.x - x, dy = u.y - y;
          if (dx * dx + dy * dy <= r2) out.push(u);
        }
      }
      return out;
    }

    /* ========================= Kommandos ========================= */
    command(slot, c) {
      const pl = this.players[slot];
      if (!pl || this.winner !== -1 || !c || typeof c !== 'object') return;
      const ids = Array.isArray(c.ids) ? c.ids.slice(0, 120) : [];
      const units = [];
      for (const id of ids) { const u = this.unitById.get(id); if (u && !u.dead && !u.boarded && u.owner === slot) units.push(u); }
      const num = v => typeof v === 'number' && isFinite(v);
      switch (c.t) {
        case 'move':
          if (!num(c.x) || !num(c.y)) return;
          this._groupMove(units, c.x, c.y);
          break;
        case 'attack': {
          const ref = c.ref && ['u', 'b', 'br', 'ba'].indexOf(c.ref.k) >= 0 ? { k: c.ref.k, id: c.ref.id | 0 } : null;
          const tgt = this.resolve(ref);
          if (!tgt) return;
          const tt = this._teamOf(ref.k, tgt);
          if (tt === pl.team) return;
          const armor = this._armor(ref.k, tgt);
          const movers = [];
          for (const u of units) {
            const wpn = u.def.weapon;
            if (wpn && (MULT[wpn.type][armor] || 0) > 0) { u.order = { t: 'attack', ref }; u.path = null; u.chaseT = 0; }
            else movers.push(u);
          }
          if (movers.length) { const ap = this._aimPoint(ref.k, tgt, movers[0].x, movers[0].y); this._groupMove(movers, ap[0], ap[1]); }
          break;
        }
        case 'enter': {
          const v = this.unitById.get(c.target | 0);
          if (!v || v.dead || v.def.cls !== 'veh') return;
          const inf = units.filter(u => u.def.cls === 'inf');
          let space = v.team < 0 ? 1 : (v.team === pl.team && v.cargo ? v.def.capacity - v.cargo.length : 0);
          inf.sort((a, b) => Math.hypot(a.x - v.x, a.y - v.y) - Math.hypot(b.x - v.x, b.y - v.y));
          const rest = [];
          for (const u of inf) {
            if (space > 0) { u.order = { t: 'enter', id: v.id }; u.path = null; u.chaseT = 0; space--; } else rest.push(u);
          }
          const others = units.filter(u => u.def.cls !== 'inf').concat(rest);
          if (others.length) this._groupMove(others, v.x, v.y);
          break;
        }
        case 'repair': {
          const br = this.bridges[c.bridge | 0];
          if (!br || br.state === 1) return;
          const pio = units.filter(u => u.def.key === 'pioneer');
          pio.forEach(u => { u.order = { t: 'repair', id: br.id }; u.path = null; u.chaseT = 0; });
          const others = units.filter(u => u.def.key !== 'pioneer');
          if (others.length && br.edge.length) {
            const e = br.edge[0];
            this._groupMove(others, e % this.w + 0.5, ((e / this.w) | 0) + 0.5);
          }
          break;
        }
        case 'repairT': {
          const b = this.buildings[c.target | 0];
          if (!b || b.kind !== 'turret' || b.alive) return;
          units.filter(u => u.def.key === 'pioneer').forEach(u => { u.order = { t: 'repairT', id: b.id }; u.path = null; u.chaseT = 0; });
          break;
        }
        case 'unload':
          units.forEach(u => { if (u.cargo && u.cargo.length) this._unload(u, false); });
          break;
        case 'stop':
          units.forEach(u => { u.order = null; u.path = null; u.needPath = false; u.guardX = u.x; u.guardY = u.y; });
          break;
        case 'produce': {
          const b = this.buildings[c.b | 0];
          if (!b || !b.prod || b.ctrl !== slot || b.def.produces.indexOf(c.u) < 0) return;
          if (b.prod.type !== c.u) { b.prod.type = c.u; b.prod.t = 0; }
          break;
        }
        case 'rally': {
          const b = this.buildings[c.b | 0];
          if (!b || !b.prod || b.ctrl !== slot) return;
          b.rally = num(c.x) && num(c.y) ? { x: U.clamp(c.x, 0, this.w), y: U.clamp(c.y, 0, this.h) } : null;
          break;
        }
      }
    }

    /* ======================== Simulation ======================== */
    step() {
      if (this.winner !== -1 || this.view) return;
      const dt = this.dt;
      this.tick++; this.time += dt;
      this._pathBudget = 28;
      this._buildGrid();
      for (const ai of this.ais) ai.update(dt);
      this._auras();
      const n = this.units.length;
      for (let i = 0; i < n; i++) this._updateUnit(this.units[i], dt);
      this._separate();
      for (const b of this.buildings) this._updateBuilding(b, dt);
      this._updateShots(dt);
      this._buildGrid();
      this._captures();
      this._cleanup();
      this._production(dt);
      this._recount();
      this._rulesCheck(dt);
    }

    _auras() {
      const drones = [];
      for (const u of this.units) {
        u.shield = false; u.det = 0;
        if (u.def.shield && u.crew && u.team >= 0 && !u.dead) drones.push(u);
      }
      for (const d of drones) {
        for (const v of this.near(d.x, d.y, d.def.shield.radius)) if (v.team === d.team && Math.hypot(v.x - d.x, v.y - d.y) <= d.def.shield.radius) v.shield = true;
      }
      for (const u of this.units) {
        if (!u.cloaked) continue;
        for (const v of this.near(u.x, u.y, 7.5)) {
          if (v.team < 0 || v.team === u.team) continue;
          const d = Math.hypot(v.x - u.x, v.y - u.y);
          if (d <= 2.2 || (v.def.detect && v.crew && d <= v.def.detect)) u.det |= 1 << v.team;
        }
        for (const b of this.buildings) if (b.alive && b.def.weapon && b.team >= 0 && b.team !== u.team && Math.hypot(b.cx - u.x, b.cy - u.y) <= 3) u.det |= 1 << b.team;
      }
    }

    _updateUnit(u, dt) {
      u.px = u.x; u.py = u.y; u.pz = u.z; u.pangle = u.angle; u.paim = u.aim;
      if (u.dead || u.boarded) return;
      if (u.fireT > 0) u.fireT -= dt;
      if (u.team < 0) { u.moving = false; return; }
      if (u.cd > 0) u.cd -= dt;
      if (u.jumpCd > 0) u.jumpCd -= dt;
      if (u.empCd > 0) u.empCd -= dt;
      if (u.jump) { this._updateJump(u, dt); return; }
      if (u.stun > 0) { u.stun -= dt; return; }
      if (u.needPath && this._pathBudget > 0) { this._pathBudget--; u.needPath = false; this._computePath(u); if (u.jump) return; }
      const o = u.order;
      if (o) {
        switch (o.t) {
          case 'move':
            if (u.path) {
              if (this._follow(u, dt)) {
                if (u.goal && Math.hypot(u.goal.x - u.x, u.goal.y - u.y) > 0.8 && u.stuckN < 3 && !u.retried) { u.retried = true; u.needPath = true; }
                else { u.order = null; u.retried = false; u.guardX = u.x; u.guardY = u.y; }
              }
            } else if (!u.needPath) { u.order = null; u.guardX = u.x; u.guardY = u.y; }
            break;
          case 'attack': this._doAttack(u, dt); break;
          case 'enter': this._doEnter(u, dt); break;
          case 'repair': this._doRepair(u, dt); break;
          case 'repairT': this._doRepairT(u, dt); break;
          default: u.order = null;
        }
      } else this._idleGuard(u, dt);
      if (u.dead || u.boarded) return;
      this._stuckCheck(u, dt);
      if (u.def.empAbility) this._tryEmp(u);
      if (u.def.heal && (!u.order || u.order.t === 'move')) this._tryHeal(u, dt);
      this._fire(u);
      if (u.def.cloak) {
        if (u.moving || u.path || u.fireT > 0) u.stillT = 0; else u.stillT += dt;
        u.cloaked = u.stillT >= u.def.cloak.delay;
      }
    }

    _chase(u, x, y, dt) {
      u.chaseT -= dt;
      if ((!u.path && !u.needPath) || u.chaseT <= 0) {
        if (!u.goal || Math.hypot(u.goal.x - x, u.goal.y - y) > 0.6 || !u.path) { u.goal = { x, y }; u.needPath = true; }
        u.chaseT = 1.2;
      }
      if (u.path) this._follow(u, dt);
    }
    _doAttack(u, dt) {
      const ref = u.order.ref;
      const tgt = this.resolve(ref);
      if (!tgt || (ref.k === 'u' && (!this.canSee(u.team, tgt) || tgt.team === u.team)) || (ref.k === 'b' && tgt.team === u.team)) { u.order = null; u.path = null; u.guardX = u.x; u.guardY = u.y; return; }
      const ap = this._aimPoint(ref.k, tgt, u.x, u.y);
      const d = Math.hypot(ap[0] - u.x, ap[1] - u.y) - ap[2];
      if (d <= u.def.weapon.range) { u.path = null; u.needPath = false; u.chaseT = 0; return; }
      let gx = ap[0], gy = ap[1];
      if (ref.k === 'br' && tgt.edge.length) {
        let best = null, bd = 1e9;
        for (const e of tgt.edge) { const x = e % this.w + 0.5, y = ((e / this.w) | 0) + 0.5; const dd = (x - u.x) ** 2 + (y - u.y) ** 2; if (dd < bd) { bd = dd; best = [x, y]; } }
        gx = best[0]; gy = best[1];
      }
      this._chase(u, gx, gy, dt);
    }
    _doEnter(u, dt) {
      const v = this.unitById.get(u.order.id);
      const ok = v && !v.dead && !v.boarded && ((v.team < 0 && v.def.cls === 'veh') || (v.team === u.team && v.cargo && v.cargo.length < v.def.capacity));
      if (!ok) { u.order = null; u.path = null; return; }
      if (Math.hypot(v.x - u.x, v.y - u.y) <= v.def.radius + u.def.radius + 0.4) {
        if (v.team < 0) {
          v.team = u.team; v.owner = u.owner; v.crew = true; v.order = null; v.path = null; v.guardX = v.x; v.guardY = v.y; v.stun = 0;
          v.cd = 0.5;
          u.dead = true; u.hijacked = true;
          this.stats[u.team].hijacks++;
          this._ev(['k', v.id, v.team]);
        } else {
          u.boarded = true; u.order = null; u.path = null;
          v.cargo.push(u); v.cargoN = v.cargo.length;
          this.unitById.delete(u.id);
          this._ev(['u', v.id]);
        }
        return;
      }
      this._chase(u, v.x, v.y, dt);
    }
    _doRepair(u, dt) {
      const br = this.bridges[u.order.id];
      if (!br || br.state === 1) { u.order = null; u.path = null; return; }
      let best = null, bd = 1e9;
      for (const t of br.tiles) { const x = t % this.w + 0.5, y = ((t / this.w) | 0) + 0.5; const d = Math.hypot(x - u.x, y - u.y); if (d < bd) { bd = d; best = [x, y]; } }
      if (bd <= 1.6) {
        u.path = null; u.needPath = false;
        u.angle = Math.atan2(best[1] - u.y, best[0] - u.x);
        br.repair += dt / C.BRIDGE_REPAIR_TIME;
        u.sparkT -= dt;
        if (u.sparkT <= 0) { u.sparkT = 0.5; this._ev(['p', +best[0].toFixed(2), +best[1].toFixed(2)]); }
        if (br.repair >= 1) this._repairBridge(br, u.team);
        return;
      }
      // nächstes erreichbares Ufer-Feld
      const comp = this._comp('inf');
      const cs = comp[(u.y | 0) * this.w + (u.x | 0)];
      let eb = null, ed = 1e9;
      for (const e of br.edge) { if (comp[e] !== cs) continue; const x = e % this.w + 0.5, y = ((e / this.w) | 0) + 0.5; const d = (x - u.x) ** 2 + (y - u.y) ** 2; if (d < ed) { ed = d; eb = [x, y]; } }
      if (!eb) { u.order = null; u.path = null; return; }
      this._chase(u, eb[0], eb[1], dt);
    }
    _doRepairT(u, dt) {
      const b = this.buildings[u.order.id];
      if (!b || b.alive) { u.order = null; u.path = null; return; }
      const ap = this._aimPoint('b', b, u.x, u.y);
      if (Math.hypot(ap[0] - u.x, ap[1] - u.y) <= 1.6) {
        u.path = null; u.needPath = false;
        b.repair += dt / C.TURRET_REPAIR_TIME;
        u.sparkT -= dt;
        if (u.sparkT <= 0) { u.sparkT = 0.5; this._ev(['p', +b.cx.toFixed(2), +b.cy.toFixed(2)]); }
        if (b.repair >= 1) {
          b.alive = true; b.hp = b.maxHp * 0.5; b.repair = 0; b.team = u.team; b.ctrl = u.owner; b.cd = 1;
          this._ev(['t', b.id, 1]);
          u.order = null;
        }
        return;
      }
      this._chase(u, ap[0], ap[1], dt);
    }
    _idleGuard(u, dt) {
      if (!u.def.weapon || !u.autoT) return;
      const tgt = this.resolve(u.autoT);
      if (!tgt) return;
      const ap = this._aimPoint(u.autoT.k, tgt, u.x, u.y);
      const d = Math.hypot(ap[0] - u.x, ap[1] - u.y) - ap[2];
      if (d <= u.def.weapon.range) return;
      if (Math.hypot(u.x - u.guardX, u.y - u.guardY) > 5 || d > u.def.weapon.range + 3) {
        // zurück zur Wachposition
        if (Math.hypot(u.x - u.guardX, u.y - u.guardY) > 0.5) this._step(u, u.guardX, u.guardY, dt);
        return;
      }
      this._step(u, ap[0], ap[1], dt);
    }

    /* ----------------------------- Kampf ----------------------------- */
    _acquire(u, radius) {
      const w = u.def.weapon;
      let best = null, bs = 0;
      const myT = u.team;
      for (const v of this.near(u.x, u.y, radius + 0.7)) {
        if (v.team < 0 || v.team === myT || !this.canSee(myT, v) || v.z > 0.5) continue;
        const d = Math.hypot(v.x - u.x, v.y - u.y) - v.def.radius;
        if (d > radius) continue;
        let m = MULT[w.type][v.def.armor];
        if (u.def.driverKill && v.def.cls === 'veh' && v.crew) m = Math.max(m, v.def.exposure * 4);
        if (m <= 0.05) continue;
        const s = m * (1.4 - (v.hp / v.maxHp) * 0.4) / (1 + Math.max(0, d) * 0.15);
        if (s > bs) { bs = s; best = { k: 'u', id: v.id }; }
      }
      const mb = MULT[w.type].building;
      if (mb > 0) for (const b of this.buildings) {
        if (!b.alive || !b.def.weapon || b.team < 0 || b.team === myT) continue;
        const ap = this._aimPoint('b', b, u.x, u.y);
        const d = Math.hypot(ap[0] - u.x, ap[1] - u.y);
        if (d > radius) continue;
        const s = mb * (b.kind === 'hq' ? 0.5 : 0.8) / (1 + d * 0.15);
        if (s > bs) { bs = s; best = { k: 'b', id: b.id }; }
      }
      return best;
    }
    _inRange(u, ref, tgt, range) {
      const ap = this._aimPoint(ref.k, tgt, u.x, u.y);
      return Math.hypot(ap[0] - u.x, ap[1] - u.y) - ap[2] <= range;
    }
    _validAuto(u, ref, tgt) {
      if (!tgt) return false;
      if (ref.k === 'u') return tgt.team >= 0 && tgt.team !== u.team && this.canSee(u.team, tgt) && tgt.z <= 0.5;
      if (ref.k === 'b') return tgt.team >= 0 && tgt.team !== u.team;
      return true;
    }
    _fire(u) {
      const wpn = u.def.weapon;
      if (!wpn) return;
      const idle = !u.order;
      if (--u.acqT <= 0 || (u.autoT && !this._validAuto(u, u.autoT, this.resolve(u.autoT)))) {
        u.autoT = this._acquire(u, wpn.range + (idle ? 3 : 0.3));
        u.acqT = 5 + (u.id % 3);
      }
      let ref = null, tgt = null;
      if (u.order && u.order.t === 'attack') {
        tgt = this.resolve(u.order.ref);
        if (tgt && this._inRange(u, u.order.ref, tgt, wpn.range)) ref = u.order.ref;
      }
      if (!ref && u.autoT) {
        tgt = this.resolve(u.autoT);
        if (tgt && this._inRange(u, u.autoT, tgt, wpn.range)) ref = u.autoT;
      }
      if (!ref) return;
      const ap = this._aimPoint(ref.k, tgt, u.x, u.y);
      u.aim = Math.atan2(ap[1] - u.y, ap[0] - u.x);
      if (u.def.cls === 'inf' && (!u.path || u.order && u.order.t === 'attack')) u.angle = u.aim;
      if (u.cd > 0) return;
      this._shoot(u.x, u.y, u.team, u.id, wpn, ref, ap[0], ap[1], u.def);
      u.cd = wpn.cd * (0.92 + this.rng() * 0.16);
      u.fireT = 0.15;
      if (u.def.cloak) { u.stillT = 0; u.cloaked = false; }
    }
    _shoot(x, y, team, src, wpn, ref, tx, ty, def) {
      const d = Math.hypot(tx - x, ty - y);
      this.shots.push({
        type: wpn.type, x, y, ref, tx, ty, t: d / wpn.speed, dmg: wpn.dmg, splash: wpn.splash || 0, team, src,
        demolish: (def && def.demolish) || 1, sniper: !!(def && def.driverKill)
      });
      this._ev(['f', src, +x.toFixed(2), +y.toFixed(2), +tx.toFixed(2), +ty.toFixed(2), W_IDX[wpn.type], +(d / wpn.speed).toFixed(3)]);
    }
    _updateShots(dt) {
      let j = 0;
      for (const s of this.shots) {
        s.t -= dt;
        if (s.ref) {
          const tgt = this.resolve(s.ref);
          if (tgt && s.ref.k === 'u') { s.tx = tgt.x; s.ty = tgt.y; }
        }
        if (s.t > 0) { this.shots[j++] = s; continue; }
        this._impact(s);
      }
      this.shots.length = j;
    }
    _impact(s) {
      if (s.type === 'emp') { this._empBurst(s.tx, s.ty, s.empR, s.empDur, s.team); return; }
      const tgt = this.resolve(s.ref);
      if (tgt) this._damage(s.ref, tgt, s.dmg, s);
      if (s.splash > 0) {
        for (const v of this.near(s.tx, s.ty, s.splash)) {
          if (v.team < 0 || v.team === s.team || (s.ref.k === 'u' && v.id === s.ref.id) || v.z > 0.5) continue;
          const d = Math.hypot(v.x - s.tx, v.y - s.ty);
          if (d > s.splash) continue;
          this._damage({ k: 'u', id: v.id }, v, s.dmg * 0.5 * (1 - d / (s.splash * 1.6)), s, true);
        }
      }
      if (s.type !== 'bullet' && s.type !== 'sniper') this._ev(['h', +s.tx.toFixed(2), +s.ty.toFixed(2), W_IDX[s.type]]);
    }
    _damage(ref, tgt, dmg, s, splash) {
      const armor = this._armor(ref.k, tgt);
      let m = MULT[s.type][armor] || 0;
      if (s.demolish > 1 && (armor === 'bridge' || armor === 'barrier' || armor === 'building')) m *= s.demolish;
      if (ref.k === 'u') {
        if (tgt.team === s.team) return;
        if (tgt.shield) m *= UNITS.drone.shield.mult;
        if (s.sniper && !splash && tgt.def.cls === 'veh' && tgt.crew && tgt.team >= 0 && this.rng() < tgt.def.exposure) { this._driverKill(tgt, s.team); return; }
      } else if (ref.k === 'b') {
        if (tgt.def.indestructible || tgt.team === s.team) return;
        if (tgt.def.fortify) m *= tgt.def.fortify;
      }
      const a = dmg * m;
      if (a <= 0) return;
      tgt.hp -= a;
      if (ref.k === 'u') {
        if (tgt.hp <= 0) this._killUnit(tgt, s.team);
      } else if (ref.k === 'b') {
        tgt.lastHit = this.time;
        if (tgt.kind === 'hq') {
          const st = this.stats[tgt.team];
          st.hqMinFrac = Math.min(st.hqMinFrac, Math.max(0, tgt.hp / tgt.maxHp));
          if (!tgt.alertT || this.time - tgt.alertT > 6) { tgt.alertT = this.time; this._ev(['q', tgt.team, tgt.id]); }
        }
        if (tgt.hp <= 0) this._destroyBuilding(tgt);
      } else if (ref.k === 'br') {
        if (tgt.hp <= 0) this._destroyBridge(tgt, s.team);
      } else if (ref.k === 'ba') {
        if (tgt.hp <= 0) this._destroyBarrier(tgt);
      }
    }
    _killUnit(u, byTeam) {
      if (u.dead) return;
      u.dead = true; u.hp = 0;
      if (u.team >= 0) this.stats[u.team].losses++;
      if (byTeam >= 0 && byTeam !== u.team) this.stats[byTeam].kills++;
      if (u.cargo && u.cargo.length) this._unload(u, true);
      this._ev(['x', +u.x.toFixed(2), +u.y.toFixed(2), u.def.cls === 'veh' ? (u.def.value >= 4 ? 2 : 1) : 0, u.team, u.def.idx]);
    }
    _driverKill(v, byTeam) {
      const old = v.team;
      if (old >= 0) this.stats[old].losses++;
      if (byTeam >= 0) this.stats[byTeam].driverKills++;
      if (v.cargo && v.cargo.length) this._unload(v, true);
      v.team = -1; v.owner = -1; v.crew = false; v.order = null; v.path = null; v.needPath = false;
      v.cloaked = false; v.stillT = 0; v.stun = 0; v.autoT = null; v.task = null;
      this._ev(['d', v.id, old]);
    }
    _unload(v, eject) {
      const w = this.w;
      for (const c of v.cargo) {
        let px = v.x, py = v.y, placed = false;
        for (let r = 0; r < 4 && !placed; r++) for (let dy = -r; dy <= r && !placed; dy++) for (let dx = -r; dx <= r && !placed; dx++) {
          const x = (v.x | 0) + dx, y = (v.y | 0) + dy;
          if (x < 0 || y < 0 || x >= w || y >= this.h) continue;
          if (this.passIdx('inf', y * w + x)) { px = x + 0.5 + (this.rng() - 0.5) * 0.4; py = y + 0.5 + (this.rng() - 0.5) * 0.4; placed = true; }
        }
        c.boarded = false; c.order = null; c.path = null; c.needPath = false; c.task = null;
        c.x = c.px = px; c.y = c.py = py; c.guardX = px; c.guardY = py;
        if (!placed) { c.dead = true; continue; }
        if (eject) c.hp = Math.max(1, c.hp * 0.5);
        if (c.team !== v.team && v.team >= 0) { c.team = v.team; c.owner = v.owner; }
        this.units.push(c); this.unitById.set(c.id, c);
      }
      v.cargo.length = 0; v.cargoN = 0;
      this._ev(['u', v.id]);
    }
    _destroyBuilding(b) {
      b.alive = false; b.hp = 0; b.repair = 0; b.stun = 0;
      this._ev(['x', +b.cx.toFixed(2), +b.cy.toFixed(2), b.kind === 'hq' ? 3 : 2, b.team, -1]);
      this._ev(['t', b.id, 0]);
    }
    _destroyBridge(br, byTeam) {
      br.state = 0; br.hp = 0; br.repair = 0;
      for (const t of br.tiles) this.terrain[t] = T.BROKEN;
      for (const u of this.units) {
        if (u.dead || u.jump || u.def.nav === 'hover') continue;
        if (br.tileSet.has((u.y | 0) * this.w + (u.x | 0))) this._killUnit(u, byTeam);
      }
      if (byTeam >= 0) this.stats[byTeam].bridgesDestroyed++;
      this._navChanged();
      this._ev(['b', br.id, 0]);
      this._ev(['x', +br.cx.toFixed(2), +br.cy.toFixed(2), 2, -1, -1]);
    }
    _repairBridge(br, team) {
      br.state = 1; br.hp = br.maxHp; br.repair = 0;
      for (const t of br.tiles) this.terrain[t] = T.BRIDGE;
      if (team >= 0) this.stats[team].repairs++;
      this._navChanged();
      this._ev(['b', br.id, 1]);
    }
    _destroyBarrier(ba) {
      ba.alive = false; ba.hp = 0;
      this.blocked[ba.idx] = 0; this.barrierAt[ba.idx] = -1;
      this._navChanged();
      this._ev(['r', ba.id]);
      this._ev(['x', ba.x + 0.5, ba.y + 0.5, 1, -1, -1]);
    }
    _navChanged() {
      this.navVersion++; this.terrainVersion++;
      for (const u of this.units) if (u.goal && (u.path || (u.order && u.order.t !== 'attack'))) u.needPath = true;
    }
    _tryEmp(u) {
      if (u.empCd > 0) return;
      const a = u.def.empAbility;
      const cands = [];
      for (const v of this.near(u.x, u.y, a.range)) {
        if (v.def.cls !== 'veh' || v.team < 0 || v.team === u.team || v.stun > 0.5 || !this.canSee(u.team, v)) continue;
        if (Math.hypot(v.x - u.x, v.y - u.y) <= a.range) cands.push([v.x, v.y]);
      }
      for (const b of this.buildings) if (b.kind === 'turret' && b.alive && b.team >= 0 && b.team !== u.team && b.stun <= 0.5 && Math.hypot(b.cx - u.x, b.cy - u.y) <= a.range) cands.push([b.cx, b.cy]);
      if (!cands.length) return;
      let best = cands[0], bn = 0;
      for (const c of cands) {
        let n = 0;
        for (const o of cands) if (Math.hypot(o[0] - c[0], o[1] - c[1]) <= a.radius) n++;
        if (n > bn) { bn = n; best = c; }
      }
      u.empCd = a.cd;
      const d = Math.hypot(best[0] - u.x, best[1] - u.y);
      this.shots.push({ type: 'emp', x: u.x, y: u.y, ref: null, tx: best[0], ty: best[1], t: d / 9, dmg: 0, splash: 0, team: u.team, src: u.id, empR: a.radius, empDur: a.dur });
      this._ev(['f', u.id, +u.x.toFixed(2), +u.y.toFixed(2), +best[0].toFixed(2), +best[1].toFixed(2), W_IDX.emp, +(d / 9).toFixed(3)]);
      u.fireT = 0.2;
    }
    _empBurst(x, y, r, dur, team) {
      for (const v of this.near(x, y, r)) {
        if (v.def.cls !== 'veh' || v.team === team || v.team < 0) continue;
        if (Math.hypot(v.x - x, v.y - y) <= r) { v.stun = Math.max(v.stun, dur); v.path = v.path; }
      }
      for (const b of this.buildings) if (b.kind === 'turret' && b.alive && b.team !== team && Math.hypot(b.cx - x, b.cy - y) <= r + 0.5) b.stun = Math.max(b.stun, dur);
      this._ev(['e', +x.toFixed(2), +y.toFixed(2)]);
    }
    _tryHeal(u, dt) {
      u.healT -= dt;
      if (u.healT <= 0) {
        u.healT = 0.5;
        u.healRef = null;
        let bd = 1e9;
        for (const v of this.near(u.x, u.y, 2)) {
          if (v.team !== u.team || v.def.cls !== 'veh' || v.hp >= v.maxHp) continue;
          const d = Math.hypot(v.x - u.x, v.y - u.y);
          if (d <= 1.9 && d < bd) { bd = d; u.healRef = { k: 'u', id: v.id }; }
        }
        if (!u.healRef) for (const b of this.buildings) {
          if (!b.alive || b.team !== u.team || !b.def.hp || b.hp >= b.maxHp) continue;
          const ap = this._aimPoint('b', b, u.x, u.y);
          if (Math.hypot(ap[0] - u.x, ap[1] - u.y) <= 2.2) { u.healRef = { k: 'b', id: b.id }; break; }
        }
      }
      const t = this.resolve(u.healRef);
      if (!t) return;
      t.hp = Math.min(t.maxHp, t.hp + u.def.heal * dt * (u.healRef.k === 'b' ? 0.7 : 1));
      u.sparkT -= dt;
      if (u.sparkT <= 0) { u.sparkT = 0.7; const ap = this._aimPoint(u.healRef.k, t, u.x, u.y); this._ev(['p', +ap[0].toFixed(2), +ap[1].toFixed(2)]); }
    }

    _separate() {
      const tmp = [];
      for (const u of this.units) {
        if (u.dead || u.boarded || u.jump) continue;
        tmp.length = 0;
        this.near(u.x, u.y, 1.4, tmp);
        for (const v of tmp) {
          if (v.id <= u.id || v.jump || v.dead) continue;
          let dx = v.x - u.x, dy = v.y - u.y;
          let d = Math.hypot(dx, dy);
          const min = (u.def.radius + v.def.radius) * 0.85;
          if (d >= min) continue;
          if (d < 1e-4) { dx = U.hash2(u.id, v.id, this.tick) - 0.5; dy = U.hash2(v.id, u.id, this.tick) - 0.5; d = Math.hypot(dx, dy) || 1; }
          const push = (min - d) * 0.5;
          const nx = dx / d, ny = dy / d;
          const wu = u.team < 0 ? 0 : (v.team < 0 ? 2 : (u.moving && !v.moving ? 1.4 : !u.moving && v.moving ? 0.6 : 1));
          const wv = v.team < 0 ? 0 : (u.team < 0 ? 2 : 2 - wu);
          if (wu) this._tryPos(u, u.x - nx * push * wu, u.y - ny * push * wu);
          if (wv) this._tryPos(v, v.x + nx * push * wv, v.y + ny * push * wv);
        }
      }
      for (const u of this.units) u.moving = Math.abs(u.x - u.px) + Math.abs(u.y - u.py) > 0.004;
    }

    /* --------------------------- Gebäude --------------------------- */
    _updateBuilding(b, dt) {
      if (b.fireT > 0) b.fireT -= dt;
      if (b.alive && b.def.regen && b.hp < b.maxHp && this.time - (b.lastHit || -99) > 6) b.hp = Math.min(b.maxHp, b.hp + b.def.regen * dt);
      if (!b.alive || !b.def.weapon || b.team < 0) return;
      if (b.stun > 0) { b.stun -= dt; return; }
      if (b.cd > 0) { b.cd -= dt; return; }
      const wpn = b.def.weapon;
      let best = null, bs = 0;
      for (const v of this.near(b.cx, b.cy, wpn.range + 1.5)) {
        if (v.team < 0 || v.team === b.team || !this.canSee(b.team, v) || v.z > 0.5) continue;
        const ap = this._aimPoint('b', b, v.x, v.y);
        const d = Math.hypot(v.x - ap[0], v.y - ap[1]) - v.def.radius;
        if (d > wpn.range) continue;
        const s = (MULT[wpn.type][v.def.armor] + 0.3) / (1 + d * 0.2);
        if (s > bs) { bs = s; best = v; }
      }
      if (!best) { b.cd = 0.25; return; }
      b.aim = Math.atan2(best.y - b.cy, best.x - b.cx);
      this._shoot(b.cx, b.cy - (b.kind === 'hq' ? 0.6 : 0.3), b.team, -(b.id + 1), wpn, { k: 'u', id: best.id }, best.x, best.y, null);
      b.cd = wpn.cd;
      b.fireT = 0.15;
    }

    _production(dt) {
      for (const b of this.buildings) {
        if (!b.prod || !b.alive || b.team < 0 || b.ctrl < 0) continue;
        const pl = this.players[b.ctrl];
        if (!pl) continue;
        const def = UNITS[b.prod.type];
        if (pl.unitCount >= pl.cap) { b.prod.blocked = true; b.prod.t = Math.min(b.prod.t, def.build); continue; }
        b.prod.blocked = false;
        b.prod.t += dt * Math.max(this.teamSpeed[b.team], b.def.minProd || 0) * pl.prodMult;
        if (b.prod.t >= def.build) {
          const u = this._spawnFrom(b, b.prod.type);
          if (u) { b.prod.t = 0; pl.unitCount++; this.stats[b.team].built++; }
          else b.prod.t = def.build;
        }
      }
    }
    _spawnFrom(b, type) {
      const d = UNITS[type], w = this.w;
      const ex = b.exit.x | 0, ey = b.exit.y | 0;
      let spot = null;
      for (let r = 0; r < 4 && !spot; r++) for (let dy = -r; dy <= r && !spot; dy++) for (let dx = -r; dx <= r && !spot; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = ex + dx, y = ey + dy;
        if (x < 0 || y < 0 || x >= w || y >= this.h) continue;
        if (!this.passIdx(d.nav, y * w + x)) continue;
        let crowded = 0;
        for (const v of this.near(x + 0.5, y + 0.5, 0.6)) if (Math.hypot(v.x - x - 0.5, v.y - y - 0.5) < 0.45) crowded++;
        if (crowded < 2) spot = [x + 0.5, y + 0.5];
      }
      if (!spot) return null;
      const u = this._spawn(type, b.team, b.ctrl, spot[0], spot[1]);
      u.angle = Math.PI / 2;
      this._ev(['s', u.id, u.team, b.id]);
      if (b.rally) this._orderMove(u, b.rally.x + (this.rng() - 0.5) * 1.2, b.rally.y + (this.rng() - 0.5) * 1.2);
      else {
        const ax = spot[0] - b.cx, ay = spot[1] - b.cy, al = Math.hypot(ax, ay) || 1;
        const tx = spot[0] + ax / al * 1.6 + (this.rng() - 0.5) * 1.4, ty = spot[1] + ay / al * 1.6 + (this.rng() - 0.5) * 1.4;
        if (this.passXY(d.nav, tx, ty)) this._orderMove(u, tx, ty);
      }
      return u;
    }

    /* --------------------------- Sektoren --------------------------- */
    _captures() {
      const R = C.FLAG_RADIUS;
      for (const s of this.sectorList) {
        if (s.isHQ || !s.flag) continue;
        let mask = 0, cap = null, cd = 1e9;
        for (const v of this.near(s.flag.x, s.flag.y, R + 0.6)) {
          if (v.team < 0 || v.z > 0.3) continue;
          const d = Math.hypot(v.x - s.flag.x, v.y - s.flag.y);
          if (d > R + v.def.radius * 0.5) continue;
          mask |= 1 << v.team;
          if (v.team !== s.team && d < cd) { cd = d; cap = v; }
        }
        if (cap && mask === (1 << cap.team)) this._capture(s, cap.team, cap.owner);
      }
      if (this.rules.hqFlag) for (const f of this.hqFlags) {
        const b = this.buildings[f.b];
        if (!b.alive) continue;
        for (const v of this.near(f.x, f.y, R + 0.6)) {
          if (v.team < 0 || v.team === b.team || v.z > 0.3) continue;
          if (Math.hypot(v.x - f.x, v.y - f.y) <= R + v.def.radius * 0.5) { this._win(v.team, 'flag'); return; }
        }
      }
    }
    _capture(s, team, ctrl) {
      s.team = team; s.ctrl = ctrl;
      for (const b of this.buildings) {
        if (b.sector !== s.id || b.kind === 'hq') continue;
        b.team = team; b.ctrl = ctrl; b.rally = null; b.stun = 0;
        if (b.prod) b.prod.t = 0;
      }
      this.stats[team].captures++;
      this._ev(['c', s.id, team, ctrl]);
    }

    _cleanup() {
      let j = 0;
      for (const u of this.units) {
        if (u.dead) { this.unitById.delete(u.id); continue; }
        if (u.boarded) continue;
        this.units[j++] = u;
      }
      this.units.length = j;
      for (const pl of this.players) if (pl) pl.unitCount = 0;
      for (const u of this.units) {
        if (u.owner < 0) continue;
        const pl = this.players[u.owner];
        if (pl) pl.unitCount += 1 + (u.cargo ? u.cargo.length : 0);
      }
    }

    _recount() {
      const ts = [0, 0], tc = [0, 0];
      for (const s of this.sectorList) if (s.team >= 0) { ts[s.team]++; if (!s.isHQ && s.flag) tc[s.team]++; }
      this.teamSectors = ts; this.teamCapturable = tc;
      const total = Math.max(1, this.sectorList.length);
      for (const t of [0, 1]) {
        this.teamSpeed[t] = C.PROD_BASE + C.PROD_SCALE * ts[t] / total;
        const st = this.stats[t];
        if (ts[t] > st.maxSectors) st.maxSectors = ts[t];
        for (let n = 1; n <= ts[t]; n++) if (st.reach[n] < 0) st.reach[n] = this.time;
      }
    }

    _rulesCheck(dt) {
      if (this.winner !== -1) return;
      const alive = [false, false];
      for (const b of this.buildings) if (b.kind === 'hq' && b.alive) alive[b.team] = true;
      if (!alive[0] && !alive[1]) return this._win(-2, 'hq');
      if (!alive[0]) return this._win(1, 'hq');
      if (!alive[1]) return this._win(0, 'hq');
      const r = this.rules;
      if (r.territory && this.capturableCount > 0) {
        for (const t of [0, 1]) {
          const pct = this.teamCapturable[t] / this.capturableCount * 100;
          if (pct >= r.territory - 0.01) {
            if (this.territoryHold[t] === 0) this._ev(['w', t]);
            this.territoryHold[t] += dt;
            if (this.territoryHold[t] >= C.TERRITORY_HOLD) return this._win(t, 'territory');
          } else this.territoryHold[t] = 0;
        }
      }
      if (r.timeLimit && this.realTime() >= r.timeLimit) {
        const s = this.teamSectors;
        if (s[0] !== s[1]) return this._win(s[0] > s[1] ? 0 : 1, 'time');
        const v = [0, 0];
        for (const u of this.units) if (u.team >= 0) v[u.team] += u.def.value * (u.hp / u.maxHp);
        if (Math.abs(v[0] - v[1]) > 0.5) return this._win(v[0] > v[1] ? 0 : 1, 'time');
        return this._win(-2, 'time');
      }
    }
    _win(team, reason) {
      if (this.winner !== -1) return;
      this.winner = team; this.winReason = reason;
      this._ev(['g', team, reason]);
    }

    /* ---------------------- Hilfen für UI & KI ---------------------- */
    unitAtPoint(x, y, r) {
      let best = null, bd = 1e9;
      for (const u of this.near(x, y, (r || 0.5) + 0.7)) {
        const d = Math.hypot(u.x - x, u.y - y - u.z * 0.5) - u.def.radius - (r || 0.25);
        if (d < 0 && d < bd) { bd = d; best = u; }
      }
      return best;
    }
    buildingAt(x, y) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
      const id = this.objAt[(y | 0) * this.w + (x | 0)];
      return id >= 0 ? this.buildings[id] : null;
    }
    bridgeAt(x, y) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
      const id = this.bridgeOf[(y | 0) * this.w + (x | 0)];
      return id >= 0 ? this.bridges[id] : null;
    }
    barrierAtXY(x, y) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
      const id = this.barrierAt[(y | 0) * this.w + (x | 0)];
      return id >= 0 ? this.barriers[id] : null;
    }
    sectorAt(x, y) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
      return this.sectors[this.sectorOf[(y | 0) * this.w + (x | 0)]] || null;
    }
    /** Vergangene Echtzeit in Sekunden (unabhängig vom Spieltempo) */
    realTime() { return this.time / this.speed; }
    prodInfo(b) {
      if (!b || !b.prod) return null;
      const pl = this.players[b.ctrl];
      const def = UNITS[b.prod.type];
      const rate = b.team >= 0 ? Math.max(this.teamSpeed[b.team], b.def.minProd || 0) * (pl ? pl.prodMult : 1) : 0;
      return { type: b.prod.type, frac: Math.min(1, b.prod.t / def.build), left: rate > 0 ? Math.max(0, (def.build - b.prod.t) / rate / this.speed) : Infinity, blocked: b.prod.blocked, rate };
    }

    /* ============================ Netcode ============================ */
    encodeSnapshot(events) {
      const u = [];
      for (const v of this.units) {
        let f = 0;
        if (v.moving) f |= 1;
        if (v.stun > 0) f |= 2;
        if (v.cloaked) f |= 4;
        if (v.shield) f |= 8;
        if (v.det & 1) f |= 16;
        if (v.det & 2) f |= 32;
        if (v.fireT > 0) f |= 64;
        if (v.crew) f |= 128;
        if (v.jump) f |= 256;
        u.push(v.id, v.def.idx, v.team, v.owner, Math.round(v.x * 32), Math.round(v.y * 32), Math.round(v.angle * 100), Math.round(v.aim * 100), Math.ceil(v.hp), f, Math.round(v.z * 10), v.cargoN);
      }
      const b = [];
      for (const x of this.buildings) {
        b.push(x.team, x.ctrl, Math.ceil(x.hp), x.alive ? 1 : 0, x.prod ? SO.UNIT_INDEX[x.prod.type] : -1, x.prod ? Math.round(x.prod.t * 10) : 0,
          (x.stun > 0 ? 1 : 0) | (x.prod && x.prod.blocked ? 2 : 0) | (x.fireT > 0 ? 4 : 0), Math.round(x.aim * 100),
          x.rally ? Math.round(x.rally.x * 10) : -1, x.rally ? Math.round(x.rally.y * 10) : -1, Math.round(x.repair * 100));
      }
      const s = [];
      for (const sec of this.sectorList) s.push(sec.id, sec.team, sec.ctrl);
      const br = [];
      for (const x of this.bridges) br.push(x.state, Math.round(x.repair * 100), Math.ceil(x.hp));
      const ba = [];
      for (const x of this.barriers) ba.push(x.alive ? 1 : 0, Math.ceil(x.hp));
      const pc = [];
      for (const p of this.players) if (p) pc.push(p.slot, p.unitCount, p.bot ? 1 : 0);
      return {
        k: this.tick, tm: Math.round(this.time * 100) / 100, u, b, s, br, ba, pc,
        sp: this.teamSpeed.map(x => Math.round(x * 1000) / 1000), th: this.territoryHold.map(x => Math.round(x * 10) / 10),
        wn: this.winner, wr: this.winReason, ev: events || []
      };
    }
    /** Online-Client: Snapshot in die (nur darstellende) Engine übernehmen */
    applySnapshot(sn) {
      const keep = new Map();
      const list = [];
      const A = sn.u;
      for (let k = 0; k < A.length; k += 12) {
        const id = A[k];
        const type = SO.UNIT_KEYS[A[k + 1]];
        let u = this.unitById.get(id);
        const x = A[k + 4] / 32, y = A[k + 5] / 32;
        if (!u || u.type !== type) {
          u = this._spawnView(id, type, x, y);
        } else { u.px = u.x; u.py = u.y; u.pz = u.z; u.pangle = u.angle; u.paim = u.aim; }
        u.team = A[k + 2]; u.owner = A[k + 3]; u.x = x; u.y = y;
        u.angle = A[k + 6] / 100; u.aim = A[k + 7] / 100; u.hp = A[k + 8];
        const f = A[k + 9];
        u.moving = !!(f & 1); u.stun = f & 2 ? 1 : 0; u.cloaked = !!(f & 4); u.shield = !!(f & 8);
        u.det = (f & 16 ? 1 : 0) | (f & 32 ? 2 : 0); u.fireT = f & 64 ? 0.1 : 0; u.crew = !!(f & 128); u.jumping = !!(f & 256);
        u.z = A[k + 10] / 10; u.cargoN = A[k + 11];
        keep.set(id, u); list.push(u);
      }
      this.units = list; this.unitById = keep;
      const B = sn.b;
      for (let i = 0, k = 0; i < this.buildings.length && k < B.length; i++, k += 11) {
        const x = this.buildings[i];
        x.team = B[k]; x.ctrl = B[k + 1]; x.hp = B[k + 2]; x.alive = !!B[k + 3];
        if (x.prod && B[k + 4] >= 0) { x.prod.type = SO.UNIT_KEYS[B[k + 4]]; x.prod.t = B[k + 5] / 10; x.prod.blocked = !!(B[k + 6] & 2); }
        x.stun = B[k + 6] & 1 ? 1 : 0; x.fireT = B[k + 6] & 4 ? 0.1 : 0;
        x.paim = x.aim; x.aim = B[k + 7] / 100;
        x.rally = B[k + 8] >= 0 ? { x: B[k + 8] / 10, y: B[k + 9] / 10 } : null;
        x.repair = B[k + 10] / 100;
      }
      for (let k = 0; k < sn.s.length; k += 3) { const s = this.sectors[sn.s[k]]; if (s) { s.team = sn.s[k + 1]; s.ctrl = sn.s[k + 2]; } }
      let navCh = false;
      for (let i = 0, k = 0; i < this.bridges.length; i++, k += 3) {
        const br = this.bridges[i];
        const st = sn.br[k];
        if (st !== br.state) { br.state = st; for (const t of br.tiles) this.terrain[t] = st ? T.BRIDGE : T.BROKEN; navCh = true; }
        br.repair = sn.br[k + 1] / 100; br.hp = sn.br[k + 2];
      }
      for (let i = 0, k = 0; i < this.barriers.length; i++, k += 2) {
        const ba = this.barriers[i];
        const al = !!sn.ba[k];
        if (al !== ba.alive) { ba.alive = al; this.blocked[ba.idx] = al ? 2 : 0; this.barrierAt[ba.idx] = al ? ba.id : -1; navCh = true; }
        ba.hp = sn.ba[k + 1];
      }
      if (navCh) { this.navVersion++; this.terrainVersion++; }
      for (let k = 0; k < sn.pc.length; k += 3) { const p = this.players[sn.pc[k]]; if (p) { p.unitCount = sn.pc[k + 1]; p.bot = !!sn.pc[k + 2]; } }
      this.tick = sn.k; this.time = sn.tm;
      this.teamSpeed = sn.sp; this.territoryHold = sn.th;
      this.winner = sn.wn; this.winReason = sn.wr;
      this._recountView();
      this._buildGrid();
    }
    _spawnView(id, type, x, y) {
      const d = UNITS[type];
      const u = {
        id, type, def: d, team: 0, owner: 0, x, y, px: x, py: y, z: 0, pz: 0, angle: 0, pangle: 0, aim: 0, paim: 0, hp: d.hp, maxHp: d.hp,
        moving: false, stun: 0, cloaked: false, shield: false, det: 0, fireT: 0, crew: true, cargoN: 0, cargo: null, dead: false, boarded: false, order: null
      };
      return u;
    }
    _recountView() {
      const ts = [0, 0], tc = [0, 0];
      for (const s of this.sectorList) if (s.team >= 0) { ts[s.team]++; if (!s.isHQ && s.flag) tc[s.team]++; }
      this.teamSectors = ts; this.teamCapturable = tc;
    }
  }

  SO.Engine = Engine;
  SO.WEAPON_LIST = WEAPONS;

  if (typeof module !== 'undefined' && module.exports) module.exports = SO;
})(typeof window !== 'undefined' ? window : globalThis);

/* #####################################################################
 * ###  5. BOT-KI
 * ##################################################################### */
/* =====================================================================
 * SECTOR OVERRIDE – ai.js
 * Bot-KI (Agent 4) – 3 Stufen: Rekrut, Taktiker, Kommandant.
 * Spielt fair über dieselben Kommandos wie ein Mensch (engine.command).
 * Läuft im Solo-Client und auf dem Server (Lückenfüller in Lobbys).
 * ===================================================================== */
(function (G) {
  'use strict';
  const SO = G.SO = G.SO || {};
  const UNITS = SO.UNITS, U = SO.util;

  const BASE_W = {
    striker: 1.0, gunner: 0.8, marksman: 0.7, rocket: 0.95, pioneer: 0.25, emp: 0.6, jetpack: 0.6,
    buggy: 0.9, tank: 1.25, titan: 0.6, apc: 0.25, hover: 0.5, phantom: 0.6, drone: 0.4
  };
  const SECTOR_VALUE = { barracks: 2, factory: 2.6, lab: 2.4, turret: 0.8 };
  const FAST = { buggy: 3, jetpack: 2.5, hover: 2.6, striker: 1.6, apc: 1.2 };

  class AI {
    constructor(engine, slot, diff, bias) {
      this.e = engine;
      this.slot = slot;
      this.diff = diff;
      this.cfg = SO.DIFFICULTIES[diff] || SO.DIFFICULTIES.taktiker;
      this.bias = bias || {};
      this.rng = U.rng((engine.seed ^ (slot * 7919 + 1013)) >>> 0);
      this.t = 0.5 + this.rng() * this.cfg.think;
      this.team = engine.players[slot].team;
      this.waveT = 0;
      this.lastWave = -999;
      this.waterRatio = this._waterRatio();
    }
    _waterRatio() {
      const t = this.e.terrain;
      let n = 0;
      for (let i = 0; i < t.length; i++) if (t[i] === SO.T.WATER || t[i] === SO.T.BROKEN) n++;
      return n / t.length;
    }
    update(dt) {
      this.t -= dt;
      if (this.t > 0) return;
      this.t = this.cfg.think * (0.85 + this.rng() * 0.3);
      try { this.think(); } catch (err) { if (typeof console !== 'undefined') console.error('KI-Fehler', err); }
    }

    think() {
      const e = this.e, me = this.team;
      const mine = [], enemies = [], neutralVeh = [];
      for (const u of e.units) {
        if (u.dead || u.boarded) continue;
        if (u.owner === this.slot) mine.push(u);
        else if (u.team >= 0 && u.team !== me && e.canSee(me, u)) enemies.push(u);
        else if (u.team < 0 && u.def.cls === 'veh') neutralVeh.push(u);
      }
      this.mine = mine; this.enemies = enemies;
      this.myHQs = e.buildings.filter(b => b.kind === 'hq' && b.alive && b.team === me);
      this.myHQ = this.myHQs.find(b => b.ctrl === this.slot) || this.myHQs[0] || null;
      this.enemyHQs = e.buildings.filter(b => b.kind === 'hq' && b.alive && b.team !== me);
      this._production(mine, enemies);
      this._tactics(mine, enemies, neutralVeh);
    }

    /* ------------------------------ Produktion ------------------------------ */
    _production(mine, enemies) {
      const e = this.e;
      let ev = 0, ei = 0;
      for (const u of enemies) { if (u.def.cls === 'veh') ev += u.def.value; else ei += u.def.value; }
      const tot = ev + ei || 1;
      const evs = ev / tot, eis = ei / tot;
      const count = {};
      for (const u of mine) count[u.type] = (count[u.type] || 0) + 1;
      const myVeh = mine.filter(u => u.def.cls === 'veh').length;
      const broken = e.bridges.filter(b => b.state === 0).length;
      for (const b of e.buildings) {
        if (!b.prod || !b.alive || b.ctrl !== this.slot) continue;
        if (b.prod.t > 0.6 && b._aiSet) continue; // laufende Produktion nicht verwerfen
        const w = {};
        let sum = 0;
        for (const k of b.def.produces) {
          let x = BASE_W[k] || 0.5;
          if (this.cfg.micro > 0) {
            if (k === 'rocket') x *= 1 + 2.2 * evs;
            if (k === 'marksman') x *= 1 + 1.2 * evs + 0.6 * eis;
            if (k === 'emp') x *= 1 + 1.8 * evs;
            if (k === 'phantom') x *= 1 + 1.2 * evs;
            if (k === 'gunner') x *= 1 + 2 * eis;
            if (k === 'tank') x *= 1 + 0.8 * eis;
            if (k === 'buggy') x *= 1 + 0.6 * eis;
          }
          if (k === 'pioneer') {
            const n = count.pioneer || 0;
            if (broken && n < 2) x *= 7;
            else if (n >= 2) x *= 0.05;
          }
          if (k === 'hover' && this.waterRatio > 0.22) x *= 2.6;
          if (k === 'jetpack' && (this.waterRatio > 0.12 || broken)) x *= 1.6;
          if (k === 'drone') x *= (count.drone || 0) ? 0.15 : (myVeh >= 5 ? 3 : 0.6);
          if (k === 'apc') x *= (count.apc || 0) >= 1 ? 0.1 : 1;
          if (e.time < 70 && (k === 'striker' || k === 'buggy' || k === 'jetpack')) x *= 2.2;
          if (this.cfg.micro === 0) x = 0.5 + x * 0.5;
          if (this.bias[k] !== undefined) x *= this.bias[k];
          w[k] = x; sum += x;
        }
        let r = this.rng() * sum, pick = b.def.produces[0];
        for (const k of b.def.produces) { r -= w[k]; if (r <= 0) { pick = k; break; } }
        b._aiSet = true;
        if (b.prod.type !== pick) e.command(this.slot, { t: 'produce', b: b.id, u: pick });
      }
    }

    /* -------------------------------- Taktik -------------------------------- */
    _reach(u, x, y) {
      if (u.def.jump) return true;
      const e = this.e;
      const a = e.compAt(u.def.nav, u.x, u.y), b = e.compAt(u.def.nav, x, y);
      if (a && a === b) return true;
      // Ziel liegt evtl. auf Gebäude/Flagge neben Hindernis: Nachbarn prüfen
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (a && e.compAt(u.def.nav, x + dx, y + dy) === a) return true;
      return false;
    }
    _cmd(units, c) {
      if (!units.length) return;
      c.ids = units.map(u => u.id);
      this.e.command(this.slot, c);
    }
    _setTask(u, task) { u.task = task; u.taskT = this.e.time; }
    /** Liegt ein Punkt auf der gegnerischen Kartenhälfte? */
    _theirSide(x, y) {
      if (!this.myHQ || !this.enemyHQs.length) return false;
      const dMe = Math.hypot(x - this.myHQ.cx, y - this.myHQ.cy);
      let dEn = 1e9;
      for (const h of this.enemyHQs) dEn = Math.min(dEn, Math.hypot(x - h.cx, y - h.cy));
      return dMe > dEn * 1.05;
    }
    /** Würde der Weg dorthin über eine Flagge auf der gegnerischen Hälfte führen (= ungewollt erobern)? */
    _pathCrossesTheirFlags(u, x, y) {
      const fl = this._avoidFlags;
      if (!fl || !fl.length) return false;
      const p = this.e.findPath(u.def.nav, u.x, u.y, x, y);
      if (!p) return false;
      let ax = u.x, ay = u.y;
      for (const [bx, by] of p) {
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
        for (const f of fl) {
          const t = U.clamp(((f.x - ax) * dx + (f.y - ay) * dy) / L2, 0, 1);
          if (Math.hypot(ax + dx * t - f.x, ay + dy * t - f.y) < 1.7) return true;
        }
        ax = bx; ay = by;
      }
      return false;
    }

    _tactics(mine, enemies, neutralVeh) {
      const e = this.e, me = this.team, micro = this.cfg.micro;
      // Gültigkeit bestehender Aufgaben prüfen
      for (const u of mine) {
        const t = u.task;
        if (!t) continue;
        let ok = true;
        if (t.type === 'capture') { const s = e.sectors[t.s]; ok = s && s.team !== me && e.time - u.taskT < 70; }
        else if (t.type === 'hijack') { const v = e.unitById.get(t.id); ok = v && v.team < 0 && !v.dead && u.order; }
        else if (t.type === 'repair') { const br = e.bridges[t.id]; ok = br && br.state === 0 && u.order; }
        else if (t.type === 'defend') ok = e.time - u.taskT < 18;
        else if (t.type === 'attack') ok = this.enemyHQs.length > 0 && e.time - u.taskT < 150;
        else if (t.type === 'snipe') ok = !!u.order;
        else if (t.type === 'rally') ok = e.time - u.taskT < 25;
        if (!ok) u.task = null;
      }
      const free = () => mine.filter(u => !u.task && u.team >= 0);
      // Lage: im Rückstand → einigeln, Kräfte sammeln, nur nahe Sektoren holen
      const myV = mine.reduce((a, u) => a + (u.def.weapon ? u.def.value : 0), 0);
      const enV = enemies.reduce((a, u) => a + u.def.value, 0);
      const other = 1 - me;
      this.turtle = micro >= 1 && myV < enV * 0.65 && e.teamSectors[me] < e.teamSectors[other];

      // 1) Verteidigung – Bedrohung nahe Kommandozentrale & eigenen Fabriken
      const guardPts = [];
      for (const b of this.myHQs) guardPts.push({ x: b.cx, y: b.cy, w: 3 });
      for (const b of e.buildings) if (b.team === me && b.prod && b.kind !== 'hq') guardPts.push({ x: b.cx, y: b.cy, w: 1.2 });
      let worst = null, worstV = 0;
      for (const g of guardPts) {
        let v = 0, cx = 0, cy = 0, n = 0;
        for (const en of enemies) {
          const d = Math.hypot(en.x - g.x, en.y - g.y);
          if (d < 9) { v += en.def.value; cx += en.x; cy += en.y; n++; }
        }
        if (v * g.w > worstV) { worstV = v * g.w; worst = { x: cx / n, y: cy / n, v, g }; }
      }
      if (worst && worst.v >= 1.5) {
        const need = worst.v * (micro >= 2 ? 1.5 : 1.1);
        const cands = mine.filter(u => u.def.weapon && u.team >= 0 && (!u.task || u.task.type === 'rally' || u.task.type === 'attack' && micro < 2 || u.task.type === 'capture' && Math.hypot(u.x - worst.x, u.y - worst.y) < 14))
          .filter(u => u.def.key !== 'pioneer' || !u.task)
          .sort((a, b) => Math.hypot(a.x - worst.x, a.y - worst.y) - Math.hypot(b.x - worst.x, b.y - worst.y));
        let got = 0;
        const def = [];
        for (const u of cands) {
          if (got >= need) break;
          if (Math.hypot(u.x - worst.x, u.y - worst.y) > 30) break;
          if (!this._reach(u, worst.x, worst.y)) continue;
          def.push(u); got += u.def.value;
        }
        if (def.length) {
          def.forEach(u => this._setTask(u, { type: 'defend' }));
          const near = enemies.slice().sort((a, b) => Math.hypot(a.x - worst.x, a.y - worst.y) - Math.hypot(b.x - worst.x, b.y - worst.y))[0];
          if (near) this._cmd(def, { t: 'attack', ref: { k: 'u', id: near.id } });
          else this._cmd(def, { t: 'move', x: worst.x, y: worst.y });
        }
      }

      const rt0 = e.realTime ? e.realTime() : e.time;
      const early0 = rt0 < (this.cfg.homeTime || 0);
      this._avoidFlags = early0 ? e.sectorList.filter(s => s.flag && !s.isHQ && s.team !== me && this._theirSide(s.flag.x, s.flag.y)).map(s => s.flag) : null;

      // 2) Leere Fahrzeuge kapern
      for (const v of neutralVeh) {
        if (early0 && this._theirSide(v.x, v.y)) continue;
        if (mine.some(u => u.task && u.task.type === 'hijack' && u.task.id === v.id)) continue;
        const inf = free().filter(u => u.def.cls === 'inf' && u.def.key !== 'pioneer' && Math.hypot(u.x - v.x, u.y - v.y) < (micro ? 16 : 10) && this._reach(u, v.x, v.y))
          .sort((a, b) => (a.def.value - b.def.value) || (Math.hypot(a.x - v.x, a.y - v.y) - Math.hypot(b.x - v.x, b.y - v.y)));
        if (inf.length) { this._setTask(inf[0], { type: 'hijack', id: v.id }); this._cmd([inf[0]], { t: 'enter', target: v.id }); }
      }

      // 3) Marksman: Fahrer gezielt ausschalten (Taktiker+)
      if (micro >= 1) {
        for (const m of mine) {
          if (m.def.key !== 'marksman' || (m.task && m.task.type !== 'rally' && m.task.type !== 'attack')) continue;
          let best = null, bd = 9.5;
          for (const en of enemies) {
            if (en.def.cls !== 'veh' || !en.crew) continue;
            const d = Math.hypot(en.x - m.x, en.y - m.y);
            if (d < bd) { bd = d; best = en; }
          }
          if (best) { this._setTask(m, { type: 'snipe' }); this._cmd([m], { t: 'attack', ref: { k: 'u', id: best.id } }); }
        }
      }

      // 4) Gesprengte Brücken reparieren
      const broken = e.bridges.filter(b => b.state === 0);
      if (broken.length) {
        for (const p of mine) {
          if (p.def.key !== 'pioneer' || p.task) continue;
          let best = null, bd = 1e9;
          const comp = e._comp('inf');
          const cs = comp[(p.y | 0) * e.w + (p.x | 0)];
          for (const br of broken) {
            if (mine.some(u => u.task && u.task.type === 'repair' && u.task.id === br.id && u !== p) && micro < 2) continue;
            if (!br.edge.some(i => comp[i] === cs)) continue;
            const d = Math.hypot(br.cx - p.x, br.cy - p.y) + (this.myHQ ? Math.hypot(br.cx - this.myHQ.cx, br.cy - this.myHQ.cy) * 0.5 : 0);
            if (d < bd) { bd = d; best = br; }
          }
          if (best) { this._setTask(p, { type: 'repair', id: best.id }); this._cmd([p], { t: 'repair', bridge: best.id }); }
        }
      }

      // 5) Sektoren erobern
      const homeX = this.myHQ ? this.myHQ.cx : e.w / 2, homeY = this.myHQ ? this.myHQ.cy : e.h / 2;
      const rt = e.realTime ? e.realTime() : e.time;          // Echtzeit – unabhängig vom Spieltempo
      const early = rt < (this.cfg.homeTime || 0);
      const targets = [];
      for (const s of e.sectorList) {
        if (s.isHQ || !s.flag || s.team === me) continue;
        let val = 1;
        for (const b of e.buildings) if (b.sector === s.id && SECTOR_VALUE[b.kind]) val += SECTOR_VALUE[b.kind];
        if (s.team >= 0) val += 0.8; // Gegner schwächen
        let threat = 0;
        for (const en of enemies) if (Math.hypot(en.x - s.flag.x, en.y - s.flag.y) < 7) threat += en.def.value;
        for (const b of e.buildings) if (b.sector === s.id && b.kind === 'turret' && b.alive && b.team >= 0 && b.team !== me) threat += 3;
        const dHome = Math.hypot(s.flag.x - homeX, s.flag.y - homeY);
        const already = mine.filter(u => u.task && u.task.type === 'capture' && u.task.s === s.id);
        if (this.turtle && dHome > 20 && !already.length) continue;
        // Kartenhälfte: liegt die Flagge näher an einer gegnerischen Kommandozentrale?
        let dEnemy = 1e9;
        for (const h of this.enemyHQs) dEnemy = Math.min(dEnemy, Math.hypot(s.flag.x - h.cx, s.flag.y - h.cy));
        const theirSide = dHome > dEnemy * 1.05;
        if (theirSide && early && !already.length) continue;   // Anfangs nicht in dein Gebiet
        let score = val / (1 + dHome * 0.06) / (1 + threat * 0.25);
        if (theirSide) score *= this.cfg.enemyHalf || 1;
        targets.push({ s, val, threat, score, already });
      }
      targets.sort((a, b) => b.score - a.score);
      const squads = this.cfg.captureSquads + (rt < 120 ? 1 : 0);
      let active = targets.filter(t => t.already.length).length;
      for (const tg of targets) {
        if (active >= squads && !tg.already.length) continue;
        const have = tg.already.reduce((a, u) => a + u.def.value, 0);
        const need = Math.max(this.turtle ? 2.5 : 1, tg.threat * (micro >= 1 ? 1.3 : 0.9) + (tg.threat > 0 ? 1 : 0) + (this.turtle ? 1.5 : 0));
        if (have >= need) continue;
        const f = tg.s.flag;
        const pool = free().filter(u => u.def.key !== 'pioneer' && this._reach(u, f.x, f.y))
          .sort((a, b) => (Math.hypot(a.x - f.x, a.y - f.y) / (FAST[a.type] || 1)) - (Math.hypot(b.x - f.x, b.y - f.y) / (FAST[b.type] || 1)));
        const squad = [];
        let got = have;
        for (const u of pool) {
          if (got >= need && squad.length) break;
          if (squad.length >= 5) break;
          if (early && this._pathCrossesTheirFlags(u, f.x, f.y)) continue;
          squad.push(u); got += u.def.value;
        }
        if (squad.length) {
          squad.forEach(u => this._setTask(u, { type: 'capture', s: tg.s.id }));
          this._cmd(squad, { t: 'move', x: f.x, y: f.y });
          if (!tg.already.length) active++;
        }
      }

      // 6) Angriffswelle auf die feindliche Kommandozentrale
      const army = mine.filter(u => (!u.task || u.task.type === 'rally') && u.def.weapon && u.def.key !== 'pioneer');
      const armyV = army.reduce((a, u) => a + u.def.value, 0);
      const enemyArmyV = enemies.reduce((a, u) => a + u.def.value, 0);
      const threshold = Math.max(this.cfg.attackAt, micro >= 1 ? enemyArmyV * 1.1 + 8 : 0);
      if (!this.turtle && this.enemyHQs.length && rt >= (this.cfg.firstAttack || 0) && army.length >= 5 && (armyV >= threshold || (rt > 1200 && army.length >= 10)) && e.time - this.lastWave > (micro >= 2 ? 30 : 45)) {
        this.lastWave = e.time;
        let target = this.enemyHQs[0], td = 1e9;
        for (const h of this.enemyHQs) { const d = Math.hypot(h.cx - homeX, h.cy - homeY) + h.hp / 100; if (d < td) { td = d; target = h; } }
        const harass = micro >= 2 ? army.filter(u => FAST[u.type] >= 2).slice(0, 3) : [];
        const main = army.filter(u => harass.indexOf(u) < 0);
        main.forEach(u => this._setTask(u, { type: 'attack', b: target.id }));
        this._cmd(main.filter(u => this._reach(u, target.exit.x, target.exit.y)), { t: 'attack', ref: { k: 'b', id: target.id } });
        const stranded = main.filter(u => !this._reach(u, target.exit.x, target.exit.y));
        if (stranded.length) {
          const enemyFlag = e.sectorList.filter(s => s.team >= 0 && s.team !== me && s.flag && !s.isHQ).find(s => this._reach(stranded[0], s.flag.x, s.flag.y));
          if (enemyFlag) this._cmd(stranded, { t: 'move', x: enemyFlag.flag.x, y: enemyFlag.flag.y });
        }
        for (const h of harass) {
          const s = e.sectorList.filter(s2 => s2.team >= 0 && s2.team !== me && s2.flag && !s2.isHQ && this._reach(h, s2.flag.x, s2.flag.y))
            .sort((a, b) => Math.hypot(a.flag.x - h.x, a.flag.y - h.y) - Math.hypot(b.flag.x - h.x, b.flag.y - h.y))[0];
          if (s) { this._setTask(h, { type: 'capture', s: s.id }); this._cmd([h], { t: 'move', x: s.flag.x, y: s.flag.y }); }
        }
      }
      // laufende Angriffe: auf nahe Feinde umschalten, sonst weiter zur Kommandozentrale
      const attackers = mine.filter(u => u.task && u.task.type === 'attack');
      for (const u of attackers) {
        if (u.order && u.order.t === 'attack' && u.order.ref.k === 'u') continue;
        let near = null, nd = micro >= 1 ? 6.5 : 4.5;
        for (const en of enemies) { const d = Math.hypot(en.x - u.x, en.y - u.y); if (d < nd) { nd = d; near = en; } }
        if (near && u.def.weapon && (SO.MULT[u.def.weapon.type][near.def.armor] || 0) > 0.1) this._cmd([u], { t: 'attack', ref: { k: 'u', id: near.id } });
        else if (!u.order) {
          const hq = e.buildings[u.task.b];
          if (hq && hq.alive) this._cmd([u], { t: 'attack', ref: { k: 'b', id: hq.id } });
          else u.task = null;
        }
      }

      // 7) Rest sammelt sich an der Front
      const rest = free().filter(u => !u.order);
      if (rest.length) {
        const eHQ = this.enemyHQs[0];
        let front = null, fd = 1e9;
        for (const s of e.sectorList) {
          if (s.team !== me || !s.flag || s.isHQ) continue;
          const d = eHQ ? Math.hypot(s.flag.x - eHQ.cx, s.flag.y - eHQ.cy) : 0;
          if (d < fd) { fd = d; front = s.flag; }
        }
        let pt = (this.turtle && this.myHQ) ? this.myHQ.exit : (front || (this.myHQ ? this.myHQ.exit : null));
        if (pt && this._avoidFlags && this._avoidFlags.length && this.myHQ && pt !== this.myHQ.exit && this._pathCrossesTheirFlags(rest[0], pt.x, pt.y)) pt = this.myHQ.exit;
        if (pt) {
          const go = rest.filter(u => Math.hypot(u.x - pt.x, u.y - pt.y) > 4 && this._reach(u, pt.x, pt.y) && !(this._avoidFlags && this._avoidFlags.length && this._pathCrossesTheirFlags(u, pt.x, pt.y)));
          go.forEach(u => this._setTask(u, { type: 'rally' }));
          if (go.length) this._cmd(go, { t: 'move', x: pt.x + (this.rng() - 0.5) * 3, y: pt.y + (this.rng() - 0.5) * 3 });
        }
      }
    }
  }

  SO.AI = AI;
  if (typeof module !== 'undefined' && module.exports) module.exports = SO;
})(typeof window !== 'undefined' ? window : globalThis);
