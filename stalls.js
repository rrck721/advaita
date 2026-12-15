/* Raja Rani product stall pieces and box-office designs, built from simple shapes.
   Every piece stands on its own footprint: origin at floor level in the middle, front towards +z.
   build(kind, type, len) returns {group, w, d}: w along x, d along z. */
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

const PI = Math.PI;
const TEAL = 0x004d53, CREAM = 0xfef3e0;

export const TABLE_TYPES = {
  display: {name: 'Product table', sub: 'cloth, logo front', lens: [1.2, 1.8, 2.4, 3]},
  round: {name: 'Round table', sub: '1.2 m across'},
  showcase: {name: 'Glass showcase', sub: 'lit counter', lens: [1.2, 1.8, 2.4]},
  booth: {name: 'Stall booth', sub: 'back wall + table', lens: [2.4, 3, 4]},
  rack: {name: 'Garment rack', sub: 'hanging outfits', lens: [1.2, 1.8, 2.4]}
};
export const BOX_TYPES = {
  kiosk: {name: 'Ticket kiosk', sub: 'cabin, one window'},
  counter: {name: 'Desk + backdrop', sub: 'open counter, queue lanes'},
  twin: {name: 'Twin-window cabin', sub: 'marquee sign'},
  pod: {name: 'Round pod', sub: 'counter ring, sign tower'}
};

let MAT = null, logo = {cream: null, teal: null};
const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
export async function loadStallArt() {
  const [c, t] = await Promise.all([loadImg('brand/logo-cream.svg'), loadImg('brand/logo-teal.svg')]);
  logo = {cream: c, teal: t};
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const LOGO_W = 10684, LOGO_H = 2000;
function drawLogo(g, img, cx, cy, w) { if (!img) return; const h = w * LOGO_H / LOGO_W; g.drawImage(img, cx - w / 2, cy - h / 2, w, h); }
function textTex(text, {bg = '#004d53', fg = '#fef3e0', w = 1024, h = 256, font = '600 150px "Bodoni Moda", Georgia, serif', border = '#c9a35a'} = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    if (border) { g.strokeStyle = border; g.lineWidth = h * .05; g.strokeRect(h * .06, h * .06, w - h * .12, h - h * .12); }
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font;
    let size = parseInt(font.match(/(\d+)px/)[1]); while (g.measureText(text).width > w * .84 && size > 20) { size -= 6; g.font = font.replace(/\d+px/, size + 'px'); }
    g.fillText(text, w / 2, h / 2 + size * .04);
  });
}
function materials() {
  if (MAT) return MAT;
  const P = o => new THREE.MeshPhysicalMaterial(o), S = o => new THREE.MeshStandardMaterial(o);
  // a fine woven look for table cloth
  const weave = canvasTex(128, 128, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128); for (let i = 0; i < 128; i += 2) { g.fillStyle = `rgba(0,0,0,${.05 + Math.random() * .05})`; g.fillRect(i, 0, 1, 128); g.fillRect(0, i, 128, 1); } });
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping; weave.repeat.set(6, 6);
  MAT = {
    teal: P({color: TEAL, roughness: .85, sheen: .6, sheenRoughness: .5, sheenColor: 0x2f8a90, map: weave}),
    cream: P({color: CREAM, roughness: .7, sheen: .3, sheenColor: 0xffffff}),
    creamGloss: P({color: CREAM, roughness: .25, clearcoat: .6}),
    gold: S({color: 0xc9a35a, metalness: .9, roughness: .28}),
    white: P({color: 0xf6f4f0, roughness: .35, clearcoat: .4}),
    black: S({color: 0x161616, roughness: .5, metalness: .2}),
    steel: S({color: 0xb8bcc2, metalness: .9, roughness: .25}),
    wood: S({color: 0x8a5a36, roughness: .6}),
    glass: P({color: 0xdfeff2, roughness: .03, metalness: 0, transparent: true, opacity: .22, depthWrite: false, side: THREE.DoubleSide}),
    glow: S({color: 0x111111, emissive: 0xfff1d6, emissiveIntensity: 2.2}),
    bulb: S({color: 0x222222, emissive: 0xffd27a, emissiveIntensity: 3}),
    screen: S({color: 0x0b0b0b, emissive: 0x7fb3ff, emissiveIntensity: .8, roughness: .3}),
    rope: S({color: TEAL, roughness: .6}),
    moss: S({color: 0x4f6b2c, roughness: 1})
  };
  MAT.logoPanel = S({map: canvasTex(1024, 512, (g, w, h) => { g.fillStyle = '#004d53'; g.fillRect(0, 0, w, h); drawLogo(g, logo.cream, w / 2, h / 2, w * .78); }), roughness: .8});
  MAT.logoWall = S({map: canvasTex(2048, 1024, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#fef3e0'); gr.addColorStop(1, '#f3e2c4'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#004d53'; g.fillRect(0, h * .78, w, h * .22); g.fillStyle = '#c9a35a'; g.fillRect(0, h * .77, w, h * .012);
    drawLogo(g, logo.teal, w / 2, h * .42, w * .72);
    g.fillStyle = '#fef3e0'; g.font = '500 64px Jost, "Helvetica Neue", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PRODUCTS  ·  KITS  ·  FABRICS', w / 2, h * .89);
  }), roughness: .75});
  MAT.standee = S({map: canvasTex(256, 384, (g, w, h) => { g.fillStyle = '#fef3e0'; g.fillRect(0, 0, w, h); g.fillStyle = '#004d53'; g.fillRect(0, 0, w, h * .1); g.fillRect(0, h * .9, w, h * .1); drawLogo(g, logo.teal, w / 2, h * .45, w * .9); g.fillStyle = '#004d53'; g.font = '600 26px Jost, sans-serif'; g.textAlign = 'center'; g.fillText('SCAN TO SHOP', w / 2, h * .7); g.fillRect(w * .38, h * .74, w * .24, w * .24); g.fillStyle = '#fef3e0'; for (let i = 0; i < 40; i++) g.fillRect(w * .38 + Math.floor(Math.random() * 8) * w * .03, h * .74 + Math.floor(Math.random() * 8) * w * .03, w * .03, w * .03); }), roughness: .5});
  MAT.boxOffice = S({map: textTex('BOX OFFICE'), emissive: 0xffffff, emissiveIntensity: .35, emissiveMap: null});
  MAT.boxOffice.emissiveMap = MAT.boxOffice.map;
  MAT.tickets = S({map: textTex('TICKETS'), emissive: 0xffffff, emissiveIntensity: .35}); MAT.tickets.emissiveMap = MAT.tickets.map;
  MAT.awning = S({map: canvasTex(256, 64, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#fef3e0' : '#004d53'; g.fillRect(i * w / 8, 0, w / 8, h); } }), roughness: .8, side: THREE.DoubleSide});
  MAT.kioskWall = S({map: canvasTex(1024, 512, (g, w, h) => { g.fillStyle = '#004d53'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(201,163,90,.55)'; g.lineWidth = 3; for (let x = 0; x < w; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } drawLogo(g, logo.cream, w / 2, h * .5, w * .6); }), roughness: .7});
  return MAT;
}

const FAB = [0xb0213b, 0xe08a2e, 0x2a6fb0, 0x8e3b8f, 0x1f7a52, 0xd94f7c, 0xf2c14e, 0x3b3b8f, 0xc85a3a, 0x0f6d73];
function builder() {
  const g = new THREE.Group();
  const add = (geo, mat, x = 0, y = 0, z = 0, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = !mat.transparent; m.receiveShadow = true; g.add(m); return m; };
  const box = (w, h, d, mat, x, y, z, ry = 0, r = 0) => add(r ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d), mat, x, y + h / 2, z, ry);
  const cyl = (r0, r1, h, mat, x, y, z, seg = 24) => add(new THREE.CylinderGeometry(r0, r1, h, seg), mat, x, y + h / 2, z);
  const plane = (w, h, mat, x, y, z, ry = 0) => { const m = add(new THREE.PlaneGeometry(w, h), mat, x, y, z, ry); m.castShadow = false; return m; };
  return {g, add, box, cyl, plane};
}
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const fabMat = {}; const fab = c => fabMat[c] ||= new THREE.MeshPhysicalMaterial({color: c, roughness: .8, sheen: .7, sheenRoughness: .4, sheenColor: new THREE.Color(c).lerp(new THREE.Color(1, 1, 1), .5)});

/* products on a table top: folded fabric stacks, Raja Rani boxes and a scan-to-shop standee */
function products(b, len, y, depth = .6, standee = true) {
  const M = materials(), n = Math.max(2, Math.floor(len / .45));
  for (let i = 0; i < n; i++) {
    const x = -len / 2 + .3 + (len - .6) * (n > 1 ? i / (n - 1) : .5);
    if (standee && Math.abs(x) < .25 && len > 1) continue;
    if (i % 3 === 1) { for (let k = 0; k < 2; k++) b.box(.2, .13, .16, k ? M.cream : M.teal, x + (k ? .05 : -.05), y + k * .13, -.05 + k * .02, .1 * k, .01); }
    else { const h = 3 + Math.floor(rnd() * 4); for (let k = 0; k < h; k++) b.box(.34, .04, .25, fab(FAB[Math.floor(rnd() * FAB.length)]), x + (rnd() - .5) * .02, y + k * .04, (rnd() - .5) * .03 - depth * .1, (rnd() - .5) * .08, .012); }
  }
  if (standee && len > 1) { const s = b.plane(.26, .39, M.standee, 0, y + .23, -depth * .18); s.rotation.x = -.18; b.box(.28, .02, .12, M.gold, 0, y, -depth * .2); }
}
function displayTable(len) {
  const M = materials(), b = builder(), d = .75, h = .76;
  b.box(len, h - .02, d, M.teal, 0, .01, 0, 0, .015);                       // cloth falls to the floor
  b.box(len + .02, .03, d + .02, M.teal, 0, h - .03, 0, 0, .012);
  b.box(len + .02, .025, .01, M.gold, 0, h - .07, d / 2 + .012);          // gold trim
  const pw = Math.min(len * .7, 1.5); b.plane(pw, pw / 2, M.logoPanel, 0, .42, d / 2 + .012);
  products(b, len, h, d);
  return {group: b.g, w: len, d};
}
function roundTable() {
  const M = materials(), b = builder();
  b.cyl(.6, .64, .74, M.teal, 0, 0, 0, 48); b.cyl(.61, .61, .025, M.teal, 0, .74, 0, 48);
  b.add(new THREE.TorusGeometry(.615, .012, 6, 48).rotateX(PI / 2), M.gold, 0, .7, 0);
  b.plane(.7, .35, M.logoPanel, 0, .42, .645);
  for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2 + .3, x = Math.cos(a) * .36, z = Math.sin(a) * .36; for (let k = 0; k < 4; k++) b.box(.26, .04, .2, fab(FAB[(i * 3 + k) % FAB.length]), x, .765 + k * .04, z, -a + (rnd() - .5) * .1, .012); }
  const s = b.plane(.22, .33, M.standee, 0, .765 + .17, 0); s.rotation.y = 0;
  return {group: b.g, w: 1.3, d: 1.3};
}
function showcase(len) {
  const M = materials(), b = builder(), d = .6, H = 1.02;
  b.box(len, .32, d, M.white, 0, 0, 0, 0, .02); b.box(len - .04, .05, d - .04, M.black, 0, 0, 0);
  b.box(len, .02, d, M.gold, 0, .32, 0);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.box(.025, H - .34, .025, M.gold, x * (len / 2 - .013), .34, z * (d / 2 - .013));
  b.box(len, .02, d, M.glass, 0, H - .02, 0);
  b.box(len, .012, .012, M.gold, 0, H - .012, d / 2 - .006); b.box(len, .012, .012, M.gold, 0, H - .012, -d / 2 + .006);
  for (const z of [d / 2 - .005, -d / 2 + .005]) b.plane(len - .03, H - .36, M.glass, 0, .34 + (H - .36) / 2, z);
  for (const x of [len / 2 - .005, -len / 2 + .005]) b.plane(d - .03, H - .36, M.glass, x, .34 + (H - .36) / 2, 0, PI / 2);
  b.box(len - .06, .015, .02, M.glow, 0, H - .05, 0);                         // LED strip under the lid
  b.box(len - .06, .015, d - .1, M.glass, 0, .66, 0);                         // middle glass shelf
  for (let x = -len / 2 + .22; x < len / 2 - .15; x += .34) { b.box(.24, .035, .18, fab(FAB[Math.floor(rnd() * FAB.length)]), x, .34, 0, .2, .01); b.box(.14, .1, .1, rnd() < .5 ? M.teal : M.cream, x, .675, 0, -.2, .01); }
  return {group: b.g, w: len, d};
}
function booth(len) {
  const M = materials(), b = builder(), D = 2.2, H = 2.5;
  b.box(len, .05, D, M.teal, 0, 0, 0);                                          // carpet platform
  b.box(len, .03, .04, M.gold, 0, 0, D / 2 - .02);
  b.box(len, H, .06, M.white, 0, .05, -D / 2 + .03);
  b.plane(len - .04, H - .05, M.logoWall, 0, .05 + H / 2, -D / 2 + .061);
  for (const sx of [-1, 1]) { b.box(.06, H, 1.1, M.white, sx * (len / 2 - .03), .05, -D / 2 + .55); b.box(.07, .05, 1.1, M.gold, sx * (len / 2 - .03), H + .05, -D / 2 + .55); }
  b.box(len, .05, .07, M.gold, 0, H + .05, -D / 2 + .03);
  for (let x = -len / 2 + .5; x < len / 2; x += (len - 1) / 2 || 1) {           // arm spotlights over the wall
    b.box(.03, .03, .45, M.black, x, H + .02, -D / 2 + .25); const s = b.cyl(.05, .07, .14, M.black, x, H - .1, -D / 2 + .47); s.rotation.x = .5;
  }
  const t = displayTable(Math.max(1.2, len - .8)); t.group.position.set(0, .05, .35); b.g.add(t.group);
  const r = rack(1.2); r.group.position.set(-len / 2 + .75, .05, -D / 2 + .5); r.group.rotation.y = .25; r.group.scale.setScalar(.9); b.g.add(r.group);
  return {group: b.g, w: len, d: D};
}
function garment(col) {
  const m = fab(col), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(.17, .27, .95, 4, 1).rotateY(PI / 4), m); body.scale.set(1, 1, .14); body.position.y = -.58; body.castShadow = true; g.add(body);
  const sh = new THREE.Mesh(new RoundedBoxGeometry(.4, .07, .05, 2, .02), m); sh.position.y = -.12; sh.castShadow = true; g.add(sh);
  const hook = new THREE.Mesh(new THREE.TorusGeometry(.03, .005, 4, 12, PI * 1.4), materials().steel); hook.position.y = -.03; g.add(hook);
  return g;
}
function rack(len) {
  const M = materials(), b = builder(), H = 1.62;
  for (const sx of [-1, 1]) { b.cyl(.016, .016, H, M.gold, sx * len / 2, 0, 0, 10); b.box(.04, .03, .5, M.gold, sx * len / 2, 0, 0); }
  const bar = b.add(new THREE.CylinderGeometry(.016, .016, len, 10).rotateZ(PI / 2), M.gold, 0, H, 0); bar.castShadow = true;
  const n = Math.max(3, Math.floor(len / .17));
  for (let i = 0; i < n; i++) { const gm = garment(FAB[(i * 7) % FAB.length]); gm.position.set(-len / 2 + .12 + (len - .24) * i / (n - 1), H, 0); gm.rotation.y = PI / 2 + (rnd() - .5) * .15; b.g.add(gm); }
  return {group: b.g, w: len + .1, d: .55};
}

/* ---------- box offices ---------- */
function stool(b, x, z) { const M = materials(); b.cyl(.2, .2, .05, M.black, x, .7, z); b.cyl(.025, .025, .7, M.steel, x, 0, z, 8); b.cyl(.22, .22, .02, M.steel, x, 0, z); }
function laptop(b, x, y, z, ry = 0) { const M = materials(); b.box(.32, .015, .22, M.black, x, y, z, ry); const l = b.box(.32, .21, .012, M.screen, x - Math.sin(ry) * .11, y + .01, z - Math.cos(ry) * .11, ry); l.rotation.x = -.25; }
function stanchions(b, x0, x1, z0, z1, lanes = 2) {
  const M = materials(), posts = [];
  for (let i = 0; i <= lanes; i++) { const x = x0 + (x1 - x0) * i / lanes; for (const z of [z0, z1]) { b.cyl(.025, .025, .95, M.gold, x, 0, z, 10); b.cyl(.16, .17, .03, M.gold, x, 0, z, 20); b.add(new THREE.SphereGeometry(.04, 10, 8), M.gold, x, .97, z); } posts.push(x); }
  for (const x of posts) { const len = Math.abs(z1 - z0), c = new THREE.CatmullRomCurve3([new THREE.Vector3(x, .9, z0), new THREE.Vector3(x, .72, (z0 + z1) / 2), new THREE.Vector3(x, .9, z1)]); b.add(new THREE.TubeGeometry(c, 16, .018, 6), M.rope); if (!len) continue; }
}
function kiosk() {
  const M = materials(), b = builder(), W = 2.4, D = 1.8, H = 2.45;
  b.box(W, .1, D, M.black, 0, 0, 0);
  b.box(W, 1.05, D, M.teal, 0, .1, 0, 0, .02);                                // lower body
  b.plane(W * .8, W * .4, M.kioskWall, 0, .6, D / 2 + .002);
  // upper walls with the front window
  b.box(.06, H - 1.15, D, M.teal, -W / 2 + .03, 1.15, 0); b.box(.06, H - 1.15, D, M.teal, W / 2 - .03, 1.15, 0); b.box(W, H - 1.15, .06, M.teal, 0, 1.15, -D / 2 + .03);
  b.box(.5, H - 1.15, .06, M.teal, -W / 2 + .25, 1.15, D / 2 - .03); b.box(.5, H - 1.15, .06, M.teal, W / 2 - .25, 1.15, D / 2 - .03);
  b.box(W - 1, .35, .06, M.teal, 0, H - .35, D / 2 - .03);
  b.plane(W - 1, H - 1.5, M.glass, 0, 1.15 + (H - 1.5) / 2, D / 2 - .03);
  b.box(W - .9, .04, .3, M.creamGloss, 0, 1.15, D / 2 + .1);                // ticket ledge
  b.box(W - 1, .04, .04, M.gold, 0, 1.15, D / 2 - .02); b.box(W - 1, .04, .04, M.gold, 0, H - .39, D / 2 - .02);
  for (const sx of [-1, 1]) b.box(.04, H - 1.54, .04, M.gold, sx * (W / 2 - .5), 1.15, D / 2 - .02);
  b.box(W + .25, .12, D + .25, M.cream, 0, H, 0, 0, .03); b.box(W + .27, .03, D + .27, M.gold, 0, H + .12, 0);
  const aw = b.add(new THREE.PlaneGeometry(W + .2, .55), M.awning, 0, H - .1, D / 2 + .32); aw.rotation.x = -1.05; aw.castShadow = true;
  b.box(1.9, .42, .08, M.black, 0, H + .15, D / 2 - .1); b.plane(1.84, .46, M.tickets, 0, H + .36, D / 2 - .055);
  stool(b, 0, -.2); laptop(b, .3, 1.19, D / 2 - .25, PI);
  return {group: b.g, w: W + .3, d: 2.95};
}
function counterDesk() {
  const M = materials(), b = builder(), W = 4.2, D = 3.6;
  const back = -D / 2 + .05;
  b.box(W, 2.6, .1, M.white, 0, 0, back); b.plane(W - .06, 2.2, M.logoWall, 0, 1.35, back + .051);
  b.box(W, .32, .12, M.teal, 0, 2.6, back); b.plane(W * .55, .28, M.boxOffice, 0, 2.76, back + .062);
  // curved front counter
  // shape y becomes -z once turned flat, so arcs round -PI/2 bulge to the front
  const shape = new THREE.Shape(); const R0 = 6, a = .3, cz = back + 1.6 - R0, A = -PI / 2;
  shape.absarc(0, 0, R0, A - a, A + a, false); shape.absarc(0, 0, R0 - .62, A + a, A - a, true);
  const geo = new THREE.ExtrudeGeometry(shape, {depth: 1.04, bevelEnabled: false, curveSegments: 24}).rotateX(-PI / 2);
  b.add(geo, M.white, 0, 0, cz);
  const top = new THREE.ExtrudeGeometry(shape, {depth: .04, bevelEnabled: true, bevelSize: .02, bevelThickness: .01, bevelSegments: 2, curveSegments: 24}).rotateX(-PI / 2);
  b.add(top, M.creamGloss, 0, 1.04, cz);
  const kick = new THREE.Shape(); kick.absarc(0, 0, R0 + .005, A - a, A + a, false); kick.absarc(0, 0, R0 - .02, A + a, A - a, true);
  b.add(new THREE.ExtrudeGeometry(kick, {depth: .08, bevelEnabled: false, curveSegments: 24}).rotateX(-PI / 2), M.gold, 0, .02, cz);
  const band = new THREE.Shape(); band.absarc(0, 0, R0 + .006, A - a * .9, A + a * .9, false); band.absarc(0, 0, R0 - .01, A + a * .9, A - a * .9, true);
  b.add(new THREE.ExtrudeGeometry(band, {depth: .26, bevelEnabled: false, curveSegments: 24}).rotateX(-PI / 2), M.teal, 0, .6, cz);
  const deskZ = cz + R0 - .31;
  for (const x of [-.9, .9]) { laptop(b, x, 1.08, deskZ - .05, PI + x * .1); stool(b, x, deskZ - .75); }
  stanchions(b, -1.6, 1.6, deskZ + .9, D / 2 - .1, 3);
  return {group: b.g, w: W, d: D + .15};
}
function twinCabin() {
  const M = materials(), b = builder(), W = 4, D = 2, H = 2.6;
  b.box(W, .1, D, M.black, 0, 0, 0);
  b.box(W, 1.05, D, M.cream, 0, .1, 0, 0, .02); b.box(W + .01, .12, D + .01, M.teal, 0, .1, 0);
  b.box(W + .01, .03, D + .01, M.gold, 0, 1.12, 0);
  b.box(.06, H - 1.15, D, M.cream, -W / 2 + .03, 1.15, 0); b.box(.06, H - 1.15, D, M.cream, W / 2 - .03, 1.15, 0); b.box(W, H - 1.15, .06, M.cream, 0, 1.15, -D / 2 + .03);
  const win = 1.1, xs = [-.95, .95];
  let x = -W / 2; for (const c of xs) { b.box(c - win / 2 - x, H - 1.15, .06, M.cream, (x + c - win / 2) / 2, 1.15, D / 2 - .03); x = c + win / 2; }
  b.box(W / 2 - x, H - 1.15, .06, M.cream, (x + W / 2) / 2, 1.15, D / 2 - .03);
  for (const c of xs) {
    b.box(win, .35, .06, M.cream, c, H - .35, D / 2 - .03); b.plane(win, H - 1.5, M.glass, c, 1.15 + (H - 1.5) / 2, D / 2 - .03);
    b.box(win + .1, .04, .28, M.creamGloss, c, 1.15, D / 2 + .1);
    for (const sx of [-1, 1]) b.box(.04, H - 1.5, .05, M.gold, c + sx * win / 2, 1.15, D / 2 - .01);
    const aw = b.add(new THREE.PlaneGeometry(win + .3, .5), M.awning, c, H - .12, D / 2 + .25); aw.rotation.x = -1.1;
    stool(b, c, -.15); laptop(b, c, 1.19, D / 2 - .25, PI);
  }
  b.box(W + .3, .14, D + .3, M.teal, 0, H, 0, 0, .03); b.box(W + .32, .03, D + .32, M.gold, 0, H + .14, 0);
  // marquee sign with bulbs
  const SW = 2.8, SH = .7, sy = H + .2;
  b.box(SW, SH, .12, M.black, 0, sy, D / 2 - .3); b.plane(SW - .3, SH - .26, M.boxOffice, 0, sy + SH / 2, D / 2 - .239);
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(.025, 8, 6), M.bulb, 64); let k = 0; const o = new THREE.Object3D();
  const put = (bx, by) => { if (k >= 64) return; o.position.set(bx, by, D / 2 - .235); o.updateMatrix(); bulbs.setMatrixAt(k++, o.matrix); };
  for (let i = 0; i < 20; i++) { const t = -SW / 2 + .07 + (SW - .14) * i / 19; put(t, sy + .07); put(t, sy + SH - .07); }
  for (let i = 1; i < 5; i++) { const t = sy + .07 + (SH - .14) * i / 5; put(-SW / 2 + .07, t); put(SW / 2 - .07, t); }
  bulbs.count = k; b.g.add(bulbs);
  for (const sx of [-1, 1]) b.box(.05, .2, .05, M.black, sx * 1.1, H + .14, D / 2 - .3);
  return {group: b.g, w: W + .35, d: 3};
}
function pod() {
  const M = materials(), b = builder(), R = 1.3, r = .7, gap = .6;
  const ring = new THREE.Shape(); ring.absarc(0, 0, R, gap / 2 + PI / 2, PI / 2 - gap / 2 + PI * 2, false); ring.absarc(0, 0, r, PI / 2 - gap / 2 + PI * 2, gap / 2 + PI / 2, true);
  // the gap faces the back (-z): the ring is drawn in x/y and turned flat, so +y on the shape becomes -z
  b.add(new THREE.ExtrudeGeometry(ring, {depth: 1.02, bevelEnabled: false, curveSegments: 40}).rotateX(-PI / 2), M.white, 0, 0, 0);
  b.add(new THREE.ExtrudeGeometry(ring, {depth: .04, bevelEnabled: true, bevelSize: .02, bevelThickness: .01, bevelSegments: 2, curveSegments: 40}).rotateX(-PI / 2), M.creamGloss, 0, 1.02, 0);
  const band = new THREE.Shape(); band.absarc(0, 0, R + .006, gap / 2 + PI / 2, PI / 2 - gap / 2 + PI * 2, false); band.absarc(0, 0, R - .01, PI / 2 - gap / 2 + PI * 2, gap / 2 + PI / 2, true);
  b.add(new THREE.ExtrudeGeometry(band, {depth: .1, bevelEnabled: false, curveSegments: 40}).rotateX(-PI / 2), M.gold, 0, .02, 0);
  b.add(new THREE.ExtrudeGeometry(band, {depth: .3, bevelEnabled: false, curveSegments: 40}).rotateX(-PI / 2), M.teal, 0, .5, 0);
  b.cyl(.16, .16, 2.75, M.gold, 0, 0, 0, 16);
  b.box(.9, .55, .9, M.teal, 0, 2.75, 0, 0, .02);
  for (let i = 0; i < 4; i++) { const a = i * PI / 2; b.plane(.86, .43, M.tickets, Math.sin(a) * .452, 3.025, Math.cos(a) * .452, a); }
  for (const a of [-.9, 0, .9]) laptop(b, Math.sin(a) * 1.0, 1.06, Math.cos(a) * 1.0, a + PI);
  stool(b, -.3, -.1); stool(b, .3, .2);
  return {group: b.g, w: 2.7, d: 2.7};
}

export function buildPiece(kind, type, len) {
  materials(); seed = 11 + Math.round((len || 1) * 10) + type.length;
  if (kind === 'box') return ({kiosk, counter: counterDesk, twin: twinCabin, pod})[type]();
  return ({display: () => displayTable(len), round: roundTable, showcase: () => showcase(len), booth: () => booth(len), rack: () => rack(len)})[type]();
}
