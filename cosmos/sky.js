// The sky: where each body sits (computed from the data alone) and how it is drawn.
import * as THREE from './three.module.min.js';
import { num, pick } from './text.js';

// ---------- deterministic randomness ----------
export function hashStr(s) {
  let h = 2166136261 >>> 0;
  s = String(s);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gaussOf(r) {
  return () => {
    let u = 0; while (u < 1e-9) u = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * r());
  };
}
function unitVec(r, out) {
  const z = r() * 2 - 1, a = r() * 6.283185307, s = Math.sqrt(1 - z * z);
  return out.set(s * Math.cos(a), z, s * Math.sin(a));
}

// ---------- layout ----------
const XH = 900, YH = 400, ZH = 320; // half extents of the river of time

function periodYears(p) {
  if (!p || typeof p !== 'object') return null;
  let a = num(p.from), b = num(p.to);
  if (a == null || b == null) {
    const s = pick(p.label, 'en');
    const m = /(\d{1,4})\s*(BCE|BC)?\s*(?:CE|AD)?\s*[-–]\s*(\d{1,4})\s*(BCE|BC)?/i.exec(s || '');
    if (m) {
      const y1 = Number(m[1]) * (m[2] ? -1 : 1), y2 = Number(m[3]) * (m[4] ? -1 : 1);
      if (a == null) a = y1;
      if (b == null) b = y2;
    }
  }
  if (a == null && b == null) return null;
  if (a == null) a = b;
  if (b == null) b = a;
  return [a, b];
}

function liftColor(hex, light, satBoost) {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s * satBoost + 0.12), light);
}
function validHex(s) { return typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s.trim()); }

// Turns the feed into bodies with positions, sizes and colors. No name or count is known here.
export function layoutSky(feed) {
  const nodes = Array.isArray(feed.nodes) ? feed.nodes.filter((n) => n && n.key) : [];
  const links = Array.isArray(feed.links) ? feed.links.filter((l) => l && l.a && l.b) : [];
  const bodies = nodes.map((n) => ({
    key: n.key, node: n, isWork: n.type === 'work', pos: new THREE.Vector3(), links: [],
    seed: hashStr(n.code || n.key), dist: 1e9
  }));
  const byKey = new Map(bodies.map((b) => [b.key, b]));
  for (const l of links) {
    const a = byKey.get(l.a), b = byKey.get(l.b);
    if (!a || !b) continue;
    const n = Math.max(0, num(l.n) || 0);
    a.links.push({ other: b, n, kind: l.kind, label: l.label });
    b.links.push({ other: a, n, kind: l.kind, label: l.label });
  }
  for (const b of bodies) b.links.sort((x, y) => y.n - x.n);

  const works = bodies.filter((b) => b.isWork);
  const sats = bodies.filter((b) => !b.isWork);

  // sizes
  const sizeOf = (b) => Math.max(0, num(b.node.size) || num(b.node.stats && (b.node.stats.verses || b.node.stats.rows)) || 0);
  const maxW = Math.max(10, ...works.map(sizeOf)), maxS = Math.max(10, ...sats.map(sizeOf));
  for (const b of works) {
    b.mass = Math.min(1, Math.log10(sizeOf(b) + 10) / Math.log10(maxW + 10));
    b.mass = Math.max(0, (b.mass - 0.2) / 0.8);
    b.R = 40 + 70 * b.mass;
  }
  for (const b of sats) {
    b.mass = Math.min(1, Math.log10(sizeOf(b) + 2) / Math.log10(maxS + 2));
    b.R = 4.5 + 9 * b.mass;
  }

  // colors: the seal color where the feed gives one, otherwise a hue from the kind
  const kindCount = new Map();
  for (const b of works) { const k = pick(b.node.kind, 'en'); kindCount.set(k, (kindCount.get(k) || 0) + 1); }
  let mainKind = ''; let mk = -1;
  for (const [k, c] of kindCount) if (c > mk) { mk = c; mainKind = k; }
  for (const b of bodies) {
    const kind = pick(b.node.kind, 'en') || b.node.type || '';
    const kh = (hashStr('kind:' + kind) % 360) / 360;
    if (validHex(b.node.color)) b.color = liftColor(b.node.color.trim(), 0.56, 1.35);
    else b.color = new THREE.Color().setHSL(kh, b.isWork ? 0.5 : 0.55, b.isWork ? 0.58 : 0.7);
    if (validHex(b.node.accent)) b.accent = liftColor(b.node.accent.trim(), 0.66, 1.25);
    else b.accent = new THREE.Color().setHSL((kh + 0.08) % 1, 0.6, 0.74);
    b.css = '#' + b.color.getHexString();
    b.cssAccent = '#' + b.accent.getHexString();
    const r = rng(b.seed ^ 0x51ed);
    if (b.isWork) {
      const kk = hashStr('shape:' + kind) % 3;
      b.shape = kind === mainKind ? (r() < 0.3 ? 'barred' : 'spiral') : ['elliptical', 'barred', 'spiral'][kk];
    } else b.shape = 'cluster';
  }

  // works: time along x, hash for the rest
  const timed = [];
  for (const b of works) {
    const y = periodYears(b.node.period);
    b.years = y;
    if (y) { b.mid = (y[0] + y[1]) / 2; timed.push(b); }
  }
  timed.sort((p, q) => p.mid - q.mid || (p.key < q.key ? -1 : 1));
  const nT = timed.length;
  if (nT > 1) {
    const lo = timed[Math.floor(0.1 * (nT - 1))].mid, hi = timed[Math.ceil(0.9 * (nT - 1))].mid;
    const span = Math.max(1, hi - lo);
    let i = 0;
    while (i < nT) {
      let j = i; while (j + 1 < nT && timed[j + 1].mid === timed[i].mid) j++;
      const rank = ((i + j) / 2) / (nT - 1);
      for (let k = i; k <= j; k++) {
        const lin = (Math.min(1.2, Math.max(-0.2, (timed[k].mid - lo) / span)) + 0.2) / 1.4;
        timed[k].tx = (0.55 * lin + 0.45 * rank - 0.5) * 2 * XH;
      }
      i = j + 1;
    }
  } else if (nT === 1) timed[0].tx = 0;
  for (const b of works) {
    const r = rng(b.seed);
    if (b.tx == null) b.tx = (r() * 2 - 1) * XH;
    b.pos.set(b.tx, (r() * 2 - 1) * YH, (r() * 2 - 1) * ZH);
  }
  const d = new THREE.Vector3();
  for (let it = 0; it < 260; it++) {
    for (let i = 0; i < works.length; i++) for (let j = i + 1; j < works.length; j++) {
      const a = works[i], b = works[j];
      d.subVectors(b.pos, a.pos);
      d.z *= 0.4; // depth counts less, so galaxies also stand apart as seen from the opening view
      let len = d.length();
      const need = (a.R + b.R) * 1.3 + 120;
      if (len < need) {
        if (len < 1e-3) { d.set(0, ((a.seed % 7) - 3) || 1, ((b.seed % 5) - 2) || 1); len = d.length(); }
        const push = (need - len) * 0.5 / len;
        a.pos.x -= d.x * push * 0.35; a.pos.y -= d.y * push; a.pos.z -= d.z * push;
        b.pos.x += d.x * push * 0.35; b.pos.y += d.y * push; b.pos.z += d.z * push;
      }
    }
    for (const b of works) {
      b.pos.x += (b.tx - b.pos.x) * 0.04;
      b.pos.y = Math.max(-YH * 1.1, Math.min(YH * 1.1, b.pos.y));
      b.pos.z = Math.max(-ZH * 1.25, Math.min(ZH * 1.25, b.pos.z));
    }
  }

  // satellites: near the weighted middle of their linked works; unlinked ones in an outer halo
  const v = new THREE.Vector3();
  for (const b of sats) {
    const r = rng(b.seed);
    const ws = b.links.filter((l) => l.other.isWork);
    if (!ws.length) {
      b.halo = true;
      const a = r() * 6.283185307;
      b.pos.set(Math.cos(a) * (XH + 90), Math.sin(a) * (YH + 150), (r() * 2 - 1) * ZH * 0.7);
      continue;
    }
    let sw = 0; b.pos.set(0, 0, 0);
    for (const l of ws) { const w = Math.log(2 + l.n); sw += w; b.pos.addScaledVector(l.other.pos, w); }
    b.pos.multiplyScalar(1 / sw);
    unitVec(r, v);
    if (ws.length === 1) {
      const w = ws[0].other;
      b.pos.copy(w.pos).addScaledVector(v, w.R * 1.45 + 24 + r() * 70);
    } else {
      b.pos.addScaledVector(v, 30 + r() * 50);
    }
  }
  for (let it = 0; it < 80; it++) {
    for (const s of sats) {
      for (const w of works) {
        d.subVectors(s.pos, w.pos); const len = d.length() || 1; const need = w.R * 1.4 + 22;
        if (len < need) s.pos.addScaledVector(d, (need - len) / len);
      }
    }
    for (let i = 0; i < sats.length; i++) for (let j = i + 1; j < sats.length; j++) {
      const a = sats[i], b = sats[j];
      d.subVectors(b.pos, a.pos); let len = d.length(); const need = a.R + b.R + 34;
      if (len < need) {
        if (len < 1e-3) { d.set(1, ((a.seed % 5) - 2), ((b.seed % 3) - 1)); len = d.length(); }
        const push = (need - len) * 0.5 / len;
        a.pos.addScaledVector(d, -push); b.pos.addScaledVector(d, push);
      }
    }
  }

  // bounds of everything
  const center = new THREE.Vector3();
  const box = new THREE.Box3();
  for (const b of bodies) box.expandByPoint(b.pos);
  if (bodies.length) box.getCenter(center);
  works.sort((p, q) => (p.mid == null ? 1e9 : p.mid) - (q.mid == null ? 1e9 : q.mid) || (p.key < q.key ? -1 : 1));
  return { bodies, works, sats, byKey, links, center };
}

// ---------- textures ----------
function canvasTex(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
export function makeTextures() {
  const dot = canvasTex(64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.75)');
    gr.addColorStop(0.45, 'rgba(255,255,255,0.2)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const glow = canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.08, 'rgba(255,255,255,0.6)');
    gr.addColorStop(0.3, 'rgba(255,255,255,0.16)'); gr.addColorStop(0.62, 'rgba(255,255,255,0.04)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const star = canvasTex(128, (g, s) => {
    const h = s / 2;
    let gr = g.createRadialGradient(h, h, 0, h, h, h * 0.62);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.22, 'rgba(255,255,255,0.85)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
    g.globalCompositeOperation = 'lighter';
    for (const horiz of [true, false]) {
      gr = horiz ? g.createLinearGradient(0, 0, s, 0) : g.createLinearGradient(0, 0, 0, s);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      if (horiz) g.fillRect(0, h - 1.2, s, 2.4); else g.fillRect(h - 1.2, 0, 2.4, s);
    }
  });
  const cloud = canvasTex(256, (g, s) => {
    const r = rng(90210), ga = gaussOf(r);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 70; i++) {
      const x = s / 2 + ga() * s * 0.16, y = s / 2 + ga() * s * 0.11, rad = s * (0.06 + r() * 0.16);
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.09)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }
    g.globalCompositeOperation = 'destination-in';
    const m = g.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2);
    m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = m; g.fillRect(0, 0, s, s);
  });
  return { dot, glow, star, cloud };
}

// ---------- materials ----------
const POINT_VS = `
uniform float uPx; uniform float uMaxPx; uniform float uMinPx; uniform float uDim;
attribute float aSize; attribute vec3 aColor;
varying vec3 vC; varying float vA;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.001);
  float px = aSize * uPx / d;
  float a = 1.0;
  if (px < uMinPx) { a = max(px / uMinPx, 0.22); a *= a; px = uMinPx; }
  if (px > uMaxPx) { a *= uMaxPx / px; px = uMaxPx; }
  a *= smoothstep(0.6, 9.0, d);
  vC = aColor; vA = a * uDim;
  gl_PointSize = px;
  gl_Position = projectionMatrix * mv;
}`;
const POINT_FS = `
uniform sampler2D uTex;
varying vec3 vC; varying float vA;
void main(){
  float t = texture2D(uTex, gl_PointCoord).a;
  gl_FragColor = vec4(vC * t * vA, 1.0);
}`;
export function pointMaterial(tex, opts) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTex: { value: tex }, uPx: opts.uPx, uMaxPx: { value: opts.maxPx || 40 }, uMinPx: { value: opts.minPx || 1.6 },
      uDim: { value: opts.dim == null ? 1 : opts.dim }
    },
    vertexShader: POINT_VS, fragmentShader: POINT_FS,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true
  });
}

function pointsGeo(pos, col, size) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  return g;
}

// ---------- a galaxy or a cluster ----------
export function buildBody(b, tex, shared, density) {
  const r = rng(b.seed ^ 0xa11ce), ga = gaussOf(r);
  const R = b.R;
  const N = Math.round((b.isWork ? (2000 + 6000 * b.mass) : (110 + 330 * b.mass)) * density);
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N);
  const core = b.accent.clone().lerp(new THREE.Color(1, 0.95, 0.85), 0.5);
  const blue = new THREE.Color(0.62, 0.78, 1.0), pink = new THREE.Color(1.0, 0.5, 0.62);
  const c = new THREE.Color();
  const put = (i, x, y, z, cc, k, s) => {
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    col[i * 3] = cc.r * k; col[i * 3 + 1] = cc.g * k; col[i * 3 + 2] = cc.b * k; size[i] = s;
  };
  const sz = R * 0.02;
  if (b.shape === 'cluster') {
    for (let i = 0; i < N; i++) {
      const rr = R * 0.5 * Math.abs(ga()) * (0.35 + r() * 0.9);
      const z = r() * 2 - 1, a = r() * 6.2832, s = Math.sqrt(1 - z * z);
      const t = Math.min(1, rr / R);
      c.copy(b.color).lerp(r() < 0.35 ? blue : core, 0.25 + r() * 0.5);
      put(i, rr * s * Math.cos(a), rr * z, rr * s * Math.sin(a), c, (0.5 + r() * 0.5) * (1 - t * 0.5), 0.28 + r() * 0.5);
    }
  } else if (b.shape === 'elliptical') {
    const ay = 0.55 + r() * 0.3, az = 0.7 + r() * 0.25;
    for (let i = 0; i < N; i++) {
      const u = r();
      const rr = R * (u < 0.55 ? 0.2 * Math.abs(ga()) : 0.5 * Math.abs(ga()));
      const z = r() * 2 - 1, a = r() * 6.2832, s = Math.sqrt(1 - z * z);
      const t = Math.min(1, rr / R);
      c.copy(core).lerp(b.color, Math.min(1, t * 1.4 + r() * 0.2));
      if (r() < 0.06) c.lerp(blue, 0.6);
      put(i, rr * s * Math.cos(a), rr * z * ay, rr * s * Math.sin(a) * az, c, (0.3 + r() * 0.5) * (1 - t * 0.55), sz * (0.6 + r() * 1.1));
    }
  } else {
    const barred = b.shape === 'barred';
    const arms = barred ? 2 : 2 + (b.seed % 3);
    const twist = (barred ? 2.6 : 3.0) + r() * 1.6;
    const dir = (b.seed & 8) ? 1 : -1;
    const bar = barred ? 0.3 : 0;
    for (let i = 0; i < N; i++) {
      const u = r();
      if (u < 0.035) { // haze: a few large, faint puffs of gas along the arms give the disk a body
        const t = Math.pow(r(), 0.8), rad = R * (0.08 + 0.9 * t), arm = Math.floor(r() * arms);
        const th = dir * (arm * 6.2832 / arms + twist * t + ga() * 0.16);
        c.copy(b.color).lerp(t < 0.25 ? core : (r() < 0.3 ? pink : b.accent), 0.35);
        put(i, rad * Math.cos(th), ga() * R * 0.015, rad * Math.sin(th), c, 0.05 + 0.05 * r(), R * (0.12 + 0.1 * r()));
      } else if (u < 0.2) { // bulge or bar
        const rr = R * 0.11 * Math.abs(ga());
        const z = r() * 2 - 1, a = r() * 6.2832, s = Math.sqrt(1 - z * z);
        const stretch = barred ? 2.7 : 1;
        c.copy(core).lerp(b.accent, r() * 0.4);
        put(i, rr * s * Math.cos(a) * stretch, rr * z * 0.62, rr * s * Math.sin(a), c, 0.38 + r() * 0.42, sz * (0.7 + r() * 1.0));
      } else if (u < 0.84) { // arms
        const t = Math.pow(r(), 0.72);
        const rad = R * (bar + (1 - bar) * (0.06 + 0.94 * t));
        const arm = Math.floor(r() * arms);
        const th = dir * (arm * 6.2832 / arms + twist * t + ga() * (0.25 - 0.08 * t));
        const y = ga() * R * 0.03 * (1 - 0.55 * t);
        const q = r();
        if (q < 0.13) c.copy(blue); else if (q < 0.18) c.copy(pink);
        else c.copy(b.color).lerp(b.accent, r() * 0.35).lerp(core, Math.max(0, 0.45 - t));
        const k = (0.3 + r() * 0.55) * (1 - 0.5 * t) * (q < 0.18 ? 1.25 : 1);
        const loose = r() < 0.45 ? 0.055 : 0.02;
        put(i, rad * Math.cos(th) + ga() * R * loose, y, rad * Math.sin(th) + ga() * R * loose, c, k * (loose > 0.03 ? 0.7 : 1), sz * (0.55 + r() * 1.15) * (q < 0.13 ? 1.3 : 1));
      } else { // faint disk and halo
        const rad = R * 1.08 * Math.sqrt(r()), th = r() * 6.2832;
        c.copy(b.color).lerp(core, 0.2);
        put(i, rad * Math.cos(th), ga() * R * 0.05, rad * Math.sin(th), c, 0.18 + r() * 0.26, sz * (0.5 + r() * 0.8));
      }
    }
  }
  const mat = pointMaterial(tex.dot, { uPx: shared.uPx, maxPx: shared.maxPx, minPx: 1.5 });
  const points = new THREE.Points(pointsGeo(pos, col, size), mat);
  points.frustumCulled = false;
  const group = new THREE.Group(), spin = new THREE.Group();
  group.position.copy(b.pos);
  // the pole leans toward the opening view so most disks show their face
  const pole = unitVec(r, new THREE.Vector3()).multiplyScalar(0.85).add(new THREE.Vector3(0, 0.3, 1)).normalize();
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pole);
  b.pole = pole;
  spin.rotation.y = r() * 6.2832;
  b.omega = (b.isWork ? (0.012 + r() * 0.012) : (0.03 + r() * 0.03)) * (b.shape === 'cluster' ? 1 : -((b.seed & 8) ? 1 : -1));
  spin.add(points); group.add(spin);
  const sm = new THREE.SpriteMaterial({ map: tex.glow, color: b.accent.clone().lerp(b.color, 0.35), blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true, opacity: b.isWork ? 0.5 : 0.6 });
  const sprite = new THREE.Sprite(sm);
  sprite.scale.setScalar(b.isWork ? R * 1.5 : R * 3.2);
  group.add(sprite);
  b.group = group; b.spin = spin; b.points = points; b.mat = mat; b.coreSprite = sprite; b.count = N;
  return group;
}

// One always-visible point of light per body, so a body far away is still a glow.
const BEACON_VS = `
uniform float uPx; uniform float uDpr;
attribute float aSize; attribute float aMin; attribute vec3 aColor;
varying vec3 vC; varying float vA;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.001);
  float px = aSize * uPx / d; float a = 0.34;
  float mn = aMin * uDpr;
  if (px < mn) { px = mn; a = 0.5; }
  float mx = 220.0 * uDpr;
  if (px > mx) { a *= (mx / px) * (mx / px); px = mx; }
  vC = aColor; vA = a; gl_PointSize = px; gl_Position = projectionMatrix * mv;
}`;
export function buildBeacons(bodies, tex, shared) {
  const n = bodies.length;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), mn = new Float32Array(n);
  bodies.forEach((b, i) => {
    pos.set([b.pos.x, b.pos.y, b.pos.z], i * 3);
    const c = b.color.clone().lerp(b.accent, 0.4);
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = b.isWork ? b.R * 2.6 : b.R * 2.2; mn[i] = b.isWork ? 12 : 4.5;
  });
  const g = pointsGeo(pos, col, size);
  g.setAttribute('aMin', new THREE.BufferAttribute(mn, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: tex.glow }, uPx: shared.uPx, uDpr: shared.uDpr },
    vertexShader: BEACON_VS, fragmentShader: POINT_FS,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true
  });
  const p = new THREE.Points(g, m); p.frustumCulled = false;
  return p;
}

// ---------- background: a Milky Way at infinity, plus drifting dust for parallax ----------
const SKY_VS = `
uniform float uDpr; uniform float uTime;
attribute float aSize; attribute vec3 aColor; attribute float aSeed;
varying vec3 vC; varying float vA;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vC = aColor; vA = 0.82 + 0.18 * sin(uTime * (0.6 + aSeed * 1.7) + aSeed * 40.0);
  gl_PointSize = aSize * uDpr; gl_Position = projectionMatrix * mv;
}`;
const DUST_VS = `
uniform float uDpr; uniform vec3 uCam; uniform float uHalf; uniform float uPx;
attribute float aSize; attribute vec3 aColor;
varying vec3 vC; varying float vA;
void main(){
  vec3 p = mod(position - uCam + uHalf, 2.0 * uHalf) - uHalf;
  vec4 mv = viewMatrix * vec4(p + uCam, 1.0);
  float d = length(p);
  float px = clamp(aSize * uPx / max(-mv.z, 1.0), 1.1 * uDpr, 5.0 * uDpr);
  vC = aColor; vA = smoothstep(uHalf, uHalf * 0.55, d) * smoothstep(4.0, 40.0, d);
  gl_PointSize = px; gl_Position = projectionMatrix * mv;
}`;
export function buildBackdrop(tex, shared, density) {
  const group = new THREE.Group(); // follows the camera: stars and clouds at infinity
  const r = rng(424242), ga = gaussOf(r);
  const N = Math.round(14000 * density);
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), seed = new Float32Array(N);
  // the band of the Milky Way: a great circle, tilted
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0.3, -0.5));
  const v = new THREE.Vector3(), c = new THREE.Color();
  const RAD = 5000;
  for (let i = 0; i < N; i++) {
    if (r() < 0.7) {
      const lon = r() * 6.2832, lat = ga() * (0.07 + 0.11 * (0.5 + 0.5 * Math.cos(lon)));
      v.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)).applyQuaternion(q);
    } else unitVec(r, v);
    pos.set([v.x * RAD, v.y * RAD, v.z * RAD], i * 3);
    const t = r();
    if (t < 0.5) c.setRGB(0.8, 0.86, 1.0); else if (t < 0.8) c.setRGB(1.0, 0.95, 0.86); else if (t < 0.93) c.setRGB(1.0, 0.8, 0.62); else c.setRGB(0.66, 0.76, 1.0);
    const m = Math.pow(r(), 5.0);
    const k = 0.16 + 0.5 * r() + m * 0.9;
    col.set([c.r * k, c.g * k, c.b * k], i * 3);
    size[i] = 1.3 + r() * 1.6 + m * 5.5; seed[i] = r();
  }
  const g = pointsGeo(pos, col, size);
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const sm = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: tex.dot }, uDpr: shared.uDpr, uTime: shared.uTime },
    vertexShader: SKY_VS, fragmentShader: POINT_FS,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true
  });
  const stars = new THREE.Points(g, sm); stars.frustumCulled = false; stars.renderOrder = -20;
  group.add(stars);

  // nebula color: large soft clouds along the band and a few elsewhere
  const tints = [[0.16, 0.24, 0.62], [0.42, 0.16, 0.5], [0.08, 0.36, 0.46], [0.55, 0.26, 0.16], [0.2, 0.18, 0.55], [0.5, 0.36, 0.2]];
  const nCloud = density < 0.8 ? 14 : 30;
  for (let i = 0; i < nCloud; i++) {
    const onBand = i < nCloud * 0.7;
    if (onBand) {
      const lon = (i / (nCloud * 0.7)) * 6.2832 + ga() * 0.2, lat = ga() * 0.07;
      v.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)).applyQuaternion(q);
    } else unitVec(r, v);
    const t = tints[Math.floor(r() * tints.length)];
    const m = new THREE.SpriteMaterial({ map: tex.cloud, color: new THREE.Color(t[0], t[1], t[2]), blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true, opacity: onBand ? 0.3 + r() * 0.22 : 0.14 + r() * 0.14, rotation: r() * 6.2832 });
    const s = new THREE.Sprite(m);
    s.position.copy(v).multiplyScalar(RAD * 0.9);
    const sc = RAD * (onBand ? 0.6 + r() * 0.8 : 0.8 + r() * 1.0);
    s.scale.set(sc * (1.2 + r() * 0.6), sc * 0.7, 1);
    s.renderOrder = -30;
    group.add(s);
  }

  // dust: stars that wrap around the camera, so space never ends and motion is felt
  const M = Math.round(5200 * density), HALF = 1500;
  const dp = new Float32Array(M * 3), dc = new Float32Array(M * 3), ds = new Float32Array(M);
  for (let i = 0; i < M; i++) {
    dp.set([(r() * 2 - 1) * HALF, (r() * 2 - 1) * HALF, (r() * 2 - 1) * HALF], i * 3);
    const k = 0.25 + r() * 0.55; const warm = r() < 0.35;
    dc.set(warm ? [k, k * 0.9, k * 0.75] : [k * 0.8, k * 0.9, k], i * 3);
    ds[i] = 1.2 + r() * 2.6;
  }
  const dm = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: tex.dot }, uDpr: shared.uDpr, uPx: shared.uPx, uCam: shared.uCam, uHalf: { value: HALF } },
    vertexShader: DUST_VS, fragmentShader: POINT_FS,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true
  });
  const dust = new THREE.Points(pointsGeo(dp, dc, ds), dm); dust.frustumCulled = false; dust.renderOrder = -10;
  return { far: group, dust };
}

// ---------- links: threads of light ----------
const LINE_VS = `
attribute float aT; attribute float aAlpha; attribute float aKind; attribute vec3 aColor;
varying float vT; varying float vAlpha; varying float vKind; varying vec3 vC; varying float vLen; varying float vD;
attribute float aLen;
void main(){ vT = aT; vAlpha = aAlpha; vKind = aKind; vC = aColor; vLen = aLen;
  vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z;
  gl_Position = projectionMatrix * mv; }`;
const LINE_FS = `
uniform float uTime; uniform float uGain;
varying float vT; varying float vAlpha; varying float vKind; varying vec3 vC; varying float vLen; varying float vD;
void main(){
  float a = vAlpha * (0.35 + 0.65 * smoothstep(0.0, 0.12, vT) * smoothstep(1.0, 0.88, vT));
  a *= 0.25 + 0.75 * smoothstep(60.0, 700.0, vD);
  if (vKind > 0.5) { // satellite: a finely dashed thread
    if (fract(vT * vLen / 5.0) > 0.5) discard;
  } else { // parallel: a continuous thread with a slow pulse running along it
    a *= 0.7 + 0.5 * pow(0.5 + 0.5 * sin(vT * vLen / 26.0 - uTime * 1.4), 3.0);
  }
  gl_FragColor = vec4(vC * a * uGain, 1.0);
}`;
const MOTE_VS = `
uniform float uTime; uniform float uPx; uniform float uDpr;
attribute vec3 aB; attribute vec3 aC; attribute float aT; attribute float aSpeed; attribute float aSize; attribute vec3 aColor;
varying vec3 vC; varying float vA;
void main(){
  float t = fract(aT + uTime * aSpeed);
  float u = 1.0 - t;
  vec3 p = u * u * position + 2.0 * u * t * aB + t * t * aC;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = max(-mv.z, 0.001);
  float px = clamp(aSize * uPx / d, 1.4 * uDpr, 9.0 * uDpr);
  vC = aColor; vA = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.92, t) * smoothstep(2.0, 20.0, d);
  gl_PointSize = px; gl_Position = projectionMatrix * mv;
}`;
export function buildLinks(sky, tex, shared, motion) {
  const SEG = 28;
  const lp = [], lc = [], lt = [], la = [], lk = [], ll = [];
  const mp = [], mb = [], mc = [], mt = [], ms = [], mz = [], mcol = [];
  let nmax = 1;
  for (const l of sky.links) nmax = Math.max(nmax, num(l.n) || 0);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Vector3(), perp = new THREE.Vector3();
  const bez = (t, out) => { const u = 1 - t; return out.set(0, 0, 0).addScaledVector(A, u * u).addScaledVector(B, 2 * u * t).addScaledVector(C, t * t); };
  for (const l of sky.links) {
    const a = sky.byKey.get(l.a), b = sky.byKey.get(l.b);
    if (!a || !b || a === b) continue;
    const r = rng(hashStr(l.a + '>' + l.b));
    const par = l.kind === 'parallel';
    const w = Math.log(1 + (num(l.n) || 0)) / Math.log(1 + nmax);
    const alpha = par ? 0.08 + 0.42 * w : 0.07 + 0.3 * w;
    const col = par ? [1.0, 0.76, 0.42] : [0.45, 0.72, 1.0];
    A.copy(a.pos); C.copy(b.pos);
    const len = A.distanceTo(C);
    unitVec(r, perp); P.subVectors(C, A).normalize(); perp.addScaledVector(P, -perp.dot(P)).normalize();
    B.addVectors(A, C).multiplyScalar(0.5).addScaledVector(perp, len * (0.08 + r() * 0.1));
    for (let i = 0; i < SEG; i++) {
      const t0 = i / SEG, t1 = (i + 1) / SEG;
      bez(t0, P); bez(t1, Q);
      lp.push(P.x, P.y, P.z, Q.x, Q.y, Q.z); lc.push(...col, ...col); lt.push(t0, t1); la.push(alpha, alpha); lk.push(par ? 0 : 1, par ? 0 : 1); ll.push(len, len);
    }
    const motes = Math.round((par ? 6 + 26 * w : 3 + 9 * w) * Math.min(1.6, Math.max(0.5, len / 500)));
    for (let i = 0; i < motes; i++) {
      mp.push(A.x, A.y, A.z); mb.push(B.x, B.y, B.z); mc.push(C.x, C.y, C.z);
      mt.push(r()); ms.push(motion ? (par ? (0.012 + r() * 0.02) * (r() < 0.5 ? 1 : -1) * (500 / Math.max(200, len)) : 0) : 0);
      mz.push(par ? 1.6 + r() * 2.2 : 1.2 + r() * 1.2);
      const k = (par ? 0.5 : 0.36) * (0.5 + w);
      mcol.push(col[0] * k, col[1] * k, col[2] * k);
    }
  }
  const g = new THREE.BufferGeometry();
  const f = (arr, n) => new THREE.BufferAttribute(new Float32Array(arr), n);
  g.setAttribute('position', f(lp, 3)); g.setAttribute('aColor', f(lc, 3)); g.setAttribute('aT', f(lt, 1));
  g.setAttribute('aAlpha', f(la, 1)); g.setAttribute('aKind', f(lk, 1)); g.setAttribute('aLen', f(ll, 1));
  const lm = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uGain: { value: 1 } }, vertexShader: LINE_VS, fragmentShader: LINE_FS,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true
  });
  const lines = new THREE.LineSegments(g, lm); lines.frustumCulled = false;
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', f(mp, 3)); mg.setAttribute('aB', f(mb, 3)); mg.setAttribute('aC', f(mc, 3));
  mg.setAttribute('aT', f(mt, 1)); mg.setAttribute('aSpeed', f(ms, 1)); mg.setAttribute('aSize', f(mz, 1)); mg.setAttribute('aColor', f(mcol, 3));
  const mm = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: tex.dot }, uTime: shared.uTime, uPx: shared.uPx, uDpr: shared.uDpr },
    vertexShader: MOTE_VS, fragmentShader: POINT_FS,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true
  });
  const motes = new THREE.Points(mg, mm); motes.frustumCulled = false;
  const group = new THREE.Group(); group.add(lines); group.add(motes);
  return { group, lineMat: lm };
}

// ---------- inside a work: divisions as arms, every juan one star ----------
export function buildJuan(b, detail, tex, shared) {
  const divs = (detail && Array.isArray(detail.divisions) ? detail.divisions : []).filter((d) => d && Array.isArray(d.juan) && d.juan.length);
  if (!divs.length) return null;
  const R = b.R, r = rng(b.seed ^ 0x7ea), ga = gaussOf(r);
  let maxV = 1, total = 0;
  for (const d of divs) for (const j of d.juan) { maxV = Math.max(maxV, num(j.verses) || 0); total++; }
  const pos = new Float32Array(total * 3), col = new Float32Array(total * 3), size = new Float32Array(total);
  const stars = [], arms = [];
  const group = new THREE.Group();
  const twist = 1.45 * Math.PI, r0 = R * 0.2, r1 = R * 0.97;
  const dir = (b.seed & 8) ? 1 : -1;
  const baseHsl = { h: 0, s: 0, l: 0 }; b.accent.getHSL(baseHsl);
  let i = 0;
  divs.forEach((d, k) => {
    const n = d.juan.length;
    const hue = (baseHsl.h + k / divs.length) % 1;
    const c = new THREE.Color().setHSL(hue, 0.7, 0.7);
    const rows = n > 120 ? 3 : n > 45 ? 2 : 1;
    const at = (s, off, out) => {
      const rad = r0 + (r1 - r0) * Math.pow(s, 0.72) + off;
      const th = dir * (k * 6.2832 / divs.length + twist * Math.pow(s, 0.72));
      return out.set(rad * Math.cos(th), 0, rad * Math.sin(th));
    };
    const linePts = [];
    for (let s = 0; s <= 48; s++) { const p = at(s / 48, 0, new THREE.Vector3()); linePts.push(p.x, p.y, p.z); }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(linePts), 3));
    const lm = new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false });
    const line = new THREE.Line(lg, lm); line.frustumCulled = false;
    group.add(line);
    arms.push({ div: d, index: k, css: '#' + c.getHexString(), local: at(0.97, R * 0.08, new THREE.Vector3()), line, world: new THREE.Vector3() });
    d.juan.forEach((j, idx) => {
      const s = n === 1 ? 0.5 : (idx + 0.5) / n;
      const p = at(s, (idx % rows - (rows - 1) / 2) * R * 0.04, new THREE.Vector3());
      p.y = ga() * R * 0.008;
      const vv = Math.sqrt(Math.max(0, num(j.verses) || 0) / maxV);
      pos.set([p.x, p.y, p.z], i * 3);
      const k2 = 0.7 + 0.6 * vv;
      const cc = c.clone().lerp(new THREE.Color(1, 1, 1), 0.35 + 0.3 * vv);
      col.set([cc.r * k2, cc.g * k2, cc.b * k2], i * 3);
      size[i] = R * (0.06 + 0.11 * vv) * (rows === 3 ? 0.6 : rows === 2 ? 0.8 : 1);
      stars.push({ n: j.n, juan: j, div: d, arm: k, local: p, world: new THREE.Vector3(), sx: 0, sy: 0, vis: false });
      i++;
    });
  });
  const mat = pointMaterial(tex.star, { uPx: shared.uPx, maxPx: shared.maxPx, minPx: 3.2 * shared.uDpr.value, dim: 0 });
  const points = new THREE.Points(pointsGeo(pos, col, size), mat); points.frustumCulled = false;
  group.add(points);
  return { group, points, mat, stars, arms };
}

export { THREE };
