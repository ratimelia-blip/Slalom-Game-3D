// ============================================================================
// BUOY/LINE – WATERSKI SLALOM: physics core + rules (no rendering, runs in Node for tests)
// World: x = along the course (boat direction), y = up, z = lateral (+ = skier's right).
// Boat drives along z = 0. The entry gate of the first set is at x = 0.
// Skier mechanics are the RAMP/LINE water model, set up for one slalom ski.
// ============================================================================

export const G = 9.81, MASS = 78, D2R = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function makeNoise(r) {
  const k = []; for (let i = 0; i < 4; i++) k.push({ f: 0.4 + r() * 2.2, p: r() * 6.28, a: 0.25 + r() * 0.5 });
  const s = k.reduce((x, y) => x + y.a, 0);
  return t => k.reduce((x, c) => x + c.a * Math.sin(c.f * t * 6.28 + c.p), 0) / s;
}

// ---------------------------------------------------------------------------
// GAME RULES – unchanged from the 2D "Waterski Slalom" game (W-ski-game).
// Course geometry follows the IWWF slalom course: 6 turn buoys 11.5 m from the
// centre line, 41 m apart, entry/exit gates 27 m before buoy 1 / after buoy 6
// (259 m in all), boat guide buoys 1.15 m from the centre line.
// ---------------------------------------------------------------------------
export const RULES = {
  // IWWF World Waterski Rules 2026, Rule 8 (Slalom), 5.09e (tow line loops), 8.16 (official course)
  ROPES: [18.25, 16, 14.25, 13, 12, 11.25, 10.75, 10.25, 9.75, 9.5],
  OFF: { 18.25: 'long line', 16: '15 off', 14.25: '22 off', 13: '28 off', 12: '32 off', 11.25: '35 off', 10.75: '38 off', 10.25: '39½ off', 9.75: '41 off', 9.5: '41¾ off' },
  BX: 11.5,          // F: turn buoys from the centre line
  GATE: 1.25,        // E: entry/exit gate buoys from the centre line (8.08b: ski centre outside the buoy centre = miss)
  GUIDE: 1.15,       // G: boat guide buoys
  RIDE_OVER: 0.1,    // 8.08a: ski centre within 10 cm of the buoy centre = riding over (a miss); further out = graze (allowed)
  TIGHT: 120,        // N of rope load counted as "a tight line under the power of the boat" (8.09c)
  BUOY_X: [0, 1, 2, 3, 4, 5].map(i => 27 + 41 * i), // A = 27, B = 41
  EXIT: 27 + 41 * 5 + 27,                            // T = 259
  PRE: 55,                                           // H: pre-gates
  SET: 6 * 41,
  START: 49, STEP: 3, SHORTEN: 58,                   // +3 km/h a pass up to the shortening speed (Men Open, 8.02), then shorter loops
};
RULES.LADDER = [];
for (let k = RULES.START; k < RULES.SHORTEN; k += RULES.STEP) RULES.LADDER.push({ kmh: k, L: 18.25 });
for (const L of RULES.ROPES) RULES.LADDER.push({ kmh: RULES.SHORTEN, L });
export const buoySide = i => (i % 2 ? -1 : 1); // buoy 1 on the right (8.16)
export const quarters = x => { const w = Math.floor(x + 1e-6), f = Math.round((x - w) * 4); return (w || !f ? String(w) : '') + ['', '¼', '½', '¾'][f]; };

// pass i (0-based) of the ladder: 49, 52, 55, 58 km/h on 18.25 m, then 58 km/h on each shorter loop
export function mainLevel(i) {
  const l = RULES.LADDER[Math.min(i, RULES.LADDER.length - 1)];
  return { kmh: l.kmh, L: l.L, superhuman: false, endless: false, last: i >= RULES.LADDER.length - 1 };
}
// custom game: same steps from the speed and rope you pick (or the same every pass)
export function customLevel(c, i) {
  if (c.fixed) return { kmh: c.kmh, L: c.L, superhuman: false, endless: false };
  let kmh = c.kmh, L = c.L;
  for (let n = 0; n < i; n++) { if (kmh + RULES.STEP <= Math.max(RULES.SHORTEN, c.kmh)) kmh += RULES.STEP; else { const sh = RULES.ROPES.filter(x => x < L); if (sh.length) L = sh[0]; } }
  return { kmh, L, superhuman: false, endless: false, last: false };
}

export const DIFFICULTY = {
  assisted: { assist: 1.0, gust: 0.35, tol: 1.3, steerHelp: 0 },
  standard: { assist: 0.42, gust: 0.7, tol: 1.0, steerHelp: 0 },
  pro:      { assist: 0.15, gust: 1.0, tol: 0.88, steerHelp: 0 },
};

// Every fall is produced by a measured physical condition.
export const CRASHES = {
  lost_edge:    { name: 'Lost the Edge', why: 'You flicked from one edge to the other so fast that your body lean could not follow.', fix: 'Change direction with one smooth move – avoid rapid left-right taps.' },
  pulled_over:  { name: 'Pulled Over the Front', why: 'The rope load pulled your upper body forward over the ski.', fix: 'Stand against the pull: lean back (↓) when the line loads in the cut.' },
  sat_down:     { name: 'Sat Down', why: 'You leaned back too far and the ski shot out in front.', fix: 'Stay stacked over the ski – ease off ↓ once the load drops at the buoy.' },
  let_go:       { name: 'Let Go', why: '', fix: '' },
};

// ---------------------------------------------------------------------------
// Pose → skeleton points (shared by renderer and ragdoll). One slalom ski:
// front foot forward, back foot behind, upper body turned toward the boat.
// pose: {x,y,z, yaw (ski), torsoYaw, pitch, roll, lean -1..1, crouch 0..1, reach 0..1, oneHand 0..1, armsOut 0..1}
// ---------------------------------------------------------------------------
export const JOINTS = ['head', 'chest', 'pelvis', 'kneeF', 'kneeB', 'footF', 'footB', 'handL', 'handR', 'tip', 'tail', 'tip2', 'tail2'];
export const BONES = [[0, 1], [1, 2], [2, 3], [2, 4], [3, 5], [4, 6], [5, 9], [5, 10], [6, 9], [6, 10], [9, 10]];
export function skeleton(pose) {
  const c = clamp(pose.crouch ?? 0.5, 0, 1) * (0.55 + 0.75 * clamp(Math.abs(pose.roll ?? 0) / 1.1, 0, 1)); // tall through the wakes, deep knees and low hips when laid over at the buoy
  const tor = (14 + 26 * clamp(pose.lean ?? 0, -1, 1)) * D2R;
  const kneeH = 0.5 - 0.08 * c, hipH = 0.95 - 0.34 * c, hipB = -0.06 - 0.1 * c;
  const L = [];
  const chest = [hipB + Math.sin(tor) * 0.52, hipH + Math.cos(tor) * 0.52];
  const head = [chest[0] + Math.sin(tor * 0.45) * 0.33, chest[1] + Math.cos(tor * 0.45) * 0.33]; // head stays up, eyes down the course
  const reach = pose.reach ?? 0, arms = pose.armsOut ?? 0, one = pose.oneHand ?? 0;
  L[0] = [head[0], head[1], 0];
  L[1] = [chest[0], chest[1], 0];
  L[2] = [hipB, hipH, 0];
  L[3] = [0.3 + 0.14 * c, kneeH, -0.07]; L[4] = [-0.16 + 0.1 * c, kneeH - 0.04, 0.07];
  L[5] = [0.2, 0.08, -0.02]; L[6] = [-0.3, 0.08, 0.02];
  // handle hand-hold: low at the hips; reaching pushes it toward the boat
  const hx = chest[0] + 0.28 + 0.5 * reach - 0.1 * arms, hy = hipH + 0.04 + 0.38 * reach + 0.6 * arms;
  L[7] = [hx, hy, -0.14 - 0.4 * arms]; L[8] = [hx, hy, 0.14 + 0.4 * arms];
  let freeI = -1;
  if (one > 0) { // one hand stays on the handle, the other swings out for balance through the turn
    const free = (pose.oneSide ?? 1) > 0 ? 8 : 7, sd = free === 8 ? 1 : -1, o = L[free]; freeI = free;
    L[free] = [lerp(o[0], chest[0] + 0.12, one), lerp(o[1], chest[1] - 0.1 - 0.42 * clamp(Math.abs(pose.roll ?? 0) / 1.1, 0, 1), one), lerp(o[2], 0.74 * sd, one)]; // free arm out to the side, a little forward and just below shoulder height (not swung back)
  }
  L[9] = [1.02, 0.03, 0]; L[10] = [-0.66, 0.03, 0]; L[11] = L[9].slice(); L[12] = L[10].slice();
  // counter-rotation: chest, head and hands face the boat more than the ski does
  const tw = angDiff(pose.torsoYaw ?? pose.yaw, pose.yaw), ct = Math.cos(tw), st = Math.sin(tw);
  for (const i of [0, 1, 7, 8]) {
    // the free arm reaches out across the line of travel, so it does not turn with the chest (otherwise it swings back past the tail)
    const k = i === freeI ? 1 - one : 1, c2 = k === 1 ? ct : Math.cos(tw * k), s2 = k === 1 ? st : Math.sin(tw * k);
    const x = L[i][0] - hipB, z = L[i][2]; L[i] = [hipB + x * c2 - z * s2, L[i][1], x * s2 + z * c2]; }
  const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cr = Math.cos(pose.roll), sr = Math.sin(pose.roll);
  return L.map(([lx, ly, lz]) => {
    const y1 = ly * cr - lz * sr, z1 = ly * sr + lz * cr;
    const x2 = lx * cp - y1 * sp, y2 = lx * sp + y1 * cp;
    return [pose.x + x2 * cy - z1 * sy, pose.y + y2, pose.z + x2 * sy + z1 * cy];
  });
}

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function maxDist(a, b, L) { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]; const d = Math.hypot(dx, dy, dz); if (d > L) { const k = (d - L) / d * 0.5; a[0] += dx * k; a[1] += dy * k; a[2] += dz * k; b[0] -= dx * k; b[1] -= dy * k; b[2] -= dz * k; } }
function minDist(a, b, L) { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]; const d = Math.hypot(dx, dy, dz) || 1e-6; if (d < L) { const k = (d - L) / d * 0.5; a[0] += dx * k; a[1] += dy * k; a[2] += dz * k; b[0] -= dx * k; b[1] -= dy * k; b[2] -= dz * k; } }

// ---------------------------------------------------------------------------
// Ragdoll (verlet) – every fall
// ---------------------------------------------------------------------------
export class Ragdoll {
  constructor(points, vel, opts = {}) {
    this.p = points.map(a => a.slice());
    this.o = points.map((a, i) => [a[0] - vel[i][0] / 120, a[1] - vel[i][1] / 120, a[2] - vel[i][2] / 120]);
    this.bones = BONES.map(b => ({ a: b[0], b: b[1], len: dist3(points[b[0]], points[b[1]]), on: true }));
    this.detachSki = opts.detachSki ?? 0.6;
    this.skiOn = true; this.splashes = []; this.under = points.map(a => a[1] < 0); this.maxImpact = 0; this.t = 0;
  }
  step(dt) {
    this.t += dt;
    const P = this.p, O = this.o;
    for (let i = 0; i < P.length; i++) {
      const p = P[i], o = O[i];
      let vx = p[0] - o[0], vy = p[1] - o[1], vz = p[2] - o[2];
      const isSki = i >= 9, isChest = i === 1 || i === 2;
      let ay = -G;
      if (p[1] < 0) {
        const k = isSki ? 2.2 : 5.5, f = Math.exp(-k * dt);
        vx *= f; vy *= Math.exp(-(k + 6) * dt); vz *= f;
        ay += (isChest ? 17 : isSki ? 14 : 10.5) * Math.min(1, -p[1] / 0.3);
      } else if (p[1] < 0.25 && this.t > 1) vy *= Math.exp(-4 * dt);
      O[i] = p.slice();
      p[0] += vx; p[1] += vy + ay * dt * dt; p[2] += vz;
      const nowUnder = p[1] < 0;
      if (nowUnder && !this.under[i]) {
        const sp = Math.hypot(vx, vy, vz) / dt;
        if (sp > 2.5) { this.splashes.push({ t: this.t, x: p[0], z: p[2], s: sp, head: i === 0 }); this.maxImpact = Math.max(this.maxImpact, sp); }
      }
      this.under[i] = nowUnder;
    }
    if (this.skiOn && this.t > 0.05 && (this.maxImpact > 9 || this.t > this.detachSki)) {
      this.skiOn = false;
      for (const b of this.bones) if ((b.a === 5 || b.a === 6) && b.b >= 9) b.on = false;
    }
    // the duplicate ski points (11,12) follow the real ski
    for (let it = 0; it < 8; it++) {
      for (const b of this.bones) {
        if (!b.on) continue;
        const A = P[b.a], B = P[b.b];
        const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], d = Math.hypot(dx, dy, dz) || 1e-6;
        const diff = (d - b.len) / d * 0.5, wa = b.b >= 9 && b.a < 9 ? 0.2 : 0.5, wb = 1 - wa;
        A[0] += dx * diff * 2 * wa; A[1] += dy * diff * 2 * wa; A[2] += dz * diff * 2 * wa;
        B[0] -= dx * diff * 2 * wb; B[1] -= dy * diff * 2 * wb; B[2] -= dz * diff * 2 * wb;
      }
      for (const h of [7, 8]) maxDist(P[1], P[h], 0.66);
      minDist(P[0], P[2], 0.7); minDist(P[3], P[4], 0.16); minDist(P[0], P[5], 0.5); minDist(P[0], P[6], 0.5);
    }
    for (const [d, s] of [[11, 9], [12, 10]]) { P[d][0] = P[s][0]; P[d][1] = P[s][1]; P[d][2] = P[s][2]; }
  }
  velocity(i, dt) { const p = this.p[i], o = this.o[i]; return [(p[0] - o[0]) / dt, (p[1] - o[1]) / dt, (p[2] - o[2]) / dt]; }
}

// ---------------------------------------------------------------------------
// Tow rope: verlet segments between the pylon and the handle (from RAMP/LINE).
// ---------------------------------------------------------------------------
export class RopeSim {
  constructor(L, A, H, n = 24) {
    this.n = n; this.L = L; this.rest = L / n; this.load = 0; this.free = false;
    this.p = []; this.o = [];
    for (let i = 0; i <= n; i++) { const t = i / n; const q = [A[0] + (H[0] - A[0]) * t, A[1] + (H[1] - A[1]) * t, A[2] + (H[2] - A[2]) * t]; this.p.push(q); this.o.push(q.slice()); }
  }
  step(dt, A, H) {
    const P = this.p, O = this.o, n = this.n;
    const pa = this.prevA || A, ph = this.prevH || H;
    const vA = [A[0] - pa[0], A[1] - pa[1], A[2] - pa[2]], vH = [H[0] - ph[0], H[1] - ph[1], H[2] - ph[2]];
    this.prevA = A.slice(); this.prevH = H.slice();
    const damp = Math.exp(-7 * dt);
    for (let i = 1; i <= n; i++) {
      if (i === n && !this.free) continue;
      const p = P[i], o = O[i], t = i / n;
      const rx = vA[0] + (vH[0] - vA[0]) * t, ry = vA[1] + (vH[1] - vA[1]) * t, rz = vA[2] + (vH[2] - vA[2]) * t;
      let vx = p[0] - o[0], vy = p[1] - o[1], vz = p[2] - o[2];
      if (!this.free) { vx = rx + (vx - rx) * damp; vy = ry + (vy - ry) * damp; vz = rz + (vz - rz) * damp; }
      else { const air = Math.exp(-0.8 * dt); vx *= air; vy *= air; vz *= air; }
      if (p[1] <= 0.02) {
        const w = Math.exp(-(i === n ? 3 : 6) * dt);
        if (this.free) { vx *= w; vz *= w; } else { vx = rx + (vx - rx) * w; vz = rz + (vz - rz) * w; }
        vy *= 0.5;
      }
      O[i] = p.slice();
      p[0] += vx; p[1] += vy - G * dt * dt; p[2] += vz;
      if (p[1] < 0.015) p[1] = 0.015;
    }
    P[0][0] = A[0]; P[0][1] = A[1]; P[0][2] = A[2];
    if (!this.free) { P[n][0] = H[0]; P[n][1] = H[1]; P[n][2] = H[2]; }
    if (!this.free && this.load > 15) { // a loaded line is nearly straight: taut-cable sag w·L²/(8T)
      const k = Math.min(0.6, this.load / 250), sag = Math.min(1.5, 0.6 * this.L * this.L / (8 * this.load));
      for (let i = 1; i < n; i++) {
        const t = i / n, p = P[i], o = O[i];
        const tx = A[0] + (H[0] - A[0]) * t, ty = A[1] + (H[1] - A[1]) * t - sag * 4 * t * (1 - t), tz = A[2] + (H[2] - A[2]) * t;
        const dx = (tx - p[0]) * k, dy = (Math.max(0.015, ty) - p[1]) * k, dz = (tz - p[2]) * k;
        p[0] += dx; p[1] += dy; p[2] += dz; o[0] += dx; o[1] += dy; o[2] += dz;
      }
    }
    for (let it = 0; it < 24; it++) {
      for (let j = 0; j < n; j++) {
        const i = it & 1 ? n - 1 - j : j, a = P[i], b = P[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], d = Math.hypot(dx, dy, dz);
        if (d <= this.rest) continue;
        const corr = (d - this.rest) / d, wa = i === 0 ? 0 : 0.5, wb = (i + 1 === n && !this.free) ? 0 : 0.5, ws = wa + wb || 1;
        a[0] += dx * corr * wa / ws; a[1] += dy * corr * wa / ws; a[2] += dz * corr * wa / ws;
        b[0] -= dx * corr * wb / ws; b[1] -= dy * corr * wb / ws; b[2] -= dz * corr * wb / ws;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// One pass through the course (or endless sets).
// Lateral motion uses the proven model of the 2D game (same feel, same difficulty):
// hold a side to swing out toward it (up to 1.1× boat speed sideways, 34 m/s²),
// let go and the rope pulls you back to the middle; the rope (plus 2.5 m of body
// and arm reach) keeps you on a circle behind the pylon.
// On top of it sit the RAMP/LINE body mechanics: rope load, lean, fore/aft
// balance, wake bumps, falls and the ragdoll.
// ---------------------------------------------------------------------------
const NREF = 58 / 3.6;
export const PHYS = { boost: 10, bodyMin: 1.0, accel: 24, side: 0.92, reach: 2.5, cw: 0.9, home: 2.2, centre: 0.7, edgeUp: 2.5, edgeDown: 3, edgeMin: 0.25, outLoss: 0.6, ropeExp: 0.7 };
export class SlalomSim {
  constructor(o = {}) {
    this.kmh = o.kmh || 58; this.vb = (this.kmh + PHYS.boost) / 3.6; this.L = o.L || 18.25; this.Lr = this.L + PHYS.reach;
    this.show = this.kmh / (this.kmh + PHYS.boost); // the boat really runs PHYS.boost km/h faster than shown; speeds on screen are scaled by this
    this.K = Math.max(1, this.vb / NREF);
    this.endless = !!o.endless;
    this.diff = DIFFICULTY[o.difficulty || 'standard'];
    this.r = rng(o.seed ?? ((Math.random() * 1e9) | 0));
    this.waterN = makeNoise(this.r);
    this.events = []; this.t = 0;
    this.off = o.off || 0;
    this.gateX = this.off;
    this.boat = { x: this.gateX - 60, v: this.vb };
    const s = this.s = {
      x: 0, y: 0, z: 0, vx: this.vb, vy: 0, vz: 0, ax: 0, az: 0,
      yaw: 0, torsoYaw: 0, roll: 0, rollReq: 0, pitch: 0.04, stance: 0, crouch: 0.5, reach: 0, oneHand: 0,
      tension: 0, dT: 0, handle: true, bounce: 0, balBucket: 0, lean: 0, edge: 0, edgeDir: 0,
    };
    s.x = this.boat.x - 1.2 - this.L;
    this.phase = 'ski';
    this.ev = 0; this.status = [0, 0, 0, 0, 0, 0]; this.done = 0; this.pts = [0, 0, 0, 0, 0, 0]; this.cur = null;
    this.fail = null; this.crash = null; this.rag = null; this.result = null;
    this.stability = 1; this.slowmo = 1;
    this.m = { maxSpeed: 0, maxT: 0, wakeHits: 0, buoyZ: [], gateZ: null, exitZ: null, imbalancePeak: 0 };
    this.wakeSide = 0;
    this.ropeSim = new RopeSim(this.L, this.pylon(), this.handlePoint());
    for (const q of this.ropeSim.o) q[0] -= this.vb / 120;
  }
  get speed() { const s = this.s; return Math.hypot(s.vx, s.vy, s.vz); }
  // reach past the rope end: arms + body. Only bodyMin is free – the rest comes from leaning out (s.lean)
  get reachNow() { return this.L + PHYS.bodyMin + (PHYS.reach - PHYS.bodyMin) * this.s.lean; }
  get maxZ() { return 0.98 * this.reachNow; }
  event(type, data = {}) { this.events.push({ ...data, type, t: this.t }); }
  pylon() { return [this.boat.x - 0.3, 1.25, 0]; }
  pose() {
    const s = this.s;
    return { x: s.x, y: s.y, z: s.z, yaw: s.yaw, torsoYaw: s.torsoYaw, pitch: s.pitch, roll: clamp(s.roll, -1.4, 1.4), lean: clamp(s.stance * 0.8 + 0.1, -1, 1), crouch: s.crouch, reach: s.reach, oneHand: s.oneHand, oneSide: s.oneSide || 1, armsOut: s.handle ? 0 : 0.8 };
  }
  handlePoint() {
    if (this.rag) { const P = this.rag.p; return [(P[7][0] + P[8][0]) / 2, (P[7][1] + P[8][1]) / 2, (P[7][2] + P[8][2]) / 2]; }
    const P = skeleton(this.pose());
    return this.s.oneHand > 0.5 ? P[(this.s.oneSide || 1) > 0 ? 7 : 8] : [(P[7][0] + P[8][0]) / 2, (P[7][1] + P[8][1]) / 2, (P[7][2] + P[8][2]) / 2];
  }
  step(dt, inp) {
    inp = inp || { steer: 0, pitch: 0 };
    this.t += dt;
    this.boat.x += this.boat.v * dt;
    if (this.phase === 'ski' || this.phase === 'cooldown') this._water(dt, inp);
    else if (this.phase === 'crash') this._crash(dt);
    const s = this.s;
    this.ropeSim.free = !s.handle;
    if (!this.light) this.ropeSim.step(dt, this.pylon(), this.handlePoint());
    this.m.maxSpeed = Math.max(this.m.maxSpeed, Math.hypot(s.vx, s.vz));
    this.m.maxT = Math.max(this.m.maxT, s.tension);
  }

  _water(dt, inp) {
    const s = this.s, D = this.diff, K = this.K, v = this.vb, cool = this.phase === 'cooldown';
    // ---- lateral motion (2D game model) ----
    let d = clamp(inp.steer || 0, -1, 1); if (Math.abs(d) < 0.12) d = 0;
    if (D.steerHelp && d) d = Math.sign(d) * Math.max(Math.abs(d), D.steerHelp + (1 - D.steerHelp) * Math.abs(d));
    // lean out: builds while you keep holding toward the side you are on, fades when you let go or turn back
    const out = d * Math.sign(s.z) > 0 && Math.abs(s.z) > 0.45 * this.L;
    s.lean = clamp(s.lean + (out ? 2.2 : -0.9) * dt * K, 0, 1);
    const ropeK = Math.pow(this.L / 12, PHYS.ropeExp); // a longer rope swings the skier through a wider arc: more speed across
    const vmax = PHYS.side * v * ropeK, maxZ = this.maxZ;
    const fwdBad = clamp(s.stance - 0.3, 0, 1), backBad = clamp(-s.stance - 0.6, 0, 1); // off-balance skiers cut weaker
    const A = PHYS.accel * Math.pow(this.L / 12, PHYS.ropeExp) * Math.max(1, (v / (100 / 3.6)) ** 2) * (1 - 0.45 * fwdBad - 0.3 * backBad); // above 100 km/h the superhuman body gets stronger
    const pvz = s.vz, pvx = s.vx;
    // the edge has to be set before the ski pulls: power builds over ~0.4 s of holding a direction,
    // drops when you let go or switch, and is weaker the further out you already are (the rope angle opens)
    const dir = Math.sign(d);
    if (dir && dir === s.edgeDir) s.edge = Math.min(1, s.edge + PHYS.edgeUp * K * dt);
    else s.edge = Math.max(PHYS.edgeMin, s.edge - PHYS.edgeDown * K * dt), s.edgeDir = dir || s.edgeDir;
    if (!dir) s.edge = Math.max(0, s.edge - PHYS.edgeDown * K * dt);
    if (d) {
      const dv = d * vmax - s.vz, out = Math.sign(dv) === Math.sign(s.z) ? 1 - PHYS.outLoss * (Math.abs(s.z) / maxZ) ** 2 : 1;
      s.vz += clamp(dv, -A * dt, A * dt) * Math.max(PHYS.edgeMin, s.edge) * out;
    }
    else s.vz += (-s.vz * PHYS.home - s.z * PHYS.centre) * dt;
    if (s.z * s.vz > 0) { const cap = vmax * Math.sqrt(Math.max(0, (maxZ - Math.abs(s.z)) / (0.3 * maxZ))); if (Math.abs(s.vz) > cap) s.vz = Math.sign(s.vz) * cap; }
    const pz = s.z, px = s.x;
    s.z += s.vz * dt;
    if (Math.abs(s.z) > maxZ) { s.z = Math.sign(s.z) * Math.max(maxZ, Math.abs(s.z) - 4 * K * dt); if (s.vz * s.z > 0) s.vz = 0; } // the rope pulls you in as the lean goes
    s.x = this.boat.x - 1.2 - Math.sqrt(Math.max(0, this.L * this.L - (s.z * this.L / this.Lr) ** 2));
    // body velocity/acceleration are smoothed: the body does not follow the rope-limit kinks instantly
    s.vx = lerp(s.vx, (s.x - px) / dt, Math.min(1, dt * 7 * K));
    s.ax = lerp(s.ax, (s.vx - pvx) / dt, Math.min(1, dt * 7 * K)); s.az = lerp(s.az, (s.vz - pvz) / dt, Math.min(1, dt * 12 * K));
    s.y = 0; s.vy = 0;
    const sp = Math.hypot(s.vx, s.vz);
    s.yaw = lerp(s.yaw, Math.atan2(s.vz, Math.max(1, s.vx)), Math.min(1, dt * 18));
    // ---- rope load: the line supplies the forward pull (acceleration + water drag) ----
    const A0 = this.pylon(), rx = A0[0] - s.x, rz = A0[2] - s.z, rd = Math.hypot(rx, rz) || 1, ux = rx / rd, uz = rz / rd;
    const drag = PHYS.cw * sp * sp;
    let T = (MASS * s.ax + drag * s.vx / Math.max(sp, 1)) / Math.max(0.25, ux);
    T = clamp(T, 0, 2600 * K * K);
    const prevT = s.tension; s.tension = lerp(s.tension, T, 0.25);
    s.dT = lerp(s.dT, (s.tension - prevT) / dt, 0.15);
    // ---- lean: the ski's side force (what the rope and drag do not supply) sets the body angle ----
    const hx = Math.cos(s.yaw), hz = Math.sin(s.yaw), nx = -hz, nz = hx;
    const Fx = MASS * s.ax - s.tension * ux + drag * s.vx / Math.max(sp, 1), Fz = MASS * s.az - s.tension * uz + drag * s.vz / Math.max(sp, 1);
    // lean: into the direction you are cutting (stronger with more sideways speed and rope load),
    // and into the new direction as the turn starts – one smooth lean per cut, no double swing
    const ropeSide = clamp((Fx * nx + Fz * nz) / (MASS * G * K * 3), -0.25, 0.25);
    const cutReq = 1.05 * Math.sign(s.vz) * Math.pow(Math.min(1, Math.abs(s.vz) / vmax), 0.7) + 0.35 * s.az / PHYS.accel;
    const short = clamp((18.25 - this.L) / 8, 0, 1), ballRoll = -Math.sign(s.z) * (0.85 + 0.55 * short); // 49° on 18.25 m → 80° on 10.25 m
    const req = clamp(lerp(cutReq, ballRoll, s.lean * clamp(Math.abs(s.z) / maxZ * 1.4 - 0.4, 0, 1)), -1.42, 1.42);
    s.rollReq += (req - s.rollReq) * Math.min(1, dt * 7 * K);
    const rate = 4.2 * D.tol * K;
    s.roll += clamp((s.rollReq - s.roll) / 0.08 * dt, -rate * dt, rate * dt);
    const imb = Math.abs(s.rollReq - s.roll);
    this.m.imbalancePeak = Math.max(this.m.imbalancePeak, imb);
    // ---- upper body faces the boat; reach out wide, free arm through the turn ----
    const toBoat = Math.atan2(-s.z, Math.max(2, this.boat.x - s.x));
    const wide = clamp((Math.abs(s.z) / maxZ - 0.55) / 0.35, 0, 1);
    s.reach = lerp(s.reach, cool ? 0 : Math.max(s.lean, 0.4 * wide), Math.min(1, dt * 6 * K));
    s.torsoYaw = lerp(s.torsoYaw, lerp(s.yaw, toBoat, 0.6 + 0.3 * s.reach), Math.min(1, dt * 8));
    const turning = wide > 0.5 && s.z * s.az < 0 && Math.abs(s.az) > 8;
    if (s.oneHand < 0.05) s.oneSide = Math.sign(s.z) || 1; // which hand lets go: the one on the buoy side
    s.oneHand = lerp(s.oneHand, turning ? 1 : 0, Math.min(1, dt * 6 * K));
    // ---- fore/aft balance: load changes and wakes push you around, ↑/↓ holds you ----
    const noise = this.waterN(this.t) * 0.3 * D.gust;
    const dp = 0.5 * s.stance + 0.00011 * s.dT / (K * K * K) + noise + 1.5 * clamp(inp.pitch || 0, -1, 1) - D.assist * 1.9 * s.stance;
    s.stance = clamp(s.stance + dp * dt * K, -1.2, 1.2);
    const behind = this.boat.x - s.x;
    if (behind > 3) {
      const hw = 1.2 + 0.08 * behind, side = Math.abs(s.z) > hw ? Math.sign(s.z) : 0;
      if (side !== this.wakeSide) {
        if (this.t > 0.5) { const bump = clamp(sp / (24 * K), 0.3, 1.2) * 0.13; s.stance += side === 0 ? bump : -bump * 0.6; s.bounce = 1; this.m.wakeHits++; this.event('wake', { strength: bump * 2 }); }
        this.wakeSide = side;
      }
    }
    s.bounce = Math.max(0, s.bounce - dt * 3);
    s.crouch = lerp(s.crouch, 0.4 + 0.3 * Math.abs(s.roll) + 0.15 * s.bounce + 0.12 * s.reach, 0.1);
    s.pitch = lerp(s.pitch, 0.04 + s.bounce * 0.04 + 0.06 * clamp(-s.stance, 0, 1), 0.2);
    this.stability = clamp(1 - Math.max(Math.abs(s.stance) * 1.05, imb / (0.9 * D.tol), s.balBucket), 0, 1);
    // ---- falls ----
    s.balBucket = Math.max(0, s.balBucket + Math.max(0, imb - 0.5 * D.tol) * dt * 4 - dt * 0.7);
    if (s.balBucket > 1) return this._startCrash('lost_edge');
    if (s.stance > 1) return this._startCrash('pulled_over');
    if (s.stance < -1) return this._startCrash('sat_down');
    if (this.phase === 'ski') this._course(px, pz);
    else if (this.t - this.coolT > 2.2) this.phase = 'done';
  }

  // ------------- rule checks (as in the 2D game): gates within 1.75 m of centre, ski outside each buoy
  eventX(ev) { return ev === 0 ? this.gateX : ev <= 6 ? RULES.BUOY_X[ev - 1] + this.off : RULES.EXIT + this.off; }
  // Rule 8.08 / 8.09: gates judged at the front binding; each buoy ¼ (outside it at its level),
  // ½ (back inside the buoy line before the next buoy), 1 (across the boat-guide line, tight line, by the next buoy)
  get score() { return this.pts.reduce((a, b) => a + b, 0); }
  _partial() {
    const s = this.s, b = this.cur; if (b == null || b >= 6) return;
    const side = buoySide(b), z = s.z * side, p = this.pts;
    if (p[b] < 0.5 && z < RULES.BX) { p[b] = 0.5; this.event('half', { n: b + 1 }); }
    if (b < 5 && p[b] < 1 && p[b] >= 0.5 && z < RULES.GUIDE && s.tension > RULES.TIGHT * this.K * this.K) { p[b] = 1; this.status[b] = 1; this.event('full', { n: b + 1 }); }
  }
  _course(px, pz) {
    const s = this.s;
    this._partial();
    while (this.phase === 'ski') {
      const ex = this.eventX(this.ev);
      if (!(px < ex && s.x >= ex)) break;
      const z = s.z;
      if (this.ev === 0) {
        this.m.gateZ = z;
        if (Math.abs(z) > RULES.GATE) return this._fail('gate', 'Missed the entry gate', `Your ski passed ${(Math.abs(z) - RULES.GATE).toFixed(2)} m outside the gate buoy. Rule 8.08b: the ski must pass inside the centre of both entry-gate buoys.`);
        this.event('gate', { z });
      } else if (this.ev <= 6) {
        const i = this.ev - 1, side = buoySide(i), zz = z * side;
        this.m.buoyZ[i] = z;
        if (zz < RULES.BX - RULES.RIDE_OVER) { this.status[i] = 2; return this._fail('buoy', `Missed buoy ${i + 1}`, zz > 0 ? `You were ${(RULES.BX - zz).toFixed(2)} m inside it. Hold toward the buoy longer and lean out to reach round it.` : 'You were still on the other side. Start the next cut as soon as you are round a buoy.'); }
        if (zz < RULES.BX + RULES.RIDE_OVER) { this.status[i] = 2; return this._fail('buoy', `Rode over buoy ${i + 1}`, 'Your ski went over the buoy (Rule 8.08a: riding over is a miss, grazing is allowed). Go a little wider.'); }
        this.pts[i] = 0.25; this.status[i] = 3; this.cur = i; this.done = this.score;
        this.event('buoy', { n: i + 1, z, side, margin: zz - RULES.BX - RULES.RIDE_OVER });
        if (this.ev === 6 && this.endless) { this.off += RULES.SET; this.status = [0, 0, 0, 0, 0, 0]; this.ev = 0; this.event('set'); }
      } else {
        // 8.09d: exit gate after buoy 6 (buoy 6 is on the left, so "outside right" means overshooting the gate)
        this.m.exitZ = z;
        if (Math.abs(z) <= RULES.GATE) {
          this.pts[5] = 1; this.status[5] = 1; this.done = 6;
          this.phase = 'cooldown'; this.coolT = this.t; this.result = { clean: true, buoys: 6 };
          this.event('clean', {}); return;
        }
        if (z > RULES.GATE) { this.pts[5] = 1; this.status[5] = 1; this.done = 6; return this._fail('exit', 'Outside the exit gate (right)', 'Rule 8.09d: passing outside the right side of the exit gate scores 6 buoys, but you cannot continue to the next pass.'); }
        this.pts[5] = Math.max(this.pts[5], 0.5); this.done = this.score;
        return this._fail('exit', 'Outside the exit gate (left)', 'Rule 8.09d: passing outside the left side of the exit gate scores 5½. Come back through the middle after buoy 6.');
      }
      this.ev++;
    }
  }
  _fail(kind, title, why) {
    this.fail = { kind, title, why };
    this.result = { clean: false, buoys: this.score, fail: this.fail };
    this.event('fail', this.fail);
    this._startCrash('let_go');
  }

  // ------------- falls: ragdoll from the current pose with a rotation set by the cause
  _startCrash(type) {
    const s = this.s, pts = skeleton(this.pose()), cm = [s.x, s.y + 0.8, s.z];
    const fwd = [Math.cos(s.yaw), 0, Math.sin(s.yaw)], right = [-Math.sin(s.yaw), 0, Math.cos(s.yaw)];
    const w = [0, 0, 0], axis = (a, k) => { w[0] += a[0] * k; w[1] += a[1] * k; w[2] += a[2] * k; };
    const forwardRot = k => axis(right, -k), rollRot = k => axis(fwd, k);
    const vel = pts.map(() => [s.vx, 0, s.vz]);
    const stopSki = k => { for (const i of [5, 6, 9, 10, 11, 12, 3, 4]) vel[i] = vel[i].map(c => c * (1 - k)); };
    const kick = (idx, vv) => { for (const i of idx) { vel[i][0] += vv[0]; vel[i][1] += vv[1]; vel[i][2] += vv[2]; } };
    let detach = 0.6, release = 0.35;
    switch (type) {
      case 'lost_edge': rollRot(Math.sign(s.rollReq - s.roll || 1) * 3.2); forwardRot(0.8); detach = 0.3; break;
      case 'pulled_over': forwardRot(4.2); stopSki(0.35); break;
      case 'sat_down': forwardRot(-3.2); kick([5, 6, 9, 10, 11, 12], [fwd[0] * 3, 1, fwd[2] * 3]); break;
      case 'let_go': forwardRot(-0.9); rollRot(s.roll * 0.6); stopSki(0.25); release = 0; detach = 9; break;
    }
    for (let i = 0; i < pts.length; i++) {
      const r = [pts[i][0] - cm[0], pts[i][1] - cm[1], pts[i][2] - cm[2]];
      vel[i][0] += w[1] * r[2] - w[2] * r[1]; vel[i][1] += w[2] * r[0] - w[0] * r[2]; vel[i][2] += w[0] * r[1] - w[1] * r[0];
    }
    this.rag = new Ragdoll(pts, vel, { detachSki: detach });
    this.crash = { type, ...CRASHES[type], t0: this.t };
    s.handleRelease = release;
    if (release === 0) { s.handle = false; s.tension = 0; this.ropeSim.load = 0; this.event('handle'); }
    this.phase = 'crash';
    this.slowmo = type === 'let_go' ? 0.6 : 0.3;
    if (type !== 'let_go') {
      if (this.cur === 5 && s.z * -1 < RULES.GUIDE && this.ev === 7) { this.pts[5] = 1; this.status[5] = 1; } // 8.09d: fall after crossing the guide line = 6
      this.done = this.score;
      this.fail = { kind: 'fall', title: CRASHES[type].name, why: CRASHES[type].why, fix: CRASHES[type].fix };
      this.result = { clean: false, buoys: this.score, fail: this.fail, crash: type };
      this.event('crash', { type });
      this.event('fail', this.fail);
    }
  }
  _crash(dt) {
    const rag = this.rag, s = this.s;
    rag.step(dt);
    if (s.handle) {
      s.handleRelease -= dt;
      if (s.handleRelease <= 0) { s.handle = false; s.tension = 0; this.ropeSim.load = 0; this.event('handle'); }
      else {
        const A = this.pylon();
        for (const i of [7, 8]) {
          const h = rag.p[i], dx = A[0] - h[0], dy = A[1] - h[1], dz = A[2] - h[2], dd = Math.hypot(dx, dy, dz);
          if (dd > this.L) { const k = (dd - this.L) / dd; h[0] += dx * k; h[1] += dy * k; h[2] += dz * k; }
        }
      }
    }
    for (const sp of rag.splashes.splice(0)) this.event('splash', sp);
    const pel = rag.p[2]; s.x = pel[0]; s.y = pel[1]; s.z = pel[2];
    this.slowmo = lerp(this.slowmo, 1, dt * 0.8);
    if (rag.t > 3.2) this.phase = 'done';
  }

  snapshot() {
    const s = this.s;
    return {
      t: this.t, phase: this.phase, boatX: this.boat.x, pts: this.rag ? this.rag.p.map(a => a.slice()) : skeleton(this.pose()),
      handle: s.handle, tension: s.tension, yaw: s.yaw, pitch: s.pitch, roll: s.roll, stance: s.stance,
      speed: this.rag ? Math.hypot(...this.rag.velocity(2, 1 / 120)) : this.speed, x: s.x, y: s.y, z: s.z,
      skiOn: this.rag ? this.rag.skiOn : true, stab: this.stability, slowmo: this.slowmo, off: this.off, ev: this.ev,
      status: this.status.slice(), buoyPts: this.pts.slice(), rope: this.ropeSim.p.map(q => q.slice()), K: this.K, oneHand: s.oneHand, oneSide: s.oneSide || 1, reach: s.reach, endless: this.endless, gateOn: this.gateX === this.off,
    };
  }
}

// ---------------------------------------------------------------------------
// Autopilot – menu demo, tests and the "watch a run" ghost. Skis like a player:
// holds toward the next buoy, switches after it, aims through the gates.
// ---------------------------------------------------------------------------
export function makeAutopilot(p = {}) {
  const P = { pre: -22, gx: 0.8, early: 1.5, margin: 0.3, roomy: 4, coast: 1, wobble: 0, ...p };
  return (sim) => {
    const s = sim.s, K = sim.K, inp = { steer: 0, pitch: clamp(-s.stance * 1.8 - 0.00004 * s.dT / (K * K * K), -1, 1) };
    if (sim.phase !== 'ski' && sim.phase !== 'cooldown') return inp;
    const ev = sim.ev, v = sim.vb, vmax = PHYS.side * v;
    const aim = (zT, x) => { const tg = Math.max(0.15, (x - s.x) / Math.max(4, s.vx)); return clamp(((zT - s.z) / tg - s.vz * -0.15) / vmax, -1, 1); };
    if (sim.phase === 'cooldown') inp.steer = aim(0, s.x + 20);
    else if (ev === 0) inp.steer = s.x < sim.gateX + P.pre ? -1 : aim(P.gx, sim.gateX);
    else if (ev <= 6) {
      const side = buoySide(ev - 1), bx = sim.eventX(ev);
      // switch early once safely outside the buoy line and nearly there
      const safe = s.z * side > RULES.BX + RULES.RIDE_OVER + P.margin && (bx - s.x < P.early * v || sim.L + PHYS.reach - RULES.BX > P.roomy); // wide enough: start the next cut (long ropes: as soon as you are outside the line)
      inp.steer = safe ? (P.coast ? 0 : -side * 0.6) : side;
    } else inp.steer = aim(0, sim.eventX(7));
    if (P.wobble) inp.steer = clamp(inp.steer + P.wobble * Math.sin(sim.t * 2.3), -1, 1);
    return inp;
  };
}

export function runPass(o, pilotOpts, maxT = 60) {
  const sim = new SlalomSim(o), pilot = makeAutopilot(pilotOpts), dt = 1 / 120;
  while (sim.phase !== 'done' && sim.t < maxT) sim.step(dt, pilot(sim));
  return sim;
}
