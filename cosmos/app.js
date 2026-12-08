// The sources as a cosmos: flight, level of detail, names, the card, language and read-aloud.
// Everything drawn comes from the feed at load time.
import { THREE, layoutSky, makeTextures, buildBody, buildBeacons, buildBackdrop, buildLinks, buildJuan } from './sky.js';
import { UI, pick, pickL, esc, fmt, num, yearSpan } from './text.js';

const FEED = 'https://mzjfnyjparfdeiohlxoa.supabase.co/functions/v1/tda-feed';
const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem('cosmos.' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('cosmos.' + k, v); } catch (e) { /* private mode */ } }
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- state ----------
const params = new URLSearchParams(location.search);
const S = {
  lang: (params.get('lang') === 'zh' || params.get('lang') === 'en') ? params.get('lang') : (store.get('lang') === 'zh' ? 'zh' : 'en'),
  speedExp: clamp(Number(store.get('speed')) || 0, -2, 2),
  reduced: !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches),
  small: Math.min(window.innerWidth, window.innerHeight) < 620,
  W: 1, H: 1, phone: false,
  yaw: 0, pitch: 0, vel: new THREE.Vector3(), lookVX: 0, lookVY: 0,
  keys: new Set(), hold: 0, flight: null, drift: null, pinned: null,
  focus: null, level: 'far', score: 99,
  hoverBody: null, hoverStar: null, sel: null,
  cardSig: '', cardShown: false, shiftX: 0, shiftY: 0,
  listOpen: false, frameMs: 16.7
};
const T = () => UI[S.lang];
let feed = null, sky = null, renderer = null, scene = null, camera = null, tex = null, backdrop = null, linksObj = null;
const shared = { uPx: { value: 1000 }, uDpr: { value: 1 }, uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, maxPx: 40 };
let resolveReady; const ready = new Promise((r) => { resolveReady = r; });
const debug = { flyTo: () => false, home: () => {}, nodes: [], camera: null, ready, stats: S, setLang: () => {} };
window.__cosmos = debug;

// ---------- messages ----------
function showMsg(text, retry) {
  $('msg').hidden = false; $('msg-t').textContent = text;
  const b = $('msg-b'); b.hidden = !retry; b.textContent = T().retry;
  $('msg').querySelector('.pulse').style.display = retry === undefined ? '' : 'none';
  b.onclick = retry || null;
}
let noteTimer = 0;
function note(text, ms) {
  const n = $('note'); n.textContent = text; n.hidden = false;
  clearTimeout(noteTimer); noteTimer = setTimeout(() => { n.hidden = true; }, ms || 4200);
}

// ---------- language ----------
function applyLang() {
  document.documentElement.lang = S.lang === 'zh' ? 'zh-Hant' : 'en';
  const t = T();
  document.querySelectorAll('[data-i]').forEach((el) => { const v = t[el.dataset.i]; if (typeof v === 'string') el.textContent = v; });
  $('l-en').setAttribute('aria-pressed', String(S.lang === 'en')); $('l-zh').setAttribute('aria-pressed', String(S.lang === 'zh'));
  $('b-help').setAttribute('aria-label', t.help); $('t-fwd').setAttribute('aria-label', t.forward); $('t-back').setAttribute('aria-label', t.back);
  $('b-list').title = t.sources; $('b-home').title = t.home; $('b-read').title = t.read;
  $('help-intro').textContent = t.help_intro; $('help-touch').textContent = t.help_touch;
  $('help-keys').innerHTML = t.help_keys.map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>').join('');
  applyProject();
  if (sky) { for (const b of sky.bodies) b.lmode = ''; buildList(); S.cardSig = ''; }
}
function applyProject() {
  const p = (feed && feed.project) || {};
  const short = pick(p.short, S.lang);
  const el = document.querySelector('title');
  if (short) {
    document.querySelectorAll('[data-name="short"]').forEach((e) => { e.textContent = short; });
    const tpl = S.lang === 'zh' ? T().title_tpl : ((el && el.dataset.tpl) || T().title_tpl);
    document.title = tpl.replace('{short}', short);
  }
  $('scope').textContent = pick(p.scope, S.lang);
}
function setLang(l) {
  if (l !== 'zh' && l !== 'en') return;
  S.lang = l; store.set('lang', l);
  const u = new URL(location.href);
  if (l === 'zh') u.searchParams.set('lang', 'zh'); else u.searchParams.delete('lang');
  history.replaceState(null, '', u);
  speechStop(); speech.spoken = null;
  applyLang();
}

// ---------- texts of a node ----------
const titleOf = (b) => pick(b.node.title, S.lang) || String(b.node.code || b.key);
function altTitle(b) {
  const t = b.node.title;
  if (!t || typeof t !== 'object') return '';
  const main = titleOf(b);
  const other = S.lang === 'zh' ? t.en : t.zh;
  return (typeof other === 'string' && other.trim() && other.trim() !== main) ? other.trim() : '';
}
const kindOf = (b) => pick(b.node.kind, S.lang) || (b.isWork ? T().kind_work : T().kind_satellite);
function periodOf(b) {
  const p = b.node.period;
  if (!p) return '';
  return pick(p.label, S.lang) || yearSpan(p.from, p.to);
}

// ---------- boot ----------
function boot() {
  applyLang();
  bindUi();
  try {
    renderer = new THREE.WebGLRenderer({ canvas: $('sky'), antialias: false, alpha: false, powerPreference: 'high-performance' });
  } catch (e) { renderer = null; }
  if (!renderer || !renderer.getContext()) { showMsg(T().no_webgl, null); return; }
  renderer.setClearColor(0x000000, 1);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(55, 1, 0.5, 30000);
  camera.rotation.order = 'YXZ';
  debug.camera = camera;
  tex = makeTextures();
  resize();
  window.addEventListener('resize', resize);
  loadFeed();
}

function loadFeed() {
  showMsg(T().loading);
  fetch(FEED, { credentials: 'omit' }).then((r) => { if (!r.ok) throw new Error('feed ' + r.status); return r.json(); }).then((j) => {
    if (!j || !Array.isArray(j.nodes) || !j.nodes.length) throw new Error('empty feed');
    feed = j; buildSky(); $('msg').hidden = true;
  }).catch((e) => { console.warn('cosmos feed:', e && e.message); showMsg(T().feed_fail, loadFeed); });
}

function buildSky() {
  sky = layoutSky(feed);
  const density = S.small ? 0.5 : 1;
  backdrop = buildBackdrop(tex, shared, density);
  scene.add(backdrop.far); scene.add(backdrop.dust);
  linksObj = buildLinks(sky, tex, shared, !S.reduced);
  scene.add(linksObj.group);
  for (const b of sky.bodies) scene.add(buildBody(b, tex, shared, density));
  scene.add(buildBeacons(sky.bodies, tex, shared));
  debug.nodes = sky.bodies; debug.flyTo = (key, level) => { const b = sky.byKey.get(key); if (!b) return false; flyTo(b, level || 'near'); return true; };
  debug.home = goHome; debug.setLang = setLang; debug.particles = sky.bodies.reduce((a, b) => a + b.count, 0);
  makeLabels(); buildList(); applyProject();
  const h = homePose();
  camera.position.copy(h.pos); camera.quaternion.copy(h.quat); syncAngles();
  startDrift(h);
  if (store.get('help') !== '1') openHelp(true);
  let first = true, last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); S.frameMs += ((now - last) - S.frameMs) * 0.05; last = now;
    frame(dt);
    if (first) { first = false; resolveReady(true); }
  });
}

function resize() {
  S.W = window.innerWidth; S.H = window.innerHeight; S.phone = S.W <= 760;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr); renderer.setSize(S.W, S.H, false);
  camera.aspect = S.W / S.H; camera.updateProjectionMatrix();
  shared.uDpr.value = dpr; shared.maxPx = (S.small ? 64 : 90) * dpr;
  shared.uPx.value = (S.H * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  if (sky) for (const b of sky.bodies) { b.mat.uniforms.uMaxPx.value = shared.maxPx; if (b.juan) b.juan.mat.uniforms.uMaxPx.value = shared.maxPx; }
  S.voX = -1;
}

// ---------- poses ----------
const tanV = () => Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
function fitDist(b) {
  const Rv = Math.max(b.R, 11);
  const aw = S.phone ? 1 : Math.max(0.5, 1 - 390 / S.W), ah = S.phone ? 0.58 : 1;
  return Rv * 1.12 / Math.min(tanV() * ah, tanV() * camera.aspect * aw);
}
const _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);
function lookQuat(from, to, out) { _m.lookAt(from, to, _up); return out.setFromRotationMatrix(_m); }
function homePose() {
  const out = S.W / S.H < 0.8 ? new THREE.Vector3(-0.66, 0.7, 0.26).normalize() : new THREE.Vector3(0.1, 0.2, 1).normalize();
  const quat = lookQuat(out, new THREE.Vector3(0, 0, 0), new THREE.Quaternion());
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat), up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
  const tv = tanV() * 0.84, th = tanV() * camera.aspect * 0.9;
  // fit every body in the frame: center the group as seen from here, then back off until it fits
  const look = sky.center.clone(), pos = new THREE.Vector3(), p = new THREE.Vector3();
  let D = 1500;
  for (let it = 0; it < 6; it++) {
    pos.copy(look).addScaledVector(out, D);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const b of sky.bodies) {
      p.subVectors(b.pos, pos);
      const r = b.isWork ? b.R : b.R + 6, depth = Math.max(1, -p.dot(out)), x = p.dot(right), y = p.dot(up);
      x0 = Math.min(x0, (x - r) / depth); x1 = Math.max(x1, (x + r) / depth);
      y0 = Math.min(y0, (y - r) / depth); y1 = Math.max(y1, (y + r) / depth);
    }
    look.addScaledVector(right, (x0 + x1) / 2 * D).addScaledVector(up, (y0 + y1) / 2 * D);
    D *= Math.max(0.5, Math.min(2, Math.max((x1 - x0) / 2 / th, (y1 - y0) / 2 / tv)));
  }
  pos.copy(look).addScaledVector(out, D);
  return { pos, quat, look, dist: D };
}
function syncAngles() {
  const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  S.yaw = e.y; S.pitch = clamp(e.x, -1.5, 1.5);
}

// ---------- flight ----------
function startDrift(h) { S.drift = S.reduced ? null : { t: 0, home: h, off: h.pos.clone().sub(h.look) }; S.pinned = null; }
function userTookOver() { S.drift = null; if (S.flight) { S.flight = null; syncAngles(); } }
function goHome() {
  const h = homePose();
  startFlight(h.pos, h.look, () => { camera.quaternion.copy(h.quat); syncAngles(); startDrift(h); });
  S.pinned = null; S.sel = null;
}
function startFlight(toPos, lookAt, done) {
  const dist = camera.position.distanceTo(toPos);
  const dur = S.reduced ? 0.45 : clamp(1.1 + 0.55 * Math.log2(1 + dist / 120), 1.3, 3.8);
  const side = new THREE.Vector3().subVectors(toPos, camera.position).cross(_up);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize().multiplyScalar(S.reduced ? 0 : dist * 0.07);
  S.flight = { t: 0, dur, p0: camera.position.clone(), q0: camera.quaternion.clone(), p1: toPos.clone(), look: lookAt.clone(), side, done };
  S.drift = null; S.vel.set(0, 0, 0); S.lookVX = S.lookVY = 0;
}
function flyTo(b, level) {
  const inside = level === 'inside' && b.isWork;
  const D = fitDist(b) * (inside ? 1.1 : 1.9);
  const v = new THREE.Vector3().subVectors(camera.position, b.pos);
  if (v.lengthSq() < 1) v.set(0, 0, 1);
  v.normalize();
  const out = v.clone();
  if (b.isWork) {
    const p = b.pole.clone(); if (p.dot(v) < 0) p.negate();
    const vp = v.clone().addScaledVector(p, -v.dot(p)); if (vp.lengthSq() < 1e-4) vp.set(1, 0, 0); vp.normalize();
    if (inside) out.copy(p).multiplyScalar(0.93).addScaledVector(vp, 0.37); else out.copy(p).multiplyScalar(0.72).addScaledVector(vp, 0.69);
    out.normalize();
    if (Math.abs(out.y) > 0.9) { out.y *= 0.8; out.z += 0.4 * (out.z < 0 ? -1 : 1); out.normalize(); }
  }
  const toPos = b.pos.clone().addScaledVector(out, D);
  S.pinned = b;
  startFlight(toPos, b.pos, null);
}
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
function stepFlight(dt) {
  const f = S.flight; f.t += dt / f.dur;
  const t = Math.min(1, f.t), e = t * t * t * (t * (6 * t - 15) + 10);
  camera.position.lerpVectors(f.p0, f.p1, e).addScaledVector(f.side, Math.sin(Math.PI * e));
  lookQuat(camera.position, f.look, _q);
  camera.quaternion.copy(f.q0).slerp(_q, smooth(0, 0.72, t));
  if (t >= 1) { S.flight = null; camera.quaternion.copy(_q); syncAngles(); if (f.done) f.done(); }
}
function terminalSpeed() {
  let ds = 1e9;
  for (const b of sky.bodies) ds = Math.min(ds, b.dist - b.R * 0.5);
  return Math.pow(2, S.speedExp) * clamp(ds * 0.85, 7, 650);
}
function stepManual(dt) {
  const k = S.keys; let fx = 0, fy = 0, fz = 0;
  if (k.has('KeyW') || k.has('ArrowUp')) fz -= 1;
  if (k.has('KeyS') || k.has('ArrowDown')) fz += 1;
  if (k.has('KeyA') || k.has('ArrowLeft')) fx -= 1;
  if (k.has('KeyD') || k.has('ArrowRight')) fx += 1;
  if (k.has('KeyQ') || k.has('Space')) fy -= 1;
  if (k.has('KeyE') || k.has('ShiftLeft') || k.has('ShiftRight')) fy += 1;
  fz -= S.hold;
  if (fx || fy || fz) {
    userTookOver();
    _v.set(fx, fy, fz).normalize().applyQuaternion(camera.quaternion);
    S.vel.addScaledVector(_v, terminalSpeed() * 2.6 * dt);
  }
  if (S.drift) {
    const d = S.drift; d.t += dt;
    const a = 0.2 * Math.sin(d.t * 0.05), c = Math.cos(a), s = Math.sin(a);
    camera.position.set(d.off.x * c + d.off.z * s, d.off.y + Math.sin(d.t * 0.037) * d.home.dist * 0.035, -d.off.x * s + d.off.z * c).add(d.home.look);
    lookQuat(camera.position, d.home.look, camera.quaternion);
    syncAngles();
    return;
  }
  S.vel.multiplyScalar(Math.exp(-2.6 * dt));
  if (S.vel.lengthSq() < 1e-5) S.vel.set(0, 0, 0);
  camera.position.addScaledVector(S.vel, dt);
  if (!pointers.size && (Math.abs(S.lookVX) > 1e-4 || Math.abs(S.lookVY) > 1e-4)) {
    S.yaw += S.lookVX * dt; S.pitch = clamp(S.pitch + S.lookVY * dt, -1.5, 1.5);
    const dmp = Math.exp(-7 * dt); S.lookVX *= dmp; S.lookVY *= dmp;
  }
  camera.rotation.set(S.pitch, S.yaw, 0, 'YXZ');
}

// ---------- level of detail ----------
function updateFocus() {
  let best = null, bs = 1e9;
  for (const b of sky.bodies) {
    b.dist = camera.position.distanceTo(b.pos);
    b.score = b.dist / fitDist(b);
    if (b.score < bs) { bs = b.score; best = b; }
  }
  if (S.pinned) {
    if (!S.flight && S.pinned.score > 3.4) S.pinned = null; else { best = S.pinned; bs = best.score; }
  } else if (S.focus && S.focus !== best && S.focus.score * 0.82 < bs) { best = S.focus; bs = best.score; }
  const prev = S.level, h = 1.07;
  const lim = (v, name) => bs < v * (prev === name || rank(prev) > rank(name) ? h : 1);
  let level = 'far';
  if (lim(1.35, 'inside')) level = 'inside'; else if (lim(3.0, 'near')) level = 'near'; else if (lim(8, 'approaching')) level = 'approaching';
  if (S.focus !== best) { S.hoverStar = null; if (S.sel && S.sel.body !== best) S.sel = null; }
  if (S.drift) level = 'far'; // the whole-sky view shows names only
  S.focus = level === 'far' ? null : best; S.level = level; S.score = bs;
  if (S.focus && (level === 'near' || level === 'inside')) loadDetail(S.focus);
}
function rank(l) { return { far: 0, approaching: 1, near: 2, inside: 3 }[l] || 0; }

function loadDetail(b) {
  if (b.detailState) return;
  b.detailState = 'loading';
  fetch(FEED + '?n=' + encodeURIComponent(b.key), { credentials: 'omit' }).then((r) => { if (!r.ok) throw new Error('detail ' + r.status); return r.json(); }).then((j) => {
    if (Array.isArray(j)) j = j[0] && (j[0].j || j[0]);
    b.detail = (j && typeof j === 'object') ? j : {};
    b.detailState = 'ok';
    if (b.isWork) {
      const ju = buildJuan(b, b.detail, tex, shared);
      if (ju) { b.juan = ju; ju.op = 0; b.spin.add(ju.group); makeArmLabels(b); }
    }
    S.cardSig = '';
  }).catch((e) => { console.warn('cosmos detail:', e && e.message); b.detailState = 'err'; S.cardSig = ''; setTimeout(() => { if (b.detailState === 'err') b.detailState = ''; }, 15000); });
}

function updateJuan(dt) {
  for (const b of sky.works) {
    const ju = b.juan; if (!ju) continue;
    const target = (S.focus === b && S.score < 1.75) ? 1 : 0;
    if (ju.op === target) continue;
    ju.op = clamp(ju.op + (target > ju.op ? 1 : -1) * dt / (S.reduced ? 0.05 : 0.9), 0, 1);
    ju.mat.uniforms.uDim.value = ju.op;
    b.mat.uniforms.uDim.value = 1 - 0.62 * ju.op;
    b.coreSprite.material.opacity = 0.5 * (1 - 0.6 * ju.op);
    for (const a of ju.arms) a.line.material.opacity = 0.13 * ju.op;
    ju.group.visible = ju.op > 0;
  }
}

// ---------- names over the sky ----------
function makeLabels() {
  const host = $('labels'); host.textContent = '';
  for (const b of sky.bodies) {
    const el = document.createElement('button');
    el.className = 'lb ' + (b.isWork ? 'work' : 'sat'); el.type = 'button'; el.style.display = 'none'; el.tabIndex = -1;
    el.addEventListener('click', () => { clickBody(b); el.blur(); });
    host.appendChild(el);
    b.el = el; b.lmode = ''; b.shown = false; b.lw = 80; b.lh = 18;
  }
}
function makeArmLabels(b) {
  for (const a of b.juan.arms) {
    const el = document.createElement('div'); el.className = 'lb arm'; el.style.display = 'none'; el.style.color = a.css;
    $('labels').appendChild(el); a.el = el; a.lang = '';
  }
}
function labelHtml(b, mode) {
  let h = '';
  if (b.isWork && b.node.seal) h += '<span class="seal" style="background:' + b.css + '">' + esc(b.node.seal) + '</span>';
  h += '<span class="nm">' + esc(titleOf(b)) + '</span>';
  if (mode === 'full') {
    const bits = [altTitle(b), kindOf(b), periodOf(b)].filter(Boolean);
    if (bits.length) h += '<span class="sub">' + esc(bits.join(' · ')) + '</span>';
  }
  return h;
}
const _proj = new THREE.Vector3();
function project(world, out) {
  _proj.copy(world).applyMatrix4(camera.matrixWorldInverse);
  const depth = -_proj.z;
  _proj.applyMatrix4(camera.projectionMatrix);
  out.x = (_proj.x * 0.5 + 0.5) * S.W; out.y = (-_proj.y * 0.5 + 0.5) * S.H; out.d = depth;
  return out;
}
const cands = [], rects = [];
function updateLabels() {
  const pxu = shared.uPx.value / shared.uDpr.value;
  const satRange = S.small ? 420 : 620;
  cands.length = 0;
  for (const b of sky.bodies) {
    b.want = false;
    const p = project(b.pos, b.scr || (b.scr = { x: 0, y: 0, d: 0 }));
    if (p.d < 2) continue;
    b.spx = b.R * pxu / p.d;
    if (p.x < -60 || p.x > S.W + 60 || p.y < -40 || p.y > S.H + 40) continue;
    let a = 1;
    if (b === S.focus) a = S.level === 'inside' ? 0 : 1;
    else if (!b.isWork) a = 1 - smooth(satRange * 0.6, satRange, b.dist);
    else if (S.level === 'inside') a = 0.5;
    if (a <= 0.02) continue;
    b.alpha = a;
    b.prio = (b === S.focus ? 1e7 : 0) + (b === S.hoverBody ? 1e6 : 0) + (b.isWork ? 1e4 + b.R : 0) + 5e3 / (1 + b.dist * 0.01);
    cands.push(b);
  }
  cands.sort((x, y) => y.prio - x.prio);
  rects.length = 0;
  // a name never sits on the heart of another body, so the body itself stays clickable
  for (const b of cands) { const h = b === S.focus ? clamp(b.spx * 0.45, 12, 70) : 11; rects.push(b.scr.x - h, b.scr.y - h, 2 * h, 2 * h); }
  const max = S.small ? 14 : 30; let shown = 0;
  for (const b of cands) {
    if (shown >= max) break;
    const mode = (b === S.focus && S.level !== 'far') ? 'full' : 'name';
    if (b.lmode !== mode + S.lang) {
      b.el.innerHTML = labelHtml(b, mode); b.lmode = mode + S.lang;
      const was = b.el.style.display; b.el.style.display = '';
      b.lw = b.el.offsetWidth; b.lh = b.el.offsetHeight; b.el.style.display = was;
    }
    const off = Math.max(b === S.focus ? 76 : 16, Math.min(b.spx * (b.isWork ? 0.62 : 1.2), 110) + 5);
    let x = b.scr.x - b.lw / 2, y = b.scr.y + off, ok = free(x, y, b.lw, b.lh);
    if (!ok) { y = b.scr.y - off - b.lh; ok = free(x, y, b.lw, b.lh); }
    if (!ok) { x = b.scr.x + off * 0.8 + 4; y = b.scr.y - b.lh / 2; ok = free(x, y, b.lw, b.lh); }
    if (!ok) { x = b.scr.x - off * 0.8 - 4 - b.lw; ok = free(x, y, b.lw, b.lh); }
    if (!ok && b === S.focus) { x = b.scr.x - b.lw / 2; y = b.scr.y + off; }
    if (!ok && b !== S.focus) continue;
    x = clamp(x, 4, Math.max(4, S.W - b.lw - 4));
    rects.push(x, y, b.lw, b.lh); shown++;
    b.want = true; b.lx = x; b.ly = y;
  }
  for (const b of sky.bodies) {
    if (b.want) {
      if (!b.shown) { b.el.style.display = ''; b.shown = true; }
      b.el.style.transform = 'translate3d(' + b.lx.toFixed(1) + 'px,' + b.ly.toFixed(1) + 'px,0)';
      b.el.style.opacity = b.alpha.toFixed(2);
    } else if (b.shown) { b.el.style.display = 'none'; b.shown = false; }
  }
}
function free(x, y, w, h) {
  for (let i = 0; i < rects.length; i += 4) {
    if (x < rects[i] + rects[i + 2] + 4 && x + w + 4 > rects[i] && y < rects[i + 1] + rects[i + 3] + 2 && y + h + 2 > rects[i + 1]) return false;
  }
  return true;
}

const _scr = { x: 0, y: 0, d: 0 };
function updateStars() {
  const tip = $('tip'), ring = $('ring');
  let shownTip = null;
  for (const b of sky.works) {
    const ju = b.juan; if (!ju) continue;
    const on = ju.op > 0.3 && b === S.focus;
    for (const a of ju.arms) {
      if (!on) { if (a.shown) { a.el.style.display = 'none'; a.shown = false; } continue; }
      if (a.lang !== S.lang) { a.el.textContent = pick(a.div.name, S.lang) || pick(a.div.plain, S.lang) || String(a.div.section || ''); a.lang = S.lang; }
      a.world.copy(a.local).applyMatrix4(b.spin.matrixWorld);
      const p = project(a.world, _scr);
      if (p.d < 2) { if (a.shown) { a.el.style.display = 'none'; a.shown = false; } continue; }
      if (!a.shown) { a.el.style.display = ''; a.shown = true; }
      a.el.style.transform = 'translate3d(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px,0) translate(-50%,-50%)';
      a.el.style.opacity = (ju.op * 0.9).toFixed(2);
    }
    if (!on) continue;
    for (const s of ju.stars) {
      s.world.copy(s.local).applyMatrix4(b.spin.matrixWorld);
      const p = project(s.world, _scr);
      s.vis = p.d > 2; s.sx = p.x; s.sy = p.y;
    }
  }
  const sel = S.sel && S.sel.body === S.focus && S.sel.body.juan && S.sel.body.juan.op > 0.3 ? S.sel.star : null;
  if (sel && sel.vis) { ring.hidden = false; ring.style.left = sel.sx.toFixed(1) + 'px'; ring.style.top = sel.sy.toFixed(1) + 'px'; } else ring.hidden = true;
  shownTip = (S.hoverStar && S.hoverStar.vis && S.focus && S.focus.juan && S.focus.juan.op > 0.3) ? S.hoverStar : sel;
  if (shownTip && shownTip.vis) {
    if (tip.dataset.k !== S.lang + shownTip.n + S.focus.key) { tip.innerHTML = starHtml(shownTip); tip.dataset.k = S.lang + shownTip.n + S.focus.key; }
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = shownTip.sx + 16, y = shownTip.sy + 14;
    if (x + w > S.W - 8) x = shownTip.sx - w - 16;
    if (y + h > S.H - 8) y = shownTip.sy - h - 14;
    tip.style.transform = 'translate3d(' + Math.max(8, x).toFixed(0) + 'px,' + Math.max(8, y).toFixed(0) + 'px,0)';
  } else { tip.hidden = true; }
}
function juanLine(j) {
  const t = j.title || {};
  const zh = typeof t.zh === 'string' ? t.zh.trim() : '';
  const main = S.lang === 'zh' ? (zh || pick(t, 'zh')) : (zh || pick(t, 'en'));
  return { n: j.n, main, gloss: pick(j.gloss, S.lang) || (zh ? '' : ''), years: yearSpan(j.from, j.to) };
}
function starHtml(s) {
  const l = juanLine(s.juan), t = T();
  let h = '<i>' + esc(pick(s.div.name, S.lang)) + (l.n != null ? ' · ' + esc(t.juan_n.replace('{n}', l.n)) : '') + (l.years ? ' · ' + esc(l.years) : '') + '</i>';
  if (l.main) h += '<b>' + esc(l.main) + '</b>';
  if (l.gloss) h += '<span>' + esc(l.gloss) + '</span>';
  const v = num(s.juan.verses); if (v) h += '<span>' + fmt(v) + ' ' + esc(t.verses) + '</span>';
  return h;
}

// ---------- the card ----------
function updateCard() {
  const card = $('card'), b = S.focus;
  if (!b) { if (S.cardShown) { card.hidden = true; S.cardShown = false; S.cardSig = ''; } return; }
  const lvl = S.level === 'inside' ? 3 : S.level === 'near' ? 2 : 1;
  const sig = [b.key, lvl, S.lang, b.detailState || '', S.sel && S.sel.body === b ? 's' : ''].join('|');
  if (sig === S.cardSig) return;
  const same = S.cardSig.split('|')[0] === b.key;
  const old = card.querySelector('.scroll'), keep = same && old ? old.scrollTop : 0;
  const open = new Set(); card.querySelectorAll('details[open]').forEach((d) => open.add(d.dataset.k));
  S.cardSig = sig;
  card.innerHTML = '<div class="scroll">' + cardHtml(b, lvl, same ? open : null) + '</div>';
  card.hidden = false; S.cardShown = true;
  card.querySelector('.scroll').scrollTop = keep;
  markSel(false);
}
function relWord(label) { const t = T(); return (t.rel && t.rel[label]) || label || ''; }
function cardHtml(b, lvl, open) {
  const t = T(), n = b.node; let h = '';
  h += '<div class="head">' + (b.isWork && n.seal ? '<div class="seal" style="background:' + b.css + '">' + esc(n.seal) + '</div>' : '<div class="seal orb" style="background:' + b.css + ';box-shadow:0 0 14px ' + b.css + '"></div>');
  h += '<div><h2>' + esc(titleOf(b)) + '</h2>';
  const alt = altTitle(b); if (alt) h += '<div class="alt">' + esc(alt) + '</div>';
  h += '<div class="kind">' + esc(kindOf(b)) + '</div></div></div>';
  const rows = [];
  const per = periodOf(b); if (per) rows.push([t.period, per]);
  const who = [pick(n.creator, S.lang), n.created != null && String(n.created).trim() ? String(n.created).trim() : ''].filter(Boolean).join(', ');
  if (who) rows.push([b.isWork ? t.created_by : t.reference, who]);
  if (lvl >= 2) { const src = pick(n.source, S.lang); if (src) rows.push([t.text_source, src]); }
  if (rows.length) h += '<dl>' + rows.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>').join('') + '</dl>';
  if (lvl < 2) return h;
  const short = pick(n.short, S.lang); if (short) h += '<p class="lead">' + esc(short) + '</p>';
  const bg = pick(n.background, S.lang);
  if (bg) h += '<h3>' + esc(t.background) + '</h3><p class="bg" style="margin-top:0">' + esc(bg) + '</p>';
  const st = statList(b);
  if (st.length) h += '<h3>' + esc(t.holds) + '</h3><div class="stats">' + st.map((s) => '<div class="stat"><b>' + esc(s[0]) + '</b>' + esc(s[1]) + '</div>').join('') + '</div>';
  if (b.isWork && lvl === 2 && n.has_toc) h += '<button class="btn go" data-act="enter">' + esc(t.enter) + '</button>';
  if (b.links.length) {
    h += '<h3>' + esc(t.linked) + '</h3><div class="links">';
    for (const l of b.links) {
      h += '<button data-fly="' + esc(l.other.key) + '" style="color:' + l.other.css + '"><span class="dot"></span><span class="nm" style="color:var(--ink)">' + esc(titleOf(l.other)) + '</span><span class="rl">' + esc(relWord(l.label || l.kind)) + (l.n ? ' · ' + fmt(l.n) : '') + '</span></button>';
    }
    h += '</div>';
  }
  if (b.detailState === 'loading') h += '<div class="quiet">' + esc(t.detail_loading) + '</div>';
  else if (b.detailState === 'err') h += '<div class="quiet err">' + esc(t.detail_fail) + '</div>';
  if (lvl < 3 || b.detailState !== 'ok') return h;
  const d = b.detail || {};
  const divs = Array.isArray(d.divisions) ? d.divisions.filter((x) => x && Array.isArray(x.juan) && x.juan.length) : [];
  if (divs.length) {
    h += '<h3>' + esc(t.toc) + '</h3>';
    divs.forEach((dv, k) => {
      const name = pick(dv.name, S.lang) || pick(dv.plain, S.lang) || String(dv.section || '');
      const altn = S.lang === 'zh' ? '' : (dv.name && typeof dv.name.zh === 'string' ? dv.name.zh : '');
      const arm = b.juan && b.juan.arms[k];
      const isOpen = open ? open.has(String(k)) : false;
      h += '<details data-k="' + k + '"' + (isOpen ? ' open' : '') + '><summary>' + (arm ? '<span class="sw" style="color:' + arm.css + '"></span>' : '') + '<span>' + esc(name) + (altn && altn !== name ? ' ' + esc(altn) : '') + '</span><small>' + fmt(dv.juan.length) + ' ' + esc(t.juan) + '</small></summary>';
      const about = pick(dv.about, S.lang) || pick(dv.plain, S.lang); if (about) h += '<p class="about">' + esc(about) + '</p>';
      for (const j of dv.juan) {
        const l = juanLine(j);
        h += '<button class="juan" data-juan="' + esc(j.n) + '"><span class="n">' + esc(l.n == null ? '' : l.n) + '</span><span><span class="t">' + esc(l.main) + '</span>' + (l.years ? '<span class="y">' + esc(l.years) + '</span>' : '') + '</span>' + (l.gloss ? '<span class="g">' + esc(l.gloss) + '</span>' : '') + '</button>';
      }
      h += '</details>';
    });
  }
  const start = Array.isArray(d.start) ? d.start.filter((s) => s && (s.juan != null || s.why)) : [];
  if (start.length) {
    h += '<h3>' + esc(t.start) + '</h3>';
    for (const s of start) {
      const why = pick(s.why, S.lang);
      h += '<button class="juan" data-juan="' + esc(s.juan == null ? '' : s.juan) + '"><span class="n">' + esc(s.juan == null ? '' : s.juan) + '</span><span class="g" style="grid-column:2;color:var(--ink)">' + esc(why) + '</span></button>';
    }
  }
  const ex = Array.isArray(d.examples) ? d.examples.filter((e) => e && pick(e.q, S.lang)) : [];
  if (ex.length) {
    h += '<h3>' + esc(t.examples) + '</h3>';
    for (const e of ex) {
      const a = pick(e.a, S.lang), refs = Array.isArray(e.refs) ? e.refs.filter(Boolean) : [];
      h += '<div class="qa"><div class="q">' + esc(pick(e.q, S.lang)) + '</div>' + (a ? '<div class="a">' + esc(a) + '</div>' : '') + (refs.length ? '<div class="r">' + esc(t.refs) + ': ' + esc(refs.join(', ')) + '</div>' : '') + '</div>';
    }
  }
  return h;
}
function statList(b) {
  const s = b.node.stats, t = T(), out = [];
  if (!s || typeof s !== 'object') return out;
  const v = (k) => { const x = num(s[k]); return x && x > 0 ? x : 0; };
  if (b.isWork) {
    if (v('juan')) out.push([fmt(v('juan')), t.juan + (v('juan_loaded') && v('juan_loaded') < v('juan') ? ' (' + fmt(v('juan_loaded')) + ' ' + t.loaded + ')' : '')]);
    else if (v('juan_loaded')) out.push([fmt(v('juan_loaded')), t.juan]);
    if (v('verses')) out.push([fmt(v('verses')), t.verses]);
    if (v('chars')) out.push([fmt(v('chars')), t.chars]);
    if (v('names')) out.push([fmt(v('names')), t.names]);
    if (v('tables')) out.push([fmt(v('tables')), t.tables]);
    if (v('pct_translated')) out.push([fmt(Math.round(v('pct_translated') * 10) / 10) + '%', t.translated]);
  } else {
    if (v('rows')) out.push([fmt(v('rows')), t.rows]);
    if (v('links')) out.push([fmt(v('links')), t.links]);
  }
  return out;
}
function markSel(scroll) {
  const card = $('card');
  card.querySelectorAll('.juan.sel').forEach((e) => e.classList.remove('sel'));
  if (!S.sel || S.sel.body !== S.focus) return;
  const el = card.querySelector('details .juan[data-juan="' + CSS.escape(String(S.sel.star.n)) + '"]');
  if (!el) return;
  el.classList.add('sel');
  if (scroll) { el.closest('details').open = true; el.scrollIntoView({ block: 'nearest', behavior: S.reduced ? 'auto' : 'smooth' }); }
}
function selectJuan(b, n, fromCard) {
  if (!b.juan) return;
  const star = b.juan.stars.find((s) => String(s.n) === String(n));
  if (!star) return;
  S.sel = { body: b, star };
  if (S.focus !== b || S.score > 1.6) flyTo(b, 'inside');
  S.cardSig = S.cardSig + '!';
  updateCard(); markSel(!fromCard);
}

// ---------- the list of bodies ----------
function buildList() {
  const t = T(), host = $('list'); let h = '<h3>' + esc(t.works) + '</h3>';
  const item = (b) => '<button data-fly="' + esc(b.key) + '" style="color:' + b.css + '"><span class="dot"></span><span class="nm" style="color:var(--ink)">' + esc(titleOf(b)) + '</span>' + (b.isWork && b.years ? '<span class="yr">' + esc(yearSpan(b.years[0], b.years[1])) + '</span>' : '') + '</button>';
  for (const b of sky.works) h += item(b);
  const groups = new Map();
  for (const b of sky.sats) { const k = kindOf(b); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(b); }
  if (groups.size) h += '<h3>' + esc(t.satellites) + '</h3>';
  [...groups.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)).forEach(([k, arr]) => {
    h += '<h4>' + esc(k) + '</h4>';
    arr.sort((a, b) => (num(b.node.size) || 0) - (num(a.node.size) || 0));
    for (const b of arr) h += item(b);
  });
  host.innerHTML = h;
}
function toggleList(v) {
  S.listOpen = v == null ? !S.listOpen : v;
  $('list').hidden = !S.listOpen; $('b-list').setAttribute('aria-expanded', String(S.listOpen));
}

// ---------- help ----------
function openHelp() { $('help').hidden = false; $('help-go').focus({ preventScroll: true }); }
function closeHelp() { if ($('help').hidden) return; $('help').hidden = true; store.set('help', '1'); $('sky').focus({ preventScroll: true }); }

// ---------- read-aloud ----------
const speech = { ok: 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function', on: false, voices: [], spoken: null, timer: 0, warned: '' };
function loadVoices() { try { speech.voices = window.speechSynthesis.getVoices() || []; } catch (e) { speech.voices = []; } }
function voiceFor(l) {
  const prefs = l === 'zh' ? ['zh-tw', 'zh-hant', 'zh-hk', 'zh-cn', 'zh', 'cmn', 'yue'] : l === 'en' ? ['en-us', 'en-gb', 'en'] : [String(l).toLowerCase()];
  for (const p of prefs) {
    const m = speech.voices.filter((v) => String(v.lang || '').replace('_', '-').toLowerCase().startsWith(p));
    if (m.length) return m.find((v) => v.localService) || m[0];
  }
  return null;
}
function speechStop() { clearTimeout(speech.timer); if (speech.ok) { try { window.speechSynthesis.cancel(); } catch (e) { /* nothing to stop */ } } }
function speakBody(b) {
  speechStop();
  const parts = [pickL(b.node.title, S.lang), pickL(b.node.short, S.lang), pickL(b.node.background, S.lang)].filter((p) => p[0]);
  if (!parts[0]) return;
  speech.timer = setTimeout(() => {
    if (!speech.voices.length) loadVoices();
    let missing = false;
    for (const [text, l] of parts) {
      const u = new SpeechSynthesisUtterance(text);
      const v = voiceFor(l);
      if (v) { u.voice = v; u.lang = v.lang; }
      else if (!speech.voices.length) u.lang = l === 'zh' ? 'zh-TW' : l === 'en' ? 'en-US' : l;
      else { missing = true; continue; }
      u.rate = 0.96;
      try { window.speechSynthesis.speak(u); } catch (e) { missing = true; }
    }
    if (missing && speech.warned !== S.lang) { speech.warned = S.lang; note(T().no_voice, 6000); }
  }, 80);
}
function updateSpeech() {
  if (!speech.ok || !speech.on) return;
  const near = S.focus && (S.level === 'near' || S.level === 'inside') ? S.focus.key : null;
  if (near === speech.spoken) return;
  if (!near) { speechStop(); speech.spoken = null; return; }
  if (S.flight) return;
  speech.spoken = near; speakBody(S.focus);
}

// ---------- input ----------
const pointers = new Map();
let pinch = 0, moved = 0, downAt = 0;
function rayDir(x, y, out) {
  out.set((x / S.W) * 2 - 1, -(y / S.H) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
  return out;
}
function pickBody(x, y) {
  let best = null, bd = 1e9;
  for (const b of sky.bodies) {
    if (!b.scr || b.scr.d < 2) continue;
    const d = Math.hypot(b.scr.x - x, b.scr.y - y), r = Math.max(S.small ? 22 : 16, Math.min(b.spx * 0.75, 150));
    if (d < r && d < bd) { bd = d; best = b; }
  }
  return best;
}
function pickStar(x, y) {
  const b = S.focus;
  if (!b || !b.juan || b.juan.op < 0.5) return null;
  let best = null, bd = S.small ? 24 : 15;
  for (const s of b.juan.stars) { if (!s.vis) continue; const d = Math.hypot(s.sx - x, s.sy - y); if (d < bd) { bd = d; best = s; } }
  return best;
}
function clickBody(b) {
  const inside = S.focus === b && (S.level === 'near' || S.level === 'inside') && b.isWork && b.node.has_toc;
  flyTo(b, inside ? 'inside' : 'near');
  if (S.phone) toggleList(false);
}
function bindUi() {
  const cv = $('sky');
  cv.addEventListener('pointerdown', (e) => {
    cv.focus({ preventScroll: true });
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { moved = 0; downAt = performance.now(); S.lookVX = S.lookVY = 0; }
    if (pointers.size === 2) { const p = [...pointers.values()]; pinch = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); moved = 99; }
    cv.classList.add('drag');
  });
  cv.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) {
      if (!sky || e.pointerType === 'touch') return;
      S.hoverStar = pickStar(e.clientX, e.clientY);
      S.hoverBody = S.hoverStar ? null : pickBody(e.clientX, e.clientY);
      cv.classList.toggle('point', !!(S.hoverStar || S.hoverBody));
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (!sky) return;
    if (pointers.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved < 5) return;
      userTookOver();
      const k = 2 * Math.atan(tanV()) / S.H;
      S.yaw += dx * k; S.pitch = clamp(S.pitch + dy * k, -1.5, 1.5);
      S.lookVX = S.lookVX * 0.6 + (dx * k / 0.016) * 0.4; S.lookVY = S.lookVY * 0.6 + (dy * k / 0.016) * 0.4;
    } else if (pointers.size === 2) {
      const q = [...pointers.values()], d = Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y);
      if (pinch > 0) {
        userTookOver();
        rayDir((q[0].x + q[1].x) / 2, (q[0].y + q[1].y) / 2, _v2);
        S.vel.addScaledVector(_v2, ((d - pinch) / 90) * terminalSpeed());
      }
      pinch = d;
    }
  });
  const up = (e) => {
    const had = pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = 0;
    if (!pointers.size) cv.classList.remove('drag');
    if (!had || !sky || e.type === 'pointercancel') return;
    if (performance.now() - downAt > 120) { /* a held drag keeps no fling */ if (moved < 5) S.lookVX = S.lookVY = 0; }
    if (moved < 5 && !pointers.size) {
      const s = pickStar(e.clientX, e.clientY);
      if (s) { selectJuan(S.focus, s.n, false); return; }
      const b = pickBody(e.clientX, e.clientY);
      if (b) clickBody(b); else if (S.sel) { S.sel = null; S.cardSig += '!'; }
    }
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!sky) return;
    userTookOver();
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const amt = -clamp(e.deltaY * unit, -240, 240) / 100;
    S.vel.addScaledVector(rayDir(e.clientX, e.clientY, _v2), amt * terminalSpeed() * 0.85);
  }, { passive: false });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    const tg = e.target, tag = tg && tg.tagName;
    if (e.key === 'Escape') { closeHelp(); toggleList(false); return; }
    if (!$('help').hidden) { if (e.key === 'Enter') closeHelp(); return; }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!sky) return;
    const fly = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight'];
    if (fly.includes(e.code)) {
      if (e.code === 'Space' && tag === 'BUTTON') return;
      if (tg && tg.closest && tg.closest('#card, #list') && e.code.startsWith('Arrow')) return;
      S.keys.add(e.code); if (e.code !== 'ShiftLeft' && e.code !== 'ShiftRight') e.preventDefault();
      return;
    }
    if (e.key === '[') setSpeed(S.speedExp - 0.25);
    else if (e.key === ']') setSpeed(S.speedExp + 0.25);
    else if (e.code === 'KeyH') goHome();
    else if (/^Digit[1-9]$/.test(e.code)) { const b = sky.works[Number(e.code.slice(5)) - 1]; if (b) flyTo(b, 'near'); }
  });
  window.addEventListener('keyup', (e) => S.keys.delete(e.code));
  window.addEventListener('blur', () => { S.keys.clear(); S.hold = 0; });

  $('l-en').onclick = () => setLang('en'); $('l-zh').onclick = () => setLang('zh');
  $('b-home').onclick = (e) => { if (sky) goHome(); e.currentTarget.blur(); };
  $('b-list').onclick = (e) => { toggleList(); e.currentTarget.blur(); };
  $('b-help').onclick = () => openHelp();
  $('help-go').onclick = closeHelp;
  $('help').addEventListener('click', (e) => { if (e.target === $('help')) closeHelp(); });
  $('list').addEventListener('click', (e) => { const b = e.target.closest('[data-fly]'); if (b && sky) { const t = sky.byKey.get(b.dataset.fly); if (t) { flyTo(t, 'near'); if (S.phone) toggleList(false); } } });
  $('card').addEventListener('click', (e) => {
    if (!sky) return;
    const f = e.target.closest('[data-fly]'), j = e.target.closest('[data-juan]'), a = e.target.closest('[data-act]');
    if (f) { const t = sky.byKey.get(f.dataset.fly); if (t) flyTo(t, 'near'); }
    else if (j && S.focus && j.dataset.juan !== '') selectJuan(S.focus, j.dataset.juan, !!j.closest('details'));
    else if (a && S.focus) flyTo(S.focus, 'inside');
  });
  const spd = $('spd');
  spd.value = String(S.speedExp); setSpeed(S.speedExp);
  spd.addEventListener('input', () => setSpeed(Number(spd.value)));
  spd.addEventListener('change', () => spd.blur());
  for (const [id, dir] of [['t-fwd', 1], ['t-back', -1]]) {
    const el = $(id);
    const on = (e) => { e.preventDefault(); S.hold = dir; el.classList.add('on'); try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } };
    const off = () => { if (S.hold === dir) S.hold = 0; el.classList.remove('on'); };
    el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  if (speech.ok) {
    const rb = $('b-read'); rb.hidden = false;
    loadVoices();
    try { window.speechSynthesis.addEventListener('voiceschanged', loadVoices); } catch (e) { /* older engines */ }
    rb.onclick = () => {
      speech.on = !speech.on; rb.setAttribute('aria-pressed', String(speech.on)); rb.blur();
      speech.spoken = null; speech.warned = '';
      if (!speech.on) speechStop();
      else { loadVoices(); if (speech.voices.length && !voiceFor(S.lang)) { speech.warned = S.lang; note(T().no_voice, 6000); } else note(T().read_on, 1800); }
    };
    window.addEventListener('pagehide', speechStop);
  }
}
function setSpeed(v) {
  S.speedExp = clamp(Math.round(v * 20) / 20, -2, 2); store.set('speed', String(S.speedExp));
  $('spd').value = String(S.speedExp);
  const m = Math.pow(2, S.speedExp);
  $('spd-o').textContent = '×' + (m >= 10 ? m.toFixed(0) : m >= 1 ? m.toFixed(1) : m.toFixed(2));
}

// ---------- one frame ----------
function frame(dt) {
  if (!S.reduced) shared.uTime.value += dt;
  if (S.flight) stepFlight(dt); else stepManual(dt);
  // keep the body clear of the card: shift the center of the view, eased
  const cardEl = $('card');
  const tx = S.cardShown && !S.phone ? -(cardEl.offsetWidth + 16) / 2 : 0, ty = S.cardShown && S.phone ? cardEl.offsetHeight / 2 : 0;
  const kx = S.reduced ? 1 : 1 - Math.exp(-3.5 * dt);
  S.shiftX += (tx - S.shiftX) * kx; S.shiftY += (ty - S.shiftY) * kx;
  const sx = Math.round(S.shiftX), sy = Math.round(S.shiftY);
  if (sx !== S.voX || sy !== S.voY) {
    S.voX = sx; S.voY = sy;
    if (sx || sy) camera.setViewOffset(S.W, S.H, -sx, sy, S.W, S.H); else camera.clearViewOffset();
  }
  camera.updateMatrixWorld();
  shared.uCam.value.copy(camera.position);
  backdrop.far.position.copy(camera.position);
  if (!S.reduced) for (const b of sky.bodies) b.spin.rotation.y += b.omega * dt;
  updateFocus();
  updateJuan(dt);
  const lg = (S.level === 'near' || S.level === 'inside') ? 0.45 : 1;
  linksObj.lineMat.uniforms.uGain.value += (lg - linksObj.lineMat.uniforms.uGain.value) * Math.min(1, dt * 2);
  renderer.render(scene, camera);
  updateLabels();
  updateStars();
  updateCard();
  updateSpeech();
}

boot();
