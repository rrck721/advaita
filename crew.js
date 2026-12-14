/* The live-console crew: a camera operator panning a camera on a tripod after the models on the runway, a DJ seated at
   the decks, a lighting operator at the light desk, and a floor manager who now and then turns to an operator and points.
   Same rigged MakeHuman bodies as the runway models (Raja Rani team uniform), posed every frame with IK. */
import * as THREE from 'three';

const V3 = THREE.Vector3, PI = Math.PI, UP = new V3(0, 1, 0), XAX = new V3(1, 0, 0), ZF = new V3(0, 0, 1);
const m4 = new THREE.Matrix4(), tx = new V3(), ty = new V3(), tz = new V3(), qA = new THREE.Quaternion(), qP = new THREE.Quaternion(), eul = new THREE.Euler(0, 0, 0, 'YXZ');
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function frameQ(dir, fwd, out) { ty.copy(dir).normalize(); tz.copy(fwd).addScaledVector(ty, -fwd.dot(ty)); if (tz.lengthSq() < 1e-6) tz.set(0, 0, 1); tz.normalize(); tx.crossVectors(ty, tz); m4.makeBasis(tx, ty, tz); return out.setFromRotationMatrix(m4); }
function ik(a, b, l1, l2, pole, out) {
  const u = new V3().subVectors(b, a); let d = u.length(); u.divideScalar(d || 1); d = clamp(d, Math.abs(l1 - l2) + 1e-3, (l1 + l2) * .9995);
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x)), pp = pole.clone().addScaledVector(u, -pole.dot(u)); if (pp.lengthSq() < 1e-8) pp.set(0, 0, 1); pp.normalize();
  return out.copy(a).addScaledVector(u, x).addScaledVector(pp, y);
}
function setQ(b, q) { qP.setFromRotationMatrix(m4.extractRotation(b.parent.matrixWorld)); b.quaternion.copy(qP.invert().multiply(q)); b.updateWorldMatrix(false, false); }

function rig(gltf) {
  const root = gltf.scene, B = {};
  root.traverse(o => {
    if (o.isBone) B[o.name] = o;
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; const m = o.material, n = m.name || '';
      if (/ponytail|braid|bob0|long0|short0|bun/i.test(n)) { m.color.set(0x2a1d18); m.alphaTest = .45; m.transparent = false; m.side = THREE.DoubleSide; }
      else if (/eyelash|eyebrow/i.test(n)) { m.alphaTest = .3; m.transparent = false; m.side = THREE.DoubleSide; }
      else if (/skin/i.test(n)) m.roughness = .58;
    }
  });
  root.updateMatrixWorld(true);
  const rest = {}; for (const [n, b] of Object.entries(B)) rest[n] = {p: b.getWorldPosition(new V3()), q: b.getWorldQuaternion(new THREE.Quaternion())};
  const O = {}, off = (n, c) => frameQ(new V3().subVectors(rest[c].p, rest[n].p), ZF, new THREE.Quaternion()).invert().multiply(rest[n].q);
  for (const s of 'lr') { O['thigh_' + s] = off('thigh_' + s, 'calf_' + s); O['calf_' + s] = off('calf_' + s, 'foot_' + s); O['upperarm_' + s] = off('upperarm_' + s, 'lowerarm_' + s); O['lowerarm_' + s] = off('lowerarm_' + s, 'hand_' + s); }
  for (const [n, b] of Object.entries(B)) if (/^(index|middle|ring|pinky)_0[123]_[lr]$/.test(n)) b.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(XAX, .35));
  const P = {l1: rest.thigh_l.p.distanceTo(rest.calf_l.p), l2: rest.calf_l.p.distanceTo(rest.foot_l.p), ua: rest.upperarm_l.p.distanceTo(rest.lowerarm_l.p), fa: rest.lowerarm_l.p.distanceTo(rest.hand_l.p),
    ah: rest.foot_l.p.y, hipW: Math.abs(rest.thigh_l.p.x), hipMid: new V3().addVectors(rest.thigh_l.p, rest.thigh_r.p).multiplyScalar(.5)};
  return {root, B, rest, O, P};
}

/* pose one body: hips, trunk, head, feet planted, hands on targets */
const _a = new V3(), _b = new V3(), _k = new V3(), _e = new V3(), _w = new V3(), _pole = new V3();
function pose(m, o) {
  const {B, rest, P} = m, F = new V3(Math.sin(o.yaw), 0, Math.cos(o.yaw)), RT = new V3(-F.z, 0, F.x);
  eul.set(o.lean || 0, o.yaw, o.roll || 0); const qBody = new THREE.Quaternion().setFromEuler(eul);
  const pv = new V3().subVectors(rest.pelvis.p, P.hipMid).applyQuaternion(qBody).add(o.hip);
  B.pelvis.position.copy(B.pelvis.parent.worldToLocal(pv)); qA.copy(qBody).multiply(rest.pelvis.q); setQ(B.pelvis, qA);
  ['spine_01', 'spine_02', 'spine_03'].forEach((n, k) => { const w = [.35, .7, 1][k]; eul.set((o.lean || 0) + (o.bend || 0) * w, o.yaw + (o.twist || 0) * w, (o.roll || 0) * (1 - w)); qA.setFromEuler(eul).multiply(rest[n].q); setQ(B[n], qA); });
  eul.set(o.nod || 0, o.yaw + (o.twist || 0) + (o.look || 0) * .4, 0); qA.setFromEuler(eul).multiply(rest.neck_01.q); setQ(B.neck_01, qA);
  eul.set((o.nod || 0) + (o.pitch || 0), o.yaw + (o.twist || 0) + (o.look || 0), o.tilt || 0); qA.setFromEuler(eul).multiply(rest.head.q); setQ(B.head, qA);
  ['l', 'r'].forEach((s, i) => {
    const hip = B['thigh_' + s].getWorldPosition(_a), ank = o.feet[i];
    _pole.copy(F).addScaledVector(UP, o.seated ? .6 : .1); ik(hip, ank, P.l1, P.l2, _pole, _k);
    frameQ(_b.subVectors(_k, hip), F, qA); qA.multiply(m.O['thigh_' + s]); setQ(B['thigh_' + s], qA);
    frameQ(_b.subVectors(ank, _k), F, qA); qA.multiply(m.O['calf_' + s]); setQ(B['calf_' + s], qA);
    qA.setFromAxisAngle(UP, o.footYaw ?? o.yaw).multiply(rest['foot_' + s].q); setQ(B['foot_' + s], qA);
    qA.setFromAxisAngle(UP, o.footYaw ?? o.yaw).multiply(rest['ball_' + s].q); setQ(B['ball_' + s], qA);
  });
  ['l', 'r'].forEach((s, i) => {
    const side = i === 0 ? 1 : -1, sh = B['upperarm_' + s].getWorldPosition(new V3()), out = RT.clone().multiplyScalar(-side);
    const tgt = o.hands[i] || _w.copy(sh).addScaledVector(UP, -(P.ua + P.fa) * .93).addScaledVector(out, .05).addScaledVector(F, .02);
    _pole.copy(F).multiplyScalar(-.6).addScaledVector(out, .6).addScaledVector(UP, -.3);
    ik(sh, tgt, P.ua, P.fa, _pole, _e);
    frameQ(_b.subVectors(_e, sh), F, qA); qA.multiply(m.O['upperarm_' + s]); setQ(B['upperarm_' + s], qA);
    frameQ(_b.subVectors(tgt, _e), F, qA); qA.multiply(m.O['lowerarm_' + s]); setQ(B['lowerarm_' + s], qA);
  });
}

export function createCrew(loadGLB) {
  const group = new THREE.Group(); group.visible = false;
  let crew = null, loading = null, desk = null, t = 0, cue = {who: -1, t0: -99}, camYaw = 0;
  const load = () => loading || (loading = Promise.all(['crew_m0', 'crew_m1', 'crew_m2', 'crew_f0'].map(id => loadGLB('models/crew/' + id + '.glb').then(rig))).then(ms => { crew = ms; ms.forEach(m => group.add(m.root)); }));
  const W = (x, y, z) => new V3(desk.kx + x, desk.y + y, desk.kz + z);   // console-local metres -> world (the console faces -x)
  return {
    group,
    /* the console to staff (null when the layout has none); gear holds the camera pan head */
    setConsole(info) { desk = info; group.visible = !!info; if (info) load().catch(e => console.warn('crew', e)); },
    update(dt, follow) {
      if (!crew || !desk || !group.visible) return;
      t += dt; const top = .45, deskTop = top + .78, yaw = -PI / 2;
      // camera operator: pans the tripod camera to keep a model in frame
      const head = desk.panHead, hp = head.getWorldPosition(new V3());
      let want = Math.sin(t * .25) * .6;
      const p = follow && follow();
      if (p) want = clamp(Math.atan2(p.z - hp.z, -(p.x - hp.x)), -1.3, 1.3);   // the camera points along -x at rest
      camYaw += (want - camYaw) * Math.min(1, dt * 1.6);
      head.rotation.y = camYaw; head.rotation.z = -.05 + Math.sin(t * .4) * .03; head.updateMatrixWorld(true);
      const barR = head.localToWorld(new V3(.5, -.17, -.11)), barL = head.localToWorld(new V3(.5, -.17, .11));
      const [cam, dj, lit, mgr] = crew;
      const cp = W(-.05, 0, 1.45), cy = yaw + camYaw * .5;
      pose(cam, {hip: new V3(cp.x, desk.y + top + cam.P.hipMid.y * .985, cp.z), yaw: cy, twist: camYaw * .4, lean: .08, bend: .08, look: camYaw * .1, pitch: .12,
        feet: [W(-.05 - .04, top + cam.P.ah, 1.45 + .15), W(-.05 + .12, top + cam.P.ah, 1.45 - .15)], hands: [barL, barR]});
      // DJ: seated at the decks, fader under one hand, jog wheel under the other, head on the beat
      const sx = -.1, sz = -1.15, seat = top + .52, beat = Math.sin(t * PI * 2 * 2.05);
      pose(dj, {seated: true, hip: W(sx, seat + .08, sz), yaw, lean: .3, bend: .12, nod: .04 + beat * .045,
        feet: [W(sx - .5, top + dj.P.ah, sz + .14), W(sx - .5, top + dj.P.ah, sz - .14)],
        hands: [W(-.66 + Math.sin(t * 1.3) * .03, deskTop + .09, sz + .1), W(-.7 + Math.cos(t * 5) * .03, deskTop + .1, sz - .3 + Math.sin(t * 5) * .03)]});
      // lighting operator: standing at the light desk, faders up and down, glances at the stage
      const lx = -.12, lz = .05, glance = sstep(.6, 1, Math.sin(t * .37) * .5 + .5);
      pose(lit, {hip: W(lx, top + lit.P.hipMid.y * .985, lz), yaw, lean: .14, bend: .12 - glance * .1, pitch: .25 - glance * .35,
        feet: [W(lx + .04, top + lit.P.ah, lz + .14), W(lx - .04, top + lit.P.ah, lz - .14)],
        hands: [W(-.66 + Math.max(0, Math.sin(t * 1.7)) * .05, deskTop + .1, lz + .12), W(-.66 + Math.max(0, Math.sin(t * 1.7 + 2)) * .05, deskTop + .1, lz - .1)]});
      // floor manager: stands behind, every few seconds turns to one operator and points at the monitors
      if (t - cue.t0 > 7) cue = {who: (cue.who + 1) % 3, t0: t};
      const k = sstep(0, .8, t - cue.t0) * (1 - sstep(3.2, 4.2, t - cue.t0)), mp = W(1.05, 0, -.35);
      const target = [cp, W(sx, 0, sz), W(lx, 0, lz)][cue.who], turn = clamp(Math.atan2(target.x - mp.x, target.z - mp.z) - yaw, -1.4, 1.4) * k;
      const shR = mgr.B.upperarm_r.getWorldPosition(new V3()), point = shR.clone().add(new V3(Math.sin(yaw + turn - .25), .15, Math.cos(yaw + turn - .25)).multiplyScalar(mgr.P.ua + mgr.P.fa - .06));
      const clasp = W(1.05 - .2, top + mgr.P.hipMid.y * .985 + .02, -.35);
      pose(mgr, {hip: W(1.05, top + mgr.P.hipMid.y * .985, -.35), yaw, twist: turn * .6, look: turn * .4, pitch: .05 * k,
        feet: [W(1.05 + .03, top + mgr.P.ah, -.35 + .11), W(1.05 - .05, top + mgr.P.ah, -.35 - .11)],
        hands: [clasp.clone().add(new V3(0, 0, .04)), k > .05 ? clasp.clone().add(new V3(0, 0, -.04)).lerp(point, k) : clasp.clone().add(new V3(0, 0, -.04))]});
    }
  };
}
