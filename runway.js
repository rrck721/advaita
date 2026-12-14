/* Fashion-ramp walk: PMG leads on the red route, the other models follow, alternating routes.
   Each model is a small procedural rig. Feet are planned on the ground and never slide
   (planted foot stays put, swing foot arcs to the next spot, heel-toe roll), legs and arms are solved
   with two-bone IK, pelvis height comes from leg length (the natural rise and fall of a walk), and the
   pallu, front pleats and dupattas are verlet cloth that collides with the body. */
import * as THREE from 'three';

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
  T.zari = img.pallu ? new THREE.Texture(img.pallu) : null;
  if (T.zari) { T.zari.colorSpace = THREE.SRGBColorSpace; T.zari.anisotropy = 8; T.zari.wrapS = T.zari.wrapT = THREE.RepeatWrapping; T.zari.needsUpdate = true; }
  return T;
}
/* a head texture: skin, soft features or a photographed face, mapped from the front */
function headTex(skin, face, hair) {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = skin; g.fillRect(0, 0, w, h);
    if (face) {
      const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, hair); bg.addColorStop(.52, hair); bg.addColorStop(.62, skin); g.fillStyle = bg; g.fillRect(0, 0, w, h);
      const c = document.createElement('canvas'); c.width = w; c.height = h; const f = c.getContext('2d');
      f.drawImage(face, 0, 0, w, h);
      const d = f.getImageData(0, 0, w, h), px = d.data;     // the studio white around her head becomes see-through
      for (let i = 0; i < px.length; i += 4) { const m = Math.min(px[i], px[i + 1], px[i + 2]); px[i + 3] = 255 * clamp((242 - m) / 30, 0, 1); }
      f.putImageData(d, 0, 0);
      f.globalCompositeOperation = 'destination-in';
      const gr = f.createRadialGradient(w * .5, h * .5, w * .36, w * .5, h * .5, w * .5); gr.addColorStop(0, '#000'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      f.setTransform(1, 0, 0, 1.15, 0, -h * .075); f.fillStyle = gr; f.fillRect(0, 0, w, h * 1.2);
      g.drawImage(c, 0, 0);
    } else {
      g.fillStyle = 'rgba(40,20,15,.55)'; for (const x of [.36, .64]) { g.beginPath(); g.ellipse(w * x, h * .47, w * .045, h * .016, 0, 0, PI * 2); g.fill(); }
      g.fillStyle = hair; for (const x of [.35, .65]) { g.beginPath(); g.ellipse(w * x, h * .425, w * .065, h * .011, x < .5 ? .1 : -.1, 0, PI * 2); g.fill(); }
      g.fillStyle = 'rgba(120,40,40,.35)'; g.beginPath(); g.ellipse(w * .5, h * .74, w * .07, h * .018, 0, 0, PI * 2); g.fill();
      g.fillStyle = 'rgba(0,0,0,.07)'; g.beginPath(); g.ellipse(w * .5, h * .63, w * .03, h * .05, 0, 0, PI * 2); g.fill();
    }
  }, false);
}
function fabricTex(base, gold = '#d6b064', {dots = true, hem = 0, w = 512, h = 512} = {}) {
  return canvasTex(w, h, (g) => {
    sheen(g, w, h, base, 50);
    if (dots) { g.fillStyle = gold; for (let i = 0; i < 220; i++) { g.globalAlpha = .55 + Math.random() * .4; g.beginPath(); g.arc(Math.random() * w, Math.random() * h * (1 - hem), 1.4 + Math.random() * 1.6, 0, PI * 2); g.fill(); } g.globalAlpha = 1; }
    if (hem) { const y = h * (1 - hem); g.fillStyle = gold; g.fillRect(0, y, w, h - y); g.fillStyle = 'rgba(0,0,0,.18)'; for (let x = 0; x < w; x += 16) { g.beginPath(); g.moveTo(x, y + 4); g.lineTo(x + 8, y + (h - y) * .45); g.lineTo(x + 16, y + 4); g.fill(); } g.fillStyle = base; g.fillRect(0, y + (h - y) * .55, w, 3); }
  });
}

/* ---------------- geometry helpers ---------------- */
const lathe = (pts, seg = 20, zs = 1, phiStart = 0, phiLen = PI * 2) => { const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg, phiStart, phiLen); if (zs !== 1) g.scale(1, 1, zs); return g; };
function headGeo(rx, ry, rz) {
  const g = new THREE.SphereGeometry(1, 28, 20); g.scale(rx, ry, rz);
  const p = g.attributes.position, uv = g.attributes.uv, W = rx * 3.0, Hh = W * 1.11, top = ry + Hh * .055;
  for (let i = 0; i < p.count; i++) uv.setXY(i, .5 + p.getX(i) / W, 1 - (top - p.getY(i)) / Hh);
  return g;
}
function hairGeo(rx, ry, rz, front = .62, k = 1.07) {
  const g = new THREE.SphereGeometry(1, 24, 16); g.scale(rx * k, ry * k, rz * k);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); if (z > 0 && y < ry * front * Math.sqrt(z / (rz * k))) { p.setXYZ(i, x * .7, y * .7, z * .7); } }
  g.computeVertexNormals(); return g;
}
const m4 = new THREE.Matrix4(), tx = new V3(), ty = new V3(), tz = new V3();
/* place a limb that hangs along -Y from `top` towards `bot`, with its front facing `fwd` */
function orient(o, top, bot, fwd) {
  ty.subVectors(top, bot).normalize(); tz.copy(fwd).addScaledVector(ty, -fwd.dot(ty)); if (tz.lengthSq() < 1e-6) tz.set(0, 0, 1); tz.normalize(); tx.crossVectors(ty, tz);
  m4.makeBasis(tx, ty, tz); o.position.copy(top); o.quaternion.setFromRotationMatrix(m4);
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
  {id: 'pmg', name: 'PMG', kind: 'nauvari', side: 1, S: 1.0, skin: '#cf8c66'},
  {kind: 'lehenga', side: -1, S: 1.03, skin: '#e0a57f', blouse: '#c9a227', skirt: '#b0174f', dupatta: '#e8c66a', hair: '#120c0a'},
  {kind: 'sherwani', side: 1, S: 1.1, skin: '#c98d68', coat: '#efe3c8', legs: '#f4efe4', shoe: '#8a6a3a', stole: '#7a1c2c'},
  {kind: 'gown', side: -1, S: 1.04, skin: '#e8b493', gown: '#1f3f8f', hair: '#2a1a12'},
  {kind: 'suit', side: 1, S: 1.11, skin: '#b9805e', coat: '#161616', legs: '#121212', shoe: '#0b0b0b'},
  {kind: 'lehenga', side: -1, S: 1.02, skin: '#d99a74', blouse: '#efe8dc', skirt: '#f2ece2', dupatta: '#d9a441', hair: '#140d0b'},
  {kind: 'sherwani', side: 1, S: 1.09, skin: '#d29a74', coat: '#6e1420', legs: '#efe7d8', shoe: '#c9a25a'},
  {kind: 'lehenga', side: -1, S: 1.03, skin: '#c98763', blouse: '#0f6e6a', skirt: '#0f6e6a', dupatta: '#d4a64a', hair: '#0f0a08'}
];

export async function createRunway(opts) {
  const {FL, H, cz, split, ah, armLen, stageX0} = opts;
  const [buti, pallu, face] = await Promise.all(['tex/pmg/buti.webp', 'tex/pmg/pallu.webp', 'tex/pmg/face.webp'].map(loadImg));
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
    const R = {s, len: n * step, n, step, X, Z, dStair, dStairEnd: dStair + 2.1, dPose: dStair - 1.35};
    R.at = (d, o) => { const f = clamp(d, 0, R.len) / step, i = Math.min(n - 1, Math.floor(f)), k = f - i; o.x = lerp(X[i], X[i + 1], k); o.z = lerp(Z[i], Z[i + 1], k); const i0 = Math.max(0, i - 2), i1 = Math.min(n, i + 3); let dx = X[i1] - X[i0], dz = Z[i1] - Z[i0]; const l = Math.hypot(dx, dz) || 1; o.tx = dx / l; o.tz = dz / l; return o; };
    R.h = d => { if (d < R.dStair) return TOP; const i = Math.floor((d - R.dStair) / .3); return i < 7 ? FL + H * (7 - i) / 8 : FL; };
    R.tread = i => R.dStair + (i + .5) * .3;
    return R;
  }
  const ROUTES = {1: route(1), [-1]: route(-1)};

  /* ---- build one model ---- */
  function makeModel(def) {
    const S = def.S, man = def.kind === 'sherwani' || def.kind === 'suit', mats = [];
    const MAT = o => { const m = new THREE.MeshStandardMaterial(o); mats.push(m); return m; };
    const skin = MAT({color: def.skin, roughness: .55}), gold = MAT({color: 0xc9a050, metalness: .85, roughness: .32}), hairM = MAT({color: def.hair || '#140d0a', roughness: .42});
    const root = new THREE.Group(), add = (parent, geo, mat, cast = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m; };
    const P = {S, man, l1: (man ? .45 : .405) * S, l2: (man ? .43 : .385) * S, ah: .065 * S, hipW: (man ? .095 : .085) * S, ball: (man ? .15 : .13) * S, heel: .05 * S,
      v0: man ? 1.28 : 1.12, L: man ? .74 : .64, track: man ? .085 : -.012, stance: man ? .12 : .07, hipRoll: man ? .035 : .095, hipSway: man ? .014 : .032, armSwing: man ? .24 : .15, out: man ? .1 : 0, ua: .27 * S * (man ? 1.06 : 1), fa: .24 * S * (man ? 1.06 : 1), shW: (man ? .2 : .158) * S};
    const pelvis = new THREE.Group(), spine = new THREE.Group(), neck = new THREE.Group(), head = new THREE.Group();
    root.add(pelvis); pelvis.add(spine); spine.add(neck); neck.add(head);
    spine.position.set(0, .12 * S, 0); neck.position.set(0, .385 * S, -.005 * S); head.position.set(0, .058 * S, .014 * S);
    const sc = (g) => g.scale(S, S, S);
    const legMats = {}, cloths = [];
    let skirt = null;

    // ----- head, hair -----
    const hx = .074, hy = .11, hz = .09;
    const hT = headTex(def.skin, def.id === 'pmg' ? face : null, def.hair || '#140d0a');
    add(head, sc(headGeo(hx, hy, hz)), MAT({map: hT, roughness: .55})).position.y = .1 * S;
    add(neck, sc(new THREE.CylinderGeometry(.037, .043, .1, 12)), skin).position.y = .03 * S;
    const hairG = add(head, sc(hairGeo(hx, hy, hz, man ? .7 : def.id === 'pmg' ? .9 : .62, man ? 1.05 : def.id === 'pmg' ? 1.03 : 1.07)), hairM); hairG.position.y = .1 * S;
    if (!man) {
      const bun = add(head, sc(new THREE.SphereGeometry(.058, 14, 10)), hairM); bun.position.set(0, .04 * S, -.095 * S); bun.scale.set(1.15, .9, .85);
      if (def.id === 'pmg') {
        const gajra = add(head, sc(new THREE.TorusGeometry(.056, .014, 6, 18)), MAT({color: 0xf4f0e6, roughness: .8})); gajra.position.set(0, .045 * S, -.1 * S); gajra.rotation.set(.2, 0, 0);
        const rose = MAT({color: 0xd9558a, roughness: .7});
        for (const [x, y, z] of [[.05, .08, -.09], [.062, .045, -.075], [.058, .01, -.085]]) add(head, sc(new THREE.SphereGeometry(.022, 10, 8)), rose).position.set(x * S, y * S, z * S);
      }
      for (const sd of [1, -1]) { const j = add(head, sc(new THREE.CylinderGeometry(.003, .011, .022, 10)), gold, false); j.position.set(sd * .071 * S, .03 * S, -.004 * S); }
    }

    // ----- torso -----
    if (def.kind === 'nauvari' || def.kind === 'lehenga') {
      const bl = def.kind === 'nauvari' ? MAT({map: TX.blouse, roughness: .5, color: 0xffffff}) : MAT({map: fabricTex(def.blouse, '#e8c878'), roughness: .5});
      add(spine, sc(lathe([[.118, -.02], [.122, .05], [.126, .1]], 20, .78)), skin);
      add(spine, sc(lathe([[.126, .09], [.142, .15], [.152, .2], [.148, .26], [.142, .31], [.125, .355], [.075, .385], [.05, .39]], 24, .78)), bl);
      legMats.sleeve = bl;
    } else if (def.kind === 'gown') {
      const gm = MAT({map: fabricTex(def.gown, '#c9d4ff'), roughness: .35, metalness: .25});
      add(spine, sc(lathe([[.13, -.02], [.142, .15], [.153, .21], [.148, .26], [.142, .31], [.122, .35]], 24, .78)), gm);
      add(spine, sc(lathe([[.12, .34], [.08, .39], [.05, .395]], 18, .78)), skin);
      legMats.gown = gm;
    } else {
      const coat = MAT({map: fabricTex(def.coat, def.kind === 'sherwani' ? '#d8b56a' : '#2a2a2a', {dots: def.kind === 'sherwani'}), roughness: def.kind === 'suit' ? .6 : .5});
      add(spine, sc(lathe([[.15, -.04], [.158, .1], [.178, .22], [.18, .3], [.16, .36], [.09, .4], [.05, .405]], 24, .72)), coat);
      add(spine, sc(new THREE.CylinderGeometry(.052, .056, .05, 14)), coat).position.y = .405 * S;
      const bt = MAT({color: def.kind === 'suit' ? 0x2b2b2b : 0xd4af37, metalness: .8, roughness: .3});
      for (let i = 0; i < 6; i++) add(spine, sc(new THREE.SphereGeometry(.009, 8, 6)), bt, false).position.set(0, (.38 - i * .075) * S, (.132 - (i > 3 ? .01 : 0)) * S);
      legMats.coat = coat;
    }
    // jewellery
    if (!man) {
      const n1 = add(spine, sc(new THREE.TorusGeometry(.062, .007, 6, 22)), gold, false); n1.position.set(0, .365 * S, .012 * S); n1.rotation.x = PI / 2 - .75;
      const n2 = add(spine, sc(new THREE.TorusGeometry(.1, .007, 6, 26)), gold, false); n2.position.set(0, .3 * S, .05 * S); n2.rotation.x = PI / 2 - 1.05;
      if (def.id === 'pmg') { const n3 = add(spine, sc(new THREE.TorusGeometry(.13, .006, 6, 28)), gold, false); n3.position.set(0, .26 * S, .06 * S); n3.rotation.x = PI / 2 - 1.2; }
    }

    // ----- pelvis / lower garment -----
    if (def.kind === 'nauvari') {
      const nv = MAT({map: TX.nauvari, roughness: .38, metalness: .05});
      add(pelvis, sc(lathe([[.12, -.14], [.165, -.08], [.18, 0], [.168, .07], [.13, .135]], 22, .86)), nv);
      const belt = add(pelvis, sc(new THREE.TorusGeometry(.132, .012, 6, 28)), gold, false); belt.position.y = .125 * S; belt.rotation.x = PI / 2; belt.scale.set(1, .86, 1);
      legMats.thigh = nv; legMats.shin = nv;
    } else if (def.kind === 'lehenga' || def.kind === 'gown') {
      const sk = def.kind === 'gown' ? legMats.gown : MAT({map: fabricTex(def.skirt, '#e0be6c', {hem: .12}), roughness: .45, side: THREE.DoubleSide});
      if (def.kind === 'gown') sk.side = THREE.DoubleSide;
      skirt = new THREE.Group(); skirt.position.y = .13 * S; pelvis.add(skirt);
      add(skirt, sc(lathe([[.13, 0], [.17, -.1], [.22, -.3], [.31, -.55], [.43, -.82], [.47, -.93]], 32, .92)), sk);
      legMats.thigh = legMats.shin = MAT({color: def.skin, roughness: .6});
    } else {
      const lg = MAT({map: fabricTex(def.legs, '#e8d8b0', {dots: false}), roughness: .6});
      add(pelvis, sc(lathe([[.13, -.12], [.16, -.06], [.165, 0], [.155, .08], [.15, .13]], 22, .76)), def.kind === 'suit' ? legMats.coat : lg);
      if (def.kind === 'sherwani') {
        skirt = new THREE.Group(); skirt.position.y = .02 * S; pelvis.add(skirt);
        const flap = legMats.coat.clone(); flap.side = THREE.DoubleSide; mats.push(flap);
        add(skirt, sc(lathe([[.17, 0], [.19, -.12], [.215, -.3], [.245, -.5]], 28, .8, .5, PI * 2 - 1)), flap);
      } else add(pelvis, sc(lathe([[.165, -.06], [.17, -.1]], 22, .76)), legMats.coat);
      legMats.thigh = legMats.shin = lg;
    }

    // ----- legs: built hanging along -Y from the joint -----
    const legs = [1, -1].map(side => {
      const g = {side};
      if (def.kind === 'nauvari') {
        g.thigh = add(root, sc(lathe([[.1, .02], [.106, -.05], [.1, -.2], [.086, -.405]], 16)), legMats.thigh);
        g.shin = new THREE.Group(); root.add(g.shin);
        add(g.shin, sc(lathe([[.088, .02], [.082, -.12], [.074, -.25]], 16)), legMats.shin);
        add(g.shin, sc(lathe([[.075, -.24], [.072, -.31], [.05, -.315]], 16)), MAT({map: TX.zari, color: 0xffffff, roughness: .45, metalness: .3}));
        add(g.shin, sc(new THREE.CylinderGeometry(.034, .03, .1, 10)), skin).position.y = -.33 * S;
        const ank = add(g.shin, sc(new THREE.TorusGeometry(.04, .016, 8, 16)), gold, false); ank.position.y = -.345 * S; ank.rotation.x = PI / 2;
      } else {
        const r = man ? [.078, .07, .058, .05] : [.068, .06, .045, .034];
        g.thigh = add(root, sc(lathe([[r[0], .02], [r[0], -.1], [r[1], -P.l1 / S]], 14)), legMats.thigh);
        g.shin = new THREE.Group(); root.add(g.shin);
        add(g.shin, sc(lathe([[r[1], .02], [r[2], -.15], [r[3], -P.l2 / S + .02]], 14)), legMats.shin);
      }
      g.foot = new THREE.Group(); root.add(g.foot);
      if (man) {
        const shoe = MAT({color: def.shoe, roughness: .4, metalness: def.kind === 'sherwani' ? .3 : .1});
        const f = add(g.foot, new THREE.CapsuleGeometry(.045 * S, .2 * S, 4, 10), shoe); f.rotation.x = PI / 2; f.position.set(0, -.04 * S, .055 * S); f.scale.set(1.05, 1, .75);
      } else {
        const f = add(g.foot, new THREE.CapsuleGeometry(.029 * S, .15 * S, 4, 10), skin); f.rotation.x = PI / 2; f.position.set(0, -.046 * S, .045 * S); f.scale.set(1.2, 1, .65);
        if (def.id === 'pmg') { const alta = add(g.foot, new THREE.BoxGeometry(.064 * S, .006 * S, .19 * S), MAT({color: 0xa3101c, roughness: .6}), false); alta.position.set(0, -.063 * S, .045 * S); }
        else { const sole = add(g.foot, new THREE.BoxGeometry(.064 * S, .016 * S, .19 * S), gold, false); sole.position.set(0, -.058 * S, .045 * S); }
      }
      return g;
    });

    // ----- arms -----
    const arms = [1, -1].map(side => {
      const a = {side};
      a.upper = new THREE.Group(); a.fore = new THREE.Group(); a.hand = new THREE.Group(); root.add(a.upper, a.fore, a.hand);
      if (def.kind === 'nauvari') {
        const puff = add(a.upper, sc(new THREE.SphereGeometry(.066, 14, 10)), legMats.sleeve); puff.position.y = -.035 * S; puff.scale.set(1.1, .95, 1.1);
        add(a.upper, sc(lathe([[.052, -.05], [.046, -.16], [.043, -.235]], 12)), legMats.sleeve);
        add(a.upper, sc(lathe([[.046, -.22], [.046, -.255]], 12)), MAT({map: TX.zari, roughness: .45, metalness: .3}));
        add(a.upper, sc(lathe([[.036, -.25], [.034, -.27]], 10)), skin);
      } else if (def.kind === 'lehenga') {
        add(a.upper, sc(lathe([[.048, .01], [.046, -.08], [.042, -.27]], 12)), skin);
        add(a.upper, sc(lathe([[.05, .01], [.049, -.07]], 12)), legMats.sleeve);
      } else if (def.kind === 'gown') add(a.upper, sc(lathe([[.046, .01], [.044, -.1], [.038, -.27]], 12)), skin);
      else add(a.upper, sc(lathe([[.062, .02], [.058, -.1], [.05, -.27]], 12)), legMats.coat);
      const foreMat = man ? legMats.coat : skin;
      add(a.fore, sc(lathe([[man ? .05 : .035, .01], [man ? .045 : .032, -.12], [man ? .042 : .027, -.24]], 12)), foreMat);
      if (!man) { const cols = def.id === 'pmg' ? [0x0d5a2a, 0xa3101c, 0xc9a050, 0xa3101c, 0x0d5a2a] : [0xc9a050, 0xc9a050]; cols.forEach((c, i) => { const b = add(a.fore, sc(new THREE.TorusGeometry(.034, .006, 6, 14)), c === 0xc9a050 ? gold : MAT({color: c, roughness: .3, metalness: .2}), false); b.position.y = (-.19 - i * .011) * S; b.rotation.x = PI / 2; }); }
      else { const cuff = add(a.fore, sc(new THREE.CylinderGeometry(.033, .033, .02, 10)), MAT({color: 0xf2efe8, roughness: .6}), false); cuff.position.y = -.235 * S; }
      const hand = add(a.hand, new THREE.CapsuleGeometry(.02 * S, .075 * S, 4, 8), skin); hand.position.y = -.06 * S; hand.scale.set(1.3, 1, .5);
      return a;
    });

    // ----- cloth: nauvari pallu and front pleats, dupattas and stoles -----
    const lp = new V3();
    const anchorRow = (grp, a, b) => out => { for (let i = 0; i < out.length; i++) { lp.lerpVectors(a, b, i / (out.length - 1)); grp.localToWorld(out[i].copy(lp)); } };
    if (def.kind === 'nauvari') {
      const pm = MAT({map: TX.zari, roughness: .45, metalness: .25, side: THREE.DoubleSide});
      cloths.push(new Cloth(4, 14, .3 * S, 1.12 * S, pm, anchorRow(spine, new V3(.03, .37, -.105).multiplyScalar(S), new V3(.18, .39, -.05).multiplyScalar(S))));
      const fm = MAT({map: TX.zari, roughness: .45, metalness: .25, side: THREE.DoubleSide}); fm.map = TX.zari.clone(); fm.map.repeat.set(1, .3); fm.map.needsUpdate = true;
      cloths.push(new Cloth(3, 8, .15 * S, .5 * S, fm, anchorRow(pelvis, new V3(-.07, .09, .175).multiplyScalar(S), new V3(.07, .09, .175).multiplyScalar(S))));
      // the pallu crossing the blouse from the right waist up over the left shoulder
      const pts = [[-.12, -.02], [-.07, .08], [-.01, .17], [.05, .26], [.1, .34], [.14, .39]].map(([x, y]) => { const r = y < .2 ? .14 : .15, z = Math.sqrt(Math.max(0, r * r - x * x)) * .8 + .016; return new V3(x, y, z).multiplyScalar(S); });
      pts.push(new V3(.15, .41, 0).multiplyScalar(S), new V3(.12, .38, -.1).multiplyScalar(S));
      const curve = new THREE.CatmullRomCurve3(pts), seg = 30, pos = [], uv = [], idx = [];
      for (let i = 0; i <= seg; i++) {
        const t = i / seg, p = curve.getPoint(t), tg = curve.getTangent(t), out = new V3(p.x, 0, p.z).normalize(), side = new V3().crossVectors(tg, out).normalize().multiplyScalar(.075 * S);
        pos.push(p.x + side.x, p.y + side.y, p.z + side.z, p.x - side.x, p.y - side.y, p.z - side.z); uv.push(0, 1 - t * .4, 1, 1 - t * .4);
        if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
      const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); rg.setIndex(idx); rg.computeVertexNormals();
      add(spine, rg, pm);
    } else if (def.kind === 'lehenga') {
      const dm = MAT({map: fabricTex(def.dupatta, '#f3dc96', {hem: .06, w: 256, h: 512}), roughness: .5, side: THREE.DoubleSide, transparent: false});
      cloths.push(new Cloth(4, 13, .36 * S, 1.15 * S, dm, anchorRow(spine, new V3(.02, .37, -.11).multiplyScalar(S), new V3(.17, .39, -.04).multiplyScalar(S))));
    } else if (def.stole) {
      const sm = MAT({map: fabricTex(def.stole, '#e2c070', {hem: .05, w: 256, h: 512}), roughness: .5, side: THREE.DoubleSide});
      cloths.push(new Cloth(3, 12, .26 * S, 1.0 * S, sm, anchorRow(spine, new V3(-.17, .4, .02).multiplyScalar(S), new V3(-.08, .41, -.1).multiplyScalar(S))));
    }
    cloths.forEach(c => root.add(c.mesh));
    root.traverse(o => { if (o.isMesh) o.material.transparent = false; });
    group.add(root); root.visible = false;
    return {def, P, root, pelvis, spine, neck, head, legs, arms, skirt, cloths, mats, active: false, fade: 0};
  }

  const models = CAST.map(makeModel);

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
    const R = m.R = ROUTES[m.def.side], P = m.P;
    Object.assign(m, {active: true, d: 0, v: 0, life: 0, phase: 'walk', posed: false, poseT: 0, pw: 0, swing: -1, lastLand: 0, clock: 0, sway: 0, py: null, roll: 0, gy: 0});
    m.feet = [1, -1].map(side => ({side, d: side > 0 ? .04 : -.04, lat: side * P.stance, h: R.h(0), pitch: 0, u: 0}));
    m.root.visible = true; place(m, 0); m.cloths.forEach(c => c.reset()); place(m, 0);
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
      f.h = fr.h + (to.h - fr.h) * (down ? sstep(.35, 1, u) : sstep(0, .55, u)) + (onStairs ? .09 : P.man ? .06 : .075) * Math.sin(PI * u) * (to.moving ? 1 : .6);
      f.pitch = to.moving ? lerp(fr.pitch, -.22, sstep(0, .9, u)) : lerp(fr.pitch, 0, u);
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
  function place(m, dt) {
    const R = m.R, P = m.P, S = P.S;
    R.at(m.d, tmp); const yaw = Math.atan2(tmp.tx, tmp.tz);
    // feet / ankles
    const ank = m.feet.map(f => ankleOf(m, f, new V3()));
    // pelvis sway towards the supporting foot
    const sup = m.swing >= 0 ? m.feet[1 - m.swing] : null;
    const swTarget = sup ? sup.lat * .55 + sup.side * P.hipSway : (m.feet[0].lat + m.feet[1].lat) * .5;
    m.sway = dt ? m.sway + (swTarget - m.sway) * Math.min(1, dt * 8) : swTarget;
    const px = tmp.x + tmp.tz * m.sway, pz = tmp.z - tmp.tx * m.sway;
    // pelvis height from the legs: as high as every planted leg allows (inverted-pendulum rise and fall)
    let yT = Infinity; const Lg = (P.l1 + P.l2) * .992;
    m.feet.forEach((f, i) => { if (i === m.swing && f.u > .05 && f.u < .95) return; const hx = px + tmp.tz * f.side * P.hipW, hz = pz - tmp.tx * f.side * P.hipW, dh = Math.hypot(hx - ank[i].x, hz - ank[i].z); yT = Math.min(yT, ank[i].y + Math.sqrt(Math.max(0, Lg * Lg - dh * dh))); });
    yT = Math.min(yT, Math.min(ank[0].y, ank[1].y) + Lg * (m.v > .3 ? .972 : .99)) - .006;   // a soft knee at mid-stance flattens the bob
    m.py = m.py == null || !dt ? yT : m.py + (yT - m.py) * Math.min(1, dt * 22);
    // pelvis rotation: catwalk hip roll and twist, upper body counter-rotates
    const fl = m.feet[0].d - m.feet[1].d, Lr = P.L;
    const gy = -.13 * clamp(fl / Lr, -1, 1) * (P.man ? .7 : 1);
    const rollT = m.swing >= 0 && m.feet[m.swing].to.moving ? -m.feet[m.swing].side * P.hipRoll * Math.sin(PI * m.feet[m.swing].u) : 0;
    m.roll = dt ? m.roll + (rollT - m.roll) * Math.min(1, dt * 14) : rollT;
    const pw = m.pw, turn = m.def.side * .3 * pw;
    e.set(.03 + clamp(-m.acc || 0, -1, 1) * .02, yaw + gy + turn * .4, m.roll); m.pelvis.position.set(px, m.py, pz); m.pelvis.quaternion.setFromEuler(e);
    m.spine.rotation.set(-.02, -gy * (P.man ? .9 : .7) + turn * .35, -m.roll * .8 + (m.def.id === 'pmg' ? -m.def.side * .05 * pw : 0), 'YXZ');
    m.neck.rotation.set(.03, -gy * .25, -m.roll * .2, 'YXZ');
    m.head.rotation.set(-.04 * pw, turn * .45, m.roll * .05 + m.def.side * .06 * pw, 'YXZ');
    if (m.skirt) { m.skirtA = (m.skirtA || 0) + ((m.acc || 0) * .05 - (m.skirtA || 0)) * Math.min(1, dt * 4); m.skirt.rotation.set(-.04 * clamp(m.v, 0, 1.3) - m.skirtA, -gy * .3, -m.roll * .7); }
    m.root.updateMatrixWorld(true);
    fwd.set(Math.sin(yaw + gy), 0, Math.cos(yaw + gy));
    // legs (IK)
    m.legs.forEach((g, i) => {
      const f = m.feet[i]; m.pelvis.localToWorld(hipW.set(f.side * P.hipW, 0, 0));
      pole.copy(fwd).addScaledVector(UP, .1); ik(hipW, ank[i], P.l1, P.l2, pole, knee);
      orient(g.thigh, hipW, knee, fwd); orient(g.shin, knee, ank[i], fwd);
      R.at(f.d, tmp2); const fy = Math.atan2(tmp2.tx, tmp2.tz) + f.side * P.out;
      e.set(f.pitch, fy, 0); g.foot.position.copy(ank[i]); g.foot.quaternion.setFromEuler(e);
      g.hip = hipW.clone(); g.knee = knee.clone(); g.ank = ank[i];
    });
    // arms (IK): natural swing opposite to the legs, PMG puts a hand on her hip when she poses
    const right = new V3(-fwd.z, 0, fwd.x);
    m.arms.forEach((a, i) => {
      m.spine.localToWorld(sh.set(a.side * P.shW, .335 * S, -.005 * S));
      const legF = m.feet[1 - i], sw = clamp((legF.d - m.d) / (P.L * .6), -1, 1) * P.armSwing * clamp(m.v / P.v0 + .15, 0, 1);
      const out = a.side > 0 ? -1 : 1;    // sign of the outward direction along the right vector
      wrist.copy(sh).addScaledVector(UP, -(P.ua + P.fa) * .93).addScaledVector(fwd, sw + .02).addScaledVector(right, out * (P.man ? .06 : m.def.kind === 'nauvari' ? .06 : .035));
      wrist.y += sw * sw * .5;
      pole.copy(fwd).multiplyScalar(-1).addScaledVector(right, out * .25);
      const hp = (m.def.id === 'pmg' || (!P.man && i === 0)) ? (a.side === m.def.side ? 0 : pw) : 0;
      if (hp > 0) {
        m.pelvis.localToWorld(elbow.set(a.side * .17 * S, .1 * S, -.01 * S));
        wrist.lerp(elbow, hp); pole.lerp(new V3().copy(right).multiplyScalar(out).addScaledVector(fwd, -.5), hp);
      }
      ik(sh, wrist, P.ua, P.fa, pole, elbow);
      orient(a.upper, sh, elbow, fwd); orient(a.fore, elbow, wrist, fwd);
      a.hand.position.copy(wrist); a.hand.quaternion.copy(a.fore.quaternion);
    });
  }
  function colliders(m) {
    const P = m.P, S = P.S, cs = m._cols || (m._cols = Array.from({length: 7}, () => ({a: new V3(), b: new V3(), r: 0})));
    m.pelvis.localToWorld(cs[0].a.set(0, -.02 * S, 0)); m.spine.localToWorld(cs[0].b.set(0, .3 * S, -.01 * S)); cs[0].r = (P.man ? .15 : .128) * S;
    m.pelvis.localToWorld(cs[1].a.set(.08 * S, -.04 * S, 0)); m.pelvis.localToWorld(cs[1].b.set(-.08 * S, -.04 * S, 0)); cs[1].r = (m.def.kind === 'nauvari' ? .15 : .14) * S;
    m.legs.forEach((g, i) => { cs[2 + i * 2].a.copy(g.hip); cs[2 + i * 2].b.copy(g.knee); cs[2 + i * 2].r = .105 * S; cs[3 + i * 2].a.copy(g.knee); cs[3 + i * 2].b.copy(g.ank); cs[3 + i * 2].r = .085 * S; });
    if (m.skirt) { cs[6].a.copy(m.pelvis.position).y -= .6 * S; cs[6].b.copy(m.pelvis.position).y -= .85 * S; cs[6].r = .35 * S; } else cs[6].r = 0;
    return cs;
  }
  function stepModel(m, dt) {
    const R = m.R, P = m.P;
    m.clock += dt; m.life += dt;
    // speed: catwalk pace, slower down the stairs, a clean stop for the pose at the end of the arm
    let vt = P.v0;
    if (m.d > R.dStair - .9 && m.d < R.dStairEnd + .3) vt = .6;
    if (m.phase === 'walk' && !m.posed) { const rem = R.dPose - m.d; vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * .9 * rem))); if (rem < .02) { m.phase = 'pose'; m.poseT = 0; } }
    if (m.phase === 'pose') { vt = 0; m.poseT += dt; if (m.poseT > 3.2) { m.phase = 'walk'; m.posed = true; } }
    const v0 = m.v; m.v += clamp(vt - m.v, -2.2 * dt, 1.1 * dt); if (m.phase === 'pose') m.v = Math.max(0, Math.min(m.v, .3)); m.acc = (m.v - v0) / (dt || 1);
    m.d = Math.min(R.len, m.d + m.v * dt);
    const pwT = m.phase === 'pose' && m.poseT > .35 && m.poseT < 2.7 ? 1 : 0; m.pw += (pwT - m.pw) * Math.min(1, dt * 3.5);
    plan(m, dt); place(m, dt);
    const cols = colliders(m);
    for (const c of m.cloths) c.step(dt, cols, R.h(m.d));
    const a = Math.min(1, m.life / .9) * clamp((R.len - m.d) / 1.8, 0, 1); setFade(m, a);
    if (m.d >= R.len - .01) { m.active = false; m.root.visible = false; }
  }

  /* ---------------- show schedule: PMG opens, then one model every few seconds ---------------- */
  let t = 0, next = 0, idx = 0;
  const GAP = 9.5;
  function reset() { t = 0; next = 0; idx = 0; models.forEach(m => { m.active = false; m.root.visible = false; }); }
  function update(dt, force) {
    if (!group.visible || (api.paused && !force)) return;
    dt = Math.min(dt, 1 / 20); t += dt;
    if (t >= next) { const m = models[idx]; if (!m.active) { spawn(m); idx = (idx + 1) % models.length; next = t + GAP; } }
    for (const m of models) if (m.active) stepModel(m, dt);
  }
  const pmg = models[0];
  const api = {
    group, models, reset, update, paused: false,
    setActive(on) { if (on && !group.visible) reset(); group.visible = on; if (!on) reset(); },
    lead() { return pmg.active ? {head: pmg.head.getWorldPosition(new V3()), pos: pmg.pelvis.position.clone(), dir: (pmg.R.at(pmg.d, tmp), new V3(tmp.tx, 0, tmp.tz)), d: pmg.d, life: pmg.life} : null; }
  };
  return api;
}
