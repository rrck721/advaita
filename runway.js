/* Fashion-ramp walk: PMG leads on the red route, the other models follow, alternating routes.
   Each model is a small procedural rig. Feet are planned on the ground and never slide
   (planted foot stays put, swing foot arcs to the next spot, heel-toe roll), legs and arms are solved
   with two-bone IK, pelvis height comes from leg length (the natural rise and fall of a walk), and the
   pallu, front pleats and dupattas are verlet cloth that collides with the body. */
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {sampleLegs} from './ramps.js';

const V3 = THREE.Vector3, PI = Math.PI;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const UP = new V3(0, 1, 0);

/* ---------------- textures ---------------- */
const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
function canvasTex(w, h, draw, wrap = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function sheen(g, w, h, base, n = 60) {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) { const x = Math.random() * w; g.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},${.025 + Math.random() * .04})`; g.fillRect(x, 0, 2 + Math.random() * 14, h); }
}
/* the woven buti from the photo, keyed off its green ground */
function keyButi(img) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) { const k = clamp((p[i] - p[i + 1] - 18) / 40, 0, 1); p[i + 3] = 255 * k; }
  g.putImageData(d, 0, 0); return c;
}
function flower(g, x, y, r, col) {
  g.fillStyle = col;
  for (let k = 0; k < 4; k++) { const a = k * PI / 2 + PI / 4; g.beginPath(); g.ellipse(x + Math.cos(a) * r * .55, y + Math.sin(a) * r * .55, r * .5, r * .3, a, 0, PI * 2); g.fill(); }
  g.beginPath(); g.arc(x, y, r * .22, 0, PI * 2); g.fill();
}
function buildTextures(img) {
  const T = {};
  // nauvari silk: bottle green with copper-gold butis in a half-drop grid
  T.nauvari = canvasTex(512, 512, (g, w, h) => {
    sheen(g, w, h, '#3d5418', 90);
    const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, 'rgba(255,255,200,.05)'); gr.addColorStop(.5, 'rgba(0,0,0,.08)'); gr.addColorStop(1, 'rgba(255,255,200,.05)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    if (img.buti) for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) { const x = (c + (r % 2) * .5) * w / 5, y = r * h / 4 + 20; for (const ox of [0, -w]) g.drawImage(img.buti, x + ox, y, 44, 56); }
  });
  // red raw-silk blouse with small gold flowers, deep round back and a scooped neck
  T.blouse = canvasTex(512, 256, (g, w, h) => {
    sheen(g, w, h, '#b3121c', 70);
    for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) flower(g, (c + (r % 2) * .5) * w / 14, 18 + r * 52, 7, 'rgba(226,190,120,.9)');
    g.fillStyle = '#cf8c66';
    g.beginPath(); g.ellipse(w * .5, h * .5, w * .12, h * .34, 0, 0, PI * 2); g.fill();      // the round open back
    for (const x of [0, w]) { g.beginPath(); g.ellipse(x, 0, w * .09, h * .3, 0, 0, PI * 2); g.fill(); }
    g.strokeStyle = '#d9b36a'; g.lineWidth = 5;
    g.beginPath(); g.ellipse(w * .5, h * .5, w * .12, h * .34, 0, 0, PI * 2); g.stroke();
    for (const x of [0, w]) { g.beginPath(); g.ellipse(x, 0, w * .09, h * .3, 0, 0, PI * 2); g.stroke(); }
    g.fillStyle = '#caa055'; g.fillRect(0, h - 10, w, 10);
  });
  T.blouseSilk = canvasTex(512, 512, (g, w, h) => { sheen(g, w, h, '#a8101a', 80); for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) flower(g, (c + (r % 2) * .5) * w / 8, 30 + r * 64, 9, 'rgba(226,190,120,.92)'); });
  T.zari = img.pallu ? new THREE.Texture(img.pallu) : null;
  if (T.zari) { T.zari.colorSpace = THREE.SRGBColorSpace; T.zari.anisotropy = 8; T.zari.wrapS = T.zari.wrapT = THREE.RepeatWrapping; T.zari.needsUpdate = true; }
  return T;
}
function fabricTex(base, gold = '#d6b064', {dots = true, hem = 0, w = 512, h = 512} = {}) {
  return canvasTex(w, h, (g) => {
    sheen(g, w, h, base, 50);
    if (dots) { g.fillStyle = gold; for (let i = 0; i < 220; i++) { g.globalAlpha = .55 + Math.random() * .4; g.beginPath(); g.arc(Math.random() * w, Math.random() * h * (1 - hem), 1.4 + Math.random() * 1.6, 0, PI * 2); g.fill(); } g.globalAlpha = 1; }
    if (hem) { const y = h * (1 - hem); g.fillStyle = gold; g.fillRect(0, y, w, h - y); g.fillStyle = 'rgba(0,0,0,.18)'; for (let x = 0; x < w; x += 16) { g.beginPath(); g.moveTo(x, y + 4); g.lineTo(x + 8, y + (h - y) * .45); g.lineTo(x + 16, y + 4); g.fill(); } g.fillStyle = base; g.fillRect(0, y + (h - y) * .55, w, 3); }
  });
}

/* a normal map from a grey height canvas (Sobel) */
function normalFromHeight(hc, strength = 2) {
  const w = hc.width, h = hc.height, src = hc.getContext('2d').getImageData(0, 0, w, h).data, out = document.createElement('canvas'); out.width = w; out.height = h;
  const g = out.getContext('2d'), img = g.createImageData(w, h), d = img.data, H = (x, y) => src[(((y + h) % h) * w + (x + w) % w) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength, l = Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
    d[i] = (-dx / l * .5 + .5) * 255; d[i + 1] = (dy / l * .5 + .5) * 255; d[i + 2] = (1 / l * .5 + .5) * 255; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(out); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}
let _weaveN = null;
function weaveNormal() {
  if (_weaveN) return _weaveN;
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 256; i += 2) { g.fillStyle = `rgba(255,255,255,${.1 + Math.random() * .1})`; g.fillRect(0, i, 256, 1); g.fillStyle = `rgba(0,0,0,${.06 + Math.random() * .08})`; g.fillRect(i, 0, 1, 256); }
  _weaveN = normalFromHeight(c, 1.6); _weaveN.repeat.set(10, 10); return _weaveN;
}
/* woven silk with zari: returns colour, normal and a roughness/metalness map (gold work is raised and metallic).
   For skirts the hem border is at the top of the canvas (the skirt's v runs waist to hem). */
function richFabric(base, {gold = '#dcb45e', buti = 0, hem = 0, waist = 0, panels = 0, damask = false, sequins = 0, rough = .55, size = 1024} = {}) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; }, C = mk(), Hc = mk(), Oc = mk(), g = C.getContext('2d'), hg = Hc.getContext('2d'), og = Oc.getContext('2d'), w = size, h = size;
  sheen(g, w, h, base, 140); hg.fillStyle = '#6a6a6a'; hg.fillRect(0, 0, w, h); og.fillStyle = `rgb(255,${Math.round(rough * 255)},0)`; og.fillRect(0, 0, w, h);
  for (let i = 0; i < h; i += 3) { hg.fillStyle = `rgba(255,255,255,${Math.random() * .1})`; hg.fillRect(0, i, w, 1); }
  for (let i = 0; i < w; i += 3) { hg.fillStyle = `rgba(0,0,0,${Math.random() * .1})`; hg.fillRect(i, 0, 1, h); }
  const zari = fn => { g.fillStyle = g.strokeStyle = gold; fn(g); hg.fillStyle = hg.strokeStyle = '#e8e8e8'; fn(hg); og.fillStyle = og.strokeStyle = 'rgb(255,82,235)'; fn(og); };
  const paisley = (c, x, y, r, a = 0) => { c.save(); c.translate(x, y); c.rotate(a); c.beginPath(); c.moveTo(0, -r); c.bezierCurveTo(r * .9, -r * .7, r * .8, r * .7, 0, r); c.bezierCurveTo(-r * .9, r * .5, -r * .5, -r * .3, r * .15, -r * .45); c.fill(); c.beginPath(); c.arc(0, r * 1.35, r * .16, 0, PI * 2); c.fill(); c.restore(); };
  if (damask) { g.fillStyle = 'rgba(255,255,255,.07)'; hg.fillStyle = '#8a8a8a'; for (const c of [g, hg]) for (let r = 0; r < 8; r++) for (let q = 0; q < 8; q++) { const x = (q + (r % 2) * .5) * w / 8, y = (r + .5) * h / 8; for (const ox of [0, -w]) { c.beginPath(); c.ellipse(x + ox, y, w / 26, h / 13, 0, 0, PI * 2); c.fill(); c.beginPath(); c.ellipse(x + ox, y, w / 13, h / 40, 0, 0, PI * 2); c.fill(); } } }
  if (panels) zari(c => { c.lineWidth = 3; for (let i = 0; i < panels; i++) { const x = (i + .5) * w / panels; c.globalAlpha = .55; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); } c.globalAlpha = 1; });
  if (buti) zari(c => { const y0 = hem ? h * (hem + .03) : 0, y1 = h * (1 - waist), rows = Math.max(1, Math.round(buti * (y1 - y0) / h)); for (let r = 0; r < rows; r++) for (let q = 0; q < buti; q++) { const x = (q + (r % 2) * .5 + .25) * w / buti, y = y0 + (r + .5) * (y1 - y0) / rows, rad = w / buti * (hem ? .13 + .1 * (1 - r / rows) : .17); for (const ox of [0, -w]) paisley(c, x + ox, y, rad, (r % 2 ? -.5 : .5)); } });
  if (hem) zari(c => {
    const b = h * hem; c.fillRect(0, 0, w, b * .12); c.fillRect(0, b * .88, w, b * .12); c.fillRect(0, b * .2, w, b * .03); c.fillRect(0, b * .77, w, b * .03);
    const n = 8; for (let i = 0; i < n; i++) { const x = (i + .5) * w / n; paisley(c, x, b * .5, b * .2, 0); c.beginPath(); c.arc(x + w / n / 2, b * .5, b * .07, 0, PI * 2); c.fill(); }
    for (let i = 0; i < 32; i++) { c.beginPath(); c.moveTo(i * w / 32, b); c.lineTo((i + .5) * w / 32, b * 1.16); c.lineTo((i + 1) * w / 32, b); c.fill(); }
  });
  if (waist) zari(c => { c.fillRect(0, h * (1 - waist), w, h * waist); });
  if (sequins) for (let i = 0; i < sequins; i++) { const x = Math.random() * w, y = Math.random() * h, r = 2 + Math.random() * 2.5; g.fillStyle = Math.random() < .5 ? gold : '#ffffff'; g.globalAlpha = .75; g.beginPath(); g.arc(x, y, r, 0, PI * 2); g.fill(); g.globalAlpha = 1; hg.fillStyle = '#f0f0f0'; hg.beginPath(); hg.arc(x, y, r, 0, PI * 2); hg.fill(); og.fillStyle = 'rgb(255,50,255)'; og.beginPath(); og.arc(x, y, r, 0, PI * 2); og.fill(); }
  const map = new THREE.CanvasTexture(C); map.colorSpace = THREE.SRGBColorSpace; const orm = new THREE.CanvasTexture(Oc), normalMap = normalFromHeight(Hc, 2.4);
  for (const t of [map, orm]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
  return {map, normalMap, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1};
}
let _blob = null;
function blobTex() { if (_blob) return _blob; const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 2, 32, 32, 31); gr.addColorStop(0, 'rgba(0,0,0,.9)'); gr.addColorStop(.6, 'rgba(0,0,0,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return _blob = new THREE.CanvasTexture(c); }
/* ---------------- rig helpers ---------------- */
const m4 = new THREE.Matrix4(), tx = new V3(), ty = new V3(), tz = new V3();
/* the rotation whose +Y points along dir and whose +Z faces fwd */
function frameQ(dir, fwd, out) {
  ty.copy(dir).normalize(); tz.copy(fwd).addScaledVector(ty, -fwd.dot(ty)); if (tz.lengthSq() < 1e-6) tz.set(0, 0, 1); tz.normalize(); tx.crossVectors(ty, tz);
  m4.makeBasis(tx, ty, tz); return out.setFromRotationMatrix(m4);
}
/* two-bone IK: returns the middle joint for root a, target b, lengths l1 l2, bending towards pole */
function ik(a, b, l1, l2, pole, out) {
  const ab = tx.subVectors(b, a); let d = ab.length(); const u = ab.divideScalar(d || 1);
  d = clamp(d, Math.abs(l1 - l2) + 1e-3, (l1 + l2) * .9995);
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const pp = ty.copy(pole).addScaledVector(u, -pole.dot(u)); if (pp.lengthSq() < 1e-8) pp.set(0, 0, 1); pp.normalize();
  out.copy(a).addScaledVector(u, x).addScaledVector(pp, y);
  return out;
}

/* ---------------- verlet cloth ---------------- */
class Cloth {
  constructor(cols, rows, width, length, mat, anchorFn) {
    this.c = cols; this.r = rows; this.w = width; this.len = length; this.anchor = anchorFn;
    this.dx = width / (cols - 1); this.dy = length / (rows - 1);
    const n = cols * rows; this.p = new Float32Array(n * 3); this.q = new Float32Array(n * 3);
    this.geo = new THREE.PlaneGeometry(1, 1, cols - 1, rows - 1);
    this.mesh = new THREE.Mesh(this.geo, mat); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.acc = 0; this.tops = Array.from({length: cols}, () => new V3());
  }
  reset() { this.anchor(this.tops); for (let i = 0; i < this.c; i++) for (let j = 0; j < this.r; j++) { const k = (j * this.c + i) * 3, t = this.tops[i]; this.p[k] = this.q[k] = t.x; this.p[k + 1] = this.q[k + 1] = t.y - j * this.dy; this.p[k + 2] = this.q[k + 2] = t.z; } this.write(); }
  step(dt, cols, floorY) {
    this.acc = Math.min(this.acc + dt, 1 / 20); const h = 1 / 90, P = this.p, Q = this.q;
    while (this.acc >= h) {
      this.acc -= h; this.anchor(this.tops);
      for (let k = 0; k < P.length; k += 3) { const x = P[k], y = P[k + 1], z = P[k + 2]; P[k] += (x - Q[k]) * .985; P[k + 1] += (y - Q[k + 1]) * .985 - 9.8 * h * h; P[k + 2] += (z - Q[k + 2]) * .985; Q[k] = x; Q[k + 1] = y; Q[k + 2] = z; }
      for (let it = 0; it < 4; it++) {
        for (let i = 0; i < this.c; i++) { const t = this.tops[i], k = i * 3; P[k] = t.x; P[k + 1] = t.y; P[k + 2] = t.z; }
        for (let j = 0; j < this.r; j++) for (let i = 0; i < this.c; i++) {
          const a = (j * this.c + i) * 3;
          if (i < this.c - 1) this.link(a, a + 3, this.dx);
          if (j < this.r - 1) this.link(a, a + this.c * 3, this.dy);
          if (i < this.c - 1 && j < this.r - 1) { const dg = Math.hypot(this.dx, this.dy); this.link(a, a + this.c * 3 + 3, dg); this.link(a + 3, a + this.c * 3, dg); }
        }
        for (let k = this.c * 3; k < P.length; k += 3) {
          for (const c of cols) this.push(P, k, c);
          if (P[k + 1] < floorY + .012) P[k + 1] = floorY + .012;
        }
      }
    }
    this.write();
  }
  link(a, b, rest) {
    const P = this.p, dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2], d = Math.hypot(dx, dy, dz) || 1e-6, f = (d - rest) / d * .5;
    const pa = a < this.c * 3 ? 0 : 1, pb = b < this.c * 3 ? 0 : 1, s = pa + pb || 1;
    P[a] += dx * f * pa * 2 / s; P[a + 1] += dy * f * pa * 2 / s; P[a + 2] += dz * f * pa * 2 / s;
    P[b] -= dx * f * pb * 2 / s; P[b + 1] -= dy * f * pb * 2 / s; P[b + 2] -= dz * f * pb * 2 / s;
  }
  push(P, k, c) {   // capsule c = {a, b, r}
    const ax = c.a.x, ay = c.a.y, az = c.a.z, bx = c.b.x - ax, by = c.b.y - ay, bz = c.b.z - az;
    const px = P[k] - ax, py = P[k + 1] - ay, pz = P[k + 2] - az, L = bx * bx + by * by + bz * bz;
    const t = L ? clamp((px * bx + py * by + pz * bz) / L, 0, 1) : 0;
    const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t, d = Math.hypot(dx, dy, dz);
    if (d < c.r && d > 1e-6) { const s = (c.r - d) / d; P[k] += dx * s; P[k + 1] += dy * s; P[k + 2] += dz * s; }
  }
  write() { const pos = this.geo.attributes.position; pos.array.set(this.p); pos.needsUpdate = true; this.geo.computeVertexNormals(); }
}

/* ---------------- the cast ---------------- */
const CAST = [
  {id: 'pmg', name: 'PMG', kind: 'nauvari', side: 1},
  {id: 'w1', kind: 'lehenga', side: -1, cols: ['#c9a227', '#b0174f'], dupatta: '#e8c66a'},
  {id: 'm1', kind: 'sherwani', side: 1, cols: ['#efe3c8', '#f4efe4'], stole: '#7a1c2c'},
  {id: 'w2', kind: 'gown', side: -1, cols: ['#1f3f8f']},
  {id: 'm2', kind: 'suit', side: 1, cols: ['#161616', '#121212']},
  {id: 'w3', kind: 'lehenga', side: -1, cols: ['#efe8dc', '#f2ece2'], dupatta: '#d9a441'},
  {id: 'm3', kind: 'sherwani', side: 1, cols: ['#6e1420', '#efe7d8']},
  {id: 'w4', kind: 'lehenga', side: -1, cols: ['#0f6e6a', '#0f6e6a'], dupatta: '#d4a64a'}
];
const gltfLoader = new GLTFLoader(), draco = new DRACOLoader();
draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/'); gltfLoader.setDRACOLoader(draco);
// on the Claude artifact the models are stored as assets: model-map.json maps each path to its asset url (absent on GitHub Pages)
let modelMap = null;
const mapped = () => modelMap || (modelMap = fetch('model-map.json').then(r => r.ok ? r.json() : {}).catch(() => ({})));
export const loadGLB = async url => gltfLoader.loadAsync((await mapped())[url] || url);

export async function createRunway(opts) {
  const {FL, H, cz, split, ah, armLen, stageX0} = opts;
  const [buti, pallu] = await Promise.all(['tex/pmg/buti.webp', 'tex/pmg/pallu.webp'].map(loadImg));
  const TX = buildTextures({buti: buti && keyButi(buti), pallu});
  const group = new THREE.Group(); group.visible = false;
  const ux = Math.cos(ah), uzA = Math.sin(ah), TOP = FL + H;

  /* ---- routes: wing of the stage -> centre -> spine -> one arm -> stairs -> floor ---- */
  function route(s) {
    const raw = [];
    const stageCurve = new THREE.CatmullRomCurve3([[stageX0 + 1.3, cz + 11.2 * s], [stageX0 + 2.3, cz + 7.4 * s], [stageX0 + 3.7, cz + 3.1 * s], [stageX0 + 5.3, cz + .7 * s], [stageX0 + 7.1, cz + .06 * s], [stageX0 + 9, cz]].map(([x, z]) => new V3(x, 0, z)), false, 'centripetal');
    for (const p of stageCurve.getSpacedPoints(300)) raw.push([p.x, p.z]);
    const a = [split - 1.4, cz], c = [split + ux * 1.4, cz + s * uzA * 1.4];
    for (let x = stageX0 + 9.05; x < a[0]; x += .05) raw.push([x, cz]);
    for (let i = 0; i <= 40; i++) { const t = i / 40, m = 1 - t; raw.push([m * m * a[0] + 2 * m * t * split + t * t * c[0], m * m * a[1] + 2 * m * t * cz + t * t * c[1]]); }
    const tEnd = armLen + 2.1 + 2.6;
    for (let t = 1.45; t <= tEnd; t += .05) raw.push([split + ux * t, cz + s * uzA * t]);
    // resample to even spacing
    const cum = [0]; for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
    const len = cum[cum.length - 1], step = .04, n = Math.floor(len / step), X = new Float32Array(n + 1), Z = new Float32Array(n + 1);
    let j = 0; for (let i = 0; i <= n; i++) { const d = i * step; while (j < cum.length - 2 && cum[j + 1] < d) j++; const f = (d - cum[j]) / ((cum[j + 1] - cum[j]) || 1); X[i] = lerp(raw[j][0], raw[j + 1][0], f); Z[i] = lerp(raw[j][1], raw[j + 1][1], f); }
    // where the straight arm begins (t = 1.45 along the arm)
    let dJoin = 0; for (let i = 0; i <= n; i++) { const t = (X[i] - split) * ux + (Z[i] - cz) * s * uzA; if (X[i] > split + .2 && t >= 1.45) { dJoin = i * step; break; } }
    const dStair = dJoin + armLen - 1.45;
    const R = {s, len: n * step, n, step, X, Z, dStair, dStairEnd: dStair + 2.1, poses: [dStair - 1.35]};
    R.at = (d, o) => { const f = clamp(d, 0, R.len) / step, i = Math.min(n - 1, Math.floor(f)), k = f - i; o.x = lerp(X[i], X[i + 1], k); o.z = lerp(Z[i], Z[i + 1], k); const i0 = Math.max(0, i - 2), i1 = Math.min(n, i + 3); let dx = X[i1] - X[i0], dz = Z[i1] - Z[i0]; const l = Math.hypot(dx, dz) || 1; o.tx = dx / l; o.tz = dz / l; return o; };
    R.h = d => { if (d < R.dStair) return TOP; const i = Math.floor((d - R.dStair) / .3); return i < 7 ? FL + H * (7 - i) / 8 : FL; };
    R.tread = i => R.dStair + (i + .5) * .3;
    return R;
  }
  let ROUTES = {1: route(1), [-1]: route(-1)};
  /* any other runway: one loop from the +z wing, along the design's legs, back to the -z wing; corners rounded */
  function loopRoute(spec) {
    const first = spec.legs[0].a, last = (g => g.t === 'line' ? g.b : [g.c[0] + g.r * Math.cos(g.a1), g.c[1] + g.r * Math.sin(g.a1)])(spec.legs[spec.legs.length - 1]);
    const wing = (sd, z) => new THREE.CatmullRomCurve3([[stageX0 + 1.3, cz + 11.2 * sd], [stageX0 + 2.6, lerp(cz + 11.2 * sd, z, .5)], [stageX0 + 4.6, z + (cz + 11.2 * sd - z) * .12], [first[0] - 1.2, z]].map(([x, zz]) => new V3(x, 0, zz)), false, 'centripetal').getSpacedPoints(400).map(p => [p.x, p.z]);
    let raw = wing(1, first[1]).concat(sampleLegs(spec.legs)).concat(wing(-1, last[1]).reverse());
    // even 2 cm spacing, then a ~0.9 m moving average rounds every corner into a walkable curve
    const even = []; { let acc = 0; even.push(raw[0]); for (let i = 1; i < raw.length; i++) { const d = Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]); if (d < 1e-6) continue; acc += d; if (acc >= .02) { even.push(raw[i]); acc = 0; } } }
    const W = 45, sm = even.map((p, i) => { if (i < W || i >= even.length - W) return p; let x = 0, z = 0; for (let k = -W; k <= W; k++) { x += even[i + k][0]; z += even[i + k][1]; } return [x / (2 * W + 1), z / (2 * W + 1)]; });
    const cum = [0]; for (let i = 1; i < sm.length; i++) cum.push(cum[i - 1] + Math.hypot(sm[i][0] - sm[i - 1][0], sm[i][1] - sm[i - 1][1]));
    const len = cum[cum.length - 1], step = .04, n = Math.floor(len / step), X = new Float32Array(n + 1), Z = new Float32Array(n + 1);
    let j = 0; for (let i = 0; i <= n; i++) { const d = i * step; while (j < cum.length - 2 && cum[j + 1] < d) j++; const f = (d - cum[j]) / ((cum[j + 1] - cum[j]) || 1); X[i] = lerp(sm[j][0], sm[j + 1][0], f); Z[i] = lerp(sm[j][1], sm[j + 1][1], f); }
    const poses = []; let from = 0;
    for (const [px, pz] of spec.poses) { let best = from, bd = 1e9; for (let i = from; i <= n; i++) { const d = (X[i] - px) ** 2 + (Z[i] - pz) ** 2; if (d < bd) { bd = d; best = i; } } poses.push(best * step - .3); from = best + 10; }
    const R = {s: 1, len: n * step, n, step, X, Z, dStair: Infinity, dStairEnd: Infinity, poses};
    R.at = (d, o) => { const f = clamp(d, 0, R.len) / step, i = Math.min(n - 1, Math.floor(f)), k = f - i; o.x = lerp(X[i], X[i + 1], k); o.z = lerp(Z[i], Z[i + 1], k); const i0 = Math.max(0, i - 2), i1 = Math.min(n, i + 3); let dx = X[i1] - X[i0], dz = Z[i1] - Z[i0]; const l = Math.hypot(dx, dz) || 1; o.tx = dx / l; o.tz = dz / l; return o; };
    R.h = () => TOP; R.tread = () => 0;
    return R;
  }
  const routeOf = m => ROUTES[m.def.side] || ROUTES.loop;

  /* ---- characters: rigged MakeHuman bodies with fitted garments (models/<id>.glb), driven bone by bone ---- */
  function garmentMaterial(n, def) {
    const silk = (tex, sheenC = '#ffffff', o = {}) => new THREE.MeshPhysicalMaterial({...tex, normalScale: new THREE.Vector2(.7, .7), sheen: .8, sheenRoughness: .35, sheenColor: new THREE.Color(sheenC), side: THREE.DoubleSide, ...o});
    const plain = (col, rough) => new THREE.MeshPhysicalMaterial({color: col, roughness: rough, normalMap: weaveNormal(), normalScale: new THREE.Vector2(.5, .5), sheen: .35, sheenRoughness: .6, sheenColor: new THREE.Color(col).lerp(new THREE.Color('#ffffff'), .5), side: THREE.DoubleSide});
    const rep = (tex, x, y) => { for (const k of ['map', 'normalMap', 'roughnessMap']) tex[k].repeat.set(x, y); return tex; };
    const c = def.cols || [];
    switch (n) {
      case 'G_blouse': return silk(rep(richFabric('#a8101a', {buti: 7, gold: '#e2be78', rough: .5}), 1, 1), '#ff8a7a');
      case 'G_nauvari': return new THREE.MeshPhysicalMaterial({map: TX.nauvari, roughness: .42, normalMap: weaveNormal(), normalScale: new THREE.Vector2(.45, .45), sheen: .8, sheenRoughness: .35, sheenColor: new THREE.Color('#cfe7a0'), side: THREE.DoubleSide});
      case 'G_choli': return silk(richFabric(c[0], {buti: 8, gold: '#f0d080', rough: .5}), '#fff2d0');
      case 'G_skirt': return silk(rep(richFabric(c[1] || c[0], {buti: 6, hem: .17, waist: .025, panels: 4, gold: '#e3be68', rough: .5}), 4, 1), '#fff2d0');
      case 'G_gown': return silk(rep(richFabric(c[0], {sequins: 2600, gold: '#cfd8ff', rough: .38}), 3, 2), '#9fb6ff');
      case 'G_coat': return def.kind === 'sherwani' ? silk(rep(richFabric(c[0], {damask: true, buti: 10, gold: '#d8b56a', rough: .55}), 1.5, 1.5), '#fff6dc', {sheen: .5}) : plain(c[0], .72);
      case 'G_pants': case 'G_top': return plain(c[1] || c[0], .7);
    }
    return null;
  }
  const XAX = new V3(1, 0, 0), ZF = new V3(0, 0, 1);
  function makeModel(def, gltf) {
    const root = gltf.scene, B = {}, mats = [], meshes = [], blinkers = [], lashes = [];
    root.traverse(o => { if (o.isBone) B[o.name] = o; });
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; meshes.push(o);
      const nm = o.material.name || ''; o.userData.mname = nm;
      let m = garmentMaterial(nm.replace(/\.\d+$/, ''), def);
      if (!m) {
        m = o.material;
        if (/ponytail|braid|bob0|long0|short0|bun/i.test(nm)) { m.color.set(/bun/i.test(nm) ? 0x15100d : 0x3a2a22); m.alphaTest = .45; m.transparent = false; m.side = THREE.DoubleSide; m.roughness = .5; m.depthWrite = true; }
        else if (/eyelash|eyebrow/i.test(nm)) { m.alphaTest = .3; m.transparent = false; m.side = THREE.DoubleSide; if (/eyelash/i.test(nm)) lashes.push(o); }
        else if (/^gold/.test(nm)) { m.metalness = 1; m.roughness = .28; m.color.set(0xd9a441); }
        else if (/high-poly|_eye/i.test(nm)) { m.alphaTest = .5; m.transparent = false; m.depthWrite = true; m.roughness = .12; }     // clear cornea, wet eye
        else if (/skin/i.test(nm)) { m = new THREE.MeshPhysicalMaterial({map: m.map, roughness: .5, sheen: .45, sheenRoughness: .5, sheenColor: new THREE.Color(1, .62, .5), specularIntensity: .45}); m.name = nm; }
        else if (/shoes/i.test(nm)) { m.roughness = .45; }
      }
      o.material = m; mats.push(m);
      if (o.morphTargetDictionary && 'blink' in o.morphTargetDictionary) blinkers.push([o, o.morphTargetDictionary.blink]);
    });
    group.add(root); root.updateMatrixWorld(true);
    const rest = {};
    for (const [n, b] of Object.entries(B)) rest[n] = {p: b.getWorldPosition(new V3()), q: b.getWorldQuaternion(new THREE.Quaternion()), lq: b.quaternion.clone()};
    const aimOff = (n, ch) => frameQ(new V3().subVectors(rest[ch].p, rest[n].p), ZF, new THREE.Quaternion()).invert().multiply(rest[n].q);
    const O = {};
    for (const s of 'lr') { O['thigh_' + s] = aimOff('thigh_' + s, 'calf_' + s); O['calf_' + s] = aimOff('calf_' + s, 'foot_' + s); O['upperarm_' + s] = aimOff('upperarm_' + s, 'lowerarm_' + s); O['lowerarm_' + s] = aimOff('lowerarm_' + s, 'hand_' + s); }
    // relaxed hands: a light curl on every finger joint
    for (const [n, b] of Object.entries(B)) if (/^(index|middle|ring|pinky)_0[123]_[lr]$/.test(n)) b.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(XAX, .28)); else if (/^thumb_0[23]_[lr]$/.test(n)) b.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(XAX, .15));
    const man = def.kind === 'sherwani' || def.kind === 'suit', skirt = def.kind === 'lehenga' || def.kind === 'gown';
    const P = {man, skirt, l1: rest.thigh_l.p.distanceTo(rest.calf_l.p), l2: rest.calf_l.p.distanceTo(rest.foot_l.p), ah: rest.foot_l.p.y, ball: Math.max(.08, rest.ball_l.p.z - rest.foot_l.p.z), heel: .055,
      hipW: Math.abs(rest.thigh_l.p.x), ua: rest.upperarm_l.p.distanceTo(rest.lowerarm_l.p), fa: rest.lowerarm_l.p.distanceTo(rest.hand_l.p),
      hipMid: new V3().addVectors(rest.thigh_l.p, rest.thigh_r.p).multiplyScalar(.5),
      // catwalk: long steps placed one in front of the other, strong hip roll and sway, light arm swing; men walk wider and squarer
      v0: man ? 1.32 : 1.22, L: man ? .8 : .7, track: man ? .07 : -.035, stance: man ? .12 : .06, hipRoll: man ? .04 : .13, hipSway: man ? .018 : .045, armSwing: man ? .2 : .11, out: man ? .1 : .05,
      knee: man ? .976 : .984, lift: man ? .06 : .05, strike: man ? -.2 : -.1, chin: man ? -.03 : -.06, lean: man ? .01 : -.02, twist: man ? .7 : 1.15, S: 1};
    // where the body surface is in the rest pose (for draping the pallu and dupattas onto it)
    const pts = [];
    for (const o of meshes) if (/skin|G_blouse|G_choli|G_coat|G_bodice|G_gown|G_nauvari/.test(o.userData.mname)) { const a = o.geometry.attributes.position, v = new V3(); for (let i = 0; i < a.count; i += 2) pts.push(v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld).clone()); }
    const surf = (x, y, dir) => { let best = dir > 0 ? -9 : 9; for (const p of pts) if (Math.abs(p.x - x) < .025 && Math.abs(p.y - y) < .025) best = dir > 0 ? Math.max(best, p.z) : Math.min(best, p.z); return Math.abs(best) > 5 ? 0 : best; };
    const anchorRow = (bn, a, b) => { const la = B[bn].worldToLocal(a.clone()), lb = B[bn].worldToLocal(b.clone()); return out => { for (let i = 0; i < out.length; i++) B[bn].localToWorld(out[i].lerpVectors(la, lb, i / (out.length - 1))); }; };
    const ySh = rest.upperarm_l.p.y + .035, yW = rest.spine_01.p.y - .01, cloths = [];
    if (def.kind === 'nauvari') {
      const pm = new THREE.MeshStandardMaterial({map: TX.zari, roughness: .45, metalness: .25, side: THREE.DoubleSide}); mats.push(pm);
      cloths.push(new Cloth(4, 14, .3, 1.12, pm, anchorRow('spine_03', new V3(.03, ySh, surf(.03, ySh, -1) - .014), new V3(.17, ySh + .02, surf(.15, ySh, -1) - .01))));
      // the pallu crossing the blouse from the right waist up over the left shoulder, bound to the chest
      const ctrl = [];
      for (let k = 0; k <= 6; k++) { const t = k / 6, x = lerp(-.12, .13, t), y = lerp(yW + .02, ySh - .02, t); ctrl.push(new V3(x, y, surf(x, y, 1) + .015)); }
      ctrl.push(new V3(.15, ySh + .03, (surf(.15, ySh, 1) + surf(.15, ySh, -1)) / 2), new V3(.13, ySh - .02, surf(.13, ySh - .02, -1) - .014));
      const curve = new THREE.CatmullRomCurve3(ctrl), seg = 36, pos = [], uv = [], idx = [];
      for (let i = 0; i <= seg; i++) {
        const t = i / seg, p = curve.getPoint(t), tg = curve.getTangent(t), out = new V3(p.x, 0, p.z - rest.spine_03.p.z).normalize(), sd = new V3().crossVectors(tg, out).normalize().multiplyScalar(.07);
        pos.push(p.x + sd.x, p.y + sd.y, p.z + sd.z, p.x - sd.x, p.y - sd.y, p.z - sd.z); uv.push(0, 1 - t * .4, 1, 1 - t * .4);
        if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
      const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); rg.setIndex(idx); rg.computeVertexNormals();
      const inv = new THREE.Matrix4().copy(B.spine_03.matrixWorld).invert(); rg.applyMatrix4(inv);
      const band = new THREE.Mesh(rg, pm); band.castShadow = true; band.frustumCulled = false; B.spine_03.add(band);
    } else if (def.dupatta) {
      const dm = new THREE.MeshStandardMaterial({map: fabricTex(def.dupatta, '#f3dc96', {hem: .06, w: 256, h: 512}), roughness: .5, side: THREE.DoubleSide}); mats.push(dm);
      cloths.push(new Cloth(4, 13, .36, 1.15, dm, anchorRow('spine_03', new V3(.02, ySh, surf(.02, ySh, -1) - .014), new V3(.17, ySh + .02, surf(.15, ySh, -1) - .01))));
    } else if (def.stole) {
      const sm = new THREE.MeshStandardMaterial({map: fabricTex(def.stole, '#e2c070', {hem: .05, w: 256, h: 512}), roughness: .5, side: THREE.DoubleSide}); mats.push(sm);
      cloths.push(new Cloth(3, 12, .26, 1.0, sm, anchorRow('spine_03', new V3(-.17, ySh + .02, surf(-.15, ySh, -1) - .012), new V3(-.05, ySh + .03, surf(-.05, ySh, -1) - .012))));
    }
    cloths.forEach(c => group.add(c.mesh));
    const fx = new THREE.Group(), blobs = [0, 1, 2].map(i => { const b = new THREE.Mesh(new THREE.PlaneGeometry(i < 2 ? .3 : .9, i < 2 ? .46 : .9), new THREE.MeshBasicMaterial({map: blobTex(), transparent: true, depthWrite: false, opacity: .5, polygonOffset: true, polygonOffsetFactor: -4})); b.rotation.order = 'YXZ'; b.rotation.x = -PI / 2; b.renderOrder = 2; fx.add(b); return b; });
    group.add(fx); fx.visible = false;
    root.visible = false; cloths.forEach(c => c.mesh.visible = false);
    return {def, P, root, B, O, rest, cloths, mats, fx, blobs, blinkers, lashes, blinkT: 1 + Math.random() * 3, ph: Math.random() * 6, legs: [{}, {}], active: false};
  }
  let models = [], loading = null;
  function loadModels() {
    if (!loading) loading = Promise.all(CAST.map(def => loadGLB('models/' + def.id + '.glb').then(g => makeModel(def, g)))).then(ms => { models = ms; return ms; });
    return loading;
  }


  /* ---------------- per-frame simulation ---------------- */
  const tmp = {x: 0, z: 0, tx: 0, tz: 1}, tmp2 = {x: 0, z: 0, tx: 0, tz: 1};
  const hipW = new V3(), knee = new V3(), ankle = new V3(), fwd = new V3(), pole = new V3(), sh = new V3(), elbow = new V3(), wrist = new V3(), e = new THREE.Euler(0, 0, 0, 'YXZ');
  function world(R, d, lat, y, out) { R.at(d, tmp2); return out.set(tmp2.x + tmp2.tz * lat, y, tmp2.z - tmp2.tx * lat); }
  /* ankle of a foot from where it touches the ground and its pitch (heel up > 0 pivots on the ball, toes up < 0 on the heel) */
  function ankleOf(m, f, out) {
    const P = m.P, p = f.pitch, c = Math.cos(p), sn = Math.sin(p);
    let off, y; if (p >= 0) { off = P.ball - P.ball * c + P.ah * sn; y = P.ball * sn + P.ah * c; } else { off = -P.heel + P.heel * c + P.ah * sn; y = -P.heel * sn + P.ah * c; }
    return world(m.R, f.d + off, f.lat, f.h + y, out);
  }
  function spawn(m) {
    const R = m.R = routeOf(m), P = m.P;
    Object.assign(m, {active: true, d: 0, v: 0, life: 0, phase: 'walk', poseIdx: 0, poseT: 0, pw: 0, swing: -1, lastLand: 0, clock: 0, sway: 0, py: null, roll: 0, gy: 0});
    m.feet = [1, -1].map(side => ({side, d: side > 0 ? .04 : -.04, lat: side * P.stance, h: R.h(0), pitch: 0, u: 0}));
    m.root.visible = true; m.fx.visible = true; m.cloths.forEach(c => c.mesh.visible = true); place(m, 0); m.cloths.forEach(c => c.reset()); place(m, 0);
  }
  function setFade(m, a) {
    const tr = a < .999;
    for (const mt of m.mats) { if (mt.transparent !== tr) { mt.transparent = tr; mt.needsUpdate = true; } mt.opacity = a; }
  }
  function startSwing(m, f, to, dur) {
    ankleOf(m, f, ankle);
    f.from = {d: f.d, lat: f.lat, h: f.h, pitch: f.pitch}; f.to = to; f.u = 0; f.dur = dur; m.swing = m.feet.indexOf(f);
  }
  function plan(m, dt) {
    const R = m.R, P = m.P, onStairs = m.d > R.dStair - .7 && m.d < R.dStairEnd + .2, moving = m.v > .05;
    // advance a swinging foot
    if (m.swing >= 0) {
      const f = m.feet[m.swing]; f.u = Math.min(1, f.u + dt / f.dur);
      const u = f.u, k = sstep(0, 1, u), fr = f.from, to = f.to, down = to.h < fr.h - .01;
      f.d = lerp(fr.d, to.d, k); f.lat = lerp(fr.lat, to.lat, k) + (P.man ? 0 : f.side * .03 * Math.sin(PI * u));
      f.h = fr.h + (to.h - fr.h) * (down ? sstep(.35, 1, u) : sstep(0, .55, u)) + (onStairs ? .09 : P.lift) * Math.sin(PI * u) * (to.moving ? 1 : .6);
      f.pitch = to.moving ? lerp(fr.pitch, onStairs ? -.22 : P.strike, sstep(0, .9, u)) : lerp(fr.pitch, 0, u);
      if (u >= 1) { f.h = to.h; m.swing = -1; m.lastLand = m.clock; }
    }
    const L = onStairs ? .3 : P.L * clamp(m.v / P.v0, .45, 1);
    m.feet.forEach((f, i) => { if (i === m.swing) return; const behind = m.d - f.d, tp = moving ? .72 * sstep(.15 * L, .62 * L, behind) : 0; f.pitch += (tp - f.pitch) * Math.min(1, dt * 14); });
    if (m.swing >= 0) return;
    if (m.clock - m.lastLand < .05) return;
    const rear = m.feet[0].d <= m.feet[1].d ? m.feet[0] : m.feet[1], front = rear === m.feet[0] ? m.feet[1] : m.feet[0];
    if (moving) {
      if (m.d - rear.d < .68 * L) return;
      const Ts = clamp(.8 * L / m.v, .3, .62);
      let d = m.d + m.v * Ts + .52 * L;
      if (d > R.dStair - .18 && d < R.dStairEnd + .05) { let best = null; for (let i = -1; i < 7; i++) { const c = i < 0 ? R.dStair - .15 : R.tread(i); if (c > front.d + .12 && c >= d - .2) { best = c; break; } } d = best ?? R.dStairEnd + .2; }
      startSwing(m, rear, {d, lat: rear.side * P.track, h: R.h(d), moving: true}, Ts);
    } else {
      // standing: close the stance in one or two small steps (one foot slightly ahead, the model's pose)
      let worst = null, wd = 0;
      for (const f of m.feet) { const td = m.d + (f === front ? .07 : -.05), tl = f.side * P.stance, dev = Math.abs(f.d - td) + Math.abs(f.lat - tl); if (dev > wd) { wd = dev; worst = {f, td, tl}; } }
      if (worst && wd > .07) startSwing(m, worst.f, {d: worst.td, lat: worst.tl, h: R.h(worst.td), moving: false}, .42);
    }
  }
  const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), qP = new THREE.Quaternion(), eul = new THREE.Euler(0, 0, 0, 'YXZ');
  const vA = new V3(), vB = new V3(), vC = new V3(), F = new V3(), RT = new V3(), OUTV = new V3();
  // bones are set parent before child, so each one only needs its own world matrix refreshed (children follow at render)
  function setQ(b, q) { qP.setFromRotationMatrix(m4.extractRotation(b.parent.matrixWorld)); b.quaternion.copy(qP.invert().multiply(q)); b.updateWorldMatrix(false, false); }
  function aim(m, n, from, to, fwd) { frameQ(vC.subVectors(to, from), fwd, qA); qA.multiply(m.O[n]); setQ(m.B[n], qA); }
  function rotRest(m, n, e) { qA.setFromEuler(e).multiply(m.rest[n].q); setQ(m.B[n], qA); }
  function place(m, dt) {
    const R = m.R, P = m.P, B = m.B;
    R.at(m.d, tmp); const yaw = Math.atan2(tmp.tx, tmp.tz);
    const ank = m.feet.map(f => ankleOf(m, f, new V3()));
    m.feet.forEach((f, i) => { const gh = R.h(f.d), b = m.blobs[i]; world(R, f.d + .05, f.lat, gh + .012, b.position); R.at(f.d, tmp2); b.rotation.y = Math.atan2(tmp2.tx, tmp2.tz); b.material.opacity = (m.fadeA ?? 1) * .55 * (1 - clamp((f.h - gh) / .14, 0, 1)); });
    { const b = m.blobs[2]; b.position.set(tmp.x, Math.min(R.h(m.feet[0].d), R.h(m.feet[1].d)) + .01, tmp.z); b.material.opacity = (m.fadeA ?? 1) * .28; }
    // pelvis sway towards the supporting foot
    const sup = m.swing >= 0 ? m.feet[1 - m.swing] : null;
    const swTarget = sup ? sup.lat * .55 + sup.side * P.hipSway : (m.feet[0].lat + m.feet[1].lat) * .5;
    m.sway = dt ? m.sway + (swTarget - m.sway) * Math.min(1, dt * 8) : swTarget;
    const px = tmp.x + tmp.tz * m.sway, pz = tmp.z - tmp.tx * m.sway;
    // hip height from the legs: as high as every planted leg allows (the rise and fall of a real walk), soft knee at mid-stance
    let yT = Infinity; const Lg = (P.l1 + P.l2) * .992;
    m.feet.forEach((f, i) => { if (i === m.swing && f.u > .05 && f.u < .95) return; const hx = px + tmp.tz * f.side * P.hipW, hz = pz - tmp.tx * f.side * P.hipW, dh = Math.hypot(hx - ank[i].x, hz - ank[i].z); yT = Math.min(yT, ank[i].y + Math.sqrt(Math.max(0, Lg * Lg - dh * dh))); });
    yT = Math.min(yT, Math.min(ank[0].y, ank[1].y) + Lg * (m.v > .3 ? P.knee : .99)) - .006;
    m.py = m.py == null || !dt ? yT : m.py + (yT - m.py) * Math.min(1, dt * 22);
    // catwalk hip roll and twist; the chest counter-rotates; the head stays level and looks ahead
    const fl = m.feet[0].d - m.feet[1].d;
    const gy = -.14 * clamp(fl / P.L, -1, 1) * P.twist;
    const rollT = m.swing >= 0 && m.feet[m.swing].to.moving ? -m.feet[m.swing].side * P.hipRoll * Math.sin(PI * m.feet[m.swing].u) : 0;
    m.roll = dt ? m.roll + (rollT - m.roll) * Math.min(1, dt * 14) : rollT;
    const pw = m.pw, turn = m.def.side * .3 * pw;
    eul.set(.02 + clamp(-m.acc || 0, -1, 1) * .02, yaw + gy + turn * .4, m.roll); qB.setFromEuler(eul);
    vB.subVectors(m.rest.pelvis.p, P.hipMid).applyQuaternion(qB).add(vA.set(px, m.py, pz));
    B.pelvis.position.copy(B.pelvis.parent.worldToLocal(vB.clone()));
    qA.copy(qB).multiply(m.rest.pelvis.q); setQ(B.pelvis, qA);
    const sy = -gy * (P.man ? .9 : .7) + turn * .35, sr = -m.roll * .8 + (m.def.id === 'pmg' ? -m.def.side * .05 * pw : 0);
    const breath = Math.sin((m.clock || 0) * 1.5 + m.ph) * .012;
    ['spine_01', 'spine_02', 'spine_03'].forEach((n, k) => { const w = [.35, .7, 1][k]; eul.set(P.lean * w - breath * w, yaw + gy + turn * .4 + sy * w, m.roll + sr * w); rotRest(m, n, eul); });
    eul.set(.02, yaw + gy * .1 + turn * .6, m.roll * .05); rotRest(m, 'neck_01', eul);
    eul.set(P.chin - .03 * pw, yaw + turn * .75, m.def.side * .05 * pw); rotRest(m, 'head', eul);
    F.set(Math.sin(yaw + gy), 0, Math.cos(yaw + gy)); RT.set(-F.z, 0, F.x);
    // legs: two-bone IK onto the planted or swinging ankle; the foot rolls heel to toe; toes stay flat on the ground
    m.feet.forEach((f, i) => {
      const s = i === 0 ? 'l' : 'r', g = m.legs[i];
      const hip = B['thigh_' + s].getWorldPosition(g.hip || (g.hip = new V3()));
      pole.copy(F).addScaledVector(UP, .1); ik(hip, ank[i], P.l1, P.l2, pole, knee);
      g.knee = (g.knee || new V3()).copy(knee); g.ank = ank[i];
      aim(m, 'thigh_' + s, hip, g.knee, F); aim(m, 'calf_' + s, g.knee, ank[i], F);
      R.at(f.d, tmp2); const fy = Math.atan2(tmp2.tx, tmp2.tz) + f.side * P.out;
      qA.setFromAxisAngle(UP, fy); qB.setFromAxisAngle(XAX, f.pitch); qA.multiply(qB).multiply(m.rest['foot_' + s].q); setQ(B['foot_' + s], qA);
      qA.setFromAxisAngle(UP, fy); qB.setFromAxisAngle(XAX, f.pitch > 0 ? f.pitch * .12 : f.pitch); qA.multiply(qB).multiply(m.rest['ball_' + s].q); setQ(B['ball_' + s], qA);
    });
    // arms: swing opposite to the legs; PMG and the women put a hand on the hip when they pose
    ['l', 'r'].forEach((s, i) => {
      const side = i === 0 ? 1 : -1, sh = B['upperarm_' + s].getWorldPosition(vA);
      const legF = m.feet[1 - i], sw = clamp((legF.d - m.d) / (P.L * .6), -1, 1) * P.armSwing * clamp(m.v / P.v0 + .15, 0, 1);
      OUTV.copy(RT).multiplyScalar(-side);                        // outward for this arm
      wrist.copy(sh).addScaledVector(UP, -(P.ua + P.fa) * (P.man ? .94 : .91)).addScaledVector(F, sw + (P.man ? .03 : -.01)).addScaledVector(OUTV, P.skirt ? .1 : m.def.kind === 'nauvari' ? .075 : P.man ? .06 : .05);
      wrist.y += sw * sw * .5;
      pole.copy(F).multiplyScalar(-1).addScaledVector(OUTV, .25);
      const hp = !P.man && side !== m.def.side ? pw : 0;
      if (hp > 0) {
        B.spine_01.getWorldPosition(vB).addScaledVector(OUTV, .17).addScaledVector(UP, .04);
        wrist.lerp(vB, hp); pole.lerp(vC.copy(OUTV).addScaledVector(F, -.5), hp);
      }
      ik(sh, wrist, P.ua, P.fa, pole, elbow);
      const e2 = elbow.clone();
      aim(m, 'upperarm_' + s, sh.clone(), e2, F); aim(m, 'lowerarm_' + s, e2, wrist, F);
    });
  }
  function colliders(m) {
    const B = m.B, cs = m._cols || (m._cols = Array.from({length: 7}, () => ({a: new V3(), b: new V3(), r: 0})));
    B.pelvis.getWorldPosition(cs[0].a); B.neck_01.getWorldPosition(cs[0].b); cs[0].r = m.P.man ? .15 : .125;
    B.thigh_l.getWorldPosition(cs[1].a); B.thigh_r.getWorldPosition(cs[1].b); cs[1].r = m.def.kind === 'nauvari' ? .15 : .13;
    m.legs.forEach((g, i) => { cs[2 + i * 2].a.copy(g.hip); cs[2 + i * 2].b.copy(g.knee); cs[2 + i * 2].r = m.def.kind === 'nauvari' ? .11 : .09; cs[3 + i * 2].a.copy(g.knee); cs[3 + i * 2].b.copy(g.ank); cs[3 + i * 2].r = .08; });
    if (m.P.skirt) { B.pelvis.getWorldPosition(cs[6].a).y -= .45; cs[6].b.copy(cs[6].a).y -= .35; cs[6].r = .36; } else cs[6].r = 0;
    return cs;
  }
  function stepModel(m, dt) {
    const R = m.R, P = m.P;
    m.clock += dt; m.life += dt;
    // speed: catwalk pace, slower down the stairs, a clean stop for the pose at the end of the arm
    let vt = P.v0;
    if (m.d > R.dStair - .9 && m.d < R.dStairEnd + .3) vt = .6;
    if (m.phase === 'walk' && m.poseIdx < R.poses.length) { const rem = R.poses[m.poseIdx] - m.d; vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * .9 * rem))); if (rem < .02) { m.phase = 'pose'; m.poseT = 0; } }
    if (m.phase === 'pose') { vt = 0; m.poseT += dt; if (m.poseT > 3.2) { m.phase = 'walk'; m.poseIdx++; } }
    const v0 = m.v; m.v += clamp(vt - m.v, -2.2 * dt, 1.1 * dt); if (m.phase === 'pose') m.v = Math.max(0, Math.min(m.v, .3)); m.acc = (m.v - v0) / (dt || 1);
    m.d = Math.min(R.len, m.d + m.v * dt);
    const pwT = m.phase === 'pose' && m.poseT > .35 && m.poseT < 2.7 ? 1 : 0; m.pw += (pwT - m.pw) * Math.min(1, dt * 3.5);
    plan(m, dt); place(m, dt);
    const cols = colliders(m);
    for (const c of m.cloths) c.step(dt, cols, R.h(m.d));
    const a = Math.min(1, m.life / .9) * clamp((R.len - m.d) / 1.8, 0, 1); setFade(m, a); m.fadeA = a;
    // blinking: a quick close and a slightly slower open every few seconds
    m.blinkT -= dt; if (m.blinkT < 0) { m.blinkT = 2.2 + Math.random() * 3.8; m.blinkK = 0; }
    if (m.blinkK != null) { m.blinkK += dt; const k = m.blinkK < .07 ? m.blinkK / .07 : Math.max(0, 1 - (m.blinkK - .07) / .13); for (const [o, i] of m.blinkers) o.morphTargetInfluences[i] = k; for (const l of m.lashes) l.visible = k < .5; if (m.blinkK > .2) m.blinkK = null; }
    if (m.d >= R.len - .01) { m.active = false; m.root.visible = false; m.fx.visible = false; m.cloths.forEach(c => c.mesh.visible = false); }
  }

  /* ---------------- show schedule: PMG opens, then one model every few seconds ---------------- */
  let t = 0, next = 0, idx = 0, layoutKey = 'y';
  const GAP = 9.5;
  function reset() { t = 0; next = 0; idx = 0; models.forEach(m => { m.active = false; m.root.visible = false; m.fx.visible = false; m.cloths.forEach(c => c.mesh.visible = false); }); }
  function update(dt, force) {
    if (!group.visible || !models.length || (api.paused && !force)) return;
    dt = Math.min(dt, 1 / 20); t += dt;
    if (t >= next) { const m = models[idx]; if (!m.active) { spawn(m); idx = (idx + 1) % models.length; next = t + GAP; } }
    for (const m of models) if (m.active) stepModel(m, dt);
  }
  const api = {
    group, reset, update, paused: false,
    get models() { return models; },
    setActive(on, spec) {
      const key = spec ? spec.id : 'y';
      if (on && key !== layoutKey) { layoutKey = key; ROUTES = spec ? {loop: loopRoute(spec)} : {1: route(1), [-1]: route(-1)}; reset(); }
      if (on && !group.visible) { reset(); if (!models.length) loadModels().then(() => reset()).catch(e => console.warn('runway models', e)); }
      group.visible = on; if (!on) reset();
    },
    lead() { const p = models[0]; return p && p.active ? {head: p.B.head.getWorldPosition(new V3()).add(new V3(0, .1, 0)), pos: p.B.pelvis.getWorldPosition(new V3()), dir: (p.R.at(p.d, tmp), new V3(tmp.tx, 0, tmp.tz)), d: p.d, life: p.life} : null; }
  };
  return api;
}
