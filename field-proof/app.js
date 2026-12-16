// Field proof (task ZAD, 2026-12-15): a small offline web app that answers one question on a real Android phone:
// can an installed web app record a full field day with no network (records, photos, map layers, walked geometry)
// and upload it in the evening without loss? Test data only. Records live in IndexedDB, photo and tile files in the
// browser's private file store (OPFS), uploads go to the edge function zad-proof.
// Owner's rule (2026-12-15): the app never tests whether there is a network. It touches the network only when the
// user presses Sync now or sends the report.
'use strict';
const APP_VERSION = 'trial-11';
const API = 'https://mzjfnyjparfdeiohlxoa.supabase.co/functions/v1/zad-proof';
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();
const mb = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 10485760 ? Math.round(n / 1048576) + ' MB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');

// The form, as it would come from an expert's spreadsheet: one row per field.
// The forms, as they would come from the experts' spreadsheets: one row per field. Trial 11 (2026-12-16, after the
// review with the excavation archaeologist): one terminology (Area, Locus, Feature, Basket, Object), full numbers
// (L27A101), Locus and Feature as two forms, levels by compass position, stratigraphic relations in both directions.
const AREAS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const LOCUS_DEFS = ['Top soil', 'Accumulation', 'Accumulation below top soil', 'Accumulation above floor', 'Debris', 'Stone collapse', 'Brick collapse', 'Fill', 'Pit fill', 'Post hole fill', 'Canal fill', 'Floor make-up', 'Ash layer', 'Sterile / geological layer', 'Cleaning'];
const FEATURE_TYPES = ['Wall', 'Gate', 'Street', 'Floor', 'Pavement', 'Installation', 'Hearth', 'Kiln', 'Well', 'Canal', 'Pit', 'Post hole', 'Architectural element'];
const REL_PAIRS = [['is above', 'is below'], ['cuts', 'is cut by'], ['fills', 'is filled by'], ['abuts', 'is abutted by'], ['seals', 'is sealed by'], ['is the same as', 'is the same as'], ['is contemporary with', 'is contemporary with'], ['bonds with', 'bonds with']];
const RELS = [...new Set(REL_PAIRS.flat())]; const REL_INV = {}; for (const [a, b] of REL_PAIRS) { REL_INV[a] = b; REL_INV[b] = a; }
const LEVEL_POS = ['NW', 'N', 'NE', 'W', 'Center', 'E', 'SW', 'S', 'SE'];
const strat = (recs, area) => recs.filter((r) => (r.form === 'locus' || r.form === 'feature') && r.answers.code && (!area || r.answers.area === area));
function nextNo(recs, forms, area, factor) {
  const base = (AREAS.indexOf(area) + 1) * factor; const used = recs.filter((r) => forms.includes(r.form) && r.answers.area === area).map((r) => r.answers.number || 0);
  return Math.max(base, ...used) + 1;
}
const areaField = { key: 'area', label: 'Area', type: 'chips', options: AREAS, must: true, kept: true };
const numField = (label) => ({ key: 'number', label: label + ', given by the app', type: 'auto' });
const stratFields = [
  { key: 'uncertain', label: 'The definition is uncertain (?)', type: 'check' },
  { key: 'reason', label: 'Reason for opening', type: 'text' },
  { key: 'square', label: 'Square(s)', type: 'line' }, { key: 'phase', label: 'Phase', type: 'line' },
  { key: 'relations', label: 'Stratigraphic relations', type: 'relations' },
  { key: 'upper', label: 'Upper levels', type: 'levels' }, { key: 'lower', label: 'Lower levels', type: 'levels' } ];
const stratDerive = (letter, forms) => (a, recs) => { if (a.area && !a.number) a.number = nextNo(recs, ['locus', 'feature'], a.area, 100); a.code = a.area ? (typeof letter === 'function' ? letter(a) : letter) + '27' + a.area + a.number : null; return { number: a.code || 'choose the area first' }; };
const belongs = { key: 'belongs', label: 'Belongs to (area, locus, feature, basket)', type: 'choice', options: (recs) => recs.filter((r) => r.answers.code).map((r) => r.answers.code + ' · ' + (r.answers.definition || r.answers.type || r.form)) };
const FORMS = {
  area: { id: 'area', version: 1, name: 'Area', about: 'An excavation area: opened once, by the area manager.', fields: [
    { key: 'area', label: 'Area letter', type: 'chips', options: AREAS, must: true }, { key: 'name', label: 'Name of the area (for example: city wall, north gate)', type: 'line' },
    { key: 'manager', label: 'Area manager', type: 'line', kept: true }, { key: 'text', label: 'Description', type: 'text' } ],
    derive: (a) => { a.code = a.area ? 'Area ' + a.area : null; return {}; }, title: (a) => 'Area ' + a.area + (a.name ? ' · ' + a.name : '') },
  locus: { id: 'locus', version: 2, name: 'Locus', about: 'A deposit: soil, fill, collapse, accumulation.', fields: [areaField, numField('Locus number'),
    { key: 'definition', label: 'Definition', type: 'choice', options: LOCUS_DEFS, must: true }, ...stratFields,
    { key: 'matrix', label: 'Description of matrix (hardness, color, sherds, bones)', type: 'text' } ],
    derive: stratDerive('L'), title: (a) => a.code + ' · ' + a.definition + (a.uncertain ? ' (?)' : '') },
  feature: { id: 'feature', version: 2, name: 'Feature', about: 'A built or cut thing: wall, floor, installation, kiln, well, canal.', fields: [areaField, numField('Feature number'),
    { key: 'type', label: 'Type of feature', type: 'choice', options: FEATURE_TYPES, must: true }, ...stratFields,
    { key: 'orientation', label: 'Wall: orientation', type: 'chips', options: ['E-W', 'N-S', 'NE-SW', 'NW-SE'], showIf: (a) => a.type === 'Wall' },
    { key: 'material', label: 'Material', type: 'multi', options: ['Fieldstone', 'Dressed stone', 'Mudbrick', 'Fired brick', 'Rammed earth', 'Wood', 'Clay'] },
    { key: 'courses', label: 'Wall: number of courses', type: 'number', showIf: (a) => a.type === 'Wall' }, { key: 'rows', label: 'Wall: number of rows', type: 'number', showIf: (a) => a.type === 'Wall' },
    { key: 'text', label: 'Description', type: 'text' } ],
    derive: stratDerive((a) => (a.type === 'Wall' ? 'W' : 'F')), title: (a) => a.code + ' · ' + a.type + (a.uncertain ? ' (?)' : '') },
  basket: { id: 'basket', version: 2, name: 'Basket', about: 'What was taken out of one locus or feature.', fields: [
    { key: 'parent', label: 'Locus or feature', type: 'choice', options: (recs) => strat(recs).map((r) => r.answers.code + ' · ' + (r.answers.definition || r.answers.type)), must: true, kept: true },
    numField('Basket number'),
    { key: 'contents', label: 'Contents (several may be chosen)', type: 'multi', options: ['Pottery', 'Bones', 'Bone-Object', 'Metal', 'Figurine', 'Ground-Stone', 'Stone-Tool', 'Flint', 'Wood', 'Charcoal', 'Glass', 'C14', 'Soil sample', 'Flotation', 'Geology', 'Sample'], must: true },
    { key: 'upper', label: 'Upper level', type: 'number' }, { key: 'lower', label: 'Lower level', type: 'number' },
    { key: 'kept_what', label: 'What was kept from the basket', type: 'text' }, { key: 'discarded', label: 'What was discarded from the basket', type: 'text' },
    { key: 'comments', label: 'Comments', type: 'text' } ],
    derive: (a, recs) => { if (!a.parent) { a.code = null; return { number: 'choose the locus or feature first' }; } a.area = a.parent[3]; if (!a.number) a.number = nextNo(recs, ['basket'], a.area, 1000); a.code = 'B27' + a.area + a.number; return { number: a.code + '    tag: ZBK / Area ' + a.area + ' / ' + a.parent.split(' ')[0] + ' / ' + a.code }; },
    title: (a) => a.code + ' · ' + (a.contents || []).join(', ') + ' · ' + a.parent.split(' ')[0] },
  object: { id: 'object', version: 1, name: 'Object', about: 'A single find in a basket, for example a coin. Its number is the basket number, a dot, and a running number.', fields: [
    { key: 'basket', label: 'Basket', type: 'choice', options: (recs) => recs.filter((r) => r.form === 'basket' && r.answers.code).map((r) => r.answers.code + ' · ' + (r.answers.contents || []).join(', ')), must: true, kept: true },
    numField('Object number'),
    { key: 'type', label: 'Kind of object', type: 'choice', options: ['Coin', 'Bead', 'Metal object', 'Figurine', 'Bone object', 'Glass', 'Stone tool', 'Ceramic vessel', 'Tile or brick', 'Other'], must: true },
    { key: 'level', label: 'Level', type: 'number' }, { key: 'text', label: 'Description', type: 'text' } ],
    derive: (a, recs) => { if (!a.basket) { a.code = null; return { number: 'choose the basket first' }; } const b = a.basket.split(' ')[0]; a.area = b[3]; if (!a.number || a.of !== b) { a.of = b; a.number = Math.max(0, ...recs.filter((r) => r.form === 'object' && r.answers.of === b).map((r) => r.answers.number || 0)) + 1; } a.code = b + '.' + a.number; return { number: a.code }; },
    title: (a) => a.code + ' · ' + a.type },
  log: { id: 'log', version: 1, name: 'Day log', about: 'Free text: the area manager or team leader describes the events of the day.', fields: [areaField, { key: 'text', label: 'What happened', type: 'text', must: true, rows: 10 } ],
    title: (a, d) => 'Log · Area ' + a.area + ' · ' + d.auto.time_ub.slice(0, 10) },
  context: { id: 'context', version: 1, name: 'Survey or other record (test form)', about: 'The test form of the first proof.', fields: [
    { key: 'pit', label: 'Pit', type: 'choice', options: ['1 Street', '2 Structure', '3 City wall', '4 Gate', '5 Canal section'], must: true },
    { key: 'kind', label: 'Type', type: 'chips', options: ['layer', 'fill', 'cut', 'wall', 'floor'], must: true },
    { key: 'color', label: 'Soil color (Munsell)', type: 'choice', options: ['10YR 5/3', '10YR 4/2', '7.5YR 5/4', '2.5Y 6/3'] },
    { key: 'depth', label: 'Depth (cm)', type: 'number' }, { key: 'text', label: 'Description', type: 'text' }, belongs ],
    title: (a, d) => (a.pit || d.geometry && d.geometry.type || 'Record') + ' · ' + (a.kind || '') },
  plan: { id: 'plan', version: 2, name: 'Daily top plan', fields: [], title: (a) => 'Daily top plan · Area ' + a.area + ' · ' + a.date } };
const FORM = FORMS.context; const FORM_ORDER = ['area', 'locus', 'feature', 'basket', 'object', 'log'];
// A form designed on the device: one line per field, "Label | type | options separated by commas".
function customForm(c) {
  const fields = c.lines.split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => { const [label, type, opts] = l.split('|').map((x) => x.trim()); const t = ['text', 'line', 'number', 'check', 'choice', 'multi', 'chips'].includes(type) ? type : 'line';
    return { key: 'f' + i, label, type: t, options: (opts || '').split(',').map((x) => x.trim()).filter(Boolean) }; });
  return { id: c.id, version: 1, name: c.name, about: 'A form designed on this device.', custom: true, fields: [...fields, belongs], title: (a) => c.name + (a.f0 ? ' · ' + String(a.f0).slice(0, 40) : '') };
}
const formOf = (id) => FORMS[id] || FORM;
const parsedRecs = async () => (await all('records')).map((r) => { const p = JSON.parse(r.payload); if (!p.answers) p.answers = {}; return p; });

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
let curScr = 'home';
function show(name) {
  if (name === 'rec' && !S.draft) name = 'home';
  if (curScr === 'cam' && name !== 'cam') camStop();
  curScr = name;
  document.querySelectorAll('.scr').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
  document.querySelectorAll('nav div').forEach((n) => n.classList.toggle('on', n.dataset.go === name));
  $('back').style.visibility = name === 'home' ? 'hidden' : 'visible';
  if (name === 'home') { refreshHome(); if (S.name) showMap(); } if (name === 'recs') showRecs(); if (name === 'sync') fullLine(); if (name === 'pick') buildPicker($('pickForms'), (id) => newRecord(null, id), true);
  window.scrollTo(0, 0);
}
function go(name) {
  if (busy) return; // an upload is running: stay on the Sync screen until it is complete
  if (name === 'plan' && curScr !== 'plan' && !$('pl').width_set) { $('pl').width_set = true; }
  if (name !== curScr) history.pushState({ s: name }, ''); show(name);
}
window.onpopstate = (e) => { if (!busy) show((e.state && e.state.s) || 'home'); };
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
  const dr = await get('kv', 'draft'); $('resume').style.display = dr ? '' : 'none'; if (dr) $('resume').textContent = 'Continue the unfinished record: ' + formOf(dr.form).name + (dr.answers.code ? ' ' + dr.answers.code : '');
  S.stats = { records: recs.length, photos: phos.length, waiting: wait, full_bytes: fullBytes, space: sp };
}

// ---------- a record ----------
// ---------- a record: opened new, resumed from the automatic draft, or opened again to edit ----------
const saveDraft = () => (S.draft ? put('kv', S.draft, 'draft') : null);
const dropDraft = () => tx('kv', 'readwrite', (o) => o.delete('draft'));
async function newRecord(geom, formId, planRef) {
  const F = formOf(formId || 'context'); const kept = { ...((await get('kv', 'kept_shared')) || {}), ...((await get('kv', 'kept_' + F.id)) || {}) }; if (F.id === 'area') delete kept.area;
  S.draft = { id: uuid(), form: F.id, form_version: F.version, answers: {}, photos: [], geometry: geom || null, auto: autoFields(), planRef: planRef || null };
  for (const f of F.fields) if (f.kept && kept[f.key] != null) S.draft.answers[f.key] = kept[f.key];
  await openForm();
}
async function editRecord(id) {
  const row = await get('records', id); if (!row) return; const p = JSON.parse(row.payload);
  if (p.form === 'plan') { PL.area = p.answers.area; $('plArea').value = PL.area; return plOpen(); }
  S.draft = { ...p, answers: p.answers || {}, photos: p.photos || [], editing: true }; await openForm();
}
function geomText(g) { return !g ? '' : '<br>Shape: ' + g.type + (g.area_m2 ? ', ' + g.area_m2.toFixed(1) + ' m²' : '') + (g.length_m ? ', ' + g.length_m.toFixed(1) + ' m' : '') + ', ' + g.points.length + ' point(s)'; }
async function openForm() {
  const d = S.draft, F = formOf(d.form), a = d.auto, ans = d.answers; const recs = (await parsedRecs()).filter((r) => r.id !== d.id);
  const head = () => { $('recTitle').innerHTML = '<b>' + F.name + (ans.code && F.id !== 'area' ? ' · ' + ans.code : '') + '</b>' + (d.editing ? ' · editing' : '') + '<br><span class="sm">' + (F.about || '') + '</span>';
    $('autoBox').innerHTML = '<b>Filled by the app:</b> ' + a.person + ' · ' + a.device_type + '<br>' + (a.lat == null ? 'no position yet' : a.lat.toFixed(5) + ', ' + a.lon.toFixed(5) + ' ±' + a.acc_m + ' m' + (a.alt_m == null ? '' : ' · ' + a.alt_m + ' m')) + '<br>' + a.time_ub + ' · ' + a.time_utc.slice(0, 16).replace('T', ' ') + ' UTC' + geomText(d.geometry); };
  const box = $('formBox'); box.innerHTML = ''; const wraps = [];
  const changed = () => {
    const shown = F.derive ? F.derive(ans, recs) || {} : {};
    for (const [f, w] of wraps) { w.style.display = !f.showIf || f.showIf(ans) ? '' : 'none'; if (f.type === 'auto') w.querySelector('.auto').textContent = shown[f.key] || ''; }
    head(); saveDraft();
  };
  const el = (tag, props) => Object.assign(document.createElement(tag), props || {});
  for (const f of F.fields) {
    const w = el('div'); wraps.push([f, w]); box.appendChild(w);
    w.appendChild(el('label', { textContent: f.label + (f.must ? ' *' : '') + (f.kept && !d.editing ? '  (kept from the last record)' : '') }));
    const opts = typeof f.options === 'function' ? f.options(recs, ans) : f.options || [];
    if (f.type === 'chips' || f.type === 'multi') {
      const c0 = el('div'); if (f.type === 'multi' && !Array.isArray(ans[f.key])) ans[f.key] = ans[f.key] ? [ans[f.key]] : [];
      const on = (o) => (f.type === 'multi' ? ans[f.key].includes(o) : ans[f.key] === o);
      for (const o of opts) { const c = el('span', { className: 'chip' + (on(o) ? ' on' : ''), textContent: o }); c.onclick = () => {
        if (f.type === 'multi') { const i = ans[f.key].indexOf(o); if (i < 0) ans[f.key].push(o); else ans[f.key].splice(i, 1); c.classList.toggle('on', i < 0); }
        else { if (f.key === 'area' && ans.area !== o) ans.number = null; ans[f.key] = o; c0.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === c)); }
        changed(); }; c0.appendChild(c); }
      w.appendChild(c0);
    } else if (f.type === 'choice') {
      const all_ = ans[f.key] && !opts.includes(ans[f.key]) ? [ans[f.key], ...opts] : opts;
      const e = el('select'); e.innerHTML = '<option value=""></option>' + all_.map((o) => '<option>' + o + '</option>').join(''); if (ans[f.key]) e.value = ans[f.key];
      e.onchange = () => { if (f.key === 'parent') ans.number = null; ans[f.key] = e.value; changed(); }; w.appendChild(e);
    } else if (f.type === 'number') {
      const e = el('input', { type: 'number', inputMode: 'decimal', step: 'any', value: ans[f.key] == null ? '' : ans[f.key] }); e.oninput = () => { ans[f.key] = e.value === '' ? null : Number(e.value); saveDraft(); }; w.appendChild(e);
    } else if (f.type === 'line') {
      const e = el('input', { type: 'text', value: ans[f.key] || '' }); e.oninput = () => { ans[f.key] = e.value; saveDraft(); }; w.appendChild(e);
    } else if (f.type === 'check') {
      const e = el('input', { type: 'checkbox', checked: !!ans[f.key] }); e.style.cssText = 'width:26px;height:26px'; e.onchange = () => { ans[f.key] = e.checked; changed(); }; w.appendChild(e);
    } else if (f.type === 'auto') { w.appendChild(el('div', { className: 'auto big' }));
    } else if (f.type === 'levels') {
      if (!ans[f.key] || typeof ans[f.key] !== 'object') ans[f.key] = {}; const g = el('div', { className: 'lv' });
      for (const pos of LEVEL_POS) { const c = el('div'); c.appendChild(el('span', { className: 'sm', textContent: pos })); const e = el('input', { type: 'number', inputMode: 'decimal', step: 'any', value: ans[f.key][pos] == null ? '' : ans[f.key][pos] });
        e.oninput = () => { if (e.value === '') delete ans[f.key][pos]; else ans[f.key][pos] = Number(e.value); saveDraft(); }; c.appendChild(e); g.appendChild(c); }
      w.appendChild(g);
    } else if (f.type === 'relations') {
      if (!Array.isArray(ans[f.key])) ans[f.key] = []; const list = el('div'); const others = strat(recs, ans.area).map((r) => r.answers.code);
      const draw = () => { list.innerHTML = '';
        ans[f.key].forEach((r, i) => { const li = el('div', { className: 'li' }); li.innerHTML = '<span>This ' + r.rel + ' <b>' + r.to + '</b></span>'; const x = el('span', { className: 'warn', textContent: 'remove' }); x.onclick = () => { ans[f.key].splice(i, 1); draw(); saveDraft(); }; li.appendChild(x); list.appendChild(li); });
        for (const o of recs) for (const r of (o.answers.relations || [])) if (ans.code && r.to === ans.code) list.appendChild(el('div', { className: 'li sm', innerHTML: '<span>This ' + (REL_INV[r.rel] || r.rel) + ' <b>' + o.answers.code + '</b> (written on ' + o.answers.code + ')</span>' })); };
      const row = el('div', { className: 'grid g3' }); const s1 = el('select'); s1.innerHTML = RELS.map((o) => '<option>' + o + '</option>').join(''); const s2 = el('select'); s2.innerHTML = '<option value=""></option>' + others.map((o) => '<option>' + o + '</option>').join('');
      const b = el('button', { textContent: 'Add relation' }); b.style.margin = '0'; b.onclick = () => { if (!s2.value) return alert(others.length ? 'Choose the other locus or feature.' : 'No other locus or feature in this area yet.'); ans[f.key].push({ rel: s1.value, to: s2.value }); draw(); saveDraft(); };
      row.append(s1, s2, b); w.append(list, row); draw();
    } else { const t = el('textarea', { rows: f.rows || 3, value: ans[f.key] || '' }); t.oninput = () => { ans[f.key] = t.value; saveDraft(); }; w.appendChild(t); }
  }
  changed(); await showThumbs(); go('rec');
}
async function showThumbs() {
  const box = $('thumbs'); box.innerHTML = '';
  for (const id of S.draft.photos) { const f = await readFile('small', id + '.jpg'); if (!f) continue; const w = document.createElement('span'); w.className = 'th'; const im = document.createElement('img'); im.src = URL.createObjectURL(f);
    const x = document.createElement('b'); x.textContent = '×'; x.onclick = async () => { if (!confirm('Delete this photo from the record?')) return; S.draft.photos = S.draft.photos.filter((p) => p !== id); await tx('photos', 'readwrite', (o) => o.delete(id)); await saveDraft(); showThumbs(); };
    w.append(im, x); box.appendChild(w); }
}
async function attachPhoto(blob, kind) { const { row } = await addPhoto(blob, kind, S.draft.id); S.draft.photos.push(row.id); await saveDraft(); await showThumbs(); }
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
async function storeRecord(p, title) { const payload = JSON.stringify(p); await put('records', { id: p.id, payload, sha: await sha256(payload), at: p.auto.time_utc, title, form: p.form, n_photos: (p.photos || []).length, synced: false }); }
async function saveRecord() {
  const d = S.draft, F = formOf(d.form);
  for (const f of F.fields) { const v = d.answers[f.key]; if (f.must && (!f.showIf || f.showIf(d.answers)) && (v == null || v === '' || (Array.isArray(v) && !v.length))) { alert('Please fill: ' + f.label); return; } }
  const p = { id: d.id, form: d.form, form_version: d.form_version, answers: d.answers, photos: d.photos, geometry: d.geometry, auto: d.auto, planRef: d.planRef || undefined, edited_at: d.editing ? new Date().toISOString() : undefined };
  await storeRecord(p, F.title(d.answers, d));
  if (!d.editing) { const kept = {}; for (const f of F.fields) if (f.kept) kept[f.key] = d.answers[f.key]; await put('kv', kept, 'kept_' + F.id); if (d.answers.area) await put('kv', { area: d.answers.area }, 'kept_shared'); }
  if (d.planRef) { const items = (await get('kv', d.planRef.key)) || []; const it = items.find((i) => i.id === d.planRef.item); if (it) { it.code = d.answers.code || F.name; it.rec = d.id; await put('kv', items, d.planRef.key); } }
  S.draft = null; await dropDraft(); if (d.planRef && !d.editing) plOpen(); else go('home');
}
const REC_GROUPS = [['all', 'All'], ['area', 'Areas'], ['locus', 'Loci'], ['feature', 'Features'], ['basket', 'Baskets'], ['object', 'Objects'], ['plan', 'Plans'], ['log', 'Logs'], ['other', 'Other']];
let recGroup = 'all';
async function showRecs() {
  const rows = (await all('records')).sort((a, b) => (a.at < b.at ? 1 : -1)); for (const r of rows) if (!r.form) r.form = 'context';
  const grp = (r) => (REC_GROUPS.some((g) => g[0] === r.form) ? r.form : 'other');
  const bar = $('recGroups'); bar.innerHTML = '';
  for (const [k, name] of REC_GROUPS) { const n = k === 'all' ? rows.length : rows.filter((r) => grp(r) === k).length; if (!n && k !== 'all') continue; const c = document.createElement('span'); c.className = 'chip' + (recGroup === k ? ' on' : ''); c.textContent = name + ' ' + n; c.onclick = () => { recGroup = k; showRecs(); }; bar.appendChild(c); }
  const recs = rows.filter((r) => recGroup === 'all' || grp(r) === recGroup); const box = $('recList');
  box.innerHTML = recs.length ? '' : '<div class="sm">None yet.</div>';
  for (const r of recs.slice(0, 200)) { const li = document.createElement('div'); li.className = 'li'; li.innerHTML = '<span><b>' + r.title + '</b><br><span class="sm">' + r.at.slice(0, 16).replace('T', ' ') + ' UTC · ' + r.n_photos + ' photo(s) · touch to open and edit</span></span><span class="' + (r.synced ? 'ok' : 'warn') + '">' + (r.synced ? 'in the cloud' : 'waiting') + '</span>'; li.onclick = () => editRecord(r.id); box.appendChild(li); }
  if (recs.length > 200) box.insertAdjacentHTML('beforeend', '<div class="sm">and ' + (recs.length - 200) + ' older</div>');
}
// "What is this?": asked after a shape is drawn on the plan or walked on the map; the answer opens the form.
function askWhat(geom, planRef) {
  S.pending = { geom, planRef }; $('whatMsg').innerHTML = 'You made a ' + geom.type + geomText(geom).replace('<br>Shape: ' + geom.type, '') + '. What is it?';
  parsedRecs().then((recs) => { $('whatRec').innerHTML = '<option value=""></option>' + recs.filter((r) => r.answers.code).map((r) => '<option value="' + r.id + '">' + r.answers.code + '</option>').join(''); });
  buildPicker($('whatForms'), (id) => newRecord(geom, id, planRef), false); go('what');
}
async function linkExisting() {
  const id = $('whatRec').value; if (!id) return alert('Choose the record.'); const { geom, planRef } = S.pending; const row = await get('records', id); const p = JSON.parse(row.payload);
  p.geometry = geom; p.planRef = planRef || undefined; p.edited_at = new Date().toISOString(); await storeRecord(p, row.title);
  if (planRef) { const items = (await get('kv', planRef.key)) || []; const it = items.find((i) => i.id === planRef.item); if (it) { it.code = p.answers.code; it.rec = id; await put('kv', items, planRef.key); } plOpen(); } else go('home');
}
function buildPicker(box, pick, withExtras) {
  box.innerHTML = ''; const ids = [...FORM_ORDER, ...Object.keys(FORMS).filter((k) => FORMS[k].custom)];
  for (const id of ids) { const b = document.createElement('button'); b.className = 'p'; b.dataset.form = id; b.innerHTML = FORMS[id].name + '<br><span style="font-size:13px;font-weight:normal">' + (FORMS[id].about || '') + '</span>'; b.onclick = () => pick(id); box.appendChild(b); }
  const t = document.createElement('button'); t.dataset.form = 'context'; t.textContent = FORMS.context.name; t.onclick = () => pick('context'); box.appendChild(t);
  if (withExtras) { const p = document.createElement('button'); p.dataset.form = 'plan'; p.textContent = 'Daily top plan (drawing)'; p.onclick = () => plOpen(); const n = document.createElement('button'); n.id = 'designBtn'; n.textContent = 'Design a new form'; n.onclick = () => go('design'); box.append(p, n); }
}
async function loadCustomForms() { for (const c of (await get('kv', 'custom_forms')) || []) FORMS[c.id] = customForm(c); }
async function saveDesign() {
  const name = $('dName').value.trim(), lines = $('dLines').value.trim(); if (!name || !lines) return alert('Give the form a name and at least one field.');
  const list = (await get('kv', 'custom_forms')) || []; const c = { id: 'c_' + uuid().slice(0, 8), name, lines }; list.push(c); await put('kv', list, 'custom_forms'); FORMS[c.id] = customForm(c);
  $('dName').value = $('dLines').value = ''; go('pick');
}

// ---------- camera inside the app, so that there is always a way back without a photo ----------
let camStream = null;
async function camOpen() {
  go('cam'); $('camMsg').textContent = '';
  try { camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 4032 }, height: { ideal: 3024 } }, audio: false }); $('camV').srcObject = camStream; await $('camV').play(); }
  catch (e) { $('camMsg').textContent = 'The camera did not open here (' + e.name + '). Use "Phone camera app".'; }
}
function camStop() { if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; $('camV').srcObject = null; } }
async function camTake() {
  if (!camStream) return; let blob = null; const track = camStream.getVideoTracks()[0];
  try { if (window.ImageCapture) blob = await new ImageCapture(track).takePhoto(); } catch (e) { blob = null; }
  if (!blob) { const v = $('camV'), c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92)); }
  await attachPhoto(blob, 'camera'); history.back();
}

// ---------- sketch ----------
const sk = { strokes: [], cur: null, color: '#1c2733', w: 4 };
function skDraw() { const c = $('sk'), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#e3e8ec'; g.lineWidth = 1;
  for (let x = 0; x <= c.width; x += 100) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, c.height); g.stroke(); } for (let y = 0; y <= c.height; y += 100) { g.beginPath(); g.moveTo(0, y); g.lineTo(c.width, y); g.stroke(); }
  g.lineJoin = g.lineCap = 'round';
  for (const s of sk.strokes) { g.strokeStyle = s.c; g.lineWidth = s.w; g.beginPath(); s.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); } }
function skInit() { const c = $('sk'); const xy = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  c.onpointerdown = (e) => { sk.cur = { c: sk.color, w: sk.w, pts: [xy(e)] }; sk.strokes.push(sk.cur); c.setPointerCapture(e.pointerId); };
  c.onpointermove = (e) => { if (sk.cur) { sk.cur.pts.push(xy(e)); skDraw(); } }; c.onpointerup = () => { sk.cur = null; };
  document.querySelectorAll('[data-skc]').forEach((b) => { b.onclick = () => { sk.color = b.dataset.skc; sk.w = sk.color === '#ffffff' ? 34 : 4; document.querySelectorAll('[data-skc]').forEach((x) => { x.style.background = x === b ? '#cfe0ec' : '#fff'; }); }; }); }

// ---------- daily top plan: a drawing kept in meters, so that it keeps its scale over any background ----------
const HDR = 64;
const PL = { items: [], tool: 'pen', color: '#3a3a3a', area: 'A', key: '', view: { x: -2, y: -2, ppm: 40 }, show: { photo: true, mm: false, outline: true, fills: true, labels: true, levels: true, shapes: true },
  photo: null, photoW: 30, cur: null, poly: null, drag: null, penSeen: false, recs: [], forDraft: false, note: '', W: 0, H: 0 };
const PL_COL = { L: '#c0392b', F: '#1e7a3c', W: '#1e7a3c', B: '#1f4fa8', A: '#7a3c9a' };
const PL_LAYERS = [['photo', 'Background photo'], ['mm', 'Millimetric grid'], ['outline', 'Drawing'], ['fills', 'Fills'], ['shapes', 'Shapes'], ['labels', 'Labels'], ['levels', 'Levels']];
const layerOf = (it) => (it.t === 's' ? (it.fill ? 'fills' : 'outline') : it.t === 'p' ? 'shapes' : it.t === 'l' ? 'labels' : 'levels');
const w2s = (p) => [(p[0] - PL.view.x) * PL.view.ppm, HDR + (p[1] - PL.view.y) * PL.view.ppm];
const s2w = (x, y) => [PL.view.x + x / PL.view.ppm, PL.view.y + (y - HDR) / PL.view.ppm];
const polyArea = (pts) => Math.abs(pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const today = () => times().ub.slice(0, 10);
function plSize() { const c = $('pl'); const k = window.devicePixelRatio || 1; PL.W = c.clientWidth || 800; PL.H = Math.max(360, window.innerHeight - c.getBoundingClientRect().top - 70); c.style.height = PL.H + 'px'; c.width = Math.round(PL.W * k); c.height = Math.round(PL.H * k); }
function plHeader(g) {
  const W = PL.W; const bs = PL.recs.filter((r) => r.form === 'basket' && r.answers.area === PL.area && r.auto.time_ub.slice(0, 10) === today()).map((r) => r.answers.number).sort((a, b) => a - b);
  const us = strat(PL.recs, PL.area).filter((r) => r.auto.time_ub.slice(0, 10) === today());
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, HDR); g.strokeStyle = '#1c2733'; g.lineWidth = 1.5; g.strokeRect(0.5, 0.5, W - 1, HDR);
  g.fillStyle = '#1c2733'; g.font = 'bold 15px Arial'; g.fillText('ZBK · Daily top plan · Area ' + PL.area + ' · ' + today() + '   N ↑', 8, 18);
  g.font = '13px Arial'; g.fillText('First basket: ' + (bs.length ? 'B27' + PL.area + bs[0] : '-') + '   Last basket: ' + (bs.length ? 'B27' + PL.area + bs[bs.length - 1] : '-') + '   Supervisor: ' + S.name, 8, 37);
  g.fillText('New today: ' + (us.map((r) => r.answers.code + (r.answers.square ? ' (sq. ' + r.answers.square + ')' : '')).join(', ') || 'none') + (PL.note ? '   · ' + PL.note : ''), 8, 55);
}
function plDraw() {
  const c = $('pl'), g = c.getContext('2d'), k = window.devicePixelRatio || 1, W = PL.W, H = PL.H, v = PL.view; g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  if (PL.show.photo && PL.photo) { const [x, y] = w2s([0, 0]); const w = PL.photoW * v.ppm; g.globalAlpha = 0.9; g.drawImage(PL.photo, x, y, w, w * PL.photo.height / PL.photo.width); g.globalAlpha = 1; }
  const [wx0, wy0] = s2w(0, HDR), [wx1, wy1] = s2w(W, H);
  if (PL.show.mm) { const step = v.ppm >= 70 ? 0.1 : v.ppm >= 14 ? 0.5 : 5; g.lineWidth = 1;
    for (let x = Math.floor(wx0 / step) * step; x <= wx1; x += step) { const m = Math.abs(Math.round(x * 10) % (step < 1 ? 10 : 100)) < 0.01; g.strokeStyle = m ? '#d98b6f' : '#f0cdbf'; const sx = w2s([x, 0])[0]; g.beginPath(); g.moveTo(sx, HDR); g.lineTo(sx, H); g.stroke(); }
    for (let y = Math.floor(wy0 / step) * step; y <= wy1; y += step) { const m = Math.abs(Math.round(y * 10) % (step < 1 ? 10 : 100)) < 0.01; g.strokeStyle = m ? '#d98b6f' : '#f0cdbf'; const sy = w2s([0, y])[1]; g.beginPath(); g.moveTo(0, sy); g.lineTo(W, sy); g.stroke(); } }
  g.strokeStyle = '#1c2733'; g.lineWidth = 1.3; const cs = v.ppm < 8 ? 50 : 5;
  for (let x = Math.ceil(wx0 / cs) * cs; x <= wx1; x += cs) for (let y = Math.ceil(wy0 / cs) * cs; y <= wy1; y += cs) { const [sx, sy] = w2s([x, y]); g.beginPath(); g.moveTo(sx - 6, sy); g.lineTo(sx + 6, sy); g.moveTo(sx, sy - 6); g.lineTo(sx, sy + 6); g.stroke(); }
  g.lineJoin = g.lineCap = 'round';
  const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const [x, y] = w2s(p); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); if (close) g.closePath(); };
  for (const it of PL.items) { if (!PL.show[layerOf(it)]) continue;
    if (it.t === 's') { g.strokeStyle = it.color; g.lineWidth = it.fill ? 14 : 2.5; g.globalAlpha = it.fill ? 0.5 : 1; path(it.pts); g.stroke(); g.globalAlpha = 1; }
    else if (it.t === 'p') { const col = PL_COL[(it.code || '')[0]] || '#56677a'; path(it.pts, true); g.fillStyle = col + '22'; g.fill(); g.strokeStyle = col; g.lineWidth = 2; g.stroke();
      if (PL.tool === 'edit') for (const p of it.pts) { const [x, y] = w2s(p); g.fillStyle = '#fff'; g.fillRect(x - 5, y - 5, 10, 10); g.strokeRect(x - 5, y - 5, 10, 10); }
      const cx = it.pts.reduce((a, p) => a + p[0], 0) / it.pts.length, cy = it.pts.reduce((a, p) => a + p[1], 0) / it.pts.length; const [x, y] = w2s([cx, cy]); g.fillStyle = col; g.font = 'bold 14px Arial'; g.textAlign = 'center'; g.fillText(it.code || '?', x, y); g.font = '12px Arial'; g.fillText(polyArea(it.pts).toFixed(1) + ' m²', x, y + 15); g.textAlign = 'left'; }
    else { const [x, y] = w2s([it.x, it.y]); g.font = 'bold 14px Arial'; g.fillStyle = it.t === 'v' ? '#000' : PL_COL[it.text[0]] || '#1c2733'; if (it.t === 'v') { g.fillRect(x - 3, y - 3, 6, 6); g.fillText(it.text, x + 6, y + 5); } else g.fillText(it.text, x, y); }
  }
  if (PL.poly) { g.strokeStyle = '#b5532a'; g.lineWidth = 2; g.setLineDash([6, 5]); path(PL.poly.pts); g.stroke(); g.setLineDash([]); for (const p of PL.poly.pts) { const [x, y] = w2s(p); g.fillStyle = '#b5532a'; g.fillRect(x - 4, y - 4, 8, 8); } }
  const bar = v.ppm >= 60 ? 1 : v.ppm >= 12 ? 5 : 50; g.fillStyle = '#1c2733'; g.fillRect(10, H - 16, bar * v.ppm, 4); g.font = '12px Arial'; g.fillText(bar + ' m', 10, H - 22);
  plHeader(g);
}
const kvKeys = () => tx('kv', 'readonly', (o) => o.getAllKeys());
async function plOpen(forDraft) {
  PL.forDraft = !!forDraft; PL.recs = await parsedRecs(); PL.key = 'plan2_' + PL.area + '_' + today(); PL.note = ''; PL.poly = null;
  let items = await get('kv', PL.key);
  if (!items) { const prev = (await kvKeys()).filter((k) => String(k).startsWith('plan2_' + PL.area + '_') && k < PL.key).sort().pop();
    if (prev) { items = JSON.parse(JSON.stringify(await get('kv', prev))); PL.note = 'continued from ' + prev.slice(-10); await put('kv', items, PL.key); } else items = []; }
  PL.items = items; const bg = await get('kv', 'planbg_' + PL.area); PL.photo = bg ? await createImageBitmap(bg.blob) : null; if (bg) PL.photoW = bg.width_m;
  const codes = PL.recs.filter((r) => r.answers.code && r.answers.area === PL.area).map((r) => r.answers.code);
  $('plLabel').innerHTML = codes.map((o) => '<option>' + o + '</option>').join('') || '<option value="">nothing recorded in this area yet</option>';
  $('plArea').value = PL.area; if (forDraft) PL.tool = 'poly'; go('plan'); plSize(); plTools(); plDraw();
  $('plMsg').textContent = forDraft ? 'Draw the shape of this record: touch its corners one after the other, then press "Close shape".' : PL.note ? 'This plan was ' + PL.note + '. Erase what is gone, add what is new.' : '';
}
const plStore = () => put('kv', PL.items, PL.key);
function plHit(x, y, forErase) {
  const near = (p, r) => { const [sx, sy] = w2s(p); return Math.hypot(sx - x, sy - y) < r; };
  for (let i = PL.items.length - 1; i >= 0; i--) { const it = PL.items[i]; if (!PL.show[layerOf(it)]) continue;
    if (it.t === 'l' || it.t === 'v') { const [sx, sy] = w2s([it.x, it.y]); if (x > sx - 12 && x < sx + 90 && y > sy - 18 && y < sy + 10) return { it }; }
    else if (it.t === 'p') { const j = it.pts.findIndex((p) => near(p, 16)); if (j >= 0) return { it, idx: j }; }
    else { if (it.straight) { const j = it.pts.findIndex((p) => near(p, 16)); if (j >= 0) return { it, idx: j }; } if (it.pts.some((p) => near(p, 12))) return { it, move: true }; } }
  if (forErase) for (let i = PL.items.length - 1; i >= 0; i--) { const it = PL.items[i]; if (it.t === 'p' && PL.show.shapes) { const c = w2s([it.pts.reduce((a, p) => a + p[0], 0) / it.pts.length, it.pts.reduce((a, p) => a + p[1], 0) / it.pts.length]); if (Math.hypot(c[0] - x, c[1] - y) < 30) return { it }; } }
  return null;
}
async function plClosePoly() {
  const it = PL.poly; if (!it || it.pts.length < 3) return alert('A shape needs at least three corners.'); PL.poly = null; PL.items.push(it); await plStore(); plDraw();
  const geom = { type: 'polygon', points: it.pts.map((p) => [Number(p[0].toFixed(3)), Number(p[1].toFixed(3))]), area_m2: polyArea(it.pts), on_plan: PL.key }; const ref = { key: PL.key, item: it.id };
  if (PL.forDraft && S.draft) { S.draft.geometry = geom; S.draft.planRef = ref; it.code = S.draft.answers.code || formOf(S.draft.form).name; await plStore(); await saveDraft(); PL.forDraft = false; return openForm(); }
  askWhat(geom, ref);
}
function plInit() {
  const c = $('pl'); const xy = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  c.onpointerdown = (e) => { const [x, y] = xy(e); if (y < HDR) return; if (e.pointerType === 'pen') PL.penSeen = true; const w = s2w(x, y); c.setPointerCapture(e.pointerId);
    if (PL.tool === 'hand' || (PL.penSeen && e.pointerType === 'touch')) { PL.drag = { pan: true, x, y, vx: PL.view.x, vy: PL.view.y }; return; }
    if (PL.tool === 'pen' || PL.tool === 'fill') { PL.cur = { t: 's', color: PL.color, fill: PL.tool === 'fill', pts: [w] }; PL.items.push(PL.cur); }
    else if (PL.tool === 'line') { PL.cur = { t: 's', color: PL.color, straight: true, pts: [w, w] }; PL.items.push(PL.cur); }
    else if (PL.tool === 'poly') { if (!PL.poly) PL.poly = { t: 'p', id: uuid(), pts: [] }; const f = PL.poly.pts[0]; if (PL.poly.pts.length >= 3 && Math.hypot(w2s(f)[0] - x, w2s(f)[1] - y) < 16) return plClosePoly(); PL.poly.pts.push(w); plDraw(); }
    else if (PL.tool === 'label') { const t = $('plLabel').value; if (!t) return alert('Record something in this area first; labels are picked, not typed.'); PL.items.push({ t: 'l', text: t, x: w[0], y: w[1] }); plDraw(); plStore(); }
    else if (PL.tool === 'level') { const t = prompt('Level at this point (for example 761.32)'); if (t) { PL.items.push({ t: 'v', text: t, x: w[0], y: w[1] }); plDraw(); plStore(); } }
    else if (PL.tool === 'edit') { const h = plHit(x, y); if (h) PL.drag = { ...h, last: w }; }
    else if (PL.tool === 'erase') { const h = plHit(x, y, true); if (h && (!h.it.rec || confirm('This shape belongs to ' + h.it.code + '. Remove it from the plan? The record stays.'))) { PL.items.splice(PL.items.indexOf(h.it), 1); plDraw(); plStore(); } } };
  c.onpointermove = (e) => { const [x, y] = xy(e); const w = s2w(x, y);
    if (PL.cur) { if (PL.cur.straight) PL.cur.pts[1] = w; else PL.cur.pts.push(w); plDraw(); }
    else if (PL.drag && PL.drag.pan) { PL.view.x = PL.drag.vx - (x - PL.drag.x) / PL.view.ppm; PL.view.y = PL.drag.vy - (y - PL.drag.y) / PL.view.ppm; plDraw(); }
    else if (PL.drag) { const it = PL.drag.it, dx = w[0] - PL.drag.last[0], dy = w[1] - PL.drag.last[1]; PL.drag.last = w;
      if (it.t === 'l' || it.t === 'v') { it.x += dx; it.y += dy; } else if (PL.drag.idx != null) it.pts[PL.drag.idx] = w; else it.pts = it.pts.map((p) => [p[0] + dx, p[1] + dy]); plDraw(); } };
  c.onpointerup = c.onpointercancel = () => { if (PL.cur || (PL.drag && !PL.drag.pan)) plStore(); PL.cur = null; PL.drag = null; };
  document.querySelectorAll('[data-pcol]').forEach((b) => { b.onclick = () => { PL.color = b.dataset.pcol; if (!['pen', 'line', 'fill'].includes(PL.tool)) PL.tool = 'pen'; plTools(); }; });
  document.querySelectorAll('[data-ptool]').forEach((b) => { b.onclick = () => { PL.tool = b.dataset.ptool; if (PL.tool === 'fill' && !['#f2c400', '#e67e22'].includes(PL.color)) PL.color = '#f2c400'; plTools(); plDraw(); }; });
  $('plArea').innerHTML = AREAS.map((a) => '<option>' + a + '</option>').join(''); $('plArea').onchange = () => { PL.area = $('plArea').value; plOpen(); };
  const zoom = (f) => { const cx = s2w(PL.W / 2, (PL.H + HDR) / 2); PL.view.ppm = Math.min(400, Math.max(2, PL.view.ppm * f)); PL.view.x = cx[0] - PL.W / 2 / PL.view.ppm; PL.view.y = cx[1] - (PL.H - HDR) / 2 / PL.view.ppm; plDraw(); };
  $('plIn').onclick = () => zoom(1.5); $('plOut').onclick = () => zoom(1 / 1.5);
  $('plClose').onclick = plClosePoly;
  $('plBg').onclick = () => $('plFile').click();
  $('plFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const wm = Number(prompt('How many meters wide is the ground this picture shows?', '30')) || 30; const blob = await reduce(f, 4000); await put('kv', { blob, width_m: wm }, 'planbg_' + PL.area); PL.photo = await createImageBitmap(blob); PL.photoW = wm; PL.show.photo = true; plTools(); plDraw(); };
  $('plUndo').onclick = () => { if (PL.poly) { PL.poly.pts.pop(); if (!PL.poly.pts.length) PL.poly = null; } else PL.items.pop(); plDraw(); plStore(); };
  $('plSave').onclick = () => plRecord(false); $('plSnip').onclick = () => plRecord(true);
  const lb = $('plLayers'); for (const [k, name] of PL_LAYERS) { const s = document.createElement('span'); s.className = 'chip'; s.dataset.layer = k; s.textContent = name; s.onclick = () => { PL.show[k] = !PL.show[k]; plTools(); plDraw(); }; lb.appendChild(s); }
  window.addEventListener('resize', () => { if ($('s-plan').classList.contains('on')) { plSize(); plDraw(); } });
}
// The plan as a record: one per area and day, updated at each save; a snippet adds a picture of the present view.
async function plRecord(snippet) {
  const blob = await new Promise((r) => $('pl').toBlob(r, 'image/jpeg', 0.9)); const idKey = 'planrec_' + PL.key; const id = (await get('kv', idKey)) || uuid(); await put('kv', id, idKey);
  const old = await get('records', id); const prev = old ? JSON.parse(old.payload) : null; let photos = prev ? prev.photos : [];
  const { row } = await addPhoto(blob, 'sketch', id);
  if (snippet) photos = [...photos, row.id]; else { if (photos[0]) await tx('photos', 'readwrite', (o) => o.delete(photos[0])); photos = [row.id, ...photos.slice(1)]; }
  const ans = { area: PL.area, date: today(), labels: PL.items.filter((i) => i.t === 'l').map((i) => i.text), shapes: PL.items.filter((i) => i.t === 'p').map((i) => i.code || '?'), levels: PL.items.filter((i) => i.t === 'v').length, strokes: PL.items.filter((i) => i.t === 's').length };
  await storeRecord({ id, form: 'plan', form_version: 2, answers: ans, photos, geometry: null, auto: prev ? prev.auto : autoFields(), drawing: PL.items, edited_at: prev ? new Date().toISOString() : undefined }, FORMS.plan.title(ans));
  $('plMsg').textContent = snippet ? 'A picture of this view was added to the plan record (' + (photos.length - 1) + ' snippet(s)).' : 'Plan saved as a record. It stays open and can be continued.';
}
function plTools() {
  document.querySelectorAll('[data-ptool]').forEach((b) => { b.style.background = b.dataset.ptool === PL.tool ? '#cfe0ec' : '#fff'; });
  document.querySelectorAll('[data-pcol]').forEach((b) => { b.style.outline = b.dataset.pcol === PL.color ? '3px solid #27455c' : 'none'; });
  document.querySelectorAll('[data-layer]').forEach((s) => s.classList.toggle('on', !!PL.show[s.dataset.layer]));
  $('plClose').style.display = PL.tool === 'poly' ? '' : 'none';
}
// Area and length of a walked shape, in meters, from its latitude and longitude.
function geoMeasure(pts, closed) {
  const lat0 = pts[0][0] * Math.PI / 180; const m = pts.map((p) => [p[1] * 111320 * Math.cos(lat0), p[0] * 110540]);
  let len = 0; for (let i = 1; i < m.length; i++) len += Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]);
  return closed ? { area_m2: polyArea(m), length_m: len + Math.hypot(m[0][0] - m[m.length - 1][0], m[0][1] - m[m.length - 1][1]) } : { length_m: len };
}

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
    else if (g && g.type === 'polygon') { /* drawn on the plan, in the plan's own meters */ }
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
  if (kind === 'point') { if (!S.pos) return alert('No position yet. The GPS is still searching; outdoors it finds itself sooner.'); return askWhat({ type: 'point', points: [[S.pos.lat, S.pos.lon]], acc_m: S.pos.acc }, null); }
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
    const pts = w.pts.map((p) => [p[0], p[1]]); if (pts.length < (w.kind === 'area' ? 3 : 2)) return alert('Too few points were taken on the way. Walk it again, a little slower.');
    askWhat({ type: w.kind, points: pts, acc_m: Math.max(...w.pts.map((p) => p[2])), seconds: Math.round((Date.now() - w.t0) / 1000), ...geoMeasure(pts, w.kind === 'area') }, null);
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
  const ready = () => { $('who').textContent = S.name; $('setup').style.display = 'none'; $('home2').style.display = 'block'; startGps(); refreshHome(); showMap(); };
  if (S.name) ready();
  $('saveName').onclick = async () => { const n = $('name').value.trim(); if (!n) return; S.name = n; await put('kv', n, 'name'); ready(); };
  document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { if (S.name) (b.dataset.go === 'plan' ? plOpen() : go(b.dataset.go)); }; });
  await loadCustomForms(); history.replaceState({ s: 'home' }, '');
  $('back').onclick = () => history.back();
  $('newRec').onclick = () => go('pick'); plInit(); plTools();
  $('resume').onclick = async () => { S.draft = await get('kv', 'draft'); if (S.draft) openForm(); };
  $('saveRec').onclick = saveRecord; $('cancelRec').onclick = async () => { if (!confirm(S.draft.editing ? 'Leave without saving the changes?' : 'Leave and throw away this unfinished record?')) return; S.draft = null; await dropDraft(); go('home'); };
  $('addPhoto').onclick = camOpen; $('camTake').onclick = camTake; $('camBack').onclick = () => history.back(); $('camSys').onclick = () => { history.back(); setTimeout(() => $('cam').click(), 150); };
  $('cam').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const sp = await space(); if (sp.quota && sp.free < f.size * 3 + 5e7) return alert('Not enough space left for this photo. Free space on the phone first.'); await attachPhoto(f, 'camera'); };
  $('addSketch').onclick = () => { sk.strokes = []; skDraw(); go('sketch'); };
  $('skUndo').onclick = () => { sk.strokes.pop(); skDraw(); }; $('skClear').onclick = () => { sk.strokes = []; skDraw(); };
  $('skDone').onclick = async () => { if (sk.strokes.length) { const blob = await new Promise((r) => $('sk').toBlob(r, 'image/jpeg', 0.85)); await attachPhoto(blob, 'sketch'); } history.back(); };
  skInit();
  $('recPoint').onclick = () => { if (!S.pos) return alert('No position yet. The GPS is still searching.'); S.draft.geometry = { type: 'point', points: [[S.pos.lat, S.pos.lon]], acc_m: S.pos.acc }; saveDraft(); openForm(); };
  $('recShape').onclick = () => { if (S.draft.answers.area) PL.area = S.draft.answers.area; plOpen(true); };
  $('whatLink').onclick = linkExisting; $('whatNone').onclick = () => (S.pending.planRef ? plOpen() : go('home')); $('dSave').onclick = saveDesign;
  $('gPoint').onclick = () => geomButton('point'); $('gLine').onclick = () => geomButton('line'); $('gArea').onclick = () => geomButton('area');
  $('syncNow').onclick = sync; $('syncFull').onclick = syncFull; $('mk50').onclick = bulkRecords; $('mk20').onclick = bulkPhotos; $('mkReport').onclick = report; $('wipe').onclick = wipe; $('bgUp').onclick = bgUpload;
  document.querySelectorAll('[data-tiles]').forEach((b) => { b.onclick = () => loadTiles(Number(b.dataset.tiles)); });
  setInterval(tick, 15000); tick(); setInterval(gpsShow, 1000);
})();
