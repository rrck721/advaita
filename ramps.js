/* Runway designs traced from the floor-plan sketches (floor-plan/ramp_2 … ramp_5), measured off the top view
   (11.07 px per metre). x runs east from the stage, z south; cz is the hall's centre line, x0 the stage front.
   Each design gives the runway centrelines (lines and arcs), the joints to cap, the consoles, the enclosed areas
   that stay free of seats, the models' route (one loop: out on the +z lane, back on the -z lane) and where they pose. */
export function rampSpecs({cz, x0}) {
  const L = .55;                                  // walking lane offset on two-way runways
  const P = (x, z) => [x, z], ang = Math.atan2;
  const line = (a, b) => ({t: 'line', a, b}), arc = (c, r, a0, a1) => ({t: 'arc', c, r, a0, a1});
  const inCircle = (c, r) => (x, z) => (x - c[0]) ** 2 + (z - c[1]) ** 2 < r * r;

  // ramp_2: spine, two arms opening to the east, closed by an arc (a fan); console in the middle
  const fan = (() => {
    const S = P(-9.6, cz), c = P(-.5, cz), r = 13.9, a = 1.283, lo = P(c[0] + r * Math.cos(a), cz + r * Math.sin(a)), up = P(lo[0], cz - (lo[1] - cz));
    return {
      id: 'rampFan', label: 'Fan ramp',
      pieces: [line(P(x0, cz), S), line(S, lo), line(S, up), arc(c, r, -a, a)], hubs: [S, lo, up],
      consoles: [{x: 3.7, z: cz, kind: 'main'}],
      inside: (x, z) => x > S[0] && inCircle(c, r)(x, z) && Math.abs(z - cz) < (x - S[0]) * (lo[1] - cz) / (lo[0] - S[0]) + .01,
      legs: [line(P(x0, cz + L), P(S[0] - 1.2, cz + L)), line(P(S[0] - 1.2, cz + L), lo), arc(c, r, a, -a), line(up, P(S[0] - 1.2, cz - L)), line(P(S[0] - 1.2, cz - L), P(x0, cz - L))],
      poses: [P(c[0] + r, cz)]
    };
  })();

  // ramp_3: spine into a large ring; walk the ring anticlockwise on plan (south side first); console in the centre
  const ring = (() => {
    const c = P(-1.2, cz), r = 14.5, J = P(c[0] - r, cz), e = Math.asin(L / r);
    return {
      id: 'rampRing', label: 'Ring ramp',
      pieces: [line(P(x0, cz), J), arc(c, r, -Math.PI, Math.PI)], hubs: [J],
      consoles: [{x: c[0], z: cz, kind: 'main'}],
      inside: inCircle(c, r - 1.3),
      legs: [line(P(x0, cz + L), P(J[0] - .8, cz + L)), arc(c, r, Math.PI - e, -Math.PI + e), line(P(J[0] - .8, cz - L), P(x0, cz - L))],
      poses: [P(c[0] + r, cz)]
    };
  })();

  // ramp_4: two parallel runways joined at the far end (a U); out on the south one, back on the north one
  const u = (() => {
    const zl = cz + 5.05, zu = cz - 5.05, xe = 13.4;                         // centred on the stage
    return {
      id: 'rampU', label: 'U-turn ramp',
      pieces: [line(P(x0, zl), P(xe, zl)), line(P(x0, zu), P(xe, zu)), line(P(xe, zl), P(xe, zu))], hubs: [P(xe, zl), P(xe, zu)],
      consoles: [{x: xe + 7, z: cz, kind: 'main'}],
      inside: (x, z) => x > x0 && x < xe && z > zu && z < zl,
      // straight rows beside the two long runways, then rows that curve round the U end (as on the ring ramp)
      backFill: false, rowsFrom: [0, 1], seatArcs: [arc(P(xe, cz), 5.05, -Math.PI / 2, Math.PI / 2)],
      legs: [line(P(x0, zl), P(xe, zl)), line(P(xe, zl), P(xe, zu)), line(P(xe, zu), P(x0, zu))],
      poses: [P(xe, (zl + zu) / 2)]
    };
  })();

  // ramp_5: spine through a small ring (videographer inside), on to a Y; each arm walked out and back
  const ringy = (() => {
    const c = P(-27.5, cz), r = 5.5, J1 = P(c[0] - r, cz), J2 = P(c[0] + r, cz), S = P(-9.6, cz), lo = P(4.2, cz + 13.6), up = P(4.2, cz - 13.6), e = Math.asin(L / r);
    const off = (p, q, s) => { const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz), nx = -dz / l * s, nz = dx / l * s; return [P(p[0] + nx, p[1] + nz), P(q[0] + nx, q[1] + nz)]; };
    const [loOutA, loOutB] = off(S, lo, -L), [loBackB, loBackA] = off(S, lo, L), [upOutA, upOutB] = off(S, up, L), [upBackB, upBackA] = off(S, up, -L);
    return {
      id: 'rampRingY', label: 'Ring + Y ramp',
      pieces: [line(P(x0, cz), J1), arc(c, r, -Math.PI, Math.PI), line(J2, S), line(S, lo), line(S, up)], hubs: [J1, J2, S],
      consoles: [{x: c[0], z: cz, kind: 'video'}, {x: 5.8, z: cz, kind: 'main'}],
      inside: inCircle(c, r - 1.2),
      // between the arms and behind them the seating follows the Y ramp: columns round the console, then a lounge with tables
      backFill: false, lounge: {S, kx: 5.8, ang: ang(lo[1] - cz, lo[0] - S[0])},
      reserved: (x, z) => x > 13.5 || (x > S[0] + .5 && Math.abs(z - cz) < (x - S[0]) * (lo[1] - cz) / (lo[0] - S[0]) - .8),
      legs: [line(P(x0, cz + L), P(J1[0] - .6, cz + L)), arc(c, r, Math.PI - e, e), line(P(J2[0] + .6, cz + L), P(S[0] - 1, cz + L)),
        line(loOutA, loOutB), line(loOutB, loBackA), line(loBackA, loBackB),
        line(upOutA, upOutB), line(upOutB, upBackA), line(upBackA, upBackB),
        line(P(S[0] - 1, cz - L), P(J2[0] + .6, cz - L)), arc(c, r, -e, -Math.PI + e), line(P(J1[0] - .6, cz - L), P(x0, cz - L))],
      poses: [lo, up]
    };
  })();
  // keyhole (reference photo): a straight runway from the stage into a big round platform with a planted island;
  // the models walk out, circle the island anticlockwise on plan and come back
  const key = (() => {
    const c = P(-14, cz), R = 5.5, RW = 2.4, Jx = c[0] - Math.sqrt(R * R - RW * RW / 4), rw = R - 1.15, e = Math.asin(L / rw), ex = c[0] - rw * Math.cos(e);
    return {
      id: 'rampKey', label: 'Keyhole ramp',
      pieces: [line(P(x0, cz), P(Jx, cz)), {t: 'disc', c, r: R}], hubs: [],
      consoles: [{x: c[0] + R + 6.6, z: cz, kind: 'main'}],
      inside: inCircle(c, R), island: {c, r: 1.7},
      rowsFrom: [0], seatArcs: [arc(c, R - RW / 2, -Math.PI, Math.PI)],
      legs: [line(P(x0, cz + L), P(ex, cz + L)), arc(c, rw, Math.PI - e, -Math.PI + e), line(P(ex, cz - L), P(x0, cz - L))],
      poses: [P(c[0] + rw, cz)]
    };
  })();
  return {rampFan: fan, rampRing: ring, rampU: u, rampRingY: ringy, rampKey: key};
}

/* distance from a point to a runway centreline piece */
export function pieceDist(p, x, z) {
  // a round platform counts as a runway reaching 1.2 m (half a runway width) in from its rim, so 'd < width / 2' means on it
  if (p.t === 'disc') { const r = Math.hypot(x - p.c[0], z - p.c[1]), k = r > 1e-6 ? Math.min(1, (p.r - 1.2) / r) : 0; return {d: Math.max(0, r - (p.r - 1.2)), px: p.c[0] + (x - p.c[0]) * k, pz: p.c[1] + (z - p.c[1]) * k}; }
  if (p.t === 'line') {
    const [ax, az] = p.a, [bx, bz] = p.b, dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    return {d: Math.hypot(x - ax - dx * t, z - az - dz * t), px: ax + dx * t, pz: az + dz * t};
  }
  const [cx, cz] = p.c; let a = Math.atan2(z - cz, x - cx);
  const full = p.a1 - p.a0 >= 2 * Math.PI - 1e-3;
  if (!full) { const lo = Math.min(p.a0, p.a1), hi = Math.max(p.a0, p.a1); if (a < lo || a > hi) { const e0 = [cx + p.r * Math.cos(p.a0), cz + p.r * Math.sin(p.a0)], e1 = [cx + p.r * Math.cos(p.a1), cz + p.r * Math.sin(p.a1)]; const d0 = Math.hypot(x - e0[0], z - e0[1]), d1 = Math.hypot(x - e1[0], z - e1[1]); return d0 < d1 ? {d: d0, px: e0[0], pz: e0[1]} : {d: d1, px: e1[0], pz: e1[1]}; } }
  return {d: Math.abs(Math.hypot(x - cx, z - cz) - p.r), px: cx + p.r * Math.cos(a), pz: cz + p.r * Math.sin(a)};
}

/* dense points along route legs (lines and arcs), every ~2 cm */
export function sampleLegs(legs) {
  const out = [];
  for (const g of legs) {
    if (g.t === 'line') { const n = Math.max(2, Math.ceil(Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]) / .02)); for (let i = 0; i <= n; i++) out.push([g.a[0] + (g.b[0] - g.a[0]) * i / n, g.a[1] + (g.b[1] - g.a[1]) * i / n]); }
    else { const n = Math.max(2, Math.ceil(Math.abs(g.a1 - g.a0) * g.r / .02)); for (let i = 0; i <= n; i++) { const a = g.a0 + (g.a1 - g.a0) * i / n; out.push([g.c[0] + g.r * Math.cos(a), g.c[1] + g.r * Math.sin(a)]); } }
  }
  return out;
}
