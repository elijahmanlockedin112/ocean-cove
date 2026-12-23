import * as THREE from 'three';

const Q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const canvas = $('c');
const touchDevice = matchMedia('(pointer: coarse)').matches;

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  $('err').style.display = 'flex';
  $('err').textContent = 'This browser could not start 3D graphics (WebGL). Try Chrome or Safari.';
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const SKY_HORIZON = new THREE.Color(0xd3effa);
const SKY_ZENITH = new THREE.Color(0x3a93dc);
const DEEP_FOG = new THREE.Color(0x35aedb);
scene.background = SKY_HORIZON.clone();
scene.fog = new THREE.Fog(SKY_HORIZON.getHex(), 140, 1100);
const camera = new THREE.PerspectiveCamera(68, 1, 0.08, 9000);
camera.rotation.order = 'YXZ';

// ---------- helpers ----------
let seed = 20261110;
function rnd() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const mats = new Map();
function M(color) {
  if (!mats.has(color)) mats.set(color, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  return mats.get(color);
}
function add(geo, color, parent) {
  const m = new THREE.Mesh(geo, typeof color === 'number' ? M(color) : color);
  if (parent) parent.add(m);
  return m;
}
const sphereGeo = new THREE.SphereGeometry(1, 10, 7);
function ball(color, parent, sx, sy, sz) {
  const m = add(sphereGeo, color, parent);
  m.scale.set(sx, sy === undefined ? sx : sy, sz === undefined ? sx : sz);
  return m;
}
function shadows(group) {
  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
}

// ---------- terrain ----------
function bumps(x, z) {
  return Math.sin(x * 0.21 + 1.3) * Math.cos(z * 0.17 - 0.6) * 0.35 + Math.sin(x * 0.07 - z * 0.09) * 0.5 + Math.sin((x + z) * 0.5) * 0.06;
}
function H(x, z) {
  const r2 = x * x + z * z;
  let h = 13 * Math.exp(-r2 / 2312) - 9;
  h += 5 * Math.exp(-((x + 9) ** 2 + (z + 11) ** 2) / 160);
  h -= 4.5 * Math.exp(-((x - 24) ** 2 + (z - 16) ** 2) / 130);
  h += bumps(x, z) * (0.35 + 0.65 * Math.exp(-r2 / 9000));
  return h;
}
function findR(a, target) {
  let lo = 4, hi = 70;
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    if (H(Math.cos(a) * mid, Math.sin(a) * mid) > target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
function onShore(a, target) {
  const r = findR(a, target);
  const x = Math.cos(a) * r, z = Math.sin(a) * r;
  return new THREE.Vector3(x, H(x, z), z);
}

{
  const g = new THREE.PlaneGeometry(420, 420, 210, 210);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const cSea = new THREE.Color(0xc4cfae), cWet = new THREE.Color(0xd8c38a), cSand = new THREE.Color(0xf4e2b4);
  const cGrass = new THREE.Color(0x86bf6c), cTop = new THREE.Color(0x5c9f58), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = H(x, z);
    p.setY(i, h);
    if (h < -0.2) c.copy(cWet).lerp(cSea, clamp((-0.2 - h) / 5, 0, 1));
    else if (h < 0.25) c.copy(cWet).lerp(cSand, (h + 0.2) / 0.45);
    else if (h < 1.9) c.copy(cSand);
    else if (h < 2.9) c.copy(cSand).lerp(cGrass, h - 1.9);
    else c.copy(cGrass).lerp(cTop, clamp((h - 2.9) / 3, 0, 1));
    const j = (rnd() - 0.5) * 0.035;
    col[i * 3] = c.r + j; col[i * 3 + 1] = c.g + j; col[i * 3 + 2] = c.b + j;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const land = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  land.receiveShadow = true;
  scene.add(land);
}

// ---------- water ----------
function waveRaw(x, z, t) {
  return Math.sin(x * 0.18 + t * 1.1) * 0.16 + Math.sin(z * 0.14 - t * 0.9) * 0.16 + Math.sin((x * 0.6 + z * 0.8) * 0.35 + t * 1.6) * 0.07;
}
function waveDamp(x, z) {
  const depth = -H(x, z);
  const r = Math.hypot(x, z);
  return clamp(depth / 1.6, 0.12, 1) * (1 - clamp((r - 130) / 70, 0, 1));
}
function surf(x, z, t) { return waveRaw(x, z, t) * waveDamp(x, z); }

const seaGeo = new THREE.PlaneGeometry(420, 420, 130, 130);
seaGeo.rotateX(-Math.PI / 2);
const seaPos = seaGeo.attributes.position;
const seaDamp = new Float32Array(seaPos.count);
{
  const col = new Float32Array(seaPos.count * 3);
  const cFoam = new THREE.Color(0xf2fdff), cShallow = new THREE.Color(0x6fe0d6), cMid = new THREE.Color(0x2ba6cf), cDeep = new THREE.Color(0x1670b0), c = new THREE.Color();
  for (let i = 0; i < seaPos.count; i++) {
    const x = seaPos.getX(i), z = seaPos.getZ(i), d = -H(x, z);
    seaDamp[i] = waveDamp(x, z);
    if (d < 0.35) c.copy(cFoam).lerp(cShallow, clamp(d / 0.35, 0, 1));
    else if (d < 2.6) c.copy(cShallow).lerp(cMid, (d - 0.35) / 2.25);
    else c.copy(cMid).lerp(cDeep, clamp((d - 2.6) / 4, 0, 1));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  seaGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
const sea = new THREE.Mesh(seaGeo, new THREE.MeshPhongMaterial({
  vertexColors: true, flatShading: true, transparent: true, opacity: 0.8, shininess: 190,
  specular: 0x6f909c, side: THREE.DoubleSide, depthWrite: false,
}));
sea.renderOrder = 2;
scene.add(sea);
const farSea = new THREE.Mesh(new THREE.RingGeometry(205, 6000, 72, 1), new THREE.MeshLambertMaterial({ color: 0x1b76b3 }));
farSea.rotation.x = -Math.PI / 2;
farSea.position.y = -0.02;
scene.add(farSea);

// ---------- sky, sun, light ----------
const SUN_DIR = new THREE.Vector3(-0.66, 0.34, -0.5).normalize();
const sky = new THREE.Group();
scene.add(sky);
{
  const g = new THREE.SphereGeometry(5000, 32, 20);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const t = Math.pow(clamp(p.getY(i) / 5000, 0, 1), 0.55);
    c.copy(SKY_HORIZON).lerp(SKY_ZENITH, t);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  sky.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
  const disc = new THREE.Mesh(new THREE.SphereGeometry(190, 24, 16), new THREE.MeshBasicMaterial({ color: 0xfff6c9, fog: false }));
  disc.position.copy(SUN_DIR).multiplyScalar(4300);
  const halo = new THREE.Mesh(new THREE.SphereGeometry(330, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffe9a8, fog: false, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.position.copy(disc.position);
  sky.add(disc, halo);
}
scene.add(new THREE.HemisphereLight(0xe4f5ff, 0xc9b48a, 1.7));
const sunLight = new THREE.DirectionalLight(0xfff0cf, 2.5);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
Object.assign(sunLight.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 320 });
sunLight.shadow.bias = -0.0004;
sunLight.shadow.normalBias = 0.06;
scene.add(sunLight, sunLight.target);

const clouds = [];
{
  const cm = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true, fog: false, emissive: 0xe6eef4, emissiveIntensity: 0.78 });
  for (let i = 0; i < 12; i++) {
    const g = new THREE.Group();
    const n = 4 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      const s = 9 + rnd() * 12;
      const b = ball(cm, g, s * 1.25, s * 0.7, s);
      b.position.set((k - n / 2) * 14 + rnd() * 6, rnd() * 5, rnd() * 12 - 6);
    }
    const a = rnd() * Math.PI * 2, r = 280 + rnd() * 520;
    g.position.set(Math.cos(a) * r, 120 + rnd() * 110, Math.sin(a) * r);
    g.scale.setScalar(1 + rnd() * 1.4);
    scene.add(g);
    clouds.push(g);
  }
}

// ---------- plants and props ----------
const sway = [];
function palm(pos, h, lean, rot) {
  const g = new THREE.Group();
  g.position.copy(pos);
  g.position.y -= 0.25;
  g.rotation.y = rot;
  let px = 0, py = 0;
  const segs = 8, sh = h / segs;
  for (let i = 0; i < segs; i++) {
    const a = (lean * i) / segs;
    const s = add(new THREE.CylinderGeometry(0.17 - i * 0.008, 0.21 - i * 0.008, sh * 1.1, 7), i % 2 ? 0x9a6a3c : 0x8a5c33, g);
    s.position.set(px + (Math.sin(a) * sh) / 2, py + (Math.cos(a) * sh) / 2, 0);
    s.rotation.z = -a;
    px += Math.sin(a) * sh;
    py += Math.cos(a) * sh;
  }
  const top = new THREE.Group();
  top.position.set(px, py, 0);
  g.add(top);
  const leafGeo = new THREE.ConeGeometry(0.5, 3.3, 5);
  for (let k = 0; k < 9; k++) {
    const pv = new THREE.Group();
    pv.rotation.y = (k / 9) * Math.PI * 2 + rnd() * 0.3;
    const droop = new THREE.Group();
    droop.rotation.z = -0.25 - (k % 3) * 0.22;
    pv.add(droop);
    const lf = add(leafGeo, k % 2 ? 0x3d9a57 : 0x2f8448, droop);
    lf.scale.z = 0.16;
    lf.rotation.z = -Math.PI / 2;
    lf.position.x = 1.65;
    top.add(pv);
  }
  ball(0x5d3b1e, top, 0.16).position.set(0.2, -0.22, 0.12);
  ball(0x5d3b1e, top, 0.16).position.set(-0.16, -0.25, -0.14);
  ball(0x5d3b1e, top, 0.16).position.set(0.02, -0.26, 0.2);
  shadows(g);
  scene.add(g);
  sway.push({ o: top, ph: rnd() * 6 });
}
const startA = Math.atan2(-1, -0.8);
[[startA + 0.26, 1.5, 6.2, 0.55], [startA - 0.3, 1.9, 5.2, 0.4], [startA + 0.75, 2.2, 6.8, 0.3], [0.2, 1.8, 6, 0.5], [1.5, 2.3, 5.4, 0.35],
  [2.2, 1.7, 6.5, 0.6], [2.9, 2.6, 5.8, 0.3], [-0.9, 2, 6.2, 0.45], [-1.6, 3.1, 7, 0.25], [1.0, 3.2, 6.4, 0.4], [3.6, 3.4, 7.2, 0.2]]
  .forEach(([a, h, tall, lean]) => palm(onShore(a, h), tall, lean, rnd() * 6.28));

{
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  for (let i = 0; i < 26; i++) {
    const p = onShore(rnd() * 6.28, i < 9 ? 0.2 + rnd() * 1.2 : -0.6 - rnd() * 4.5);
    const r = add(rockGeo, i % 3 ? 0x8d9296 : 0x767b80, scene);
    const s = 0.3 + rnd() * 1.1;
    r.scale.set(s * (0.8 + rnd() * 0.7), s * (0.5 + rnd() * 0.5), s * (0.8 + rnd() * 0.7));
    r.position.copy(p);
    r.position.y += s * 0.15;
    r.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    r.castShadow = true;
  }
  for (let i = 0; i < 16; i++) {
    const a = rnd() * 6.28, r = rnd() * 13;
    const x = -6 + Math.cos(a) * r, z = -7 + Math.sin(a) * r;
    const b = ball(i % 2 ? 0x4f9a52 : 0x3f8a4a, scene, 0.6 + rnd() * 0.7, 0.45 + rnd() * 0.4, 0.6 + rnd() * 0.7);
    b.position.set(x, H(x, z) + 0.2, z);
    b.castShadow = true;
  }
  // corals and seaweed on the seabed
  const coralCols = [0xff7a8a, 0xffa24a, 0xc77dff, 0xff5fa2, 0xffd166];
  const weedGeo = new THREE.ConeGeometry(0.09, 1.6, 4);
  weedGeo.translate(0, 0.8, 0);
  for (let i = 0; i < 46; i++) {
    const p = onShore(rnd() * 6.28, -1.2 - rnd() * 4.2);
    if (i % 3 === 0) {
      const g = new THREE.Group();
      g.position.copy(p);
      for (let k = 0; k < 4; k++) {
        const w = add(weedGeo, k % 2 ? 0x2f9a6a : 0x3fb07a, g);
        w.position.set(rnd() * 0.5 - 0.25, 0, rnd() * 0.5 - 0.25);
        w.scale.y = 0.7 + rnd() * 0.9;
      }
      scene.add(g);
      sway.push({ o: g, ph: rnd() * 6, amp: 0.16 });
    } else {
      const col = coralCols[i % coralCols.length];
      const g = new THREE.Group();
      g.position.copy(p);
      const n = 3 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) {
        const s = 0.18 + rnd() * 0.3;
        const b = i % 2 ? ball(col, g, s, s * 1.5, s) : add(new THREE.ConeGeometry(s * 0.6, s * 3.2, 5), col, g);
        b.position.set(rnd() * 0.9 - 0.45, s * 0.9, rnd() * 0.9 - 0.45);
        b.rotation.set(rnd() * 0.5 - 0.25, 0, rnd() * 0.5 - 0.25);
      }
      scene.add(g);
    }
  }
}

// beach umbrella, towel, ball
{
  const p = onShore(startA - 0.22, 0.95);
  const u = new THREE.Group();
  u.position.copy(p);
  u.rotation.z = 0.12;
  add(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 6), 0xf5f5f0, u).position.y = 1.15;
  const top = add(new THREE.ConeGeometry(1.5, 0.6, 12), 0xf25c54, u);
  top.position.y = 2.35;
  const top2 = add(new THREE.ConeGeometry(1.51, 0.6, 6), 0xfdf6e3, u);
  top2.position.y = 2.345;
  top2.scale.set(0.985, 0.97, 0.985);
  shadows(u);
  scene.add(u);
  const towel = add(new THREE.BoxGeometry(0.9, 0.03, 1.9), 0x2ec4b6, scene);
  towel.position.set(p.x + 0.9, H(p.x + 0.9, p.z + 0.3) + 0.03, p.z + 0.3);
  towel.rotation.y = 0.5;
  const bb = ball(0xfdf6e3, scene, 0.22);
  bb.position.set(p.x - 1.3, H(p.x - 1.3, p.z + 1) + 0.22, p.z + 1);
  bb.castShadow = true;
  const st = ball(0xf25c54, scene, 0.224, 0.224, 0.08);
  st.position.copy(bb.position);
}

// ---------- animals ----------
const tickers = [];
const heading = (a, dir) => (dir > 0 ? -a - Math.PI / 2 : -a + Math.PI / 2);

function makeGull() {
  const g = new THREE.Group();
  ball(0xffffff, g, 0.8, 0.3, 0.3);
  ball(0xffffff, g, 0.26).position.set(0.8, 0.12, 0);
  const bk = add(new THREE.ConeGeometry(0.1, 0.4, 5), 0xffa62b, g);
  bk.rotation.z = -Math.PI / 2;
  bk.position.set(1.15, 0.1, 0);
  const wings = [1, -1].map((s) => {
    const pv = new THREE.Group();
    add(new THREE.BoxGeometry(0.7, 0.07, 2.2), 0xe6ecf0, pv).position.z = s * 1.1;
    add(new THREE.BoxGeometry(0.5, 0.07, 0.6), 0x3b4a5a, pv).position.z = s * 2.3;
    g.add(pv);
    return [pv, s];
  });
  g.scale.setScalar(0.34);
  scene.add(g);
  return { g, wings };
}
[[30, 13, 0.3, 0, -8, -8], [42, 19, -0.22, 2, 4, -6], [22, 9, 0.38, 4, -14, -12], [55, 24, 0.17, 1, 10, 10], [36, 15, -0.27, 5, -20, -18], [26, 11, 0.33, 3, 20, 14]]
  .forEach(([r, h, sp, ph, cx, cz]) => {
    const b = makeGull();
    tickers.push((t) => {
      const a = ph + t * sp;
      b.g.position.set(cx + Math.cos(a) * r, h + Math.sin(t * 0.7 + ph) * 1.2, cz + Math.sin(a) * r);
      b.g.rotation.y = heading(a, sp);
      b.g.rotation.z = 0;
      const f = Math.sin(t * 6 + ph) * 0.5 + 0.1;
      b.wings.forEach(([pv, s]) => { pv.rotation.x = -s * f; });
    });
  });

function makeDolphin() {
  const outer = new THREE.Group();
  const d = new THREE.Group();
  outer.add(d);
  ball(0x6c8ea8, d, 2.1, 0.55, 0.55);
  ball(0xe8f1f6, d, 1.75, 0.36, 0.42).position.set(0.05, -0.2, 0);
  const sn = add(new THREE.ConeGeometry(0.2, 1, 6), 0x6c8ea8, d);
  sn.rotation.z = -Math.PI / 2;
  sn.position.set(2.2, -0.08, 0);
  const fin = add(new THREE.ConeGeometry(0.3, 0.9, 4), 0x567890, d);
  fin.position.set(-0.1, 0.75, 0);
  fin.rotation.z = 0.5;
  fin.scale.z = 0.3;
  [1, -1].forEach((s) => {
    const f = add(new THREE.ConeGeometry(0.2, 0.8, 4), 0x567890, d);
    f.position.set(0.7, -0.42, s * 0.5);
    f.rotation.x = s * 2.2;
    f.scale.x = 0.4;
    ball(0x567890, d, 0.26, 0.07, 0.5).position.set(-2.2, 0, s * 0.38);
    ball(0x102033, d, 0.07).position.set(1.45, 0.14, s * 0.42);
  });
  outer.scale.setScalar(0.62);
  scene.add(outer);
  return { outer, d };
}
[[62, 0.11, 0.0, 0], [64, 0.11, 0.07, 0.42], [60, 0.11, -0.06, 0.8], [95, -0.08, 2.6, 0.2], [98, -0.08, 2.67, 0.7]].forEach(([R, sp, a0, off]) => {
  const b = makeDolphin();
  const T = 3.4;
  tickers.push((t) => {
    const a = a0 + startA - 0.35 + t * sp * 0.25;
    const x = Math.cos(a) * R, z = Math.sin(a) * R;
    const u = (t / T + off) % 1.9;
    let y, pitch;
    if (u < 1) { y = Math.sin(Math.PI * u) * 2.6 - 0.7; pitch = Math.cos(Math.PI * u) * 0.95; }
    else { y = -0.9 - Math.sin(((u - 1) / 0.9) * Math.PI) * 0.5; pitch = 0; }
    b.outer.position.set(x, y, z);
    b.outer.rotation.y = heading(a, sp);
    b.d.rotation.z = pitch;
  });
});

{
  const whale = new THREE.Group();
  ball(0x3d5a80, whale, 7, 2.4, 2.8);
  ball(0xdfe9f2, whale, 6.3, 1.8, 2.5).position.y = -0.75;
  const tail = new THREE.Group();
  tail.position.set(-6.4, 0.6, 0);
  whale.add(tail);
  const stem = ball(0x3d5a80, tail, 2.2, 0.7, 0.8);
  stem.position.set(-1, 0.5, 0);
  stem.rotation.z = -0.5;
  [1, -1].forEach((s) => {
    const f = ball(0x34506f, tail, 1.1, 0.2, 1.7);
    f.position.set(-2.6, 1.5, s * 1.4);
    f.rotation.y = s * 0.4;
    ball(0x34506f, whale, 1.4, 0.25, 0.8).position.set(2.5, -0.6, s * 2.8);
    ball(0x102033, whale, 0.16).position.set(5, 0.5, s * 1.75);
  });
  const spoutMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const spout = [];
  for (let i = 0; i < 12; i++) {
    const s = ball(spoutMat, whale, 0.3);
    s.visible = false;
    spout.push(s);
  }
  scene.add(whale);
  const R = 125, sp = 0.012;
  tickers.push((t) => {
    const a = startA + 0.5 + t * sp;
    whale.position.set(Math.cos(a) * R, -0.9 + Math.sin(t * 0.6) * 0.35, Math.sin(a) * R);
    whale.rotation.y = heading(a, sp);
    tail.rotation.z = Math.sin(t * 0.9) * 0.2;
    const sc = (t % 7) / 2.4;
    spout.forEach((s, i) => {
      const p = sc - i * 0.05;
      if (p > 0 && p < 1) {
        s.visible = true;
        const side = (i % 2 ? 1 : -1) * (0.3 + i * 0.12);
        s.position.set(3.2 + side * p * p * 1.6, 2.3 + p * 6 - p * p * 2.6, ((i % 3) - 1) * p * 0.9);
        s.scale.setScalar(0.36 - p * 0.2);
      } else s.visible = false;
    });
  });
}

const fishGeo = new THREE.SphereGeometry(1, 8, 6);
const tailGeo = new THREE.ConeGeometry(0.34, 0.55, 4);
tailGeo.rotateZ(-Math.PI / 2);
tailGeo.translate(-0.3, 0, 0);
function school(n, color, centre, spread) {
  const fish = [];
  for (let i = 0; i < n; i++) {
    const g = new THREE.Group();
    const b = add(fishGeo, color, g);
    b.scale.set(0.62, 0.36, 0.17);
    const tl = add(tailGeo, color, g);
    tl.position.x = -0.55;
    tl.scale.z = 0.3;
    g.scale.setScalar(0.32 + rnd() * 0.22);
    scene.add(g);
    fish.push({ g, tl, r: 0.6 + rnd() * spread, ph: rnd() * 6.28, sp: (0.5 + rnd() * 0.5) * (i % 5 ? 1 : -1), dy: rnd() * 1.4 - 0.7 });
  }
  const c = new THREE.Vector3();
  tickers.push((t) => {
    centre(t, c);
    const floor = H(c.x, c.z) + 1.1;
    const cy = Math.min(-0.9, Math.max(floor, c.y));
    for (const f of fish) {
      const b = f.ph + t * f.sp;
      f.g.position.set(c.x + Math.cos(b) * f.r, cy + f.dy * 0.5 + Math.sin(t * 1.3 + f.ph) * 0.15, c.z + Math.sin(b) * f.r);
      f.g.rotation.y = heading(b, f.sp);
      f.tl.rotation.y = Math.sin(t * 11 + f.ph) * 0.5;
    }
  });
}
school(16, 0xff9f43, (t, c) => c.set(24 + Math.sin(t * 0.1) * 3, -2.2, 16 + Math.cos(t * 0.13) * 3), 3.2);
school(14, 0xffd23f, (t, c) => { const a = t * 0.04 + 1; c.set(Math.cos(a) * 44, -1.8, Math.sin(a) * 44); }, 3);
school(14, 0x4cc9f0, (t, c) => { const a = -t * 0.05 + 3.5; c.set(Math.cos(a) * 50, -2.4, Math.sin(a) * 50); }, 3.4);
school(12, 0xff6b6b, (t, c) => { const a = t * 0.035 + startA; c.set(Math.cos(a) * 40, -1.6, Math.sin(a) * 40); }, 2.6);

function makeTurtle(scale) {
  const g = new THREE.Group();
  ball(0x4f9d69, g, 1.2, 0.6, 1).position.y = 0.35;
  ball(0x2f6b45, g, 1.3, 0.25, 1.1).position.y = 0.22;
  ball(0x8fcf8a, g, 0.34).position.set(1.4, 0.4, 0);
  [1, -1].forEach((s) => ball(0x102033, g, 0.05).position.set(1.62, 0.5, s * 0.17));
  const flips = [[0.8, 0.9, 0.5], [0.8, -0.9, -0.5], [-0.8, 0.8, -0.4], [-0.8, -0.8, 0.4]].map(([x, z, r]) => {
    const f = ball(0x8fcf8a, g, 0.5, 0.08, 0.24);
    f.position.set(x, 0.14, z);
    f.rotation.y = r;
    return f;
  });
  g.scale.setScalar(scale);
  scene.add(g);
  return { g, flips };
}
{
  const sw = makeTurtle(0.42);
  tickers.push((t) => {
    const a = t * 0.16;
    const x = 25 + Math.cos(a) * 6.5, z = 17 + Math.sin(a) * 6.5;
    sw.g.position.set(x, Math.max(H(x, z) + 0.5, -1.3 + Math.sin(t * 0.5) * 0.3), z);
    sw.g.rotation.y = heading(a, 1);
    sw.flips.forEach((f, i) => { f.rotation.z = Math.sin(t * 2.4 + (i % 2) * 3.1) * 0.5; });
  });
  const walker = makeTurtle(0.36);
  shadows(walker.g);
  const a0 = startA + 0.5;
  tickers.push((t) => {
    const a = a0 + Math.sin(t * 0.05) * 0.25;
    const r = findR(a0, 0.55);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    walker.g.position.set(x, H(x, z) - 0.02, z);
    walker.g.rotation.y = heading(a, Math.cos(t * 0.05));
    walker.flips.forEach((f, i) => { f.rotation.y = [0.5, -0.5, -0.4, 0.4][i] + Math.sin(t * 3 + i * 1.6) * 0.3; });
  });
}

function makeCrab() {
  const g = new THREE.Group();
  ball(0xe74c3c, g, 0.78, 0.36, 0.54).position.y = 0.5;
  [1, -1].forEach((s) => {
    add(new THREE.CylinderGeometry(0.04, 0.04, 0.4, 5), 0xc0392b, g).position.set(s * 0.28, 0.95, 0.4);
    ball(0xffffff, g, 0.13).position.set(s * 0.28, 1.2, 0.4);
    ball(0x102033, g, 0.06).position.set(s * 0.28, 1.22, 0.5);
    const arm = add(new THREE.CylinderGeometry(0.07, 0.07, 0.7, 5), 0xc0392b, g);
    arm.position.set(s * 0.95, 0.7, 0.45);
    arm.rotation.z = -s * 0.9;
    ball(0xe74c3c, g, 0.3, 0.21, 0.24).position.set(s * 1.3, 1, 0.55);
    for (let k = 0; k < 3; k++) {
      const l = add(new THREE.CylinderGeometry(0.05, 0.03, 0.8, 4), 0xc0392b, g);
      l.position.set(s * 0.95, 0.3, -0.3 + k * 0.28);
      l.rotation.z = s * 1.0;
    }
  });
  g.scale.setScalar(0.2);
  shadows(g);
  scene.add(g);
  return g;
}
[startA - 0.02, startA + 0.16, 0.9, 2.5, -1.2].forEach((a0, i) => {
  const crab = makeCrab();
  const r = findR(a0, 0.5 + (i % 2) * 0.35);
  tickers.push((t) => {
    const a = a0 + Math.sin(t * 0.5 + i * 2) * (2.2 / r);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    crab.position.set(x, H(x, z) - 0.02 + Math.abs(Math.sin(t * 9 + i)) * 0.015, z);
    crab.rotation.y = -a + Math.PI / 2;
  });
});

{
  const armGeo = new THREE.ConeGeometry(0.32, 1.1, 5);
  [[startA + 0.07, 0.4, 0xff8a5b], [startA - 0.2, 0.3, 0xffb347], [1.3, 0.35, 0xff8a5b], [2.7, 0.3, 0xe86a92], [-0.5, 0.4, 0xffb347]].forEach(([a, h, col]) => {
    const star = new THREE.Group();
    for (let k = 0; k < 5; k++) {
      const pv = new THREE.Group();
      pv.rotation.y = (k / 5) * Math.PI * 2;
      const arm = add(armGeo, col, pv);
      arm.rotation.z = -Math.PI / 2;
      arm.position.x = 0.5;
      pv.scale.y = 0.35;
      star.add(pv);
    }
    ball(col, star, 0.34, 0.14, 0.34);
    star.position.copy(onShore(a, h));
    star.position.y += 0.03;
    star.rotation.y = rnd() * 6;
    star.scale.setScalar(0.2);
    scene.add(star);
    const sh = ball(0xf7c6d9, scene, 0.09, 0.05, 0.07);
    sh.position.copy(onShore(a + 0.09, h + 0.2));
    sh.position.y += 0.03;
  });
}

{
  const boat = new THREE.Group();
  add(new THREE.BoxGeometry(7, 1.1, 2.2), 0xfdf6e3, boat).position.y = 0.4;
  add(new THREE.BoxGeometry(7.05, 0.3, 2.25), 0xf25c54, boat).position.y = 0.75;
  add(new THREE.CylinderGeometry(0.09, 0.09, 9, 6), 0x7a5a3a, boat).position.y = 5;
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0.2, 1.6, 0, 0.2, 9.3, 0, 4.2, 1.6, 0, -0.2, 2, 0, -0.2, 8, 0, -3, 2, 0]), 3));
  sg.computeVertexNormals();
  boat.add(new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide })));
  scene.add(boat);
  tickers.push((t) => {
    const a = startA - 0.75 + t * 0.006;
    boat.position.set(Math.cos(a) * 190, Math.sin(t * 0.8) * 0.2 - 0.1, Math.sin(a) * 190);
    boat.rotation.y = heading(a, 1);
    boat.rotation.z = Math.sin(t * 0.7) * 0.04;
  });
}

// ---------- player ----------
const EYE = 1.65, SWIM_AT = -1.25;
const start = onShore(startA, 2.9);
const player = { x: start.x, z: start.z, y: start.y + EYE, yaw: Math.atan2(-Math.cos(startA), -Math.sin(startA)), pitch: -0.1 };
if (Q.get('view')) {
  const v = Q.get('view').split(',').map(Number);
  player.x = v[0]; player.z = v[1]; player.yaw = v[2] || 0; player.pitch = v[3] || 0;
  player.y = Number.isFinite(v[4]) ? v[4] : H(player.x, player.z) + EYE;
}
const keys = {};
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

const stickEl = $('stick'), knobEl = $('knob');
const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
const look = { id: null, lx: 0, ly: 0 };
function turn(dx, dy, k) {
  player.yaw -= dx * k;
  player.pitch = clamp(player.pitch - dy * k, -1.45, 1.45);
}
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') {
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch { /* drag-look still works */ }
    }
    look.id = e.pointerId; look.lx = e.clientX; look.ly = e.clientY;
    return;
  }
  canvas.setPointerCapture(e.pointerId);
  if (joy.id === null && e.clientX < innerWidth * 0.45) {
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.x = joy.y = 0;
    stickEl.style.display = knobEl.style.display = 'block';
    stickEl.style.left = knobEl.style.left = e.clientX + 'px';
    stickEl.style.top = knobEl.style.top = e.clientY + 'px';
  } else if (look.id === null) {
    look.id = e.pointerId; look.lx = e.clientX; look.ly = e.clientY;
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId === joy.id) {
    let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
    const len = Math.hypot(dx, dy), max = 50;
    if (len > max) { dx *= max / len; dy *= max / len; }
    joy.x = dx / max; joy.y = dy / max;
    knobEl.style.left = joy.ox + dx + 'px';
    knobEl.style.top = joy.oy + dy + 'px';
  } else if (e.pointerId === look.id) {
    if (e.pointerType === 'mouse' && document.pointerLockElement === canvas) return;
    turn(e.clientX - look.lx, e.clientY - look.ly, e.pointerType === 'mouse' ? 0.004 : 0.0055);
    look.lx = e.clientX; look.ly = e.clientY;
  }
});
function release(e) {
  if (e.pointerId === joy.id) {
    joy.id = null; joy.x = joy.y = 0;
    stickEl.style.display = knobEl.style.display = 'none';
  }
  if (e.pointerId === look.id) look.id = null;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
addEventListener('mousemove', (e) => {
  if (document.pointerLockElement === canvas) turn(e.movementX, e.movementY, 0.0022);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const startEl = $('start'), hintEl = $('hint');
$('how').textContent = touchDevice
  ? 'Left thumb walks. Right thumb looks around. Wade into the water to swim, and look down to dive.'
  : 'Click to look around with the mouse. W A S D walks, Shift runs. Wade into the water to swim, and look down to dive.';
function enter(e) {
  startEl.classList.add('hide');
  if (e && e.pointerType === 'mouse' && canvas.requestPointerLock) {
    try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch { /* fine */ }
  }
  hintEl.textContent = touchDevice ? 'Left thumb: walk  ·  Right thumb: look' : 'W A S D: walk  ·  Mouse: look  ·  Esc: free the mouse';
  hintEl.classList.add('show');
  setTimeout(() => hintEl.classList.remove('show'), 7000);
}
startEl.addEventListener('pointerup', enter);
if (Q.get('view')) startEl.classList.add('hide');

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w < h ? 78 : 66;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- loop ----------
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
let last = 0, time = Number(Q.get('t')) || 0, wasUnder = null;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000 || 0, 0, 0.05);
  last = now;
  time += dt;
  const t = time;

  let mx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
  let mz = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - joy.y;
  const ml = Math.hypot(mx, mz);
  if (ml > 1) { mx /= ml; mz /= ml; }
  const ground = H(player.x, player.z);
  const swimming = ground < SWIM_AT;
  const top = surf(player.x, player.z, t) + 0.42;
  const sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
  right.set(cy, 0, -sy);
  if (swimming) {
    const cp = Math.cos(player.pitch);
    fwd.set(-sy * cp, Math.sin(player.pitch), -cy * cp);
    const v = 3.4 * dt;
    player.x += (fwd.x * mz + right.x * mx) * v;
    player.z += (fwd.z * mz + right.z * mx) * v;
    player.y += fwd.y * mz * v + ((keys.Space ? 1 : 0) - (keys.KeyC || keys.ControlLeft ? 1 : 0)) * 2.4 * dt;
    const diving = fwd.y * mz < -0.05 || keys.KeyC || keys.ControlLeft;
    if (!diving && player.y > top - 0.9) player.y = lerp(player.y, top, Math.min(1, dt * 5));
    player.y = clamp(player.y, Math.min(H(player.x, player.z) + 0.55, top), top);
  } else {
    const v = (keys.ShiftLeft || keys.ShiftRight ? 7.5 : 4.3) * dt;
    player.x += (-sy * mz + right.x * mx) * v;
    player.z += (-cy * mz + right.z * mx) * v;
    const g2 = H(player.x, player.z);
    const target = g2 < SWIM_AT ? Math.min(player.y, top) : g2 + EYE;
    player.y = lerp(player.y, target, Math.min(1, dt * 14));
  }
  const pr = Math.hypot(player.x, player.z);
  if (pr > 185) { player.x *= 185 / pr; player.z *= 185 / pr; }

  camera.position.set(player.x, player.y, player.z);
  camera.rotation.set(player.pitch, player.yaw, 0);

  const under = camera.position.y < surf(player.x, player.z, t) - 0.06;
  if (under !== wasUnder) {
    wasUnder = under;
    scene.fog.color.copy(under ? DEEP_FOG : SKY_HORIZON);
    scene.fog.near = under ? 0.5 : 140;
    scene.fog.far = under ? 60 : 1100;
    scene.background.copy(scene.fog.color);
    sky.visible = !under;
  }
  sky.position.copy(camera.position);
  sunLight.target.position.set(Math.round(player.x / 4) * 4, 0, Math.round(player.z / 4) * 4);
  sunLight.position.copy(sunLight.target.position).addScaledVector(SUN_DIR, 150);

  for (let i = 0; i < seaPos.count; i++) seaPos.setY(i, waveRaw(seaPos.getX(i), seaPos.getZ(i), t) * seaDamp[i]);
  seaPos.needsUpdate = true;

  for (const f of tickers) f(t);
  for (const s of sway) {
    const a = s.amp || 0.05;
    s.o.rotation.z = Math.sin(t * 0.9 + s.ph) * a;
    s.o.rotation.x = Math.cos(t * 0.7 + s.ph) * a * 0.8;
  }
  for (let i = 0; i < clouds.length; i++) {
    const c = clouds[i];
    c.position.x += dt * (1.2 + i * 0.15);
    if (c.position.x > 850) c.position.x = -850;
  }
  renderer.render(scene, camera);
  window.__frames = (window.__frames || 0) + 1;
}
window.__player = player;
requestAnimationFrame(frame);
