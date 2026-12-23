// BUOY/LINE – Waterski Slalom · 3D renderer + game. Built on the RAMP/LINE engine.
import * as THREE from '../lib/three.module.js';
import { Sky } from '../lib/Sky.js';
import { GLTFLoader } from '../lib/GLTFLoader.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { RULES, CRASHES, DIFFICULTY, SlalomSim, makeAutopilot, mainLevel, customLevel, buoySide, quarters, clamp, lerp, D2R } from './sim.js';
const ENVS = {
  morning:  { name: 'Tournament Lake', elev: 36, az: 55, turb: 3, ray: 1.2, mie: 0.0025, sun: 0xffe0b0, sunI: 2.8, hemiS: 0xbfd4f0, hemiG: 0x45553a, hemiI: 0.85, fog: 0xc8d6e2, horizon: [0.8, 0.85, 0.9], zenith: [0.36, 0.55, 0.84], deep: [0.2, 0.17, 0.1], shallow: [0.36, 0.3, 0.18], shore: [0.2, 0.25, 0.12], chop: 0.9, exp: 0.62 },
  midday:   { name: 'Midday Sun',   elev: 58, az: 200, turb: 2.5, ray: 1.0, mie: 0.003, sun: 0xfff6e8, sunI: 3.2, hemiS: 0xc4dcff, hemiG: 0x4a5c3c, hemiI: 1.0, fog: 0xbfd2e6, horizon: [0.75, 0.84, 0.93], zenith: [0.22, 0.42, 0.78], deep: [0.08, 0.11, 0.08], shallow: [0.2, 0.23, 0.15], shore: [0.1, 0.16, 0.09], chop: 1.0, exp: 0.55 },
  sunset:   { name: 'Golden Hour',  elev: 4.5, az: 255, turb: 7, ray: 2.8, mie: 0.006, sun: 0xff9a50, sunI: 2.4, hemiS: 0xd8b8b0, hemiG: 0x3c3a30, hemiI: 0.7, fog: 0xe0b89c, horizon: [0.95, 0.72, 0.55], zenith: [0.3, 0.35, 0.55], deep: [0.06, 0.09, 0.12], shallow: [0.13, 0.17, 0.19], shore: [0.08, 0.08, 0.07], chop: 0.75, exp: 0.7 },
  overcast: { name: 'Overcast',     elev: 30, az: 160, turb: 14, ray: 3.5, mie: 0.02, sun: 0xdde4ea, sunI: 1.1, hemiS: 0xc8d0d8, hemiG: 0x50584c, hemiI: 1.6, fog: 0xaab4bc, horizon: [0.7, 0.74, 0.77], zenith: [0.5, 0.55, 0.6], deep: [0.07, 0.13, 0.14], shallow: [0.12, 0.2, 0.21], shore: [0.14, 0.17, 0.13], chop: 1.5, exp: 0.6 },
};

const LAKE = { zMin: -58, zMax: 64, xMin: -1100, xMax: 1100 };

function rnd(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// ---------------------------------------------------------------- water
const waterVS = `
varying vec3 vWorld;
void main(){ vec4 w = modelMatrix * vec4(position,1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const waterFS = `
uniform float uTime, uBoatX, uChop, uFogNear, uFogFar, uExp;
uniform vec3 uSunDir, uSunCol, uHorizon, uZenith, uDeep, uShallow, uFog, uShore;
uniform vec4 uTrail[48];
uniform vec4 uRipple[10];
varying vec3 vWorld;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float uDist;
vec2 waveGrad(vec2 p, float fade){
  vec2 g = vec2(0.0);
  vec2 dirs[7]; float k[7]; float a[7];
  dirs[0]=normalize(vec2(1.0,0.35)); k[0]=0.32; a[0]=0.05;
  dirs[1]=normalize(vec2(0.7,-0.8)); k[1]=0.61; a[1]=0.03;
  dirs[2]=normalize(vec2(-0.3,1.0)); k[2]=1.13; a[2]=0.017;
  dirs[3]=normalize(vec2(0.95,0.2)); k[3]=2.1; a[3]=0.009;
  dirs[4]=normalize(vec2(-0.6,-0.7)); k[4]=3.7; a[4]=0.0055;
  dirs[5]=normalize(vec2(0.2,0.97)); k[5]=6.3; a[5]=0.0032;
  dirs[6]=normalize(vec2(0.8,-0.5)); k[6]=11.0; a[6]=0.0018;
  for(int i=0;i<7;i++){
    float w = sqrt(9.81*k[i]);
    float ph = dot(dirs[i], p)*k[i] - uTime*w;
    float f = clamp(1.0 - uDist*k[i]/90.0, 0.0, 1.0);
    g += dirs[i]*k[i]*a[i]*cos(ph)*f;
  }
  // fine ripples
  float e = 0.08; vec2 q = p*2.7 + vec2(uTime*0.6, uTime*0.4);
  float n0 = noise(q), nx = noise(q+vec2(e,0.0)), nz = noise(q+vec2(0.0,e));
  g += vec2(nx-n0, nz-n0)/e*0.02*fade*fade;
  return g;
}
void main(){
  vec3 toCam = cameraPosition - vWorld; float dist = length(toCam); vec3 V = toCam/dist;
  float fade = clamp(1.0 - dist/220.0, 0.0, 1.0); uDist = dist;
  vec2 g = waveGrad(vWorld.xz, fade) * uChop;
  float foam = 0.0;
  // boat wake (Kelvin arms + prop wash)
  float u = uBoatX - vWorld.x - 1.0; float w = abs(vWorld.z);
  if (u > 0.0 && u < 420.0) {
    float arm = 0.9 + u*0.33; float aw = 0.35 + u*0.025; float d = w - arm;
    float A = exp(-d*d/(aw*aw)) * exp(-u/150.0);
    g.y += sign(vWorld.z) * (-d/(aw*aw)) * A * 0.18;
    g.x += A * 0.05;
    foam += A * (0.25 + 0.5*noise(vWorld.xz*1.3)) * exp(-u/50.0);
    float ww = 0.8 + u*0.018;
    float wash = exp(-w*w/(ww*ww)) * exp(-u/85.0);
    foam += wash * (0.55 + 0.6*noise(vWorld.xz*vec2(0.6,1.8) + vec2(-uTime*2.0, 0.0)));
    g += (vec2(noise(vWorld.xz*3.0+uTime), noise(vWorld.xz*3.0-uTime))-0.5) * wash * 0.6;
  }
  // skier spray trail
  for (int i=0;i<48;i++){
    vec4 t = uTrail[i];
    if (t.w > 0.0) { vec2 dd = vWorld.xz - t.xy; float r2 = dot(dd,dd);
      float s = t.w * exp(-r2/(0.12 + t.z*0.1)) * exp(-t.z/3.0);
      foam += s * 0.35 * (0.3 + 0.9*noise(vWorld.xz*5.0)); }
  }
  // impact ripples
  for (int i=0;i<10;i++){
    vec4 r = uRipple[i];
    if (r.w > 0.0) { float age = uTime - r.z; if (age > 0.0 && age < 9.0) {
      vec2 dd = vWorld.xz - r.xy; float dl = length(dd) + 1e-3; float rad = age*3.2;
      float ring = exp(-pow(dl-rad,2.0)*1.6) * r.w * exp(-age*0.45);
      g += dd/dl * ring * 0.35 * sin((dl-rad)*6.0);
      foam += exp(-dl*dl/(1.0+age*4.0)) * r.w * exp(-age*0.9) * (0.6+0.7*noise(vWorld.xz*3.0)) + ring*0.15;
    } }
  }
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  if (!gl_FrontFacing) {
    // seen from underwater: bright Snell window
    float c = clamp(dot(normalize(-toCam), vec3(0.0,1.0,0.0)), 0.0, 1.0);
    vec3 col = mix(uDeep*1.5, uHorizon*0.9 + uSunCol*0.15, smoothstep(0.6, 0.85, c + (g.x+g.y)*0.3));
    col += foam*0.2;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  vec3 R = reflect(-V, N);
  float e = max(R.y, 0.0);
  vec3 sky = mix(uHorizon, uZenith, pow(e, 0.55));
  float shoreBand = (1.0 - smoothstep(0.0, 0.07, e)) * smoothstep(40.0, 120.0, dist + 60.0*(1.0-V.y));
  sky = mix(sky, uShore, shoreBand*0.8);
  float F = 0.03 + 0.75*pow(1.0 - max(dot(N, V), 0.0), 5.0);
  float sd = max(dot(R, uSunDir), 0.0);
  vec3 spec = uSunCol * (pow(sd, 900.0)*14.0 + pow(sd, 90.0)*0.6) * smoothstep(-0.02, 0.1, uSunDir.y);
  float lit = clamp(uSunDir.y*1.2+0.55, 0.45, 1.0);
  vec3 body = mix(uDeep, uShallow, clamp(0.35 + (g.x*0.4 - g.y*0.2) + (1.0-V.y)*0.15, 0.0, 1.0)) * lit;
  vec3 col = mix(body, sky, F) + spec;
  foam = clamp(foam, 0.0, 1.0);
  col = mix(col, vec3(0.9,0.94,0.96)*(0.55 + 0.45*lit), foam*0.92);
  float fg = smoothstep(uFogNear, uFogFar, dist);
  col = mix(col, uFog, fg);
  gl_FragColor = vec4(col*uExp*1.6, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeWater(env) {
  const trail = []; for (let i = 0; i < 48; i++) trail.push(new THREE.Vector4(0, 0, 0, 0));
  const rip = []; for (let i = 0; i < 10; i++) rip.push(new THREE.Vector4(0, 0, -99, 0));
  const mat = new THREE.ShaderMaterial({
    vertexShader: waterVS, fragmentShader: waterFS, side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 }, uBoatX: { value: 0 }, uChop: { value: env.chop }, uExp: { value: env.exp },
      uSunDir: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color(env.sun) },
      uHorizon: { value: new THREE.Vector3(...env.horizon) }, uZenith: { value: new THREE.Vector3(...env.zenith) },
      uDeep: { value: new THREE.Vector3(...env.deep) }, uShallow: { value: new THREE.Vector3(...env.shallow) },
      uShore: { value: new THREE.Vector3(...env.shore) }, uFog: { value: new THREE.Color(env.fog) },
      uFogNear: { value: 300 }, uFogFar: { value: 2600 },
      uTrail: { value: trail }, uRipple: { value: rip },
    },
  });
  const zA = LAKE.zMin - 4, zB = LAKE.zMax + 4;
  const geo = new THREE.PlaneGeometry(LAKE.xMax - LAKE.xMin, zB - zA, 1, 1); geo.rotateX(-Math.PI / 2);
  geo.translate((LAKE.xMax + LAKE.xMin) / 2, 0, (zA + zB) / 2);
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false;
  return m;
}

// ---------------------------------------------------------------- textures
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
function grassTexture() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#4b6b32'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) { const v = 60 + Math.random() * 60; g.fillStyle = `rgb(${v * 0.62 | 0},${v | 0},${v * 0.38 | 0})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  }, [120, 120]);
}
function boardTexture(text) {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#0d2238'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffffff'; g.fillRect(6, 6, w - 12, h - 12);
    g.fillStyle = '#0d2238'; g.font = 'bold 84px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 4);
  });
}
function bannerTexture(text, bg, fg) {
  return canvasTex(1024, 128, (g, w, h) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.font = 'bold 70px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 3); });
}
function cloudTexture(seed) {
  const r = rnd(seed * 997 + 1);
  return canvasTex(256, 128, (g, w, h) => {
    for (let i = 0; i < 26; i++) {
      const x = 40 + r() * 176, y = 50 + r() * 40, rad = 18 + r() * 34;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
  });
}

// ---------------------------------------------------------------- boat
function buildBoat() {
  const grp = new THREE.Group();
  const secs = 22, len = 6.7;
  const verts = [], idx = [];
  const prof = t => { // t: 0 stern .. 1 bow
    const w = 1.22 * (t < 0.62 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.62) / 0.38) ** 2)));
    const keel = -0.42 + 0.18 * Math.max(0, t - 0.7) / 0.3; const deck = 0.62 + 0.18 * Math.max(0, t - 0.5) / 0.5;
    return { w: Math.max(w, 0.02), keel, deck };
  };
  const ring = 7;
  for (let i = 0; i <= secs; i++) {
    const t = i / secs, x = -len / 2 + t * len, p = prof(t);
    const pts = [[p.deck, -p.w], [0.12, -p.w * 0.98], [-0.18, -p.w * 0.78], [p.keel, 0], [-0.18, p.w * 0.78], [0.12, p.w * 0.98], [p.deck, p.w]];
    for (const [y, z] of pts) verts.push(x, y, z);
  }
  for (let i = 0; i < secs; i++) for (let j = 0; j < ring - 1; j++) {
    const a = i * ring + j, b = a + ring;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3)); hg.setIndex(idx); hg.computeVertexNormals();
  const hull = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.25, metalness: 0.1, side: THREE.DoubleSide }));
  hull.castShadow = true; hull.userData.paint = 'hull'; grp.add(hull);
  // stripe
  const stripe = new THREE.Mesh(hg.clone().scale(1.003, 0.32, 1.01).translate(0, 0.2, 0), new THREE.MeshStandardMaterial({ color: 0x0b3d91, roughness: 0.3, metalness: 0.2, side: THREE.DoubleSide }));
  stripe.userData.paint = 'stripe'; grp.add(stripe);
  // deck + transom
  const deck = new THREE.Mesh(new THREE.BoxGeometry(len * 0.78, 0.06, 2.3), new THREE.MeshStandardMaterial({ color: 0x5a6068, roughness: 0.8 })); deck.position.set(-0.45, 0.6, 0); grp.add(deck);
  const tr = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 2.4), hull.material); tr.position.set(-len / 2, 0.18, 0); grp.add(tr);
  // windshield
  const ws = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 2.1), new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.55 }));
  ws.position.set(1.1, 0.86, 0); ws.rotation.z = 0.55; grp.add(ws);
  // seats + people
  const seat = new THREE.MeshStandardMaterial({ color: 0xe9e3d6, roughness: 0.7 });
  for (const [x, z] of [[0.4, 0.55], [0.4, -0.55], [-1.6, 0]]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.3, x < 0 ? 2.1 : 0.6), seat); s.position.set(x, 0.78, z); grp.add(s); }
  const skin = new THREE.MeshStandardMaterial({ color: 0xc98f6b, roughness: 0.7 });
  for (const [z, col] of [[0.55, 0x1f2a36], [-0.55, 0xd23c2c]]) {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.45, 4, 8), new THREE.MeshStandardMaterial({ color: col, roughness: 0.8 })); body.position.set(0.35, 1.25, z); grp.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), skin); head.position.set(0.38, 1.68, z); grp.add(head);
  }
  // pylon
  const pyl = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.7, 10), new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 0.9, roughness: 0.25 })); pyl.position.set(-0.3, 0.95, 0); grp.add(pyl);
  // engine box
  const eng = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.35, 0.9), seat); eng.position.set(-0.9, 0.75, 0); grp.add(eng);
  grp.userData.pylon = new THREE.Vector3(-0.3, 1.28, 0);
  return grp;
}

// ---------------------------------------------------------------- skier
// Equipment skins. p = pattern drawn on a canvas texture, c = colours, v = life-vest colour,
// m/r = metalness/roughness, e = glow colour. Looks only – never changes the physics.
const SUITS = {
  ocean: { p: 'solid', c: ['#14427a', '#0c2240'], v: '#1d2430' },
  graphite: { p: 'panel', c: ['#2a2e33', '#ff5a1f'], v: '#15171a' },
  sunset: { p: 'fade', c: ['#ff3d7f', '#ffb13b'], v: '#2b1240' },
  camo: { p: 'camo', c: ['#0e3b3a', '#39ff88', '#00c2ff'], v: '#0a1f1e' },
  flames: { p: 'flames', c: ['#16121c', '#ff2a00', '#ffd400'], v: '#16121c' },
  zebra: { p: 'tiger', c: ['#f4f1ff', '#7b2cff'], v: '#7b2cff' },
  galaxy: { p: 'galaxy', c: ['#1a0b3d', '#00b3ff'], v: '#0c0620' },
  holo: { p: 'holo', c: ['#ff6ad5', '#8ef6ff'], v: '#e9e6ff', m: 0.55, r: 0.2 },
};
const SKIS = {
  carbon: { p: 'carbon', c: ['#16181c', '#3a3f47'], b: '#111' },
  sunset: { p: 'fade', c: ['#ff3d7f', '#ffb13b'], b: '#2b1240' },
  tiger: { p: 'tiger', c: ['#ff7a00', '#111111'], b: '#111' },
  wave: { p: 'zigzag', c: ['#00e0ff', '#ffffff'], b: '#0a3d66' },
  drip: { p: 'drip', c: ['#111111', '#c6ff00'], b: '#c6ff00' },
  galaxy: { p: 'galaxy', c: ['#2a0b5e', '#ff3dbb'], b: '#14062e' },
  gold: { p: 'fade', c: ['#fff0a8', '#c9921c'], b: '#1a1a1a', m: 0.85, r: 0.2 },
};
const HELMETS = {
  white: { p: 'solid', c: ['#f2f2f2'] },
  black: { p: 'solid', c: ['#18181a'], r: 0.6 },
  checker: { p: 'checker', c: ['#ffffff', '#111111'] },
  candy: { p: 'fade', c: ['#ff8fd8', '#8f7bff'], m: 0.45, r: 0.15 },
  neon: { p: 'zigzag', c: ['#121212', '#39ff14'], e: '#39ff14' },
  chrome: { p: 'holo', c: ['#ff6ad5', '#8ef6ff'], m: 0.9, r: 0.1 },
};
const _texCache = {};
function skinTex(spec, w = 128, h = 128) {
  const key = JSON.stringify(spec) + w + 'x' + h; if (_texCache[key]) return _texCache[key];
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d'), [a, b, c] = spec.c;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const fade = (x0, y0, x1, y1, ...cols) => { const gr = g.createLinearGradient(x0, y0, x1, y1); cols.forEach((k, i) => gr.addColorStop(i / (cols.length - 1), k)); return gr; };
  g.fillStyle = a; g.fillRect(0, 0, w, h);
  switch (spec.p) {
    case 'fade': g.fillStyle = fade(0, 0, w * 0.3, h, a, b); g.fillRect(0, 0, w, h); break;
    case 'panel': g.fillStyle = b; g.fillRect(0, h * 0.44, w, h * 0.06); g.fillRect(w * 0.46, 0, w * 0.04, h); break;
    case 'carbon': for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { g.fillStyle = ((x + y) / 4) % 2 ? a : b; g.fillRect(x, y, 4, 4); } break;
    case 'checker': { const n = 8, sx = w / n, sy = h / n; g.fillStyle = b; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if ((x + y) % 2) g.fillRect(x * sx, y * sy, sx, sy); break; }
    case 'camo': for (const col of [b, c, b, c]) { g.fillStyle = col; for (let i = 0; i < 9; i++) { g.beginPath(); const x = rnd() * w, y = rnd() * h, r = 6 + rnd() * w * 0.12; for (let k = 0; k <= 10; k++) { const t = k / 10 * Math.PI * 2, rr = r * (0.6 + rnd() * 0.6); g.lineTo(x + Math.cos(t) * rr, y + Math.sin(t) * rr); } g.fill(); } } break;
    case 'flames': g.fillStyle = fade(0, h, 0, h * 0.2, c, b, a); for (let i = 0; i < 7; i++) { const x = (i + 0.5) * w / 7, tall = h * (0.45 + rnd() * 0.4); g.beginPath(); g.moveTo(x - w / 9, h); g.quadraticCurveTo(x - w / 14, h - tall * 0.5, x + w / 30, h - tall); g.quadraticCurveTo(x + w / 40, h - tall * 0.45, x + w / 9, h); g.fill(); } break;
    case 'tiger': g.strokeStyle = b; g.lineCap = 'round'; for (let i = 0; i < 9; i++) { const y = (i + 0.5) * h / 9; g.lineWidth = h / 30 + rnd() * h / 25; g.beginPath(); g.moveTo(-4, y); g.bezierCurveTo(w * 0.3, y - h * 0.08, w * 0.6, y + h * 0.08, w * (0.55 + rnd() * 0.5), y + (rnd() - 0.5) * h * 0.1); g.stroke(); } break;
    case 'zigzag': g.strokeStyle = b; g.lineWidth = Math.max(2, h / 14); g.lineJoin = 'miter'; for (const y0 of [0.3, 0.7]) { g.beginPath(); for (let x = 0; x <= w; x += w / 8) g.lineTo(x, h * y0 + ((x / (w / 8)) % 2 ? -1 : 1) * h * 0.08); g.stroke(); } break;
    case 'drip': g.fillStyle = b; g.fillRect(0, 0, w, h * 0.18); for (let i = 0; i < 10; i++) { const x = rnd() * w, r = w / 60 + rnd() * w / 50, l = h * (0.2 + rnd() * 0.55); g.fillRect(x - r, 0, r * 2, l); g.beginPath(); g.arc(x, l, r * 1.3, 0, 7); g.fill(); } break;
    case 'galaxy': g.fillStyle = fade(0, 0, w, h, a, b, a); g.fillRect(0, 0, w, h); for (let i = 0; i < w * h / 90; i++) { g.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.7})`; const r = rnd() < 0.1 ? 1.6 : 0.8; g.fillRect(rnd() * w, rnd() * h, r, r); } break;
    case 'holo': { const gr = g.createLinearGradient(0, 0, w, h); ['#ff6ad5', '#c774e8', '#94d0ff', '#8ef6ff', '#ffe29a', '#ff6ad5'].forEach((k, i, A) => gr.addColorStop(i / (A.length - 1), k)); g.fillStyle = gr; g.fillRect(0, 0, w, h); break; }
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.userData.url = () => cv.toDataURL();
  return (_texCache[key] = t);
}
function dressMat(m, spec, tex) {
  m.map = tex; m.color.set(0xffffff); m.metalness = spec.m ?? 0.05; m.roughness = spec.r ?? 0.5;
  m.emissive.set(spec.e || 0x000000); m.emissiveMap = spec.e ? tex : null; m.emissiveIntensity = spec.e ? 0.9 : 1; m.needsUpdate = true;
}
const SKINS = [0xe8b896, 0xc98f6b, 0x9b6745, 0x6b4630];
const BOATS = { classic: [0xf4f6f8, 0x0b3d91], racer: [0xd7261e, 0xf4f4f4], sky: [0x7cc6ff, 0xffffff], stealth: [0x14161a, 0xe23b2e], golden: [0xc99a1c, 0xfff0a8], camo: [0x4b5a2e, 0xa3a46a] };

function skiGeometry() {
  // slalom ski: 1.7 m, narrow waist, wide shovel, upturned tip, bevelled tail
  const L = 1.7, n = 28;
  const pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n; const x = -0.66 + t * L;
    const tip = Math.max(0, (t - 0.84) / 0.16); const y = 0.02 + tip * tip * 0.12;
    const w = (0.085 + 0.022 * Math.cos((t - 0.5) * 5.2) * (t > 0.2 && t < 0.85 ? 1 : 0.6)) * (t > 0.93 ? Math.cos((t - 0.93) / 0.07 * 1.25) : 1) * (t < 0.03 ? 0.85 : 1);
    pos.push(x, y + 0.025, -w, x, y + 0.025, w, x, y, -w, x, y, w);
  }
  for (let i = 0; i < n; i++) { const a = i * 4, b = a + 4; idx.push(a, a + 1, b, a + 1, b + 1, b, a + 2, b + 2, a + 3, a + 3, b + 2, b + 3, a, b, a + 2, a + 2, b, b + 2, a + 1, a + 3, b + 1, a + 3, b + 3, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

const _r = Array.from({ length: 13 }, () => new THREE.Vector3()), _rq = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
let _riderP = null; // the GLB is loaded once and reused by every world (new run = new world)
const loadRider = () => _riderP || (_riderP = new GLTFLoader().loadAsync('models/rider.glb').then(g => g.scene));
class SkierModel {
  constructor(look) {
    this.g = new THREE.Group();
    this.mats = {
      suit: new THREE.MeshStandardMaterial({ color: 0x123a6b, roughness: 0.55, metalness: 0.05 }),
      suit2: new THREE.MeshStandardMaterial({ color: 0x0c2240, roughness: 0.6 }),
      vest: new THREE.MeshStandardMaterial({ color: 0x222831, roughness: 0.7 }),
      skin: new THREE.MeshStandardMaterial({ color: 0xc98f6b, roughness: 0.6 }),
      glove: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.85 }),
      helmet: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.25, metalness: 0.1 }),
      ski: new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.25, metalness: 0.2 }),
      skiTop: new THREE.MeshStandardMaterial({ color: 0xd0d4d8, roughness: 0.35 }),
      boot: new THREE.MeshStandardMaterial({ color: 0x101214, roughness: 0.5 }),
      handle: new THREE.MeshStandardMaterial({ color: 0x202020, roughness: 0.6 }),
    };
    const M = this.mats;
    const cap = (r, l, m) => { const c = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 4, 10), m); c.castShadow = true; this.g.add(c); return c; };
    this.limbs = {
      thighL: cap(0.085, 0.36, M.suit), thighR: cap(0.085, 0.36, M.suit),
      shinL: cap(0.065, 0.36, M.suit2), shinR: cap(0.065, 0.36, M.suit2),
      armUL: cap(0.05, 0.26, M.suit), armUR: cap(0.05, 0.26, M.suit),
      armLL: cap(0.045, 0.24, M.suit2), armLR: cap(0.045, 0.24, M.suit2),
    };
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.52, 0.42), M.vest); this.torso.castShadow = true; this.g.add(this.torso);
    this.vestStripe = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.06, 0.43), new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.6 })); this.g.add(this.vestStripe);
    this.hips = cap(0.13, 0.12, M.suit);
    this.head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), M.helmet); this.head.castShadow = true; this.g.add(this.head);
    this.face = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 10), M.skin); this.g.add(this.face);
    this.hands = [new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), M.glove), new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), M.glove)];
    this.hands.forEach(h => this.g.add(h));
    this._elb = [new THREE.Vector3(), new THREE.Vector3()]; this.eye = new THREE.Vector3();
    const gm = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.7 });
    this.fists = [0, 1].map(() => { const f = new THREE.Group(), palm = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.05, 4, 10), gm), thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.035, 3, 6), gm), cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.034, 0.07, 10), gm);
      palm.rotation.x = Math.PI / 2; thumb.position.set(0.01, -0.035, 0.03); thumb.rotation.x = 0.6; cuff.position.set(-0.075, 0, 0); cuff.rotation.z = Math.PI / 2;
      [palm, thumb, cuff].forEach(m => { m.castShadow = true; f.add(m); }); f.visible = false; this.g.add(f); return f; });
    this.classic = () => [...Object.values(this.limbs), this.torso, this.vestStripe, this.hips, this.head, this.face, ...this.hands];
    const sg = skiGeometry();
    // one ski, front binding + rear toe plate, fin underneath
    this.ski = new THREE.Group(); { const grp = this.ski; const sk = new THREE.Mesh(sg, M.ski); sk.castShadow = true; grp.add(sk);
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.006, 0.09), M.skiTop); top.position.set(0.05, 0.048, 0); grp.add(top);
      for (const [x, w] of [[0.2, 0.3], [-0.3, 0.24]]) { const boot = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, 0.12), M.boot); boot.position.set(x, 0.14, 0); grp.add(boot); }
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.008), M.boot); fin.position.set(-0.52, -0.02, 0); grp.add(fin);
      this.g.add(grp); }
    this.handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.32, 10), M.handle); this.g.add(this.handle);
    this.handlePos = new THREE.Vector3(); this.handleFree = null;
    this.apply(look || {});
  }
  apply(look) {
    this.useRider = look.rider !== 'classic';
    const s = SUITS[look.suit] || SUITS.ocean, k = SKIS[look.skis] || SKIS.carbon, h = HELMETS[look.helmet] || HELMETS.white, st = skinTex(s);
    dressMat(this.mats.suit, s, st); dressMat(this.mats.suit2, s, st); this.mats.vest.color.set(s.v || '#222831');
    dressMat(this.mats.skiTop, k, skinTex(k, 256, 32)); this.mats.ski.color.set(k.b); this.mats.ski.metalness = k.m ?? 0.2;
    dressMat(this.mats.helmet, h, skinTex(h));
    this.mats.skin.color.setHex(SKINS[look.skin ?? 1]);
  }
  setFirstPerson(fp) { this.fp = fp; const on = !!(this.rig && this.useRider); this.head.visible = this.face.visible = !fp && !on; if (this.rig) { const U = this.rig.scene.userData; if (U.mesh && U.gBody) U.mesh.geometry = fp && on ? U.gPOV : U.gBody; } } // Skier POV: hide the head so it doesn't block the camera
  // ---- 3D rider (rigged GLB): posed every frame from the same 13 sim points as the classic body ----
  attachRider(scene) {
    const B = {}; scene.traverse(o => { if (o.isBone) B[o.name] = o; if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    const need = ['Hips', 'neck', 'Head', 'head_end', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
    if (need.some(n => !B[n])) { console.warn('rider: missing bones'); return; }
    const U = scene.userData; if (!U.s0) { U.s0 = scene.scale.clone(); for (const n in B) B[n].userData.q0 = B[n].quaternion.clone();
      // two triangle lists: without the bare hands (gloved fists are drawn instead) and, for Skier POV, also without head/neck/chest
      scene.traverse(o => { if (!o.isSkinnedMesh || U.mesh) return; U.mesh = o; const g = o.geometry, J = g.attributes.skinIndex, W = g.attributes.skinWeight, bones = o.skeleton.bones, idx = g.index.array;
        const dom = new Array(J.count); for (let v = 0; v < J.count; v++) { let bi = 0, bw = -1; const gw = ['getX', 'getY', 'getZ', 'getW']; for (let k = 0; k < 4; k++) { const w = W[gw[k]](v); if (w > bw) { bw = w; bi = J[gw[k]](v); } } dom[v] = bones[bi]?.name || ''; }
        const isHand = n => /Hand/.test(n), isTop = n => /^(Spine|Spine01|Spine02|neck|Head|head_end|headfront|LeftShoulder|RightShoulder)$/.test(n);
        const keep = test => { const out = []; for (let t = 0; t < idx.length; t += 3) { const a = idx[t], b = idx[t + 1], c = idx[t + 2]; if (![a, b, c].some(v => test(dom[v]))) out.push(a, b, c); } return new THREE.BufferAttribute(new Uint32Array(out), 1); };
        const mk = ix => { const n = new THREE.BufferGeometry(); for (const k in g.attributes) n.setAttribute(k, g.attributes[k]); n.setIndex(ix); n.boundingSphere = g.boundingSphere; n.boundingBox = g.boundingBox; return n; };
        U.gBody = mk(keep(isHand)); U.gPOV = mk(keep(n => isHand(n) || isTop(n))); o.geometry = U.gBody; }); }
    scene.scale.copy(U.s0); scene.position.set(0, 0, 0); scene.quaternion.identity(); for (const n in B) B[n].quaternion.copy(B[n].userData.q0);
    this.g.add(scene); scene.updateMatrixWorld(true);
    const wp = n => B[n].getWorldPosition(new THREE.Vector3());
    const leg = wp('LeftUpLeg').distanceTo(wp('LeftLeg')) + wp('LeftLeg').distanceTo(wp('LeftFoot'));
    scene.scale.multiplyScalar(0.84 / leg); scene.updateMatrixWorld(true); // same leg length as the sim skier, so the feet stay on the ski
    const up = wp('Head').sub(wp('Hips')).normalize(), right = wp('RightUpLeg').sub(wp('LeftUpLeg'));
    right.addScaledVector(up, -right.dot(up)).normalize(); const fwd = new THREE.Vector3().crossVectors(up, right);
    const len = {}; for (const [a, b] of [['LeftUpLeg', 'LeftLeg'], ['LeftLeg', 'LeftFoot'], ['RightUpLeg', 'RightLeg'], ['RightLeg', 'RightFoot'], ['LeftArm', 'LeftForeArm'], ['LeftForeArm', 'LeftHand'], ['RightArm', 'RightForeArm'], ['RightForeArm', 'RightHand']]) len[a] = wp(a).distanceTo(wp(b));
    const rest = {}; for (const n in B) rest[n] = B[n].quaternion.clone();
    this.rig = { scene, B, rest, len, restInv: new THREE.Matrix4().makeBasis(fwd, up, right).invert(), baseScale: scene.scale.clone() };
  }
  _aim(bone, child, target) { // swing `bone` so `child` points at `target` (keeps the bone's twist)
    const bw = bone.getWorldPosition(_r[0]), cur = this.rig.B[child].getWorldPosition(_r[1]).sub(bw).normalize(), want = _r[2].copy(target).sub(bw);
    if (want.lengthSq() < 1e-8) return; want.normalize();
    const nq = _rq[0].setFromUnitVectors(cur, want).multiply(bone.getWorldQuaternion(_rq[1]));
    bone.quaternion.copy(bone.parent.getWorldQuaternion(_rq[2]).invert().multiply(nq)); bone.updateMatrixWorld(true);
  }
  _ik(a, b, c, target, hint) { // two-bone IK with the model's own bone lengths; `hint` bends the joint toward the sim's knee/elbow
    const R = this.rig.B[a].getWorldPosition(_r[3]), la = this.rig.len[a], lb = this.rig.len[b];
    const dv = _r[4].copy(target).sub(R); const d = clamp(dv.length(), 0.05, (la + lb) * 0.999); const n = dv.normalize();
    const pole = _r[5].copy(hint).sub(R); pole.addScaledVector(n, -pole.dot(n)); if (pole.lengthSq() < 1e-6) pole.set(0, 1, 0); pole.normalize();
    const ca = clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
    const joint = _r[6].copy(R).addScaledVector(n, la * ca).addScaledVector(pole, la * Math.sqrt(1 - ca * ca));
    const end = _r[7].copy(R).addScaledVector(n, d);
    this._aim(this.rig.B[a], b, joint); this._aim(this.rig.B[b], c, end);
  }
  _poseRider(P, fwd, up, right, sx, elbows) {
    const { scene, B, rest, restInv } = this.rig;
    for (const n in B) B[n].quaternion.copy(rest[n]);
    _m.makeBasis(fwd, up, right).multiply(restInv); scene.quaternion.setFromRotationMatrix(_m); scene.position.set(0, 0, 0); scene.updateMatrixWorld(true);
    scene.position.add(_r[8].copy(P[2]).sub(B.Hips.getWorldPosition(_r[9]))); scene.updateMatrixWorld(true);
    this._aim(B.neck, 'head_end', _r[10].copy(B.neck.getWorldPosition(_r[11])).add(_r[12].copy(P[0]).sub(P[1]))); // head follows the sim's chest→head direction (no nodding)
    const hu = _r[10].copy(P[0]).sub(P[1]).normalize(); this.eye.copy(B.Head.getWorldPosition(_r[11])).addScaledVector(hu, 0.11).addScaledVector(fwd, 0.13); // between the eyes
    const down = _r[10].copy(up).negate();
    for (const [s, k, f] of [['Left', 3, 5], ['Right', 4, 6]]) {
      this._ik(s + 'UpLeg', s + 'Leg', s + 'Foot', P[f], P[k]);
      this._aim(B[s + 'Foot'], s + 'ToeBase', _r[11].copy(B[s + 'Foot'].getWorldPosition(_r[12])).addScaledVector(sx, 0.2).addScaledVector(down, 0.05));
    }
    for (const [s, h, e] of [['Left', 7, 0], ['Right', 8, 1]]) { // wrist stops short of the handle so the palm, not the wrist, is on it
      const sh = B[s + 'Arm'].getWorldPosition(_r[11]), dir = _r[12].copy(P[h]).sub(sh).normalize();
      this._ik(s + 'Arm', s + 'ForeArm', s + 'Hand', _r[10].copy(P[h]).addScaledVector(dir, -0.075), elbows[e]);
      // gloved fist: knuckles along the handle, wrist cuff back toward the forearm
      const f = this.fists[e], wr = B[s + 'Hand'].getWorldPosition(_r[11]), ax = _r[7].copy(P[h]).sub(wr); if (ax.lengthSq() < 1e-6) ax.copy(dir); ax.normalize();
      const side = _r[9].copy(right).multiplyScalar(s === 'Left' ? -1 : 1); side.addScaledVector(ax, -side.dot(ax)); if (side.lengthSq() < 1e-6) side.copy(up); side.normalize();
      _m.makeBasis(ax, _r[8].crossVectors(side, ax).normalize(), side); f.quaternion.setFromRotationMatrix(_m); f.position.copy(P[h]); f.visible = true;
    }
  }
  update(pts, snap, boatPylon, dt) {
    const V = (i) => _v[i].set(pts[i][0], pts[i][1], pts[i][2]);
    for (let i = 0; i < 13; i++) V(i);
    const P = _v;
    // body frame
    const skiN = _b.copy(P[9]).sub(P[10]).cross(_Y).normalize(); const hd = _a.copy(P[8]).sub(P[7]); if (hd.lengthSq() < 1e-4) hd.copy(skiN); const right = hd.normalize().lerp(skiN, clamp(0.25 + (snap.oneHand || 0) * 0.75, 0, 1)).normalize(); // smooth blend: no torso flip when one hand lets go
    const up = _c.copy(P[1]).sub(P[2]).normalize();
    const sh = (side) => _d.copy(P[1]).addScaledVector(right, side * 0.19).addScaledVector(up, 0.12);
    const hip = (side) => _e.copy(P[2]).addScaledVector(right, side * 0.11);
    const L = this.limbs;
    place(L.thighL, hip(-1), P[3]); place(L.thighR, hip(1), P[4]);
    place(L.shinL, P[3], P[5]); place(L.shinR, P[4], P[6]);
    // elbows: bend outward/down between shoulder and hand
    for (const [side, uA, lA, hi] of [[-1, L.armUL, L.armLL, 7], [1, L.armUR, L.armLR, 8]]) {
      const s = sh(side).clone(); const h = P[hi];
      const mid = _f.copy(s).add(h).multiplyScalar(0.5).addScaledVector(right, side * 0.08).addScaledVector(up, -0.06);
      const d = s.distanceTo(h); if (d < 0.6) mid.addScaledVector(up, -(0.6 - d) * 0.5);
      place(uA, s, mid); place(lA, mid, h); this._elb[side < 0 ? 0 : 1].copy(mid);
    }
    // torso
    this.torso.position.copy(P[1]).add(P[2]).multiplyScalar(0.5).addScaledVector(up, 0.06);
    const fwd = _j.copy(up).cross(right).normalize();
    _m.makeBasis(fwd, up, right); this.torso.quaternion.setFromRotationMatrix(_m);
    this.vestStripe.position.copy(this.torso.position).addScaledVector(up, 0.05); this.vestStripe.quaternion.copy(this.torso.quaternion);
    place(this.hips, hip(-1).clone(), hip(1));
    this.head.position.copy(P[0]).addScaledVector(up, 0.03);
    this.face.position.copy(P[0]).addScaledVector(fwd, 0.05).addScaledVector(up, -0.03);
    this.hands[0].position.copy(P[7]); this.hands[1].position.copy(P[8]);
    // ski
    { const tip = P[9], tail = P[10];
      const sx = _f.copy(tip).sub(tail).normalize();
      let sy = _g.copy(up); sy.addScaledVector(sx, -sy.dot(sx)); if (sy.lengthSq() < 1e-4) sy.set(0, 1, 0); sy.normalize();
      const sz = _i.copy(sx).cross(sy).normalize();
      _m.makeBasis(sx, sy, sz);
      this.ski.quaternion.setFromRotationMatrix(_m);
      this.ski.position.copy(tail).addScaledVector(sx, 0.66).addScaledVector(sy, -0.03);
      const on = !!(this.rig && this.useRider); for (const m of this.classic()) m.visible = !on; if (on || this.fp) this.head.visible = this.face.visible = false;
      if (!on) this.fists.forEach(f => f.visible = false);
      if (this.rig) { this.rig.scene.visible = on; if (on) this._poseRider(P, _j.clone(), up.clone(), right.clone(), sx.clone(), this._elb); } }
    // handle
    if (snap.handle) {
      this.handleFree = null;
      if ((snap.oneHand || 0) > 0.5) this.handlePos.copy(P[(snap.oneSide || 1) > 0 ? 7 : 8]); // one-handed: handle stays in the holding hand
      else this.handlePos.copy(P[7]).add(P[8]).multiplyScalar(0.5);
      place(this.handle, _f.copy(this.handlePos).addScaledVector(right, -0.16), _g.copy(this.handlePos).addScaledVector(right, 0.16), true);
    } else {
      const e = snap.rope ? snap.rope[snap.rope.length - 1] : pts[7];
      this.handlePos.set(e[0], e[1] + 0.02, e[2]);
      this.handle.position.copy(this.handlePos); this.handle.rotation.set(Math.PI / 2, 0, 0);
    }
  }
}
const _v = Array.from({ length: 13 }, () => new THREE.Vector3());
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3(), _f = new THREE.Vector3(), _g = new THREE.Vector3(), _h = new THREE.Vector3(), _i = new THREE.Vector3();
const _j = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _Y = new THREE.Vector3(0, 1, 0);
function place(mesh, a, b, raw) {
  const d = _h.copy(b).sub(a); const len = d.length();
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  if (len > 1e-5) mesh.quaternion.setFromUnitVectors(_Y, d.multiplyScalar(1 / len));
  if (!raw && mesh.geometry.parameters?.length) { const L0 = mesh.geometry.parameters.length + 2 * mesh.geometry.parameters.radius; mesh.scale.set(1, Math.max(0.3, len / L0 * 1.12), 1); }
}

// ---------------------------------------------------------------- rope (camera-facing ribbon)
class Rope {
  constructor() {
    this.N = 24;
    this.pos = new Float32Array((this.N + 1) * 2 * 3);
    const idx = []; for (let i = 0; i < this.N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geo = new THREE.BufferGeometry(); this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ color: 0xd6d9d2, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.sag = 0;
  }
  // draw the simulated rope (points come from the physics) as a camera-facing ribbon
  update(pts, cam) {
    const N = pts.length - 1;
    if (N !== this.N) return;
    const p = new THREE.Vector3(), side = new THREE.Vector3(), dir = new THREE.Vector3(), toCam = new THREE.Vector3();
    for (let i = 0; i <= N; i++) {
      p.set(...pts[i]);
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N, i + 1)];
      dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      toCam.subVectors(cam, p); const dist = toCam.length();
      side.crossVectors(dir, toCam).normalize().multiplyScalar(Math.max(0.006, dist * 0.0011));
      this.pos.set([p.x - side.x, p.y - side.y, p.z - side.z, p.x + side.x, p.y + side.y, p.z + side.z], i * 6);
    }
    this.geo.attributes.position.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- particles (spray)
const sprayVS = `
attribute float aSize; attribute float aLife; attribute float aSeed; attribute float aKind;
varying float vLife; varying float vSeed; varying float vKind;
uniform float uScale;
void main(){ vLife = aLife; vSeed = aSeed; vKind = aKind; vec4 mv = modelViewMatrix * vec4(position,1.0);
  gl_PointSize = aSize * uScale / max(0.2, -mv.z); gl_Position = projectionMatrix * mv; }`;
const sprayFS = `
varying float vLife; varying float vSeed; varying float vKind; uniform vec3 uCol;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard;
  float life = clamp(vLife, 0.0, 1.0);
  if (vKind > 1.5) { // mist: big soft billowing puff, fades as it spreads
    vec2 q = gl_PointCoord * 3.0 + vSeed * 17.0; float cl = n(q) * 0.6 + n(q * 2.3) * 0.4;
    float a = smoothstep(0.5, 0.0, d) * smoothstep(0.25, 0.75, cl + 0.25 - d) * life * life * 0.13;
    gl_FragColor = vec4(uCol * (0.82 + 0.3 * (0.5 - c.y)), a); return; }
  // droplet sheet: dense core with ragged edge, lit from above
  float edge = 0.5 - 0.18 * n(gl_PointCoord * 6.0 + vSeed * 31.0);
  float a = smoothstep(edge, edge * 0.35, d) * life * (0.6 + 0.3 * vSeed);
  gl_FragColor = vec4(uCol * (0.78 + 0.35 * (0.5 - c.y) + 0.15 * (1.0 - d)), a); }`;
class Spray {
  constructor(n = 4000) {
    this.n = n; this.i = 0;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3);
    this.life = new Float32Array(n); this.max = new Float32Array(n); this.size = new Float32Array(n); this.seed = new Float32Array(n);
    this.kind = new Uint8Array(n);
    for (let i = 0; i < n; i++) { this.seed[i] = Math.random(); this.p[i * 3 + 1] = -999; }
    const g = this.geo = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));
    this.kindF = new Float32Array(n); g.setAttribute('aKind', new THREE.BufferAttribute(this.kindF, 1));
    this.mat = new THREE.ShaderMaterial({ vertexShader: sprayVS, fragmentShader: sprayFS, transparent: true, depthWrite: false,
      uniforms: { uScale: { value: 300 }, uCol: { value: new THREE.Color(0.92, 0.96, 1.0) } } });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false;
  }
  emit(x, y, z, vx, vy, vz, size, life, kind = 0) {
    const i = this.i; this.i = (this.i + 1) % this.n;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = 1; this.max[i] = life; this.size[i] = size; this.kind[i] = kind; this.kindF[i] = kind;
  }
  burst(x, z, strength, dirx = 0, dirz = 0) {
    const n = Math.min(700, 60 + strength * 40);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.283, r = Math.random();
      const up = (2 + Math.random() * 5) * (0.4 + strength * 0.07);
      const out = (0.5 + r * 3) * (0.4 + strength * 0.05);
      this.emit(x + Math.cos(a) * r * 0.6, 0.05, z + Math.sin(a) * r * 0.6, Math.cos(a) * out + dirx * 0.35, up, Math.sin(a) * out + dirz * 0.35, 0.05 + Math.random() * 0.12, 0.6 + Math.random() * 1.0);
    }
  }
  update(dt, underwater) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      const k = this.kind[i];
      this.life[i] -= dt / this.max[i];
      const j = i * 3;
      if (k === 1) { // bubble
        this.v[j + 1] += 3 * dt; this.v[j] *= 0.98; this.v[j + 2] *= 0.98;
        if (this.p[j + 1] > -0.02) this.life[i] = 0;
      } else {
        const mist = k === 2, drag = Math.exp(-dt * (mist ? 2.8 : 1.4)); // mist hangs in the air and spreads, droplets fly and fall
        this.v[j + 1] -= (mist ? 2.5 : 9.81) * dt; this.v[j] *= drag; this.v[j + 2] *= drag; if (mist) this.v[j + 1] *= drag;
        this.size[i] *= 1 + dt * (mist ? 1.1 : 0.15);
        if (this.p[j + 1] < 0 && this.v[j + 1] < 0) this.life[i] = Math.min(this.life[i], 0.05);
      }
      this.p[j] += this.v[j] * dt; this.p[j + 1] += this.v[j + 1] * dt; this.p[j + 2] += this.v[j + 2] * dt;
      if (this.life[i] <= 0) this.p[j + 1] = -999;
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.aLife.needsUpdate = true; this.geo.attributes.aSize.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- lens: GoPro barrel distortion + droplets + underwater
const postVS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const postFS = `
uniform sampler2D tScene; uniform sampler2D tDrops; uniform float uK, uAspect, uUnder, uTime, uFlash, uVig, uCA, uDropsOn;
varying vec2 vUv;
void main(){
  vec2 c = vUv - 0.5; c.x *= uAspect;
  float r2 = dot(c,c);
  float f = 1.0 + uK*r2 + uK*0.35*r2*r2;
  vec2 cc = c / (1.0 + uK*0.38); // keep edges filled (crop)
  cc *= f; cc.x /= uAspect; vec2 uv = cc + 0.5;
  vec4 dr = texture2D(tDrops, vUv);
  vec2 off = (dr.rg - 0.5) * 0.09 * dr.b * uDropsOn;
  uv += off;
  float ca = uCA * r2;
  vec3 col;
  col.r = texture2D(tScene, uv + (uv-0.5)*ca).r;
  col.g = texture2D(tScene, uv).g;
  col.b = texture2D(tScene, uv - (uv-0.5)*ca).b;
  col *= 1.0 + dr.b*uDropsOn*0.15;
  if (uUnder > 0.0) {
    float caust = pow(abs(sin(uv.x*40.0+uTime*2.0)*sin(uv.y*33.0-uTime*1.7)), 6.0);
    col = mix(col, vec3(0.05,0.32,0.38)*(0.7+0.6*(1.0-uv.y)) + caust*0.08, 0.55*uUnder);
  }
  float vig = smoothstep(0.95, 0.25, length(vUv-0.5)*1.25);
  col *= mix(1.0, vig, uVig);
  col += uFlash;
  gl_FragColor = vec4(col, 1.0);
}`;
class Lens {
  constructor(renderer) {
    this.r = renderer;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { samples: 4, type: THREE.HalfFloatType });
    this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.dropCanvas = document.createElement('canvas'); this.dropCanvas.width = 256; this.dropCanvas.height = 144;
    this.dctx = this.dropCanvas.getContext('2d');
    this.dropTex = new THREE.CanvasTexture(this.dropCanvas);
    this.drops = [];
    this.sprite = this.makeDropSprite();
    this.mat = new THREE.ShaderMaterial({ vertexShader: postVS, fragmentShader: postFS, depthTest: false, depthWrite: false,
      uniforms: { tScene: { value: this.rt.texture }, tDrops: { value: this.dropTex }, uK: { value: 0.3 }, uAspect: { value: 1.7 }, uUnder: { value: 0 }, uTime: { value: 0 }, uFlash: { value: 0 }, uVig: { value: 0.6 }, uCA: { value: 0.004 }, uDropsOn: { value: 1 } } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.dirty = true;
    this.clearDrops();
  }
  makeDropSprite() {
    const s = 64, c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d'); const im = g.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = (x - s / 2) / (s / 2), dy = (y - s / 2) / (s / 2), d = Math.hypot(dx, dy); const i = (y * s + x) * 4;
      if (d < 1) { const h = Math.sqrt(1 - d * d); im.data[i] = 128 + dx * 127 * (1 - h * 0.3); im.data[i + 1] = 128 + dy * 127 * (1 - h * 0.3); im.data[i + 2] = 255 * Math.min(1, (1 - d) * 3); im.data[i + 3] = 255 * Math.min(1, (1 - d) * 4); }
    }
    g.putImageData(im, 0, 0); return c;
  }
  clearDrops() { this.drops.length = 0; this.dirty = true; }
  addDrops(n, big = 1) {
    for (let i = 0; i < n; i++) this.drops.push({ x: Math.random(), y: Math.random() * 0.85 + 0.1, r: (0.006 + Math.random() * 0.03) * big, life: 2 + Math.random() * 4, vy: Math.random() * 0.02 });
    if (this.drops.length > 90) this.drops.splice(0, this.drops.length - 90);
    this.dirty = true;
  }
  update(dt) {
    if (this.drops.length) {
      for (const d of this.drops) { d.life -= dt; d.y -= d.vy * dt * (d.r > 0.02 ? 3 : 1); }
      this.drops = this.drops.filter(d => d.life > 0); this.dirty = true;
    }
    if (!this.dirty) return;
    const g = this.dctx, W = 256, H = 144;
    g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgb(128,128,0)'; g.fillRect(0, 0, W, H);
    for (const d of this.drops) { const a = Math.min(1, d.life); g.globalAlpha = a; const r = d.r * W; g.drawImage(this.sprite, d.x * W - r, (1 - d.y) * H - r, r * 2, r * 2); }
    g.globalAlpha = 1; this.dropTex.needsUpdate = true; this.dirty = false;
  }
  setSize(w, h, pr) { this.rt.setSize(Math.round(w * pr), Math.round(h * pr)); this.mat.uniforms.uAspect.value = w / h; }
  render(scene, camera) {
    this.r.setRenderTarget(this.rt); this.r.render(scene, camera);
    this.r.setRenderTarget(null); this.r.render(this.scene, this.cam);
  }
}


// ---------------------------------------------------------------- the world
// Scenery repeats every SET metres along the lake so Endless can run forever:
// the whole venue snaps forward by whole sets when the camera passes a set.
// photo-real trees: cut-outs in models/trees.webp (3 tiles of 768x1024, bottom-aligned), drawn on two crossed cards
const TREE_TILES = [{ w: 0.9245, h: 0.999 }, { w: 1.0, h: 0.7939 }, { w: 0.8542, h: 0.999 }];
let _treeTex = null, _treeMat = null, _treeDepth = null, _treeTypes = null;
const treeTex = () => _treeTex || (_treeTex = (() => { const t = new THREE.TextureLoader().load('models/trees.webp'); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; })());
const treeMat = () => _treeMat || (_treeMat = new THREE.MeshLambertMaterial({ map: treeTex(), alphaTest: 0.45, side: THREE.DoubleSide, color: 0xffffff, emissive: 0x7a7a7a, emissiveMap: treeTex() })); // the photo already has its own shading: keep it, add sun on top);
const treeDepthMat = () => _treeDepth || (_treeDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: treeTex(), alphaTest: 0.45 }));
function treeTypes() {
  if (_treeTypes) return _treeTypes;
  return (_treeTypes = TREE_TILES.map((tl, i) => {
    const asp = (tl.w * 768) / (tl.h * 1024), u0 = (i + (1 - tl.w) / 2) / 3, u1 = (i + (1 + tl.w) / 2) / 3, v1 = tl.h, pos = [], uv = [], nor = [], idx = [];
    for (const a of [0, Math.PI / 2]) { // two cards at right angles so the tree has volume from every side
      const cx = Math.cos(a) * asp / 2, cz = Math.sin(a) * asp / 2, b = pos.length / 3;
      pos.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz); uv.push(u0, 0, u1, 0, u1, v1, u0, v1);
      for (let k = 0; k < 4; k++) nor.push(0, 1, 0); // lit like a canopy (from above), not like a flat board
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
    return { geo: g, hs: i === 1 ? 0.85 : 1 };
  }));
}
// Poti Lake footbridge: two white portal towers on the banks, sagging main cables with hangers, a light deck with railings
function buildBridge() {
  const G = new THREE.Group(), W = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.45, metalness: 0.25 });
  const zA = LAKE.zMin - 5, zB = LAKE.zMax + 5, zm = (zA + zB) / 2, half = (zB - zA) / 2, deckY = 7.5, topY = 26, mid = deckY + 2, hw = 1.9;
  const add = (geo, x, y, z) => { const m = new THREE.Mesh(geo, W); m.position.set(x, y, z); m.castShadow = true; G.add(m); return m; };
  add(new THREE.BoxGeometry(3.2, 0.45, zB - zA + 60), 0, deckY, zm);                       // deck, running onto both banks
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.08, 0.08, zB - zA + 60), sx * 1.55, deckY + 1.1, zm); // handrails
  const bal = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 1.1, 0.05), W, 2 * Math.ceil((zB - zA + 60) / 1.5)); let bi = 0; const M = new THREE.Matrix4();
  for (let z = zA - 30; z <= zB + 30; z += 1.5) for (const sx of [-1, 1]) { M.makeTranslation(sx * 1.55, deckY + 0.55, z); bal.setMatrixAt(bi++, M); }
  bal.count = bi; G.add(bal);
  for (const zt of [zA, zB]) {                                                               // portal towers
    for (const sx of [-1, 1]) add(new THREE.CylinderGeometry(0.42, 0.6, topY, 16), sx * hw, topY / 2, zt);
    add(new THREE.BoxGeometry(hw * 2 + 0.6, 0.55, 0.55), 0, topY - 0.3, zt); add(new THREE.BoxGeometry(hw * 2 + 0.4, 0.4, 0.45), 0, deckY - 0.6, zt);
  }
  const tube = (pts, r) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 3), r, 8, false), 0, 0, 0);
  const cableY = z => mid + (topY - mid) * ((z - zm) / half) ** 2;                           // parabolic sag between the towers
  for (const sx of [-1, 1]) {
    const pts = []; for (let i = 0; i <= 40; i++) { const z = zA + (zB - zA) * i / 40; pts.push(new THREE.Vector3(sx * hw, cableY(z), z)); } tube(pts, 0.13);
    for (const [zt, dir] of [[zA, -1], [zB, 1]]) tube([new THREE.Vector3(sx * hw, topY - 0.3, zt), new THREE.Vector3(sx * (hw + 1), 0.6, zt + dir * 24)], 0.08); // backstays
    for (let z = zA + 3; z < zB - 1; z += 3) { const h = cableY(z) - deckY; add(new THREE.CylinderGeometry(0.025, 0.025, h, 4), sx * hw, deckY + h / 2, z); } // hangers
  }
  return G;
}
const SCN = RULES.SET * 2; // scenery tile length (two sets = 492 m)
function buoyMat(color, emissive = 0x000000) { return new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.02, emissive, emissiveIntensity: 0 }); }
function makeBuoy(r, mat) {
  const g = new THREE.Group();
  const b = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12), mat); b.position.y = r * 0.45; b.castShadow = true; g.add(b);
  return g;
}
class World {
  constructor(renderer, opts) {
    this.r = renderer;
    this.scene = new THREE.Scene();
    this.quality = opts.quality || 'high';
    this.env = ENVS[opts.env] || ENVS.morning;
    this.time = 0;
    const S = this.scene;
    this.sun = new THREE.DirectionalLight(this.env.sun, this.env.sunI);
    this.sun.castShadow = this.quality !== 'low';
    const sm = this.quality === 'high' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(sm, sm);
    const sc = this.sun.shadow.camera; sc.left = -30; sc.right = 30; sc.top = 30; sc.bottom = -30; sc.near = 1; sc.far = 400;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    S.add(this.sun); S.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(this.env.hemiS, this.env.hemiG, this.env.hemiI); S.add(this.hemi);
    S.fog = new THREE.Fog(this.env.fog, 400, 2800);
    this.sky = new Sky(); this.sky.scale.setScalar(9000); S.add(this.sky);
    this.sunDir = new THREE.Vector3();
    this.applyEnv();
    this.water = makeWater(this.env); S.add(this.water);
    this.venue = new THREE.Group(); S.add(this.venue);
    for (let k = -1; k <= 1; k++) { const tile = this.buildVenueTile(k); tile.position.x = k * SCN; this.venue.add(tile); }
    this.buildFar();
    this.course = this.buildCourse(); S.add(this.course.group);
    const br = buildBridge(); br.position.x = RULES.EXIT + 170; this.course.group.add(br); // Poti's white suspension footbridge, far ahead down the lake
    this.prevCourse = this.buildCourse(); S.add(this.prevCourse.group); // the set just skied, in Endless
    for (const g of [...this.prevCourse.entry, ...this.prevCourse.exit]) g.visible = false;
    this.prevCourse.ringM.forEach(m => m.opacity = 0.6); this.prevCourse.turnM.forEach(m => m.emissiveIntensity = 0.3);
    this.boat = buildBoat(); S.add(this.boat);
    this.skier = new SkierModel(opts.look); S.add(this.skier.g);
    loadRider().then(sc => this.skier.attachRider(sc)).catch(e => console.warn('rider not loaded', e));
    this.rope = new Rope(); S.add(this.rope.mesh);
    this.spray = new Spray(this.quality === 'low' ? 2000 : this.quality === 'med' ? 5000 : 8000); S.add(this.spray.points);
    this.trail = []; this.ripples = []; this.ripI = 0;
    this.pylonW = new THREE.Vector3();
    this.setOffset(0);
  }
  applyEnv() {
    const e = this.env, u = this.sky.material.uniforms;
    u.turbidity.value = e.turb; u.rayleigh.value = e.ray; u.mieCoefficient.value = e.mie; u.mieDirectionalG.value = 0.72;
    const phi = THREE.MathUtils.degToRad(90 - e.elev), th = THREE.MathUtils.degToRad(e.az);
    this.sunDir.setFromSphericalCoords(1, phi, th);
    u.sunPosition.value.copy(this.sunDir);
    const pm = new THREE.PMREMGenerator(this.r);
    const tmp = new THREE.Scene(); const sk = new Sky(); sk.scale.setScalar(1000);
    sk.material.uniforms.turbidity.value = e.turb; sk.material.uniforms.rayleigh.value = e.ray; sk.material.uniforms.sunPosition.value.copy(this.sunDir); tmp.add(sk);
    this.scene.environment = pm.fromScene(tmp, 0, 1, 2000).texture; pm.dispose();
  }
  // shores, trees, crowd and the judges' tower for one 492 m stretch of lake
  buildVenueTile(k) {
    const G = new THREE.Group(), r = rnd(7); // identical tiles, so shifting by a tile is seamless
    const grass = this._grass || (this._grass = new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 0.95 }));
    const sand = this._sand || (this._sand = new THREE.MeshStandardMaterial({ color: 0x5b6640, roughness: 1 }));
    // ---- rolling meadow: fine mesh, gentle bumps, patches of darker / drier grass (vertex colours over the grass texture)
    const grassV = this._grassV || (this._grassV = new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 0.95, vertexColors: true }));
    const n2 = (x, z) => Math.sin(x * 0.021 + z * 0.013) * Math.sin(z * 0.027 - x * 0.008) + 0.5 * Math.sin(x * 0.061 + 1.3) * Math.sin(z * 0.053 + 0.7);
    const groundY = (x, z, side) => { const dz = (z - (side < 0 ? LAKE.zMin - 6 : LAKE.zMax + 6)) * side; const rise = Math.min(16, Math.max(0, dz) ** 2 * 0.00005) * (0.6 + 0.4 * Math.sin(x * 0.013)); return 0.35 + rise + Math.min(1, Math.max(0, dz) / 30) * 0.9 * n2(x, z); };
    const segX = this.quality === 'low' ? 60 : 140, segZ = this.quality === 'low' ? 40 : 90;
    for (const side of [-1, 1]) {
      const inner = side < 0 ? LAKE.zMin : LAKE.zMax, cz = inner + side * 356;
      const g = new THREE.PlaneGeometry(SCN, 700, segX, segZ); g.rotateX(-Math.PI / 2);
      const p = g.attributes.position, col = new Float32Array(p.count * 3), Cg = new THREE.Color();
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i) + cz; p.setY(i, groundY(x, z, side));
        const v = n2(x * 2.3, z * 2.3), dry = Math.max(0, Math.sin(x * 0.009 + z * 0.011) - 0.55);
        Cg.setRGB(0.8 + 0.18 * v + dry * 0.5, 0.86 + 0.14 * v + dry * 0.25, 0.75 + 0.1 * v); col.set([Cg.r, Cg.g, Cg.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
      const m = new THREE.Mesh(g, grassV); m.position.z = cz; m.receiveShadow = true; G.add(m);
      const bg = new THREE.BufferGeometry(); const zA = inner, zB = inner + side * 6;
      bg.setAttribute('position', new THREE.Float32BufferAttribute([-SCN / 2, -0.5, zA, SCN / 2, -0.5, zA, -SCN / 2, 0.36, zB, SCN / 2, 0.36, zB], 3));
      bg.setIndex(side < 0 ? [0, 1, 2, 1, 3, 2] : [0, 2, 1, 1, 2, 3]); bg.computeVertexNormals();
      const beach = new THREE.Mesh(bg, sand); beach.receiveShadow = true; G.add(beach);
    }
    // ---- forest: photo-real broadleaf trees (alder, oak, ash cut-outs) on crossed cards, dense right down to the reeds
    const q = this.quality === 'low' ? 0.35 : this.quality === 'med' ? 0.65 : 1;
    const nT = Math.round(2400 * q);
    const TT = treeTypes(), IM = TT.map(t => { const m = new THREE.InstancedMesh(t.geo, treeMat(), nT); if (this.quality === 'high') { m.castShadow = true; m.customDepthMaterial = treeDepthMat(); } return m; });
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Sv = new THREE.Vector3(), Pv = new THREE.Vector3(), C = new THREE.Color(), E = new THREE.Euler();
    const cnt = [0, 0, 0];
    for (let i = 0; i < nT; i++) {
      const side = r() < 0.5 ? -1 : 1, edge = side < 0 ? LAKE.zMin - 6 : LAKE.zMax + 6, depth = Math.pow(r(), 1.9) * 330;
      const x = (r() - 0.5) * SCN, z = edge + side * depth;
      if (side < 0 && depth < 40 && Math.abs(x - 100) < 75) continue; // spectators + tower
      if (side > 0 && depth < 26 && Math.abs(x + 40) < 70) continue;  // club: docks, boathouses, boardwalk
      if (n2(x * 0.5, z * 0.5) > 1.15 && depth > 60) continue;       // a few open glades deep in the forest
      const t = r() < 0.4 ? 0 : r() < 0.55 ? 1 : 2, H = (11 + r() * 9) * TT[t].hs * (1 + depth / 800);
      E.set((r() - 0.5) * 0.05, r() * 6.28, (r() - 0.5) * 0.05); Q.setFromEuler(E);
      Pv.set(x, groundY(x, z, side) - 0.3, z); Sv.set(H * (0.85 + r() * 0.3), H, H * (0.85 + r() * 0.3)); M.compose(Pv, Q, Sv);
      IM[t].setMatrixAt(cnt[t], M); const l = 0.78 + r() * 0.3; C.setRGB(l * (0.95 + r() * 0.08), l, l * (0.9 + r() * 0.1)); IM[t].setColorAt(cnt[t], C); cnt[t]++;
    }
    IM.forEach((m, k2) => { m.count = cnt[k2]; if (m.instanceColor) m.instanceColor.needsUpdate = true; G.add(m); });
    const leafM = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    // ---- shoreline: reeds at the water's edge, bushes and rocks along the bank
    const nReed = Math.round(6500 * q), nBush = Math.round(700 * q), nRock = Math.round(160 * q);
    const reedG = new THREE.ConeGeometry(0.06, 2.4, 4, 1); reedG.translate(0, 1.2, 0); // tall reed band along both banks, as at Poti
    const reeds = new THREE.InstancedMesh(reedG, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), nReed);
    for (let i = 0; i < nReed; i++) {
      const side = r() < 0.5 ? -1 : 1, x = (r() - 0.5) * SCN; if (side < 0 && Math.abs(x - 100) < 40) { i--; continue; }
      if (Math.sin(x * 0.05) + Math.sin(x * 0.013 + 2) < -1.5) continue; // almost continuous, a few gaps
      if (side > 0 && Math.abs(x + 40) < 70) continue; // club frontage
      const z = (side < 0 ? LAKE.zMin : LAKE.zMax) + side * (-1 + r() * 7), sc = 0.6 + r() * 0.7;
      E.set((r() - 0.5) * 0.35, r() * 6.28, (r() - 0.5) * 0.35); Q.setFromEuler(E);
      Pv.set(x, 0.1, z); Sv.set(1, sc, 1); M.compose(Pv, Q, Sv); reeds.setMatrixAt(i, M);
      C.setHSL(0.19 + r() * 0.06, 0.45, 0.26 + r() * 0.16); reeds.setColorAt(i, C);
    }
    G.add(reeds);
    const bushes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), leafM(), nBush);
    for (let i = 0; i < nBush; i++) {
      const side = r() < 0.5 ? -1 : 1, x = (r() - 0.5) * SCN, z = (side < 0 ? LAKE.zMin : LAKE.zMax) + side * (7 + Math.pow(r(), 2) * 60);
      if (side < 0 && Math.abs(x - 100) < 75 && Math.abs(z - LAKE.zMin) < 40) { M.makeScale(0, 0, 0); bushes.setMatrixAt(i, M); continue; }
      const sc = 0.6 + r() * 1.3; E.set(0, r() * 6.28, 0); Q.setFromEuler(E);
      Pv.set(x, groundY(x, z, side) + sc * 0.25, z); Sv.set(sc * (1 + r() * 0.6), sc * (0.55 + r() * 0.3), sc); M.compose(Pv, Q, Sv); bushes.setMatrixAt(i, M);
      C.setHSL(0.21 + r() * 0.09, 0.4, 0.14 + r() * 0.1); bushes.setColorAt(i, C);
    }
    G.add(bushes);
    const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.6, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), nRock);
    for (let i = 0; i < nRock; i++) {
      const side = r() < 0.5 ? -1 : 1, x = (r() - 0.5) * SCN, z = (side < 0 ? LAKE.zMin : LAKE.zMax) + side * (r() * 10);
      const sc = 0.3 + r() * 1.1; E.set(r() * 3, r() * 6.28, r() * 3); Q.setFromEuler(E);
      Pv.set(x, 0.05, z); Sv.set(sc * (1 + r()), sc * 0.6, sc); M.compose(Pv, Q, Sv); rocks.setMatrixAt(i, M);
      C.setHSL(0.1, 0.06, 0.32 + r() * 0.2); rocks.setColorAt(i, C);
    }
    G.add(rocks);
    // grandstand, crowd, judges' tower beside the middle of the course
    const zS = LAKE.zMin - 12, standM = this._standM || (this._standM = new THREE.MeshStandardMaterial({ color: 0xdfe4e8, roughness: 0.8 }));
    const tentB = this._tentM || (this._tentM = new THREE.MeshStandardMaterial({ color: 0x1f5fd1, roughness: 0.6, side: THREE.DoubleSide }));
    for (let t = 0; t < 7; t++) { const x = 70 + t * 10 + (r() - 0.5) * 3, z = zS + 3 - r() * 6; const top = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1, 4, 1, true), tentB); top.rotation.y = Math.PI / 4; top.position.set(x, 3, z); G.add(top);
      for (const [dx, dz] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 5), standM); leg.position.set(x + dx, 1.6, z + dz); G.add(leg); } }
    const crowdN = this.quality === 'low' ? 120 : 300;
    const crowd = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.22, 0.95, 3, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), crowdN);
    for (let i = 0; i < crowdN; i++) { const x = 65 + r() * 72, z = zS + 4 - Math.pow(r(), 0.7) * 10; Pv.set(x, groundY(x, z, -1) + 0.6, z); M.compose(Pv, Q.identity(), Sv.set(1, 0.9 + r() * 0.25, 1)); crowd.setMatrixAt(i, M); C.setHSL(r(), 0.35, 0.3 + r() * 0.35); crowd.setColorAt(i, C); }
    (this.crowds || (this.crowds = [])).push(crowd); G.add(crowd);
    const tower = new THREE.Mesh(new THREE.BoxGeometry(5, 7, 5), new THREE.MeshStandardMaterial({ color: 0xdfe4e8, roughness: 0.7 })); tower.position.set(RULES.BUOY_X[2] + 20, 3.5, LAKE.zMin - 4); G.add(tower);
    const win = new THREE.Mesh(new THREE.BoxGeometry(5.05, 1.4, 5.05), new THREE.MeshStandardMaterial({ color: 0x1d2a36, roughness: 0.1, metalness: 0.6 })); win.position.set(RULES.BUOY_X[2] + 20, 5.6, LAKE.zMin - 4); G.add(win);
    // ---- club on the far bank: wooden boardwalk, jetties, white-roofed sheds and a red-roofed boathouse
    const wood = this._woodM || (this._woodM = new THREE.MeshStandardMaterial({ color: 0x9a7b55, roughness: 0.9 }));
    const wall = this._wallM || (this._wallM = new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.8 }));
    const roofW = this._roofW || (this._roofW = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.5 }));
    const roofR = this._roofR || (this._roofR = new THREE.MeshStandardMaterial({ color: 0x8c2a1e, roughness: 0.7 }));
    const zC = LAKE.zMax, box = (w, h, d, m, x, y, z, ry = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.rotation.y = ry; b.castShadow = b.receiveShadow = true; G.add(b); return b; };
    box(140, 0.25, 3, wood, -40, 0.55, zC + 1.5);                                  // boardwalk along the water
    for (const x of [-95, -55, -10, 20]) box(2.2, 0.22, 9, wood, x, 0.5, zC - 3);   // jetties into the lake
    for (const [x, w, d] of [[-88, 10, 7], [-70, 8, 6], [-28, 12, 8], [8, 9, 7]]) { box(w, 3, d, wall, x, 2.2, zC + 7 + d / 2); box(w + 1, 0.35, d + 1, roofW, x, 3.9, zC + 7 + d / 2); }
    box(14, 4.2, 9, wall, -48, 2.4, zC + 12); // boathouse
    box(15, 0.4, 10.5, roofR, -48, 4.8, zC + 12);
    const tentM = this._tentM || (this._tentM = new THREE.MeshStandardMaterial({ color: 0x1f5fd1, roughness: 0.6, side: THREE.DoubleSide }));
    for (const x of [RULES.BUOY_X[2] + 8, RULES.BUOY_X[2] + 13, RULES.BUOY_X[2] + 30]) { // blue pop-up tents by the judges
      const t = new THREE.Mesh(new THREE.ConeGeometry(2.4, 0.9, 4, 1, true), tentM); t.rotation.y = Math.PI / 4; t.position.set(x, 2.95, LAKE.zMin - 3); G.add(t);
      for (const [dx, dz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 5), wall); leg.position.set(x + dx, 1.25, LAKE.zMin - 3 + dz); G.add(leg); }
    }
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(40, 2.2), new THREE.MeshBasicMaterial({ map: this._banTex || (this._banTex = bannerTexture('WATERSKI SLALOM  •  POTI LAKE CLUB', '#0b2a4a', '#ffffff')), fog: true }));
    ban.position.set(100, 1.4, zS + 7); G.add(ban); // fence banner along the bank
    return G;
  }
  buildFar() {
    const S = this.scene, r = rnd(11);
    const hillM = new THREE.MeshStandardMaterial({ color: 0x41573a, roughness: 1, flatShading: true });
    this.far = new THREE.Group(); S.add(this.far);
    for (let i = 0; i < 26; i++) {
      const a = i / 26 * Math.PI * 2, d = 1900 + r() * 600, h = 18 + r() * 35;
      const hm = new THREE.Mesh(new THREE.ConeGeometry(260 + r() * 300, h, 6), hillM);
      hm.position.set(Math.cos(a) * d, h / 2 - 10, Math.sin(a) * d); hm.rotation.y = r() * 3; this.far.add(hm);
    }
    for (let i = 0; i < 18; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTexture(i), transparent: true, opacity: this.env === ENVS.overcast ? 0.9 : 0.75, depthWrite: false, fog: false }));
      const a = r() * 6.28, d = 900 + r() * 1800; sp.position.set(Math.cos(a) * d, 260 + r() * 380, Math.sin(a) * d); sp.scale.set(500 + r() * 600, 160 + r() * 140, 1); this.far.add(sp);
    }
  }
  // IWWF slalom course: 6 turn buoys, entry/exit gates, boat guide buoys, pre-gates
  buildCourse() {
    const group = new THREE.Group();
    const turnM = [0, 1, 2, 3, 4, 5].map(() => buoyMat(0xe2231a, 0x33ff66));
    const gateM = buoyMat(0xff6a00), guideM = buoyMat(0xffd200), preM = buoyMat(0x2fbf4a); // 8.16: gates red/orange, guides yellow, pre-gates green
    const turn = RULES.BUOY_X.map((x, i) => { const b = makeBuoy(0.23, turnM[i]); b.position.set(x, 0, buoySide(i) * RULES.BX); group.add(b); return b; });
    // the made/missed ring that lights up around a turn buoy
    const ringM = turn.map(() => new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0, depthWrite: false }));
    const rings = turn.map((b, i) => { const m = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.7, 32), ringM[i]); m.rotation.x = -Math.PI / 2; m.position.set(b.position.x, 0.05, b.position.z); group.add(m); return m; });
    const gates = [];
    for (const x of [0, RULES.EXIT]) for (const z of [-RULES.GATE, RULES.GATE]) { const g = makeBuoy(0.2, gateM); g.position.set(x, 0, z); group.add(g); gates.push(g); }
    // pre-gates 55 m before the entry gate
    const pre = []; for (const z of [-RULES.GATE, RULES.GATE]) { const g = makeBuoy(0.18, preM); g.position.set(-RULES.PRE, 0, z); group.add(g); pre.push(g); }
    for (const x of [...RULES.BUOY_X, 0, RULES.EXIT]) for (const z of [-RULES.GUIDE, RULES.GUIDE]) { const g = makeBuoy(0.12, guideM); g.position.set(x, 0, z); group.add(g); }
    return { group, turn, turnM, rings, ringM, gates, entry: [...gates.slice(0, 2), ...pre], exit: gates.slice(2) };
  }
  setOffset(off, endless, gateOn = true) { this.course.group.position.x = off; this.prevCourse.group.position.x = off - RULES.SET; this.prevCourse.group.visible = !!endless && !gateOn; this.course.entry.forEach(g => g.visible = gateOn); this.course.exit.forEach(g => g.visible = !endless); }
  setStatus(status) {
    for (let i = 0; i < 6; i++) {
      const st = status[i], m = this.course.turnM[i], rm = this.course.ringM[i];
      const want = st === 1 ? 0.85 : st === 2 ? 0.85 : 0;
      rm.color.setHex(st === 2 ? 0xff4a3d : 0x3ddc84);
      rm.opacity += (want - rm.opacity) * 0.15;
      m.emissive.setHex(st === 2 ? 0xff2200 : 0x22ff66); m.emissiveIntensity += ((st ? 0.45 : 0) - m.emissiveIntensity) * 0.15;
    }
  }
  setLook(look) { this.skier.apply(look); if (look.boat) this.paintBoat(look.boat); }
  paintBoat(id) { const c = BOATS[id] || BOATS.classic; this.boat.traverse(o => { if (o.userData.paint === 'hull') o.material.color.setHex(c[0]); if (o.userData.paint === 'stripe') o.material.color.setHex(c[1]); }); }
  reset() {
    for (const r of this.water.material.uniforms.uRipple.value) r.set(0, 0, -99, 0);
    for (const t of this.water.material.uniforms.uTrail.value) t.set(0, 0, 0, 0);
    this.trail.length = 0;
    const sp = this.spray; sp.life.fill(0); for (let i = 0; i < sp.n; i++) sp.p[i * 3 + 1] = -999; sp.geo.attributes.position.needsUpdate = true;
    this._under = false; this.scene.fog = new THREE.Fog(this.env.fog, 400, 2800);
    this.skier.handleFree = null; this.cheer = 0;
    for (const b of this.course.turn) { b.position.y = 0; b.rotation.set(0, 0, 0); b.userData.hit = 0; }
  }
  addRipple(x, z, s) { const r = this.water.material.uniforms.uRipple.value[this.ripI]; r.set(x, z, this.time, clamp(s / 10, 0.2, 1.6)); this.ripI = (this.ripI + 1) % 10; }
  update(snap, dt, cam) {
    this.time += dt;
    const u = this.water.material.uniforms;
    u.uTime.value = this.time; u.uBoatX.value = snap.boatX;
    u.uSunDir.value.copy(this.sunDir);
    // the lake plane and the scenery follow the action along the course
    this.water.position.x = Math.round(cam.position.x / 50) * 50;
    this.venue.position.x = Math.round(cam.position.x / SCN) * SCN;
    this.far.position.x = cam.position.x;
    this.setOffset(snap.off, snap.endless, snap.gateOn);
    this.setStatus(snap.status);
    // buoys bob; a ski that runs over one pushes it under
    for (let i = 0; i < 6; i++) {
      const b = this.course.turn[i], wx = b.position.x + snap.off, wz = b.position.z;
      const near = Math.hypot(snap.x - wx, snap.z - wz) < 0.6 && snap.y < 0.3 && snap.skiOn;
      if (near && !b.userData.hit) { b.userData.hit = 1; this.addRipple(wx, wz, 2); this.spray.burst(wx, wz, 2); }
      b.userData.hit = Math.max(0, (b.userData.hit || 0) - dt * 0.8);
      b.position.y = Math.sin(this.time * 2 + i) * 0.02 - (b.userData.hit || 0) * 0.35;
      b.rotation.z = Math.sin(this.time * 1.3 + i) * 0.08;
    }
    // boat
    this.boat.position.set(snap.boatX, 0.02 + Math.sin(this.time * 2.2) * 0.02, 0);
    this.boat.rotation.z = 0.04 + Math.sin(this.time * 1.7) * 0.006; this.boat.rotation.x = Math.sin(this.time * 1.3) * 0.006;
    this.boat.updateMatrixWorld();
    this.pylonW.copy(this.boat.userData.pylon).applyMatrix4(this.boat.matrixWorld);
    // skier + rope
    this.skier.update(snap.pts, snap, this.pylonW, dt);
    if (snap.rope) this.rope.update(snap.rope, cam.position);
    // spray trail on the water
    const onWater = (snap.phase === 'ski' || snap.phase === 'cooldown') && snap.y < 0.1;
    this._trailT = (this._trailT || 0) + dt;
    if (this._trailT > 0.05) {
      this._trailT = 0;
      for (const t of this.trail) t.age += 0.05;
      if (onWater) this.trail.unshift({ x: snap.x - 0.5 * Math.cos(snap.yaw), z: snap.z - 0.5 * Math.sin(snap.yaw), age: 0, s: clamp(snap.speed / (22 * snap.K), 0.3, 1.2) });
      if (this.trail.length > 48) this.trail.length = 48;
      const tu = u.uTrail.value;
      for (let i = 0; i < 48; i++) { const t = this.trail[i]; if (t) tu[i].set(t.x, t.z, t.age, t.s); else tu[i].set(0, 0, 0, 0); }
    }
    // rooster tail: in a hard cut the ski edge throws a curved sheet of water sideways and up (3–4 m high), with mist behind it
    if (onWater && snap.speed > 6) {
      const lean = Math.abs(snap.roll), cut = clamp((lean - 0.3) / 0.8, 0, 1), sp = snap.speed / snap.K, q = this.quality === 'low' ? 0.5 : this.quality === 'med' ? 0.8 : 1;
      const cy = Math.cos(snap.yaw), sy = Math.sin(snap.yaw), side = -(Math.sign(snap.roll) || 1);
      const n = Math.floor((2 + lean * 4 + cut * 40) * q);
      for (let k = 0; k < n; k++) {
        const t = Math.random(), back = -0.3 - t * 0.6;              // along the rear half of the ski
        const sheet = Math.random(), up = (0.6 + sheet * (1.5 + cut * 8.5)) * (0.7 + 0.3 * Math.min(1, sp / 15)), out = (0.8 + (1 - sheet) * 2 + cut * 5) * (0.6 + Math.random() * 0.6);
        this.spray.emit(snap.x + cy * back + sy * side * 0.14, 0.04, snap.z + sy * back - cy * side * 0.14,
          sp * 0.18 * cy - sy * side * out, up, sp * 0.18 * sy + cy * side * out,
          0.04 + Math.random() * (0.05 + cut * 0.08), 0.45 + Math.random() * (0.4 + cut * 0.5), 0);
      }
      if (cut > 0.15 && Math.random() < 0.5 + cut * 0.5) for (let k = 0; k < Math.ceil(cut * 3 * q); k++) // mist cloud
        this.spray.emit(snap.x - cy * 0.6 + sy * side * (0.5 + Math.random()), 0.6 + Math.random() * cut * 1.6, snap.z - sy * 0.6 - cy * side * (0.5 + Math.random()),
          sp * 0.1 * cy - sy * side * (1 + cut * 3), 0.6 + Math.random() * cut * 2.5, sp * 0.1 * sy + cy * side * (1 + cut * 3), 0.35 + Math.random() * 0.45, 0.9 + Math.random() * 0.9, 2);
    }
    if (Math.random() < 0.8) for (const s of [-1, 1]) this.spray.emit(snap.boatX - 3.3, 0.1, s * (0.9 + Math.random() * 0.4), 6 + Math.random() * 3, 0.6 + Math.random() * 1.2, s * (0.6 + Math.random()), 0.15 + Math.random() * 0.2, 0.8);
    this.spray.update(dt, cam.position.y < 0);
    this.spray.mat.uniforms.uScale.value = this.r.domElement.height * 0.5;
    const tgt = _f.set(snap.x, 0, snap.z);
    this.sun.target.position.copy(tgt); this.sun.position.copy(tgt).addScaledVector(this.sunDir, 150);
    if (this.cheer) { for (const c of this.crowds) c.position.y = Math.abs(Math.sin(this.time * 9)) * 0.08 * this.cheer; this.cheer = Math.max(0, this.cheer - dt * 0.3); }
    const under = cam.position.y < -0.02;
    if (under !== this._under) { this._under = under; this.scene.fog = under ? new THREE.Fog(0x0d4450, 0.5, 18) : new THREE.Fog(this.env.fog, 400, 2800); }
  }
}

// ============================================================================
// GAME – loop, cameras, input, modes, HUD, replays, progression
// ============================================================================
const $ = s => document.querySelector(s);
const fmt = (d, n = 1) => (d == null ? '–' : (+d).toFixed(n));
const num = n => Math.round(n).toLocaleString('en-US');
const APP = window.AndroidApp || null; // set by the Android wrapper; absent in a browser

// ---------------------------------------------------------------- save
const SAVE_KEY = 'buoyline.save.v1';
const CAMS = [['chase', 'Chase'], ['drone', 'Drone'], ['helmet', 'Skier POV']];
const DEFAULT_SAVE = {
  v: 1, best: 0, coins: 0, runs: 0, buoysTotal: 0, cleanPasses: 0, bestPass: 0, bestEndless: 0, crashes: {}, history: [], ach: {},
  own: {}, equip: { rider: 'pro', suit: 'ocean', skis: 'carbon', helmet: 'white', boat: 'classic' },
  custom: { kmh: 40, L: 18.25, fixed: false },
  settings: { fov: 100, lens: 0.45, camDist: 1, sens: 0.5, cam: 'chase', motion: true, quality: 'high', hud: 'full', invert: false, difficulty: 'standard', controls: 'stick', music: 0.7, sfx: 1, vib: true, muted: true, tut: false },
};
let SAVE;
function deepMerge(a, b) { for (const k in b) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') deepMerge(a[k], b[k]); else a[k] = b[k]; } return a; }
function loadSave() {
  let raw = null; try { raw = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) {}
  SAVE = deepMerge(structuredClone(DEFAULT_SAVE), raw || {});
  if (!raw && matchMedia('(pointer: coarse)').matches) SAVE.settings.quality = 'med';
  if (!CAMS.some(c => c[0] === SAVE.settings.cam)) SAVE.settings.cam = 'chase';
  for (const cat in ITEMS) if (!ITEMS[cat][SAVE.equip[cat]]) SAVE.equip[cat] = Object.keys(ITEMS[cat])[0];
  if ((SAVE.v || 1) < 2) { SAVE.best = 0; SAVE.history = []; SAVE.bestPass = 0; SAVE.v = 2; } // scores are IWWF buoy counts since v2
  if (!DIFFICULTY[SAVE.settings.difficulty]) SAVE.settings.difficulty = 'standard';
}
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(SAVE)); } catch (e) {} }
function vib(ms) { if (!SAVE.settings.vib) return; try { if (APP && APP.vibrate) APP.vibrate(ms); else if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

// ---------------------------------------------------------------- equipment (looks only – bought with coins)
const ITEMS = {
  skis: { carbon: { n: 'Carbon', cost: 0 }, sunset: { n: 'Sunset Fade', cost: 0 }, wave: { n: 'Wave Rider', cost: 120 }, tiger: { n: 'Neon Tiger', cost: 200 }, drip: { n: 'Slime Drip', cost: 300 }, galaxy: { n: 'Galaxy', cost: 450 }, gold: { n: 'Gold Pro', ach: 'endless' } },
  suit: { ocean: { n: 'Ocean', cost: 0 }, graphite: { n: 'Street', cost: 0 }, sunset: { n: 'Miami Sunset', cost: 150 }, camo: { n: 'Neon Camo', cost: 250 }, zebra: { n: 'Purple Zebra', cost: 300 }, flames: { n: 'Hot Flames', cost: 400 }, galaxy: { n: 'Galaxy', cost: 500 }, holo: { n: 'Hologram', ach: 'super' } },
  helmet: { white: { n: 'White', cost: 0 }, black: { n: 'Matte Black', cost: 0 }, checker: { n: 'Race Checker', cost: 120 }, candy: { n: 'Candy Pearl', cost: 200 }, neon: { n: 'Neon Glow', cost: 350 }, chrome: { n: 'Holo Chrome', ach: 'super' } },
  rider: { pro: { n: 'Pro Rider 3D', cost: 0 }, classic: { n: 'Classic', cost: 0 } },
  boat: { classic: { n: 'Classic', cost: 0 }, racer: { n: 'Racer', cost: 300 }, sky: { n: 'Sky', cost: 250 }, camo: { n: 'Camo', cost: 450 }, golden: { n: 'Golden', cost: 800 }, stealth: { n: 'Stealth', ach: 'endless' } },
};
const ACH = { first: 'Make your first buoy', clean: 'Run a clean pass', shortline: 'Clean pass on the 10.75 m rope', super: 'Clean pass at 10.25 m (39½ off)', endless: 'Run the whole ladder to 9.5 m', b100: '100 buoys in total' };
const owns = (cat, id) => { const it = ITEMS[cat][id]; return SAVE.dev || it.cost === 0 || SAVE.own[cat + ':' + id] || (it.ach && SAVE.ach[it.ach]); };
const lookFromSave = () => ({ ...SAVE.equip, skin: 1 });

// ---------------------------------------------------------------- renderer + world
let renderer, world, lens, camera;
let sim = null, run = null, pilot = null;
let state = 'menu';            // menu | play | between | over | result | replay | paused | countdown
let recording = [], recEvents = [];
let replay = null, lastT = 0, acc = 0, simSpeed = 1;
const camState = { blend: 1, fromPos: new THREE.Vector3(), fromQuat: new THREE.Quaternion(), fromFov: 100, fromK: 0, fwd: new THREE.Vector3(1, 0, 0), quat: new THREE.Quaternion(), pos: new THREE.Vector3(), under: false, mode: null };

function initRenderer() {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.9;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  $('#stage').appendChild(renderer.domElement);
  camera = new THREE.PerspectiveCamera(SAVE.settings.fov, 1, 0.04, 12000);
  lens = new Lens(renderer);
  onResize(); window.addEventListener('resize', onResize);
}
function pixelRatio() { const q = SAVE.settings.quality; return Math.min(window.devicePixelRatio || 1, q === 'high' ? 1.75 : q === 'med' ? 1.25 : 0.85); }
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(1); renderer.setSize(w, h);
  lens.setSize(w, h, pixelRatio());
  camera.aspect = w / h; camera.updateProjectionMatrix();
  $('#rotate').style.display = (h > w && matchMedia('(pointer: coarse)').matches) ? 'flex' : 'none';
}
let worldKey = '';
function buildWorld(env) {
  const key = `${env}|${SAVE.settings.quality}`;
  if (world && worldKey === key) return;
  if (world) world.scene.traverse(o => { o.geometry?.dispose?.(); });
  world = new World(renderer, { quality: SAVE.settings.quality, env, look: lookFromSave() });
  world.paintBoat(SAVE.equip.boat);
  worldKey = key;
}

// ---------------------------------------------------------------- input
const keys = {}; const joy = { x: 0, y: 0, id: null, ox: 0, oy: 0 }; const zones = new Map();
window.addEventListener('keydown', e => {
  if (e.repeat) return;
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  audio.unlock();
  if (e.code === 'Escape' || e.code === 'KeyP') togglePause();
  if (e.code === 'KeyC' && (state === 'play' || state === 'replay' || state === 'between')) cycleCam();
  if (e.code === 'KeyH' && state === 'play') { const m = ['full', 'minimal', 'immersive']; SAVE.settings.hud = m[(m.indexOf(SAVE.settings.hud) + 1) % 3]; persist(); toast(`HUD: ${SAVE.settings.hud}`); }
  if (e.code === 'KeyR' && state === 'result') playAgain();
  if (e.code === 'KeyV' && state === 'result') startReplay();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy.id = null; joy.x = joy.y = 0; zones.clear(); if (state === 'play') togglePause(true); });
function setupTouch() {
  const pad = $('#joy'), knob = $('#knob'), zone = $('#touchzone');
  zone.addEventListener('pointerdown', e => {
    audio.unlock();
    if (SAVE.settings.controls === 'zones') { zones.set(e.pointerId, e.clientX < window.innerWidth / 2 ? -1 : 1); zone.setPointerCapture(e.pointerId); return; }
    if (joy.id != null) return;
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY;
    pad.style.left = (e.clientX - 60) + 'px'; pad.style.top = (e.clientY - 60) + 'px'; pad.classList.add('on');
    zone.setPointerCapture(e.pointerId);
  });
  zone.addEventListener('pointermove', e => {
    if (e.pointerId !== joy.id) return;
    const dx = e.clientX - joy.ox, dy = e.clientY - joy.oy, L = Math.min(55, Math.hypot(dx, dy)), a = Math.atan2(dy, dx);
    joy.x = Math.cos(a) * L / 55; joy.y = Math.sin(a) * L / 55;
    knob.style.transform = `translate(${Math.cos(a) * L}px, ${Math.sin(a) * L}px)`;
  });
  const end = e => { zones.delete(e.pointerId); if (e.pointerId !== joy.id) return; joy.id = null; joy.x = joy.y = 0; knob.style.transform = ''; pad.classList.remove('on'); };
  zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);
}
function readInput() {
  let steer = 0, pitch = 0;
  if (keys.KeyA || keys.ArrowLeft) steer -= 1; if (keys.KeyD || keys.ArrowRight) steer += 1;
  if (keys.KeyW || keys.ArrowUp) pitch += 1; if (keys.KeyS || keys.ArrowDown) pitch -= 1;
  if (joy.id != null) { steer += Math.abs(joy.x) < 0.12 ? 0 : joy.x * 1.25; pitch += -joy.y; }
  for (const v of zones.values()) steer += v;
  const gps = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const g of gps) { if (!g) continue; const ax = g.axes[0] || 0, ay = g.axes[1] || 0; if (Math.abs(ax) > 0.15) steer += ax; if (Math.abs(ay) > 0.15) pitch += -ay; }
  return { steer: clamp(steer, -1, 1), pitch: clamp(pitch, -1, 1) * (SAVE.settings.invert ? -1 : 1) };
}

// ---------------------------------------------------------------- audio: menu music + ski hiss (starts muted, like the 2D game)
const audio = {
  ac: null, master: null, hiss: null, mode: 'menu', fadeT: 0,
  get music() { return $('#music'); },
  unlock() {
    if (!this.ac) {
      try { this.ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
      const ac = this.ac; this.master = ac.createGain(); this.master.gain.value = SAVE.settings.muted ? 0 : 1; this.master.connect(ac.destination);
      const out = ac.createGain(); out.gain.value = 0; out.connect(this.master);
      const nb = ac.createBuffer(2, ac.sampleRate * 4, ac.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = nb.getChannelData(ch); let b0 = 0, b1 = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.97 * b0 + 0.03 * w; b1 = 0.6 * b1 + 0.4 * w; d[i] = b0 * 3 + b1 * 0.35; }
        const f = ac.sampleRate * 0.05; for (let i = 0; i < f; i++) { const m = i / f; d[i] *= m; d[d.length - 1 - i] *= m; } }
      const src = ac.createBufferSource(); src.buffer = nb; src.loop = true;
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
      const g = ac.createGain(); g.gain.value = 0;
      src.connect(hp); hp.connect(lp); lp.connect(g); g.connect(out); src.start();
      this.hiss = { out, g, lp }; this.set(this.mode);
    }
    if (this.ac.state !== 'running') this.ac.resume().catch(() => {});
    if (this.mode === 'menu' && this.music.paused) this.set('menu');
  },
  set(mode) {
    this.mode = mode; const M = this.music; M.muted = SAVE.settings.muted;
    clearInterval(this.fadeT);
    const to = mode === 'menu' ? SAVE.settings.music : 0;
    if (to > 0) { const p = M.play(); if (p) p.catch(() => {}); }
    this.fadeT = setInterval(() => { const v = M.volume + (to > M.volume ? 0.05 : -0.05); if (Math.abs(to - M.volume) <= 0.05) { M.volume = to; clearInterval(this.fadeT); if (to === 0) M.pause(); } else M.volume = clamp(v, 0, 1); }, 40);
    if (this.hiss) this.hiss.out.gain.setTargetAtTime(mode === 'game' ? SAVE.settings.sfx : 0, this.ac.currentTime, 0.25);
  },
  tick(snap) {
    if (!this.hiss || this.mode !== 'game' || !snap) return;
    const c = clamp(Math.abs(snap.roll) * 1.2 + snap.speed / (40 * snap.K), 0, 1), on = snap.phase === 'ski' || snap.phase === 'cooldown';
    this.hiss.g.gain.setTargetAtTime(on ? 0.06 + c * 0.3 : 0, this.ac.currentTime, 0.2);
    this.hiss.lp.frequency.setTargetAtTime(800 + c * 1500, this.ac.currentTime, 0.2);
  },
  mute(m) { SAVE.settings.muted = m; persist(); this.music.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ac.currentTime, 0.05); if (!m) this.set(this.mode); updateMuteBtn(); },
};
function updateMuteBtn() { const b = $('#muteBtn'); b.textContent = SAVE.settings.muted ? '🔇' : '🔊'; b.setAttribute('aria-label', SAVE.settings.muted ? 'Turn sound on' : 'Turn sound off'); }

// ---------------------------------------------------------------- runs and passes
// run.mode: main (ranked, the 2D game rules) | custom (own speed/rope) | practice (any pass, retry) | demo (menu background)
function levelOf(r, i) {
  if (r.mode === 'custom') return customLevel(r.custom, i);
  return mainLevel(i);
}
function newRun(mode, opts = {}) {
  run = { mode, level: opts.level || 0, start: opts.level || 0, first: true, score: 0, buoys: 0, passBuoys0: 0, snapScore: 0, snapBuoys: 0, continued: false, custom: opts.custom || null, env: opts.env || pickEnv(), watch: !!opts.watch, room: opts.room || null };
  buildWorld(run.env);
  world.setLook(lookFromSave());
  startPass();
}
const pickEnv = () => ['morning', 'midday', 'sunset', 'overcast'][Math.floor(Math.random() * 4)];
function startPass(off = 0) {
  const lv = levelOf(run, run.level);
  run.lv = lv;
  const diff = run.mode === 'demo' ? 'standard' : SAVE.settings.difficulty;
  sim = new SlalomSim({ kmh: lv.kmh, L: lv.L, endless: lv.endless, difficulty: diff, off });
  pilot = run.mode === 'demo' || run.watch ? makeAutopilot({ wobble: run.mode === 'demo' ? 0.1 : 0 }) : null;
  run.snapScore = run.score; run.snapBuoys = run.buoys; run.snapFirst = run.first; run.passDone = 0;
  recording = []; recEvents = []; replay = null; acc = 0; simSpeed = 1;
  world.reset(); lens.clearDrops(); camState.mode = null; camState.fwd.set(1, 0, 0);
  lens.mat.uniforms.uUnder.value = 0; lens.mat.uniforms.uFlash.value = 0;
  if (run.mode === 'demo') { state = 'menu'; return; }
  state = 'play'; showScreen(null); hud(true);
  audio.set('game');
  updateHudStatic();
  document.body.classList.toggle('super', !!lv.superhuman);
  banner(`PASS ${run.level + 1}`, `${lv.kmh} km/h · ${lv.L.toFixed(2)} m · ${RULES.OFF[lv.L] || ''}`);
  if (!SAVE.settings.tut && run.mode !== 'demo') { toast('Hold LEFT/RIGHT to swing out · round each red buoy on the outside · through the orange gates'); }
}
function hud(on) { $('#hud').classList.toggle('hidden', !on); $('#touch').classList.toggle('hidden', !on || !isTouch()); }
const isTouch = () => matchMedia('(pointer: coarse)').matches;

function processEvents(evts, live) {
  for (const e of evts) {
    switch (e.type) {
      case 'wake': camState.shake = 0; if (Math.random() < 0.5) lens.addDrops(1 + Math.floor(Math.random() * 3)); break;
      case 'gate': if (live && run.mode !== 'demo') hudMsg('GATE ✓', 'cyan'); break;
      case 'buoy': {
        if (!live) break;
        if (run.mode !== 'demo') { hudMsg(`BUOY ${e.n} – ¼`, 'green'); vib(15); }
        world.spray.burst(sim.s.x, sim.s.z, 3);
        break;
      }
      case 'full': if (live && run.mode !== 'demo') { hudMsg(`BUOY ${e.n} ✓`, 'green'); updateHudStatic(); vib(25); } break;
      case 'set': if (live && run.mode !== 'demo') { run.snapScore = run.score; run.snapBuoys = run.buoys; hudMsg('NEXT SET', 'cyan'); } break;
      case 'clean': if (live) onClean(); break;
      case 'fail': if (live) onFail(e); break;
      case 'crash': if (live) { lens.addDrops(14, 1.4); simSpeed = 0.35; } break;
      case 'splash': world.spray.burst(e.x, e.z, Math.min(18, e.s)); world.addRipple(e.x, e.z, e.s); if (Math.hypot(camera.position.x - e.x, camera.position.z - e.z) < 6) lens.addDrops(12, 1.6); break;
    }
  }
}
function onClean() {
  if (run.mode === 'demo') return;
  state = 'between';
  addPass(6); vib(40); world.cheer = 1;
  SAVE.cleanPasses++; give('clean'); if (run.lv.L <= 10.75 && run.lv.L > 0 && run.mode === 'main') give('shortline'); if (run.lv.L <= 10.25 && run.mode === 'main') give('super');
  if (run.mode === 'main') SAVE.bestPass = Math.max(SAVE.bestPass, run.level + 1);
  persist();
  if (run.mode === 'main' && mainLevel(run.level).last) { banner('LADDER COMPLETE', `${quarters(run.score)} buoys`); const id0 = sim; setTimeout(() => { if (sim === id0) { state = 'over'; showResult({ title: 'Ladder complete', why: 'You ran every loop down to 9.50 m.' }); } }, 1900); give('endless'); return; }
  const nx = levelOf(run, run.level + 1);
  banner('6 BUOYS – CLEAN PASS', run.mode === 'practice' ? 'Practice: same pass again' : `Next: ${nx.kmh} km/h · ${nx.L.toFixed(2)} m · ${RULES.OFF[nx.L] || ''}`);
  updateHudStatic();
  const id = sim;
  const next = () => setTimeout(() => {
    if (sim !== id) return;
    if (state === 'paused') return next(); // paused during the banner: carry on after resume
    if (state !== 'between') return;
    fade(() => { if (run.mode !== 'practice') run.level++; startPass(); });
  }, 1900);
  next();
}
function onFail(e) {
  if (run.mode === 'demo') return;
  addPass(sim.score);
  state = 'over'; vib(180); world.cheer = 0;
  if (sim.crash && sim.crash.type !== 'let_go') { SAVE.crashes[sim.crash.type] = (SAVE.crashes[sim.crash.type] || 0) + 1; }
  hudMsg(e.title.toUpperCase(), 'red');
  const id = sim;
  setTimeout(() => {
    if (sim !== id || state !== 'over') return;
    hud(false);
    if (run.mode === 'practice') return showResult(e, true);
    if (run.mode === 'main' && !run.room) return offerContinue(e);
    showResult(e);
  }, sim.crash && sim.crash.type !== 'let_go' ? 2300 : 1500);
}
// 8.11: six points for each waived pass, only if the first pass skied is perfect
function addPass(pts) {
  if (run.mode === 'demo' || run.passAdded === sim) return; run.passAdded = sim;
  run.lastPass = { pts, kmh: run.lv.kmh, L: run.lv.L };
  if (run.first && run.mode !== 'practice') { run.first = false; if (pts === 6) run.score += 6 * run.start; }
  if (run.mode !== 'practice') run.score += pts;
  run.buoys = Math.floor(run.score);
}
// one chance per run: restart this set from the entry gate (a rewarded ad in the Play Store version)
// after a miss or fall: free retry of the pass (the run is then unranked), or once per run
// watch a rewarded ad to retry and keep the run ranked. No timer – the player chooses.
function offerContinue(e) {
  state = 'result'; audio.set('menu');
  const ad = !run.continued && !run.unranked;
  panelIn('#result', `<div class="panel small"><div class="r-cat">${e.title}</div><h2>Go again?</h2>
    <p class="note">Restart this pass from the entry gate${run.snapScore ? `, keeping the ${quarters(run.snapScore)} buoys from your earlier passes` : ''}.</p>
    <div class="btns col">${ad ? '<button class="primary" id="cWatch">▶ Watch an ad – stay ranked</button>' : ''}
    <button ${ad ? '' : 'class="primary"'} id="cRetry">↻ Retry pass – free</button><small class="note">${run.unranked ? 'Practice retry – your ranked score is already saved.' : 'Free retry: your ' + quarters(run.score) + ' buoys so far are saved as your ranked score; the retry itself does not count.'}</small>
    <button id="cNo">End run</button></div></div>`);
  $('#cNo').onclick = () => showResult(e);
  $('#cRetry').onclick = () => { if (!run.unranked) { commitRun(); run.ranked = run.score; run.unranked = true; } continueRun(); }; // ranked score = first try
  if (ad) $('#cWatch').onclick = () => playAd(() => { run.continued = true; continueRun(); });
}
function playAd(done) {
  showScreen('#ad'); let n = 5; $('#adT').textContent = `Reward in ${n}`;
  const t = setInterval(() => { n--; $('#adT').textContent = n > 0 ? `Reward in ${n}` : 'Done'; if (n <= 0) { clearInterval(t); showScreen(null); done(); } }, 1000);
}
function continueRun() {
  run.score = run.snapScore; run.buoys = run.snapBuoys; run.first = run.snapFirst;
  const off = sim.off;
  startPass(off);
  state = 'countdown'; let n = 3;
  const step = () => { if (state !== 'countdown') return; banner(n > 0 ? String(n) : 'GO!', 'Restarting from the entry gate'); if (n <= 0) { state = 'play'; return; } n--; setTimeout(step, 800); };
  step();
}
function give(id) { if (!SAVE.ach[id]) { SAVE.ach[id] = Date.now(); toast(`🏅 ${ACH[id]}`); } }
function commitRun() {
  if (run.committed) return; run.committed = true;
  SAVE.runs++;
  if (run.mode !== 'main') { persist(); return; }
  if (run.unranked) { persist(); return; } // a free retry was used: nothing counts
  SAVE.coins += run.buoys; SAVE.buoysTotal += run.buoys;
  if (run.buoys) give('first');
  if (SAVE.buoysTotal >= 100) give('b100');
  if (run.lastPass && run.lastPass.L <= 10.25 && run.lastPass.pts === 6) give('super');
  run.newBest = run.score > SAVE.best; if (run.newBest) SAVE.best = run.score;
  SAVE.history.unshift({ t: Date.now(), score: run.score, pass: run.level + 1, kmh: run.lv.kmh, L: run.lv.L, buoys: sim.score, cont: run.continued, room: run.room || '', why: sim.fail?.title || '' });
  SAVE.history.length = Math.min(SAVE.history.length, 100);
  persist();
}
function showResult(e, practice) {
  commitRun();
  if (run.room) return roomSubmit(e);
  state = 'result'; audio.set('menu'); hud(false);
  const lv = run.lv, crash = sim.crash && sim.crash.type !== 'let_go' ? CRASHES[sim.crash.type] : null;
  const detail = `Last pass: <b>${quarters(sim.score)} @ ${lv.kmh} km/h / ${lv.L.toFixed(2)} m</b> (${RULES.OFF[lv.L] || ''})`;
  const tag = run.mode === 'custom' ? '<div class="r-cat">Custom game · not ranked</div>' : run.mode === 'practice' ? '<div class="r-cat">Practice · not ranked</div>' : '';
  const scoreBlock = run.mode === 'main' && run.unranked ? `<h1 class="r-dist">${quarters(run.score)} <small>buoys</small></h1><div class="r-sub">Retry run – not ranked. Your ranked score: <b>${quarters(run.ranked ?? 0)}</b> (first try)</div>` : run.mode === 'main' ? `<h1 class="r-dist">${quarters(run.score)} <small>buoys</small></h1><div class="r-sub">counted from 49 km/h / 18.25 m · ${run.newBest ? '<span class="r-pb">NEW BEST!</span>' : 'Best: ' + quarters(SAVE.best)}${run.continued ? ' · used a continue' : ''}</div><div class="chips"><span class="chip gold">+${run.buoys} coins</span><span class="chip dim">${num(SAVE.coins)} coins</span></div>` : run.mode === 'custom' ? `<h1 class="r-dist">${quarters(run.score)} <small>buoys</small></h1>` : '';
  panelIn('#result', `<div class="panel result-panel">${tag}<div class="r-cat">${crash ? 'Fall' : 'Run over'}</div><h1 class="r-crash">${e.title}</h1>
    <p class="r-why">${e.why || ''}</p>${crash ? `<p class="r-sub"><b>Fix:</b> ${crash.fix}</p>` : ''}<p class="r-sub">${detail}</p>${scoreBlock}
    <div class="btns"><button class="primary" id="rNext">${practice ? 'Try again' : 'Play again'} <kbd>R</kbd></button><button id="rReplay">Replay <kbd>V</kbd></button><button id="rMenu">Menu</button></div></div>`);
  $('#rNext').onclick = playAgain; $('#rReplay').onclick = () => startReplay(); $('#rMenu').onclick = toMenu;
}
function playAgain() {
  if (!run) return;
  if (run.mode === 'practice') { run.score = 0; startPass(); return; }
  newRun(run.mode, { custom: run.custom, env: run.env });
}

// ---------------------------------------------------------------- camera
function cycleCam() {
  if (state === 'replay' && replay) { const i = CAMS.findIndex(c => c[0] === replay.cam); replay.cam = CAMS[(i + 1) % CAMS.length][0]; const b = $('#rpCam'); if (b) b.textContent = '🎥 ' + CAMS.find(c => c[0] === replay.cam)[1]; return; }
  const i = CAMS.findIndex(c => c[0] === SAVE.settings.cam);
  SAVE.settings.cam = CAMS[(i + 1) % CAMS.length][0]; persist();
  toast(`Camera: ${CAMS.find(c => c[0] === SAVE.settings.cam)[1]}`);
}
const _V = () => new THREE.Vector3();
function cameraFromSnapshot(snap, mode, dt, fixed) {
  if (camState.mode && camState.mode !== mode) { camState.fromPos.copy(camera.position); camState.fromQuat.copy(camera.quaternion); camState.fromFov = camera.fov; camState.fromK = lens.mat.uniforms.uK.value; camState.blend = 0; }
  const st = SAVE.settings, CD = st.camDist || 1, P = snap.pts, K = snap.K || 1;
  const head = _V().set(...P[0]), chest = _V().set(...P[1]);
  const up = _V().subVectors(head, chest).normalize();
  const crashing = snap.phase === 'crash' || snap.phase === 'done';
  let fwdT = _V().set(Math.cos(snap.yaw * 0.6), 0, Math.sin(snap.yaw * 0.6));
  if (crashing) fwdT = camState.fwd.clone();
  camState.fwd.lerp(fwdT, Math.min(1, dt * 5)).normalize();
  const right = _V().crossVectors(camState.fwd, up).normalize(), fwdO = _V().crossVectors(up, right).normalize();
  let fov = st.fov, k = st.lens;
  if (mode === 'helmet') {
    // eye view: from between the skier's eyes, no action-cam lens
    const sk = world.skier, pos = sk.rig && sk.useRider ? sk.eye.clone() : head.clone().addScaledVector(up, 0.02).addScaledVector(fwdO, 0.1);
    fov = 100; k = 0; if (camera.near !== 0.04) { camera.near = 0.04; camera.updateProjectionMatrix(); } // wide like a head-mounted view; head and chest are left out of the mesh in this view
    const toBoat = Math.atan2(-snap.z, Math.max(3, snap.boatX - snap.x)), look = lerp(snap.yaw, toBoat, 0.45);
    const dirS = _V().set(Math.cos(look) * Math.cos(9 * D2R), -Math.sin(9 * D2R), Math.sin(look) * Math.cos(9 * D2R)).normalize();
    const dF = dirS.lerp(fwdO.clone().multiplyScalar(Math.cos(-0.17)).addScaledVector(up, Math.sin(-0.17)), crashing ? 1 : st.sens * 0.5).normalize();
    let uF = _V().set(0, 1, 0).lerp(up, crashing ? 1 : st.sens).normalize();
    if (!crashing) { const rgt = _V().crossVectors(dF, _Y).normalize(), lvl = _V().crossVectors(rgt, dF).normalize(), ang = Math.atan2(uF.dot(rgt), uF.dot(lvl)), lim = 6 * D2R; if (Math.abs(ang) > lim) { const c = Math.sign(ang) * lim; uF = lvl.multiplyScalar(Math.cos(c)).addScaledVector(rgt, Math.sin(c)); } }
    _m.lookAt(_V(), dF, uF); _q.setFromRotationMatrix(_m);
    const kp = camState.mode === mode && crashing ? Math.min(1, dt * 4) : 1, kq = camState.mode === mode ? Math.min(1, dt * (crashing ? 4 : 9)) : 1;
    camState.pos.lerp(pos, kp); camState.quat.slerp(_q, kq);
    camera.position.copy(camState.pos); camera.quaternion.copy(camState.quat);
    world.skier.setFirstPerson(true);
  } else {
    world.skier.setFirstPerson(false); k = 0; if (camera.near !== 0.04) { camera.near = 0.04; camera.updateProjectionMatrix(); }
    const tgt = _V().set(snap.x, Math.max(0.8, snap.y + 0.9), snap.z);
    let pos;
    const cx = snap.x - snap.off; // course coordinates
    if (mode === 'chase') { const a = snap.yaw * 0.35; pos = tgt.clone().add(_V().set(-Math.cos(a) * 8.5 * CD, 3.1 * CD, -Math.sin(a) * 8.5 * CD)); tgt.x += 6; fov = 60; }
    else if (mode === 'side') { pos = _V().set(snap.x - 3, 2.6, snap.z - 17 * CD); fov = 55; tgt.z = snap.z * 0.6; }
    else if (mode === 'drone') { pos = _V().set(snap.x - 24 * CD, 30 * CD, snap.z * 0.3 + 6 * CD); fov = 52; tgt.set(lerp(snap.x, snap.boatX, 0.35), 0, snap.z * 0.5); }
    else if (mode === 'boat') { pos = _V().set(snap.boatX - 2.6, 2.1, 0); fov = 62; tgt.y = 0.9; }
    else if (mode === 'tower') { pos = _V().set(snap.off + RULES.BUOY_X[2] + 20, 9.5, LAKE.zMin + 1.5); fov = clamp(1500 / Math.max(10, pos.distanceTo(tgt)), 16, 55); }
    else if (mode === 'end') { const ex = snap.off + (cx < RULES.EXIT + 10 ? RULES.EXIT + 26 : cx + 30); pos = _V().set(ex, 4.5, 0); fov = clamp(1800 / Math.max(10, pos.distanceTo(tgt)), 12, 60); }
    else if (mode === 'cine') { const a = performance.now() * 0.00008; pos = tgt.clone().add(_V().set(Math.cos(a) * 16 - 6, 4.5, Math.sin(a) * 16)); fov = 45; }
    else { pos = tgt.clone().add(_V().set(-8, 3, 0)); fov = 60; }
    if (pos.y < 0.3) pos.y = 0.3;
    if (camState.mode !== mode) camState.pos.copy(pos);
    camState.pos.lerp(pos, fixed ? 1 : Math.min(1, dt * 5 * Math.sqrt(K)));
    camera.position.copy(camState.pos); camera.lookAt(tgt);
  }
  camState.mode = mode;
  if (camState.blend < 1) {
    camState.blend = Math.min(1, camState.blend + dt / 0.7);
    const e = camState.blend * camState.blend * (3 - 2 * camState.blend);
    camera.position.lerpVectors(camState.fromPos, camera.position, e);
    camera.quaternion.slerpQuaternions(camState.fromQuat, camera.quaternion.clone(), e);
    fov = lerp(camState.fromFov, fov, e); k = lerp(camState.fromK, k, e);
  }
  if (window.__camHook) window.__camHook(camera, snap); // test hook (unused in the game)
  if (camera.position.y < 0.25 && !(mode === 'helmet' && crashing)) camera.position.y = 0.25;
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  lens.mat.uniforms.uK.value = k;
  const under = camera.position.y < -0.02;
  lens.mat.uniforms.uUnder.value = lerp(lens.mat.uniforms.uUnder.value, under ? 1 : 0, Math.min(1, dt * 10));
  if (camState.under && !under) lens.addDrops(40, 1.5);
  camState.under = under;
  const fp = mode === 'helmet';
  lens.mat.uniforms.uDropsOn.value = 0; // eyes, not a camera: no drops on a lens
  lens.mat.uniforms.uVig.value = 0.25;
  lens.mat.uniforms.uCA.value = 0;
}
function menuCam(snap) {
  if (snap.phase === 'crash') return 'side';
  const cx = snap.x - snap.off, c = Math.floor(performance.now() / 9000) % 4;
  if (cx < -20) return 'cine';
  return ['chase', 'drone', 'tower', 'side'][c];
}

// ---------------------------------------------------------------- main loop
function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0.016); lastT = t;
  if (!world) return;
  if (state === 'replay') stepReplay(dt);
  else if (state !== 'paused') stepLive(dt);
  lens.mat.uniforms.uTime.value = t / 1000;
  lens.update(dt);
  lens.render(world.scene, camera);
  if (state === 'play' || state === 'between' || state === 'countdown' || state === 'over') updateHud();
}
function stepLive(dt) {
  if (!sim) return;
  const frozen = state === 'countdown';
  const slow = sim.phase === 'crash' ? Math.max(0.3, sim.slowmo) : 1;
  simSpeed = lerp(simSpeed, slow, Math.min(1, dt * 3));
  // physics steps of equal length that exactly fill this frame (no 60/90/120 Hz judder)
  const total = frozen ? 0 : Math.min(dt * simSpeed, 14 / 120), steps = Math.ceil(total * 120 - 1e-6), h = steps ? total / steps : 0;
  for (let n = 0; n < steps; n++) {
    let inp = { steer: 0, pitch: 0 };
    if (pilot) inp = pilot(sim); else if (state === 'play' || state === 'between') inp = readInput();
    if (sim.phase !== 'done') sim.step(h, inp);
    if ((recording.length === 0 || sim.t - recording[recording.length - 1].t >= 1 / 60) && sim.phase !== 'done' && recording.length < 12000) recording.push(sim.snapshot());
  }
  const ev = sim.events.splice(0);
  for (const e of ev) recEvents.push(e);
  processEvents(ev, true);
  const snap = sim.snapshot(); // draw the exact current state, not the last 60 Hz recording
  world.update(snap, dt, camera);
  const mode = state === 'menu' ? menuCam(snap) : SAVE.settings.cam;
  cameraFromSnapshot(snap, mode, dt, false);
  audio.tick(snap);
  // demo loop behind the menu
  if (state === 'menu' && run && run.mode === 'demo' && (sim.phase === 'done' || sim.t > 60)) { run.level = Math.floor(Math.random() * 5); startPass(); }
}

// ---------------------------------------------------------------- replay
function startReplay() {
  if (!recording.length) return;
  const t0 = recording[0].t, t1 = recording[recording.length - 1].t;
  replay = { t: Math.max(t0, t1 - 12), t0, t1, speed: 1, cam: SAVE.settings.cam === 'helmet' ? 'chase' : SAVE.settings.cam, playing: true };
  state = 'replay'; showScreen('#replay');
  const r = $('#replay');
  r.innerHTML = `<div class="rp-bar" id="rpBar"><button id="rpPlay">❚❚</button><input id="rpSeek" type="range" min="0" max="1000" value="0"><button id="rpSpeed">1×</button><button id="rpCam">🎥 ${CAMS.find(c => c[0] === replay.cam)[1]}</button><button id="rpX" class="primary">✕</button></div>`;
  const bar = $('#rpBar'); let hideT;
  const wake = () => { bar.classList.remove('faded'); clearTimeout(hideT); hideT = setTimeout(() => bar.classList.add('faded'), 2500); };
  r.onpointerdown = wake; bar.onpointermove = wake; wake();
  $('#rpPlay').onclick = () => { replay.playing = !replay.playing; $('#rpPlay').textContent = replay.playing ? '❚❚' : '▶'; };
  $('#rpSeek').oninput = e => { replay.t = replay.t0 + (replay.t1 - replay.t0) * e.target.value / 1000; };
  const speeds = [1, 0.5, 0.25];
  $('#rpSpeed').onclick = () => { replay.speed = speeds[(speeds.indexOf(replay.speed) + 1) % 3]; $('#rpSpeed').textContent = replay.speed + '×'; };
  $('#rpCam').onclick = cycleCam; $('#rpX').onclick = endReplay;
}
function endReplay() { replay = null; state = 'result'; showScreen('#result'); }
function stepReplay(dt) {
  const R = replay; if (!R) return;
  if (R.playing) R.t += dt * R.speed;
  if (R.t > R.t1) { R.t = R.t1; R.playing = false; const pb = $('#rpPlay'); if (pb) pb.textContent = '▶'; }
  const i = binarySearch(recording, R.t), a = recording[i], b = recording[Math.min(i + 1, recording.length - 1)];
  const snap = lerpSnap(a, b, b.t > a.t ? clamp((R.t - a.t) / (b.t - a.t), 0, 1) : 0);
  world.update(snap, dt * R.speed, camera);
  cameraFromSnapshot(snap, R.cam, dt, false);
  const s = $('#rpSeek'); if (s && R.playing) s.value = ((R.t - R.t0) / Math.max(0.01, R.t1 - R.t0) * 1000) | 0;
}
function binarySearch(arr, t) { let lo = 0, hi = arr.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (arr[m].t <= t) lo = m; else hi = m - 1; } return lo; }
function lerpSnap(a, b, k) {
  if (k <= 0 || a === b) return a;
  const o = { ...a };
  for (const f of ['boatX', 'tension', 'yaw', 'pitch', 'roll', 'speed', 'x', 'y', 'z', 'stab']) o[f] = lerp(a[f], b[f], k);
  o.pts = a.pts.map((p, i) => [lerp(p[0], b.pts[i][0], k), lerp(p[1], b.pts[i][1], k), lerp(p[2], b.pts[i][2], k)]);
  if (a.rope && b.rope) o.rope = a.rope.map((p, i) => [lerp(p[0], b.rope[i][0], k), lerp(p[1], b.rope[i][1], k), lerp(p[2], b.rope[i][2], k)]);
  return o;
}

// ---------------------------------------------------------------- HUD
function updateHudStatic() {
  if (!run || !run.lv) return;
  const lv = run.lv;
  $('#hudMode').textContent = run.mode === 'main' ? `PASS ${run.level + 1} / ${RULES.LADDER.length}${run.unranked ? ' · UNRANKED' : ''}` : run.mode === 'custom' ? 'CUSTOM · NOT RANKED' : run.watch ? 'AUTOPILOT' : `PRACTICE · PASS ${run.level + 1}`;
  $('#hudSetup').textContent = `${lv.kmh} km/h · ${lv.L.toFixed(2)} m (${RULES.OFF[lv.L] || 'custom'}) · ${DIFF_NAMES[SAVE.settings.difficulty]}`;
  $('#hudRight').innerHTML = run.mode === 'practice' ? `<b>${quarters(sim ? sim.score : 0)}</b><span>this pass</span>` : `<b>${quarters(run.score + (sim && run.passAdded !== sim ? sim.score : 0))}</b><span>${run.mode === 'main' ? 'buoys · best ' + quarters(Math.max(SAVE.best, run.score)) : 'buoys'}</span>`;
}
const DIFF_NAMES = { assisted: 'Assisted', standard: 'Standard', pro: 'Pro' };
let msgTimer = 0;
function hudMsg(text, col) { const m = $('#hudMsg'); m.textContent = text; m.className = 'show ' + col; clearTimeout(msgTimer); msgTimer = setTimeout(() => m.className = '', 1300); }
function toast(text) { const t = $('#toast'); t.textContent = text; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3400); }
function banner(a, b) { const e = $('#banner'); e.innerHTML = `${a}<small>${b || ''}</small>`; e.classList.add('show'); clearTimeout(e._h); e._h = setTimeout(() => e.classList.remove('show'), 1800); }
function fade(mid) { const f = $('#fade'); f.classList.add('on'); setTimeout(() => { mid(); setTimeout(() => f.classList.remove('on'), 60); }, 260); }
function updateHud() {
  if (!sim) return;
  const s = sim.s, mode = SAVE.settings.hud;
  $('#hud').dataset.mode = mode;
  const sp = (sim.rag ? Math.hypot(...sim.rag.velocity(2, 1 / 120)) : Math.hypot(s.vx, s.vz)) * 3.6;
  $('#hudSpeed').textContent = (sp * sim.show).toFixed(0); // the boat runs 10 km/h faster than shown
  // course strip: gate · 6 buoys · gate
  const dots = $('#strip').children, st = sim.status;
  for (let i = 0; i < 6; i++) { const d = dots[i + 1]; d.className = 'b ' + (buoySide(i) > 0 ? 'r ' : 'l ') + (st[i] === 1 ? 'ok' : st[i] === 3 ? 'part' : st[i] === 2 ? 'miss' : sim.ev === i + 1 && sim.phase === 'ski' ? 'next' : ''); }
  const gateOn = sim.gateX === sim.off; dots[0].className = 'g ' + (!gateOn ? 'off' : sim.ev > 0 ? 'ok' : sim.phase === 'ski' ? 'next' : '');
  dots[7].className = 'g ' + (sim.endless ? 'off' : sim.result?.clean ? 'ok' : sim.ev === 7 ? 'next' : '');
  // next target arrow
  const arrow = $('#arrow');
  if (sim.phase === 'ski' && sim.ev >= 1 && sim.ev <= 6 && mode !== 'immersive') { const side = buoySide(sim.ev - 1); arrow.textContent = side > 0 ? 'BUOY ' + sim.ev + ' ▶' : '◀ BUOY ' + sim.ev; arrow.className = side > 0 ? 'r' : 'l'; }
  else if (sim.phase === 'ski' && (sim.ev === 0 || sim.ev === 7) && mode !== 'immersive') { arrow.textContent = sim.ev === 0 ? '▲ ENTRY GATE' : '▲ EXIT GATE'; arrow.className = 'c'; }
  else arrow.className = 'hide';
  // balance + load + stance
  const stb = sim.stability, col = stb > 0.7 ? '#3ddc84' : stb > 0.4 ? '#ffc53d' : '#ff5a4f';
  $('.stab').style.visibility = sim.phase === 'ski' || sim.phase === 'cooldown' ? '' : 'hidden';
  $('#stabFill').style.width = (stb * 100).toFixed(0) + '%'; $('#stabFill').style.background = col; $('#stabDot').style.background = col;
  const load = clamp(s.tension / (2600 * sim.K * sim.K), 0, 1);
  $('#loadFill').style.height = (load * 100) + '%'; $('#loadFill').style.background = load > 0.85 ? '#ff5a4f' : load > 0.6 ? '#ffc53d' : '#5ad1ff';
  $('#ropeT').textContent = (s.tension / 9.81 / (sim.K * sim.K)).toFixed(0); // superhuman: shown as it feels at 58 km/h
  $('#stanceMark').style.left = (50 + clamp(s.stance, -1, 1) * 50) + '%';
  $('#stanceMark').style.background = Math.abs(s.stance) > 0.65 ? '#ff5a4f' : Math.abs(s.stance) > 0.35 ? '#ffc53d' : '#fff';
  // gate guide in assisted
  const g = $('#guide');
  if (SAVE.settings.difficulty === 'assisted' && sim.phase === 'ski' && (sim.ev === 0 || sim.ev === 7)) {
    const ex = sim.eventX(sim.ev), tt = (ex - s.x) / Math.max(4, s.vx), zp = s.z + s.vz * Math.min(tt, 2);
    g.style.display = ''; g.innerHTML = `On course for the gate: <b style="color:${Math.abs(zp) < RULES.GATE ? '#3ddc84' : '#ffc53d'}">${Math.abs(zp) < 0.3 ? 'centre' : zp > 0 ? zp.toFixed(1) + ' m right' : (-zp).toFixed(1) + ' m left'}</b>`;
  } else g.style.display = 'none';
}

// ---------------------------------------------------------------- menus
function showScreen(sel) { document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden')); if (sel) $(sel).classList.remove('hidden'); }
function panelIn(sel, html) { $(sel).innerHTML = html; showScreen(sel); }
function toMenu() {
  state = 'menu'; replay = null; hud(false); document.body.classList.remove('super');
  run = { mode: 'demo', level: Math.floor(Math.random() * 4), score: 0, env: world ? worldKey.split('|')[0] : 'morning' };
  buildWorld(run.env); world.setLook(lookFromSave());
  startPass();
  audio.set('menu');
  renderMain(); showScreen('#menu');
}
function togglePause(force) {
  if (state === 'play' || state === 'between') {
    state = 'paused'; hud(false);
    panelIn('#pause', `<div class="panel small"><h2>Paused</h2><p class="note">Pass ${run.level + 1} · ${quarters(sim.score)}/6 buoys</p><div class="btns col"><button class="primary" id="pRes">Resume</button>${run.mode === 'practice' ? '<button id="pRet">Restart pass</button>' : ''}<button id="pSet">Settings</button><button id="pMenu">Quit to menu</button></div></div>`);
    $('#pRes').onclick = () => togglePause(); if ($('#pRet')) $('#pRet').onclick = () => startPass();
    $('#pSet').onclick = () => openSettings(true); $('#pMenu').onclick = () => { if (run.room) { addPass(sim.score); commitRun(); return roomSubmit({ title: 'Run stopped' }); } if (run.mode === 'main' && run.score) commitRun(); toMenu(); };
    audio.set('off');
  } else if (state === 'paused' && force !== true) { state = sim.phase === 'cooldown' ? 'between' : 'play'; showScreen(null); hud(true); lastT = performance.now(); audio.set('game'); }
}
function renderMain() {
  const S = SAVE;
  $('#menu').innerHTML = `<div class="brand"><div class="logo">BUOY<span>/</span>LINE</div><div class="tag">Waterski Slalom</div><div class="club">By Poti Lake Club</div></div>
  <div class="menu-col">
    ${[['rooms', 'Competition', 'Rooms · 1 v 1 to unlimited'], ['play', 'Play', S.best ? 'Best ' + quarters(S.best) + ' buoys' : 'IWWF slalom ladder'], ['practice', 'Practice', 'Any pass · retry'], ['custom', 'Custom game', 'Your speed & rope'], ['equip', 'Equipment', num(S.coins) + ' coins'], ['records', 'Records', ''], ['how', 'How to play', ''], ['set', 'Settings', '']].map(([id, n, s]) => `<button class="mbtn" id="m_${id}"><b>${n}</b><span>${s}</span></button>`).join('')}
  </div>
  <div class="profile"><div class="lvl">${S.bestPass ? 'P' + S.bestPass : 'NEW'}</div><div><b>Melo</b><small>${S.cleanPasses} clean passes · ${num(S.buoysTotal)} buoys</small><div class="rules-mini">IWWF Rule 8: entry gate → round all 6 buoys → exit gate. 49→58 km/h, then the rope shortens loop by loop to 9.50 m.</div></div></div>
  <div class="hint-keys">← → or A/D swing · ↑/↓ balance · C camera · H HUD · Esc pause</div>`;
  $('#m_play').onclick = () => { if (!SAVE.settings.tut) return openHow(true); openStart(); };
  $('#m_practice').onclick = openPractice; $('#m_custom').onclick = openCustom; $('#m_equip').onclick = openEquip;
  $('#m_rooms').onclick = openRooms; $('#m_records').onclick = openRecords; $('#m_how').onclick = () => openHow(false); $('#m_set').onclick = () => openSettings(false);
}
function panel(title, body, back = toMenuPanel) {
  panelIn('#panel', `<div class="panel wide"><div class="ph"><button class="back" id="pBack">‹ Back</button><h2>${title}</h2></div><div class="pb">${body}</div></div>`);
  $('#pBack').onclick = back;
}
function toMenuPanel() { renderMain(); showScreen('#menu'); }
const seg = (id, opts, val) => `<div class="seg" id="${id}">${opts.map(([v, l, dis]) => `<button data-v="${v}" class="${v == val ? 'on' : ''}" ${dis ? 'disabled title="' + dis + '"' : ''}>${l}</button>`).join('')}</div>`;
function bindSeg(id, cb) { document.querySelectorAll(`#${id} button`).forEach(b => b.onclick = () => { if (b.disabled) return; document.querySelectorAll(`#${id} button`).forEach(x => x.classList.toggle('on', x === b)); cb(b.dataset.v); }); }
function openHow(thenPlay) {
  panel('How to play', `<ol class="howto">
    <li><b>Hold left or right</b> (← →, A/D, or drag on the screen) to swing out to that side. Let go and the rope pulls you back to the middle.</li>
    <li><b>Entry gate:</b> your ski must pass inside both red gate buoys (1.25 m each side of the middle). On short ropes, swing out left first, then cut right through the gate.</li>
    <li><b>Each buoy is scored in quarters</b> (IWWF Rule 8.09): ¼ for going round it on the outside, ½ for coming back inside the buoy line, 1 for crossing the yellow boat-guide line with a tight rope before the next buoy. Riding over a buoy or passing inside it ends the pass.</li>
    <li><b>Hold into the buoy</b> to stretch out and lean – the shorter the rope, the more body you need.</li>
    <li><b>Exit gate:</b> through it = 6 and the next pass. Outside it on the right = 6 but the run ends; on the left = 5½.</li>
    <li><b>The ladder:</b> 49 → 52 → 55 → 58 km/h, then the rope shortens: 16, 14.25, 13, 12, 11.25, 10.75, 10.25, 9.75, 9.50 m. Your score is the buoys counted from the start. You may start further up the ladder – the skipped passes count 6 each if your first pass is clean.</li>
    <li><b>Balance:</b> the rope load and the wakes push you forward and back. Hold ↑/↓ (or drag up/down) to keep the white mark in the middle. On Pro you must do it yourself.</li>
  </ol><p class="note">Change the camera with 🎥 or C – try Skier POV, Boat, Judges tower and End course.</p>
  <div class="btns"><button class="primary big" id="hGo">${thenPlay ? 'Got it – play' : 'Got it'}</button></div>`);
  $('#hGo').onclick = () => { SAVE.settings.tut = true; persist(); if (thenPlay) newRun('main'); else toMenuPanel(); };
}
// ---------------------------------------------------------------- online competition rooms (turn-based, like a real tournament)
// Each skier skis one run of the ladder from the room's starting pass; the room ranks them by IWWF buoy count.
const ROOM_KEY = 'buoyline.me.v1';
function me() {
  let m = null; try { m = JSON.parse(localStorage.getItem(ROOM_KEY)); } catch (e) {}
  if (!m || !m.id) { const b = crypto.getRandomValues(new Uint8Array(24)); m = { id: crypto.randomUUID(), secret: Array.from(b, x => x.toString(16).padStart(2, '0')).join(''), name: 'Skier' + Math.floor(Math.random() * 900 + 100), rooms: [] }; }
  return m;
}
function saveMe(m) { try { localStorage.setItem(ROOM_KEY, JSON.stringify(m)); } catch (e) {} }
async function rpc(fn, args) {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Online rooms are not set up yet.');
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.message || j.hint)) || `Server error ${r.status}`);
  return j;
}
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let roomPoll = 0, roomSize = 2; // 2 = 1 v 1, 0 = ∞; any other number can be typed
function stopPoll() { clearInterval(roomPoll); roomPoll = 0; }
function openRooms() {
  stopPoll();
  const m = me(), sizes = [2];
  panel('Competition', `<div>
    <label>Your name</label><input id="rmNick" maxlength="20" value="${esc(m.name)}">
    <label>Create a competition</label><input id="rmName" maxlength="40" value="${esc(m.name)}'s slalom">
    <label>Skiers</label>${seg('rmSize', [...sizes.map(n => [n, n === 2 ? '1 v 1' : String(n)]), ['0', '∞']], roomSize)}
    <label>Or exactly <input id="rmN" type="number" min="2" max="1000" inputmode="numeric" style="width:90px"> skiers</label>
    <label>Starting pass</label><select id="rmStart">${RULES.LADDER.map((l, i) => `<option value="${i}">${l.kmh} km/h · ${l.L.toFixed(2)} m</option>`).join('')}</select>
    <p class="note">Full rooms start by themselves. With ∞ the host starts whenever they want.</p>
    <div class="btns"><button class="primary" id="rmCreate">Create</button></div>
    <label>Join with a code</label><input id="rmCode" maxlength="5" placeholder="ABCDE" style="text-transform:uppercase">
    <div class="btns"><button class="primary" id="rmJoin">Join</button></div>
    <label>My rooms</label><div id="rmMine">${m.rooms.length ? m.rooms.slice(0, 8).map(c => `<button class="chip" data-c="${esc(c)}">${esc(c)}</button>`).join(' ') : '<span class="note">None yet</span>'}</div>
    <p class="note" id="rmErr"></p></div>`);
  let start = 0;
  bindSeg('rmSize', v => { roomSize = +v; $('#rmN').value = ''; }); $('#rmStart').onchange = e => start = +e.target.value;
  const err = t => { $('#rmErr').textContent = t; };
  const nick = () => { const n = $('#rmNick').value.trim().slice(0, 20) || m.name; m.name = n; saveMe(m); return n; };
  $('#rmCreate').onclick = async () => {
    const typed = parseInt($('#rmN').value, 10), size = typed >= 2 ? Math.min(1000, typed) : (roomSize || null);
    try { const r = await rpc('slalom_create_room', { p_name: $('#rmName').value.trim() || 'Slalom', p_size: size, p_start: start, p_player: m.id, p_secret: m.secret, p_nick: nick() }); remember(r.code); showRoom(r); } catch (e) { err(e.message); }
  };
  const join = async code => { try { const r = await rpc('slalom_join_room', { p_code: code, p_player: m.id, p_secret: m.secret, p_nick: nick() }); remember(r.code); showRoom(r); } catch (e) { err(e.message); } };
  $('#rmJoin').onclick = () => join($('#rmCode').value.trim().toUpperCase());
  document.querySelectorAll('#rmMine .chip').forEach(b => b.onclick = () => join(b.dataset.c));
  if (!SUPABASE_URL) err('Online rooms are not set up yet – the server address is missing.');
}
function remember(code) { const m = me(); m.rooms = [code, ...m.rooms.filter(c => c !== code)].slice(0, 20); saveMe(m); }
function showRoom(r) {
  stopPoll();
  const m = me(), host = r.host === m.id, mine = r.players.find(p => p.player === m.id), n = r.players.length, lv = mainLevel(r.start_pass);
  const status = r.status === 'lobby' ? `Waiting for skiers · ${n}${r.size ? ' / ' + r.size : ' (unlimited)'}` : r.status === 'running' ? 'Competition running – everyone skis one run' : 'Finished';
  const rows = r.players.map((p, i) => `<tr><td>${r.status === 'lobby' ? '' : p.done ? i + 1 : '–'}</td><td>${esc(p.name)}${p.player === r.host ? ' <span class="chip dim">host</span>' : ''}${p.player === m.id ? ' <span class="chip">you</span>' : ''}</td><td><b>${p.done ? quarters(+p.score) : r.status === 'lobby' ? '' : p.started ? 'skiing…' : 'waiting'}</b></td><td class="note">${esc(p.detail || '')}</td></tr>`).join('');
  panel(`${esc(r.name)} <span class="chip gold">${esc(r.code)}</span>`, `<p class="note">${status} · start ${lv.kmh} km/h / ${lv.L.toFixed(2)} m. Share the code <b>${esc(r.code)}</b> with your friends.</p>
    <table>${rows}</table>
    <div class="btns">${r.status === 'running' && mine && !mine.done && !mine.started ? '<button class="primary big" id="rmSki">Ski your run</button>' : ''}
    ${host && r.status === 'lobby' && n >= 2 ? '<button class="primary" id="rmStartNow">Start now</button>' : ''}${host && r.status === 'running' ? '<button id="rmEnd">End competition</button>' : ''}
    <button id="rmRefresh">Refresh</button></div><p class="note" id="rmErr"></p>`, openRooms);
  const act = async (fn) => { try { showRoom(await rpc(fn, { p_code: r.code, p_player: m.id, p_secret: m.secret })); } catch (e) { $('#rmErr').textContent = e.message; } };
  if ($('#rmStartNow')) $('#rmStartNow').onclick = () => act('slalom_start_room');
  if ($('#rmEnd')) $('#rmEnd').onclick = () => act('slalom_start_room');
  if ($('#rmSki')) $('#rmSki').onclick = async () => { try { await rpc('slalom_begin', { p_code: r.code, p_player: m.id, p_secret: m.secret }); stopPoll(); newRun('main', { level: r.start_pass, room: r.code }); } catch (e) { $('#rmErr').textContent = e.message; } }; // one run each, recorded on the server
  const refresh = async () => { try { const x = await rpc('slalom_room', { p_code: r.code }); if (x && JSON.stringify(x) !== JSON.stringify(r)) showRoom(x); } catch (e) {} };
  $('#rmRefresh').onclick = refresh;
  if (r.status !== 'finished') roomPoll = setInterval(() => { if ($('#rmRefresh')) refresh(); else stopPoll(); }, 4000);
}
async function roomSubmit(e) {
  state = 'result'; audio.set('menu'); hud(false);
  const m = me(), lv = run.lv, detail = `${quarters(sim.score)} @ ${lv.kmh}/${lv.L.toFixed(2)}`;
  panelIn('#result', `<div class="panel small"><div class="r-cat">${esc(e.title)}</div><h1 class="r-dist">${quarters(run.score)} <small>buoys</small></h1><p class="note">Sending your score…</p></div>`);
  try { const r = await rpc('slalom_submit', { p_code: run.room, p_player: m.id, p_secret: m.secret, p_score: run.score, p_detail: detail }); run.room = null; showRoom(r); }
  catch (err) { panelIn('#result', `<div class="panel small"><h2>Could not send your score</h2><p class="note">${esc(err.message)}</p><div class="btns"><button class="primary" id="rsAgain">Try again</button></div></div>`); $('#rsAgain').onclick = () => roomSubmit(e); }
}
let startPass0 = 0;
function openStart() {
  panel('Starting pass', `<p class="note">IWWF Rule 8.01: you may start further up the ladder. Skipped passes count 6 buoys each if your first pass is clean (8.11).</p>
    ${seg('stLv', RULES.LADDER.map((l, i) => [i, `${l.kmh} · ${l.L.toFixed(2)}`]), startPass0)}
    <div class="btns"><button class="primary big" id="stGo">Start</button></div>`);
  bindSeg('stLv', v => startPass0 = +v);
  $('#stGo').onclick = () => newRun('main', { level: startPass0 });
}
let practice = { level: 0, watch: false };
function openPractice() {
  const opts = RULES.LADDER.map((l, i) => [i, `${l.kmh} · ${l.L.toFixed(2)}`]);
  panel('Practice', `<label>Pass</label>${seg('prLv', opts, practice.level)}
    <label>Difficulty</label>${seg('prDiff', [['assisted', 'Assisted'], ['standard', 'Standard'], ['pro', 'Pro']], SAVE.settings.difficulty)}
    <p class="note">Practice any pass of the ladder as often as you like. Nothing is ranked and no coins are paid.</p>
    <div class="btns"><button class="primary big" id="prGo">Ski it</button><button id="prWatch">Watch the autopilot</button></div>`);
  bindSeg('prLv', v => practice.level = +v); bindSeg('prDiff', v => { SAVE.settings.difficulty = v; persist(); });
  $('#prGo').onclick = () => newRun('practice', { level: practice.level });
  $('#prWatch').onclick = () => newRun('practice', { level: practice.level, watch: true });
}
function openCustom() {
  const C = SAVE.custom;
  panel('Custom game', `<p class="note">Just for fun · not ranked. Pick your own boat speed and rope.</p>
    <label>Boat speed <b id="cKv">${C.kmh} km/h</b></label><input type="range" id="cK" min="20" max="120" step="1" value="${C.kmh}">
    <label>Rope length</label>${seg('cL', RULES.ROPES.map(r => [r, r + ' m']), C.L)}
    <label>Progression</label>${seg('cF', [['0', '+3 km/h & shorter rope each pass'], ['1', 'Same every pass']], C.fixed ? '1' : '0')}
    <p class="note">Ropes under about 9.5 m are too short to reach the buoys.</p>
    <div class="btns"><button class="primary big" id="cGo">Start</button></div>`);
  $('#cK').oninput = e => { C.kmh = +e.target.value; $('#cKv').textContent = C.kmh + ' km/h'; persist(); };
  bindSeg('cL', v => { C.L = +v; persist(); }); bindSeg('cF', v => { C.fixed = v === '1'; persist(); });
  $('#cGo').onclick = () => newRun('custom', { custom: { ...C } });
}
function openEquip() {
  const hex = n => '#' + n.toString(16).padStart(6, '0');
  const pic = t => `url(${t.userData.url()}) center/cover`;
  const sw = { rider: id => id === 'pro' ? 'linear-gradient(135deg,#ff7a1a,#1b5fa8)' : '#123a6b', skis: id => pic(skinTex(SKIS[id], 256, 32)), suit: id => pic(skinTex(SUITS[id])), helmet: id => pic(skinTex(HELMETS[id])) + (HELMETS[id].e ? `;box-shadow:0 0 10px ${HELMETS[id].e}` : ''), boat: id => `linear-gradient(180deg, ${hex(BOATS[id][0])} 55%, ${hex(BOATS[id][1])} 55%)` };
  const sec = (cat, title) => `<label>${title}</label><div class="items">${Object.entries(ITEMS[cat]).map(([id, it]) => {
    const own = owns(cat, id), on = SAVE.equip[cat] === id;
    const btn = on ? '<small>Equipped</small>' : own ? '<small>Tap to equip</small>' : it.cost ? `<small>${it.cost} coins</small>` : `<small>🔒 ${ACH[it.ach]}</small>`;
    return `<button class="item ${on ? 'on' : ''}" data-c="${cat}" data-id="${id}" ${!own && (!it.cost || SAVE.coins < it.cost) ? 'disabled' : ''}><i style="background:${sw[cat](id)}"></i>${it.n}${btn}</button>`; }).join('')}</div>`;
  panel(`Equipment <span class="chip gold">${num(SAVE.coins)} coins</span>`, `${sec('rider', 'Skier')}${sec('skis', 'Slalom ski')}${sec('suit', 'Wetsuit (Classic skier)')}${sec('helmet', 'Helmet (Classic skier)')}${sec('boat', 'Boat')}
    <p class="note">Earn 1 coin per buoy in the main game. Looks only – never easier.</p>`);
  document.querySelectorAll('.item').forEach(b => b.onclick = () => {
    if (b.disabled) return; const cat = b.dataset.c, id = b.dataset.id, it = ITEMS[cat][id];
    if (!owns(cat, id)) { if (SAVE.coins < it.cost) return; SAVE.coins -= it.cost; SAVE.own[cat + ':' + id] = 1; }
    SAVE.equip[cat] = id; persist(); world?.setLook(lookFromSave()); world?.paintBoat(SAVE.equip.boat); openEquip();
  });
  // developer unlock: tap the coins chip 7 times (stored on this device only)
  const chip = document.querySelector('.chip.gold'); let taps = 0, tt = 0;
  if (chip) chip.onclick = () => { clearTimeout(tt); tt = setTimeout(() => taps = 0, 1500); if (++taps < 7) return; SAVE.dev = !SAVE.dev; persist(); toast(SAVE.dev ? 'Developer mode: everything unlocked' : 'Developer mode off'); openEquip(); };
}
let recFilter = 'recent';
function openRecords() {
  const S = SAVE, day = 864e5, now = Date.now();
  const F = { recent: ['Recent', h => h, (a, b) => b.t - a.t], best: ['Best', h => h, (a, b) => b.score - a.score || b.t - a.t],
    week: ['This week', h => now - h.t < 7 * day, (a, b) => b.score - a.score], month: ['This month', h => now - h.t < 30 * day, (a, b) => b.score - a.score],
    ranked: ['Ranked', h => !h.cont, (a, b) => b.score - a.score], comp: ['Competition', h => h.room, (a, b) => b.t - a.t] };
  const [, keep, order] = F[recFilter] || F.recent;
  const hist = S.history.filter(keep).sort(order).slice(0, 12).map(h => `<tr><td>${new Date(h.t).toLocaleDateString()}</td><td>Pass ${h.pass} · ${h.kmh}/${h.L}</td><td>${h.why}</td><td><b>${quarters(h.score)}</b></td></tr>`).join('');
  const ach = Object.entries(ACH).map(([k, a]) => `<span class="chip ${S.ach[k] ? '' : 'dim'}">${S.ach[k] ? '🏅' : '🔒'} ${a}</span>`).join(' ');
  const falls = Object.entries(S.crashes).map(([k, n]) => `<tr><td>${CRASHES[k]?.name || k}</td><td>${n}</td></tr>`).join('');
  panel('Records', `<div class="stats"><div><b>${quarters(S.best)}</b><span>best (buoys)</span></div><div><b>${S.bestPass || '–'}</b><span>furthest pass</span></div><div><b>${S.cleanPasses}</b><span>clean passes</span></div><div><b>${num(S.buoysTotal)}</b><span>buoys</span></div></div>
    <div class="grid2"><div><label>Runs</label>${seg('recF', Object.entries(F).map(([k, [l]]) => [k, l]), recFilter)}<table>${hist || '<tr><td class="note">No runs here yet</td></tr>'}</table></div>
    <div><label>Achievements</label><div>${ach}</div><label>Falls</label><table>${falls || '<tr><td class="note">None yet</td></tr>'}</table>${S.bestEndless ? `<label>Endless</label><p>${S.bestEndless} buoys</p>` : ''}</div></div>`);
  bindSeg('recF', v => { recFilter = v; openRecords(); });
}
function openSettings(fromPause) {
  const S = SAVE.settings;
  const sl = (id, label, min, max, step, val) => `<label>${label} <b id="${id}V">${val}</b></label><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}">`;
  panel('Settings', `<div class="grid2"><div>
    <label>Camera view</label>${seg('sCam', CAMS, S.cam)}
    ${sl('sFov', 'Skier POV field of view', 75, 125, 1, S.fov)}${sl('sLens', 'Action-cam fisheye', 0, 0.8, 0.05, S.lens)}${sl('sDist', 'Camera distance', 0.6, 2, 0.1, S.camDist)}${sl('sSens', 'POV follows body', 0.2, 1, 0.05, S.sens)}
    <label>Lens droplets</label>${seg('sMotion', [['1', 'On'], ['0', 'Off']], S.motion ? '1' : '0')}
    </div><div>
    <label>Difficulty</label>${seg('sDiff', [['assisted', 'Assisted'], ['standard', 'Standard'], ['pro', 'Pro']], S.difficulty)}
    <label>Touch controls</label>${seg('sCtl', [['stick', 'Drag stick'], ['zones', 'Hold left / right half']], S.controls)}
    <label>Graphics quality</label>${seg('sQual', [['low', 'Low'], ['med', 'Medium'], ['high', 'High']], S.quality)}
    <label>HUD</label>${seg('sHud', [['full', 'Full'], ['minimal', 'Minimal'], ['immersive', 'Immersive']], S.hud)}
    ${sl('sMus', 'Music', 0, 1, 0.05, S.music)}${sl('sSfx', 'Ski sound', 0, 1, 0.05, S.sfx)}
    <label>Vibration</label>${seg('sVib', [['1', 'On'], ['0', 'Off']], S.vib ? '1' : '0')}
    <label>Invert balance (↑/↓)</label>${seg('sInv', [['0', 'Normal'], ['1', 'Inverted']], S.invert ? '1' : '0')}
    <div class="btns"><button id="sReset" class="danger">Delete my data</button></div>
    <p class="note credits">Game by Poti Lake Club · Music: “Vintage Rock” by ikoliks · 3D: three.js</p></div></div>`, fromPause ? () => { state = 'play'; togglePause(); } : toMenuPanel);
  const bindR = (id, key, after) => { const el = $('#' + id); el.oninput = () => { S[key] = +el.value; $('#' + id + 'V').textContent = el.value; persist(); after?.(); }; };
  bindR('sFov', 'fov'); bindR('sDist', 'camDist'); bindR('sLens', 'lens'); bindR('sSens', 'sens');
  bindR('sMus', 'music', () => { if (audio.mode === 'menu') audio.music.volume = S.music; }); bindR('sSfx', 'sfx');
  bindSeg('sCam', v => { S.cam = v; persist(); }); bindSeg('sMotion', v => { S.motion = v === '1'; persist(); });
  bindSeg('sDiff', v => { S.difficulty = v; persist(); }); bindSeg('sCtl', v => { S.controls = v; persist(); });
  bindSeg('sQual', v => { S.quality = v; persist(); onResize(); });
  bindSeg('sHud', v => { S.hud = v; persist(); }); bindSeg('sVib', v => { S.vib = v === '1'; persist(); vib(30); }); bindSeg('sInv', v => { S.invert = v === '1'; persist(); });
  let arm = 0;
  $('#sReset').onclick = () => { if (Date.now() - arm > 3000) { arm = Date.now(); $('#sReset').textContent = 'Tap again to delete everything'; return; } try { localStorage.removeItem(SAVE_KEY); } catch (e) {} loadSave(); toMenu(); toast('Deleted from this device'); };
}

// ---------------------------------------------------------------- Android back button: pause, close panels, then ask before leaving
window.androidBack = () => {
  if (state === 'play' || state === 'between') { togglePause(); return true; }
  if (state === 'paused') { togglePause(); return true; }
  if (state === 'replay') { endReplay(); return true; }
  if (state === 'result') { toMenu(); return true; }
  if (state === 'menu' && !$('#panel').classList.contains('hidden')) { toMenuPanel(); return true; }
  if (state === 'menu') {
    panel('Exit the game?', `<div class="btns"><button class="primary" id="exY">Exit</button><button id="exN">Stay</button></div>`);
    $('#exY').onclick = () => { if (APP && APP.exit) APP.exit(); }; $('#exN').onclick = toMenuPanel; return true;
  }
  return true;
};
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (state === 'play' || state === 'between') togglePause(); audio.music.pause(); if (audio.ac) audio.ac.suspend().catch(() => {}); } else { if (audio.ac) audio.ac.resume().catch(() => {}); if (audio.mode === 'menu') audio.set('menu'); } });

// ---------------------------------------------------------------- boot
function boot() {
  loadSave();
  initRenderer();
  setupTouch();
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => audio.unlock(), true);
  updateMuteBtn();
  $('#muteBtn').onclick = () => { audio.unlock(); audio.mute(!SAVE.settings.muted); };
  $('#pauseBtn').onclick = () => togglePause();
  $('#camBtn').onclick = () => cycleCam();
  toMenu();
  $('#loading').classList.add('hidden');
  requestAnimationFrame(frame);
  setInterval(() => { const on = state === 'play' || state === 'between' || state === 'replay'; $('#pauseBtn').style.display = state === 'play' || state === 'between' ? '' : 'none'; $('#camBtn').style.display = on ? '' : 'none'; }, 250);
  window.__game = { get sim() { return sim; }, get state() { return state; }, get run() { return run; }, newRun, toMenu, SAVE: () => SAVE, setPilot(on) { pilot = on ? makeAutopilot() : null; }, startReplay, get camera() { return camera; }, ff(sec) { for (let i = 0; i < sec * 60; i++) stepLive(1 / 60); }, watch(on) { if (run) run.watch = on; pilot = on ? makeAutopilot() : null; } };
}
boot();
