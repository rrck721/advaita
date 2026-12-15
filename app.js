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
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {Reflector} from 'three/addons/objects/Reflector.js';
import {createRunway, loadGLB} from './runway.js';
import {rampSpecs, pieceDist} from './ramps.js';
import {createCrew} from './crew.js';
import {buildPiece, TABLE_TYPES, BOX_TYPES, loadStallArt} from './stalls.js';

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
const RAMP = {split: -7.2, armLen: 21.5, ah: Math.atan2(15.5, 15), RW: 2.4};   // the fashion runway: spine from the stage, splitting into a Y
const RAMPS = rampSpecs({cz: HC.z, x0: STAGE.x1});
const isRamp = k => k === 'ramp' || !!RAMPS[k];
let curRamp = null;                                    // the traced runway design in the ballroom now (null for the Y ramp)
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
/* tangent-space normal map from a texture's brightness, so flat surfaces catch the light */
function normalFrom(tex, strength = 2) {
  const src = tex.image, w = src.width, h = src.height, d = src.getContext('2d').getImageData(0, 0, w, h).data;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), out = g.createImageData(w, h), o = out.data;
  const H = (x, y) => { const i = (((y + h) % h) * w + (x + w) % w) * 4; return (d[i] + d[i + 1] + d[i + 2]) / 765; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = -(H(x + 1, y) - H(x - 1, y)) * strength, ny = (H(x, y + 1) - H(x, y - 1)) * strength, l = 1 / Math.hypot(nx, ny, 1), i = (y * w + x) * 4;
    o[i] = (nx * l * .5 + .5) * 255; o[i + 1] = (ny * l * .5 + .5) * 255; o[i + 2] = (l * .5 + .5) * 255; o[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = ANISO; return t;
}
/* cut-out texture: colour and mask are drawn separately so transparent edges keep their colour */
function alphaTex(w, h, draw) {
  const mk = mask => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h, mask); return g.getImageData(0, 0, w, h).data; };
  const s0 = seed, col = mk(false); seed = s0; const al = mk(true), d = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = col[i * 4]; d[i * 4 + 1] = col[i * 4 + 1]; d[i * 4 + 2] = col[i * 4 + 2]; d[i * 4 + 3] = al[i * 4]; }
  const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = ANISO; t.needsUpdate = true; return t;
}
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
/* extra realism inside the standard shader, driven by world position: tone variation, de-tiling, panel joints, wall grime, floor tiles, mown stripes, glass fresnel */
function enhance(m, f) {
  m.onBeforeCompile = sh => {
    const C = THREE.ShaderChunk, n = v => Number(v).toFixed(4);
    const sw = (chunk, a, b) => { if (!chunk.includes(a)) console.warn('shader chunk differs from the expected version:', a); return chunk.split(a).join(b); };
    sh.uniforms.macroMap = {value: TX.macro};
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;').replace('#include <project_vertex>', `#include <project_vertex>
  vec4 fxP = vec4( transformed, 1.0 ); vec3 fxNv = objectNormal;
  #ifdef USE_INSTANCING
    fxP = instanceMatrix * fxP; fxNv = mat3( instanceMatrix ) * fxNv;
  #endif
  vWP = ( modelMatrix * fxP ).xyz; vWN = mat3( modelMatrix ) * fxNv;`);
    let pre = 'vec3 fxN = normalize( vWN ); vec2 fxC = vWP.xz + vWP.y * vec2( .37, .61 ); float fxAlong = abs( fxN.x ) > .5 ? vWP.z : vWP.x; float fxWall = step( abs( fxN.y ), .5 );\n';
    let map = C.map_fragment, nrm = C.normal_fragment_maps, rgh = C.roughnessmap_fragment, ao = C.aomap_fragment, post = '', postR = '';
    if (f.sat != null) map = sw(map, 'diffuseColor *= sampledDiffuseColor;', `sampledDiffuseColor.rgb = mix( vec3( dot( sampledDiffuseColor.rgb, vec3( .2126, .7152, .0722 ) ) ), sampledDiffuseColor.rgb, ${n(f.sat)} ); diffuseColor *= sampledDiffuseColor;`);
    if (f.detile) {
      pre += `fxMix = smoothstep( .4, .6, texture2D( macroMap, fxC / ${n(f.detile)} + .23 ).r );\n`;
      map = sw(map, 'texture2D( map, vMapUv )', 'fxTex( map, vMapUv )'); nrm = sw(nrm, 'texture2D( normalMap, vNormalMapUv )', 'fxTex( normalMap, vNormalMapUv )');
      rgh = sw(rgh, 'texture2D( roughnessMap, vRoughnessMapUv )', 'fxTex( roughnessMap, vRoughnessMapUv )'); ao = sw(ao, 'texture2D( aoMap, vAoMapUv )', 'fxTex( aoMap, vAoMapUv )');
    }
    if (f.tiles) {
      const t = f.tiles, gw = n(t.gap);
      pre += `vec2 tP = ${t.wall ? 'vec2( fxAlong, vWP.y )' : 'vWP.xz'}; vec2 tS = vec2( ${n(t.x)}, ${n(t.y)} ); vec2 tq = tP / tS; vec2 tf = fract( tq ); float th = fxHash( floor( tq ) );
  vec2 te = min( tf, 1. - tf ) * tS; float taa = fwidth( tP.x ) + fwidth( tP.y );
  float tg = ( 1. - smoothstep( ${gw}, ${gw} + taa, min( te.x, te.y ) ) ) * ( 2. * ${gw} / ( 2. * ${gw} + taa ) );\n`;
      if (t.tex) {
        pre += `vec2 tuv = tf - .5; ${t.x === t.y ? 'if ( th > .5 ) tuv = vec2( -tuv.y, tuv.x ); ' : ''}if ( fract( th * 7.31 ) > .5 ) tuv = -tuv;
  tuv = ( tuv + .5 ) * tS / ${n(t.tex)} + vec2( th * 3.7, fract( th * 13.7 ) * 2.9 ); vec2 tdx = dFdx( tP ) / ${n(t.tex)}, tdy = dFdy( tP ) / ${n(t.tex)};\n`;
        map = sw(map, 'texture2D( map, vMapUv )', 'textureGrad( map, tuv, tdx, tdy )');
      }
      post += `diffuseColor.rgb *= ( 1. + ( th - .5 ) * ${n(t.vary)} ) * ( 1. - ${n(t.dark)} * tg );\n`;
      postR += `roughnessFactor = mix( roughnessFactor, ${n(t.rough)}, tg );\n`;
    }
    if (f.macro) { const [sc, lo, hi] = f.macro; post += `diffuseColor.rgb *= mix( ${n(lo)}, ${n(hi)}, texture2D( macroMap, fxC / ${n(sc)} ).r * .65 + texture2D( macroMap, fxC / ${n(sc * .23)} + .37 ).r * .35 );\n`; }
    if (f.joints) { const [jx, jy] = f.joints; post += `{ vec2 jd = ( .5 - abs( fract( vec2( fxAlong / ${n(jx)}, vWP.y / ${n(jy)} ) ) - .5 ) ) * vec2( ${n(jx)}, ${n(jy)} ); float jaa = fwidth( fxAlong ) + fwidth( vWP.y );
  diffuseColor.rgb *= 1. - .45 * ( 1. - smoothstep( .009, .009 + jaa, min( jd.x, jd.y ) ) ) * ( .018 / ( .018 + jaa ) ) * fxWall; }\n`; }
    if (f.grime) { const [gh, gk, y0] = f.grime; post += `{ float gn = texture2D( macroMap, vec2( fxAlong, vWP.y ) / 6.3 ).r;
  diffuseColor.rgb *= 1. - ${n(gk)} * smoothstep( ${n(gh)}, 0., vWP.y - ${n(y0)} ) * ( .45 + 1.1 * gn ) * fxWall;
  diffuseColor.rgb *= 1. - .06 * smoothstep( .5, .85, texture2D( macroMap, vec2( fxAlong * .13, vWP.y * .019 ) + .5 ).r ) * fxWall; }\n`; }
    if (f.stripes) { const [w, k] = f.stripes; post += `diffuseColor.rgb *= 1. + ${n(k)} * ( smoothstep( .46, .54, abs( fract( vWP.x / ${n(w * 2)} ) - .5 ) * 2. ) - .5 );\n`; }
    if (f.glaze) post += `diffuseColor.a = mix( ${n(f.glaze[0])}, ${n(f.glaze[1])}, pow( 1. - abs( dot( normalize( vViewPosition ), normalize( vNormal ) ) ), 3. ) );\n`;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D macroMap;\nvarying vec3 vWP;\nvarying vec3 vWN;\nfloat fxMix = 0.;\nfloat fxHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }\nvec4 fxTex( sampler2D t, vec2 uv ) { return mix( texture2D( t, uv ), texture2D( t, uv * .41 + vec2( .37, .11 ) ), fxMix ); }\n')
      .replace('#include <map_fragment>', pre + map + '\n' + post).replace('#include <roughnessmap_fragment>', rgh + '\n' + postR)
      .replace('#include <normal_fragment_maps>', nrm).replace('#include <aomap_fragment>', ao);
  };
  m.customProgramCacheKey = () => 'fx' + JSON.stringify(f);
  return m;
}
/* box-projected UVs from the vertex positions: metres in world space for photo materials (so neighbouring pieces line up), or tiles from the piece's own corner for drawn textures */
function projectUV(geo, t) {
  const p = geo.attributes.position, nr = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(nr.getX(i)), ay = Math.abs(nr.getY(i)), az = Math.abs(nr.getZ(i));
    const s = ay >= ax && ay >= az ? 1 : ax >= az ? 0 : 2;   // 0: faces along x, 1: top/bottom, 2: faces along z
    let u = s === 0 ? p.getZ(i) : p.getX(i), v = s === 1 ? p.getZ(i) : p.getY(i);
    if (t) { u = (u - (s === 0 ? t.z0 : t.x0)) / t.tu; v = (v - (s === 1 ? t.z0 : t.y0)) / t.tv; }
    uv.setXY(i, u, v);
  }
}
/* static pieces of the site are collected per material and merged into one mesh each: hundreds of boxes cost a handful of draw calls */
const batches = new Map();
function addStatic(geo, material, parent, cast) {
  if (geo.index) geo = geo.toNonIndexed();
  if (parent !== world && parent !== roofGroup) { const m = new THREE.Mesh(geo, material); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m; }
  const key = parent.id + '/' + material.id + '/' + cast;
  let b = batches.get(key); if (!b) batches.set(key, b = {parent, material, cast, geos: []});
  b.geos.push(geo); return null;
}
function flushStatic() {
  for (const b of batches.values()) {
    const m = new THREE.Mesh(b.geos.length > 1 ? mergeGeometries(b.geos) : b.geos[0], b.material);
    m.castShadow = b.cast; m.receiveShadow = true; b.parent.add(m);
    if (b.geos.length > 1) b.geos.forEach(g => g.dispose());
  }
  batches.clear();
}
/* a box between two corners. Edges get a small bevel, as built edges do, unless the piece is thin or the material asks for sharp edges */
function slab(x0, x1, y0, y1, z0, z1, material, parent = world, o = {}) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0, thin = Math.min(w, h, d);
  const r = o.r ?? (thin >= .12 && !material.userData.sharp ? Math.min(.025, thin * .15) : 0);
  const geo = r > 0 ? new RoundedBoxGeometry(w, h, d, 1, r) : new THREE.BoxGeometry(w, h, d).toNonIndexed();
  geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  projectUV(geo, o.tile && !material.userData.world ? {x0, y0, z0, tu: o.tile[0], tv: o.tile[1] ?? o.tile[0]} : null);
  return addStatic(geo, material, parent, o.shadow !== false);
}
function ground(x0, x1, z0, z1, y, material, tile, parent = world) {
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0).toNonIndexed(); geo.rotateX(-PI / 2); geo.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const p = geo.attributes.position, uv = geo.attributes.uv, wt = tile && !material.userData.world;
  for (let i = 0; i < p.count; i++) uv.setXY(i, wt ? (p.getX(i) - x0) / tile : p.getX(i), wt ? (p.getZ(i) - z0) / tile : p.getZ(i));
  return addStatic(geo, material, parent, false);
}
/* a painted road line, a few millimetres proud of the surface, with the worn edges of real road paint */
function paintLine(x0, x1, z0, z1, y) {
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0).toNonIndexed(); geo.rotateX(-PI / 2); geo.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const p = geo.attributes.position, uv = geo.attributes.uv, long = (z1 - z0) > (x1 - x0);
  for (let i = 0; i < p.count; i++) { const a = p.getX(i) - x0, b = p.getZ(i) - z0; uv.setXY(i, long ? a / (x1 - x0) : b / (z1 - z0), (long ? b : a) / 1.7); }
  addStatic(geo, MAT.line, world, false);
}
/* a wall with rectangular openings. axis 'x': runs along x from a0 to a1, b0..b1 is its thickness in z; axis 'z': the other way round. holes: {c, w, y0, y1} */
function wallHoles(axis, a0, a1, y0, y1, b0, b1, material, parent, holes, o = {}) {
  const S = axis === 'x' ? (p, q, u, v) => slab(p, q, u, v, b0, b1, material, parent, o) : (p, q, u, v) => slab(b0, b1, u, v, p, q, material, parent, o);
  let a = a0;
  for (const h of [...holes].sort((m, k) => m.c - k.c)) {
    const l = h.c - h.w / 2, r = h.c + h.w / 2;
    if (l > a) S(a, l, y0, y1);
    if (h.y0 > y0) S(l, r, y0, h.y0);
    if (h.y1 < y1) S(l, r, h.y1, y1);
    a = r;
  }
  if (a1 > a) S(a, a1, y0, y1);
}
/* a framed, glazed opening: c = centre along the wall, d = where the frame sits in the wall's thickness */
function glazing(axis, c, w, y0, y1, d, {mullions = 1, transom = 0, frame = MAT.frame, glass = MAT.glazing, parent = world} = {}) {
  const f = .07, t = .06;
  const S = (p, q, u, v, half, mat, o = {r: .006}) => axis === 'x' ? slab(p, q, u, v, d - half, d + half, mat, parent, o) : slab(d - half, d + half, u, v, p, q, mat, parent, o);
  const l = c - w / 2, r = c + w / 2;
  S(l, l + f, y0, y1, t, frame); S(r - f, r, y0, y1, t, frame); S(l + f, r - f, y1 - f, y1, t, frame); S(l + f, r - f, y0, y0 + f, t, frame);
  for (let i = 1; i <= mullions; i++) { const x = l + (r - l) * i / (mullions + 1); S(x - f / 2, x + f / 2, y0 + f, y1 - f, t, frame); }
  if (transom) S(l + f, r - f, transom - f / 2, transom + f / 2, t, frame);
  S(l + f, r - f, y0 + f, y1 - f, .006, glass, {r: 0, shadow: false});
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
function clearGroup(g) { const shared = new Set([...Object.values(G), ...HUMAN_GEOS]); while (g.children.length) { const c = g.children.pop(); c.traverse(o => { if (o.isInstancedMesh) o.dispose(); else if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose(); }); } }

/* ---------- textures ---------- */
const TX = {}, PT = {};
const PHOTO = ['plaster_c', 'plaster_n', 'plaster_a', 'asphalt_c', 'asphalt_n', 'asphalt_a', 'setts_c', 'setts_n', 'setts_a', 'concrete_c', 'concrete_n', 'concrete_a',
  'oak_c', 'oak_n', 'oak_a', 'walnut_c', 'walnut_n', 'walnut_a', 'carpet_n', 'carpet_a', 'weave_n', 'marble_c', 'marbledark_c', 'lawn_c', 'lawn_n', 'field_c', 'field_n'];
function loadPhotos() {
  const L = new THREE.TextureLoader(), dir = mobile ? 'tex/512/' : 'tex/1k/';
  const small = ['field_n', 'lawn_n', 'weave_n', 'carpet_n', 'carpet_a'];   // fine repeats: 512 px is enough everywhere
  return Promise.all(PHOTO.map(k => new Promise(res => L.load((small.includes(k) ? 'tex/512/' : dir) + k + '.webp', t => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = ANISO; if (k.endsWith('_c')) t.colorSpace = THREE.SRGBColorSpace; PT[k] = t; res();
  }, undefined, () => { PT[k] = null; res(); }))));
}
/* a photo map repeating every `size` metres (UVs are metres); clone when a piece needs its own repeat */
const AVG = {plaster: [158, 141, 120], concrete: [121, 105, 84], asphalt: [68, 71, 70], setts: [125, 119, 108], oak: [112, 93, 73], walnut: [62, 25, 10], field: [96, 109, 48], lawn: [68, 92, 40], marbledark: [25, 25, 25], marble: [224, 221, 215]};
/* material colour that turns the photo's average into the wanted colour (sat = how much of the photo's own colour is kept) */
function toColour(name, hex, sat = 1) {
  const lin = v => { v /= 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
  const a = AVG[name], l = .2126 * a[0] + .7152 * a[1] + .0722 * a[2], src = a.map(v => l + (v - l) * sat), t = new THREE.Color(hex);
  return new THREE.Color().setRGB(t.r / lin(src[0]), t.g / lin(src[1]), t.b / lin(src[2]));
}
function pt(k, size, clone) { let t = PT[k]; if (!t) return null; if (clone) { t = t.clone(); t.needsUpdate = true; } t.repeat.set(1 / size[0], 1 / (size[1] ?? size[0])); return t; }
function photoMat(name, size, o = {}, fx = null) {
  const c = pt(name + '_c', size, o.cloneMaps), nm = pt(name + '_n', size, o.cloneMaps), a = pt(name + '_a', size, o.cloneMaps);
  const m = M({map: c, normalMap: nm, roughnessMap: a, aoMap: a, aoMapIntensity: .8, roughness: 1, ...o.mat});
  if (o.to) { m.color.copy(toColour(name, o.to, fx && fx.sat != null ? fx.sat : 1)); }
  if (nm) m.normalScale.set(o.normal ?? 1, -(o.normal ?? 1));
  m.userData.world = true;
  return fx ? enhance(m, fx) : m;
}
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
  TX.louver = canvasTex(256, 64, (g, w, h) => { g.fillStyle = '#e8dfd2'; g.fillRect(0, 0, w, h); g.fillStyle = '#3b3633'; for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 6, h); g.fillRect(0, 28, w, 8); });
  TX.macro = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = R() * w, y = R() * h, r = 12 + R() * 50, v = R() < .5 ? 0 : 255, a = .1 + R() * .22;
      for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); gr.addColorStop(0, `rgba(${v},${v},${v},${a})`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2); }
    }
  }, false);
  TX.hedge = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#2f5a22'; g.fillRect(0, 0, w, h); speckle(g, w, h, 9000, ['rgba(20,45,12,.5)', 'rgba(110,160,60,.4)', 'rgba(60,110,35,.5)']); });
  TX.leaves = alphaTex(256, 256, (g, w, h, mask) => {
    g.fillStyle = mask ? '#000' : '#9a9a94'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 95; i++) {
      const a = R() * 6.283, r = Math.sqrt(R()) * w * .4, L = rr(.06, .1) * w, v = 115 + R() * 140 | 0, rot = R() * 6.283;
      g.save(); g.translate(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r); g.rotate(rot);
      g.fillStyle = mask ? '#fff' : `rgb(${v},${v},${v * .9 | 0})`; g.beginPath(); g.ellipse(0, 0, L, L * .42, 0, 0, 7); g.fill();
      if (!mask) { g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-L, 0); g.lineTo(L, 0); g.stroke(); }
      g.restore();
    }
  });
  TX.frond = alphaTex(512, 128, (g, w, h, mask) => {
    g.fillStyle = mask ? '#000' : '#a6a89c'; g.fillRect(0, 0, w, h); g.lineCap = 'round';
    for (let i = 0; i < 50; i++) {
      const t = i / 49, x = 12 + t * (w - 44), L = h * .46 * (.12 + .88 * Math.sin(PI * Math.pow(t, .75)));
      for (const sd of [-1, 1]) { const v = 140 + R() * 115 | 0; g.strokeStyle = mask ? '#fff' : `rgb(${v},${v},${v * .88 | 0})`; g.lineWidth = 5.5; g.beginPath(); g.moveTo(x, h / 2); g.lineTo(x + L * .6 + R() * 4, h / 2 + sd * L); g.stroke(); }
    }
    g.strokeStyle = mask ? '#fff' : '#d6d0a6'; g.lineWidth = 4; g.beginPath(); g.moveTo(3, h / 2); g.lineTo(w - 12, h / 2); g.stroke();
  });
  TX.paint = canvasTex(64, 256, (g, w, h) => {
    g.fillStyle = '#e9e7e1'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 2600, ['rgba(60,60,60,.35)', 'rgba(90,88,84,.25)', 'rgba(255,255,255,.5)']);
    for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(70,70,72,.55)'; g.beginPath(); g.ellipse(R() * w, R() * h, 1 + R() * 4, 1 + R() * 9, 0, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(60,60,60,.5)'; for (let y = 0; y < h; y++) { g.fillRect(0, y, R() * 4, 1); g.fillRect(w - R() * 4, y, 4, 1); }
  });
  TX.pool = canvasTex(128, 128, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, '#fff'); gr.addColorStop(.55, '#444'); gr.addColorStop(1, '#000'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  TX.nFluted = normalFrom(TX.fluted, 3); TX.nHedge = normalFrom(TX.hedge, 2.6);
}

/* ---------- materials ---------- */
const M = o => new THREE.MeshStandardMaterial(o);
const glows = [];
function glow(color, day, night, extra = {}) { const m = M({color: 0x111111, emissive: color, emissiveIntensity: day, roughness: .5, ...extra}); glows.push([m, day, night]); return m; }
let MAT;
function makeMaterials() {
  MAT = {
    grass: photoMat('field', [2.4], {normal: .7, to: '#5f7d3c'}, {detile: 9, sat: .9, macro: [90, .72, 1.14]}),
    lawn: photoMat('lawn', [1.6], {normal: .8, to: '#5e8d36'}, {detile: 6, stripes: [4, .09], macro: [38, .88, 1.07]}),
    soil: M({color: 0x4a3a28, roughness: 1}),
    asphalt: photoMat('asphalt', [2.1], {normal: .9, to: '#5a5c5d'}, {detile: 11, sat: .3, macro: [40, .84, 1.1]}),
    cobble: photoMat('setts', [1.6], {normal: 1, to: '#a9a49c'}, {detile: 8, sat: .35, macro: [30, .9, 1.06]}),
    pavers: photoMat('concrete', [1.6], {normal: .6, to: '#b4ada1'}, {sat: .3, tiles: {x: .6, y: .6, gap: .004, vary: .1, dark: .5, rough: 1}, macro: [20, .9, 1.06]}),
    facade: photoMat('plaster', [3], {normal: .9, to: '#c8b59a'}, {detile: 7, sat: .45, joints: [3.05, 3.7], grime: [1.1, .16, 0], macro: [26, .94, 1.05]}),
    facadeLight: photoMat('plaster', [3], {normal: .9, to: '#e4dbcc'}, {detile: 7, sat: .4, grime: [.9, .14, 0], macro: [26, .94, 1.05]}),
    roof: photoMat('concrete', [1.6], {normal: .5, to: '#d6d3cd'}, {detile: 9, sat: 0, macro: [30, .9, 1.04]}),
    trim: M({color: 0x2f2620, roughness: .55, metalness: .2}),
    coping: photoMat('concrete', [1.6], {normal: .6, cloneMaps: true, to: '#bdb8ae'}, {sat: .2, macro: [14, .9, 1.05]}),
    frame: M({color: 0x3a312b, roughness: .38, metalness: .8}),
    glazing: enhance(Object.assign(M({color: 0x9fb3ba, roughness: .03, metalness: 0, transparent: true, opacity: .3, depthWrite: false, envMapIntensity: 2.2}), {userData: {sharp: true}}), {glaze: [.16, .85]}),
    stone: enhance(Object.assign(M({map: pt('marbledark_c', [1.5]), color: toColour('marbledark', '#2b2a28'), roughness: .38}), {userData: {world: true}}), {macro: [12, .9, 1.06]}),
    glass: M({color: 0x20303a, roughness: .04, metalness: .3, envMapIntensity: 1.8}),
    clearGlass: M({color: 0xbfd8e0, roughness: .05, metalness: .1, transparent: true, opacity: .25}),
    carpet: M({map: TX.carpet, normalMap: pt('carpet_n', [.1], true), normalScale: new THREE.Vector2(.6, -.6), roughnessMap: pt('carpet_a', [.1], true), roughness: 1}),
    panel: M({map: TX.panel, roughness: .8}),
    fluted: M({map: TX.fluted, normalMap: TX.nFluted, roughness: .65}),
    darkBand: M({color: 0x241b16, roughness: .6}),
    copper: M({color: 0x9a5a34, roughness: .32, metalness: .75}),
    ceiling: M({color: 0x241c17, roughness: .8}),
    beam: M({color: 0x2e241d, roughness: .7}),
    slats: M({map: TX.slats, roughness: .6, emissiveMap: TX.slats, emissive: 0xffffff, emissiveIntensity: .12}),
    marble: enhance(Object.assign(M({map: PT.marble_c, color: 0xf1eee8, roughness: .14}), {userData: {world: true}}), {tiles: {x: 1.2, y: 1.2, gap: .0015, vary: .05, dark: .3, rough: .35, tex: 2}}),
    hair: M({color: 0x1c1512, roughness: .6}),
    marbleDark: enhance(Object.assign(M({map: PT.marbledark_c, roughness: .16}), {userData: {world: true}}), {tiles: {x: 1.2, y: 2.4, gap: .0018, vary: .06, dark: .6, rough: .45, tex: 1.8, wall: true}}),
    wood: photoMat('oak', [.6], {normal: .7, to: '#b58c62'}),
    woodDark: photoMat('walnut', [1.5], {normal: .6, to: '#5c3c28'}, {sat: .7}),
    slat: M({color: 0xc9a77a, roughness: .7}),
    lobbyCeil: M({color: 0xece6dc, roughness: .9}),
    white: M({color: 0xf3efe8, roughness: .5}),
    gold: M({color: 0xc29a5b, roughness: .28, metalness: 1}),
    black: M({color: 0x161412, roughness: .45}),
    steel: M({color: 0xa4a9ae, roughness: .32, metalness: 1}),
    cloth: M({color: 0xf6f0e4, roughness: .9, normalMap: pt('weave_n', [.25], true), normalScale: new THREE.Vector2(.4, -.4)}),
    chairPad: M({color: 0xf2e9da, roughness: .85, normalMap: pt('weave_n', [.2], true), normalScale: new THREE.Vector2(.5, -.5)}),
    sofa: M({color: 0xe9d6bc, roughness: .92, normalMap: pt('weave_n', [.25], true), normalScale: new THREE.Vector2(.6, -.6)}),
    leaf: M({color: 0x5d8c36, map: TX.frond, alphaTest: .4, roughness: .8, side: THREE.DoubleSide}),
    bark: M({color: 0x6e5a44, roughness: 1}),
    crownCore: M({color: 0x7d7d7d, roughness: .95}),
    foliage: foliageMat(),
    foliageGreen: foliageMat(0x5a9440),
    flower: M({color: 0xffffff, roughness: .8}),
    skin: M({color: 0xc49a7a, roughness: .7}),
    rim: M({color: 0xc9ccd0, roughness: .25, metalness: .9}),
    dates: M({color: 0xb8651f, roughness: .7}),
    hedge: M({map: TX.hedge, normalMap: TX.nHedge, roughness: 1}),
    water: M({color: 0x36505c, roughness: .05, metalness: .3}),
    rock: M({color: 0xe8e4dc, roughness: .7, flatShading: true}),
    tyre: M({color: 0x151515, roughness: .9}),
    carGlass: M({color: 0x10161b, roughness: .1, metalness: .6}),
    paint: new THREE.MeshPhysicalMaterial({color: 0xffffff, roughness: .32, metalness: .55, clearcoat: 1, clearcoatRoughness: .06}),
    person: M({color: 0xffffff, roughness: .8}),
    line: M({map: TX.paint, color: 0xf4f2ec, roughness: .6}),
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
    gHead: glow(0xfff4dc, .5, 5),
    gTail: glow(0xff2414, .45, 3.5),
    gStreet: glow(0xffe6b8, .08, 6),
  };
  for (const k of ['glazing', 'frame', 'line']) MAT[k].userData.sharp = true;
  MAT.carSet = [MAT.carGlass, MAT.tyre, MAT.rim, MAT.gHead, MAT.gTail, MAT.black];
}
/* leaf cards are lit as one rounded volume, whichever side faces the camera */
function foliageMat(color = 0xffffff) {
  const m = M({map: TX.leaves, alphaTest: .42, side: THREE.DoubleSide, vertexColors: true, roughness: .82, color});
  m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;'); };
  m.customProgramCacheKey = () => 'foliage';
  return m;
}
const noAO = [], lobbyMirror = [];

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
function leafCards(n, size, sy = 1) {
  const parts = [];
  for (let i = 0; i < n; i++) {
    const q = new THREE.PlaneGeometry(size, size);
    q.rotateZ(R() * 6.28); q.rotateX(rr(-1.3, 1.3)); q.rotateY(R() * 6.28);
    const u = R() * 2 - 1, a = R() * 6.283, r = rr(.42, .9), k = Math.sqrt(1 - u * u);
    q.translate(r * k * Math.cos(a), r * u * sy, r * k * Math.sin(a)); parts.push(q);
  }
  const g = merge(parts), p = g.attributes.position, nr = g.attributes.normal, col = new Float32Array(p.count * 3), v = new V3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i) / sy, p.getZ(i)); const len = v.length(), t = Math.min(1, Math.max(0, v.y * .5 + .5)), ao = .36 + .38 * t + .26 * Math.min(1, len);
    v.y += .35; v.normalize(); nr.setXYZ(i, v.x, v.y, v.z); col.set([ao, ao, ao * .95], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}
const CAR_STYLES = {
  sedan: {body: [[-2.14, .32], [-2.2, .5], [-2.16, .74], [-2.02, .85], [-1.4, .9], [.85, .9], [1.5, .84], [2.02, .74], [2.16, .6], [2.18, .44], [2.1, .32]],
    glass: [[-1.6, .92], [-1.22, 1.3], [-1.0, 1.37], [.22, 1.39], [.46, 1.33], [1.1, .92]], roof: [1.5, -.37, 1.43], pillars: [-.36], py: [1.16, .5], wx: 1.36, wr: .33, W: 1.82, fx: 2.23, rx: -2.25, ly: .66},
  suv: {body: [[-2.16, .4], [-2.24, .62], [-2.22, .96], [-2.08, 1.04], [.95, 1.04], [1.6, .98], [2.08, .86], [2.2, .68], [2.22, .5], [2.14, .4]],
    glass: [[-2.06, 1.06], [-1.96, 1.56], [-1.76, 1.64], [.25, 1.66], [.5, 1.6], [1.08, 1.06]], roof: [2.05, -.75, 1.7], pillars: [-.3, -1.3], py: [1.36, .56], wx: 1.38, wr: .38, W: 1.92, fx: 2.27, rx: -2.29, ly: .8},
  hatch: {body: [[-1.84, .32], [-1.9, .5], [-1.88, .78], [-1.74, .88], [.75, .9], [1.3, .84], [1.74, .74], [1.88, .6], [1.9, .44], [1.82, .32]],
    glass: [[-1.8, .92], [-1.62, 1.36], [-1.42, 1.43], [.2, 1.45], [.42, 1.39], [1.0, .92]], roof: [1.68, -.62, 1.49], pillars: [-.3], py: [1.2, .52], wx: 1.2, wr: .32, W: 1.76, fx: 1.95, rx: -1.95, ly: .64}
};
function carGeometry(c) {
  const ext = (pts, width, bevel) => {
    const sh = new THREE.Shape(); pts.forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y)); sh.closePath();
    const d = width - 2 * bevel, g = new THREE.ExtrudeGeometry(sh, {depth: d, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * .8, bevelSegments: 3});
    g.translate(0, 0, -d / 2); return g;
  };
  const wz = c.W / 2 - .11, lz = c.W / 2 - .31;
  const wheels = (r, w) => merge([[c.wx, wz], [-c.wx, wz], [c.wx, -wz], [-c.wx, -wz]].map(([x, z]) => T(new THREE.CylinderGeometry(r, r, w, 20), x, c.wr, z, PI / 2)));
  const pair = (w, h, d, x, y, z) => merge([T(new THREE.BoxGeometry(w, h, d), x, y, z), T(new THREE.BoxGeometry(w, h, d), x, y, -z)]);
  return {
    body: merge([ext(c.body, c.W, .09), T(new RoundedBoxGeometry(c.roof[0], .07, c.W - .42, 2, .03), c.roof[1], c.roof[2], 0), ...c.pillars.map(x => T(new THREE.BoxGeometry(.09, c.py[1], c.W - .245), x, c.py[0], 0))]),
    parts: merge([ext(c.glass, c.W - .26, .07), wheels(c.wr, .25), wheels(c.wr * .6, .27), pair(.07, .12, .36, c.fx, c.ly, lz), pair(.07, .07, .34, c.rx, c.ly + .08, lz), T(new THREE.BoxGeometry(.06, .18, 1.0), c.fx + .02, c.ly - .21, 0)], true)
  };
}
function makeGeometry() {
  const legs = [[-.19, -.19], [.19, -.19], [-.19, .19], [.19, .19]].map(([x, z]) => T(new THREE.BoxGeometry(.03, .46, .03), x, .23, z));
  G = {
    chairFrame: merge([...legs, T(new THREE.BoxGeometry(.03, .5, .03), -.19, .72, .2), T(new THREE.BoxGeometry(.03, .5, .03), .19, .72, .2), T(new THREE.BoxGeometry(.42, .05, .03), 0, .95, .2)]),
    chairPad: merge([T(new RoundedBoxGeometry(.46, .07, .46, 2, .025), 0, .49, 0), T(new RoundedBoxGeometry(.4, .3, .05, 2, .02), 0, .74, .2)]),
    tableCloth: merge([T(new THREE.CylinderGeometry(.92, .92, .03, 28), 0, .765, 0), T(new THREE.CylinderGeometry(.93, 1.0, .75, 28, 1, true), 0, .375, 0)]),
    vase: T(new THREE.CylinderGeometry(.05, .07, .3, 10), 0, .93, 0),
    flowers: T(new THREE.IcosahedronGeometry(.17, 1), 0, 1.13, 0),
    sofa: merge([T(new RoundedBoxGeometry(1.9, .34, .85, 3, .12), 0, .29, 0), T(new RoundedBoxGeometry(.3, .6, .85, 3, .14), -1.02, .42, 0), T(new RoundedBoxGeometry(.3, .6, .85, 3, .14), 1.02, .42, 0),
      ...[-.62, 0, .62].map(x => T(new THREE.SphereGeometry(.5, 16, 10).scale(.64, .5, .26), x, .7, .3))]),
    sofaLegs: merge([[-1, -.3], [1, -.3], [-1, .3], [1, .3]].map(([x, z]) => T(new THREE.CylinderGeometry(.025, .02, .14, 6), x, .07, z))),
    lowTable: T(new THREE.CylinderGeometry(.45, .42, .45, 20), 0, .225, 0),
    cocktail: new THREE.LatheGeometry([[0, 1.1], [.38, 1.1], [.38, 1.07], [.14, .8], [.09, .62], [.12, .4], [.3, .02], [.3, 0], [0, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 20),
    counter: merge([T(new THREE.BoxGeometry(3, .86, .8), 0, .43, 0)]),
    counterTop: T(new THREE.BoxGeometry(3.08, .05, .86), 0, .885, 0),
    dish: merge([-1, 0, 1].map(x => T(new THREE.SphereGeometry(.26, 14, 8, 0, PI * 2, 0, PI / 2).scale(1, .55, .8), x * .9, .91, 0))),
    personBody: merge([T(new THREE.CylinderGeometry(.078, .06, .86, 8), -.088, .43, 0), T(new THREE.CylinderGeometry(.078, .06, .86, 8), .088, .43, 0), T(new RoundedBoxGeometry(.38, .62, .21, 2, .08), 0, 1.15, 0),
      T(new THREE.CylinderGeometry(.046, .04, .6, 6), -.235, 1.12, 0, 0, 0, -.07), T(new THREE.CylinderGeometry(.046, .04, .6, 6), .235, 1.12, 0, 0, 0, .07)]),
    personHair: T(new THREE.SphereGeometry(.114, 12, 8, 0, PI * 2, 0, PI * .5), 0, 1.632, -.012),
    personHead: merge([T(new THREE.SphereGeometry(.105, 12, 8), 0, 1.62, 0), T(new THREE.CylinderGeometry(.045, .05, .1, 8), 0, 1.49, 0)]),
    womanBody: merge([new THREE.LatheGeometry([[0, 0], [.21, 0], [.2, .3], [.16, .7], [.125, .98], [0, .98]].map(([x, y]) => new THREE.Vector2(x, y)), 14).scale(1, 1, .82), T(new RoundedBoxGeometry(.33, .52, .19, 2, .08), 0, 1.2, 0),
      T(new THREE.CylinderGeometry(.04, .035, .58, 6), -.205, 1.14, 0, 0, 0, -.08), T(new THREE.CylinderGeometry(.04, .035, .58, 6), .205, 1.14, 0, 0, 0, .08),
      T(new THREE.BoxGeometry(.2, .62, .03), -.05, 1.12, -.11, 0, 0, .12)]),
    womanHair: T(new THREE.CylinderGeometry(.095, .07, .3, 8), 0, 1.47, -.07),
    sitBody: merge([T(new THREE.BoxGeometry(.14, .14, .46), -.09, .07, -.2), T(new THREE.BoxGeometry(.14, .14, .46), .09, .07, -.2),
      T(new THREE.CylinderGeometry(.065, .055, .5, 8), -.09, -.21, -.4), T(new THREE.CylinderGeometry(.065, .055, .5, 8), .09, -.21, -.4), T(new THREE.BoxGeometry(.11, .07, .24), -.09, -.455, -.46), T(new THREE.BoxGeometry(.11, .07, .24), .09, -.455, -.46), T(new RoundedBoxGeometry(.38, .6, .21, 2, .08), 0, .36, .06, .13),
      T(new THREE.CylinderGeometry(.046, .04, .5, 6), -.235, .34, -.08, .6), T(new THREE.CylinderGeometry(.046, .04, .5, 6), .235, .34, -.08, .6)]),
    crownCore: new THREE.IcosahedronGeometry(.6, 1),
    crownCards: leafCards(mobile ? 34 : 48, 1.05, .85),
    trunk: T(new THREE.CylinderGeometry(.13, .2, 1, 6), 0, .5, 0),
    palmTrunk: T(new THREE.CylinderGeometry(.17, .26, 1, 8), 0, .5, 0),
    shrubCore: T(new THREE.IcosahedronGeometry(.5, 1).scale(1, .7, 1), 0, .42, 0),
    shrubCards: T(leafCards(16, 1, .7).scale(.82, .82, .82), 0, .5, 0),
    potPlant: T(leafCards(18, 1, .95).scale(.5, .56, .5), 0, 1.75, 0),
    cars: {sedan: carGeometry(CAR_STYLES.sedan), suv: carGeometry(CAR_STYLES.suv), hatch: carGeometry(CAR_STYLES.hatch)},
    streetLamp: merge([T(new THREE.CylinderGeometry(.06, .09, 7, 8), 0, 3.5, 0), T(new THREE.BoxGeometry(1.7, .07, .07), .8, 6.96, 0)]),
    streetHead: T(new THREE.BoxGeometry(.55, .06, .2), 1.45, 6.9, 0),
    umbrella: merge([T(new THREE.ConeGeometry(1.6, .6, 8, 1, true), 0, 2.5, 0)]),
    pole: T(new THREE.CylinderGeometry(.03, .03, 2.5, 6), 0, 1.25, 0)
  };
  // palm crown: drooping fronds + date clusters
  const fronds = [];
  for (let i = 0; i < 18; i++) {
    const f = new THREE.PlaneGeometry(3.5, 1.3, 8, 2); f.rotateX(-PI / 2); f.translate(1.75, 0, 0);
    const p = f.attributes.position, lift = i % 3 === 0 ? .75 : .5;
    for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k) * (1 - .25 * x / 3.5); p.setXYZ(k, x, lift * x - .16 * x * x - Math.abs(z) * .38, z); }
    f.computeVertexNormals(); f.rotateZ(rr(-.25, .35)); f.rotateY(i / 18 * PI * 2 + rr(-.15, .15)); fronds.push(f);
  }
  G.palmLeaf = merge(fronds);
  G.palmDates = merge([T(new THREE.IcosahedronGeometry(.19, 1), .28, -.3, .08), T(new THREE.IcosahedronGeometry(.16, 1), -.24, -.28, -.16)]);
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
const sun = new THREE.DirectionalLight(0xffe6c4, 3.6);
sun.position.set(98, 80, 62); sun.target.position.set(-8, 0, -18); scene.add(sun, sun.target);
sun.castShadow = true;
Object.assign(sun.shadow.camera, {left: -135, right: 135, top: 135, bottom: -135, near: 10, far: 420});
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.mapSize.set(mobile ? 2048 : 4096, mobile ? 2048 : 4096);
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
const indoor = [];
/* lamps that only shine at night: canopy, feature wall, gate sign, lawn string lights */
const nightLamps = [[50.5, 4.6, -25, 0xffd9a8, 105, 34], [42, 2.2, -8, 0xffd2a0, 90, 26], [67.5, 2.6, -27, 0xfff0d8, 60, 20], [-18, 5.5, 3.5, 0xffd28a, 150, 46], [6, 5.5, 3.5, 0xffd28a, 150, 46]]
  .map(([x, y, z, c, i, d]) => { const l = new THREE.PointLight(c, 0, d, 1.6); l.position.set(x, y, z); l.userData.night = i; scene.add(l); return l; });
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
  ground(-55, 64.4, 34.5, 95, .05, photoMat('field', [2.4], {normal: .7, cloneMaps: true, to: '#78894f'}, {detile: 9, sat: .8, macro: [45, .76, 1.12]}));  // parking field
  ground(58, 66.2, 38, 50, .07, MAT.asphalt, 8);                             // parking access
  // road median + markings
  slab(76.6, 77.6, 0, .25, -400, 400, MAT.coping, world, {shadow: false});
  for (let z = -390; z < 390; z += 9) { paintLine(71.33, 71.47, z - 1.5, z + 1.5, .047); paintLine(82.73, 82.87, z - 1.5, z + 1.5, .047); }
  // kerbs between road and footpaths, with drop kerbs at the gate
  for (const [a, b] of [[-400, -37.5], [-16.5, 400]]) slab(66.05, 66.3, 0, .19, a, b, MAT.coping, world, {shadow: false});
  slab(66.05, 66.3, 0, .06, -37.5, -16.5, MAT.coping, world, {shadow: false});
  slab(87.95, 88.2, 0, .19, -400, 400, MAT.coping, world, {shadow: false});
  slab(76.85, 77.35, .25, .85, -400, 400, MAT.hedge, world, {shadow: false, tile: [2]});
  paintLine(66.45, 66.6, -400, 400, .047); paintLine(87.65, 87.8, -400, 400, .047);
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
  const seg = (x0, x1, z0, z1) => { slab(x0, x1, 0, H, z0, z1, MAT.facade, world, {tile: [6, 2.4]}); slab(x0 - .06, x1 + .06, H, H + .1, z0 - .06, z1 + .06, MAT.coping); };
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
  [[-52.3, 40.3, -73.7, -73.4], [-52.3, 40.3, -32, -31.7], [-52.3, -52, -73.4, -32], [40, 40.3, -73.4, -32]].forEach(([a, b, c, d]) => { slab(a, b, 12, 12.6, c, d, MAT.facadeLight, roofGroup); slab(a - .05, b + .05, 12.6, 12.68, c - .05, d + .05, MAT.coping, roofGroup); });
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
  const arch = kit([[merge([T(new THREE.BoxGeometry(.14, 3.5, .12), -1.37, 1.75, 0), T(new THREE.BoxGeometry(.14, 3.5, .12), 1.37, 1.75, 0), T(new THREE.BoxGeometry(2.88, .16, .12), 0, 3.42, 0)]), MAT.woodDark]]);
  for (const i of [2, 5, 9, 12]) { const x = x0 + (i + .5) * BAY; door.add(x, FL + 1.65, z1 - .2); arch.add(x, FL, z1 - .22); handle.add(x - .12, FL + 1.6, z1 - .25); handle.add(x + .12, FL + 1.6, z1 - .25); }
  // end walls: feature slats above fluted wood
  for (const [xe, s] of [[x0, 1], [x1, -1]]) {
    slab(Math.min(xe, xe + s * .15), Math.max(xe, xe + s * .15), FL, FL + 3.7, z0, z1, MAT.fluted, world, {tile: [1.6, 1]});
    slab(Math.min(xe, xe + s * .12), Math.max(xe, xe + s * .12), FL + 3.7, top - .6, z0 + 6, z1 - 6, MAT.slats, world, {tile: [z1 - z0 - 12, CH - 4.3]});
    slab(Math.min(xe, xe + s * .1), Math.max(xe, xe + s * .1), FL + 3.7, top, z0, z0 + 6, MAT.panel, world, {tile: [6, CH - 3.7]});
    slab(Math.min(xe, xe + s * .1), Math.max(xe, xe + s * .1), FL + 3.7, top, z1 - 6, z1, MAT.panel, world, {tile: [6, CH - 3.7]});
    slab(Math.min(xe, xe + s * .6), Math.max(xe, xe + s * .6), FL + 3.5, FL + 3.7, z0, z1, MAT.darkBand);
    slab(Math.min(xe + s * .45, xe + s * .55), Math.max(xe + s * .45, xe + s * .55), FL + 3.44, FL + 3.5, z0, z1, MAT.gStrip, world, {shadow: false});
  }
  for (const z of [-60, -45.4]) { door.add(x1 - .2, FL + 1.65, z, PI / 2); arch.add(x1 - .22, FL, z, PI / 2); }
  door.build(world); handle.build(world); arch.build(world);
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
  const pool = TX.pool.clone(); pool.needsUpdate = true; pool.repeat.set(len / 3.04, (z1 - z0) / 3.3); pool.offset.set(.5 - 4.5 / 3.04, .5 - (z1 - z0 - 4) / 3.3);
  const pm = new THREE.Mesh(new THREE.PlaneGeometry(len, z1 - z0).rotateX(-PI / 2), new THREE.MeshBasicMaterial({map: pool, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: .13, color: 0xffd2a0}));
  pm.position.set(HC.x, FL + .015, HC.z); roofGroup.add(pm);
  for (let x = x0 + 10; x < x1; x += 22) for (const z of [z0 + 10, z1 - 10]) lamp(x, top - 1.2, z, 0xffdcb0, 65, 40);
  label('Ballroom', '40,000 sq ft · pillarless · 28 ft ceiling', HC.x, 14.5, HC.z);
}

function buildLobby() {
  const {x0, x1, z0, z1} = LOB, top = FL + 6;
  slab(x0 + .05, x1, 0, FL, z0, z1 - .05, MAT.marble, world, {tile: [2.4], shadow: false, r: 0});
  if (!mobile) {
    const mirror = new Reflector(new THREE.PlaneGeometry(x1 - x0, z1 - z0), {textureWidth: 1024, textureHeight: 1024, color: 0xb0aca6, multisample: 4});
    mirror.rotation.x = -PI / 2; mirror.position.set((x0 + x1) / 2, FL + .004, (z0 + z1) / 2); world.add(mirror);
    const mg = new THREE.Group(); world.add(mg);
    const glaze = ground(x0, x1, z0, z1, FL + .008, enhance(Object.assign(M({map: PT.marble_c, color: 0xf1eee8, transparent: true, roughness: .16, depthWrite: false}), {userData: {world: true}}), {tiles: {x: 1.2, y: 1.2, gap: .0015, vary: .05, dark: .3, rough: .35, tex: 2}, glaze: [.88, .55]}), 0, mg);
    lobbyMirror.push(mirror, glaze); noAO.push(mirror, glaze); mirror.visible = glaze.visible = false;
  }
  const LW = [-38, -20, -2, 16].map(c => ({c, w: 4.2, y0: FL, y1: FL + 4.6}));
  wallHoles('x', x0, x1, 0, 7.4, z1 - .4, z1, MAT.facade, world, LW);                 // south facade with openings to the lawn
  for (const h of LW) { glazing('x', h.c, h.w, h.y0, h.y1, z1 - .22, {mullions: 2, transom: FL + 3.5}); slab(h.c - h.w / 2 - .06, h.c + h.w / 2 + .06, 0, FL, z1 - .05, z1 + .12, MAT.stone); }
  slab(x0, x0 + .4, 0, 7.4, z0, z1, MAT.facade, world, {tile: [9, 3.7]});           // west end
  slab(x0 - .3, x1, 7.0, 7.4, z0, z1 + .3, MAT.roof, roofGroup);
  slab(x0 - .3, x1, 7.4, 7.8, z1, z1 + .3, MAT.facadeLight, roofGroup);
  // north side: black marble panels with brass fins (ballroom side)
  slab(x0 + .4, x1, FL, top, z0, z0 + .1, MAT.marbleDark, world, {tile: [3, 6]});
  const fins = kit([[new THREE.BoxGeometry(.1, 6, .1), MAT.gGold]], {shadow: false});
  for (let x = x0 + 1.5; x < x1; x += 2.2) fins.add(x, FL + 3, z0 + .15);
  fins.build(world);
  // south side: oak panels with chevron insets, tall windows to the lawn
  wallHoles('x', x0 + .4, x1, FL, top, z1 - .5, z1 - .4, MAT.wood, world, LW);
  const wfin = kit([[new THREE.BoxGeometry(.5, 6, .14), MAT.wood]]);
  for (let x = x0 + 3; x < x1; x += 3) if (!LW.some(h => Math.abs(x - h.c) < h.w / 2 + .3)) wfin.add(x, FL + 3, z1 - .57);
  wfin.build(world);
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
  const pl = kit([[vase, MAT.white], [G.potPlant, MAT.foliageGreen]]);
  for (let x = x0 + 4; x < x1; x += 8.8) { pl.add(x, FL, z0 + .9, R() * 6); pl.add(x + 4.4, FL, z1 - 1.3, R() * 6); }
  noAO.push(pl.build(world)[1]);
  for (let x = x0 + 8; x < x1; x += 22) lamp(x, top - 1, (z0 + z1) / 2, 0xfff0dc, 30, 22);
  label('Pre-function lobby', 'marble foyer along the hall', -9, 9, -26.5);
}

function curvedWall(cx, cz, r, a0, a1, h0, h1, thick, material, band = 0, segs = 40) {
  const pos = [], idx = [], uvs = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, a = a0 + (a1 - a0) * t, h = h0 + (h1 - h0) * (t * t * (3 - 2 * t)), c = Math.cos(a), s = Math.sin(a);
    const ri = r - thick / 2, ro = r + thick / 2;
    const b = band ? h - band : 0;
    pos.push(cx + ri * c, b, cz + ri * s, cx + ri * c, h, cz + ri * s, cx + ro * c, b, cz + ro * s, cx + ro * c, h, cz + ro * s);
    const u = r * (a - a0); uvs.push(u, b, u, h, u, b, u, h);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4, b = a + 4;
    idx.push(a, b, a + 1, b, b + 1, a + 1);          // inner
    idx.push(a + 2, a + 3, b + 2, b + 2, a + 3, b + 3); // outer
    idx.push(a + 1, b + 1, a + 3, b + 1, b + 3, a + 3); // top
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true; m.material.side = THREE.DoubleSide; return m;
}

function buildEntrance() {
  const {x0, x1, z0, z1} = FOY;
  slab(x0, x1 - .05, 0, FL, z0 + .05, z1 - .05, MAT.marble, world, {tile: [2.4], shadow: false, r: 0});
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
  glazing('z', -24.5, 4.2, FL, 5.2, x1 - .2, {mullions: 1, transom: FL + 3.3});
  for (const z of [-24.75, -24.25]) slab(x1 - .02, x1 + .02, FL + .7, FL + 2.3, z - .02, z + .02, MAT.gold, world, {r: 0});
  // canopy with rounded front
  const rounded = (P, w, d, r, i) => { const xs = i > 0 ? -.5 : -1; P.moveTo(xs, i); P.lineTo(w - r, i); P.quadraticCurveTo(w - i, i, w - i, r); P.lineTo(w - i, d - r); P.quadraticCurveTo(w - i, d - i, w - r, d - i); P.lineTo(xs, d - i); P.lineTo(xs, i); return P; };
  const w = 6.2, d = 11, sh = rounded(new THREE.Shape(), w, d, 2.2, 0);
  const ring = rounded(new THREE.Shape(), w, d, 2.2, -.04); ring.holes.push(rounded(new THREE.Path(), w, d, 2.2, .12));
  const cg = new THREE.ExtrudeGeometry(sh, {depth: .55, bevelEnabled: false, curveSegments: 12}); cg.rotateX(PI / 2);
  const canopy = new THREE.Mesh(cg, [MAT.copper, MAT.trim]); canopy.position.set(x1, 6.1, -30.5); canopy.castShadow = canopy.receiveShadow = true; world.add(canopy);
  const edge = new THREE.Mesh(new THREE.ExtrudeGeometry(ring, {depth: .08, bevelEnabled: false, curveSegments: 12}).rotateX(PI / 2), MAT.gStrip); edge.position.set(x1, 5.6, -30.5); world.add(edge);
  const ch = new THREE.Mesh(new THREE.CylinderGeometry(1.1, .9, .7, 24, 1, true), MAT.gWhite); ch.position.set(x1 + 2.6, 5.1, -25); world.add(ch);
  // steps
  for (let i = 0; i < 4; i++) slab(x1, x1 + 2.42 - i * .6, 0, .15 * (i + 1), -27.4, -21.6, MAT.stone, world, {shadow: false});
  for (const z of [-27.2, -21.8]) {           // handrails up the steps
    for (const [x, y] of [[x1 + 2.2, .15], [x1 + .3, .6]]) slab(x - .025, x + .025, y, y + .95, z - .025, z + .025, MAT.gold, world, {r: 0});
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, 2.0, 10), MAT.gold); rail.position.set(x1 + 1.25, .375 + .95, z); rail.rotation.z = PI / 2 - Math.atan2(.45, 1.9); rail.castShadow = true; world.add(rail);
  }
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
  for (const z of [-66, -61, -56]) glazing('z', z, 2, 0, 2.8, 45.64, {glass: MAT.glass});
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
  const bulbs = kit([[new THREE.SphereGeometry(.045, 8, 6), MAT.gBulb]], {shadow: false});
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
  trunks.build(world); noAO.push(crowns.build(world)[0]);

  const tTrunk = kit([[G.trunk, MAT.bark]]), tCrown = kit([[G.crownCore, MAT.crownCore, true], [G.crownCards, MAT.foliage, true]]);
  const greens = ['#4a7a30', '#5a8c38', '#679a40', '#3f6c2a', '#78a548', '#527f33', '#6d9440'], blooms = ['#b8442e', '#c9553a', '#c9a23a', '#b04a3c'];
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
  tTrunk.build(world); noAO.push(tCrown.build(world)[1]);

  const shrubs = kit([[G.shrubCore, MAT.crownCore, true], [G.shrubCards, MAT.foliage, true]]);
  const sc = ['#3c6d2b', '#5a8f3a', '#a8352b', '#d1a92c', '#e8e2d8', '#7a9a3a', '#c4503a'];
  for (let i = 0; i < 70; i++) { const t = R(); shrubs.add(x0 - 1.5 + (x1 - x0 + 3) * t, 0, z0 - .2 + rr(-.3, .3), R() * 6, rr(.5, .9), rr(.5, .8), pick(sc)); }
  for (let i = 0; i < 40; i++) shrubs.add(rr(x1 + .8, x1 + 2.2), 0, rr(z0 + 10, z1), R() * 6, rr(.5, .8), rr(.5, .8), pick(sc));
  for (let i = 0; i < 26; i++) { const a = rr(.25, 1.5); shrubs.add(26.8 + 20.4 * Math.cos(a), 0, -24.1 + 20.4 * Math.sin(a), R() * 6, rr(.5, .8), rr(.5, .7), pick(sc)); }
  for (let i = 0; i < 18; i++) shrubs.add(rr(46, 51), 0, rr(-31.5, -30.8), R() * 6, rr(.45, .6), .6, pick(['#3c6d2b', '#5a8f3a']));
  for (let z = -78; z < 30; z += 2.2) if (z < -38 || z > -16) shrubs.add(63.6, 0, z, R() * 6, .6, .55, pick(sc));
  for (let i = 0; i < 10; i++) { const a = i / 10 * PI * 2; shrubs.add(56.5 + Math.cos(a) * 1.4, .5, -24.5 + Math.sin(a) * 1.4, a, .55, .5, pick(['#3c6d2b', '#5a8f3a', '#7a9a3a'])); }
  noAO.push(shrubs.build(world)[1]);
}

let roadCars = [];
function buildCars() {
  const cols = ['#f2f2f0', '#1d1f22', '#8e9399', '#b3261e', '#f2f2f0', '#2b4a7a', '#d9d4c8', '#5a5f66', '#c9c9c6', '#3a3d42'];
  const kits = {}; for (const k in G.cars) kits[k] = kit([[G.cars[k].body, MAT.paint, true], [G.cars[k].parts, MAT.carSet]]);
  const park = (x, z, ry, col) => kits[pick(['sedan', 'sedan', 'suv', 'suv', 'hatch'])].add(x, 0, z, ry, rr(.96, 1.02), 1, col ?? pick(cols));
  for (let z = -74.7; z < -42; z += 2.6) if (R() < .45) park(59.5, z + 1.3, pick([0, PI]));
  for (let x = 29.3; x < 61; x += 2.6) if (R() < .4) park(x + 1.3, 27.5, PI / 2);
  park(52, -17, 2.4, '#f2f2f0'); park(51, -1, 1.2, '#1d1f22');
  for (let gx = -42; gx < 56; gx += 16) for (let gz = 42; gz < 92; gz += 14) for (let k = 0; k < 4; k++) if (R() < .22) park(gx + k * 2.6 + 1.3, gz, PI / 2 + .55);
  for (const k in kits) kits[k].build(world);
  let li = 0;
  for (const [k, n] of [['sedan', 6], ['suv', 4], ['hatch', 4]]) {
    const body = new THREE.InstancedMesh(G.cars[k].body, MAT.paint, n), parts = new THREE.InstancedMesh(G.cars[k].parts, MAT.carSet, n);
    body.frustumCulled = parts.frustumCulled = false; body.castShadow = parts.castShadow = true;
    const cars = Array.from({length: n}, () => { const l = li++ % 4; return {lane: [68.9, 73.9, 80.1, 85.2][l], z: rr(-380, 380), v: rr(9, 16) * (l < 2 ? -1 : 1)}; });
    cars.forEach((c, i) => body.setColorAt(i, _c.set(pick(cols)))); body.instanceColor.needsUpdate = true;
    world.add(body, parts); roadCars.push({body, parts, cars});
  }
  // street lamps on both footpaths
  const lamps = kit([[G.streetLamp, MAT.trim], [G.streetHead, MAT.gStreet]]);
  for (let z = -380; z <= 380; z += 28) { if (z < -40 || z > -14) lamps.add(65.3, 0, z + 6); lamps.add(88.9, 0, z - 8, PI); }
  lamps.build(world);
}
function moveCars(dt) {
  for (const g of roadCars) {
    g.cars.forEach((c, i) => {
      c.z += c.v * dt; if (c.z > 400) c.z = -400; if (c.z < -400) c.z = 400;
      _o.position.set(c.lane, 0, c.z); _o.rotation.set(0, c.v > 0 ? -PI / 2 : PI / 2, 0); _o.scale.set(1, 1, 1); _o.updateMatrix();
      g.body.setMatrixAt(i, _o.matrix); g.parts.setMatrixAt(i, _o.matrix);
    });
    g.body.instanceMatrix.needsUpdate = g.parts.instanceMatrix.needsUpdate = true;
  }
}

const PEOPLE_COLS = ['#2d2a33', '#7a2832', '#e9e2d4', '#3b4f6b', '#b88a3e', '#5a3f63', '#1f1f22', '#c95b3c', '#8c8f74', '#d8c2a0'];
function people(k, pts) { pts.forEach(([x, y, z]) => k.add(x, y, z, R() * 6, rr(.95, 1.05), rr(.92, 1.06), pick(PEOPLE_COLS))); }
function buildPeople() {
  const k = personKit();
  const pts = [];
  for (let i = 0; i < 12; i++) pts.push([rr(-46, 16), FL, rr(-30.5, -22.5)]);
  for (let i = 0; i < 7; i++) pts.push([rr(46, 56), 0, rr(-36, -21)]);
  pts.push([64, 0, -30], [64, 0, -22]);
  people(k, pts); k.build(world);
}

/* ================= LAYOUTS ================= */
const SARI_COLS = ['#b3264a', '#0f6e6a', '#d08a1e', '#7a2c8c', '#c2385a', '#1f5fa8', '#e2b23c', '#2e8b57', '#d4567a', '#8c1c2c'], SKIN = ['#ffffff', '#ecd6c2', '#d9b89c', '#f5e6d6'];
let showPeople = store.get('people', true);
/* a crowd of realistic people (MakeHuman bodies, 16 seated and 8 standing bases, instanced): each base has a near and a far
   level of detail chosen by distance from the camera, clothes are tinted per person, heads move a little */
const HUMAN_GEOS = new Set(), CROWDS = [], crowdTime = {value: 0};
let HUMANS = null;
async function loadHumans() {
  const ids = {seated: ['af0', 'af1', 'af2', 'af3', 'af4', 'af5', 'af6', 'af7', 'am0', 'am1', 'am2', 'am3', 'am4', 'am5', 'am6', 'am7'], standing: ['af0', 'af1', 'af3', 'af4', 'am0', 'am1', 'am2', 'am5']};
  const out = {seated: [], standing: []};
  await Promise.all(Object.entries(ids).flatMap(([k, list]) => list.map(async (id, i) => {
    const g = await loadGLB(`models/${k === 'seated' ? 'aud' : 'stand'}/${id}.glb`);
    const v = {female: id[1] === 'f', near: [], far: []};
    let top = 0;
    g.scene.updateMatrixWorld(true);
    g.scene.traverse(o => { if (o.isMesh) { o.geometry.computeBoundingBox(); top = Math.max(top, o.geometry.boundingBox.max.y); } });
    // seated bases sit on the cushion (origin = under the hips); shorter legs settle a little deeper so the feet reach the floor
    let low = 9; g.scene.traverse(o => { if (o.isMesh) low = Math.min(low, o.geometry.boundingBox.min.y); });
    const lift = k === 'seated' ? Math.max(-.12, Math.min(.04, -.45 - low)) * .6 : 0; top += lift;
    const neckY = top - .27, shaded = new Map();
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      let n = o, name = ''; while (n && !/^(skin|cloth)/.test(name = n.name || '')) n = n.parent;
      const cloth = name.startsWith('cloth'), far = name.includes('_far');
      const geo = o.geometry.clone().applyMatrix4(o.matrixWorld); geo.translate(0, lift, 0); HUMAN_GEOS.add(geo);
      let m = o.material;
      if (!shaded.has(m)) {
        if (m.map && m.transparent) { m.alphaTest = .45; m.transparent = false; m.side = THREE.DoubleSide; }
        if (/ponytail|braid|bob0|long0|short0|bun|hair/i.test(m.name)) m.color.multiplyScalar(.35);
        m.roughness = cloth ? .7 : .6;
        if (!cloth && k === 'seated') m.onBeforeCompile = sh => {
          sh.uniforms.uT = crowdTime;
          sh.vertexShader = 'uniform float uT;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
            float hw = smoothstep(${neckY.toFixed(3)}, ${(neckY + .07).toFixed(3)}, transformed.y);
            #ifdef USE_INSTANCING
            float ph = float(gl_InstanceID) * 1.7;
            #else
            float ph = 0.;
            #endif
            float ya = sin(uT * .5 + ph) * .09 * hw, pa = sin(uT * .31 + ph * 1.3) * .04 * hw;
            vec3 q = transformed - vec3(0., ${neckY.toFixed(3)}, 0.);
            q = vec3(q.x * cos(ya) - q.z * sin(ya), q.y, q.x * sin(ya) + q.z * cos(ya));
            q = vec3(q.x, q.y * cos(pa) - q.z * sin(pa), q.y * sin(pa) + q.z * cos(pa));
            transformed = q + vec3(0., ${neckY.toFixed(3)}, 0.);`);
        };
        shaded.set(m, m);
      }
      (far ? v.far : v.near).push({geo, mat: m, cloth});
    });
    v.far = [mergeFar(v.far)];
    out[k][i] = v;
  })));
  HUMANS = out;
}
/* far people: one mesh per base (skin, hair and clothes merged, coloured per vertex; only the clothes take the per-person tint) */
const _avgCanvas = document.createElement('canvas'); _avgCanvas.width = _avgCanvas.height = 4;
function avgColour(mat) {
  const c = mat.color.clone();
  if (mat.map && mat.map.image) { try { const g = _avgCanvas.getContext('2d', {willReadFrequently: true}); g.clearRect(0, 0, 4, 4); g.drawImage(mat.map.image, 0, 0, 4, 4); const d = g.getImageData(0, 0, 4, 4).data; let r = 0, gg = 0, b = 0, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; } if (n) c.multiply(new THREE.Color().setRGB(r / n / 255, gg / n / 255, b / n / 255, THREE.SRGBColorSpace)); } catch {} }
  return c;
}
const FAR_MAT = M({vertexColors: true, roughness: .7});
FAR_MAT.onBeforeCompile = sh => {
  sh.vertexShader = 'attribute float tint;\n' + sh.vertexShader.replace('#include <color_vertex>', `vColor = vec3(1.0);
    #ifdef USE_COLOR
    vColor *= color;
    #endif
    #ifdef USE_INSTANCING_COLOR
    vColor = mix(vColor, vColor * instanceColor, tint);
    #endif`);
};
function mergeFar(parts) {
  const geos = parts.map(p => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', p.geo.attributes.position); g.setAttribute('normal', p.geo.attributes.normal); if (p.geo.index) g.setIndex(p.geo.index);
    const n = g.attributes.position.count, col = avgColour(p.mat), ca = new Float32Array(n * 3), ta = new Float32Array(n).fill(p.cloth ? 1 : 0);
    for (let i = 0; i < n; i++) { ca[i * 3] = col.r; ca[i * 3 + 1] = col.g; ca[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(ca, 3)); g.setAttribute('tint', new THREE.BufferAttribute(ta, 1));
    return g.index ? g.toNonIndexed() : g;
  });
  const geo = mergeGeometries(geos); HUMAN_GEOS.add(geo);
  return {geo, mat: FAR_MAT, cloth: true};
}
function personKit() {
  const list = [];
  const variant = (k, female) => { const vs = HUMANS[k].map((v, i) => [v, i]).filter(([v]) => female == null || v.female === female); return pick(vs)[1]; };
  return {
    add(x, y, z, ry, s = 1, sy = s, col) { const f = R() < .5; list.push({x, y, z, ry, s: s * rr(.97, 1.03), k: 'standing', v: variant('standing', f), col: f ? pick(SARI_COLS) : col || pick(PEOPLE_COLS)}); },
    sit(x, y, z, ry) { const f = R() < .5, a = ry + rr(-.08, .08); list.push({x: x - Math.sin(ry) * .04, y, z: z - Math.cos(ry) * .04, ry: a, s: rr(.96, 1.02), k: 'seated', v: variant('seated', f), col: pick(f ? SARI_COLS : PEOPLE_COLS)}); },
    build(g) {
      if (!list.length || !HUMANS) return [];
      const ms = [], groups = new Map();
      for (const p of list) { const key = p.k + p.v; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(p); }
      const crowd = {groups: []};
      for (const [key, ps] of groups) {
        const v = HUMANS[ps[0].k][ps[0].v], entry = {ps, near: [], far: []};
        for (const lod of ['near', 'far']) for (const part of v[lod]) {
          const m = new THREE.InstancedMesh(part.geo, part.mat, ps.length); m.count = 0;
          m.castShadow = lod === 'near'; m.receiveShadow = true; m.userData.people = true; m.visible = showPeople; m.frustumCulled = false;
          if (part.cloth) { ps.forEach((p, i) => m.setColorAt(i, _c.set(p.col))); m.instanceColor.needsUpdate = true; }
          m.userData.cloth = part.cloth; g.add(m); ms.push(m); entry[lod].push(m);
        }
        crowd.groups.push(entry);
      }
      CROWDS.push(crowd); crowdLOD(true);
      return ms;
    }
  };
}
/* near people get the detailed bodies, the rest the light ones; re-sorted when the camera moves */
const _lodAt = new THREE.Vector3(1e9, 0, 0);
function crowdLOD(force) {
  const cp = camera.position;
  if (!force && cp.distanceToSquared(_lodAt) < 4) return;
  _lodAt.copy(cp);
  for (let c = CROWDS.length - 1; c >= 0; c--) {
    const crowd = CROWDS[c];
    if (!crowd.groups.some(e => e.near.concat(e.far).some(m => m.parent))) { CROWDS.splice(c, 1); continue; }
    for (const e of crowd.groups) {
      let n = 0, f = 0;
      for (const p of e.ps) {
        _o.position.set(p.x, p.y, p.z); _o.rotation.set(0, p.ry, 0); _o.scale.setScalar(p.s); _o.updateMatrix();
        const near = (p.x - cp.x) ** 2 + (p.y - cp.y) ** 2 + (p.z - cp.z) ** 2 < 20 * 20;
        const tgt = near ? e.near : e.far, i = near ? n++ : f++;
        for (const m of tgt) { m.setMatrixAt(i, _o.matrix); if (m.userData.cloth) m.setColorAt(i, _c.set(p.col)); }
      }
      for (const m of e.near) { m.count = n; m.visible = showPeople && n > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      for (const m of e.far) { m.count = f; m.visible = showPeople && f > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    }
  }
}
function seatChair(pk, x, y, z, ry, p = .4) { if (R() < p) pk.sit(x, y + .5, z, ry); }
function seatSofa(pk, x, y, z, ry, p = .35) { for (const lx of [-.62, 0, .62]) if (R() < p) pk.sit(x + lx * Math.cos(ry), y + .45, z - lx * Math.sin(ry), ry); }   // on the 0.46 m cushion, hips mid-seat
function chairKit() { return kit([[G.chairFrame, MAT.gold], [G.chairPad, MAT.chairPad]]); }
function tableKit() { return kit([[G.tableCloth, MAT.cloth], [G.vase, MAT.gold], [G.flowers, MAT.flower, true]]); }
function sofaKit() { return kit([[G.sofa, MAT.sofa], [G.sofaLegs, MAT.copper]]); }
function roundTables(tk, ck, pk, cx, cz, y, n = 10) {
  tk.add(cx, y, cz, 0, 1, 1, pick(['#e7a3a8', '#f3e3c3', '#d9b04f', '#f6f0e4', '#c46a7a']));
  for (let k = 0; k < n; k++) { const a = k / n * PI * 2, x = cx + 1.35 * Math.cos(a), z = cz + 1.35 * Math.sin(a); ck.add(x, y, z, PI / 2 - a); seatChair(pk, x, y, z, PI / 2 - a); }
}
function buffetLine(bk, dk, x0, x1, z, y) { for (let x = x0; x <= x1 - 3; x += 3.1) { bk.add(x + 1.5, y, z); dk.add(x + 1.5, y, z); } }

function stageSet(group, s, led, lift) {
  const y = lift ?? 0, deck = slab(s.x0, s.x1, y, y + s.h, s.z0, s.z1, MAT.black, group);
  slab(s.x1, s.x1 + .04, y + .05, y + .1, s.z0, s.z1, MAT.gGold, group, {shadow: false});
  for (const zz of [s.z0 + 1, s.z1 - 1]) for (let i = 0; i < 3; i++) slab(s.x1, s.x1 + 1.2 - i * .4, y, y + s.h * (i + 1) / 4, zz - 1, zz + 1, MAT.black, group, {shadow: false});
  const lw = led.w, lh = led.h, ly = y + s.h + led.y + lh / 2;
  slab(s.x0 + .1, s.x0 + .4, y + s.h, ly + lh / 2 + .2, (s.z0 + s.z1) / 2 - lw / 2 - .2, (s.z0 + s.z1) / 2 + lw / 2 + .2, MAT.black, group);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(lw, lh), MAT.led); screen.position.set(s.x0 + .42, ly, (s.z0 + s.z1) / 2); screen.rotation.y = PI / 2; group.add(screen);
  return deck;
}

/* a box of length len along direction (ux, uz) from point (ax, az) */
function along(g, ax, az, ux, uz, len, w, y0, y1, mat, shadow = true) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(len, y1 - y0, w, 1, .02), mat);
  m.position.set(ax + ux * len / 2, (y0 + y1) / 2, az + uz * len / 2); m.rotation.y = Math.atan2(-uz, ux);
  m.castShadow = shadow; m.receiveShadow = true; g.add(m); return m;
}
/* runway from the stage, splitting into a Y; chairs in rows facing the runway; live video console between the arms */
function buildRamp(g, y, ck, pk, sk, lt) {
  const cz = HC.z, H = STAGE.h, {RW, split, armLen, ah} = RAMP, x0 = STAGE.x1, top = y + H;
  const deck = M({color: 0x0d0c0c, roughness: .22, metalness: .1}), edge = MAT.gWhite, steps = MAT.black;
  const arms = [1, -1].map(s => ({s, ux: Math.cos(ah), uz: s * Math.sin(ah)}));
  // runway: straight spine, then two arms, each with a lit edge on both sides
  along(g, x0 - .05, cz, 1, 0, split - x0 + RW / 2, RW, y, top, deck);
  for (const sd of [1, -1]) along(g, x0, cz + sd * (RW / 2 - .03), 1, 0, split - x0 - RW * .45, .05, top, top + .015, edge, false);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(RW * .72, RW * .72, H, 6), deck); hub.position.set(split, y + H / 2, cz); hub.rotation.y = PI / 6; hub.castShadow = hub.receiveShadow = true; g.add(hub);
  for (const a of arms) {
    along(g, split, cz, a.ux, a.uz, armLen, RW, y, top, deck);
    for (const sd of [1, -1]) { const nx = -a.uz * sd * (RW / 2 - .03), nz = a.ux * sd * (RW / 2 - .03); along(g, split + nx + a.ux * RW * .7, cz + nz + a.uz * RW * .7, a.ux, a.uz, armLen - RW * .7, .05, top, top + .015, edge, false); }
    // stairs down at the end of each arm
    const ex = split + a.ux * armLen, ez = cz + a.uz * armLen, n = 7;
    for (let i = 0; i < n; i++) along(g, ex + a.ux * i * .3, ez + a.uz * i * .3, a.ux, a.uz, .3, RW, y, y + H * (n - i) / (n + 1), steps, false);
    a.end = [ex + a.ux * n * .3, ez + a.uz * n * .3];
  }
  // sofa rows parallel to the runway, bending with the arms; every sofa faces the runway
  let seats = 0;
  const put = (x, z, fx, fz) => { if (Math.abs(z - cz) > 19.4) return; const ry = Math.atan2(-fx, -fz); sk.add(x, y, z, ry); seatSofa(pk, x, y, z, ry, .5); seats += 3; };
  for (const a of arms) {
    const s = a.s, k = Math.abs(a.uz), nx = -k, nz = s * a.ux;      // normal of the arm, pointing to the stage side
    for (let r = 0; r < 10; r++) {
      const d = RW / 2 + 1.6 + r * 1.75, t0 = d * (1 - a.ux) / k, jx = split + nx * d + a.ux * t0;   // where the straight row meets the bent one
      for (let x = -39.6; x < jx - 1.5; x += 2.5) put(x, cz + s * d, 0, -s);
      for (let t = t0 + 1.5; t < armLen - 1; t += 2.5) put(split + nx * d + a.ux * t, cz + nz * d + a.uz * t, -nx, -nz);
    }
  }
  // the live console between the arms (desk, decks, lighting desk, camera; staffed by the crew)
  const kx = split + 11.5, kz = cz; liveConsole(g, y, kx, kz);
  const tri = kit([[merge([T(new THREE.CylinderGeometry(.02, .02, 1.5, 6), .25, .7, 0, 0, 0, .35), T(new THREE.CylinderGeometry(.02, .02, 1.5, 6), -.13, .7, .22, -.3, 0, -.2), T(new THREE.CylinderGeometry(.02, .02, 1.5, 6), -.13, .7, -.22, .3, 0, -.2), T(new THREE.BoxGeometry(.4, .25, .2), 0, 1.5, 0)]), MAT.black]]);
  for (const a of arms) tri.add(a.end[0] + 2.2, y, a.end[1] - a.s * 1.5);
  tri.build(g);
  label('Y ramp', `${RW} m wide · ${H} m high`, (x0 + split) / 2, top + 1.6, cz, 'inside', '', 'ball');
  buildRamp.size = rampSizes([{t: 'line', a: [x0, cz], b: [split, cz]}, ...arms.map(a => ({t: 'line', a: [split, cz], b: [split + a.ux * armLen, cz + a.uz * armLen]}))], y);
  // sofa rows between the arms, behind and beside the console, facing the stage
  for (const [x, z0] of [[kx, 4.2], [kx + 3.1, 4.2], [kx + 5.9, 2.2], [kx + 8.7, 2.2]]) {
    const z1 = Math.min(13.8, (x - split) * Math.tan(ah) - 3.6);
    for (const sd of [1, -1]) for (let z = z0 + 1.2; z + 1.2 <= z1 + .01; z += 2.5) { sk.add(x, y, cz + sd * z, PI / 2); seatSofa(pk, x, y, cz + sd * z, PI / 2, .5); seats += 3; }
  }
  // lounge seating for the rest of the hall, behind the console
  for (let r = 0; r < 8; r++) for (const base of [cz - 2 - 16.2, cz + 2]) for (let i = 0; i < 6; i++) {
    const x = 16 + r * 3, z = base + 1.35 + i * 2.7; sk.add(x, y, z, PI / 2); lt.add(x - 1.15, y, z); seatSofa(pk, x, y, z, PI / 2);
  }
  return seats;
}

/* runway sizes: one dimension line per piece (with the Dimensions switch) and a summary for the caption */
const rampDimGroup = new THREE.Group(); dimGroup.add(rampDimGroup);
const mft = m => `${Math.round(m * 10) / 10} m (${Math.round(m * 3.281)} ft)`;
function rampSizes(pieces, y) {
  while (rampDimGroup.children.length) rampDimGroup.children.pop().geometry.dispose();
  const mat = new THREE.LineBasicMaterial({color: 0xe6c27f, depthTest: false, transparent: true}), yy = y + STAGE.h + .12;
  const line = pts => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new V3(x, yy, z))), mat); l.renderOrder = 10; rampDimGroup.add(l); };
  let total = 0;
  for (const p of pieces) {
    if (p.t === 'line') {
      const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), ux = (p.b[0] - p.a[0]) / len, uz = (p.b[1] - p.a[1]) / len; total += len;
      line([p.a, p.b]); for (const e of [p.a, p.b]) line([[e[0] - uz * 1.2, e[1] + ux * 1.2], [e[0] + uz * 1.2, e[1] - ux * 1.2]]);
      label(mft(len), '', (p.a[0] + p.b[0]) / 2, yy + 1, (p.a[1] + p.b[1]) / 2, 'dim', 'dim', 'ball');
    } else if (p.t === 'disc') {
      line([[p.c[0], p.c[1] - p.r], [p.c[0], p.c[1] + p.r]]);
      label('Round platform ⌀ ' + mft(p.r * 2), '', p.c[0], yy + 1, p.c[1] + p.r * .5, 'dim', 'dim', 'ball');
      return `runway ${mft(total)} long, ${mft(RAMP.RW)} wide, round platform ${mft(p.r * 2)} across, ${mft(STAGE.h)} high`;
    } else {
      const span = Math.abs(p.a1 - p.a0), full = span >= PI * 2 - 1e-3, len = span * p.r; total += len;
      line(Array.from({length: 49}, (_, i) => { const a = p.a0 + (p.a1 - p.a0) * i / 48; return [p.c[0] + p.r * Math.cos(a), p.c[1] + p.r * Math.sin(a)]; }));
      if (full) { line([[p.c[0], p.c[1] - p.r], [p.c[0], p.c[1] + p.r]]); label('Ring ⌀ ' + mft(p.r * 2), 'round: ' + mft(len), p.c[0], yy + 1, p.c[1] + p.r * .5, 'dim', 'dim', 'ball'); }
      else { const a = (p.a0 + p.a1) / 2; label('Arc ' + mft(len), 'radius ' + mft(p.r), p.c[0] + p.r * Math.cos(a), yy + 1, p.c[1] + p.r * Math.sin(a), 'dim', 'dim', 'ball'); }
    }
  }
  return `runway ${mft(total)} long, ${mft(RAMP.RW)} wide, ${mft(STAGE.h)} high`;
}
/* ---------- the other runway designs (floor-plan sketches ramp_2 … ramp_5) ---------- */
/* an annular band (part of a ring) as one mesh, angles in radians with x = cos, z = sin */
function bandArc(g, cx, cz, r, a0, a1, w, y0, y1, mat, shadow = true) {
  if (a1 < a0) [a0, a1] = [a1, a0];
  const full = a1 - a0 >= PI * 2 - 1e-3, n = Math.max(12, Math.ceil((a1 - a0) * r / .35)), ri = r - w / 2, ro = r + w / 2, pos = [], idx = [];
  const V = (rad, a, yy) => { pos.push(cx + rad * Math.cos(a), yy, cz + rad * Math.sin(a)); return pos.length / 3 - 1; };
  const rings = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; rings.push([V(ri, a, y1), V(ro, a, y1), V(ro, a, y0), V(ri, a, y0)]); }
  for (let i = 0; i < n; i++) { const A = rings[i], B = rings[i + 1]; for (const k of [0, 1, 3]) { const k2 = (k + 1) % 4; idx.push(A[k], B[k], B[k2], A[k], B[k2], A[k2]); } }
  if (!full) { const A = rings[0], B = rings[n]; idx.push(A[0], A[1], A[2], A[0], A[2], A[3], B[0], B[2], B[1], B[0], B[3], B[2]); }
  let geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx);
  geo = geo.toNonIndexed(); geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = true; g.add(m); return m;
}
/* the live console: a desk with the DJ decks and the lighting desk, program monitors, a camera on a tripod, a railing;
   it faces -x (the stage). The crew (crew.js) staffs it: camera operator, DJ, lighting operator and a floor manager. */
let CONSOLE = null;
function liveConsole(g, y, kx, kz) {
  const top = y + .45, dt = top + .78;
  slab(kx - 2, kx + 2, y, top, kz - 2, kz + 2, MAT.black, g);
  slab(kx - 1.05, kx - .45, dt - .04, dt, kz - 1.75, kz + .55, MAT.trim, g);                  // desk top, knees go under it
  slab(kx - 1.05, kx - 1.0, top, dt - .04, kz - 1.75, kz + .55, MAT.black, g);
  for (const z of [kz - 1.72, kz + .52]) slab(kx - 1.05, kx - .45, top, dt - .04, z - .03, z + .03, MAT.black, g);
  const gear = new THREE.Group(); g.add(gear);
  const glow = c => M({color: 0x101010, emissive: c, emissiveIntensity: 1, roughness: .35}), dark = M({color: 0x141414, roughness: .45, metalness: .35});
  const box = (w, h, d, x, yy, z, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, yy, z); m.castShadow = true; m.receiveShadow = true; gear.add(m); return m; };
  const sz = kz - 1.15;
  for (const dz of [-.3, .5]) { box(.34, .07, .32, kx - .72, dt + .035, sz + dz, dark); const jog = new THREE.Mesh(new THREE.CylinderGeometry(.11, .11, .012, 28), glow(0x2f7dff)); jog.position.set(kx - .72, dt + .077, sz + dz); gear.add(jog); }
  box(.3, .06, .26, kx - .72, dt + .03, sz + .1, dark);                                              // mixer
  for (let i = 0; i < 4; i++) box(.012, .004, .07, kx - .66, dt + .062, sz + .01 + i * .06, glow(0x37ff8b));
  box(.3, .012, .22, kx - .85, dt + .006, sz - .62, dark);                                            // laptop
  const lid = box(.012, .2, .3, kx - .98, dt + .1, sz - .62, glow(0x9fc4ff)); lid.rotation.z = .25;
  box(.42, .06, .6, kx - .7, dt + .03, kz + .05, dark);                                               // lighting desk
  for (let r = 0; r < 2; r++) for (let i = 0; i < 9; i++) box(.02, .004, .02, kx - .62 - r * .1, dt + .062, kz - .18 + i * .058, glow(i % 3 ? 0xffb347 : 0xff4f6d));
  box(.03, .26, .5, kx - .97, dt + .21, kz + .05, glow(0x9b59ff));                                   // lighting screen
  for (const z of [kz - .55, kz - 1.55]) box(.04, .3, .5, kx - 1.0, dt + .3, z, glow(0x6d9ad8));    // program monitors
  const stool = new THREE.Group(); stool.position.set(kx - .1, top, sz);
  for (const [r0, r1, h, yy] of [[.19, .19, .06, .49], [.025, .025, .45, .24], [.2, .22, .03, .015]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, 20), dark); c.position.y = yy; c.castShadow = true; stool.add(c); }
  g.add(stool);
  // the camera: fluid head on a tripod, two pan bars back towards the operator
  const hx = kx - .9, hz = kz + 1.45, hy = top + 1.38;
  for (let i = 0; i < 3; i++) { const a = i / 3 * PI * 2 + .4, fx = hx + Math.cos(a) * .42, fz = hz + Math.sin(a) * .42, len = Math.hypot(.42, hy - top - .05); const leg = new THREE.Mesh(new THREE.CylinderGeometry(.016, .012, len, 6), MAT.black); leg.position.set((hx + fx) / 2, (hy - .05 + top) / 2, (hz + fz) / 2); leg.lookAt(fx, top, fz); leg.rotateX(PI / 2); leg.castShadow = true; g.add(leg); }
  const panHead = new THREE.Group(); panHead.position.set(hx, hy, hz); g.add(panHead);
  const part = (geo, mat, x, yy, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, yy, z); m.castShadow = true; panHead.add(m); return m; };
  part(new THREE.BoxGeometry(.44, .24, .18), MAT.black, -.12, .14, 0);
  part(new THREE.CylinderGeometry(.07, .085, .32, 16), MAT.black, -.48, .14, 0).rotation.z = PI / 2;
  part(new THREE.BoxGeometry(.12, .08, .1), MAT.black, .08, .3, .08);
  part(new THREE.SphereGeometry(.03, 8, 6), M({color: 0x220000, emissive: 0xff2020, emissiveIntensity: 3}), .02, .3, -.05);
  for (const zz of [-.11, .11]) { const bar = part(new THREE.CylinderGeometry(.012, .012, .5, 8), MAT.steel, .27, -.09, zz); bar.rotation.z = PI / 2 + Math.atan2(.17, .5); }
  CONSOLE = {kx, kz, y, panHead};
  label('Live console', 'camera · DJ · lights', kx, y + 3.6, kz, 'inside', '', 'ball');
  const q = 3.3, rail = (ax, az, ux, uz, len) => { for (const h of [.55, 1.02]) along(g, ax, az, ux, uz, len, .05, y + h, y + h + .05, MAT.steel, false); for (let t = 0; t <= len + .01; t += len / Math.round(len / 1.1)) along(g, ax + ux * t - ux * .025, az + uz * t - uz * .025, ux, uz, .05, .05, y, y + 1.05, MAT.steel, false); };
  rail(kx - q, kz - q, 1, 0, 2 * q); rail(kx - q, kz + q, 1, 0, 2 * q); rail(kx - q, kz - q, 0, 1, 2 * q); rail(kx + q, kz - q, 0, 1, q - .7); rail(kx + q, kz + .7, 0, 1, q - .7);
}
/* videographer platform (inside the small ring): a low deck, a camera on a tripod and one operator */
function videoPlatform(g, y, kx, kz, pk) {
  slab(kx - 1.3, kx + 1.3, y, y + .3, kz - 1.3, kz + 1.3, MAT.black, g);
  const tri = kit([[merge([T(new THREE.CylinderGeometry(.02, .02, 1.5, 6), .25, .7, 0, 0, 0, .35), T(new THREE.CylinderGeometry(.02, .02, 1.5, 6), -.13, .7, .22, -.3, 0, -.2), T(new THREE.CylinderGeometry(.02, .02, 1.5, 6), -.13, .7, -.22, .3, 0, -.2), T(new THREE.BoxGeometry(.4, .25, .2), 0, 1.5, 0)]), MAT.black]]);
  tri.add(kx - .4, y + .3, kz, 0); tri.build(g);
  pk.add(kx + .5, y + .3, kz + .2, PI / 2, 1, 1, pick(PEOPLE_COLS));
  label('Videographer', 'inside the ring', kx, y + 2.6, kz, 'inside', '', 'ball');
}
/* two sofas (as rectangles 2.3 × 1.0) overlap? separating-axis test */
function sofaOverlap(a, b) {
  const ax = [[Math.cos(a.ry), -Math.sin(a.ry)], [Math.sin(a.ry), Math.cos(a.ry)]], bx = [[Math.cos(b.ry), -Math.sin(b.ry)], [Math.sin(b.ry), Math.cos(b.ry)]], he = [1.15, .5];
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const axis of [...ax, ...bx]) {
    const proj = (axes) => he[0] * Math.abs(axes[0][0] * axis[0] + axes[0][1] * axis[1]) + he[1] * Math.abs(axes[1][0] * axis[0] + axes[1][1] * axis[1]);
    if (Math.abs(dx * axis[0] + dz * axis[1]) > proj(ax) + proj(bx)) return false;
  }
  return true;
}
/* a traced runway: deck pieces with lit edges, round joints, consoles, and sofa rows that follow the runway and face it */
function buildRampSpec(g, y, spec, sk, pk, lt) {
  const {RW} = RAMP, H = STAGE.h, top = y + H, deck = M({color: 0x0d0c0c, roughness: .22, metalness: .1}), edge = MAT.gWhite;
  for (const p of spec.pieces) {
    if (p.t === 'line') {
      const [ax, az] = p.a, [bx, bz] = p.b, len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
      along(g, ax, az, ux, uz, len, RW, y, top, deck);
      // lit edges stop short of a joint so they never cross another runway's deck
      const atHub = (hx, hz) => spec.hubs.some(([qx, qz]) => Math.hypot(hx - qx, hz - qz) < .1), s0 = atHub(ax, az) ? RW / 2 : 0, s1 = atHub(bx, bz) ? RW / 2 : 0;
      for (const sd of [1, -1]) { const nx = -uz * sd * (RW / 2 - .03), nz = ux * sd * (RW / 2 - .03); along(g, ax + nx + ux * s0, az + nz + uz * s0, ux, uz, len - s0 - s1, .05, top, top + .015, edge, false); }
    } else if (p.t === 'disc') {
      // round platform: solid deck, lit rim that stops where the runway joins, and a planted island in the middle
      bandArc(g, p.c[0], p.c[1], p.r / 2, -PI, PI, p.r, y, top, deck);
      const join = Math.asin(RW / 2 / p.r);
      bandArc(g, p.c[0], p.c[1], p.r - .03, -PI + join, PI - join, .05, top, top + .015, edge, false);
      if (spec.island) {
        const {c: [ix, iz], r: ir} = spec.island, mound = new THREE.Mesh(new THREE.CylinderGeometry(ir * .92, ir, .22, 40), M({color: 0x4c6a2a, roughness: 1}));
        mound.position.set(ix, top + .11, iz); mound.castShadow = mound.receiveShadow = true; g.add(mound);
        const leaves = kit([[G.potPlant, MAT.foliageGreen]]), flowers = kit([[new THREE.IcosahedronGeometry(.045, 0), M({color: 0xfbfbf4, roughness: .6})]], {shadow: false});
        for (let i = 0; i < 22; i++) { const a = R() * PI * 2, rad = Math.sqrt(R()) * (ir - .35); const sy = rr(.6, 1.1); leaves.add(ix + Math.cos(a) * rad, top + .5 - 1.75 * sy * .9, iz + Math.sin(a) * rad, R() * 6, rr(.75, 1.25), sy); }
        for (let i = 0; i < 90; i++) { const a = R() * PI * 2, rad = Math.sqrt(R()) * (ir - .12); flowers.add(ix + Math.cos(a) * rad, top + .24 + R() * .45 * (1 - rad / ir), iz + Math.sin(a) * rad, 0, rr(.7, 1.3)); }
        leaves.build(g); flowers.build(g);
      }
    } else {
      bandArc(g, p.c[0], p.c[1], p.r, p.a0, p.a1, RW, y, top, deck);
      for (const sd of [1, -1]) bandArc(g, p.c[0], p.c[1], p.r + sd * (RW / 2 - .03), p.a0, p.a1, .05, top, top + .015, edge, false);
    }
  }
  for (const [hx, hz] of spec.hubs) { const hub = new THREE.Mesh(new THREE.CylinderGeometry(RW / 2, RW / 2, H, 28), deck); hub.position.set(hx, y + H / 2, hz); hub.castShadow = hub.receiveShadow = true; g.add(hub); }
  for (const c of spec.consoles) c.kind === 'video' ? videoPlatform(g, y, c.x, c.z, pk) : liveConsole(g, y, c.x, c.z);
  label(spec.label, `${RW} m wide · ${H} m high`, (STAGE.x1 + spec.pieces[0].b[0]) / 2, top + 1.6, HC.z, 'inside', '', 'ball');
  // sofa rows offset from every runway piece, nearest rows first; a sofa is kept only if it clears the runway, the consoles,
  // the enclosed areas, the walls and every sofa already placed
  const cand = [];
  for (const p of spec.pieces.filter((_, i) => !spec.rowsFrom || spec.rowsFrom.includes(i)).concat(spec.seatArcs || [])) for (let r = 0; r < 12; r++) for (const sd of [1, -1]) {
    const off = RW / 2 + 1.5 + r * 1.75;
    if (p.t === 'line') {
      const [ax, az] = p.a, [bx, bz] = p.b, len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len, nx = -uz * sd, nz = ux * sd;
      for (let t = 1.3; t < (spec.extend ? len + 60 : len - .4); t += 2.5) cand.push({x: ax + ux * t + nx * off, z: az + uz * t + nz * off, fx: -nx, fz: -nz, rank: r});
    } else {
      const rad = p.r + sd * off; if (rad < 2.5) continue;
      const span = p.a1 - p.a0, n = Math.floor(Math.abs(span) * rad / 2.5);
      for (let i = 0; i < n; i++) { const a = p.a0 + span * (i + .5) / n; cand.push({x: p.c[0] + rad * Math.cos(a), z: p.c[1] + rad * Math.sin(a), fx: -Math.cos(a) * sd, fz: -Math.sin(a) * sd, rank: r}); }
    }
  }
  // the hall behind the runway: straight rows facing the stage
  const far = Math.max(...spec.pieces.flatMap(p => p.t === 'line' ? [p.a[0], p.b[0]] : [p.c[0] + p.r]), ...spec.consoles.map(k => k.x + 3.3));
  if (spec.backFill !== false) for (let x = far + 2.4, r = 0; x < HALL.x1 - 3; x += 1.75, r++) for (let z = HC.z - 16.4; z <= HC.z + 16.5; z += 2.5) cand.push({x, z, fx: -1, fz: 0, rank: 20 + r});
  cand.sort((a, b) => a.rank - b.rank);
  const placed = [], clear = RW / 2 + .3;
  for (const c of cand) {
    c.ry = Math.atan2(-c.fx, -c.fz);
    if (c.x < STAGE.x1 + 2.8 || c.x > HALL.x1 - 3 || Math.abs(c.z - HC.z) > 17.6) continue;
    if (spec.inside(c.x, c.z) || (spec.aisle && spec.aisle(c.x, c.z)) || (spec.reserved && spec.reserved(c.x, c.z))) continue;
    if (spec.consoles.some(k => Math.abs(c.x - k.x) < (k.kind === 'video' ? 2.6 : 4.6) && Math.abs(c.z - k.z) < (k.kind === 'video' ? 2.6 : 4.6))) continue;
    const cs = Math.cos(c.ry), sn = Math.sin(c.ry);
    const probes = [[0, 0], [1.1, 0], [-1.1, 0], [1.1, .45], [-1.1, .45], [1.1, -.45], [-1.1, -.45]].map(([lx, lz]) => [c.x + lx * cs + lz * sn, c.z - lx * sn + lz * cs]);
    if (probes.some(([px, pz]) => spec.pieces.some(p => pieceDist(p, px, pz).d < clear) || spec.hubs.some(([hx, hz]) => Math.hypot(px - hx, pz - hz) < RW / 2 + .3) || spec.inside(px, pz))) continue;
    if (placed.some(o => sofaOverlap(o, c))) continue;
    placed.push(c);
  }
  for (const c of placed) { sk.add(c.x, y, c.z, c.ry); seatSofa(pk, c.x, y, c.z, c.ry, .5); }
  let seats = placed.length * 3;
  if (spec.lounge) {
    const {S, kx, ang} = spec.lounge, t = Math.tan(ang);
    for (const [x, z0] of [[kx - 6.2, 2.2], [kx - 3.4, 4.9], [kx + 3.4, 4.9], [kx + 6.2, 2.2], [kx + 9, 2.2]]) {
      const z1 = Math.min(15.6, (x - S[0]) * t - 3.4);
      for (const sd of [1, -1]) for (let z = z0 + 1.2; z + 1.2 <= z1 + .01; z += 2.5) { sk.add(x, y, HC.z + sd * z, PI / 2); seatSofa(pk, x, y, HC.z + sd * z, PI / 2, .5); seats += 3; }
    }
    for (let r = 0; r < 8; r++) for (const base of [HC.z - 18.2, HC.z + 2]) for (let i = 0; i < 6; i++) {
      const x = 16 + r * 3, z = base + 1.35 + i * 2.7; sk.add(x, y, z, PI / 2); lt.add(x - 1.15, y, z); seatSofa(pk, x, y, z, PI / 2); seats += 3;
    }
  }
  return seats;
}
function buildBall(kind) {
  clearGroup(ballGroup); dropLabels('ball'); curRamp = RAMPS[kind] || null; CONSOLE = null;
  while (rampDimGroup.children.length) rampDimGroup.children.pop().geometry.dispose();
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
  const pk = personKit();
  if (kind === 'theatre') {
    const blocks = [18, 24, 18], pitch = .56, aisle = 2;
    let z = HC.z - (60 * pitch + 2 * aisle) / 2; const zs = [];
    blocks.forEach(n => { for (let i = 0; i < n; i++) zs.push(z + pitch * (i + .5)); z += n * pitch + aisle; });
    for (let r = 0; r < 25; r++) zs.forEach(zz => { ck.add(-39.4 + r, y, zz, PI / 2); seatChair(pk, -39.4 + r, y, zz, PI / 2); });
    slab(-11, -6.5, y, y + .4, HC.z - 3, HC.z + 3, MAT.black, g);
    slab(-10, -7.6, y + .4, y + 1.3, HC.z - 2.2, HC.z + 2.2, MAT.trim, g);
    label('FOH / operator desk', '', -8.5, y + 2.8, HC.z, 'inside', '', 'ball');
    for (let i = 0; i < 4; i++) bk.add(34.5, y, HC.z - 9 + i * 6, PI / 2);
    people(pk, [[33, y, HC.z - 9], [33, y, HC.z - 3], [33, y, HC.z + 3], [-8.6, y + .4, HC.z + .5]]);
    text = `${(25 * 60).toLocaleString('en-IN')} seats · theatre style`;
  } else if (kind === 'round') {
    for (let c = 0; c < 10; c++) for (let r = 0; r < 9; r++) roundTables(tk, ck, pk, -33 + c * 4.5, HC.z + (r - 4) * 4.25, y);
    slab(-42.4, -36.2, y, y + .03, HC.z - 8, HC.z + 8, MAT.marble, g, {tile: [2], shadow: false});
    for (let i = 0; i < 5; i++) buffetLine(bk, dk, 14, 35, HC.z - 14 + i * 7, y);
    people(pk, Array.from({length: 14}, () => [rr(14, 35), y, HC.z - 14 + Math.floor(R() * 5) * 7 + 1.15]));
    text = `${(90 * 10).toLocaleString('en-IN')} seats · 90 tables of 10`;
  } else if (kind === 'ramp') {
    const seats = buildRamp(g, y, ck, pk, sk, lt);
    text = `Y ramp · ${buildRamp.size} · ${seats.toLocaleString('en-IN')} ramp-side sofa seats + 288 lounge seats`;
  } else if (RAMPS[kind]) {
    const seats = buildRampSpec(g, y, RAMPS[kind], sk, pk, lt);
    text = `${RAMPS[kind].label} · ${rampSizes(RAMPS[kind].pieces, y)} · ${seats.toLocaleString('en-IN')} sofa seats facing the runway`;
  } else if (kind === 'reception') {
    const sofa = new THREE.Mesh(G.sofa, MAT.sofa); sofa.position.set(-46.5, y + STAGE.h, HC.z); sofa.rotation.y = PI / 2; g.add(sofa);
    let n = 0;
    for (let r = 0; r < 20; r++) for (const base of [HC.z - 2 - 16.2, HC.z + 2]) for (let i = 0; i < 6; i++) {
      const x = -36 + r * 3, z = base + 1.35 + i * 2.7; sk.add(x, y, z, PI / 2); lt.add(x - 1.15, y, z); seatSofa(pk, x, y, z, PI / 2); n++;
    }
    for (let i = 0; i < 2; i++) buffetLine(bk, dk, 26, 37, HC.z - 12 + i * 24, y);
    people(pk, Array.from({length: 40}, () => [rr(-38, 24), y, HC.z + rr(-1.6, 1.6)]));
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
  const ct = kit([[G.cocktail, MAT.cloth]]), um = kit([[G.umbrella, MAT.cloth], [G.pole, MAT.trim]]), pk = personKit();
  if (kind !== 'lounge') stageSet(g, LSTAGE, {w: 10, h: 3.4, y: .6}, .1);
  if (kind === 'theatre') {
    const zs = []; let z = LC.z - (28 * .56 + 2) / 2;
    for (let b = 0; b < 2; b++) { for (let i = 0; i < 14; i++) zs.push(z + .56 * (i + .5)); z += 14 * .56 + 2; }
    for (let r = 0; r < 25; r++) zs.forEach(zz => { ck.add(-26 + r, .1, zz, PI / 2); seatChair(pk, -26 + r, .1, zz, PI / 2); });
    text = '700 seats · theatre style';
  } else if (kind === 'round') {
    for (let c = 0; c < 8; c++) for (let r = 0; r < 5; r++) roundTables(tk, ck, pk, -23.5 + c * 5.5, LC.z + (r - 2) * 7, .1);
    buffetLine(bk, dk, -20, 16, LAWN.z0 + 2.2, .1);
    people(pk, Array.from({length: 12}, () => [rr(-20, 16), .1, LAWN.z0 + 3.4]));
    text = '400 seats · 40 tables of 10';
  } else if (kind === 'reception') {
    for (let c = 0; c < 10; c++) for (let r = 0; r < 7; r++) ct.add(-24 + c * 4.3 + rr(-.6, .6), .1, LC.z - 13 + r * 4.4 + rr(-.6, .6));
    for (let i = 0; i < 12; i++) { const x = -22 + i * 3.4; sk.add(x, .1, LAWN.z1 - 1.6, 0); seatSofa(pk, x, .1, LAWN.z1 - 1.6, 0); }
    buffetLine(bk, dk, -20, 16, LAWN.z0 + 2.2, .1);
    people(pk, Array.from({length: 70}, () => [rr(-26, 19), .1, rr(LC.z - 15, LC.z + 16)]));
    text = '800 guests · cocktail and buffet';
  } else if (kind === 'lounge') {
    for (let i = 0; i < 12; i++) {
      const cx = -26 + (i % 4) * 13, cz = LC.z - 12 + Math.floor(i / 4) * 12;
      sk.add(cx, .1, cz - 1.3, PI); sk.add(cx, .1, cz + 1.3, 0); seatSofa(pk, cx, .1, cz - 1.3, PI, .5); seatSofa(pk, cx, .1, cz + 1.3, 0, .5); lt.add(cx, .1, cz); um.add(cx + 2.4, .1, cz);
    }
    buffetLine(bk, dk, -12, 4, LAWN.z0 + 2.2, .1);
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
  console: {name: 'Live console view', p: [5.6, FL + 3.0, HC.z], t: [-40, FL + .6, HC.z], eye: true},
  follow: {name: 'Ramp walk · follow PMG', p: [-41, FL + 2.5, HC.z + 8.5], t: [-49.9, FL + 2.6, HC.z + 11.2]},
  counter: {name: 'Live counter', p: [-8, FL + 1.7, -62.5], t: [-19, FL + 2.6, -72], eye: true},
  lawn: {name: 'Lawn', p: [-52, 26, 46], t: [-6, 0, 2]},
  lawnEye: {name: 'Lawn · eye level', p: [17, 1.7, 24], t: [-20, 2, -6], eye: true},
  parking: {name: 'Parking', p: [50, 34, 122], t: [4, 0, 62]}
};
const VIEW_ORDER = ['aerial', 'site', 'cutaway', 'road', 'gate', 'porch', 'forecourt', 'lobby', 'ballroom', 'stage', 'corner', 'counter', 'console', 'follow', 'lawn', 'lawnEye', 'parking'];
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
  if ((key === 'console' || key === 'follow') && !isRamp(curBall) && setBall) setBall('ramp');   // the console and the walk only exist in the ramp layout
  followPrev = null;
  current = key; exitWalk(true);
  $$('#views .vbtn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === key)));
  $('#viewName').textContent = v.name;
  try { history.replaceState(null, '', '#' + key); } catch {}
  const {p, t} = v.follow ? followTarget(v) : viewTarget(v);
  if (instant || reduced) { camera.position.copy(p); controls.target.copy(t); tween = null; controls.update(); if (fromTour && tour) tourArrive(); return; }
  const dist = camera.position.distanceTo(p);
  tween = {fp: camera.position.clone(), ft: controls.target.clone(), tp: p, tt: t, k: 0, dur: Math.min(2.6, 1.1 + dist / 160), lift: Math.min(45, dist * .22)};
}
/* the follow view: frame PMG from ahead of her, then move the camera with her (orbiting still works) */
let show = null, followPrev = null, pmgLabel = null;
function followTarget(v) {
  const L = show && show.lead();
  if (!L) return {p: new V3(...v.p), t: new V3(...v.t)};
  const t = L.head.clone(); t.y -= .25;
  const side = new V3(-L.dir.z, 0, L.dir.x);
  return {p: t.clone().addScaledVector(L.dir, 5.2).addScaledVector(side, 1.6).add(new V3(0, .55, 0)), t};
}
function followTick() {
  const L = show.lead();
  if (pmgLabel) { pmgLabel.on = !!L && show.group.visible; if (L) pmgLabel.p.copy(L.head).y += .3; }
  if (current !== 'follow' || walking || !L) { followPrev = null; return; }
  if (!followPrev) { followPrev = L.pos.clone(); return; }
  const d = L.pos.clone().sub(followPrev); followPrev.copy(L.pos);
  if (d.length() > 2) { goView('follow', false, !!tour); return; }   // she has started a new walk
  camera.position.add(d); controls.target.add(d);
  if (tween) { tween.tp.add(d); tween.tt.add(d); tween.fp.add(d); tween.ft.add(d); }
}
const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

/* tour */
const TOUR = [
  {v: 'aerial'}, {v: 'site'}, {v: 'cutaway'}, {v: 'road'}, {v: 'gate'}, {v: 'porch'}, {v: 'forecourt'}, {v: 'lobby'},
  {v: 'ballroom', ball: ['reception', 'theatre', 'round', 'ramp', 'rampFan', 'rampRing', 'rampU', 'rampRingY', 'rampKey'], each: 3.2},
  {v: 'stage'}, {v: 'corner'}, {v: 'counter'}, {v: 'follow', hold: 14},
  {v: 'lawn', lawn: ['empty', 'round', 'theatre', 'reception', 'lounge'], each: 2.8},
  {v: 'lawnEye'}, {v: 'parking'},
  {v: 'aerial', night: true, hold: 5}, {v: 'porch', night: true}, {v: 'lawnEye', night: true, lawn: ['round'], each: 4}
];
let tourSpeed = [.5, 1, 1.5, 2, 3].includes(store.get('tourSpeed', 1)) ? store.get('tourSpeed', 1) : 1;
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
  if (curBall === 'ramp' && ((x > STAGE.x1 && x < -6 && Math.abs(z - HC.z) < 1.2))) f = FL + STAGE.h;
  if (curRamp && curRamp.pieces.some(p => pieceDist(p, x, z).d < RAMP.RW / 2)) f = FL + STAGE.h;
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
  u.top.value.set(on ? 0x040812 : 0x2f6fc8); u.hor.value.set(on ? 0x18233a : 0xcfe0ee); u.bot.value.set(on ? 0x0b0d12 : 0xb9c3b2);
  u.sunCol.value.set(on ? 0x8ea4d8 : 0xffe8c4); u.cloud.value = on ? .35 : 1; u.cloudCol.value.set(on ? 0x1a2030 : 0xffffff);
  u.sunDir.value.copy(on ? new V3(-60, 90, 50) : new V3(98, 80, 62)).sub(new V3(-8, 0, -18)).normalize();
}
function skyEnv(on) {
  skyUniforms(on);
  const s = new THREE.Scene(), m = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat); s.add(m);
  const t = pmrem.fromScene(s, 0.02, .1, 200).texture; m.geometry.dispose(); return t;
}
let envMode = '';
function pickEnv() {
  const cp = camera.position, indoors = roofOn && cp.y < 9.5 && (inRect(cp.x, cp.z, HALL) || inRect(cp.x, cp.z, LOB) || inRect(cp.x, cp.z, FOY));
  const inLobby = cp.y > FL && cp.y < FL + 6 && (inRect(cp.x, cp.z, LOB) || inRect(cp.x, cp.z, FOY));
  for (const o of lobbyMirror) o.visible = inLobby;
  const mode = indoors ? 'room' : night ? 'night' : 'day';
  if (mode === envMode) return; envMode = mode;
  scene.environment = ENV[mode];
  scene.environmentIntensity = mode === 'room' ? (night ? .32 : .42) : mode === 'night' ? .35 : .6;
}
function setNight(on, persist = true) {
  night = on; $('#tNight').checked = on; if (persist) store.set('night', on);
  hemi.intensity = on ? .2 : .9; hemi.color.set(on ? 0x4a5d8a : 0xd6e6ff); hemi.groundColor.set(on ? 0x1a140e : 0x6b5a42);
  sun.intensity = on ? .3 : 3.6; sun.color.set(on ? 0x9fb4ff : 0xffe6c4);
  sun.position.set(on ? -60 : 98, on ? 90 : 80, on ? 50 : 62);
  skyUniforms(on);
  sun.updateMatrixWorld();
  scene.fog.color.set(on ? 0x141c2c : 0xdbe8f2); stars.visible = on;
  glows.forEach(([m, d, n]) => { m.emissiveIntensity = on ? n : d; });
  nightLamps.forEach(l => { l.intensity = on ? l.userData.night : 0; });
  MAT.led.color.setScalar(on ? 1.25 : 1);
  renderer.toneMappingExposure = on ? 1.05 : .95; envMode = '';
}

/* labels per frame */
const _v = new V3();
function updateLabels() {
  const w = viewport.clientWidth, h = viewport.clientHeight, show = $('#tLabels').checked, dims = $('#tDims').checked, names = $('#tNames') && $('#tNames').checked;
  const cp = camera.position, inside = inRect(cp.x, cp.z, HALL) && cp.y < FL + CH, indoors = inside || ((inRect(cp.x, cp.z, LOB) || inRect(cp.x, cp.z, FOY)) && cp.y < 7);
  const cand = [];
  for (const L of labels) {
    let on = L.grp === 'dim' ? dims : L.grp === 'names' ? names : show && L.on;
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
let shotUrl = null;
/* renders one frame at 3840 × 2160 (phones: 1920 × 1080) off the visible size, then puts the viewer back as it was */
function snapshot() {
  const big = !mobile, W = big ? 3840 : 1920, H = big ? 2160 : 1080, pr = renderer.getPixelRatio(), cap = $('#shot figcaption span');
  let blob = null;
  try {
    renderer.setPixelRatio(1); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
    if (composer) { composer.setSize(W, H); bloom.setSize(W, H); }
    render();
    const done = new Promise(res => renderer.domElement.toBlob(res, 'image/png'));
    blob = done;
  } catch (e) { console.warn('snapshot', e); }
  renderer.setPixelRatio(pr); resize(); perf.n = perf.t = 0;
  const modal = $('#shot'); (document.fullscreenElement || document.body).appendChild(modal);   // full screen only shows the viewer
  modal.classList.add('on'); cap.textContent = 'Preparing the picture…'; $('#shotClose').focus();
  Promise.resolve(blob).then(b => {
    if (!b) { cap.textContent = 'Could not make the picture on this device.'; return; }
    shotBlob = b; if (shotUrl) URL.revokeObjectURL(shotUrl); shotUrl = URL.createObjectURL(b);
    $('#shotImg').src = shotUrl; $('#shotSave').href = shotUrl; $('#shotSave').download = 'advaitaa-' + current + '-' + W + 'x' + H + '.png';
    cap.textContent = `${W} × ${H} PNG · ${(b.size / 1048576).toFixed(1)} MB. Save image, or right-click / long-press it.`;
  });
}
function closeShot() { const m = $('#shot'); m.classList.remove('on'); if (!document.fullscreenElement) document.body.appendChild(m); $('#bShot').focus(); }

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
  if (show) { show.update(dt); followTick(); }
  if (crewSys) crewSys.update(dt, crewFollow);
  if (tween) {
    tween.k = Math.min(1, tween.k + dt * (tour ? 2 * tourSpeed : 1) / tween.dur); const e = ease(tween.k);
    camera.position.lerpVectors(tween.fp, tween.tp, e); camera.position.y += Math.sin(PI * e) * tween.lift;
    controls.target.lerpVectors(tween.ft, tween.tt, e);
    if (tween.k >= 1) { tween = null; if (tour) tourArrive(); }
  } else if (tour) tourTick(dt * 2 * tourSpeed);
  if (walking) walkStep(dt); else { controls.update(); if (camera.position.y < .6) camera.position.y = .6; }
  crowdTime.value += dt; if (CROWDS.length) crowdLOD(false);
  moveCars(dt); render(); updateLabels(); watchPerf(dt);
}

/* ---------- music (30% volume, starts on the first tap because browsers block sound before that) and theme ---------- */
const music = new Audio('music/anthem.mp3'); music.loop = true; music.volume = .3; music.preload = 'none';
let muted = store.get('muted', false);
function syncMusic() {
  const b = $('#bMute'); b.setAttribute('aria-pressed', String(muted)); b.setAttribute('aria-label', muted ? 'Turn music on' : 'Mute music'); b.title = muted ? 'Music off' : 'Music on';
  b.querySelector('.on').style.display = muted ? 'none' : ''; b.querySelector('.off').style.display = muted ? '' : 'none';
  if (muted) music.pause(); else music.play().catch(() => {});
}
function initChrome() {
  $('#bMute').addEventListener('click', () => { muted = !muted; store.set('muted', muted); syncMusic(); });
  const kick = () => { if (!muted && music.paused) music.play().catch(() => {}); };
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, kick);
  syncMusic();
  const root = document.documentElement, dark = () => root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const saved = store.get('theme', null); if (saved) root.dataset.theme = saved;
  const paint = () => { const d = dark(), b = $('#bTheme'); b.setAttribute('aria-label', d ? 'Switch to light theme' : 'Switch to dark theme'); b.title = d ? 'Dark theme' : 'Light theme'; b.querySelector('.moon').style.display = d ? '' : 'none'; b.querySelector('.sun').style.display = d ? 'none' : ''; };
  $('#bTheme').addEventListener('click', () => { const t = dark() ? 'light' : 'dark'; root.dataset.theme = t; store.set('theme', t); paint(); });
  paint();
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
  setBall = seg('#ballLayout', 'ball', 'reception', v => { curBall = v; $('#cap1').innerHTML = ''; const b = document.createElement('b'); b.textContent = 'Ballroom'; $('#cap1').append(b, ' · ' + buildBall(v)); if (show) show.setActive(isRamp(v) && showPeople && !finalSet, RAMPS[v]); if (crewSys) crewSys.setConsole(showPeople ? CONSOLE : null); if (finalSet) showFinal(finalSet); if (placing) stopPlacing(); if ($('#teamList')) rebuildTeam(false); if ($('#propList')) rebuildProps(false); });
  setLawn = seg('#lawnLayout', 'lawn', 'empty', v => { curLawn = v; $('#cap2').innerHTML = ''; const b = document.createElement('b'); b.textContent = 'Lawn'; $('#cap2').append(b, ' · ' + buildLawnLayout(v)); if (placing) stopPlacing(); if ($('#teamList')) rebuildTeam(false); if ($('#propList')) rebuildProps(false); });
  $('#tRoof').addEventListener('change', e => { tween = null; setRoof(e.target.checked); });
  $('#tNight').addEventListener('change', e => { if (tour) tour.saved.night = e.target.checked; setNight(e.target.checked); });
  setRoof(store.get('roof', true));
  $('#tDims').addEventListener('change', e => { dimGroup.visible = e.target.checked; store.set('dims', e.target.checked); });
  $('#tLabels').addEventListener('change', e => store.set('labels', e.target.checked));
  $('#tPeople').checked = showPeople;
  $('#tPeople').addEventListener('change', e => { showPeople = e.target.checked; store.set('people', showPeople); scene.traverse(o => { if (o.userData.people) o.visible = showPeople; }); crowdLOD(true); if (show) show.setActive(isRamp(curBall) && showPeople, RAMPS[curBall]); if (crewSys) crewSys.setConsole(showPeople ? CONSOLE : null); });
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
    try { await dl.save({filename: $('#shotSave').download, data: shotBlob}); cap.textContent = 'Saved.'; }
    catch (err) { if (err && err.code !== 'declined') cap.textContent = 'Could not save here. Right-click or long-press the picture to save it.'; }
  });
  $('#shot').addEventListener('click', e => { if (e.target.id === 'shot') closeShot(); });
  $('#bFull').addEventListener('click', async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await viewer.requestFullscreen(); } catch {} });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.appendChild($('#shot')); $('#bFull span').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
  addEventListener('hashchange', () => { const k = location.hash.slice(1); if (VIEWS[k] && k !== current) goView(k); });
}


/* ---------- our team and bouncers: place anyone anywhere they could really stand, each with a name ---------- */
const TEAM_IDS = {team: {m: ['team_m0', 'team_m1'], f: ['team_f0', 'team_f1']}, bouncer: {m: ['bouncer_m0', 'bouncer_m1'], f: ['bouncer_f0']}};
const teamGroup = new THREE.Group(); scene.add(teamGroup);
let TEAMV = null, team = [], placing = null, crewSys = null;
async function loadTeam() {
  const ids = Object.values(TEAM_IDS).flatMap(o => [...o.m, ...o.f]), out = {};
  await Promise.all(ids.map(async id => {
    const g = await loadGLB(`models/team/${id}.glb`); g.scene.updateMatrixWorld(true); const parts = [];
    g.scene.traverse(o => {
      if (!o.isMesh) return; const m = o.material;
      if (m.map && m.transparent) { m.alphaTest = .45; m.transparent = false; m.side = THREE.DoubleSide; }
      if (/ponytail|braid|bob0|long0|short0|bun|hair/i.test(m.name)) m.color.multiplyScalar(.35);
      parts.push({geo: o.geometry.clone().applyMatrix4(o.matrixWorld), mat: m});
    });
    out[id] = parts;
  }));
  TEAMV = out;
}
const hashId = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
/* each member keeps one spot per ballroom layout (p.pos[layout] = {x, y, z, ry}); the current layout's spots are shown */
const zoneOf = (x, z) => inRect(x, z, HALL) ? 'b' : inRect(x, z, LAWN, 3) ? 'l' : 's';   // ballroom, lawn, or the rest of the site
const keyOf = zn => zn === 'b' ? 'b:' + (curBall || 'reception') : zn === 'l' ? 'l:' + (curLawn || 'empty') : 's';
/* the spot that applies now: a ballroom spot for this ballroom layout, a lawn spot for this lawn layout, or a fixed spot elsewhere (newest wins) */
const spotKey = p => { let best = null; for (const k of ['b:' + curBall, 'l:' + curLawn, 's']) { const q = p.pos && p.pos[k]; if (q && (!best || (q.t || 0) > (p.pos[best].t || 0))) best = k; } return best; };
const spot = p => { const k = spotKey(p); return k ? p.pos[k] : null; };
function rebuildTeam(save = true) {
  while (teamGroup.children.length) { const c = teamGroup.children.pop(); if (c.dispose) c.dispose(); }
  dropLabels('team');
  const placed = team.filter(spot);
  if (TEAMV) {
    const by = {};
    for (const p of placed) { const ids = TEAM_IDS[p.kind][p.sex]; (by[ids[hashId(p.id) % ids.length]] ||= []).push(p); }
    for (const [id, ps] of Object.entries(by)) for (const part of TEAMV[id] || []) {
      const m = new THREE.InstancedMesh(part.geo, part.mat, ps.length);
      ps.forEach((p, i) => { const q = spot(p); _o.position.set(q.x, q.y, q.z); _o.rotation.set(0, q.ry, 0); _o.scale.setScalar(1); _o.updateMatrix(); m.setMatrixAt(i, _o.matrix); });
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; teamGroup.add(m);
    }
  }
  for (const p of placed) { const q = spot(p); label(p.name || 'No name', p.kind === 'bouncer' ? 'Bouncer' : 'Raja Rani team', q.x, q.y + 2.05, q.z, 'names', 'who ' + p.kind, 'team'); }
  if (save) store.set('team', team);
  renderTeamList();
}
function teamMsg(t) { const h = $('#hint'); h.textContent = t; clearTimeout(teamMsg.k); teamMsg.k = setTimeout(() => { if (placing) h.textContent = placing.prop ? 'Click the floor where it should stand · it faces you · Esc to cancel' : 'Click where they should stand · Esc to cancel'; }, 2600); }
function startPlacing(p) {
  stopTour(); if (walking) exitWalk(); placing = p; viewer.classList.add('placing');
  $('#hint').textContent = p.prop ? 'Click the floor where it should stand · it faces you · Esc to cancel' : 'Click where they should stand · Esc to cancel';
  if (p.prop && p.id) for (const c of propGroup.children) if (c.userData.pid === p.id) c.visible = false;   // the piece being moved does not block itself
}
function stopPlacing() { if (placing && placing.prop) for (const c of propGroup.children) c.visible = true; placing = null; viewer.classList.remove('placing'); $('#hint').textContent = 'Drag to rotate · scroll or pinch to zoom · right-drag to pan'; }
const ray = new THREE.Raycaster(), _ndc = new THREE.Vector2(), _up = new V3(0, 1, 0);
const solid = h => { let o = h.object; if (!o.visible || o.userData.people) return false; while (o) { if (o === teamGroup || o === crewSys?.group || o === show?.group) return false; if (o.visible === false) return false; o = o.parent; } return true; };
function placeAt(cx, cy) {
  if (placing.prop) return placePropAt(cx, cy);
  const r = renderer.domElement.getBoundingClientRect(); _ndc.set((cx - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1);
  ray.setFromCamera(_ndc, camera); ray.far = Infinity;
  const h = ray.intersectObjects([world, ballGroup, lawnGroup, roofGroup, propGroup], true).find(solid);
  if (!h) return teamMsg('Click on a floor, the stage or the runway.');
  const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : _up;
  if (n.y < .75) return teamMsg('That is a wall or the side of something. Click on a floor.');
  const {x, z} = h.point, f = floorAt(x, z);
  if (Math.abs(h.point.y - f) > .2) return teamMsg('People stand on the floor, the stage or the runway, not on furniture or the roof.');
  // room to stand: nothing solid within 25 cm at knee, waist and head height
  ray.far = .25;
  for (const hh of [.4, 1, 1.6]) for (let k = 0; k < 8; k++) {
    const a = k / 8 * PI * 2; ray.set(new V3(x, f + hh, z), new V3(Math.cos(a), 0, Math.sin(a)));
    if (ray.intersectObjects([world, ballGroup, lawnGroup, propGroup], true).some(solid)) { ray.far = Infinity; return teamMsg('Too close to a wall or furniture. Pick an open spot.'); }
  }
  ray.far = Infinity;
  if (team.some(p => p.id !== placing.id && spot(p) && Math.hypot(spot(p).x - x, spot(p).z - z) < .5)) return teamMsg('Someone is already standing there.');
  const ry = Math.atan2(-(camera.position.x - x), -(camera.position.z - z));
  const key = keyOf(zoneOf(x, z)), t = Date.now();
  if (placing.id) { const p = team.find(q => q.id === placing.id), old = spotKey(p), r0 = old ? p.pos[old].ry : ry; if (old && old !== key) delete p.pos[old]; p.pos[key] = {x, y: f, z, ry: r0, t}; }
  else {
    const k = placing.kind, n2 = team.filter(p => p.kind === k).length + 1;
    team.push({id: t.toString(36) + Math.floor(Math.random() * 1e4), kind: k, sex: 'm', name: (k === 'bouncer' ? 'Bouncer ' : 'Team ') + n2, pos: {[key]: {x, y: f, z, ry, t}}});
  }
  stopPlacing(); rebuildTeam();
}
function renderTeamList() {
  const ul = $('#teamList'); if (!ul) return; ul.textContent = '';
  const on = team.filter(spot);
  $('#teamCount').textContent = `${on.filter(p => p.kind === 'team').length} team · ${on.filter(p => p.kind === 'bouncer').length} bouncers shown now`;
  for (const p of team) {
    const li = document.createElement('li'), tag = document.createElement('span'); tag.className = 'tk ' + p.kind; tag.textContent = p.kind === 'bouncer' ? 'B' : 'T'; tag.title = p.kind === 'bouncer' ? 'Bouncer' : 'Raja Rani team';
    const nm = document.createElement('input'); nm.value = p.name; nm.maxLength = 32; nm.setAttribute('aria-label', 'Name');
    nm.addEventListener('change', () => { p.name = nm.value.trim(); rebuildTeam(); });
    const sx = document.createElement('select'); sx.setAttribute('aria-label', 'Male or female');
    for (const [v, t] of [['m', 'M'], ['f', 'F']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; o.selected = p.sex === v; sx.appendChild(o); }
    sx.addEventListener('change', () => { p.sex = sx.value; rebuildTeam(); });
    const btn = (txt, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.title = title; b.setAttribute('aria-label', title); b.addEventListener('click', fn); return b; };
    const q = spot(p); if (!q) li.className = 'off';
    li.append(tag, nm, sx,
      q ? btn('↻', 'Turn 45°', () => { q.ry += PI / 4; rebuildTeam(); }) : btn('', 'Not placed in this layout', () => {}),
      btn(q ? '✥' : '+', q ? 'Move: click the new spot' : 'Place in the layouts open now: click a spot', () => startPlacing({id: p.id})),
      q ? btn('✕', 'Remove from this layout', () => { delete p.pos[spotKey(p)]; rebuildTeam(); })
        : btn('🗑', 'Delete this member from every layout', () => { team = team.filter(x => x !== p); rebuildTeam(); }));
    ul.appendChild(li);
  }
}
function initTeamUI() {
  $('#addTeam').addEventListener('click', () => startPlacing({kind: 'team'}));
  $('#addBouncer').addEventListener('click', () => startPlacing({kind: 'bouncer'}));
  $('#tNames').checked = store.get('names', true); $('#tNames').addEventListener('change', e => store.set('names', e.target.checked));
  $('#teamShare').addEventListener('click', async () => {
    const data = team.map(p => [p.kind[0], p.sex, p.name, Object.fromEntries(Object.entries(p.pos).map(([k, q]) => [k, [+q.x.toFixed(2), +q.y.toFixed(2), +q.z.toFixed(2), +q.ry.toFixed(2)]]))]);
    const enc = v => encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(v)))));
    const url = location.origin + location.pathname + '?team=' + enc(data) + (props.length ? '&props=' + enc(propsShare()) : '') + location.hash;
    try { await navigator.clipboard.writeText(url); teamMsg('Link copied: it opens with these people, stalls and box offices in place.'); } catch { window.prompt('Copy this link', url); }
  });
  renderer.domElement.addEventListener('pointerdown', e => { if (placing) placing.down = {x: e.clientX, y: e.clientY}; });
  renderer.domElement.addEventListener('pointerup', e => { if (!placing || !placing.down) return; const d = Math.hypot(e.clientX - placing.down.x, e.clientY - placing.down.y); placing.down = null; if (d < 6) placeAt(e.clientX, e.clientY); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && placing) stopPlacing(); });
  // people from a shared link replace the list on this device
  try {
    const q = new URLSearchParams(location.search).get('team');
    if (q) team = JSON.parse(decodeURIComponent(escape(atob(q)))).map(([k, sx, name, a, y, z, ry], i) => ({id: 'l' + i + hashId(String(name)), kind: k === 'b' ? 'bouncer' : 'team', sex: sx === 'f' ? 'f' : 'm', name: String(name).slice(0, 32),
      pos: typeof a === 'number' ? {[curBall]: {x: a, y: +y, z: +z, ry: +ry}} : Object.fromEntries(Object.entries(a || {}).filter(([l]) => /^(s|[bl]:[a-zA-Z]{1,20}|[a-zA-Z]{1,20})$/.test(l)).map(([l, v]) => [l, {x: +v[0], y: +v[1], z: +v[2], ry: +v[3]}]))}));
    else team = store.get('team', []);
  } catch { team = store.get('team', []); }
  // spots saved before layouts kept their own: they belong to the layout open now
  for (const p of team) if (!p.pos) { p.pos = {[curBall]: {x: p.x, y: p.y, z: p.z, ry: p.ry}}; delete p.x; delete p.y; delete p.z; delete p.ry; }
  // spots saved per ballroom layout only: sort them into ballroom, lawn and rest-of-site spots
  for (const p of team) { const np = {}; for (const [k, q] of Object.entries(p.pos)) { if (k === 's' || k.includes(':')) { np[k] = q; continue; } const zn = zoneOf(q.x, q.z), nk = zn === 'b' ? 'b:' + k : zn === 'l' ? 'l:' + curLawn : 's'; if (!np[nk]) np[nk] = q; } p.pos = np; }
  rebuildTeam(!!new URLSearchParams(location.search).get('team'));
}
/* ---------- Raja Rani stalls and box offices: tables and counters placed anywhere they really fit ---------- */
const propGroup = new THREE.Group(); scene.add(propGroup);
let props = [];
const propCache = {};
const PROP_INFO = (p) => p.kind === 'box' ? BOX_TYPES[p.type] : TABLE_TYPES[p.type];
const propKey = p => `${p.kind}|${p.type}|${p.len || 0}`;
function propPiece(p) { const k = propKey(p); return propCache[k] ||= buildPiece(p.kind, p.type, p.len); }
const propTop = p => p.kind === 'box' ? 3.5 : p.type === 'booth' ? 3 : p.type === 'rack' ? 2 : 1.5;
function rebuildProps(save = true) {
  propGroup.clear(); dropLabels('props');
  for (const p of props) {
    const q = spot(p); if (!q) continue;
    const g = propPiece(p).group.clone(); g.position.set(q.x, q.y, q.z); g.rotation.y = q.ry; g.userData.pid = p.id; propGroup.add(g);
    label(p.name || 'No name', PROP_INFO(p).name + (p.len ? ' · ' + p.len + ' m' : ''), q.x, q.y + propTop(p), q.z, 'names', 'who ' + p.kind, 'props');
  }
  propGroup.updateMatrixWorld(true);
  if (save) store.set('props', props);
  renderPropList();
}
/* do two footprints (centre, half sizes, turn) overlap? separating-axis test */
function boxOverlap(a, b) {
  const ax = [[Math.cos(a.ry), -Math.sin(a.ry)], [Math.sin(a.ry), Math.cos(a.ry)]], bx = [[Math.cos(b.ry), -Math.sin(b.ry)], [Math.sin(b.ry), Math.cos(b.ry)]];
  for (const axis of [...ax, ...bx]) {
    const proj = (axes, he) => he[0] * Math.abs(axes[0][0] * axis[0] + axes[0][1] * axis[1]) + he[1] * Math.abs(axes[1][0] * axis[0] + axes[1][1] * axis[1]);
    if (Math.abs((b.x - a.x) * axis[0] + (b.z - a.z) * axis[1]) > proj(ax, a.he) + proj(bx, b.he)) return false;
  }
  return true;
}
/* why a piece cannot stand here, or '' when it fits: level floor under all of it, no wall or furniture inside it, no other stall */
function propFits(p, x, y, z, ry) {
  const {w, d} = propPiece(p), cs = Math.cos(ry), sn = Math.sin(ry), f0 = floorAt(x, z);
  const at = (lx, lz) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
  const nx = Math.max(2, Math.ceil(w / .55)), nz = Math.max(2, Math.ceil(d / .55)), pts = [];
  for (let i = 0; i <= nx; i++) for (let k = 0; k <= nz; k++) pts.push(at((i / nx - .5) * (w - .04), (k / nz - .5) * (d - .04)));
  if (pts.some(([px, pz]) => Math.abs(floorAt(px, pz) - f0) > .05)) return 'It would hang over an edge (stage, runway or step). Pick a level spot.';
  const objs = [world, ballGroup, lawnGroup, propGroup];
  ray.far = 2.6; for (const [px, pz] of pts) { ray.set(new V3(px, y + 2.68, pz), new V3(0, -1, 0)); if (ray.intersectObjects(objs, true).some(solid)) { ray.far = Infinity; return 'Something is already there (furniture, a planter or a wall). Pick an open spot.'; } }
  const cn = [at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)];
  for (const hh of [.3, 1.1, 1.9]) for (let i = 0; i < 4; i++) for (const [a, b] of [[cn[i], cn[(i + 1) % 4]], [cn[i], cn[(i + 2) % 4]]]) {
    const dir = new V3(b[0] - a[0], 0, b[1] - a[1]), len = dir.length(); ray.set(new V3(a[0], y + hh, a[1]), dir.normalize()); ray.far = len;
    if (ray.intersectObjects(objs, true).some(solid)) { ray.far = Infinity; return 'It would go through a wall or furniture. Pick an open spot.'; }
  }
  ray.far = Infinity;
  const me = {x, z, ry, he: [w / 2, d / 2]};
  for (const o of props) { if (o.id === p.id) continue; const q = spot(o); if (!q) continue; const pc = propPiece(o); if (boxOverlap(me, {x: q.x, z: q.z, ry: q.ry, he: [pc.w / 2, pc.d / 2]})) return 'Another stall or box office is already there.'; }
  if (team.some(o => { const q = spot(o); return q && boxOverlap(me, {x: q.x, z: q.z, ry: 0, he: [.25, .25]}); })) return 'One of the team is standing there. Move them first or pick another spot.';
  return '';
}
function placePropAt(cx, cy) {
  const r = renderer.domElement.getBoundingClientRect(); _ndc.set((cx - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1);
  ray.setFromCamera(_ndc, camera); ray.far = Infinity;
  const h = ray.intersectObjects([world, ballGroup, lawnGroup, roofGroup, propGroup], true).find(solid);
  if (!h) return teamMsg('Click on a floor, the stage or the runway.');
  const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : _up;
  const {x, z} = h.point, f = floorAt(x, z);
  if (n.y < .75 || Math.abs(h.point.y - f) > .2) return teamMsg('Click on the floor itself, not a wall, furniture or the roof.');
  const p = placing.id ? props.find(o => o.id === placing.id) : {id: Date.now().toString(36) + Math.floor(Math.random() * 1e4), kind: placing.kind, type: placing.type, len: placing.len, name: '', pos: {}};
  // face the camera, squared up to the building (or the old turn when moving)
  const old = spotKey(p), ry = old ? p.pos[old].ry : Math.round(Math.atan2(camera.position.x - x, camera.position.z - z) / (PI / 2)) * (PI / 2);
  const why = propFits(p, x, h.point.y, z, ry); if (why) return teamMsg(why);
  const key = keyOf(zoneOf(x, z));
  if (old && old !== key) delete p.pos[old];
  p.pos[key] = {x, y: h.point.y, z, ry, t: Date.now()};
  if (!placing.id) { const same = props.filter(o => o.kind === p.kind).length + 1; p.name = p.kind === 'box' ? 'Box office ' + same : 'Product stall ' + same; props.push(p); }
  stopPlacing(); rebuildProps();
}
function turnProp(p) {
  const k = spotKey(p), q = p.pos[k], ry = q.ry + PI / 4;
  propGroup.children.forEach(c => { if (c.userData.pid === p.id) c.visible = false; });
  const why = propFits(p, q.x, q.y, q.z, ry);
  propGroup.children.forEach(c => { c.visible = true; });
  if (why) return teamMsg('Cannot turn it here: ' + why.charAt(0).toLowerCase() + why.slice(1));
  q.ry = ry; rebuildProps();
}
function renderPropList() {
  const ul = $('#propList'); if (!ul) return; ul.textContent = '';
  const on = props.filter(spot);
  $('#propCount').textContent = `${on.filter(p => p.kind === 'table').length} tables · ${on.filter(p => p.kind === 'box').length} box offices shown now`;
  for (const p of props) {
    const li = document.createElement('li'), tag = document.createElement('span'); tag.className = 'tk ' + p.kind; tag.textContent = p.kind === 'box' ? 'B' : 'S';
    tag.title = PROP_INFO(p).name + (p.len ? ', ' + p.len + ' m' : '');
    const nm = document.createElement('input'); nm.value = p.name; nm.maxLength = 32; nm.setAttribute('aria-label', 'Name'); nm.title = tag.title;
    nm.addEventListener('change', () => { p.name = nm.value.trim(); rebuildProps(); });
    const btn = (txt, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.title = title; b.setAttribute('aria-label', title); b.addEventListener('click', fn); return b; };
    const q = spot(p); if (!q) li.className = 'off';
    li.append(tag, nm,
      q ? btn('↻', 'Turn 45°', () => turnProp(p)) : btn('', 'Not placed in this layout', () => {}),
      btn(q ? '✥' : '+', q ? 'Move: click the new spot' : 'Place in the layouts open now: click a spot', () => startPlacing({prop: true, id: p.id})),
      q ? btn('✕', 'Remove from this layout', () => { delete p.pos[spotKey(p)]; rebuildProps(); })
        : btn('🗑', 'Delete it from every layout', () => { props = props.filter(x => x !== p); rebuildProps(); }));
    ul.appendChild(li);
  }
}
const propsShare = () => props.map(p => [p.kind[0], p.type, p.len || 0, p.name, Object.fromEntries(Object.entries(p.pos).map(([k, q]) => [k, [+q.x.toFixed(2), +q.y.toFixed(2), +q.z.toFixed(2), +q.ry.toFixed(3)]]))]);
/* first visit: four product tables along the lobby's ballroom wall (between the planters) and a ticket kiosk near the foyer */
function defaultProps() {
  const t = Date.now(), y = FL, mk = (kind, type, len, name, x, z, ry) => ({id: 'd' + props.length + name.length + x, kind, type, len, name, pos: {s: {x, y, z, ry, t}}});
  const out = [-24, -15.2, -6.4, 2.4].map((x, i) => mk('table', 'display', 2.4, 'Product stall ' + (i + 1), x, LOB.z0 + .95, 0));
  out.push(mk('box', 'kiosk', 0, 'Box office 1', 28.5, LOB.z0 + 1.7, 0));
  return out;
}
function initPropUI() {
  const tt = $('#tableType'), tl = $('#tableLen'), bt = $('#boxType');
  for (const [k, v] of Object.entries(TABLE_TYPES)) tt.add(new Option(v.name, k));
  for (const [k, v] of Object.entries(BOX_TYPES)) bt.add(new Option(v.name, k));
  const lens = () => { const L = TABLE_TYPES[tt.value].lens; tl.textContent = ''; tl.disabled = !L; for (const l of L || [1.2]) tl.add(new Option(l + ' m', l)); if (L) tl.value = String(L.includes(1.8) ? 1.8 : L[0]); };
  tt.addEventListener('change', lens); lens();
  $('#addTable').addEventListener('click', () => startPlacing({prop: true, kind: 'table', type: tt.value, len: TABLE_TYPES[tt.value].lens ? +tl.value : 0}));
  $('#addBox').addEventListener('click', () => startPlacing({prop: true, kind: 'box', type: bt.value, len: 0}));
  const ok = p => p && (p.kind === 'box' ? BOX_TYPES[p.type] : TABLE_TYPES[p.type]);
  let fromLink = false;
  try {
    const q = new URLSearchParams(location.search).get('props');
    if (q) { fromLink = true; props = JSON.parse(decodeURIComponent(escape(atob(q)))).map(([k, type, len, name, pos], i) => ({id: 'l' + i + hashId(String(name) + type), kind: k === 'b' ? 'box' : 'table', type: String(type), len: +len || 0, name: String(name).slice(0, 32),
      pos: Object.fromEntries(Object.entries(pos || {}).filter(([l]) => /^(s|[bl]:[a-zA-Z]{1,20})$/.test(l)).map(([l, v]) => [l, {x: +v[0], y: +v[1], z: +v[2], ry: +v[3]}]))})).filter(ok);
    }
    else props = (store.get('props', null) || []).filter(ok);
  } catch { props = (store.get('props', []) || []).filter(ok); }
  if (!fromLink && store.get('props', null) == null) {
    scene.updateMatrixWorld(true); props = [];
    for (const p of defaultProps()) { const q = p.pos.s, why = propFits(p, q.x, q.y, q.z, q.ry); if (why) console.warn('default stall left out:', p.name, why); else props.push(p); }
  }
  rebuildProps(fromLink || store.get('props', null) == null);
}
/* the camera operator keeps the nearest model on the runway in frame */
function crewFollow() {
  const ms = show && show.models ? show.models.filter(m => m.active) : [];
  if (!ms.length || !CONSOLE) return null;
  let best = null, bd = 1e9;
  for (const m of ms) { const e = m.B.pelvis.matrixWorld.elements, d = (e[12] - CONSOLE.kx) ** 2 + (e[14] - CONSOLE.kz) ** 2; if (d < bd) { bd = d; best = {x: e[12], z: e[14]}; } }
  return best;
}

/* ---------- final outfits: a collection's models line up on the stage (one entry per photo; add more sets here) ---------- */
const FINAL_SETS = [
  {id: 'avant', name: 'Avant-Garde Theme', models: ['fo1', 'fo2', 'fo3', 'fo4', 'fo5', 'fo6', 'fo7', 'fo8', 'fo9', 'fo10', 'fo11'], blonde: ['fo3']}
];
const finalGroup = new THREE.Group(); scene.add(finalGroup);
let finalSet = null; const finalCache = {};
function fabricMat(name, base) {
  const col = base.color.clone(), mk = (draw, rep = 4) => { const c = document.createElement('canvas'); c.width = c.height = 256; draw(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 4; return t; };
  if (/denim/.test(name)) return new THREE.MeshStandardMaterial({color: col, roughness: .85, map: mk(g => { g.fillStyle = '#d8dbe2'; g.fillRect(0, 0, 256, 256); for (let i = -256; i < 256; i += 3) { g.strokeStyle = `rgba(255,255,255,${.25 + Math.random() * .3})`; g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke(); } for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * .12})`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 1); } }, 6), side: THREE.DoubleSide});
  if (/gingham/.test(name)) return new THREE.MeshStandardMaterial({roughness: .7, map: (t => (t.repeat.set(14, 4), t))(mk(g => { g.fillStyle = '#f4f2ee'; g.fillRect(0, 0, 256, 256); g.fillStyle = 'rgba(15,15,15,.55)'; for (let i = 0; i < 8; i++) { g.fillRect(i * 32, 0, 16, 256); g.fillRect(0, i * 32, 256, 16); } }, 1)), side: THREE.DoubleSide});
  if (/satin/.test(name)) return new THREE.MeshPhysicalMaterial({color: col, roughness: .28, sheen: 1, sheenRoughness: .25, sheenColor: col.clone().lerp(new THREE.Color(1, 1, 1), .5), side: THREE.DoubleSide});
  if (/sheer|tulle/.test(name)) return new THREE.MeshStandardMaterial({color: col, roughness: .6, transparent: true, opacity: /tulle/.test(name) ? .72 : .55, depthWrite: false, side: THREE.DoubleSide});
  return new THREE.MeshPhysicalMaterial({color: col, roughness: .75, sheen: .4, sheenRoughness: .6, sheenColor: col.clone().lerp(new THREE.Color(1, 1, 1), .4), side: THREE.DoubleSide});
}
async function showFinal(id) {
  finalSet = id; store.set('final', id || '');
  while (finalGroup.children.length) finalGroup.children.pop();
  const set = FINAL_SETS.find(f => f.id === id), stageOn = curBall && curBall !== 'empty';
  if (show) show.setActive(!set && isRamp(curBall) && showPeople, RAMPS[curBall]);      // the runway walk pauses for the finale
  if (!set || !stageOn) return;
  const n = set.models.length, span = Math.min(22, (n - 1) * 2.05), y = FL + STAGE.h;
  await Promise.all(set.models.map(async (mid, i) => {
    if (!finalCache[mid]) {
      const g = await loadGLB(`models/final/${mid}.glb`); g.scene.updateMatrixWorld(true);
      g.scene.traverse(o => {
        if (!o.isMesh) return; const nm = o.material.name || '';
        if (/^G_/.test(nm)) o.material = fabricMat(nm, o.material);
        else if (o.material.map && o.material.transparent) { o.material.alphaTest = .45; o.material.transparent = false; o.material.side = THREE.DoubleSide; if (/ponytail|braid|bob0|long0|short0|hair/i.test(nm) && !set.blonde.includes(mid)) o.material.color.multiplyScalar(.35); }
        o.castShadow = true; o.receiveShadow = true;
      });
      finalCache[mid] = g.scene;
    }
    if (finalSet !== id) return;
    const m = finalCache[mid]; m.position.set(STAGE.x0 + 4.6 + (i % 2) * .35, y, HC.z + (n > 1 ? span / 2 - span * i / (n - 1) : 0)); m.rotation.y = -PI / 2 + (i - (n - 1) / 2) * .025;
    finalGroup.add(m);
  }));
}
function initFinalUI() {
  const seg = $('#finalSet');
  const mk = (id, name, sub) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.v = id; b.innerHTML = ''; b.textContent = name; const sm = document.createElement('small'); sm.textContent = sub; b.appendChild(sm); b.addEventListener('click', () => { paint(id); showFinal(id || null); }); seg.appendChild(b); };
  const paint = id => seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === (id || ''))));
  mk('', 'Off', 'runway show'); for (const f of FINAL_SETS) mk(f.id, f.name, `${f.models.length} models on stage`);
  const saved = store.get('final', ''); paint(saved); if (saved) showFinal(saved);
}
/* ---------- main ---------- */
async function main() {
  setLoad('Building the venue…');
  await new Promise(r => requestAnimationFrame(r));
  logoImg = await loadImage('img/logo.png');
  try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))]); } catch {}
  setLoad('Loading surface textures…'); await Promise.race([loadPhotos(), new Promise(r => setTimeout(r, 12000))]);
  setLoad('Building the venue…');
  makeTextures(); makeMaterials(); makeGeometry();
  setLoad('Loading the guests…'); try { await loadHumans(); } catch (e) { console.warn('humans', e); }
  MAT.led.map = ledTex; drawLED($('#ledText').value);
  buildGround(); buildWalls(); buildBallroomShell(); buildBallroomInterior(); buildLobby(); buildEntrance(); buildAncillary();
  buildLandscape(); buildCars(); buildPeople(); buildDims();
  flushStatic();
  setLoad('Dressing the models…');
  try { show = await createRunway({FL, H: STAGE.h, cz: HC.z, ...RAMP, stageX0: STAGE.x0}); scene.add(show.group); pmgLabel = label('PMG', 'leads the walk', 0, 0, 0, 'inside', '', 'show'); }
  catch (e) { console.warn('runway', e); show = null; }
  crewSys = createCrew(loadGLB); scene.add(crewSys.group);
  try { await loadTeam(); } catch (e) { console.warn('team', e); }
  await loadStallArt();
  buildUI(); initChrome(); initTeamUI(); initPropUI(); initFinalUI();
  $('#tourSpeed').value = String(tourSpeed); $('#tourSpeed').addEventListener('change', e => { tourSpeed = +e.target.value || 1; store.set('tourSpeed', tourSpeed); });
  ENV.night = skyEnv(true); ENV.day = skyEnv(false);
  setNight(store.get('night', false));
  if (!mobile) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, {type: THREE.HalfFloatType, samples: 4}));
    composer.addPass(new RenderPass(scene, camera));
    gtao = new GTAOPass(scene, camera, 512, 512);
    gtao.updateGtaoMaterial({radius: 1.1, distanceExponent: 1, thickness: 1.5, scale: 1.1, samples: 16, distanceFallOff: 1, screenSpaceRadius: false});
    gtao.updatePdMaterial({lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, radiusExponent: 1, rings: 2, samples: 16});
    gtao.blendIntensity = .95; composer.addPass(gtao);
    const hideSolids = gtao.overrideVisibility.bind(gtao);
    gtao.overrideVisibility = () => { hideSolids(); for (const o of noAO) if (o) o.visible = false; };
    bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), .5, .45, .85); composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.addPass(new ShaderPass({
      uniforms: {tDiffuse: {value: null}},
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform sampler2D tDiffuse;varying vec2 vUv;void main(){vec4 c=texture2D(tDiffuse,vUv);float l=dot(c.rgb,vec3(.299,.587,.114));c.rgb=mix(vec3(l),c.rgb,1.03);c.rgb=(c.rgb-.5)*1.05+.5;c.rgb*=mix(.84,1.,smoothstep(.9,.3,length(vUv-.5)));gl_FragColor=c;}'
    }));
  }
  resize();
  const start = location.hash.slice(1);
  goView(VIEWS[start] ? start : 'aerial', true);
  renderer.setAnimationLoop(loop);
  loadEl.classList.add('done');
  window.__advaita = {renderer, scene, camera, controls, get composer() { return composer; }, get show() { return show; }, get crew() { return crewSys; }, get team() { return team; }, get props() { return props; }};   // read-only handle for the capture and performance tools
}
main().catch(err => { console.error(err); setLoad('The 3D view could not start on this device (' + (err && err.message || 'WebGL error') + ').'); });
