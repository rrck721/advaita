import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {mergeGeometries, mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/* ---------- basics ---------- */
const V3 = THREE.Vector3, PI = Math.PI;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const viewer = $('#viewer'), viewport = $('#viewport'), labelLayer = $('#labels');
const loadEl = $('#loading'), loadTxt = $('#loading span');
const setLoad = t => { if (loadTxt) loadTxt.textContent = t; };
const mobile = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = {
  get(k, d) { try { const v = localStorage.getItem('advaitaa3d.v2.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('advaitaa3d.v2.' + k, JSON.stringify(v)); } catch {} }
};
let seed = 7;
const R = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const rr = (a, b) => a + R() * (b - a);
const pick = a => a[Math.floor(R() * a.length)];

/* ---------- site constants (metres; x east, z south) ---------- */
const FL = 0.6, CH = 8.53;                          // building floor level, ballroom ceiling (28 ft)
const HALL = {x0: -51.6, x1: 39.6, z0: -73, z1: -32.4};  // ballroom interior
const HC = {x: (HALL.x0 + HALL.x1) / 2, z: (HALL.z0 + HALL.z1) / 2};
const LOB = {x0: -50, x1: 32, z0: -32, z1: -21};
const FOY = {x0: 32, x1: 45.6, z0: -32.4, z1: -20.6};
const LAWN = {x0: -37, x1: 21, z0: -20, z1: 27};
const LC = {x: -8, z: 3.5};
const BAY = (HALL.x1 - HALL.x0) / 15;
const STAGE = {x0: -51.2, x1: -43.2, z0: HC.z - 12, z1: HC.z + 12, h: 1.2};
const LSTAGE = {x0: -35.5, x1: -29.5, z0: LC.z - 8, z1: LC.z + 8, h: 0.9};

/* ---------- renderer / scene ---------- */
const renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
viewport.appendChild(renderer.domElement);
renderer.domElement.tabIndex = 0;
const ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.25, 3000);
camera.position.set(118, 72, 78);
const pmrem = new THREE.PMREMGenerator(renderer);
const ENV = {room: pmrem.fromScene(new RoomEnvironment(), 0.04).texture, day: null, night: null};
scene.environment = ENV.room;
scene.environmentIntensity = 0.45;

const world = new THREE.Group(), roofGroup = new THREE.Group(), ballGroup = new THREE.Group(), lawnGroup = new THREE.Group(), dimGroup = new THREE.Group();
scene.add(world, roofGroup, ballGroup, lawnGroup, dimGroup);

/* ---------- helpers ---------- */
function canvasTex(w, h, draw, color = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = ANISO;
  return t;
}
function speckle(g, w, h, n, cols) { for (let i = 0; i < n; i++) { g.fillStyle = pick(cols); g.fillRect(R() * w, R() * h, 1 + R() * 2, 1 + R() * 2); } }
/* large-scale colour variation in world space, so big flat ground stops looking uniform */
function addMacro(m, scale, lo, hi) {
  m.onBeforeCompile = sh => {
    sh.uniforms.macroMap = {value: TX.macro};
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', '#include <project_vertex>\nvWP=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D macroMap;varying vec3 vWP;')
      .replace('#include <map_fragment>', `#include <map_fragment>
      float mk=texture2D(macroMap,vWP.xz/${scale.toFixed(1)}).r*.65+texture2D(macroMap,vWP.xz/${(scale * .23).toFixed(1)}+.37).r*.35;
      diffuseColor.rgb*=mix(${lo.toFixed(2)},${hi.toFixed(2)},mk);`);
  };
  m.customProgramCacheKey = () => `macro${scale}${lo}${hi}`;
  return m;
}
function boxUV(geo, w, h, d, tu, tv = tu) {
  const uv = geo.attributes.uv, S = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * S[f][0] / tu, uv.getY(i) * S[f][1] / tv); }
  return geo;
}
function slab(x0, x1, y0, y1, z0, z1, material, parent = world, o = {}) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0, geo = new THREE.BoxGeometry(w, h, d);
  if (o.tile) boxUV(geo, w, h, d, o.tile[0], o.tile[1] ?? o.tile[0]);
  const m = new THREE.Mesh(geo, material);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  m.castShadow = o.shadow !== false; m.receiveShadow = true; parent.add(m); return m;
}
function ground(x0, x1, z0, z1, y, material, tile, parent = world) {
  const w = x1 - x0, d = z1 - z0, geo = new THREE.PlaneGeometry(w, d); geo.rotateX(-PI / 2);
  if (tile) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * d / tile); }
  const m = new THREE.Mesh(geo, material); m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); m.receiveShadow = true; parent.add(m); return m;
}
const T = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); g.translate(x, y, z); return g; };
function merge(parts, groups = false) {
  return mergeGeometries(parts.map(g => {
    g = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    return g;
  }), groups);
}
const _o = new THREE.Object3D(), _c = new THREE.Color();
/* a "kit" places one or more geometry+material parts at a list of transforms, as instanced meshes */
function kit(parts, {shadow = true} = {}) {
  const list = [];
  return {
    add(x, y, z, ry = 0, s = 1, sy, col) { list.push([x, y, z, ry, s, sy ?? s, col]); return this; },
    get n() { return list.length; },
    build(parent) {
      if (!list.length) return [];
      const hasCol = list.some(l => l[6] != null);
      return parts.map(([geo, material, coloured]) => {
        const m = new THREE.InstancedMesh(geo, material, list.length);
        list.forEach(([x, y, z, ry, s, sy, col], i) => {
          _o.position.set(x, y, z); _o.rotation.set(0, ry, 0); _o.scale.set(s, sy, s); _o.updateMatrix(); m.setMatrixAt(i, _o.matrix);
          if (coloured && hasCol) m.setColorAt(i, _c.set(col ?? '#ffffff'));
        });
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m;
      });
    }
  };
}
function clearGroup(g) { const shared = new Set(Object.values(G)); while (g.children.length) { const c = g.children.pop(); c.traverse(o => { if (o.isInstancedMesh) o.dispose(); else if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose(); }); } }

/* ---------- textures ---------- */
const TX = {};
function makeTextures() {
  TX.carpet = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#c9b59b'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 16000, ['rgba(110,85,60,.08)', 'rgba(255,245,230,.07)']);
    for (let b = 0; b < 3; b++) {
      const y0 = b * h / 3 + 60;
      for (let x = 0; x < w; x += 5) {
        const yc = y0 + Math.sin(x / w * PI * 2 + b * 2) * 70;
        for (let k = 0; k < 4; k++) {
          const y = yc + (R() - .5) * 110 * (1 - Math.abs(R() - .5)), r = 1.1 + R() * 2;
          g.fillStyle = R() < .5 ? 'rgba(112,90,68,.7)' : 'rgba(140,116,92,.6)'; g.beginPath(); g.ellipse(x + R() * 4, y, r * 1.7, r, 0, 0, 7); g.fill();
        }
      }
    }
  });
  TX.facade = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#d2b998'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 9000, ['rgba(110,85,55,.07)', 'rgba(255,245,225,.08)']);
    g.strokeStyle = 'rgba(95,72,48,.45)'; g.lineWidth = 3; g.strokeRect(0, 0, w, h);
  });
  TX.panel = canvasTex(512, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, '#e6c29a'); gr.addColorStop(.45, '#cda57f'); gr.addColorStop(1, '#a98463');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(70,45,28,.6)'; g.lineWidth = 3;
    [[.2, 0, .2, .62], [.2, .62, .55, .62], [.55, .28, .55, 1], [.55, .28, .84, .28], [.84, 0, .84, .74], [.34, .62, .34, 1], [0, .4, .2, .4], [.7, .74, 1, .74], [.2, .2, .55, .2]]
      .forEach(([a, b, c, d]) => { g.beginPath(); g.moveTo(a * w, b * h); g.lineTo(c * w, d * h); g.stroke(); });
  });
  TX.fluted = canvasTex(256, 64, (g, w, h) => {
    for (let x = 0; x < w; x += 16) { const gr = g.createLinearGradient(x, 0, x + 16, 0); gr.addColorStop(0, '#3a2519'); gr.addColorStop(.5, '#7a5238'); gr.addColorStop(1, '#3a2519'); g.fillStyle = gr; g.fillRect(x, 0, 16, h); }
  });
  TX.slats = canvasTex(2048, 256, (g, w, h) => {
    g.fillStyle = '#2a1b12'; g.fillRect(0, 0, w, h);
    const cols = ['#b98458', '#d9b48a', '#7a4a2e', '#ecd6b2', '#a0663e', '#5b3a26', '#c99a6a'];
    let x = 0;
    while (x < w) {
      const cw = 14 + R() * 26; let y = 0;
      while (y < h) { const ch = 30 + R() * 90; g.fillStyle = pick(cols); g.fillRect(x + 1, y + 1, cw - 2, ch - 2); y += ch; }
      if (R() < .18) { g.fillStyle = 'rgba(255,214,150,.9)'; g.fillRect(x + cw - 3, 0, 2, h); }
      x += cw;
    }
  });
  const marble = (base, vein, alpha) => canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 6000, [vein.replace('A', '.04')]);
    for (let i = 0; i < 16; i++) {
      g.strokeStyle = vein.replace('A', String(alpha * (.4 + R() * .6))); g.lineWidth = .6 + R() * 2.4; g.beginPath();
      let x = R() * w, y = R() * h; g.moveTo(x, y);
      for (let k = 0; k < 9; k++) { x += (R() - .3) * 170; y += (R() - .5) * 130; g.lineTo(x, y); }
      g.stroke();
    }
    g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 2; g.strokeRect(0, 0, w, h); g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  });
  TX.marble = marble('#f1ede6', 'rgba(120,108,96,A)', .5);
  TX.marbleDark = marble('#141110', 'rgba(205,155,80,A)', .8);
  TX.grass = canvasTex(512, 512, (g, w, h) => { g.fillStyle = '#4c7431'; g.fillRect(0, 0, w, h); speckle(g, w, h, 45000, ['rgba(35,75,20,.25)', 'rgba(150,190,90,.2)', 'rgba(90,120,40,.25)']); });
  TX.lawn = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#67983c'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 128) { g.fillStyle = 'rgba(255,255,200,.07)'; g.fillRect(x, 0, 64, h); }
    speckle(g, w, h, 40000, ['rgba(50,95,25,.22)', 'rgba(180,215,110,.18)']);
  });
  TX.cobble = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#8c857a'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) for (let x = (y / 16 % 2) * 8; x < w; x += 16) { const v = 158 + R() * 38 | 0; g.fillStyle = `rgb(${v},${v - 6},${v - 14})`; g.beginPath(); g.roundRect(x + 1, y + 1, 14, 14, 4); g.fill(); }
  });
  TX.asphalt = canvasTex(512, 512, (g, w, h) => { g.fillStyle = '#45474a'; g.fillRect(0, 0, w, h); speckle(g, w, h, 30000, ['rgba(0,0,0,.18)', 'rgba(255,255,255,.08)']); });
  TX.pavers = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#b8ab98'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(80,65,50,.35)'; g.lineWidth = 2; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, h); g.moveTo(0, i * 64); g.lineTo(w, i * 64); g.stroke(); } });
  TX.wood = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#c69f74'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { g.strokeStyle = `rgba(110,72,40,${.05 + R() * .12})`; g.lineWidth = 1 + R() * 2; const x = R() * w; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + rr(-8, 8), h * .3, x + rr(-8, 8), h * .7, x, h); g.stroke(); }
    g.strokeStyle = 'rgba(90,60,35,.5)'; g.lineWidth = 3;
    for (let k = 0; k < 6; k++) { g.beginPath(); g.moveTo(w * .1, h * (.55 + k * .07)); g.lineTo(w * .5, h * (.45 + k * .07)); g.lineTo(w * .9, h * (.55 + k * .07)); g.stroke(); }
  });
  TX.louver = canvasTex(256, 64, (g, w, h) => { g.fillStyle = '#e8dfd2'; g.fillRect(0, 0, w, h); g.fillStyle = '#3b3633'; for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 6, h); g.fillRect(0, 28, w, 8); });
  TX.macro = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = R() * w, y = R() * h, r = 12 + R() * 50, v = R() < .5 ? 0 : 255, a = .1 + R() * .22;
      for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); gr.addColorStop(0, `rgba(${v},${v},${v},${a})`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2); }
    }
  }, false);
  TX.hedge = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#2f5a22'; g.fillRect(0, 0, w, h); speckle(g, w, h, 9000, ['rgba(20,45,12,.5)', 'rgba(110,160,60,.4)', 'rgba(60,110,35,.5)']); });
}

/* ---------- materials ---------- */
const M = o => new THREE.MeshStandardMaterial(o);
const glows = [];
function glow(color, day, night, extra = {}) { const m = M({color: 0x111111, emissive: color, emissiveIntensity: day, roughness: .5, ...extra}); glows.push([m, day, night]); return m; }
let MAT;
function makeMaterials() {
  MAT = {
    grass: addMacro(M({map: TX.grass, roughness: 1}), 90, .68, 1.18),
    lawn: addMacro(M({map: TX.lawn, roughness: 1}), 38, .84, 1.1),
    soil: M({color: 0x4a3a28, roughness: 1}),
    asphalt: addMacro(M({map: TX.asphalt, roughness: .95}), 40, .82, 1.12),
    cobble: addMacro(M({map: TX.cobble, roughness: .9}), 30, .86, 1.08),
    pavers: M({map: TX.pavers, roughness: .9}),
    facade: M({map: TX.facade, roughness: .88}),
    facadeLight: M({color: 0xe7ddcf, roughness: .85}),
    roof: M({color: 0xe8e5df, roughness: .92}),
    trim: M({color: 0x2f2620, roughness: .55, metalness: .2}),
    stone: M({color: 0x2c2b2b, roughness: .35, metalness: .1}),
    glass: M({color: 0x182128, roughness: .06, metalness: .7}),
    clearGlass: M({color: 0xbfd8e0, roughness: .05, metalness: .1, transparent: true, opacity: .25}),
    carpet: M({map: TX.carpet, roughness: .95}),
    panel: M({map: TX.panel, roughness: .8}),
    fluted: M({map: TX.fluted, roughness: .7}),
    darkBand: M({color: 0x241b16, roughness: .6}),
    copper: M({color: 0x9a5a34, roughness: .32, metalness: .75}),
    ceiling: M({color: 0x241c17, roughness: .8}),
    beam: M({color: 0x2e241d, roughness: .7}),
    slats: M({map: TX.slats, roughness: .6, emissiveMap: TX.slats, emissive: 0xffffff, emissiveIntensity: .12}),
    marble: M({map: TX.marble, roughness: .14, metalness: 0}),
    marbleDark: M({map: TX.marbleDark, roughness: .18}),
    wood: M({map: TX.wood, roughness: .7}),
    woodDark: M({color: 0x5a3b26, roughness: .6}),
    slat: M({color: 0xc9a77a, roughness: .7}),
    lobbyCeil: M({color: 0xece6dc, roughness: .9}),
    white: M({color: 0xf3efe8, roughness: .5}),
    gold: M({color: 0xc9a25e, roughness: .3, metalness: .85}),
    black: M({color: 0x161412, roughness: .45}),
    steel: M({color: 0x9aa0a6, roughness: .35, metalness: .8}),
    cloth: M({color: 0xf6f0e4, roughness: .85}),
    chairPad: M({color: 0xf2e9da, roughness: .8}),
    sofa: M({color: 0xe9d6bc, roughness: .92}),
    leaf: M({color: 0x4f7a2c, roughness: .85, side: THREE.DoubleSide}),
    bark: M({color: 0x6e5a44, roughness: 1}),
    crown: M({color: 0xffffff, roughness: .92, vertexColors: true}),
    dates: M({color: 0xd9822b, roughness: .7}),
    hedge: M({map: TX.hedge, roughness: 1}),
    water: M({color: 0x36505c, roughness: .05, metalness: .3}),
    rock: M({color: 0xe8e4dc, roughness: .7, flatShading: true}),
    tyre: M({color: 0x151515, roughness: .9}),
    carGlass: M({color: 0x10161b, roughness: .1, metalness: .6}),
    paint: M({color: 0xffffff, roughness: .35, metalness: .5}),
    person: M({color: 0xffffff, roughness: .8}),
    line: M({color: 0xf4f4f0, roughness: .8}),
    led: new THREE.MeshBasicMaterial({color: 0xffffff}),
    // lights
    gWarm: glow(0xffc98a, 1.2, 3.2),
    gStrip: glow(0xffd3a0, 1.6, 3.4),
    gDown: glow(0xfff1dc, 2.2, 3.2),
    gWhite: glow(0xfff6e8, 1.4, 3),
    gGold: glow(0xe0a85c, .5, 1.6),
    gBulb: glow(0xffd28a, .25, 4, {color: 0xf4ead6}),
    gFacade: glow(0xffcf96, .15, 2.4),
    gWindow: glow(0xffd9a6, .06, 1.1, {color: 0x1c2228, roughness: .1, metalness: .5}),
  };
}

/* ---------- shared prop geometry ---------- */
let G;
function blob(spheres) {
  let g = merge(spheres.map(([x, y, z, r]) => T(new THREE.IcosahedronGeometry(r, 2), x, y, z)));
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g, 1e-3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), f = 1 + .09 * Math.sin(x * 9.1 + y * 4.3) * Math.cos(z * 7.7 + x * 2) + .05 * Math.sin(y * 17 + z * 13); p.setXYZ(i, x * f, y * f, z * f); }
  g.computeVertexNormals();
  g.computeBoundingBox(); const b = g.boundingBox, n = g.attributes.normal, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const t = (p.getY(i) - b.min.y) / (b.max.y - b.min.y), up = n.getY(i) * .5 + .5, ao = .42 + .4 * t * t * (3 - 2 * t) + .18 * up; col.set([ao, ao, ao * .96], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}
function makeGeometry() {
  const legs = [[-.19, -.19], [.19, -.19], [-.19, .19], [.19, .19]].map(([x, z]) => T(new THREE.BoxGeometry(.03, .46, .03), x, .23, z));
  G = {
    chairFrame: merge([...legs, T(new THREE.BoxGeometry(.03, .5, .03), -.19, .72, .2), T(new THREE.BoxGeometry(.03, .5, .03), .19, .72, .2), T(new THREE.BoxGeometry(.42, .05, .03), 0, .95, .2)]),
    chairPad: merge([T(new RoundedBoxGeometry(.46, .07, .46, 2, .025), 0, .49, 0), T(new RoundedBoxGeometry(.4, .3, .05, 2, .02), 0, .74, .2)]),
    tableCloth: merge([T(new THREE.CylinderGeometry(.92, .92, .03, 28), 0, .765, 0), T(new THREE.CylinderGeometry(.93, 1.0, .75, 28, 1, true), 0, .375, 0)]),
    vase: T(new THREE.CylinderGeometry(.05, .07, .3, 10), 0, .93, 0),
    flowers: T(new THREE.IcosahedronGeometry(.17, 1), 0, 1.13, 0),
    sofa: merge([T(new RoundedBoxGeometry(1.9, .42, .85, 3, .14), 0, .33, 0), T(new RoundedBoxGeometry(.3, .6, .85, 3, .14), -1.02, .42, 0), T(new RoundedBoxGeometry(.3, .6, .85, 3, .14), 1.02, .42, 0),
      ...[-.62, 0, .62].map(x => T(new THREE.SphereGeometry(.5, 16, 10).scale(.64, .5, .3), x, .78, .27))]),
    sofaLegs: merge([[-1, -.3], [1, -.3], [-1, .3], [1, .3]].map(([x, z]) => T(new THREE.CylinderGeometry(.025, .02, .14, 6), x, .07, z))),
    lowTable: T(new THREE.CylinderGeometry(.45, .42, .45, 20), 0, .225, 0),
    cocktail: new THREE.LatheGeometry([[0, 1.1], [.38, 1.1], [.38, 1.07], [.14, .8], [.09, .62], [.12, .4], [.3, .02], [.3, 0], [0, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 20),
    counter: merge([T(new THREE.BoxGeometry(3, .86, .8), 0, .43, 0)]),
    counterTop: T(new THREE.BoxGeometry(3.08, .05, .86), 0, .885, 0),
    dish: merge([-1, 0, 1].map(x => T(new THREE.SphereGeometry(.26, 14, 8, 0, PI * 2, 0, PI / 2).scale(1, .55, .8), x * .9, .91, 0))),
    person: merge([new THREE.LatheGeometry([[0, 0], [.12, 0], [.1, .45], [.13, .86], [.17, .96], [.15, 1.1], [.2, 1.32], [.21, 1.42], [.1, 1.48], [.05, 1.52], [0, 1.53]].map(([x, y]) => new THREE.Vector2(x, y)), 14).scale(1, 1, .68), T(new THREE.SphereGeometry(.105, 14, 10), 0, 1.64, 0)]),
    crown: blob([[0, 0, 0, .9], [.5, -.12, .22, .62], [-.48, -.08, -.24, .64], [.08, .32, -.42, .58], [-.18, .28, .46, .55], [.3, .4, .1, .5]]),
    trunk: T(new THREE.CylinderGeometry(.13, .2, 1, 6), 0, .5, 0),
    palmTrunk: T(new THREE.CylinderGeometry(.17, .26, 1, 8), 0, .5, 0),
    shrub: T(blob([[0, 0, 0, .8], [.45, -.1, .2, .55], [-.4, -.05, -.25, .6], [0, .1, -.45, .5]]).scale(1, .75, 1), 0, .5, 0),
    carBody: merge([T(new RoundedBoxGeometry(4.4, .72, 1.84, 2, .22), 0, .62, 0)]),
    carParts: merge([T(new RoundedBoxGeometry(2.3, .58, 1.62, 2, .2), -.2, 1.2, 0), merge([[1.35, .85], [-1.35, .85], [1.35, -.85], [-1.35, -.85]].map(([x, z]) => T(new THREE.CylinderGeometry(.34, .34, .24, 14), x, .34, z, PI / 2)))], true),
    umbrella: merge([T(new THREE.ConeGeometry(1.6, .6, 8, 1, true), 0, 2.5, 0)]),
    pole: T(new THREE.CylinderGeometry(.03, .03, 2.5, 6), 0, 1.25, 0)
  };
  // palm crown: drooping fronds + date clusters
  const fronds = [];
  for (let i = 0; i < 14; i++) {
    const f = new THREE.PlaneGeometry(3.3, .75, 8, 2); f.rotateX(-PI / 2); f.translate(1.65, 0, 0);
    const p = f.attributes.position;
    for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k) * (1 - .8 * x / 3.3); p.setXYZ(k, x, .5 * x - .16 * x * x - Math.abs(z) * .55, z); }
    f.computeVertexNormals(); f.rotateZ(rr(-.25, .35)); f.rotateY(i / 14 * PI * 2 + rr(-.15, .15)); fronds.push(f);
  }
  G.palmLeaf = merge(fronds);
  G.palmDates = merge([T(new THREE.IcosahedronGeometry(.32, 0), .35, -.45, .1), T(new THREE.IcosahedronGeometry(.28, 0), -.3, -.4, -.2)]);
}

/* ---------- logo / signage textures ---------- */
let logoImg;
function loadImage(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
function logoTex(colour, crop = [0, 0, 1, 1]) {
  const sw = Math.round(logoImg.width * (crop[2] - crop[0])), sh = Math.round(logoImg.height * (crop[3] - crop[1]));
  const c = document.createElement('canvas'); c.width = sw; c.height = sh; const g = c.getContext('2d');
  g.drawImage(logoImg, logoImg.width * crop[0], logoImg.height * crop[1], sw, sh, 0, 0, sw, sh);
  if (colour) { g.globalCompositeOperation = 'source-in'; g.fillStyle = colour; g.fillRect(0, 0, sw, sh); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO;
  return {t, aspect: sw / sh};
}
function sign(tex, width, material = 'glow') {
  const h = width / tex.aspect, geo = new THREE.PlaneGeometry(width, h);
  const m = material === 'glow'
    ? glow(0xffffff, .9, 2.2, {map: tex.t, emissiveMap: tex.t, alphaTest: .35, color: 0xffffff})
    : M({map: tex.t, alphaTest: .35, roughness: .4, metalness: .6, color: material});
  const mesh = new THREE.Mesh(geo, m); return mesh;
}

/* LED wall texture (text comes from the viewer's own input; drawn with fillText, never as markup) */
const ledCanvas = document.createElement('canvas'); ledCanvas.width = 1600; ledCanvas.height = 500;
const ledTex = new THREE.CanvasTexture(ledCanvas); ledTex.colorSpace = THREE.SRGBColorSpace; ledTex.anisotropy = ANISO;
function drawLED(text) {
  const g = ledCanvas.getContext('2d'), w = 1600, h = 500;
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#22090d'); gr.addColorStop(.5, '#5b1c22'); gr.addColorStop(1, '#170709');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  const rg = g.createRadialGradient(w / 2, h * .55, 10, w / 2, h * .55, w * .5); rg.addColorStop(0, 'rgba(255,200,120,.35)'); rg.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = rg; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(230,190,120,.5)'; g.lineWidth = 3; g.strokeRect(30, 30, w - 60, h - 60);
  const t = (text || '').trim() || 'Welcome';
  let size = 170; g.font = `600 ${size}px "Bodoni Moda", Georgia, serif`;
  while (g.measureText(t).width > w - 180 && size > 50) { size -= 6; g.font = `600 ${size}px "Bodoni Moda", Georgia, serif`; }
  g.fillStyle = '#f6d797'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, w / 2, h * .58);
  g.font = '500 40px Jost, sans-serif'; g.fillStyle = 'rgba(246,225,190,.85)'; g.fillText('Welcome', w / 2, h * .26);
  ledTex.needsUpdate = true;
}

/* ---------- sky, lights ---------- */
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: {top: {value: new THREE.Color()}, hor: {value: new THREE.Color()}, bot: {value: new THREE.Color()}, sunDir: {value: new V3(0, 1, 0)}, sunCol: {value: new THREE.Color()}, cloud: {value: 1}, cloudCol: {value: new THREE.Color(1, 1, 1)}},
  vertexShader: 'varying vec3 vP;void main(){vP=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform vec3 top,hor,bot,sunDir,sunCol,cloudCol;uniform float cloud;varying vec3 vP;
float h21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<6;i++){v+=a*n2(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
void main(){vec3 d=normalize(vP);float h=d.y;
vec3 c=h>0.?mix(hor,top,pow(h,.42)):mix(hor,bot,pow(-h,.3));
float s=max(dot(d,sunDir),0.);c+=sunCol*(pow(s,900.)*6.+pow(s,24.)*.18+pow(s,4.)*.06);
if(h>0.&&cloud>0.){vec2 uv=d.xz/(h+.08)*1.15;float f=fbm(uv+vec2(4.1,2.7));float k=smoothstep(.5,.82,f)*smoothstep(.0,.2,h)*cloud;
vec3 cc=cloudCol*mix(.72,1.08,smoothstep(.45,.95,fbm(uv*2.1+3.3)));cc+=sunCol*pow(s,8.)*.25;c=mix(c,cc,k*.9);}
gl_FragColor=vec4(c,1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(1800, 32, 16), skyMat); scene.add(sky);
const stars = (() => {
  const n = 1400, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const a = R() * PI * 2, e = Math.asin(R() * .95 + .04), r = 1700; p.set([Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const s = new THREE.Points(g, new THREE.PointsMaterial({color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false})); s.visible = false; scene.add(s); return s;
})();
scene.fog = new THREE.Fog(0xdbe8f2, 260, 1100);
const hemi = new THREE.HemisphereLight(0xd6e6ff, 0x6b5a42, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0da, 3.3);
sun.position.set(75, 115, 70); sun.target.position.set(-8, 0, -18); scene.add(sun, sun.target);
sun.castShadow = true;
Object.assign(sun.shadow.camera, {left: -135, right: 135, top: 135, bottom: -135, near: 10, far: 420});
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.mapSize.set(mobile ? 2048 : 4096, mobile ? 2048 : 4096);
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
const indoor = [];
function lamp(x, y, z, color, intensity, distance) { const l = new THREE.PointLight(color, intensity, distance, 2); l.position.set(x, y, z); scene.add(l); indoor.push(l); return l; }

/* ---------- labels ---------- */
const labels = [];
function label(title, sub, x, y, z, grp = 'main', cls = '', tag = '') {
  const el = document.createElement('div'); el.className = 'tag ' + cls;
  const b = document.createElement('b'); b.textContent = title; el.appendChild(b);
  if (sub) { const s = document.createElement('span'); s.textContent = sub; el.appendChild(s); }
  labelLayer.appendChild(el); const L = {el, p: new V3(x, y, z), grp, on: true, tag}; labels.push(L); return L;
}
function dropLabels(tag) { for (let i = labels.length - 1; i >= 0; i--) if (labels[i].tag === tag) { labels[i].el.remove(); labels.splice(i, 1); } }

/* ================= BUILD: ground & surroundings ================= */
function buildGround() {
  ground(-900, 900, -900, 900, 0, MAT.grass, 9);
  ground(-84.4, 64.4, -80, 32.4, .03, MAT.asphalt, 10);                  // compound drive
  ground(24, 64.4, -78, 31, .06, MAT.cobble, 4);                           // forecourt
  ground(64.4, 66.2, -400, 400, .14, MAT.pavers, 2);                      // footpath
  ground(66.2, 88, -400, 400, .04, MAT.asphalt, 12);                       // road
  ground(88, 90, -400, 400, .14, MAT.pavers, 2);
  ground(-55, 64.4, 34.5, 95, .05, addMacro(M({map: TX.lawn, color: 0xd8e6b8, roughness: 1}), 45, .78, 1.12), 10);  // parking field
  ground(58, 66.2, 38, 50, .07, MAT.asphalt, 8);                             // parking access
  // road median + markings
  slab(76.6, 77.6, 0, .25, -400, 400, MAT.facadeLight, world, {shadow: false});
  const marks = kit([[new THREE.BoxGeometry(.15, .02, 3), MAT.line]], {shadow: false});
  for (let z = -390; z < 390; z += 9) { marks.add(71.4, .05, z); marks.add(82.8, .05, z); }
  marks.build(world);
  slab(76.85, 77.35, .25, .85, -400, 400, MAT.hedge, world, {shadow: false});
  slab(66.4, 66.55, .04, .07, -400, 400, MAT.line, world, {shadow: false});
  slab(87.65, 87.8, .04, .07, -400, 400, MAT.line, world, {shadow: false});
  // parking stall lines (herringbone pairs) in the field and forecourt
  const stall = kit([[new THREE.BoxGeometry(.12, .02, 5), MAT.line]], {shadow: false});
  for (let gx = -42; gx < 56; gx += 16) for (let gz = 42; gz < 92; gz += 14) for (let k = 0; k < 4; k++) { stall.add(gx + k * 2.6, .08, gz, .55); stall.add(gx + k * 2.6 + 4.2, .08, gz, -.55); }
  for (let z = -76; z < -40; z += 2.6) stall.add(59.5, .09, z, PI / 2);
  for (let x = 28; x < 62; x += 2.6) stall.add(x, .09, 27.5);
  stall.build(world);
  label('Main road', 'two-way, divided', 77, 2.5, 60);
  label('Parking', 'open field beside the compound', 4, 2, 64);
}

function buildWalls() {
  const H = 2.4, coping = MAT.trim;
  const seg = (x0, x1, z0, z1) => { slab(x0, x1, 0, H, z0, z1, MAT.facade, world, {tile: [6, 2.4]}); slab(x0 - .05, x1 + .05, H, H + .12, z0 - .05, z1 + .05, coping); };
  seg(-84.4, 64.4, -80.3, -80); seg(-84.7, -84.4, -80, 32.4); seg(-84.4, -55, 32.4, 32.7);
  seg(-55, 23, 32.4, 32.7); seg(30, 64.4, 32.4, 32.7);
  seg(64.4, 64.7, -80, -37); seg(64.4, 64.7, -17, 32.4);
  // street side lights on the wall
  const wl = kit([[new THREE.BoxGeometry(.12, .5, .25), MAT.gFacade]], {shadow: false});
  for (let z = -78; z < 32; z += 5) if (z < -37 || z > -17) wl.add(64.8, 1.4, z);
  wl.build(world);
  // slatted gates
  const sl = kit([[new THREE.BoxGeometry(.06, 2.7, .09), MAT.slat]]);
  for (let z = -36.6; z < -29.5; z += .17) sl.add(64.55, 1.35, z);
  for (let z = -24.4; z < -17.3; z += .17) sl.add(64.55, 1.35, z);
  sl.build(world);
  slab(64.4, 64.7, 2.7, 2.82, -36.8, -29.3, MAT.trim); slab(64.4, 64.7, 2.7, 2.82, -24.6, -17.1, MAT.trim);
  // monolith sign
  slab(64.1, 65.1, 0, .6, -29, -24.6, MAT.stone);
  slab(64.25, 64.95, .6, 3.8, -28.6, -25.2, MAT.stone);
  slab(64.94, 64.98, .8, 3.6, -28.35, -28.25, MAT.gWhite);
  const s = sign(logoTex(null), 2.6, 0xffffff); s.position.set(64.97, 2.3, -26.75); s.rotation.y = PI / 2; world.add(s);
  label('Gate', 'entry and exit off the main road', 66, 5, -27);
}

/* ================= BUILD: buildings ================= */
function buildBallroomShell() {
  const top = 12;
  slab(-52, 40, 0, top, -73.4, -73, MAT.facade, world, {tile: [9, 3.7]});
  slab(-52, 40, 0, top, -32.4, -32, MAT.facade, world, {tile: [9, 3.7]});
  slab(-52, -51.6, 0, top, -73, -32.4, MAT.facade, world, {tile: [9, 3.7]});
  slab(39.6, 40, 0, top, -73, -32.4, MAT.facade, world, {tile: [9, 3.7]});
  // louvre band on the road-facing side and part of the south face
  slab(40, 40.12, 8.6, 9.8, -73, -32.4, M({map: TX.louver, roughness: .7}), world, {tile: [2.2, 1.2]});
  slab(10, 40, 8.6, 9.8, -32.12, -32, M({map: TX.louver, roughness: .7}), world, {tile: [2.2, 1.2]});
  slab(40, 40.15, .2, .35, -73, -32.4, MAT.gFacade, world, {shadow: false});
  // roof
  slab(-52.3, 40.3, 11.6, 12, -73.7, -31.7, MAT.roof, roofGroup);
  [[-52.3, 40.3, -73.7, -73.4], [-52.3, 40.3, -32, -31.7], [-52.3, -52, -73.4, -32], [40, 40.3, -73.4, -32]].forEach(([a, b, c, d]) => slab(a, b, 12, 12.6, c, d, MAT.facadeLight, roofGroup));
  const rl = sign(logoTex(null), 50, 0x9a5f3c); rl.rotation.x = -PI / 2; rl.position.set(HC.x - 4, 12.03, HC.z); roofGroup.add(rl);
  // floor
  slab(HALL.x0, HALL.x1, 0, FL, HALL.z0, HALL.z1, MAT.carpet, world, {tile: [6], shadow: false});
}

function buildBallroomInterior() {
  const {x0, x1, z0, z1} = HALL, len = x1 - x0, top = FL + CH;
  // long walls: north (z0, faces +z) and south (z1, faces -z)
  const pil = kit([[new THREE.BoxGeometry(.8, CH, .4), MAT.copper]]);
  const pilLight = kit([[new THREE.BoxGeometry(.05, CH - 1, .03), MAT.gStrip]], {shadow: false});
  const orn = kit([[new THREE.OctahedronGeometry(.16, 0), MAT.gGold]], {shadow: false});
  for (const side of [1, -1]) {
    const zf = side > 0 ? z0 : z1, s = side;
    slab(x0, x1, FL, FL + 3.7, Math.min(zf, zf + s * .15), Math.max(zf, zf + s * .15), MAT.fluted, world, {tile: [1.6, 1]});
    slab(x0, x1, FL + 3.7, FL + 4.3, Math.min(zf, zf + s * .55), Math.max(zf, zf + s * .55), MAT.darkBand);
    slab(x0, x1, FL + 3.62, FL + 3.7, Math.min(zf + s * .4, zf + s * .5), Math.max(zf + s * .4, zf + s * .5), MAT.gStrip, world, {shadow: false});
    slab(x0, x1, FL + 4.3, top, Math.min(zf, zf + s * .1), Math.max(zf, zf + s * .1), MAT.panel, world, {tile: [BAY, CH - 3.7]});
    slab(x0, x1, FL, FL + .06, Math.min(zf + s * .15, zf + s * .2), Math.max(zf + s * .15, zf + s * .2), MAT.gWarm, world, {shadow: false});
    for (let i = 0; i <= 15; i++) {
      const x = Math.min(x1 - .4, Math.max(x0 + .4, x0 + i * BAY)), zc = zf + s * .2;
      if (s > 0 && [-20, 16].some(cx => Math.abs(x - cx) < 6.6)) continue;
      pil.add(x, FL + CH / 2, zc);
      pilLight.add(x - .26, FL + CH / 2, zf + s * .41); pilLight.add(x + .26, FL + CH / 2, zf + s * .41);
      orn.add(x, FL + 5.4, zf + s * .42);
    }
  }
  pil.build(world); pilLight.build(world); orn.build(world);
  // doors in the south wall (to the lobby)
  const door = kit([[new THREE.BoxGeometry(2.6, 3.3, .08), MAT.woodDark]]), handle = kit([[new THREE.BoxGeometry(.04, 1.1, .05), MAT.gold]], {shadow: false});
  for (const i of [2, 5, 9, 12]) { const x = x0 + (i + .5) * BAY; door.add(x, FL + 1.65, z1 - .2); handle.add(x - .12, FL + 1.6, z1 - .25); handle.add(x + .12, FL + 1.6, z1 - .25); }
  // end walls: feature slats above fluted wood
  for (const [xe, s] of [[x0, 1], [x1, -1]]) {
    slab(Math.min(xe, xe + s * .15), Math.max(xe, xe + s * .15), FL, FL + 3.7, z0, z1, MAT.fluted, world, {tile: [1.6, 1]});
    slab(Math.min(xe, xe + s * .12), Math.max(xe, xe + s * .12), FL + 3.7, top - .6, z0 + 6, z1 - 6, MAT.slats, world, {tile: [z1 - z0 - 12, CH - 4.3]});
    slab(Math.min(xe, xe + s * .1), Math.max(xe, xe + s * .1), FL + 3.7, top, z0, z0 + 6, MAT.panel, world, {tile: [6, CH - 3.7]});
    slab(Math.min(xe, xe + s * .1), Math.max(xe, xe + s * .1), FL + 3.7, top, z1 - 6, z1, MAT.panel, world, {tile: [6, CH - 3.7]});
    slab(Math.min(xe, xe + s * .6), Math.max(xe, xe + s * .6), FL + 3.5, FL + 3.7, z0, z1, MAT.darkBand);
    slab(Math.min(xe + s * .45, xe + s * .55), Math.max(xe + s * .45, xe + s * .55), FL + 3.44, FL + 3.5, z0, z1, MAT.gStrip, world, {shadow: false});
  }
  for (const z of [-60, -45.4]) { door.add(x1 - .2, FL + 1.65, z, PI / 2); }
  door.build(world); handle.build(world);
  // live counters on the north wall
  for (const cx of [-20, 16]) {
    slab(cx - 6, cx + 6, FL, FL + 3.7, z0 + .15, z0 + .3, MAT.marbleDark, world, {tile: [3]});
    slab(cx - 6, cx + 6, FL, FL + 1.05, z0 + 1.1, z0 + 2.1, MAT.marbleDark, world, {tile: [2]});
    slab(cx - 6, cx + 6, FL + .02, FL + .08, z0 + 2.1, z0 + 2.16, MAT.gWarm, world, {shadow: false});
    slab(cx - 6.3, cx + 6.3, FL + 3.4, FL + 3.75, z0, z0 + 2.4, MAT.black);
    slab(cx - 6, cx + 6, FL + 3.36, FL + 3.4, z0 + 1.2, z0 + 2.2, MAT.gDown, world, {shadow: false});
    slab(cx - 6, cx + 6, FL + 1.05, FL + 1.6, z0 + 2.05, z0 + 2.07, MAT.clearGlass, world, {shadow: false});
    const bowls = kit([[new THREE.SphereGeometry(.28, 14, 8, 0, PI * 2, PI / 2, PI / 2), MAT.copper]], {shadow: false});
    for (let i = 0; i < 9; i++) bowls.add(cx - 5 + i * 1.25, FL + 1.32, z0 + 1.6);
    bowls.build(world);
    label('Live counter', '', cx, FL + 4.6, z0 + 1.5, 'inside');
  }
  // ceiling: dark plane, transverse beams, perimeter bulkhead with cove light, downlights
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(len, z1 - z0), MAT.ceiling); ceil.rotation.x = PI / 2; ceil.position.set(HC.x, top, HC.z); roofGroup.add(ceil);
  const beams = kit([[new THREE.BoxGeometry(.5, .55, z1 - z0 - 4), MAT.beam]], {shadow: false});
  for (let x = x0 + 3; x < x1 - 2; x += 3.04) beams.add(x, top - .27, HC.z);
  beams.build(roofGroup);
  for (const [a, b] of [[z0, z0 + 2], [z1 - 2, z1]]) { slab(x0, x1, top - .9, top, a, b, MAT.ceiling, roofGroup, {shadow: false}); }
  slab(x0, x1, top - .94, top - .9, z0 + 1.9, z0 + 2.05, MAT.gStrip, roofGroup, {shadow: false});
  slab(x0, x1, top - .94, top - .9, z1 - 2.05, z1 - 1.9, MAT.gStrip, roofGroup, {shadow: false});
  const dl = kit([[new THREE.CylinderGeometry(.09, .09, .03, 10), MAT.gDown]], {shadow: false});
  for (let x = x0 + 4.5; x < x1 - 1; x += 3.04) for (let z = z0 + 4; z < z1 - 3; z += 3.3) dl.add(x, top - .02, z);
  for (let x = x0 + 2; x < x1; x += 2.5) { dl.add(x, top - .92, z0 + 1); dl.add(x, top - .92, z1 - 1); }
  dl.build(roofGroup);
  // light inside the hall
  for (let x = x0 + 10; x < x1; x += 22) for (const z of [z0 + 10, z1 - 10]) lamp(x, top - 1.2, z, 0xffdcb0, 65, 40);
  label('Ballroom', '40,000 sq ft · pillarless · 28 ft ceiling', HC.x, 14.5, HC.z);
}

function buildLobby() {
  const {x0, x1, z0, z1} = LOB, top = FL + 6;
  slab(x0, x1, 0, FL, z0, z1, MAT.marble, world, {tile: [2.4], shadow: false});
  slab(x0, x1, 0, 7.4, z1 - .4, z1, MAT.facade, world, {tile: [9, 3.7]});            // south facade
  slab(x0, x0 + .4, 0, 7.4, z0, z1, MAT.facade, world, {tile: [9, 3.7]});           // west end
  slab(x0 - .3, x1, 7.0, 7.4, z0, z1 + .3, MAT.roof, roofGroup);
  slab(x0 - .3, x1, 7.4, 7.8, z1, z1 + .3, MAT.facadeLight, roofGroup);
  // north side: black marble panels with brass fins (ballroom side)
  slab(x0 + .4, x1, FL, top, z0, z0 + .1, MAT.marbleDark, world, {tile: [3, 6]});
  const fins = kit([[new THREE.BoxGeometry(.1, 6, .1), MAT.gGold]], {shadow: false});
  for (let x = x0 + 1.5; x < x1; x += 2.2) fins.add(x, FL + 3, z0 + .15);
  fins.build(world);
  // south side: oak panels with chevron insets, tall windows to the lawn
  slab(x0 + .4, x1, FL, top, z1 - .5, z1 - .4, MAT.wood, world, {tile: [3, 6]});
  const wfin = kit([[new THREE.BoxGeometry(.5, 6, .14), MAT.wood]]);
  for (let x = x0 + 3; x < x1; x += 3) wfin.add(x, FL + 3, z1 - .57);
  wfin.build(world);
  const win = kit([[new THREE.BoxGeometry(4.2, 4.6, .06), MAT.gWindow]], {shadow: false});
  for (const x of [-38, -20, -2, 16]) { win.add(x, FL + 2.3, z1 + .03); win.add(x, FL + 2.3, z1 - .53); }
  win.build(world);
  // end wall + console
  slab(x0 + .4, x0 + .5, FL, top, z0, z1, MAT.marbleDark, world, {tile: [3, 6]});
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.5, .05, 10, 40), MAT.gold); ring.position.set(x0 + 1.2, FL + .55, (z0 + z1) / 2); ring.rotation.y = PI / 2; world.add(ring);
  slab(x0 + .9, x0 + 1.5, FL + 1.05, FL + 1.12, (z0 + z1) / 2 - 1.1, (z0 + z1) / 2 + 1.1, MAT.gold);
  // ceiling + ring chandeliers
  const c = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), MAT.lobbyCeil); c.rotation.x = PI / 2; c.position.set((x0 + x1) / 2, top, (z0 + z1) / 2); roofGroup.add(c);
  const rings = kit([[new THREE.TorusGeometry(1.7, .07, 8, 48).rotateX(PI / 2), MAT.gWhite]], {shadow: false});
  const rings2 = kit([[new THREE.TorusGeometry(1.25, .2, 4, 48).rotateX(PI / 2), MAT.lobbyCeil]], {shadow: false});
  for (let x = x0 + 6; x < x1; x += 9) { rings.add(x, top - .9, (z0 + z1) / 2); rings2.add(x + .3, top - .6, (z0 + z1) / 2 + .2); }
  rings.build(roofGroup); rings2.build(roofGroup);
  const dl = kit([[new THREE.CylinderGeometry(.06, .06, .03, 8), MAT.gDown]], {shadow: false});
  for (let x = x0 + 2; x < x1; x += 2.5) { dl.add(x, top - .02, z0 + 1.6); dl.add(x, top - .02, z1 - 1.6); }
  dl.build(roofGroup);
  // planters
  const vase = new THREE.LatheGeometry([[0, 0], [.22, 0], [.3, .9], [.26, 1.25], [0, 1.25]].map(([x, y]) => new THREE.Vector2(x, y)), 20);
  const pl = kit([[vase, MAT.white], [T(new THREE.IcosahedronGeometry(.55, 1), 0, 1.7, 0), M({color: 0x4f8a33, roughness: .9, flatShading: true})]]);
  for (let x = x0 + 4; x < x1; x += 8.8) { pl.add(x, FL, z0 + .9); pl.add(x + 4.4, FL, z1 - 1.3); }
  pl.build(world);
  for (let x = x0 + 8; x < x1; x += 22) lamp(x, top - 1, (z0 + z1) / 2, 0xfff0dc, 30, 22);
  label('Pre-function lobby', 'marble foyer along the hall', -9, 9, -26.5);
}

function curvedWall(cx, cz, r, a0, a1, h0, h1, thick, material, band = 0, segs = 40) {
  const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, a = a0 + (a1 - a0) * t, h = h0 + (h1 - h0) * (t * t * (3 - 2 * t)), c = Math.cos(a), s = Math.sin(a);
    const ri = r - thick / 2, ro = r + thick / 2;
    const b = band ? h - band : 0;
    pos.push(cx + ri * c, b, cz + ri * s, cx + ri * c, h, cz + ri * s, cx + ro * c, b, cz + ro * s, cx + ro * c, h, cz + ro * s);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4, b = a + 4;
    idx.push(a, b, a + 1, b, b + 1, a + 1);          // inner
    idx.push(a + 2, a + 3, b + 2, b + 2, a + 3, b + 3); // outer
    idx.push(a + 1, b + 1, a + 3, b + 1, b + 3, a + 3); // top
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true; m.material.side = THREE.DoubleSide; return m;
}

function buildEntrance() {
  const {x0, x1, z0, z1} = FOY;
  slab(x0, x1, 0, FL, z0, z1, MAT.marble, world, {tile: [2.4], shadow: false});
  slab(x0, x1, 0, 9, z0, z0 + .4, MAT.facade, world, {tile: [9, 3]});
  slab(x0, x1, 0, 9, z1 - .4, z1, MAT.facade, world, {tile: [9, 3]});
  slab(x1 - .4, x1, 0, 9, z0 + .4, -26.6, MAT.facade, world, {tile: [9, 3]});
  slab(x1 - .4, x1, 0, 9, -22.4, z1 - .4, MAT.facade, world, {tile: [9, 3]});
  slab(x1 - .4, x1, 5.2, 9, -26.6, -22.4, MAT.facade, world, {tile: [9, 3]});
  slab(x0, x1 + .3, 8.6, 9, z0 - .2, z1 + .2, MAT.roof, roofGroup);
  // sign volume with fluted base
  slab(x1, x1 + .8, 0, 8.2, z0 + .4, -27.2, MAT.facade, world, {tile: [3, 3]});
  slab(x1 + .8, x1 + .88, .4, 2.3, z0 + .4, -27.2, MAT.fluted, world, {tile: [1.6, 1]});
  slab(x1 + .8, x1 + .86, 2.3, 2.38, z0 + .4, -27.2, MAT.gStrip, world, {shadow: false});
  const sg = sign(logoTex('#ffffff'), 3.6); sg.position.set(x1 + .82, 4.2, -29.8); sg.rotation.y = PI / 2; world.add(sg);
  // door
  slab(x1 - .25, x1 - .15, FL, 5.2, -26.6, -22.4, MAT.glass);
  slab(x1 - .3, x1 - .1, FL, 5.2, -24.55, -24.45, MAT.copper);
  // canopy with rounded front
  const rounded = (P, w, d, r, i) => { const xs = i > 0 ? -.5 : -1; P.moveTo(xs, i); P.lineTo(w - r, i); P.quadraticCurveTo(w - i, i, w - i, r); P.lineTo(w - i, d - r); P.quadraticCurveTo(w - i, d - i, w - r, d - i); P.lineTo(xs, d - i); P.lineTo(xs, i); return P; };
  const w = 6.2, d = 11, sh = rounded(new THREE.Shape(), w, d, 2.2, 0);
  const ring = rounded(new THREE.Shape(), w, d, 2.2, -.04); ring.holes.push(rounded(new THREE.Path(), w, d, 2.2, .12));
  const cg = new THREE.ExtrudeGeometry(sh, {depth: .55, bevelEnabled: false, curveSegments: 12}); cg.rotateX(PI / 2);
  const canopy = new THREE.Mesh(cg, [MAT.copper, MAT.trim]); canopy.position.set(x1, 6.1, -30.5); canopy.castShadow = canopy.receiveShadow = true; world.add(canopy);
  const edge = new THREE.Mesh(new THREE.ExtrudeGeometry(ring, {depth: .08, bevelEnabled: false, curveSegments: 12}).rotateX(PI / 2), MAT.gStrip); edge.position.set(x1, 5.6, -30.5); world.add(edge);
  const ch = new THREE.Mesh(new THREE.CylinderGeometry(1.1, .9, .7, 24, 1, true), MAT.gWhite); ch.position.set(x1 + 2.6, 5.1, -25); world.add(ch);
  // steps
  for (let i = 0; i < 4; i++) slab(x1, x1 + 2.4 - i * .6, 0, .15 * (i + 1), -27.4, -21.6, MAT.stone, world, {shadow: false});
  // curved feature wall with the "A" and water wall
  const cw = curvedWall(26.8, -24.1, 19, .19, 1.55, 7.6, 2.6, .5, MAT.facade.clone()); world.add(cw);
  const cwTop = curvedWall(26.8, -24.1, 19, .19, 1.55, 7.64, 2.64, .54, MAT.gStrip, .1); cwTop.castShadow = false; world.add(cwTop);
  const fl = curvedWall(26.8, -24.1, 19.27, .19, 1.55, 1.6, 1.6, .06, MAT.fluted); world.add(fl);
  const a = .78, ax = 26.8 + 19.4 * Math.cos(a), az = -24.1 + 19.4 * Math.sin(a);
  const A = sign(logoTex('#ffffff', [.375, 0, .565, .82]), 1.7); A.position.set(ax, 4.2, az); A.rotation.y = PI / 2 - a; world.add(A);
  const wa = 1.0, wx = 26.8 + 19.6 * Math.cos(wa), wz = -24.1 + 19.6 * Math.sin(wa);
  const water = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, .12), glow(0x6fa8bf, .25, 1.4, {color: 0x2c4855, roughness: .05, metalness: .3})); water.position.set(wx, 1.4, wz); water.rotation.y = PI / 2 - wa; world.add(water);
  const pool = new THREE.Mesh(new THREE.BoxGeometry(5, .4, 1.6), MAT.stone); pool.position.set(wx + .7 * Math.cos(wa), .2, wz + .7 * Math.sin(wa)); pool.rotation.y = PI / 2 - wa; world.add(pool);
  const rocks = kit([[new THREE.IcosahedronGeometry(1, 0), MAT.rock]]);
  rocks.add(wx + 1.1 * Math.cos(wa) - .8, .3, wz + 1.1 * Math.sin(wa) + .5, .4, .7, .9); rocks.add(wx + 1.2 * Math.cos(wa) + .9, .3, wz + 1.2 * Math.sin(wa) - .6, 1.2, .55, .7);
  rocks.build(world);
  // forecourt planter
  const planter = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.5, .5, 32), MAT.wood); planter.position.set(56.5, .25, -24.5); planter.castShadow = true; world.add(planter);
  const pg = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.25, .1, 32), MAT.hedge); pg.position.set(56.5, .52, -24.5); world.add(pg);
  label('Main entrance', 'porch, canopy and lobby', 48, 8.5, -24);
}

function buildAncillary() {
  // service annex on the road side
  slab(40, 45.6, 0, 4.6, -72, -50, MAT.facade, world, {tile: [6, 2.3]});
  slab(40, 45.9, 4.6, 4.9, -72.3, -49.7, MAT.roof, roofGroup);
  slab(45.6, 48.6, 3.2, 3.45, -70, -52, MAT.facadeLight);
  slab(45.6, 48.6, 3.15, 3.2, -69.5, -52.5, MAT.gDown, world, {shadow: false});
  for (const z of [-66, -61, -56]) slab(45.6, 45.7, 0, 2.8, z - 1, z + 1, MAT.glass);
  label('Service entry', 'position to confirm', 44, 6.5, -61);
  // kitchen block and link
  slab(-78, -59, 0, 5.2, -57, -24, MAT.facadeLight, world, {tile: [6, 2.6]});
  slab(-78.2, -58.8, 5.2, 5.5, -57.2, -23.8, MAT.roof, roofGroup);
  slab(-59, -52, 0, 4, -50, -44, MAT.facadeLight);
  label('Kitchen', 'position to confirm', -68.5, 7.5, -40);
  // utility (cross plan) + water tank
  slab(-81, -66, 0, 6.5, -71, -65, MAT.facadeLight); slab(-76.5, -70.5, 0, 6.5, -76, -60, MAT.facadeLight);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 4, 32), MAT.facadeLight); tank.position.set(-63.6, 2, -16.4); tank.castShadow = true; world.add(tank);
  // toilet block beside the lawn
  slab(-46, -40.5, 0, 3.6, -18, -4, MAT.facadeLight, world, {tile: [6, 2]});
  slab(-46.2, -40.3, 3.6, 3.85, -18.2, -3.8, MAT.roof, roofGroup);
  for (const z of [-15, -11, -7]) slab(-40.5, -40.4, 0, 2.5, z - .6, z + .6, MAT.woodDark);
  label('Toilets', 'luxury block, position to confirm', -43, 5.2, -11);
}

/* ================= BUILD: lawn, landscape, cars, people ================= */

function buildLandscape() {
  const {x0, x1, z0, z1} = LAWN;
  ground(x0 - 2, x1 + 2, z0 - 1, z1 + 2, .07, MAT.soil);
  ground(x0, x1, z0, z1, .1, MAT.lawn, 8);
  // hedges around the lawn, with openings to the lobby and forecourt
  const hedge = (a, b, c, d, h = 1) => slab(a, b, 0, h, c, d, MAT.hedge, world, {tile: [2]});
  hedge(x0 - 2, x0 - 1, z0, z1 + 2); hedge(x0 - 2, x1 + 2, z1 + 1, z1 + 2); hedge(x1 + 1, x1 + 2, z0 + 10, z1 + 2);
  // string lights over the lawn (catenaries between poles)
  const poles = kit([[T(new THREE.CylinderGeometry(.08, .1, 6, 8), 0, 3, 0), MAT.trim]]);
  const bulbs = kit([[new THREE.SphereGeometry(.07, 8, 6), MAT.gBulb]], {shadow: false});
  const strands = [];
  for (let i = 0; i < 7; i++) {
    const x = x0 + 3 + i * (x1 - x0 - 6) / 6; poles.add(x, 0, z0 + .5); poles.add(x, 0, z1 - .5);
    strands.push([[x, 6, z0 + .5], [x, 6, z1 - .5]]);
    if (i < 6) { const xn = x0 + 3 + (i + 1) * (x1 - x0 - 6) / 6; strands.push([[x, 6, z0 + .5], [xn, 6, z1 - .5]]); }
  }
  for (const [a, b] of strands) {
    const A = new V3(...a), B = new V3(...b), n = Math.ceil(A.distanceTo(B) / 1.1);
    for (let k = 0; k <= n; k++) { const t = k / n, p = A.clone().lerp(B, t); p.y -= Math.sin(PI * t) * 1.4; bulbs.add(p.x, p.y, p.z); }
  }
  poles.build(world); bulbs.build(world);
  label('Lawn', '30,000 sq ft · open to the lobby', LC.x, 3.2, LC.z + 6);

  // trees: palms inside the compound, broadleaf all around
  const trunks = kit([[G.palmTrunk, MAT.bark]]), crowns = kit([[G.palmLeaf, MAT.leaf], [G.palmDates, MAT.dates]]);
  const addPalm = (x, z, h = rr(6.5, 10.5)) => { trunks.add(x, 0, z, 0, 1, h); crowns.add(x, h, z, R() * 6, rr(.9, 1.15)); };
  for (let x = x0 + 2; x < x1; x += 7.5) addPalm(x + rr(-1, 1), z0 + .8);
  for (let z = z0 + 12; z < z1; z += 7) addPalm(x1 + 1.5, z);
  for (let z = -76; z < 30; z += 9) if (z < -38 || z > -16) addPalm(62.8, z + rr(-1, 1), rr(7, 11));
  [[30, 10], [36, 2], [44, 14], [52, 22], [48, -6], [60, -10], [27, -15], [-50, 28], [-60, 20], [-70, 5], [-48, -76], [10, -77], [30, -77]].forEach(([x, z]) => addPalm(x, z));
  addPalm(56.5, -24.5, 5.5);
  trunks.build(world); crowns.build(world);

  const tTrunk = kit([[G.trunk, MAT.bark]]), tCrown = kit([[G.crown, MAT.crown, true]]);
  const greens = ['#3f6b2a', '#4d7d32', '#5c8a3a', '#355e24', '#6b9442', '#476f2c'], blooms = ['#a8352b', '#c4503a', '#d1a92c', '#b9473f'];
  const tree = (x, z, s = rr(.8, 1.4), bloom = .1) => { const th = 2.2 * s, cr = 2.6 * s; tTrunk.add(x, 0, z, 0, s, th); tCrown.add(x, th + cr * .55, z, R() * 6, cr, cr * .82, R() < bloom ? pick(blooms) : pick(greens)); };
  const inSite = (x, z) => (x > -88 && x < 67 && z > -84 && z < 36) || (x > -57 && x < 67 && z > 32 && z < 97) || (x > 62 && x < 93);
  for (let i = 0; i < (mobile ? 380 : 620); i++) {
    const x = rr(-330, 330), z = rr(-330, 330);
    if (inSite(x, z)) continue;
    tree(x, z, rr(.9, 1.6), .04);
  }
  for (let z = -300; z < 300; z += 11) { tree(95 + rr(0, 3), z + rr(-2, 2), rr(.9, 1.3), .05); }
  for (let x = -54; x < 60; x += 7) tree(x + rr(-1, 1), 34 + rr(-.5, .5), rr(.8, 1.1), .2);
  for (let x = -54; x < 60; x += 9) tree(x, 97, rr(.9, 1.3), .1);
  for (let z = 36; z < 96; z += 8) tree(-57, z, rr(.9, 1.2), .1);
  for (let z = -78; z < 30; z += 6) { tree(-82 + rr(0, 1), z, rr(.7, 1), .25); }
  for (let x = -80; x < 60; x += 6) tree(x, -78 + rr(0, 1), rr(.7, 1), .25);
  [[x0 - 1.5, z1 + 1.5], [x0 - 1.5, z0 + 2], [x1 + 1.5, z1 + 1.5], [26, 31], [40, 31], [58, 31], [60, 6], [50, -40], [52, -46]].forEach(([x, z]) => tree(x, z, rr(.6, .9), .6));
  tTrunk.build(world); tCrown.build(world);

  const shrubs = kit([[G.shrub, MAT.crown, true]]);
  const sc = ['#3c6d2b', '#5a8f3a', '#a8352b', '#d1a92c', '#e8e2d8', '#7a9a3a', '#c4503a'];
  for (let i = 0; i < 70; i++) { const t = R(); shrubs.add(x0 - 1.5 + (x1 - x0 + 3) * t, 0, z0 - .2 + rr(-.3, .3), R() * 6, rr(.5, .9), rr(.5, .8), pick(sc)); }
  for (let i = 0; i < 40; i++) shrubs.add(rr(x1 + .8, x1 + 2.2), 0, rr(z0 + 10, z1), R() * 6, rr(.5, .8), rr(.5, .8), pick(sc));
  for (let i = 0; i < 26; i++) { const a = rr(.25, 1.5); shrubs.add(26.8 + 20.4 * Math.cos(a), 0, -24.1 + 20.4 * Math.sin(a), R() * 6, rr(.5, .8), rr(.5, .7), pick(sc)); }
  for (let i = 0; i < 18; i++) shrubs.add(rr(46, 51), 0, rr(-31.5, -30.8), R() * 6, rr(.45, .6), .6, pick(['#3c6d2b', '#5a8f3a']));
  for (let z = -78; z < 30; z += 2.2) if (z < -38 || z > -16) shrubs.add(63.6, 0, z, R() * 6, .6, .55, pick(sc));
  for (let i = 0; i < 10; i++) { const a = i / 10 * PI * 2; shrubs.add(56.5 + Math.cos(a) * 1.4, .5, -24.5 + Math.sin(a) * 1.4, a, .55, .5, pick(['#3c6d2b', '#5a8f3a', '#7a9a3a'])); }
  shrubs.build(world);
}

let roadCars;
/* detailed models, loaded after the site is on screen; heavy ones skipped on phones */
const HERO_CARS = [
  {file: 'pontiac-gto', len: 5.2, at: [59.5, -57.8, 0], credit: '1965 Pontiac GTO by Ddiaz Design · CC BY-NC-SA 4.0'},
  {file: 'koenigsegg', len: 5.0, at: [57.5, -38.5, .35], credit: '2025 Koenigsegg Gemera by Ddiaz Design · CC BY-NC-SA 4.0'},
  {file: 'zis-101a', len: 5.75, at: [40, 8, .8], credit: 'ZIS-101A Sport (1938) by Comrade1280 · CC BY 4.0'},
  {file: 'range-rover', len: 4.9, at: [33.2, 27.5, PI / 2], credit: '2016 Mansory Range Rover Sport SVR by Ddiaz Design · CC BY-NC-SA 4.0'},
  {file: 'lamborghini', len: 4.95, at: [51, -1, 1.2], heavy: true, credit: 'Lamborghini Aventador SVJ Roadster by VTDAT23 · CC BY 4.0'},
  {file: 'pontiac-g8', len: 5.0, at: [46.2, 27.5, PI / 2], heavy: true, credit: 'Pontiac G8 GXP (2009) by geyges · Sketchfab Standard'},
  {file: 'ferrari', len: 4.7, at: [52, -17, 2.4], heavy: true, credit: 'Ferrari Daytona SP3 by vecarz · CC BY-NC-SA 4.0'}
];
const HERO_TREES = [];
for (let x = -33; x <= -12; x += 7) HERO_TREES.push([x, 28.6]);
for (let z = -12; z <= 22; z += 8.5) HERO_TREES.push([-39.6, z]);
[[60.5, 4], [60.5, 13], [60.5, 22], [27, 30.5], [58.5, -44.5], [52, -48]].forEach(p => HERO_TREES.push(p));
const nearHero = (x, z) => HERO_CARS.some(c => Math.hypot(c.at[0] - x, c.at[1] - z) < 2.6);
const mixers = [];
/* the same files stored as assets of the Claude artifact, where .glb is not served as a page file */
const BLOB = {'tree': 'aaecdb12c679277d3be7eff92d788094', 'pontiac-gto': '29d58215172c04c73b846cfe5b21f32d', 'koenigsegg': '8c2c13fe77d6e77c456b6d2f045aa0fb', 'zis-101a': '7ede719143c65dbcfc2bb3ce926522b6',
  'range-rover': 'f61211662c2f57021766dd3bbd499217', 'lamborghini': '199aa4943b3a64799bc5d9261b0360d6', 'pontiac-g8': '14160b75d2e8739c44100f0ac6b8dc4a', 'ferrari': '389b68a7bb23fa9897a8ab8e411b31ca'};
async function loadModel(loader, name, path) {
  try { return await loader.loadAsync(path); }
  catch (e) { if (!BLOB[name]) throw e; return loader.loadAsync('/_blob/' + BLOB[name]); }
}
async function loadModels() {
  const pill = $('#mload'), loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const cars = HERO_CARS.filter(c => !mobile || !c.heavy), total = cars.length + 1; let done = 0;
  const show = () => { pill.textContent = `Loading cars and trees ${done}/${total}`; pill.hidden = done >= total; };
  const credit = t => { const c = $('#credits'); c.hidden = false; const li = document.createElement('li'); li.textContent = t; c.querySelector('ul').appendChild(li); };
  const tidy = root => root.traverse(o => {
    if (!o.isMesh) return; o.castShadow = o.receiveShadow = true;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { if (m.transmission > 0) { m.transmission = 0; m.transparent = true; m.opacity = Math.min(m.opacity, .35); m.depthWrite = false; } });
  });
  const fit = (root, size, byHeight) => {
    root.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(root), sz = b.getSize(new V3()), c = b.getCenter(new V3());
    root.position.set(-c.x, -b.min.y, -c.z);
    const inner = new THREE.Group(); inner.add(root);
    inner.scale.setScalar(size / (byHeight ? sz.y : Math.max(sz.x, sz.z)));
    if (!byHeight && sz.z > sz.x) inner.rotation.y = PI / 2;
    const outer = new THREE.Group(); outer.add(inner); return outer;
  };
  show();
  try {
    const g = await loadModel(loader, 'tree', 'models/tree.glb'); tidy(g.scene);
    HERO_TREES.forEach(([x, z], i) => {
      const t = fit(SkeletonUtils.clone(g.scene), rr(7, 10), true); t.position.set(x, 0, z); t.rotation.y = R() * 6; world.add(t);
      if (g.animations.length) { const mx = new THREE.AnimationMixer(t); const a = mx.clipAction(g.animations[0]); a.time = R() * 3; a.timeScale = rr(.7, 1.1); a.play(); mixers.push(mx); }
    });
    credit('Tree Animate by RandyGF · CC BY 4.0');
  } catch (e) { console.warn('tree model', e); }
  done++; show();
  for (const c of cars) {
    try {
      const g = await loadModel(loader, c.file, `models/cars/${c.file}.glb`); tidy(g.scene);
      const car = fit(g.scene, c.len); car.position.set(c.at[0], 0, c.at[1]); car.rotation.y = c.at[2]; world.add(car); credit(c.credit);
    } catch (e) { console.warn('car model', c.file, e); }
    done++; show();
  }
}
function buildCars() {
  const cols = ['#f2f2f0', '#1d1f22', '#8e9399', '#b3261e', '#f2f2f0', '#2b4a7a', '#d9d4c8', '#5a5f66'];
  const parked = kit([[G.carBody, MAT.paint, true], [G.carParts, [MAT.carGlass, MAT.tyre]]]);
  for (let z = -74.7; z < -42; z += 2.6) if (R() < .45 && !nearHero(59.5, z + 1.3)) parked.add(59.5, 0, z + 1.3, 0, 1, 1, pick(cols));
  for (let x = 29.3; x < 61; x += 2.6) if (R() < .4 && !nearHero(x + 1.3, 27.5)) parked.add(x + 1.3, 0, 27.5, PI / 2, 1, 1, pick(cols));
  for (let gx = -42; gx < 56; gx += 16) for (let gz = 42; gz < 92; gz += 14) for (let k = 0; k < 4; k++) if (R() < .22) parked.add(gx + k * 2.6 + 1.3, 0, gz, PI / 2 + .55, 1, 1, pick(cols));
  parked.build(world);
  const n = 14, body = new THREE.InstancedMesh(G.carBody, MAT.paint, n), parts = new THREE.InstancedMesh(G.carParts, [MAT.carGlass, MAT.tyre], n);
  body.frustumCulled = parts.frustumCulled = false; body.castShadow = parts.castShadow = true;
  roadCars = {body, parts, cars: Array.from({length: n}, (_, i) => ({lane: [68.9, 73.9, 80.1, 85.2][i % 4], z: rr(-380, 380), v: rr(9, 16) * (i % 4 < 2 ? -1 : 1)}))};
  roadCars.cars.forEach((c, i) => body.setColorAt(i, _c.set(pick(cols))));
  body.instanceColor.needsUpdate = true;
  world.add(body, parts);
}
function moveCars(dt) {
  if (!roadCars) return;
  roadCars.cars.forEach((c, i) => {
    c.z += c.v * dt; if (c.z > 400) c.z = -400; if (c.z < -400) c.z = 400;
    _o.position.set(c.lane, 0, c.z); _o.rotation.set(0, c.v > 0 ? -PI / 2 : PI / 2, 0); _o.scale.set(1, 1, 1); _o.updateMatrix();
    roadCars.body.setMatrixAt(i, _o.matrix); roadCars.parts.setMatrixAt(i, _o.matrix);
  });
  roadCars.body.instanceMatrix.needsUpdate = roadCars.parts.instanceMatrix.needsUpdate = true;
}

const PEOPLE_COLS = ['#2d2a33', '#7a2832', '#e9e2d4', '#3b4f6b', '#b88a3e', '#5a3f63', '#1f1f22', '#c95b3c', '#8c8f74', '#d8c2a0'];
function people(k, pts) { pts.forEach(([x, y, z]) => k.add(x, y, z, R() * 6, rr(.95, 1.05), rr(.92, 1.06), pick(PEOPLE_COLS))); }
function buildPeople() {
  const k = kit([[G.person, MAT.person, true]]);
  const pts = [];
  for (let i = 0; i < 12; i++) pts.push([rr(-46, 16), FL, rr(-30.5, -22.5)]);
  for (let i = 0; i < 7; i++) pts.push([rr(48, 60), 0, rr(-34, -14)]);
  pts.push([64, 0, -30], [64, 0, -22]);
  people(k, pts); k.build(world);
}

/* ================= LAYOUTS ================= */
function chairKit() { return kit([[G.chairFrame, MAT.gold], [G.chairPad, MAT.chairPad]]); }
function tableKit() { return kit([[G.tableCloth, MAT.cloth], [G.vase, MAT.gold], [G.flowers, MAT.crown, true]]); }
function sofaKit() { return kit([[G.sofa, MAT.sofa], [G.sofaLegs, MAT.copper]]); }
function roundTables(tk, ck, cx, cz, n = 10) {
  tk.add(cx, 0, cz, 0, 1, 1, pick(['#e7a3a8', '#f3e3c3', '#d9b04f', '#f6f0e4', '#c46a7a']));
  for (let k = 0; k < n; k++) { const a = k / n * PI * 2; ck.add(cx + 1.35 * Math.cos(a), 0, cz + 1.35 * Math.sin(a), PI / 2 - a); }
}
function buffetLine(bk, dk, x0, x1, z, rot = 0) { for (let x = x0; x <= x1 - 3; x += 3.1) { bk.add(x + 1.5, 0, z, rot); dk.add(x + 1.5, 0, z, rot); } }

function stageSet(group, s, led, lift) {
  const y = lift ?? 0, deck = slab(s.x0, s.x1, y, y + s.h, s.z0, s.z1, MAT.black, group);
  slab(s.x1, s.x1 + .04, y + .05, y + .1, s.z0, s.z1, MAT.gGold, group, {shadow: false});
  for (const zz of [s.z0 + 1, s.z1 - 1]) for (let i = 0; i < 3; i++) slab(s.x1, s.x1 + 1.2 - i * .4, y, y + s.h * (i + 1) / 4, zz - 1, zz + 1, MAT.black, group, {shadow: false});
  const lw = led.w, lh = led.h, ly = y + s.h + led.y + lh / 2;
  slab(s.x0 + .1, s.x0 + .4, y + s.h, ly + lh / 2 + .2, (s.z0 + s.z1) / 2 - lw / 2 - .2, (s.z0 + s.z1) / 2 + lw / 2 + .2, MAT.black, group);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(lw, lh), MAT.led); screen.position.set(s.x0 + .42, ly, (s.z0 + s.z1) / 2); screen.rotation.y = PI / 2; group.add(screen);
  return deck;
}

function buildBall(kind) {
  clearGroup(ballGroup); dropLabels('ball');
  const g = ballGroup, y = FL;
  let text = 'Empty hall · 40,000 sq ft';
  if (kind === 'empty') return text;
  stageSet(g, STAGE, {w: 16, h: 5, y: .8}, y);
  // side screens on truss towers + front truss with lights
  for (const zz of [STAGE.z0 - 1.6, STAGE.z1 + 1.6]) {
    slab(-46.4, -46, y, y + 7.4, zz - 2, zz - 1.7, MAT.steel, g); slab(-46.4, -46, y, y + 7.4, zz + 1.7, zz + 2, MAT.steel, g);
    const sc = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 5.6), MAT.led); sc.position.set(-45.9, y + 4.1, zz); sc.rotation.y = PI / 2; g.add(sc);
  }
  slab(-43.6, -43.2, y + 7.4, y + 7.8, STAGE.z0 - 2, STAGE.z1 + 2, MAT.steel, g, {shadow: false});
  const heads = kit([[new THREE.CylinderGeometry(.14, .2, .35, 10), MAT.gWhite]], {shadow: false});
  for (let z = STAGE.z0; z <= STAGE.z1; z += 2) heads.add(-43.4, y + 7.2, z);
  heads.build(g);
  const ck = chairKit(), tk = tableKit(), sk = sofaKit(), lt = kit([[G.lowTable, MAT.wood]]);
  const bk = kit([[G.counter, MAT.black], [G.counterTop, MAT.white]]), dk = kit([[G.dish, MAT.steel]], {shadow: false});
  const pk = kit([[G.person, MAT.person, true]]);
  if (kind === 'theatre') {
    const blocks = [18, 24, 18], pitch = .56, aisle = 2;
    let z = HC.z - (60 * pitch + 2 * aisle) / 2; const zs = [];
    blocks.forEach(n => { for (let i = 0; i < n; i++) zs.push(z + pitch * (i + .5)); z += n * pitch + aisle; });
    for (let r = 0; r < 25; r++) zs.forEach(zz => ck.add(-39.4 + r, y, zz, PI / 2));
    slab(-11, -6.5, y, y + .4, HC.z - 3, HC.z + 3, MAT.black, g);
    slab(-10, -7.6, y + .4, y + 1.3, HC.z - 2.2, HC.z + 2.2, MAT.trim, g);
    label('FOH / operator desk', '', -8.5, y + 2.8, HC.z, 'inside', '', 'ball');
    for (let i = 0; i < 4; i++) bk.add(34.5, y, HC.z - 9 + i * 6, PI / 2);
    people(pk, [[33, y, HC.z - 9], [33, y, HC.z - 3], [33, y, HC.z + 3], [-8.6, y + .4, HC.z + .5]]);
    text = `${(25 * 60).toLocaleString('en-IN')} seats · theatre style`;
  } else if (kind === 'round') {
    for (let c = 0; c < 10; c++) for (let r = 0; r < 9; r++) roundTables(tk, ck, -33 + c * 4.5, HC.z + (r - 4) * 4.25);
    slab(-42.4, -36.2, y, y + .03, HC.z - 8, HC.z + 8, MAT.marble, g, {tile: [2], shadow: false});
    for (let i = 0; i < 5; i++) buffetLine(bk, dk, 14, 35, HC.z - 14 + i * 7);
    people(pk, Array.from({length: 14}, () => [rr(14, 35), y, HC.z - 15 + Math.floor(R() * 5) * 7 + 1.2]));
    text = `${(90 * 10).toLocaleString('en-IN')} seats · 90 tables of 10`;
  } else if (kind === 'reception') {
    const sofa = new THREE.Mesh(G.sofa, MAT.sofa); sofa.position.set(-46.5, y + STAGE.h, HC.z); sofa.rotation.y = PI / 2; g.add(sofa);
    let n = 0;
    for (let r = 0; r < 20; r++) for (const base of [HC.z - 2 - 16.2, HC.z + 2]) for (let i = 0; i < 6; i++) {
      const x = -36 + r * 3, z = base + 1.35 + i * 2.7; sk.add(x, y, z, PI / 2); lt.add(x - 1.15, y, z); n++;
    }
    for (let i = 0; i < 3; i++) buffetLine(bk, dk, 26, 37, HC.z - 10 + i * 10);
    people(pk, Array.from({length: 40}, () => [rr(-38, 36), y, HC.z + rr(-1.6, 1.6)]));
    text = `1,800 guests · ${n * 3} lounge seats + standing`;
  }
  [ck, tk, sk, lt, bk, dk, pk].forEach(k => k.build(g));
  label('Stage', '8 × 24 m (26 × 79 ft) with LED wall', -47, y + 8.2, HC.z, 'inside', '', 'ball');
  return text;
}

function buildLawnLayout(kind) {
  clearGroup(lawnGroup);
  const g = lawnGroup;
  let text = 'Open lawn · 30,000 sq ft';
  if (kind === 'empty') return text;
  const ck = chairKit(), tk = tableKit(), sk = sofaKit(), lt = kit([[G.lowTable, MAT.wood]]);
  const bk = kit([[G.counter, MAT.black], [G.counterTop, MAT.white]]), dk = kit([[G.dish, MAT.steel]], {shadow: false});
  const ct = kit([[G.cocktail, MAT.cloth]]), um = kit([[G.umbrella, MAT.cloth], [G.pole, MAT.trim]]), pk = kit([[G.person, MAT.person, true]]);
  if (kind !== 'lounge') stageSet(g, LSTAGE, {w: 10, h: 3.4, y: .6}, .1);
  if (kind === 'theatre') {
    const zs = []; let z = LC.z - (28 * .56 + 2) / 2;
    for (let b = 0; b < 2; b++) { for (let i = 0; i < 14; i++) zs.push(z + .56 * (i + .5)); z += 14 * .56 + 2; }
    for (let r = 0; r < 25; r++) zs.forEach(zz => ck.add(-26 + r, .1, zz, PI / 2));
    text = '700 seats · theatre style';
  } else if (kind === 'round') {
    for (let c = 0; c < 8; c++) for (let r = 0; r < 5; r++) roundTables(tk, ck, -23.5 + c * 5.5, LC.z + (r - 2) * 7);
    buffetLine(bk, dk, -20, 16, LAWN.z0 + 2.2);
    people(pk, Array.from({length: 12}, () => [rr(-20, 16), .1, LAWN.z0 + 3.4]));
    text = '400 seats · 40 tables of 10';
  } else if (kind === 'reception') {
    for (let c = 0; c < 10; c++) for (let r = 0; r < 7; r++) ct.add(-24 + c * 4.3 + rr(-.6, .6), .1, LC.z - 13 + r * 4.4 + rr(-.6, .6));
    for (let i = 0; i < 12; i++) { const x = -22 + i * 3.4; sk.add(x, .1, LAWN.z1 - 1.6, 0); }
    buffetLine(bk, dk, -20, 16, LAWN.z0 + 2.2);
    people(pk, Array.from({length: 70}, () => [rr(-26, 19), .1, rr(LC.z - 15, LC.z + 16)]));
    text = '800 guests · cocktail and buffet';
  } else if (kind === 'lounge') {
    for (let i = 0; i < 12; i++) {
      const cx = -26 + (i % 4) * 13, cz = LC.z - 12 + Math.floor(i / 4) * 12;
      sk.add(cx, .1, cz - 1.3, PI); sk.add(cx, .1, cz + 1.3, 0); lt.add(cx, .1, cz); um.add(cx + 2.4, .1, cz);
    }
    buffetLine(bk, dk, -12, 4, LAWN.z0 + 2.2);
    people(pk, Array.from({length: 22}, () => [rr(-28, 16), .1, rr(LC.z - 14, LC.z + 14)]));
    text = 'Coffee lounge · 72 lounge seats';
  }
  [ck, tk, sk, lt, bk, dk, ct, um, pk].forEach(k => k.build(g));
  return text;
}

/* ================= dimensions ================= */
function buildDims() {
  const m = new THREE.LineBasicMaterial({color: 0xe6c27f, depthTest: false, transparent: true});
  const line = (a, b) => { const g = new THREE.BufferGeometry().setFromPoints([new V3(...a), new V3(...b)]); const l = new THREE.Line(g, m); l.renderOrder = 10; dimGroup.add(l); };
  const dim = (a, b, txt, tick = 'z') => {
    line(a, b);
    const t = (p, d) => line(tick === 'z' ? [p[0], p[1], p[2] - d] : [p[0] - d, p[1], p[2]], tick === 'z' ? [p[0], p[1], p[2] + d] : [p[0] + d, p[1], p[2]]);
    t(a, 1.2); t(b, 1.2);
    label(txt, '', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 1, (a[2] + b[2]) / 2, 'dim', 'dim');
  };
  dim([HALL.x0, 13, -76], [HALL.x1, 13, -76], 'Ballroom ≈ 299 ft (91 m) inside');
  dim([-55, 13, HALL.z0], [-55, 13, HALL.z1], '≈ 133 ft (41 m)', 'x');
  line([HALL.x1 - 1, FL, HALL.z1 - 1], [HALL.x1 - 1, FL + CH, HALL.z1 - 1]);
  label('28 ft ceiling', '', HALL.x1 - 1, FL + CH / 2, HALL.z1 - 1, 'dim', 'dim');
  dim([LAWN.x0, 1.5, LAWN.z1 + 3.5], [LAWN.x1, 1.5, LAWN.z1 + 3.5], 'Lawn ≈ 190 ft (58 m)');
  dim([LAWN.x0 - 4, 1.5, LAWN.z0], [LAWN.x0 - 4, 1.5, LAWN.z1], '≈ 154 ft (47 m)', 'x');
  dim([LOB.x0, 8, LOB.z1 + 1.5], [LOB.x1, 8, LOB.z1 + 1.5], 'Lobby ≈ 269 × 36 ft');
  dimGroup.visible = false;
}

/* ================= views, controls, interaction ================= */
const VIEWS = {
  aerial: {name: 'Aerial', p: [118, 72, 78], t: [-6, 0, -22]},
  site: {name: 'Site plan', p: [0, 250, 9], t: [0, 0, 8.9]},
  cutaway: {name: 'Cutaway', p: [52, 74, 22], t: [-10, 0, -50]},
  road: {name: 'From the road', p: [91, 2.4, -27], t: [40, 6, -27]},
  gate: {name: 'Gate', p: [80, 1.7, -10], t: [50, 4, -30]},
  porch: {name: 'Entrance porch', p: [63, 1.7, -11], t: [44, 4.5, -25], eye: true},
  forecourt: {name: 'Forecourt', p: [78, 27, 13], t: [40, 0, -24]},
  lobby: {name: 'Lobby', p: [29, FL + 1.7, -26.5], t: [-20, FL + 2.6, -26.5], eye: true},
  ballroom: {name: 'Ballroom · centre aisle', p: [37.5, FL + 2.2, HC.z], t: [-50, FL + 3.4, HC.z], eye: true},
  stage: {name: 'From the stage', p: [-46.8, FL + 3.4, HC.z], t: [30, FL + 1, HC.z], eye: true},
  corner: {name: 'Ballroom · corner', p: [36, FL + 1.8, -35], t: [-25, FL + 3.4, -66], eye: true},
  counter: {name: 'Live counter', p: [-8, FL + 1.7, -62.5], t: [-19, FL + 2.6, -72], eye: true},
  lawn: {name: 'Lawn', p: [-52, 26, 46], t: [-6, 0, 2]},
  lawnEye: {name: 'Lawn · eye level', p: [17, 1.7, 24], t: [-20, 2, -6], eye: true},
  parking: {name: 'Parking', p: [50, 34, 122], t: [4, 0, 62]}
};
const VIEW_ORDER = ['aerial', 'site', 'cutaway', 'road', 'gate', 'porch', 'forecourt', 'lobby', 'ballroom', 'stage', 'corner', 'counter', 'lawn', 'lawnEye', 'parking'];
const PHOTOS = [
  ['aerial.jpg', 'Aerial', 'aerial'], ['site-plan.jpg', 'Site plan', 'site'], ['road-front.jpg', 'From the road', 'road'], ['gate.jpg', 'Gate', 'gate'],
  ['porch-1.jpg', 'Entrance porch', 'porch'], ['porch-2.jpg', 'Feature wall', 'porch'], ['forecourt.jpg', 'Forecourt', 'forecourt'],
  ['lobby-1.jpg', 'Lobby', 'lobby'], ['lobby-2.jpg', 'Lobby, hall side', 'lobby'], ['ballroom-aisle.jpg', 'Ballroom aisle', 'ballroom'],
  ['ballroom-lounge.jpg', 'Ballroom lounge', 'corner'], ['ballroom-counter.jpg', 'Live counter', 'counter'], ['lawn-1.jpg', 'Lawn', 'lawn'], ['lawn-2.jpg', 'Lawn close', 'lawnEye']
];

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = .08; controls.maxPolarAngle = PI * .62; controls.minDistance = .5; controls.maxDistance = 700;
controls.target.set(-6, 0, -22);
let current = 'aerial', tween = null, roofOn = true;

function setRoof(on) { roofOn = on; roofGroup.visible = on; $('#tRoof').checked = on; store.set('roof', on); }
function viewTarget(v) {
  const p = new V3(...v.p), t = new V3(...v.t);
  return v.eye ? {p, t: p.clone().add(t.sub(p).normalize().multiplyScalar(6))} : {p, t};
}
function goView(key, instant = false, fromTour = false) {
  const v = VIEWS[key]; if (!v) return;
  if (!fromTour) stopTour();
  current = key; exitWalk(true);
  $$('#views .vbtn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === key)));
  $('#viewName').textContent = v.name;
  try { history.replaceState(null, '', '#' + key); } catch {}
  const {p, t} = viewTarget(v);
  if (instant || reduced) { camera.position.copy(p); controls.target.copy(t); tween = null; controls.update(); if (fromTour && tour) tourArrive(); return; }
  const dist = camera.position.distanceTo(p);
  tween = {fp: camera.position.clone(), ft: controls.target.clone(), tp: p, tt: t, k: 0, dur: Math.min(2.6, 1.1 + dist / 160), lift: Math.min(45, dist * .22)};
}
const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

/* tour */
const TOUR = [
  {v: 'aerial'}, {v: 'site'}, {v: 'cutaway'}, {v: 'road'}, {v: 'gate'}, {v: 'porch'}, {v: 'forecourt'}, {v: 'lobby'},
  {v: 'ballroom', ball: ['reception', 'theatre', 'round'], each: 3.2},
  {v: 'stage'}, {v: 'corner'}, {v: 'counter'},
  {v: 'lawn', lawn: ['empty', 'round', 'theatre', 'reception', 'lounge'], each: 2.8},
  {v: 'lawnEye'}, {v: 'parking'},
  {v: 'aerial', night: true, hold: 5}, {v: 'porch', night: true}, {v: 'lawnEye', night: true, lawn: ['round'], each: 4}
];
let tour = null, setBall = null, setLawn = null, curBall = '', curLawn = '';
function tourGo(i) {
  tour.i = i; tour.hold = 0; tour.k = -1; const st = TOUR[i];
  if (!!st.night !== night) setNight(!!st.night, false);
  goView(st.v, false, true);
}
function tourArrive() { tour.hold = 0; tour.k = 0; const st = TOUR[tour.i]; if (st.ball) setBall(st.ball[0], false); if (st.lawn) setLawn(st.lawn[0], false); }
function tourTick(dt) {
  if (tour.k < 0) return;
  tour.hold += dt; const st = TOUR[tour.i], list = st.ball || st.lawn;
  const len = list ? list.length * st.each : st.hold || 3.4;
  if (list) { const k = Math.min(list.length - 1, Math.floor(tour.hold / st.each)); if (k !== tour.k) { tour.k = k; (st.ball ? setBall : setLawn)(list[k], false); } }
  const d = new V3().subVectors(controls.target, camera.position).normalize().multiplyScalar(dt * .8); camera.position.add(d); controls.target.add(d);
  if (tour.hold > len) tourGo((tour.i + 1) % TOUR.length);
}
function startTour() {
  exitWalk(true); tour = {i: 0, hold: 0, k: -1, saved: {ball: curBall, lawn: curLawn, night}};
  $('#bTour').setAttribute('aria-pressed', 'true'); $('#bTour span').textContent = 'Stop'; $('#bTour path').setAttribute('d', 'M7 7h10v10H7z'); $('#hint').textContent = 'Tour playing · Stop or Esc to end';
  tourGo(0);
}
function stopTour() {
  if (!tour) return; const sv = tour.saved; tour = null;
  $('#bTour').setAttribute('aria-pressed', 'false'); $('#bTour span').textContent = 'Tour'; $('#bTour path').setAttribute('d', 'M8 5.5v13l11-6.5z'); $('#hint').textContent = 'Drag to rotate · scroll or pinch to zoom · right-drag to pan';
  if (curBall !== sv.ball) setBall(sv.ball, false); if (curLawn !== sv.lawn) setLawn(sv.lawn, false); if (night !== sv.night) setNight(sv.night, false);
}

/* walk mode */
let walking = false, yaw = 0, pitch = 0; const keys = {};
const inRect = (x, z, r, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
function floorAt(x, z) {
  let f = 0;
  if (inRect(x, z, HALL) || inRect(x, z, LOB) || inRect(x, z, FOY)) f = FL;
  if (x > FOY.x1 && x < FOY.x1 + 2.4 && z > -27.4 && z < -21.6) f = FL * (1 - (x - FOY.x1) / 2.4);
  if (ballGroup.children.length && inRect(x, z, STAGE)) f = FL + STAGE.h;
  return f;
}
function enterWalk() {
  stopTour(); tween = null; walking = true; controls.enabled = false; viewer.classList.add('walking');
  $('#bWalk').setAttribute('aria-pressed', 'true'); $('#hint').textContent = 'Drag to look · W A S D or arrow keys to move · Shift to run · Esc to exit';
  const p = camera.position;
  if (p.y > 6 || Math.abs(p.x) > 140 || Math.abs(p.z) > 140) { camera.position.set(61, 1.7, -19); yaw = PI / 2 - .25; pitch = 0; }
  else { const d = new V3().subVectors(controls.target, p); yaw = Math.atan2(-d.x, -d.z); pitch = Math.max(-1, Math.min(1, Math.atan2(d.y, Math.hypot(d.x, d.z)))); }
  $('#viewName').textContent = 'Walking'; renderer.domElement.focus();
}
function exitWalk(silent) {
  if (!walking) return; walking = false; controls.enabled = true; viewer.classList.remove('walking');
  $('#bWalk').setAttribute('aria-pressed', 'false'); $('#hint').textContent = 'Drag to rotate · scroll or pinch to zoom · right-drag to pan';
  const f = new V3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  controls.target.copy(camera.position).add(f.multiplyScalar(6));
  if (!silent) $('#viewName').textContent = VIEWS[current].name;
}
function walkStep(dt) {
  const sp = (keys.Shift ? 9 : 3.6) * dt;
  if (keys.l) yaw += 1.6 * dt; if (keys.r) yaw -= 1.6 * dt;
  const fw = (keys.f ? 1 : 0) - (keys.b ? 1 : 0), st = (keys.sr ? 1 : 0) - (keys.sl ? 1 : 0);
  const p = camera.position;
  p.x += (-Math.sin(yaw) * fw + Math.cos(yaw) * st) * sp; p.z += (-Math.cos(yaw) * fw - Math.sin(yaw) * st) * sp;
  const gy = floorAt(p.x, p.z) + 1.65; p.y += (gy - p.y) * Math.min(1, dt * 10);
  camera.rotation.order = 'YXZ'; camera.rotation.set(pitch, yaw, 0);
}
const KEYMAP = {KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'sl', KeyD: 'sr', ArrowLeft: 'l', ArrowRight: 'r', ShiftLeft: 'Shift', ShiftRight: 'Shift'};
addEventListener('keydown', e => {
  if (e.target.matches && e.target.matches('input')) return;
  if (e.key === 'Escape') { if ($('#shot').classList.contains('on')) closeShot(); else if (tour) stopTour(); else if (walking) exitWalk(); }
  if (walking && KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); }
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });
let drag = null;
renderer.domElement.addEventListener('pointerdown', e => { if (tween && !tour) tween = null; if (walking) { drag = {x: e.clientX, y: e.clientY}; renderer.domElement.setPointerCapture(e.pointerId); } });
renderer.domElement.addEventListener('pointermove', e => { if (!walking || !drag) return; yaw -= (e.clientX - drag.x) * .0045; pitch = Math.max(-1.2, Math.min(1.2, pitch - (e.clientY - drag.y) * .0045)); drag = {x: e.clientX, y: e.clientY}; });
renderer.domElement.addEventListener('pointerup', () => { drag = null; });
renderer.domElement.addEventListener('wheel', () => { if (!tour) tween = null; }, {passive: true});
$$('#walkpad button').forEach(b => {
  const k = b.dataset.k, on = e => { e.preventDefault(); keys[k] = true; }, off = () => { keys[k] = false; };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
});

/* day / night */
let night = false, composer = null, bloom = null, gtao = null;
function skyUniforms(on) {
  const u = skyMat.uniforms;
  u.top.value.set(on ? 0x040812 : 0x3f7fd0); u.hor.value.set(on ? 0x18233a : 0xd4e4ef); u.bot.value.set(on ? 0x0b0d12 : 0xb9c3b2);
  u.sunCol.value.set(on ? 0x8ea4d8 : 0xfff1d6); u.cloud.value = on ? .35 : 1; u.cloudCol.value.set(on ? 0x1a2030 : 0xffffff);
  u.sunDir.value.copy(on ? new V3(-60, 90, 50) : new V3(75, 115, 70)).sub(new V3(-8, 0, -18)).normalize();
}
function skyEnv(on) {
  skyUniforms(on);
  const s = new THREE.Scene(), m = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat); s.add(m);
  const t = pmrem.fromScene(s, 0.02, .1, 200).texture; m.geometry.dispose(); return t;
}
let envMode = '';
function pickEnv() {
  const cp = camera.position, indoors = roofOn && cp.y < 9.5 && (inRect(cp.x, cp.z, HALL) || inRect(cp.x, cp.z, LOB) || inRect(cp.x, cp.z, FOY));
  const mode = indoors ? 'room' : night ? 'night' : 'day';
  if (mode === envMode) return; envMode = mode;
  scene.environment = ENV[mode];
  scene.environmentIntensity = mode === 'room' ? (night ? .32 : .42) : mode === 'night' ? .35 : .6;
}
function setNight(on, persist = true) {
  night = on; $('#tNight').checked = on; if (persist) store.set('night', on);
  hemi.intensity = on ? .12 : 1.0; hemi.color.set(on ? 0x4a5d8a : 0xd6e6ff); hemi.groundColor.set(on ? 0x1a140e : 0x6b5a42);
  sun.intensity = on ? .16 : 3.3; sun.color.set(on ? 0x9fb4ff : 0xfff0da);
  sun.position.set(on ? -60 : 75, on ? 90 : 115, on ? 50 : 70);
  skyUniforms(on);
  sun.updateMatrixWorld();
  scene.fog.color.set(on ? 0x141c2c : 0xdbe8f2); stars.visible = on;
  glows.forEach(([m, d, n]) => { m.emissiveIntensity = on ? n : d; });
  MAT.led.color.setScalar(on ? 1.25 : 1);
  renderer.toneMappingExposure = on ? 1.05 : .95; envMode = '';
}

/* labels per frame */
const _v = new V3();
function updateLabels() {
  const w = viewport.clientWidth, h = viewport.clientHeight, show = $('#tLabels').checked, dims = $('#tDims').checked;
  const cp = camera.position, inside = inRect(cp.x, cp.z, HALL) && cp.y < FL + CH, indoors = inside || ((inRect(cp.x, cp.z, LOB) || inRect(cp.x, cp.z, FOY)) && cp.y < 7);
  const cand = [];
  for (const L of labels) {
    let on = L.grp === 'dim' ? dims : show && L.on;
    if (on && L.grp === 'inside') on = !roofOn || inside;
    if (on && L.grp === 'main' && indoors) on = false;
    if (on) { _v.copy(L.p).project(camera); L.d = camera.position.distanceTo(L.p); on = _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1 && L.d < 420; }
    if (on) { L.sx = (_v.x * .5 + .5) * w; L.sy = (-_v.y * .5 + .5) * h; cand.push(L); }
    else if (L.el.style.display !== 'none') L.el.style.display = 'none';
  }
  cand.sort((a, b) => (a.grp === 'dim' ? -1e6 : 0) + a.d - ((b.grp === 'dim' ? -1e6 : 0) + b.d));
  const placed = [];
  for (const L of cand) {
    if (L.el.style.display === 'none') { L.el.style.display = ''; }
    if (!L.w) { L.w = L.el.offsetWidth; L.h = L.el.offsetHeight; }
    const r = [L.sx - L.w / 2 - 4, L.sy - L.h - 4, L.sx + L.w / 2 + 4, L.sy + 4];
    if (placed.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) { L.el.style.display = 'none'; continue; }
    placed.push(r); L.el.style.transform = `translate(${L.sx}px,${L.sy}px) translate(-50%,-100%)`;
  }
}

/* snapshot */
let dl = null, shotBlob = null;
if (window.claude && typeof window.claude.use === 'function') window.claude.use('downloads').then(d => { dl = d; }).catch(() => {});
function dataBlob(url) { const [h, b64] = url.split(','), bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], {type: h.slice(5).split(';')[0]}); }
function snapshot() {
  render();
  const url = renderer.domElement.toDataURL('image/png'); shotBlob = dataBlob(url);
  $('#shot figcaption span').textContent = 'Right-click or long-press the picture to save it.';
  $('#shotImg').src = url; $('#shotSave').href = url; $('#shot').classList.add('on'); $('#shotClose').focus();
}
function closeShot() { $('#shot').classList.remove('on'); $('#bShot').focus(); }

/* resize + loop */
function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h); camera.aspect = w / h; camera.fov = camera.aspect < 1 ? Math.min(78, 2 * Math.atan(Math.tan(25 * PI / 180) / camera.aspect) * 180 / PI) : 50; camera.updateProjectionMatrix();
  if (composer) { composer.setSize(w, h); bloom.setSize(w, h); }
}
const ro = new ResizeObserver(resize); ro.observe(viewport);
function render() { pickEnv(); if (composer) { bloom.enabled = night; composer.render(); } else renderer.render(scene, camera); }
/* if the machine struggles, drop ambient occlusion, then resolution */
const perf = {n: 0, t: 0, step: 0};
function watchPerf(dt) {
  if (perf.step > 1 || document.hidden) return;
  perf.n++; perf.t += dt;
  if (perf.n < 90) return;
  const avg = perf.t / perf.n; perf.n = perf.t = 0;
  if (avg > 1 / 26) { perf.step++; if (perf.step === 1 && gtao) gtao.enabled = false; else { renderer.setPixelRatio(1); resize(); perf.step = 2; } }
}
const clock = new THREE.Clock();
function loop() {
  const dt = Math.min(.05, clock.getDelta());
  if (tween) {
    tween.k = Math.min(1, tween.k + dt / tween.dur); const e = ease(tween.k);
    camera.position.lerpVectors(tween.fp, tween.tp, e); camera.position.y += Math.sin(PI * e) * tween.lift;
    controls.target.lerpVectors(tween.ft, tween.tt, e);
    if (tween.k >= 1) { tween = null; if (tour) tourArrive(); }
  } else if (tour) tourTick(dt);
  if (walking) walkStep(dt); else { controls.update(); if (camera.position.y < .6) camera.position.y = .6; }
  for (const mx of mixers) mx.update(dt);
  moveCars(dt); render(); updateLabels(); watchPerf(dt);
}

/* ---------- UI wiring ---------- */
function buildUI() {
  const nav = $('#views');
  VIEW_ORDER.forEach(k => { const b = document.createElement('button'); b.type = 'button'; b.className = 'vbtn'; b.dataset.v = k; b.textContent = VIEWS[k].name; b.setAttribute('aria-pressed', 'false'); b.addEventListener('click', () => { stopTour(); goView(k); }); nav.appendChild(b); });
  const ph = $('#photos');
  PHOTOS.forEach(([src, name, v]) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ph';
    const img = document.createElement('img'); img.src = 'img/' + src; img.alt = name; img.loading = 'lazy';
    const s = document.createElement('span'); s.textContent = name; const em = document.createElement('em'); em.textContent = 'Match in 3D: ' + VIEWS[v].name; s.appendChild(em);
    b.append(img, s); b.addEventListener('click', () => { stopTour(); goView(v); viewer.scrollIntoView({behavior: reduced ? 'auto' : 'smooth', block: 'center'}); });
    ph.appendChild(b);
  });
  $('#phPrev').addEventListener('click', () => ph.scrollBy({left: -ph.clientWidth * .8, behavior: 'smooth'}));
  $('#phNext').addEventListener('click', () => ph.scrollBy({left: ph.clientWidth * .8, behavior: 'smooth'}));
  const seg = (id, key, def, fn) => {
    const el = $(id), set = (v, persist = true) => { el.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); if (persist) store.set(key, v); fn(v); };
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (tour) tour.saved[key] = b.dataset.v; set(b.dataset.v); });
    let v = store.get(key, def); if (!el.querySelector(`[data-v="${v}"]`)) v = def; set(v); return set;
  };
  setBall = seg('#ballLayout', 'ball', 'reception', v => { curBall = v; $('#cap1').innerHTML = ''; const b = document.createElement('b'); b.textContent = 'Ballroom'; $('#cap1').append(b, ' · ' + buildBall(v)); });
  setLawn = seg('#lawnLayout', 'lawn', 'empty', v => { curLawn = v; $('#cap2').innerHTML = ''; const b = document.createElement('b'); b.textContent = 'Lawn'; $('#cap2').append(b, ' · ' + buildLawnLayout(v)); });
  $('#tRoof').addEventListener('change', e => { tween = null; setRoof(e.target.checked); });
  $('#tNight').addEventListener('change', e => { if (tour) tour.saved.night = e.target.checked; setNight(e.target.checked); });
  setRoof(store.get('roof', true));
  $('#tDims').addEventListener('change', e => { dimGroup.visible = e.target.checked; store.set('dims', e.target.checked); });
  $('#tLabels').addEventListener('change', e => store.set('labels', e.target.checked));
  $('#tLabels').checked = store.get('labels', false); $('#tDims').checked = store.get('dims', false); dimGroup.visible = $('#tDims').checked;
  const led = $('#ledText'); led.value = store.get('led', led.value);
  led.addEventListener('input', () => { drawLED(led.value); store.set('led', led.value); });
  $('#bTour').addEventListener('click', () => tour ? stopTour() : startTour());
  $('#bWalk').addEventListener('click', () => walking ? exitWalk() : enterWalk());
  $('#bShot').addEventListener('click', snapshot);
  $('#shotClose').addEventListener('click', closeShot);
  $('#shotSave').addEventListener('click', async e => {
    if (!dl || !shotBlob) return;            // outside Claude the plain download link does the work
    e.preventDefault(); const cap = $('#shot figcaption span');
    try { await dl.save({filename: 'advaitaa-3d-' + current + '.png', data: shotBlob}); cap.textContent = 'Saved.'; }
    catch (err) { if (err && err.code !== 'declined') cap.textContent = 'Could not save here. Right-click or long-press the picture to save it.'; }
  });
  $('#shot').addEventListener('click', e => { if (e.target.id === 'shot') closeShot(); });
  $('#bFull').addEventListener('click', async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await viewer.requestFullscreen(); } catch {} });
  document.addEventListener('fullscreenchange', () => { $('#bFull span').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
  addEventListener('hashchange', () => { const k = location.hash.slice(1); if (VIEWS[k] && k !== current) goView(k); });
}

/* ---------- main ---------- */
async function main() {
  setLoad('Building the venue…');
  await new Promise(r => requestAnimationFrame(r));
  logoImg = await loadImage('img/logo.png');
  try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))]); } catch {}
  makeTextures(); makeMaterials(); makeGeometry();
  MAT.led.map = ledTex; drawLED($('#ledText').value);
  buildGround(); buildWalls(); buildBallroomShell(); buildBallroomInterior(); buildLobby(); buildEntrance(); buildAncillary();
  buildLandscape(); buildCars(); buildPeople(); buildDims();
  buildUI();
  ENV.night = skyEnv(true); ENV.day = skyEnv(false);
  setNight(store.get('night', false));
  if (!mobile) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    gtao = new GTAOPass(scene, camera, 512, 512);
    gtao.updateGtaoMaterial({radius: 1.1, distanceExponent: 1, thickness: 1.5, scale: 1.1, samples: 16, distanceFallOff: 1, screenSpaceRadius: false});
    gtao.updatePdMaterial({lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, radiusExponent: 1, rings: 2, samples: 16});
    gtao.blendIntensity = .95; composer.addPass(gtao);
    bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), .5, .45, .85); composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }
  resize();
  const start = location.hash.slice(1);
  goView(VIEWS[start] ? start : 'aerial', true);
  renderer.setAnimationLoop(loop);
  loadEl.classList.add('done');
  setTimeout(() => loadModels().catch(e => console.warn(e)), 400);
}
main().catch(err => { console.error(err); setLoad('The 3D view could not start on this device (' + (err && err.message || 'WebGL error') + ').'); });
