// Field proof (task ZAD, 2026-12-15): a small offline web app that answers one question on a real Android phone:
// can an installed web app record a full field day with no network (records, photos, map layers, walked geometry)
// and upload it in the evening without loss? Test data only. Records live in IndexedDB, photo and tile files in the
// browser's private file store (OPFS), uploads go to the edge function zad-proof.
// Owner's rule (2026-12-15): the app never tests whether there is a network. It touches the network only when the
// user presses Sync now or sends the report.
'use strict';
const APP_VERSION = 'trial-10';
const API = 'https://mzjfnyjparfdeiohlxoa.supabase.co/functions/v1/zad-proof';
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();
const mb = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 10485760 ? Math.round(n / 1048576) + ' MB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');

// The form, as it would come from an expert's spreadsheet: one row per field.
// The forms, as they would come from the experts' spreadsheets: one row per field. Trial 10 (2026-12-16): the PI's
// words are the base and the Ein Gedi word stands beside each as a synonym; numbers come from the PI's banks per area
// and are also shown in the Ein Gedi way (L27A101).
const AREAS = ['A', 'B', 'C', 'D', 'E', 'F'];
const DEFS = ['Top soil', 'Accumulation', 'Accumulation below top soil', 'Accumulation above floor', 'Debris', 'Collapse (stone, brick)', 'Fill', 'Pit', 'Pit fill', 'Post hole', 'Floor', 'Floor make-up', 'Hearth', 'Ash layer', 'Wall', 'Installation', 'Architectural element', 'Sterile / geological layer', 'Cleaning'];
const FEATURE_DEFS = ['Floor', 'Hearth', 'Installation', 'Architectural element'];
const kindLetter = (def) => (def === 'Wall' ? 'W' : FEATURE_DEFS.includes(def) ? 'F' : 'L');
const synUnit = (a) => kindLetter(a.definition) + '27' + a.area + a.number;
const unitsOf = (recs, area) => recs.filter((r) => r.form === 'unit' && (!area || r.answers.area === area));
function nextNo(recs, form, area, factor) {
  const base = (AREAS.indexOf(area) + 1) * factor; const used = recs.filter((r) => r.form === form && r.answers.area === area).map((r) => r.answers.number || 0);
  return Math.max(base, ...used) + 1;
}
const FORMS = {
  unit: { id: 'unit', version: 1, name: 'Excavation Unit (Locus / Feature / Wall)', fields: [
    { key: 'area', label: 'Area', type: 'chips', options: AREAS, must: true, kept: true },
    { key: 'number', label: 'Unit number (Locus number), given by the app', type: 'auto' },
    { key: 'definition', label: 'Definition (Type)', type: 'choice', options: DEFS, must: true },
    { key: 'uncertain', label: 'Definition is uncertain (?)', type: 'check' },
    { key: 'reason', label: 'Reason for opening', type: 'choice', options: ['Change in sediment', 'New feature (pit, post hole, wall, floor, hearth)', 'Splitting a unit', 'Expanding the area', 'Exploring', 'Checking an anomaly', 'Below the previous unit'] },
    { key: 'square', label: 'Square(s)', type: 'line' },
    { key: 'phase', label: 'Phase (may be set later)', type: 'line' },
    { key: 'above', label: 'Unit above (this unit is below)', type: 'choice', options: (recs, a) => unitsOf(recs, a.area).map((r) => r.answers.number + ' · ' + synUnit(r.answers)) },
    { key: 'below', label: 'Unit below (this unit is above)', type: 'choice', options: (recs, a) => unitsOf(recs, a.area).map((r) => r.answers.number + ' · ' + synUnit(r.answers)) },
    { key: 'ew', label: 'Dimensions: E-W (m)', type: 'number' }, { key: 'ns', label: 'Dimensions: N-S (m)', type: 'number' },
    { key: 'upper', label: 'Upper levels NW, NE, SW, SE', type: 'line' }, { key: 'lower', label: 'Lower levels NW, NE, SW, SE', type: 'line' },
    { key: 'orientation', label: 'Wall: orientation', type: 'chips', options: ['E-W', 'N-S', 'other'], showIf: (a) => a.definition === 'Wall' },
    { key: 'material', label: 'Wall: material', type: 'choice', options: ['Fieldstone', 'Dressed stone', 'Mudbrick', 'Rammed earth', 'Mixed'], showIf: (a) => a.definition === 'Wall' },
    { key: 'courses', label: 'Wall: number of courses', type: 'number', showIf: (a) => a.definition === 'Wall' },
    { key: 'matrix', label: 'Description of matrix (hardness, color, sherds, bones)', type: 'text' },
    { key: 'special', label: 'Special finds', type: 'line' } ],
    derive: (a, recs) => { if (a.area && !a.number) a.number = nextNo(recs, 'unit', a.area, 100); return a.area ? { number: a.number + '   ·   ' + synUnit(a) } : { number: 'choose the area first' }; },
    title: (a) => 'Unit ' + a.number + ' · ' + synUnit(a) + ' · ' + a.definition + (a.uncertain ? ' (?)' : '') },
  basket: { id: 'basket', version: 1, name: 'Basket', fields: [
    { key: 'unit', label: 'Excavation Unit (Locus)', type: 'choice', options: (recs) => unitsOf(recs).map((r) => r.answers.area + ' ' + r.answers.number + ' · ' + synUnit(r.answers) + ' · ' + r.answers.definition), must: true, kept: true },
    { key: 'number', label: 'Basket number, given by the app', type: 'auto' },
    { key: 'contents', label: 'Contents (one kind of thing per basket)', type: 'chips', options: ['Pottery', 'Bones', 'Bone-Object', 'Metal', 'Figurine', 'Ground-Stone', 'Stone-Tool', 'Flint', 'Wood', 'Charcoal', 'Glass', 'C14', 'Soil sample', 'Flotation', 'Geology', 'Sample'], must: true },
    { key: 'upper', label: 'Upper level', type: 'number' }, { key: 'lower', label: 'Lower level', type: 'number' },
    { key: 'comments', label: 'Comments on the content', type: 'text' } ],
    derive: (a, recs) => { if (!a.unit) return { number: 'choose the unit first' }; a.area = a.unit[0]; if (!a.number) a.number = nextNo(recs, 'basket', a.area, 1000); return { number: a.number + '   ·   B27' + a.area + a.number + '   ·   tag: ZBK / Area ' + a.area + ' / Unit ' + a.unit.split(' ')[1] + ' / Basket ' + a.number + (a.contents ? ' / ' + a.contents : '') }; },
    title: (a) => 'Basket ' + a.number + ' · ' + a.contents + ' · unit ' + a.unit.split(' ')[1] },
  context: { id: 'context', version: 1, name: 'Survey or other record (test form)', fields: [
    { key: 'pit', label: 'Pit', type: 'choice', options: ['1 Street', '2 Structure', '3 City wall', '4 Gate', '5 Canal section'], must: true },
    { key: 'kind', label: 'Type', type: 'chips', options: ['layer', 'fill', 'cut', 'wall', 'floor'], must: true },
    { key: 'color', label: 'Soil color (Munsell)', type: 'choice', options: ['10YR 5/3', '10YR 4/2', '7.5YR 5/4', '2.5Y 6/3'] },
    { key: 'depth', label: 'Depth (cm)', type: 'number' },
    { key: 'text', label: 'Description', type: 'text' } ],
    title: (a, d) => (a.pit || d.geometry && d.geometry.type || 'Record') + ' · ' + (a.kind || '') },
  plan: { id: 'plan', version: 1, name: 'Daily top plan (drawing)', fields: [], title: (a) => 'Daily top plan · Area ' + a.area + ' · ' + a.date } };
const FORM = FORMS.context;
const parsedRecs = async () => (await all('records')).map((r) => JSON.parse(r.payload));

// ---------- storage: IndexedDB for records and photo rows, OPFS for files ----------
let db, root;
function openDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('fieldproof', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('records', { keyPath: 'id' }); d.createObjectStore('photos', { keyPath: 'id' }); d.createObjectStore('kv'); d.createObjectStore('blobs'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const tx = (store, mode, fn) => new Promise((res, rej) => { const t = db.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); });
const put = (s, v, k) => tx(s, 'readwrite', (o) => (k === undefined ? o.put(v) : o.put(v, k)));
const get = (s, k) => tx(s, 'readonly', (o) => o.get(k));
const all = (s) => tx(s, 'readonly', (o) => o.getAll());
async function dir(name) { return root.getDirectoryHandle(name, { create: true }); }
async function writeFile(d, name, blob) {
  if (!root) return put('blobs', blob, d + '/' + name);
  const h = await (await dir(d)).getFileHandle(name, { create: true }); const w = await h.createWritable(); await w.write(blob); await w.close();
}
async function readFile(d, name) {
  if (!root) return get('blobs', d + '/' + name);
  try { return await (await (await dir(d)).getFileHandle(name)).getFile(); } catch (e) { return null; }
}
async function sha256(data) {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- state ----------
const S = { name: '', device: '', pos: null, draft: null, stats: {}, walk: null };
function deviceType() {
  const ua = navigator.userAgent; const sys = /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : 'other';
  const kind = sys === 'Windows' ? 'laptop' : Math.min(screen.width, screen.height) >= 600 ? 'tablet' : 'phone';
  return kind + ', ' + sys;
}
function times(d = new Date()) {
  const ub = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ulaanbaatar', dateStyle: 'short', timeStyle: 'short' }).format(d);
  return { utc: d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC', ub: ub + ' Ulaanbaatar', iso: d.toISOString() };
}
function autoFields() {
  const t = times(); const p = S.pos;
  return { person: S.name, device_type: deviceType(), time_utc: t.iso, time_ub: t.ub, app: APP_VERSION,
    lat: p ? p.lat : null, lon: p ? p.lon : null, acc_m: p ? p.acc : null, alt_m: p ? p.alt : null, fix_age_s: p ? Math.round((Date.now() - p.at) / 1000) : null };
}

// ---------- GPS ----------
// The search runs from the moment the app opens and never gives up: with no network the phone gets no help in finding
// the satellites, so the first fix of the day can take minutes, and longer indoors. The status line counts the search.
let gpsWatch = null, gpsSince = Date.now(), gpsNote = '';
function startGps() {
  if (!navigator.geolocation) { gpsNote = 'not offered'; return; }
  if (gpsWatch !== null) navigator.geolocation.clearWatch(gpsWatch);
  gpsWatch = navigator.geolocation.watchPosition((g) => {
    S.pos = { lat: g.coords.latitude, lon: g.coords.longitude, acc: Math.round(g.coords.accuracy), alt: g.coords.altitude == null ? null : Math.round(g.coords.altitude), at: Date.now() };
    gpsNote = ''; gpsShow();
    if (S.walk) S.walk.pts.push([S.pos.lat, S.pos.lon, S.pos.acc]);
    if (meMarker) { meMarker.setLatLng([S.pos.lat, S.pos.lon]); if (!mapCentered) { map.setView([S.pos.lat, S.pos.lon], 16); mapCentered = true; } }
    if (S.walk && walkLine) walkLine.setLatLngs(S.walk.pts.map((p) => [p[0], p[1]]));
  }, (e) => { if (e.code === 1) { gpsNote = 'not allowed'; gpsShow(); return; } setTimeout(startGps, 3000); }, { enableHighAccuracy: true, maximumAge: 0 });
}
function gpsShow() {
  const el = $('stGps'); const mmss = (ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  if (gpsNote) el.textContent = 'GPS: ' + gpsNote;
  else if (!S.pos) el.textContent = 'GPS: searching ' + mmss(Date.now() - gpsSince);
  else { const age = Date.now() - S.pos.at; el.textContent = 'GPS \u00b1' + S.pos.acc + ' m' + (age > 60000 ? ', ' + Math.floor(age / 60000) + ' min old' : ''); }
}

// ---------- screens ----------
let busy = false;
function setBusy(on, text) { busy = on; $('busy').style.display = on ? 'block' : 'none'; if (text) $('busyT').textContent = text; }
function go(name) {
  if (busy) return; // an upload is running: stay on the Sync screen until it is complete
  document.querySelectorAll('.scr').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
  document.querySelectorAll('nav div').forEach((n) => n.classList.toggle('on', n.dataset.go === name));
  if (name === 'home') refreshHome(); if (name === 'recs') showRecs(); if (name === 'map') showMap(); if (name === 'sync') fullLine();
  window.scrollTo(0, 0);
}
function tick() {
  const t = times();
  $('stClock').textContent = t.ub.slice(11, 16) + ' UB · ' + t.utc.slice(11, 16) + ' UTC';
}

// ---------- space check ----------
async function space() {
  const e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {};
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null;
  return { quota: e.quota || 0, usage: e.usage || 0, free: (e.quota || 0) - (e.usage || 0), persisted };
}
async function refreshHome() {
  const recs = await all('records'), phos = await all('photos'); const sp = await space();
  const wait = recs.filter((r) => !r.synced).length + phos.filter((p) => !p.synced).length;
  const fullBytes = phos.reduce((a, p) => a + (p.bytes_full || 0), 0);
  $('cRec').textContent = recs.length; $('cPho').textContent = phos.length;
  $('cWait').textContent = wait + ' items'; $('cWait').className = wait ? 'warn' : 'ok';
  $('cFull').textContent = phos.filter((p) => p.bytes_full).length + ' · ' + mb(fullBytes);
  // Chrome on Android tells an app at most 10 GB of free space (seen on the owner's phone: quota = usage + 10 GiB exactly), so 10 GB means "10 GB or more".
  const capped = sp.free >= 10737418240 - 1048576;
  $('cSpace').textContent = sp.quota ? (capped ? '10 GB or more' : mb(sp.free)) + ' free, ' + mb(sp.usage) + ' used' : 'not told by this browser';
  $('cSpace').className = sp.free > 2e9 ? 'ok' : 'warn';
  $('cPersist').textContent = sp.persisted === null ? 'not told' : sp.persisted ? 'yes' : 'no'; $('cPersist').className = sp.persisted ? 'ok' : 'warn';
  const sw = navigator.serviceWorker && navigator.serviceWorker.controller; $('cSw').textContent = sw ? 'yes' : 'not yet (close the app and open it once more)'; $('cSw').className = sw ? 'ok' : 'warn';
  // Days left at this device's own pace: the full-size bytes of the last 24 hours.
  const day = phos.filter((p) => Date.now() - Date.parse(p.at) < 864e5).reduce((a, p) => a + (p.bytes_full || 0) + (p.bytes_small || 0), 0);
  const days = day > 0 ? Math.floor(sp.free / day) : null;
  $('spaceMsg').textContent = !sp.quota ? '' : sp.free < 1e9 ? 'Space is short: under 1 GB left for the app. Free space on the phone before the next field day.'
    : days !== null ? 'At today’s pace (' + mb(day) + ' a day) the space lasts ' + (capped ? 'at least ' : 'about ') + days + ' more days.' : '';
  $('spaceMsg').className = 'sm ' + (sp.free < 1e9 || (days !== null && days < 5) ? 'warn' : '');
  S.stats = { records: recs.length, photos: phos.length, waiting: wait, full_bytes: fullBytes, space: sp };
}

// ---------- a record ----------
async function newRecord(geom, formId) {
  const F = FORMS[formId || 'context']; const recs = await parsedRecs(); const kept = (await get('kv', 'kept_' + F.id)) || {};
  S.form = F; S.draft = { id: uuid(), form: F.id, form_version: F.version, answers: {}, photos: [], geometry: geom || null, auto: autoFields() };
  const a = S.draft.auto, ans = S.draft.answers;
  $('autoBox').innerHTML = '<b>' + F.name + '</b><br><b>Filled by the app:</b> ' + a.person + ' · ' + a.device_type + '<br>' +
    (a.lat == null ? 'no position yet' : a.lat.toFixed(5) + ', ' + a.lon.toFixed(5) + ' ±' + a.acc_m + ' m' + (a.alt_m == null ? '' : ' · ' + a.alt_m + ' m')) +
    '<br>' + a.time_ub + ' · ' + times().utc + (geom ? '<br>Geometry: ' + geom.type + ', ' + geom.points.length + ' point(s)' : '');
  const box = $('formBox'); box.innerHTML = ''; const wraps = [];
  const changed = () => {
    const shown = F.derive ? F.derive(ans, recs) : {};
    for (const [f, w] of wraps) { w.style.display = !f.showIf || f.showIf(ans) ? '' : 'none'; if (f.type === 'auto') w.querySelector('.auto').textContent = shown[f.key] || ''; }
  };
  for (const f of F.fields) {
    const w = document.createElement('div'); wraps.push([f, w]); box.appendChild(w);
    if (f.kept && kept[f.key] != null) ans[f.key] = kept[f.key];
    const l = document.createElement('label'); l.textContent = f.label + (f.must ? ' *' : '') + (f.kept ? '  (kept from the last record)' : ''); w.appendChild(l);
    const opts = typeof f.options === 'function' ? f.options(recs, ans) : f.options;
    if (f.type === 'chips') {
      const d = document.createElement('div');
      for (const o of opts) { const c = document.createElement('span'); c.className = 'chip' + (ans[f.key] === o ? ' on' : ''); c.textContent = o; c.onclick = () => { if (f.key === 'area') ans.number = null; ans[f.key] = o; d.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === c)); changed(); }; d.appendChild(c); }
      w.appendChild(d);
    } else if (f.type === 'choice') {
      const e = document.createElement('select'); e.innerHTML = '<option value=""></option>' + opts.map((o) => '<option>' + o + '</option>').join(''); if (ans[f.key] && opts.includes(ans[f.key])) e.value = ans[f.key]; else delete ans[f.key];
      e.onchange = () => { if (f.key === 'unit') ans.number = null; ans[f.key] = e.value; changed(); }; w.appendChild(e);
    } else if (f.type === 'number') {
      const e = document.createElement('input'); e.type = 'number'; e.inputMode = 'decimal'; e.step = 'any'; e.onchange = () => { ans[f.key] = e.value === '' ? null : Number(e.value); }; w.appendChild(e);
    } else if (f.type === 'line') {
      const e = document.createElement('input'); e.type = 'text'; e.onchange = () => { ans[f.key] = e.value; }; w.appendChild(e);
    } else if (f.type === 'check') {
      const e = document.createElement('input'); e.type = 'checkbox'; e.style.cssText = 'width:26px;height:26px'; e.onchange = () => { ans[f.key] = e.checked; }; w.appendChild(e);
    } else if (f.type === 'auto') {
      const e = document.createElement('div'); e.className = 'auto'; e.style.fontSize = '17px'; e.style.fontWeight = 'bold'; w.appendChild(e);
    } else { const t = document.createElement('textarea'); t.rows = 3; t.onchange = () => { ans[f.key] = t.value; }; w.appendChild(t); }
  }
  changed(); $('thumbs').innerHTML = ''; go('rec');
}
async function reduce(blob, max = 2000) {
  const bmp = await createImageBitmap(blob); const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
}
async function addPhoto(blob, kind, recordId) {
  const id = uuid(); const small = kind === 'sketch' ? blob : await reduce(blob);
  if (kind !== 'sketch') await writeFile('full', id + '.jpg', blob);
  await writeFile('small', id + '.jpg', small);
  const row = { id, record: recordId, kind, bytes_full: kind === 'sketch' ? 0 : blob.size, bytes_small: small.size, sha_small: await sha256(small), at: new Date().toISOString(), auto: autoFields(), synced: false };
  await put('photos', row); return { row, small };
}
async function saveRecord() {
  const F = S.form || FORM;
  for (const f of F.fields) if (f.must && !S.draft.answers[f.key]) { alert('Please fill: ' + f.label); return; }
  const d = S.draft; const payload = JSON.stringify({ id: d.id, form: d.form, form_version: d.form_version, answers: d.answers, photos: d.photos, geometry: d.geometry, auto: d.auto });
  await put('records', { id: d.id, payload, sha: await sha256(payload), at: d.auto.time_utc, title: F.title(d.answers, d), n_photos: d.photos.length, synced: false });
  const kept = {}; for (const f of F.fields) if (f.kept) kept[f.key] = d.answers[f.key]; await put('kv', kept, 'kept_' + F.id);
  S.draft = null; go('home');
}
async function showRecs() {
  const recs = (await all('records')).sort((a, b) => (a.at < b.at ? 1 : -1)); const box = $('recList');
  box.innerHTML = recs.length ? '' : '<div class="sm">None yet.</div>';
  for (const r of recs.slice(0, 200)) { const li = document.createElement('div'); li.className = 'li'; li.innerHTML = '<span>' + r.title + '<br><span class="sm">' + r.at.slice(0, 16).replace('T', ' ') + ' UTC · ' + r.n_photos + ' photo(s)' + '</span></span><span class="' + (r.synced ? 'ok' : 'warn') + '">' + (r.synced ? 'in the cloud' : 'waiting') + '</span>'; box.appendChild(li); }
  if (recs.length > 200) box.insertAdjacentHTML('beforeend', '<div class="sm">and ' + (recs.length - 200) + ' older</div>');
}

// ---------- sketch ----------
const sk = { strokes: [], cur: null };
function skDraw() { const c = $('sk'), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#e3e8ec'; g.lineWidth = 1;
  for (let x = 0; x <= c.width; x += 100) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, c.height); g.stroke(); } for (let y = 0; y <= c.height; y += 100) { g.beginPath(); g.moveTo(0, y); g.lineTo(c.width, y); g.stroke(); }
  g.strokeStyle = '#1c2733'; g.lineWidth = 4; g.lineJoin = g.lineCap = 'round';
  for (const s of sk.strokes) { g.beginPath(); s.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); } }
function skInit() { const c = $('sk'); const xy = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  c.onpointerdown = (e) => { sk.cur = [xy(e)]; sk.strokes.push(sk.cur); c.setPointerCapture(e.pointerId); };
  c.onpointermove = (e) => { if (sk.cur) { sk.cur.push(xy(e)); skDraw(); } }; c.onpointerup = () => { sk.cur = null; }; }

// ---------- daily top plan: a drawing with colors, labels picked from the day's records, and levels ----------
const PL = { items: [], cur: null, tool: 'pen', color: '#3a3a3a', bg: 'white', photo: null, area: 'A', recs: [] };
const PL_COL = { L: '#c0392b', F: '#1e7a3c', W: '#1e7a3c', B: '#1f4fa8' };
function plHeader(g, W) {
  const today = times().ub.slice(0, 10); const bs = PL.recs.filter((r) => r.form === 'basket' && r.answers.area === PL.area && r.auto.time_ub.slice(0, 10) === today).map((r) => r.answers.number).sort((a, b) => a - b);
  const us = PL.recs.filter((r) => r.form === 'unit' && r.answers.area === PL.area && r.auto.time_ub.slice(0, 10) === today);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, 92); g.strokeStyle = '#1c2733'; g.lineWidth = 1.5; g.strokeRect(0.5, 0.5, W - 1, 92);
  g.fillStyle = '#1c2733'; g.font = 'bold 20px Arial'; g.fillText('ZBK · Daily top plan · Area ' + PL.area, 12, 26);
  g.font = '16px Arial'; g.fillText('Date: ' + today + '    First basket: ' + (bs[0] || '-') + '    Last basket: ' + (bs[bs.length - 1] || '-') + '    Supervisor: ' + S.name, 12, 52);
  g.fillText('New units today: ' + (us.map((r) => r.answers.number + ' (' + synUnit(r.answers) + (r.answers.square ? ', sq. ' + r.answers.square : '') + ')').join(',  ') || 'none'), 12, 78);
  g.font = 'bold 18px Arial'; g.fillText('N ↑   1:50', W - 120, 26);
}
function plDraw() {
  const c = $('pl'), g = c.getContext('2d'), W = c.width, H = c.height; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  if (PL.bg === 'photo' && PL.photo) { const k = Math.min(W / PL.photo.width, (H - 92) / PL.photo.height); g.globalAlpha = 0.75; g.drawImage(PL.photo, (W - PL.photo.width * k) / 2, 92, PL.photo.width * k, PL.photo.height * k); g.globalAlpha = 1; }
  if (PL.bg === 'mm') { for (let x = 0; x <= W; x += 10) { g.strokeStyle = x % 100 ? '#f3d9cf' : '#e0a58f'; g.lineWidth = x % 100 ? 0.5 : 1; g.beginPath(); g.moveTo(x, 92); g.lineTo(x, H); g.stroke(); } for (let y = 100; y <= H; y += 10) { g.strokeStyle = y % 100 ? '#f3d9cf' : '#e0a58f'; g.lineWidth = y % 100 ? 0.5 : 1; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } }
  g.strokeStyle = '#1c2733'; g.lineWidth = 1.5; for (let x = 100; x < W; x += 300) for (let y = 200; y < H; y += 300) { g.beginPath(); g.moveTo(x - 8, y); g.lineTo(x + 8, y); g.moveTo(x, y - 8); g.lineTo(x, y + 8); g.stroke(); }
  g.lineJoin = g.lineCap = 'round';
  for (const it of PL.items) {
    if (it.t === 's') { g.strokeStyle = it.color; g.lineWidth = it.w; g.globalAlpha = it.color === '#f2c400' ? 0.55 : 1; g.beginPath(); it.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); g.globalAlpha = 1; }
    else { g.font = 'bold 19px Arial'; g.fillStyle = it.color; if (it.t === 'v') { g.fillRect(it.x - 3, it.y - 3, 6, 6); g.fillText(it.text, it.x + 7, it.y + 6); } else g.fillText(it.text, it.x, it.y); }
  }
  plHeader(g, W);
}
async function plOpen() {
  PL.recs = await parsedRecs(); PL.items = (await get('kv', 'plan_' + PL.area + '_' + times().ub.slice(0, 10))) || [];
  const sel = $('plLabel'); const us = unitsOf(PL.recs, PL.area).map((r) => synUnit(r.answers)); const bs = PL.recs.filter((r) => r.form === 'basket' && r.answers.area === PL.area).map((r) => 'B27' + PL.area + r.answers.number);
  sel.innerHTML = us.concat(bs).map((o) => '<option>' + o + '</option>').join('') || '<option value="">no units or baskets in this area yet</option>';
  plDraw(); go('plan');
}
const plStore = () => put('kv', PL.items, 'plan_' + PL.area + '_' + times().ub.slice(0, 10));
function plInit() {
  const c = $('pl'); const xy = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  c.onpointerdown = (e) => { const [x, y] = xy(e); if (y < 92) return;
    if (PL.tool === 'pen') { PL.cur = { t: 's', color: PL.color, w: PL.color === '#f2c400' ? 16 : 3, pts: [[x, y]] }; PL.items.push(PL.cur); c.setPointerCapture(e.pointerId); }
    else if (PL.tool === 'label') { const t = $('plLabel').value; if (!t) return alert('Record a unit or a basket in this area first; labels are picked, not typed.'); PL.items.push({ t: 'l', text: t, color: PL_COL[t[0]] || '#1c2733', x, y }); plDraw(); plStore(); }
    else if (PL.tool === 'level') { const t = prompt('Level at this point (for example 761.32)'); if (t) { PL.items.push({ t: 'v', text: t, color: '#1f4fa8', x, y }); plDraw(); plStore(); } } };
  c.onpointermove = (e) => { if (PL.cur) { PL.cur.pts.push(xy(e)); plDraw(); } }; c.onpointerup = () => { if (PL.cur) { PL.cur = null; plStore(); } };
  document.querySelectorAll('[data-pcol]').forEach((b) => { b.onclick = () => { PL.color = b.dataset.pcol; PL.tool = 'pen'; plTools(); }; });
  document.querySelectorAll('[data-ptool]').forEach((b) => { b.onclick = () => { PL.tool = b.dataset.ptool; plTools(); }; });
  $('plArea').innerHTML = AREAS.map((a) => '<option>' + a + '</option>').join(''); $('plArea').onchange = () => { PL.area = $('plArea').value; plOpen(); };
  $('plBg').onchange = () => { PL.bg = $('plBg').value; if (PL.bg === 'photo' && !PL.photo) $('plFile').click(); plDraw(); };
  $('plFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { PL.photo = await createImageBitmap(f); plDraw(); } };
  $('plUndo').onclick = () => { PL.items.pop(); plDraw(); plStore(); };
  $('plSave').onclick = async () => {
    const blob = await new Promise((r) => $('pl').toBlob(r, 'image/jpeg', 0.9)); const id = uuid(); const { row } = await addPhoto(blob, 'sketch', id);
    const ans = { area: PL.area, date: times().ub.slice(0, 10), labels: PL.items.filter((i) => i.t === 'l').map((i) => i.text), levels: PL.items.filter((i) => i.t === 'v').length, strokes: PL.items.filter((i) => i.t === 's').length };
    const payload = JSON.stringify({ id, form: 'plan', form_version: 1, answers: ans, photos: [row.id], geometry: null, auto: autoFields(), drawing: PL.items });
    await put('records', { id, payload, sha: await sha256(payload), at: new Date().toISOString(), title: FORMS.plan.title(ans), n_photos: 1, synced: false });
    alert('Saved as a record. The drawing stays open for today and can be continued.'); go('home'); };
}
function plTools() { document.querySelectorAll('[data-ptool],[data-pcol]').forEach((b) => { b.style.background = (b.dataset.ptool && b.dataset.ptool === PL.tool && PL.tool !== 'pen') || (b.dataset.pcol && PL.tool === 'pen' && b.dataset.pcol === PL.color) ? '#cfe0ec' : '#fff'; }); }

// ---------- map: two offline layers read from the device, a slider between them ----------
let map, meMarker, mapCentered = false, walkLine, recLayer; const layers = {};
const LAYER_NAMES = { a: 'Test layer A (warm)', b: 'Test layer B (cool)', none: 'None' };
function tileLayer(name) {
  const L_ = L.GridLayer.extend({ createTile(coords, done) {
    const d = document.createElement('div'); d.style.background = name === 'a' ? '#efe3cf' : '#d5e3ea'; d.style.outline = '1px solid #0002';
    const lab = document.createElement('span'); lab.className = 'tl'; lab.textContent = name.toUpperCase() + ' ' + coords.z + '/' + coords.x + '/' + coords.y; d.appendChild(lab);
    readFile('tiles_' + name, coords.z + '_' + coords.x + '_' + coords.y + '.jpg').then((f) => { if (f) { const u = URL.createObjectURL(f); d.style.backgroundImage = 'url(' + u + ')'; d.style.backgroundSize = 'cover'; setTimeout(() => URL.revokeObjectURL(u), 20000); } else lab.textContent += ' (not on device)'; done(null, d); });
    return d; } });
  return new L_({ maxZoom: 18, minZoom: 12 });
}
async function showMap() {
  if (!map) {
    map = L.map('map', { zoomControl: true, attributionControl: false }).setView(S.pos ? [S.pos.lat, S.pos.lon] : [47.9, 106.9], 16); mapCentered = !!S.pos;
    layers.a = tileLayer('a'); layers.b = tileLayer('b');
    for (const id of ['baseSel', 'overSel']) $(id).innerHTML = Object.keys(LAYER_NAMES).map((k) => '<option value="' + k + '">' + LAYER_NAMES[k] + '</option>').join('');
    $('baseSel').value = 'a'; $('overSel').value = 'b'; $('baseSel').onchange = $('overSel').onchange = applyLayers; $('op').oninput = applyLayers;
    meMarker = L.circleMarker(S.pos ? [S.pos.lat, S.pos.lon] : [47.9, 106.9], { radius: 8, color: '#fff', weight: 2, fillColor: '#1e63d6', fillOpacity: 1 }).addTo(map);
    recLayer = L.layerGroup().addTo(map); applyLayers();
  }
  setTimeout(() => map.invalidateSize(), 50);
  recLayer.clearLayers();
  for (const r of await all('records')) { const p = JSON.parse(r.payload); const g = p.geometry;
    if (g && g.type === 'point') L.circleMarker(g.points[0], { radius: 6, color: '#b5532a', fillOpacity: 0.9 }).addTo(recLayer);
    else if (g && g.type === 'line') L.polyline(g.points, { color: '#2b6ea3', weight: 4 }).addTo(recLayer);
    else if (g && g.type === 'area') L.polygon(g.points, { color: '#8a6d10', fillColor: '#d9b44a', fillOpacity: 0.4 }).addTo(recLayer);
    else if (p.auto.lat != null) L.circleMarker([p.auto.lat, p.auto.lon], { radius: 4, color: '#56677a' }).addTo(recLayer); }
}
function applyLayers() {
  const b = $('baseSel').value, o = $('overSel').value, op = $('op').value / 100; $('opV').textContent = $('op').value;
  for (const k of ['a', 'b']) map.removeLayer(layers[k]);
  if (layers[b]) { layers[b].setOpacity(1); layers[b].setZIndex(1); layers[b].addTo(map); }
  if (layers[o] && o !== b) { layers[o].setOpacity(op); layers[o].setZIndex(2); layers[o].addTo(map); }
}
function geomButton(kind) {
  if (kind === 'point') { if (!S.pos) return alert('No position yet. The GPS is still searching; outdoors it finds itself sooner.'); return newRecord({ type: 'point', points: [[S.pos.lat, S.pos.lon]], acc_m: S.pos.acc }); }
  if (!S.walk) {
    if (!S.pos) return alert('No position yet. Wait for the GPS.');
    S.walk = { kind, pts: [[S.pos.lat, S.pos.lon, S.pos.acc]], t0: Date.now() };
    walkLine = L.polyline([[S.pos.lat, S.pos.lon]], { color: '#b5532a', dashArray: '6 6' }).addTo(map);
    $(kind === 'line' ? 'gLine' : 'gArea').textContent = 'End'; $(kind === 'line' ? 'gArea' : 'gLine').disabled = true; $('gPoint').disabled = true;
    $('gMsg').textContent = 'Walking a ' + kind + '. Keep the screen on; press End when you arrive.';
  } else {
    const w = S.walk; S.walk = null; map.removeLayer(walkLine); walkLine = null;
    $('gLine').textContent = 'Line'; $('gArea').textContent = 'Area'; $('gLine').disabled = $('gArea').disabled = $('gPoint').disabled = false;
    $('gMsg').textContent = 'Point marks where you stand. Press Line or Area, walk it, press End.';
    newRecord({ type: w.kind, points: w.pts.map((p) => [p[0], p[1]]), acc_m: Math.max(...w.pts.map((p) => p[2])), seconds: Math.round((Date.now() - w.t0) / 1000) });
  }
}

// ---------- sync ----------
async function api(op, opt = {}, params = {}) {
  const u = new URL(API); u.searchParams.set('op', op); for (const k in params) u.searchParams.set(k, params[k]);
  // A time limit on every request: a weak signal that comes and goes must stop the sync cleanly, never hang the phone.
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), op === 'full' ? 300000 : op === 'photo' ? 90000 : 30000);
  try { const r = await fetch(u, { ...opt, signal: ac.signal }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }
  catch (e) { throw new Error(e.name === 'AbortError' || e.message === 'Failed to fetch' ? 'the connection is too weak or gone' : e.message); }
  finally { clearTimeout(timer); }
}
async function sync() {
  const btn = $('syncNow'); btn.disabled = true; $('syncFull').disabled = true; const msg = $('syncMsg'); const t0 = Date.now(); let lock = null;
  setBusy(true, 'UPLOADING. Wait until the upload is complete. Do not close the app.');
  try {
    if ('wakeLock' in navigator) lock = await navigator.wakeLock.request('screen').catch(() => null);
    msg.textContent = 'Asking the cloud what it already has…';
    let have = await api('have', {}, { device: S.device });
    const hr = new Map(have.records.map((r) => [r.id, r.sha256])), hp = new Map(have.photos.map((p) => [p.id, p.sha256]));
    const recs = await all('records'), phos = await all('photos');
    const todoR = recs.filter((r) => hr.get(r.id) !== r.sha), todoP = phos.filter((p) => hp.get(p.id) !== p.sha_small);
    const bg = await get('kv', 'bg_started'); if (bg && !bg.checked) { const arrived = phos.filter((p) => !p.synced && hp.get(p.id) === p.sha_small).length; bg.checked = true; await put('kv', bg, 'bg_started'); await put('kv', { at: new Date().toISOString(), started: bg.photos, arrived_in_background: arrived, left_for_sync: todoP.length }, 'bg_result'); }
    let sentBytes = 0; msg.textContent = 'Sending. Keep this screen open.';
    for (let i = 0; i < todoR.length; i += 100) {
      await api('records', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, person: S.name, records: todoR.slice(i, i + 100).map((r) => ({ id: r.id, sha256: r.sha, payload: r.payload })) }) });
      const doneR = recs.length - todoR.length + Math.min(todoR.length, i + 100); $('pRec').style.width = Math.round(100 * doneR / recs.length) + '%'; $('pRecT').textContent = 'Records ' + doneR + ' of ' + recs.length + ' in the cloud';
    }
    if (!todoR.length) { $('pRec').style.width = '100%'; $('pRecT').textContent = 'Records: nothing new'; }
    let n = 0;
    for (const p of todoP) {
      const f = await readFile('small', p.id + '.jpg'); if (!f) throw new Error('A photo file is missing on the device: ' + p.id);
      let tries = 0; for (;;) { try { await api('photo', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: f }, { device: S.device, id: p.id, record: p.record || '', sha: p.sha_small }); break; } catch (e) { if (++tries >= 3) throw e; await sleep(2000 * tries); } }
      sentBytes += f.size; n++; const doneP = phos.length - todoP.length + n; $('pPho').style.width = Math.round(100 * doneP / phos.length) + '%'; $('pPhoT').textContent = 'Reduced photos and sketches ' + doneP + ' of ' + phos.length + ' in the cloud (sent now: ' + n + ', ' + mb(sentBytes) + ')';
    }
    if (!todoP.length) { $('pPho').style.width = '100%'; $('pPhoT').textContent = 'Reduced photos and sketches: nothing new'; }
    msg.textContent = 'Checking every item against the cloud…';
    have = await api('have', {}, { device: S.device });
    const cr = new Map(have.records.map((r) => [r.id, r.sha256])), cp = new Map(have.photos.map((p) => [p.id, p.sha256]));
    let lostR = 0, lostP = 0;
    for (const r of recs) { const ok = cr.get(r.id) === r.sha; if (!ok) lostR++; if (r.synced !== ok) { r.synced = ok; await put('records', r); } }
    for (const p of phos) { const ok = cp.get(p.id) === p.sha_small; if (!ok) lostP++; if (p.synced !== ok) { p.synced = ok; await put('photos', p); } }
    const secs = Math.round((Date.now() - t0) / 1000);
    const res = { at: new Date().toISOString(), records: recs.length, photos: phos.length, sent_records: todoR.length, sent_photos: todoP.length, sent_bytes: sentBytes, seconds: secs, missing_records: lostR, missing_photos: lostP };
    await put('kv', res, 'last_sync');
    msg.innerHTML = lostR + lostP === 0 ? '<span class="ok">UPLOAD COMPLETE. Nothing lost.</span> All ' + recs.length + ' records and ' + phos.length + ' reduced photos are in the cloud, each checked by its checksum. Sent now: ' + todoR.length + ' records, ' + todoP.length + ' photos (' + mb(sentBytes) + ') in ' + secs + ' s.'
      : '<span class="warn">Not complete:</span> ' + lostR + ' records and ' + lostP + ' photos are not confirmed. Press Sync now again.';
  } catch (e) { msg.innerHTML = '<span class="warn">Stopped: ' + e.message + '.</span> Nothing is lost on the device. Press Sync now to continue where it stopped.'; }
  finally { btn.disabled = false; $('syncFull').disabled = false; setBusy(false); if (lock) lock.release().catch(() => {}); refreshHome(); fullLine(); }
}
// Full-size photos go up only by their own button, when the user judges the signal good (owner, 2026-12-15).
async function fullLine() {
  const phos = (await all('photos')).filter((p) => p.bytes_full); const todo = phos.filter((p) => !p.synced_full);
  $('fullT').textContent = todo.length ? todo.length + ' full-size photos waiting, ' + mb(todo.reduce((a, p) => a + p.bytes_full, 0)) : phos.length ? 'All ' + phos.length + ' full-size photos are in the cloud.' : 'No full-size photos yet.';
}
async function syncFull() {
  const msg = $('fullMsg'); $('syncNow').disabled = true; $('syncFull').disabled = true; const t0 = Date.now(); let lock = null, sent = 0, bytes = 0;
  setBusy(true, 'UPLOADING FULL-SIZE PHOTOS. Wait until the upload is complete. Do not close the app.');
  try {
    if ('wakeLock' in navigator) lock = await navigator.wakeLock.request('screen').catch(() => null);
    msg.textContent = 'Asking the cloud what it already has.';
    let have = await api('have', {}, { device: S.device }); let hf = new Map((have.full || []).map((p) => [p.id, p.sha256]));
    const phos = (await all('photos')).filter((p) => p.bytes_full); const todo = [];
    for (const p of phos) { if (p.sha_full && hf.get(p.id) === p.sha_full) { if (!p.synced_full) { p.synced_full = true; await put('photos', p); } } else todo.push(p); }
    const total = todo.reduce((a, p) => a + p.bytes_full, 0); msg.textContent = (phos.length - todo.length) + ' are already in the cloud; continuing with the other ' + todo.length + '. Keep this screen open.';
    for (const p of todo) {
      const f = await readFile('full', p.id + '.jpg'); if (!f) throw new Error('A full-size photo file is missing on the device: ' + p.id);
      if (!p.sha_full) { p.sha_full = await sha256(f); await put('photos', p); }
      let tries = 0; for (;;) { try { await api('full', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: f }, { device: S.device, id: p.id, sha: p.sha_full }); break; } catch (e) { if (++tries >= 2) throw e; await sleep(3000); } }
      sent++; bytes += f.size; const doneF = phos.length - todo.length + sent; $('pFull').style.width = Math.round(100 * doneF / phos.length) + '%'; $('fullT').textContent = 'Full-size photos ' + doneF + ' of ' + phos.length + ' in the cloud (sent now: ' + sent + ', ' + mb(bytes) + ' of ' + mb(total) + ')';
    }
    have = await api('have', {}, { device: S.device }); hf = new Map((have.full || []).map((p) => [p.id, p.sha256])); let missing = 0;
    for (const p of phos) { const ok = !!p.sha_full && hf.get(p.id) === p.sha_full; if (!ok) missing++; if (!!p.synced_full !== ok) { p.synced_full = ok; await put('photos', p); } }
    const secs = Math.round((Date.now() - t0) / 1000); $('pFull').style.width = '100%';
    await put('kv', { at: new Date().toISOString(), photos: phos.length, sent, sent_bytes: bytes, seconds: secs, missing }, 'last_full');
    msg.innerHTML = missing === 0 ? '<span class="ok">UPLOAD COMPLETE.</span> All ' + phos.length + ' full-size photos are in the cloud, each checked by its checksum. Sent now: ' + sent + ' (' + mb(bytes) + ') in ' + secs + ' s.'
      : '<span class="warn">Not complete:</span> ' + missing + ' full-size photos are not confirmed. Press the button again.';
  } catch (e) { msg.innerHTML = '<span class="warn">Stopped: ' + e.message + '.</span> ' + sent + ' sent before it stopped. Nothing is lost on the device. Press the button again on a better signal to continue where it stopped.'; }
  finally { $('syncNow').disabled = false; $('syncFull').disabled = false; setBusy(false); if (lock) lock.release().catch(() => {}); fullLine(); }
}

// ---------- proof tools ----------
function noiseTile(tint) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); const im = g.createImageData(256, 256); const d = im.data;
  for (let i = 0; i < d.length; i += 4) { const v = 120 + Math.random() * 120; d[i] = v * tint[0]; d[i + 1] = v * tint[1]; d[i + 2] = v * tint[2]; d[i + 3] = 255; }
  g.putImageData(im, 0, 0); return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
}
async function loadTiles(targetMb) {
  if (!S.pos) return alert('No position yet. Wait for the GPS, so the test layers lie where you are.');
  const msg = $('tMsg'); msg.textContent = 'Preparing…'; const t0 = Date.now();
  const pool = { a: [], b: [] }; for (let i = 0; i < 12; i++) { pool.a.push(await noiseTile([1, 0.8, 0.5])); pool.b.push(await noiseTile([0.5, 0.8, 1])); }
  const avg = pool.a.reduce((s, b) => s + b.size, 0) / 12; const total = Math.floor(targetMb * 1048576 / avg); const perZoom = Math.floor(total / 2 / 7); const half = Math.max(1, Math.floor(Math.sqrt(perZoom) / 2));
  let n = 0, bytes = 0; const want = 2 * 7 * (2 * half) * (2 * half);
  for (let z = 12; z <= 18; z++) {
    const k = Math.pow(2, z); const cx = Math.floor((S.pos.lon + 180) / 360 * k); const lr = S.pos.lat * Math.PI / 180; const cy = Math.floor((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * k);
    for (let x = cx - half; x < cx + half; x++) for (let y = cy - half; y < cy + half; y++) for (const name of ['a', 'b']) {
      const b = pool[name][n % 12]; await writeFile('tiles_' + name, z + '_' + x + '_' + y + '.jpg', b); n++; bytes += b.size;
      if (n % 50 === 0) { $('pTil').style.width = Math.round(100 * n / want) + '%'; msg.textContent = n + ' of ' + want + ' tiles, ' + mb(bytes); await sleep(0); }
    }
  }
  $('pTil').style.width = '100%'; const res = { tiles: n, bytes, seconds: Math.round((Date.now() - t0) / 1000) }; await put('kv', res, 'tiles');
  msg.innerHTML = '<span class="ok">Done:</span> ' + n + ' tiles, ' + mb(bytes) + ' in two layers, zoom 12 to 18 around you, in ' + res.seconds + ' s. Open Map.';
}
async function bulkRecords() {
  for (let i = 0; i < 50; i++) {
    const a = { pit: FORM.fields[0].options[i % 5], kind: FORM.fields[1].options[i % 5], color: FORM.fields[2].options[i % 4], depth: 10 + i, text: 'Test record made by the proof tool, number ' + (i + 1) + '.' };
    const id = uuid(); const auto = autoFields(); const payload = JSON.stringify({ id, form: FORM.id, form_version: FORM.version, answers: a, photos: [], geometry: null, auto, test: true });
    await put('records', { id, payload, sha: await sha256(payload), at: auto.time_utc, title: a.pit + ' · ' + a.kind + ' (test)', n_photos: 0, synced: false });
    $('pBulk').style.width = (i + 1) * 2 + '%';
  }
  $('bMsg').textContent = '50 test records added.'; refreshHome();
}
async function bulkPhotos() {
  const c = document.createElement('canvas'); c.width = 4000; c.height = 3000; const g = c.getContext('2d');
  for (let i = 0; i < 20; i++) {
    g.fillStyle = 'hsl(' + (i * 18) + ',40%,60%)'; g.fillRect(0, 0, 4000, 3000);
    for (let k = 0; k < 2600; k++) { g.fillStyle = 'rgba(' + (Math.random() * 255 | 0) + ',' + (Math.random() * 255 | 0) + ',' + (Math.random() * 255 | 0) + ',0.9)'; g.fillRect(Math.random() * 4000, Math.random() * 3000, 8 + Math.random() * 60, 8 + Math.random() * 60); }
    const im = g.getImageData(0, 0, 4000, 1100); for (let p = 0; p < im.data.length; p += 4) { const v = (Math.random() - 0.5) * 70; im.data[p] += v; im.data[p + 1] += v; im.data[p + 2] += v; } g.putImageData(im, 0, 0);
    g.fillStyle = '#000'; g.font = '160px Arial'; g.fillText('TEST PHOTO ' + (i + 1) + '  ' + new Date().toISOString().slice(11, 19), 200, 1600);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92)); await addPhoto(blob, 'test', null);
    $('pBulk').style.width = (i + 1) * 5 + '%'; $('bMsg').textContent = (i + 1) + ' of 20 test photos, last one ' + mb(blob.size); await sleep(0);
  }
  refreshHome();
}
async function report() {
  await refreshHome(); const recs = await all('records'), phos = await all('photos'); let bat = null;
  try { const b = await navigator.getBattery(); bat = { level: Math.round(b.level * 100), charging: b.charging }; } catch (e) { /* not offered */ }
  const first = recs.map((r) => r.at).sort()[0] || null;
  const rep = { app: APP_VERSION, at: new Date().toISOString(), person: S.name, device_type: deviceType(), ua: navigator.userAgent, screen: screen.width + 'x' + screen.height, memory_gb: navigator.deviceMemory || null,
    installed: matchMedia('(display-mode: standalone)').matches, offline_ready: !!(navigator.serviceWorker && navigator.serviceWorker.controller), file_store: root ? 'OPFS' : 'IndexedDB',
    records: recs.length, records_with_geometry: recs.filter((r) => /"geometry":\{/.test(r.payload)).length, first_record: first,
    photos: phos.length, photos_camera: phos.filter((p) => p.kind === 'camera').length, sketches: phos.filter((p) => p.kind === 'sketch').length, full_bytes: phos.reduce((a, p) => a + p.bytes_full, 0), small_bytes: phos.reduce((a, p) => a + p.bytes_small, 0),
    waiting: S.stats.waiting, space: S.stats.space, tiles: await get('kv', 'tiles') || null, last_sync: await get('kv', 'last_sync') || null, last_full: await get('kv', 'last_full') || null, bg_started: await get('kv', 'bg_started') || null, bg_result: await get('kv', 'bg_result') || null, battery_start: await get('kv', 'battery_start') || null, battery_now: bat, gps: S.pos };
  $('log').textContent = JSON.stringify(rep, null, 1);
  try { await api('report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, report: rep }) }); $('log').textContent = 'Report sent.\n\n' + $('log').textContent; }
  catch (e) { $('log').textContent = 'Report NOT sent (' + e.message + '). Press the button again when there is a connection.\n\n' + $('log').textContent; }
}
// Experiment (owner's finding: an upload stops when he leaves the app): hand the waiting reduced photos to the
// browser's Background Fetch, which keeps sending under a system notification after the app is left. Started only
// by the user's press. Afterwards Sync now checks every item against the cloud as usual.
async function bgUpload() {
  const msg = $('bgMsg');
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!('backgroundFetch' in reg)) { msg.innerHTML = '<span class="warn">This browser does not offer background upload.</span>'; return; }
    const todo = (await all('photos')).filter((p) => !p.synced); if (!todo.length) { msg.textContent = 'Nothing is waiting. Add 20 test photos first.'; return; }
    const reqs = []; let total = 0;
    for (const p of todo) { const f = await readFile('small', p.id + '.jpg'); if (!f) continue; total += f.size;
      const u = new URL(API); u.searchParams.set('op', 'photo'); u.searchParams.set('device', S.device); u.searchParams.set('id', p.id); u.searchParams.set('record', p.record || ''); u.searchParams.set('sha', p.sha_small);
      reqs.push(new Request(u, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: f })); }
    const id = 'up-' + Date.now();
    await reg.backgroundFetch.fetch(id, reqs, { title: 'Field proof: uploading ' + reqs.length + ' photos', icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }], downloadTotal: 0 });
    await put('kv', { id, at: new Date().toISOString(), photos: reqs.length, bytes: total }, 'bg_started');
    msg.innerHTML = '<span class="ok">Started:</span> ' + reqs.length + ' photos, ' + mb(total) + '. Now leave the app (open another app, or lock the phone). A notification shows the upload. When it is gone, come back, open Sync and press Sync now: it must say that nothing new had to be sent.';
  } catch (e) { msg.innerHTML = '<span class="warn">Could not start: ' + e.message + '</span>'; }
}
async function wipe() {
  if (!confirm('Delete all proof data on this device?')) return;
  db.close(); await new Promise((r) => { const q = indexedDB.deleteDatabase('fieldproof'); q.onsuccess = q.onerror = q.onblocked = r; });
  if (root) for (const d of ['full', 'small', 'tiles_a', 'tiles_b']) await root.removeEntry(d, { recursive: true }).catch(() => {});
  location.reload();
}

// ---------- start ----------
(async function start() {
  db = await openDb();
  try { root = await navigator.storage.getDirectory(); await (await (await dir('small')).getFileHandle('.probe', { create: true })).createWritable().then((w) => w.close()); } catch (e) { root = null; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  S.device = await get('kv', 'device'); if (!S.device) { S.device = uuid(); await put('kv', S.device, 'device'); }
  S.name = await get('kv', 'name') || '';
  if (!(await get('kv', 'battery_start'))) try { const b = await navigator.getBattery(); await put('kv', { level: Math.round(b.level * 100), at: new Date().toISOString() }, 'battery_start'); } catch (e) { /* not offered */ }
  const ready = () => { $('who').textContent = S.name; $('setup').style.display = 'none'; $('home2').style.display = 'block'; startGps(); refreshHome(); };
  if (S.name) ready();
  $('saveName').onclick = async () => { const n = $('name').value.trim(); if (!n) return; S.name = n; await put('kv', n, 'name'); ready(); };
  document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { if (S.name) go(b.dataset.go); }; });
  $('newRec').onclick = () => go('pick'); document.querySelectorAll('[data-form]').forEach((b) => { b.onclick = () => (b.dataset.form === 'plan' ? plOpen() : newRecord(null, b.dataset.form)); }); plInit(); plTools(); $('saveRec').onclick = saveRecord; $('cancelRec').onclick = () => { S.draft = null; go('home'); };
  $('addPhoto').onclick = () => $('cam').click();
  $('cam').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const sp = await space(); if (sp.quota && sp.free < f.size * 3 + 5e7) return alert('Not enough space left for this photo. Free space on the phone first.');
    const { row, small } = await addPhoto(f, 'camera', S.draft.id); S.draft.photos.push(row.id); const im = document.createElement('img'); im.src = URL.createObjectURL(small); $('thumbs').appendChild(im); };
  $('addSketch').onclick = () => { sk.strokes = []; skDraw(); go('sketch'); };
  $('skUndo').onclick = () => { sk.strokes.pop(); skDraw(); }; $('skClear').onclick = () => { sk.strokes = []; skDraw(); };
  $('skDone').onclick = async () => { const blob = await new Promise((r) => $('sk').toBlob(r, 'image/jpeg', 0.85)); if (sk.strokes.length) { const { row, small } = await addPhoto(blob, 'sketch', S.draft.id); S.draft.photos.push(row.id); const im = document.createElement('img'); im.src = URL.createObjectURL(small); $('thumbs').appendChild(im); } go('rec'); };
  skInit();
  $('gPoint').onclick = () => geomButton('point'); $('gLine').onclick = () => geomButton('line'); $('gArea').onclick = () => geomButton('area');
  $('syncNow').onclick = sync; $('syncFull').onclick = syncFull; $('mk50').onclick = bulkRecords; $('mk20').onclick = bulkPhotos; $('mkReport').onclick = report; $('wipe').onclick = wipe; $('bgUp').onclick = bgUpload;
  document.querySelectorAll('[data-tiles]').forEach((b) => { b.onclick = () => loadTiles(Number(b.dataset.tiles)); });
  setInterval(tick, 15000); tick(); setInterval(gpsShow, 1000);
})();
