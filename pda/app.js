// PDA, the field recording app (task PDA; begun 2026-12-15 as a proof that answers one question on a real Android phone:
// can an installed web app record a full field day with no network (records, photos, map layers, walked geometry)
// and upload it in the evening without loss? Test data only. Records live in IndexedDB, photo and tile files in the
// browser's private file store (OPFS), uploads go to the edge function pda-sync.
// Owner's rule (2026-12-15): the app never tests whether there is a network. It touches the network only when the
// user presses Sync now or sends the report.
'use strict';
const APP_VERSION = '0.37'; // versions are 0.N until the app is stable, then 1.0 (owner, 2026-12-18); before 0.25 they were called trial-N
const CFG = window.PDA_CONFIG || { code: 'PDA', name: 'PhotoDocoApp', project: 'ZBK' }; // name, mailbox and project: pda-config.js
const API = 'https://mzjfnyjparfdeiohlxoa.supabase.co/functions/v1/pda-sync';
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
const FEATURE_STD = ['Wall', 'Floor', 'Installation', 'Hearth', 'Kiln', 'Pit']; let FEATURE_TYPES = FEATURE_STD.slice(); // the table of feature types (0.32): changed by Admin and PI in Tools, shared at Sync
// The sites of the project (0.33). A site holds areas; the app knows where it lies (to choose it by the device's
// position, to show its files first and to take its standard orthophotos), the grid its surveyors use, and how far its
// sea level (the geoid, EGM96) lies above the ellipsoid that satellite heights are counted from: +18.9 m at Ein Gedi,
// -29.8 m at ZBK. More sites, in Mongolia or elsewhere, are added to the cloud's table (pda.config 'sites', read at
// Sync) and reach every device with no new version of the app.
const SITES_STD = [{ name: 'ZBK', lat: 47.233, lon: 110.37, km: 40, grid: 'UTM zone 49 north', geoid_m: -29.8 }, { name: 'Ein Gedi', lat: 31.461, lon: 35.389, km: 20, grid: 'ITM', geoid_m: 18.9 }];
let SITES = SITES_STD.slice(); const sitesOk = (v) => Array.isArray(v) && v.length && v.every((x) => x && typeof x.name === 'string' && Number.isFinite(x.lat) && Number.isFinite(x.lon));
const siteAt = (p) => (p ? SITES.map((x) => [locM(x.lat, x.lon, p.lat, p.lon) / 1000, x]).filter(([d, x]) => d <= (x.km || 30)).sort((a, b) => a[0] - b[0]).map((x) => x[1])[0] || null : null);
const sitesList = () => [...new Set([...SITES.map((x) => x.name), ...LOCS.filter((l) => !l.withdrawn && l.level === 1).map((l) => l.name)])];
const REL_PAIRS = [['is above', 'is below'], ['cuts', 'is cut by'], ['fills', 'is filled by'], ['abuts', 'is abutted by'], ['seals', 'is sealed by'], ['is the same as', 'is the same as'], ['is contemporary with', 'is contemporary with'], ['bonds with', 'bonds with']];
const RELS = [...new Set(REL_PAIRS.flat())]; const REL_INV = {}; for (const [a, b] of REL_PAIRS) { REL_INV[a] = b; REL_INV[b] = a; }
const LEVEL_POS = ['NW', 'N', 'NE', 'W', 'Center', 'E', 'SW', 'S', 'SE'];
// (0.36) Two methods of recording in one app (owner, 2026-12-23). 'eingedi': Area, Square, Locus, Feature, Basket, Object.
// 'mongolia': the PI's excavation procedures and his 2024 Access database, in his words only: Area, Excavation Unit,
// Basket. The method is picked by hand in Tools, never by position; an Admin or PI can lock the Mongolia method for the
// whole team (pda.config method_lock, read with the team's tables). Records of both methods live side by side.
let METHOD = 'eingedi', METHOD_LOCK = '';
const isMon = () => METHOD === 'mongolia';
const isBk = (r) => r.form === 'basket' || r.form === 'mbasket';
const isUnit = (r) => r.form === 'locus' || r.form === 'feature' || r.form === 'unit';
const strat = (recs, area) => recs.filter((r) => (isMon() ? r.form === 'unit' : r.form === 'locus' || r.form === 'feature') && r.answers.code && (!area || r.answers.area === area));
// Codes (0.32, the tester's scheme): kind letter, year, area letter, area prefix (one digit), running number within the
// area and prefix: three digits for a locus or feature, four for a basket. L27B3001 is locus 1 of prefix 3 in area B of
// 2027; B27B30001 is basket 1 there. The tablet numbers by itself, with or without internet: a tablet belongs to a person
// and an area, and two tablets in one area take different prefixes (set in the Area record), so their numbers never meet.
// A record made before 0.32 has no prefix and keeps its old code.
const pad = (n, w) => String(n).padStart(w, '0');
const typeText = (a) => { const t = a.definition || a.type || '', o = a.definition_other || a.type_other; return t === 'Other' && o ? o : t; };
const areaRec = (recs, area) => recs.find((r) => r.form === 'area' && r.answers.area === area);
const areaPrefix = (recs, area) => { const r = areaRec(recs, area); return String((r && r.answers.prefix) || '1'); };
const siteOf = (recs, area) => { const r = areaRec(recs, area); return (r && r.answers.site) || ''; };
function nextNo(recs, forms, area, prefix) { return Math.max(0, ...recs.filter((r) => forms.includes(r.form) && r.answers.area === area && String(r.answers.prefix || '') === prefix).map((r) => Number(r.answers.number) || 0)) + 1; }
const takeNo = (a, recs, forms) => { if (!a.number) { a.prefix = areaPrefix(recs, a.area); a.number = nextNo(recs, forms, a.area, a.prefix); } };
const unitCode = (letter, a, w) => letter + '27' + a.area + (a.prefix ? a.prefix + pad(a.number, w) : a.number);
const areaField = { key: 'area', label: 'Area', type: 'chips', options: AREAS, must: true, kept: true };
const numField = (label) => ({ key: 'number', label: label + ', given by the app', type: 'auto' });
const stratFields = [
  { key: 'reason', label: 'Reason for opening', type: 'text' }, { key: 'phase', label: 'Phase', type: 'line' },
  { key: 'relations', label: 'Stratigraphic relations', type: 'relations' },
  { key: 'upper', label: 'Upper levels', type: 'levels' }, { key: 'lower', label: 'Lower levels', type: 'levels' } ];
const stratDerive = (letter) => (a, recs) => { if (a.area) takeNo(a, recs, ['locus', 'feature']); a.code = a.area ? unitCode(typeof letter === 'function' ? letter(a) : letter, a, 3) : null; return { number: a.code || 'choose the area first' }; };
const belongs = { key: 'belongs', label: 'Belongs to (area, locus, feature, basket)', type: 'choice', options: (recs) => recs.filter((r) => r.answers.code).map((r) => r.answers.code + ' · ' + (typeText(r.answers) || r.form)) };
const FORMS = {
  area: { id: 'area', version: 2, name: 'Area', about: 'An excavation area of a site. It has a letter only. Opened once, by the area manager.', fields: [
    { key: 'site', label: 'Site', type: 'chips', options: () => sitesList(), must: true, kept: true, def: () => { const here = siteAt(S.pos); if (here) return here.name; const pl = placeAt(S.pos); return pl ? sitesList().find((x) => pl.names.includes(x)) : undefined; } },
    { key: 'area', label: 'Area letter', type: 'chips', options: AREAS, must: true },
    { key: 'prefix', label: 'Area prefix: the digit that opens every locus, feature and basket number given by this tablet in this area (two tablets in one area take different digits)', type: 'chips', options: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], must: true, def: '1', showIf: () => !isMon() },
    { key: 'bank', label: 'Number bank of the area: the first digit of its unit numbers (1 gives units 101-199 and baskets 1001-1999; in 2024 Area G had 7)', type: 'chips', options: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], must: true, showIf: () => isMon() },
    { key: 'manager', label: 'Area manager', type: 'line', kept: true }, { key: 'text', label: 'Description', type: 'text' } ],
    derive: (a) => { a.code = a.area ? 'Area ' + a.area : null; return {}; }, title: (a) => 'Area ' + a.area + (a.site ? ' · ' + a.site : '') },
  locus: { id: 'locus', version: 3, name: 'Locus', about: 'A deposit: soil, fill, collapse, accumulation.', fields: [areaField, numField('Locus number'),
    { key: 'definition', label: 'Type', type: 'choice', options: [...LOCUS_DEFS, 'Other'], must: true }, { key: 'definition_other', label: 'Other type, written by hand', type: 'line', must: true, showIf: (a) => a.definition === 'Other' }, ...stratFields,
    { key: 'matrix', label: 'Description of matrix (hardness, color, sherds, bones)', type: 'text' }, { key: 'closed', label: 'Closed (the locus was closed)', type: 'checkdate' } ],
    derive: stratDerive('L'), title: (a) => a.code + ' · ' + typeText(a) + (a.uncertain ? ' (?)' : '') + (a.closed ? ' · closed' : '') },
  feature: { id: 'feature', version: 3, name: 'Feature', about: 'A built or cut thing: wall, floor, installation, hearth, kiln, pit.', fields: [areaField, numField('Feature number'),
    { key: 'type', label: 'Type of feature', type: 'choice', options: () => [...FEATURE_TYPES, 'Other'], must: true }, { key: 'type_other', label: 'Other type, written by hand', type: 'line', must: true, showIf: (a) => a.type === 'Other' }, ...stratFields,
    { key: 'orientation', label: 'Wall: orientation', type: 'chips', options: ['E-W', 'N-S', 'NE-SW', 'NW-SE'], showIf: (a) => a.type === 'Wall' },
    { key: 'material', label: 'Material', type: 'multi', options: ['Fieldstone', 'Dressed stone', 'Mudbrick', 'Fired brick', 'Rammed earth', 'Wood', 'Clay'] },
    { key: 'courses', label: 'Wall: number of courses', type: 'number', showIf: (a) => a.type === 'Wall' }, { key: 'rows', label: 'Wall: number of rows', type: 'number', showIf: (a) => a.type === 'Wall' },
    { key: 'dimensions', label: 'Dimensions (free text)', type: 'line' },
    { key: 'floating', label: 'Floating', type: 'checkdate' }, { key: 'dismantled', label: 'Dismantled', type: 'checkdate' },
    { key: 'text', label: 'Description', type: 'text' } ],
    derive: stratDerive((a) => (a.type === 'Wall' ? 'W' : 'F')), title: (a) => a.code + ' · ' + typeText(a) + (a.uncertain ? ' (?)' : '') },
  basket: { id: 'basket', version: 3, name: 'Basket', about: 'What was taken out of one locus.', fields: [
    { key: 'parent', label: 'Locus', type: 'choice', options: (recs) => recs.filter((r) => r.form === 'locus' && r.answers.code).map((r) => r.answers.code + ' · ' + typeText(r.answers)), must: true, kept: true },
    numField('Basket number'),
    { key: 'contents', label: 'Contents (several may be chosen)', type: 'multi', options: ['Pottery', 'Bones', 'Bone-Object', 'Metal', 'Figurine', 'Ground-Stone', 'Stone-Tool', 'Flint', 'Wood', 'Charcoal', 'Glass', 'C14', 'Soil sample', 'Flotation', 'Geology', 'Sample'], must: true },
    { key: 'upper', label: 'Upper level', type: 'number' }, { key: 'lower', label: 'Lower level', type: 'number' },
    { key: 'comments', label: 'Comments', type: 'text' } ],
    derive: (a, recs) => { if (!a.parent) { a.code = null; return { number: 'choose the locus first' }; } a.area = a.parent[3]; takeNo(a, recs, ['basket']); a.code = unitCode('B', a, 4); return { number: a.code + '    tag: ' + (siteOf(recs, a.area) || 'ZBK') + ' / Area ' + a.area + ' / ' + a.parent.split(' ')[0] + ' / ' + a.code }; },
    title: (a) => a.code + ' · ' + (a.contents || []).join(', ') + ' · ' + a.parent.split(' ')[0] },
  object: { id: 'object', version: 1, name: 'Object', about: 'A single find in a basket, for example a coin. Its number is the basket number, a dot, and a running number.', fields: [
    { key: 'basket', label: 'Basket', type: 'choice', options: (recs) => recs.filter((r) => r.form === 'basket' && r.answers.code).map((r) => r.answers.code + ' · ' + (r.answers.contents || []).join(', ')), must: true, kept: true },
    numField('Object number'),
    { key: 'type', label: 'Kind of object', type: 'choice', options: ['Coin', 'Bead', 'Metal object', 'Figurine', 'Bone object', 'Glass', 'Stone tool', 'Ceramic vessel', 'Tile or brick', 'Other'], must: true },
    { key: 'level', label: 'Level', type: 'number' }, { key: 'text', label: 'Description', type: 'text' } ],
    derive: (a, recs) => { if (!a.basket) { a.code = null; return { number: 'choose the basket first' }; } const b = a.basket.split(' ')[0]; a.area = b[3]; if (!a.number || a.of !== b) { a.of = b; a.number = Math.max(0, ...recs.filter((r) => r.form === 'object' && r.answers.of === b).map((r) => r.answers.number || 0)) + 1; } a.code = b + '.' + a.number; return { number: a.code }; },
    title: (a) => a.code + ' · ' + a.type },
  log: { id: 'log', version: 1, name: 'Day log', about: 'Free text: the area manager or team leader describes the events of the day.', fields: [areaField, { key: 'text', label: 'What happened', type: 'text', must: true, rows: 10 } ],
    title: (a, d) => 'Log · Area ' + a.area + ' · ' + recTime(d.auto).slice(0, 10) },
  context: { id: 'context', version: 1, name: 'Survey or other record (test form)', about: 'The test form of the first proof.', fields: [
    { key: 'pit', label: 'Pit', type: 'choice', options: ['1 Street', '2 Structure', '3 City wall', '4 Gate', '5 Canal section'], must: true },
    { key: 'kind', label: 'Type', type: 'chips', options: ['layer', 'fill', 'cut', 'wall', 'floor'], must: true },
    { key: 'color', label: 'Soil color (Munsell)', type: 'choice', options: ['10YR 5/3', '10YR 4/2', '7.5YR 5/4', '2.5Y 6/3'] },
    { key: 'depth', label: 'Depth (cm)', type: 'number' }, { key: 'text', label: 'Description', type: 'text' } ],
    title: (a, d) => (a.pit || d.geometry && d.geometry.type || 'Record') + ' · ' + (a.kind || '') },
  plan: { id: 'plan', version: 2, name: 'Daily top plan', fields: [], title: (a) => 'Daily top plan · Area ' + a.area + ' · ' + a.date } };
FORMS.square = { id: 'square', version: 2, name: 'Square', about: 'A square of the excavation grid inside an area.', fields: [areaField,
  { key: 'name', label: 'ID of the square (for example AI18)', type: 'line', must: true }, { key: 'size', label: 'Size', type: 'chips', options: ['1 x 1 m', '2 x 2 m', '3 x 3 m', '4 x 4 m', '5 x 5 m'] }, { key: 'text', label: 'Notes', type: 'text' } ],
  derive: (a) => { a.code = a.area && a.name ? 'Sq ' + a.name : null; return {}; }, title: (a) => 'Square ' + a.name + ' · Area ' + a.area };
// ---- the Mongolia method (0.36): the Excavation Unit Form and the Daily Basket List of the PI's procedures ----
// Numbers come from the bank of the area: units 101-199 in Area A, 201-299 in B; baskets ten times larger, 1001-1999 in A.
const UNIT_DEFS = ['Top soil', 'Accumulation', 'Accumulation below top soil', 'Accumulation above floor', 'Debris', 'Fill', 'Floor', 'Wall', 'Pit', 'Pit fill', 'Post hole', 'Installation', 'Hearth layer', 'Ashy layer', 'Sterile sediment'];
const UNIT_REASONS = ['Opening of the area', 'Change in sediment', 'Excavating pit', 'Excavating post hole', 'Exploring', 'Expanding', 'Splitting a unit'];
const UNIT_RELS = ['is below', 'is above', 'seals', 'is sealed by', 'approaches to', 'abuts'];
const BASKET_CONTENTS = ['Pottery', 'Bones', 'Bone-Object', 'Metal', 'Figurine', 'Ground-Stone', 'Stone-Tool', 'Flint', 'C14', 'Sample', 'Flotation', 'Geology', 'Wood', 'Charcoal', 'Soil sample', 'Bulk sample', 'Block sample', 'Glass', 'Stone']; // the procedures' list, then what the 2024 Basket List also holds
// The bank's digit is set in the Area record (2024: Area G took 7, so units 701... and baskets 7001...); without it the place of the letter is taken (A 1, B 2).
const bankBase = (recs, area, mult) => { const r = areaRec(recs, area); return (Number(r && r.answers.bank) || AREAS.indexOf(area) + 1) * mult; };
function bankNo(a, recs, form, mult) { if (!a.number || a.bank_area !== a.area) { a.bank_area = a.area; a.number = Math.max(bankBase(recs, a.area, mult), ...recs.filter((r) => r.form === form && r.answers.area === a.area).map((r) => Number(r.answers.number) || 0)) + 1; } }
const otherText = (v, o) => (v === 'Other' && o ? o : v || '');
FORMS.unit = { id: 'unit', version: 1, name: 'Excavation Unit', about: 'Excavation Unit Form. A new unit is opened with every change; its number comes from the bank of the area.', fields: [areaField, numField('Unit Number'),
  { key: 'team_leader', label: 'Team Leader', type: 'line', kept: true },
  { key: 'relations', label: 'Stratigraphy: unit above, unit below (above, below, seals, sealed by, approaching to, abuts to)', type: 'relations', rels: UNIT_RELS },
  { key: 'sw_e', label: 'Unit Southwest Corner, E (RTK)', type: 'number' }, { key: 'sw_n', label: 'Unit Southwest Corner, N (RTK)', type: 'number' },
  { key: 'dimensions', label: 'Unit Dimensions, m E-W by m N-S (for example 4*4)', type: 'line', def: '4*4' },
  { key: 'upper', label: 'Upper level', type: 'levels', pos: ['NW', 'NE', 'SW', 'SE'] }, { key: 'lower', label: 'Lower level', type: 'levels', pos: ['NW', 'NE', 'SW', 'SE'] },
  { key: 'reason', label: 'Reason for opening', type: 'choice', options: [...UNIT_REASONS, 'Other'], must: true }, { key: 'reason_other', label: 'Other reason, written by hand', type: 'line', must: true, showIf: (a) => a.reason === 'Other' },
  { key: 'definition', label: 'Definition', type: 'choice', options: [...UNIT_DEFS, 'Other'], must: true }, { key: 'definition_other', label: 'Other definition, written by hand', type: 'line', must: true, showIf: (a) => a.definition === 'Other' },
  { key: 'borders', label: 'Borders', type: 'text' },
  { key: 'matrix', label: 'Description of Matrix (hardness, color, quantity of sherds, bones etc.)', type: 'text' },
  { key: 'special_finds', label: 'Special finds', type: 'text' },
  { key: 'on_plan', label: 'Plan drawn', type: 'check' },
  { key: 'closed', label: 'Closed (date close)', type: 'checkdate' },
  { key: 'checked_by', label: 'Checked by (team leader)', type: 'line' },
  { key: 'cancelled', label: 'Cancelled', type: 'check' } ],
  derive: (a, recs) => { if (!a.area) { a.code = null; return { number: 'choose the area first' }; } bankNo(a, recs, 'unit', 100); a.code = String(a.number); a.method = 'mongolia';
    const bs = recs.filter((r) => r.form === 'mbasket' && r.answers.parent && r.answers.parent.split(' ')[0] === a.code).map((r) => r.answers.code);
    return { number: 'Unit ' + a.code + (bs.length ? '    baskets: ' + bs.join(', ') : '') }; },
  title: (a) => 'Unit ' + a.code + ' · ' + typeText(a) + ' · Area ' + a.area + (a.closed ? ' · closed' : '') + (a.cancelled ? ' · cancelled' : '') };
FORMS.mbasket = { id: 'mbasket', version: 1, name: 'Basket', about: 'A line of the Daily Basket List. One kind of content in a basket; every sample receives its own basket.', fields: [
  { key: 'parent', label: 'Excavation Unit', type: 'choice', options: (recs) => recs.filter((r) => r.form === 'unit' && r.answers.code && !r.answers.closed && !r.answers.cancelled).map((r) => r.answers.code + ' · ' + typeText(r.answers) + ' · Area ' + r.answers.area), must: true, kept: true },
  numField('Basket'),
  { key: 'contents', label: 'Contents', type: 'choice', options: [...BASKET_CONTENTS, 'Other'], must: true }, { key: 'contents_other', label: 'Other contents, written by hand', type: 'line', must: true, showIf: (a) => a.contents === 'Other' },
  { key: 'upper', label: 'Upper level', type: 'number' }, { key: 'lower', label: 'Lower level', type: 'number' },
  { key: 'context', label: 'Context (filled from the definition of the unit; change it if needed)', type: 'line' },
  { key: 'comments', label: 'Comments on content of the basket', type: 'text' },
  { key: 'restoration', label: 'Restoration', type: 'check' } ],
  derive: (a, recs) => { if (!a.parent) { a.code = null; return { number: 'choose the Excavation Unit first' }; } const un = a.parent.split(' ')[0], u = recs.find((r) => r.form === 'unit' && r.answers.code === un);
    a.area = u ? u.answers.area : a.area; if (!a.area) { a.code = null; return { number: 'choose the Excavation Unit first' }; } bankNo(a, recs, 'mbasket', 1000); a.code = String(a.number); a.method = 'mongolia';
    if (u && (!a.context || a.context_of !== un)) { a.context = typeText(u.answers); a.context_of = un; }
    return { number: 'Basket ' + a.code + '    tag: ' + (siteOf(recs, a.area) || CFG.project) + ' · Area ' + a.area + ' · Unit ' + un + ' · Basket ' + a.code + (a.contents ? ' · ' + otherText(a.contents, a.contents_other) : '') }; },
  title: (a) => 'Basket ' + a.code + ' · ' + otherText(a.contents, a.contents_other) + ' · Unit ' + a.parent.split(' ')[0] };
// Pottery sorting (0.37): the third table of the PI's database, one line per basket.
FORMS.pottery = { id: 'pottery', version: 1, name: 'Pottery sorting', about: 'Per basket: the sherds counted by period, as in the project database.', fields: [
  { key: 'parent', label: 'Basket', type: 'choice', options: (recs) => recs.filter((r) => r.form === 'mbasket' && r.answers.code).map((r) => r.answers.code + ' · ' + otherText(r.answers.contents, r.answers.contents_other) + ' · Unit ' + String(r.answers.parent).split(' ')[0]), must: true },
  { key: 'total_sherds', label: 'Total sherds', type: 'number' }, { key: 'sherds_unknown', label: 'Sherds unknown', type: 'number' }, { key: 'neolithic', label: 'Neolithic', type: 'number' }, { key: 'liao', label: 'Liao', type: 'number' }, { key: 'modern', label: 'Modern', type: 'number' },
  { key: 'total_for_drawing', label: 'Total for drawing', type: 'number' }, { key: 'ground_stone_tools', label: 'Ground stone tools', type: 'number' }, { key: 'flakes', label: 'Flakes', type: 'number' },
  { key: 'complete_vessels', label: 'Complete vessels', type: 'check' }, { key: 'remarks', label: 'Remarks', type: 'text' } ],
  derive: (a, recs) => { const bn = a.parent ? String(a.parent).split(' ')[0] : ''; const b = recs.find((r) => r.form === 'mbasket' && r.answers.code === bn); if (b) a.area = b.answers.area; a.basket = bn; a.method = 'mongolia'; return {}; },
  title: (a) => 'Pottery sorting · Basket ' + (a.basket || '') };
const MON_GROUP = ['Mongolia method', ['unit', 'mbasket', 'pottery', 'area']];
const FORM = FORMS.context; const FORM_GROUPS = [['Technical (the frame of the excavation)', ['area', 'square']], ['Archaeological', ['locus', 'feature', 'basket', 'object']], ['Other', ['log']]];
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
const S = { name: '', role: '', user: null, device: '', pos: null, draft: null, stats: {}, walk: null };
function deviceType() {
  const ua = navigator.userAgent; const sys = /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : 'other';
  const kind = sys === 'Windows' ? 'laptop' : Math.min(screen.width, screen.height) >= 600 ? 'tablet' : 'phone';
  return kind + ', ' + sys;
}
// Local time by place (owner, 2026-12-18): only local time is shown and written. The GPS position decides the zone:
// Mongolia (center and east) is ULAT (UTC+8); Israel is IST (UTC+2) or IDT (UTC+3). The last zone found is kept on the
// device for the moments with no position; anywhere else the device's own zone is used. The exact instant (iso) is kept
// inside each record, unseen, so that records of the two countries can be put in one order.
const TZONES = [{ id: 'Asia/Ulaanbaatar', box: [41.5, 52.2, 96, 120], label: () => 'MON' }, { id: 'Asia/Jerusalem', box: [29.4, 33.4, 34.2, 35.95], label: () => 'ILS' }];
function zoneNow() {
  const p = S.pos; let z = null;
  if (p) z = TZONES.find((x) => p.lat >= x.box[0] && p.lat <= x.box[1] && p.lon >= x.box[2] && p.lon <= x.box[3]) || null;
  if (z) { try { localStorage.setItem('pda_zone', z.id); } catch (e) { /* private mode */ } return z; }
  let saved = null; try { saved = localStorage.getItem('pda_zone'); } catch (e) { /* private mode */ }
  if (!p && saved) { z = TZONES.find((x) => x.id === saved); if (z) return z; }
  return { id: Intl.DateTimeFormat().resolvedOptions().timeZone, label: () => 'local' };
}
function times(d = new Date()) {
  const z = zoneNow(); let local, name = '';
  try { local = new Intl.DateTimeFormat('sv-SE', { timeZone: z.id, dateStyle: 'short', timeStyle: 'short' }).format(d);
    name = (new Intl.DateTimeFormat('en-US', { timeZone: z.id, timeZoneName: 'shortOffset' }).formatToParts(d).find((x) => x.type === 'timeZoneName') || {}).value || ''; }
  catch (e) { local = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' }).format(d); }
  const m = /GMT([+-])(\d+)(?::(\d+))?/.exec(name); const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 0;
  const label = z.label(off, name.replace('GMT', 'UTC') || 'local');
  return { local: local + ' ' + label, ub: local + ' ' + label, label, zone: z.id, iso: d.toISOString() };
}
const recTime = (a) => a.time_local || a.time_ub || '';
// ---------- locations (0.28; owner, 2026-12-18) ----------
// The table of locations: four nested levels (1 country and site, 2 an area within the site, 3 an excavation area or
// dig square, 4 a point). A location is a circle (center, radius) or a polygon. The chain of locations that hold the
// device's position is the "place": shown at the top, written into every record and photo, used in photo file names;
// the user may change it in a record before saving. The table lives on the device and in the cloud (pda.locations).
let LOCS = [], locEd = null;
const LOC_RADIUS = [0, 5000, 500, 10, 2], LOC_LEVELS = ['', '1 Country and site', '2 Area within the site', '3 Excavation area or square', '4 Point'];
const locM = (a, b, c, d) => { const r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) * r / 2), y = (c - a) * r; return Math.sqrt(x * x + y * y) * 6371000; };
function locPolyIn(poly, p) { let inside = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [yi, xi] = poly[i], [yj, xj] = poly[j]; if ((yi > p.lat) !== (yj > p.lat) && p.lon < (xj - xi) * (p.lat - yi) / (yj - yi) + xi) inside = !inside; } return inside; }
const locIn = (l, p) => (l.polygon && l.polygon.length > 2 ? locPolyIn(l.polygon, p) : locM(l.lat, l.lon, p.lat, p.lon) <= l.radius_m);
function placeAt(p) {
  if (!p) return null; const chain = []; let parent = null;
  for (let lv = 1; lv <= 4; lv++) { const c = LOCS.filter((l) => !l.withdrawn && l.level === lv && (lv === 1 || l.parent === parent) && locIn(l, p)).sort((x, y) => x.radius_m - y.radius_m)[0]; if (!c) break; chain.push(c); parent = c.id; }
  if (!chain.length) return null; const names = [chain[0].country, ...chain.map((c) => c.name)].filter(Boolean);
  return { ids: chain.map((c) => c.id), names, text: names.join(', ') };
}
const locPath = (l) => { const out = []; let x = l; while (x) { out.unshift(x.name); if (x.level === 1 && x.country) out.unshift(x.country); x = LOCS.find((y) => y.id === x.parent); } return out.join(', '); };
const locLoad = async () => { LOCS = (await get('kv', 'locations')) || []; };
const locKeep = async () => { await put('kv', LOCS, 'locations'); };
// Sends this device's new and changed locations and takes the team's table. Only on the user's press or inside Sync now.
async function locSync() {
  const mine = LOCS.filter((l) => l.dirty);
  if (mine.length) { const r = await fetch(API + '?op=loc_put', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: S.device, person: S.name, locations: mine.map(({ dirty, ...l }) => l) }) }); if (!r.ok) throw new Error('server ' + r.status); for (const l of mine) delete l.dirty; }
  const r = await fetch(API + '?op=loc_list'); if (!r.ok) throw new Error('server ' + r.status);
  const cloud = ((await r.json()).locations || []).map((l) => ({ ...l, level: Number(l.level), lat: Number(l.lat), lon: Number(l.lon), radius_m: Number(l.radius_m) })); const still = LOCS.filter((l) => l.dirty && !cloud.some((c) => c.id === l.id));
  LOCS = [...cloud, ...still]; await locKeep(); return { sent: mine.length, total: LOCS.filter((l) => !l.withdrawn).length };
}
// A photo's file name carries the place, the local date and time, the person and a short id, in fixed order.
function photoFileName(auto, id) { const clean = (s) => String(s || '').normalize('NFKD').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');
  const place = auto.place ? auto.place.split(',').map(clean).filter(Boolean).join('_') : 'no-place';
  return place + '_' + recTime(auto).slice(0, 16).replace(/[-:]/g, '').replace(' ', '-') + '_' + (clean(auto.person) || 'nobody') + '_' + id.slice(0, 4) + '.jpg'; }
function locShow() {
  const pl = placeAt(S.pos); $('locNow').innerHTML = '<b>You are at:</b> ' + (pl ? pl.text : S.pos ? 'a place that is not in the table yet' : 'no position yet') + (S.pos ? '<br>' + S.pos.lat.toFixed(6) + ' ' + S.pos.lon.toFixed(6) : '');
  const box = $('locList'); box.innerHTML = ''; $('locForm').style.display = 'none';
  const live = LOCS.filter((l) => !l.withdrawn);
  const walk = (parent, depth) => { for (const l of live.filter((x) => (x.parent || null) === parent).sort((a, b) => (a.country || '').localeCompare(b.country || '') || a.name.localeCompare(b.name))) {
    const li = document.createElement('div'); li.className = 'li'; li.style.paddingLeft = (depth * 18) + 'px';
    li.innerHTML = '<span><b>' + (l.level === 1 && l.country ? l.country + ', ' : '') + l.name + '</b>' + (l.dirty ? ' <span class="warn">not sent yet</span>' : '') + '<br><span class="sm">Level ' + l.level + ' · ' + (l.polygon ? 'polygon' : 'radius ' + l.radius_m + ' m') + (l.description ? ' · ' + l.description : '') + '</span></span><span class="sm">change ›</span>';
    li.onclick = () => locEdit(l); box.appendChild(li); walk(l.id, depth + 1); } };
  walk(null, 0); if (!live.length) box.innerHTML = '<div class="sm">The table is empty on this device. With internet, press the button above to take the team\'s table.</div>';
}
function locEdit(l) {
  const pl = placeAt(S.pos); const lv = l ? l.level : Math.min(4, (pl ? pl.ids.length : 0) + 1);
  locEd = l ? { ...l } : { id: uuid(), level: lv, parent: lv === 1 ? null : pl.ids[lv - 2], country: '', name: '', description: '', lat: S.pos ? S.pos.lat : null, lon: S.pos ? S.pos.lon : null, radius_m: LOC_RADIUS[lv], isNew: true };
  $('locForm').style.display = 'block'; $('locFormT').textContent = l ? 'Change: ' + locPath(l) : 'New location'; $('locRemove').style.display = l ? '' : 'none';
  const lev = $('locLevel'); lev.innerHTML = ''; for (let i = 1; i <= 4; i++) { const c = document.createElement('span'); c.className = 'chip' + (i === locEd.level ? ' on' : ''); c.textContent = LOC_LEVELS[i]; c.onclick = () => { if (locEd.level !== i) { locEd.level = i; locEd.parent = null; if (locEd.isNew) $('locRadius').value = LOC_RADIUS[i]; } locParts(); lev.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === c)); }; lev.appendChild(c); }
  $('locCountry').value = locEd.country || ''; $('locName').value = locEd.name || ''; $('locDesc').value = locEd.description || '';
  $('locLat').value = locEd.lat == null ? '' : Number(locEd.lat).toFixed(6); $('locLon').value = locEd.lon == null ? '' : Number(locEd.lon).toFixed(6); $('locRadius').value = locEd.radius_m;
  locParts(); $('locForm').scrollIntoView();
}
function locParts() {
  $('locCountryRow').style.display = locEd.level === 1 ? '' : 'none'; $('locParentRow').style.display = locEd.level === 1 ? 'none' : '';
  const sel = $('locParent'); sel.innerHTML = ''; const opts = LOCS.filter((x) => !x.withdrawn && x.level === locEd.level - 1 && x.id !== locEd.id);
  for (const o of opts) { const e = document.createElement('option'); e.value = o.id; e.textContent = locPath(o); sel.appendChild(e); }
  if (locEd.parent && opts.some((o) => o.id === locEd.parent)) sel.value = locEd.parent; else locEd.parent = opts.length ? opts[0].id : null;
}
async function locSave(remove) {
  const say = (t) => { $('locMsg').textContent = t; };
  if (remove) { if (!confirm('Remove "' + locPath(locEd) + '" from the table? Locations inside it are removed too. Records keep the place they were given.')) return;
    const kill = (id) => { for (const l of LOCS) if (l.id === id || l.parent === id) { if (!l.withdrawn) { l.withdrawn = true; l.dirty = true; l.edited_at = new Date().toISOString(); if (l.id !== id) kill(l.id); } } }; kill(locEd.id); }
  else { const lat = Number($('locLat').value), lon = Number($('locLon').value), rad = Number($('locRadius').value); const name = $('locName').value.trim();
    if (!name) return say('Give the location a name.'); if (!$('locLat').value || !$('locLon').value || !isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return say('Give the coordinates as decimal degrees, for example 31.771383 and 35.214782.');
    if (!(rad > 0)) return say('Give a radius in meters.'); if (locEd.level > 1) { locEd.parent = $('locParent').value || null; if (!locEd.parent) return say('First add the level above: a level ' + locEd.level + ' location sits inside a level ' + (locEd.level - 1) + ' location.'); }
    const { isNew, ...row } = locEd; Object.assign(row, { name, country: row.level === 1 ? $('locCountry').value.trim() : null, parent: row.level === 1 ? null : row.parent, description: $('locDesc').value.trim(), lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)), radius_m: rad, person: S.name, edited_at: new Date().toISOString(), dirty: true });
    LOCS = LOCS.filter((x) => x.id !== row.id); LOCS.push(row); }
  await locKeep(); locEd = null; locShow(); say('Saved on this device. It goes to the team at the next Sync, or with the button above.');
}
// Israel Transverse Mercator (ITM, EPSG 2039), the Israeli grid: shown beside latitude and longitude at a place in
// Israel (Ein Gedi), and read from orthophotos that come in it. Checked against PROJ.
const ITM = { a: 6378137, f: 1 / 298.257222101, lat0: 31.7343936111111, lon0: 35.2045169444444, k0: 1.0000067, fe: 219529.584, fn: 626907.39 };
const WGS = { a: 6378137, f: 1 / 298.257223563 };
const tmM = (P, phi) => { const e2 = P.f * (2 - P.f); return P.a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi) + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi)); };
function tmFwd(lat, lon, P) {
  const r = Math.PI / 180, phi = lat * r, e2 = P.f * (2 - P.f), ep2 = e2 / (1 - e2), sn = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi), N = P.a / Math.sqrt(1 - e2 * sn * sn), T = t * t, C = ep2 * c * c, A = (lon - P.lon0) * r * c;
  return [P.fe + P.k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120),
    P.fn + P.k0 * (tmM(P, phi) - tmM(P, P.lat0 * r) + N * t * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720))];
}
function tmInv(E, Nn, P) {
  const r = Math.PI / 180, e2 = P.f * (2 - P.f), ep2 = e2 / (1 - e2), x = E - P.fe, M = tmM(P, P.lat0 * r) + (Nn - P.fn) / P.k0;
  const mu = M / (P.a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256)), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const sn = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1), N1 = P.a / Math.sqrt(1 - e2 * sn * sn), T1 = t * t, C1 = ep2 * c * c, R1 = P.a * (1 - e2) / Math.pow(1 - e2 * sn * sn, 1.5), D = x / (N1 * P.k0);
  return [(p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720)) / r,
    P.lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / c / r];
}
// The Israeli datum of 1993 against WGS84: the seven-parameter shift (position vector), dir 1 from Israel to WGS84, -1 back.
function ilShift(lat, lon, dir) {
  const r = Math.PI / 180, sec = r / 3600, from = dir > 0 ? ITM : WGS, to = dir > 0 ? WGS : ITM;
  const e2 = from.f * (2 - from.f), sp = Math.sin(lat * r), cp = Math.cos(lat * r), N = from.a / Math.sqrt(1 - e2 * sp * sp);
  const X = N * cp * Math.cos(lon * r), Y = N * cp * Math.sin(lon * r), Z = N * (1 - e2) * sp;
  const tx = 23.772 * dir, ty = 17.49 * dir, tz = 17.859 * dir, rx = -0.3132 * sec * dir, ry = -1.85274 * sec * dir, rz = 1.67299 * sec * dir, k = 1 - 5.4262e-6 * dir; // EPSG, Israel 1993 to WGS 84 (2), good to half a meter
  const x = tx + k * (X - rz * Y + ry * Z), y = ty + k * (rz * X + Y - rx * Z), z = tz + k * (-ry * X + rx * Y + Z);
  const f2 = to.f * (2 - to.f), p = Math.hypot(x, y); let ph = Math.atan2(z, p * (1 - f2));
  for (let i = 0; i < 6; i++) { const n = to.a / Math.sqrt(1 - f2 * Math.sin(ph) ** 2); ph = Math.atan2(z + f2 * n * Math.sin(ph), p); }
  return [ph / r, Math.atan2(y, x) / r];
}
const toItm = (lat, lon) => { const g = ilShift(lat, lon, -1); return tmFwd(g[0], g[1], ITM); };
const itmToLatLon = (E, N) => { const g = tmInv(E, N, ITM); return ilShift(g[0], g[1], 1); };
const inIsrael = (p) => !!p && p.lat > 29.4 && p.lat < 33.4 && p.lon > 34.2 && p.lon < 35.95;
const itmText = (p) => { const [e, n] = toItm(p.lat, p.lon); return 'ITM ' + e.toFixed(1) + ' E, ' + n.toFixed(1) + ' N'; };
let gridItm = false; try { gridItm = localStorage.getItem('pda:grid') === 'itm'; } catch (e) { /* no storage */ }
const heightText = (a) => (a.alt_m == null ? '' : '<br>Height from the device: ' + a.alt_m + ' m on the ellipsoid' + (a.alt_acc_m != null ? ' ±' + a.alt_acc_m + ' m' : '') + (a.alt_msl_m != null ? ', about ' + a.alt_msl_m + ' m by sea level' : ''));
function autoFields() {
  const t = times(); const p = S.pos; const pl = placeAt(p); const itm = inIsrael(p) ? toItm(p.lat, p.lon) : null; const here = siteAt(p), gd = here && Number.isFinite(here.geoid_m) ? here.geoid_m : null;
  // Heights (0.33): alt_m is the height the device gives, counted from the ellipsoid and negative where the ground is below it;
  // alt_msl_m is the same height by sea level, with the site's geoid figure. Nothing is cut off at zero.
  return { site: here ? here.name : undefined, alt_acc_m: p && p.altAcc != null ? p.altAcc : undefined, alt_msl_m: p && p.alt != null && gd != null ? Number((p.alt - gd).toFixed(2)) : undefined, geoid_m: p && p.alt != null && gd != null ? gd : undefined, itm_e: itm ? Number(itm[0].toFixed(2)) : undefined, itm_n: itm ? Number(itm[1].toFixed(2)) : undefined, place: pl ? pl.text : null, place_ids: pl ? pl.ids : null, person: S.name, role: S.role || undefined, device_type: deviceType(), time_local: t.local, time_zone: t.zone, time_utc: t.iso, app: APP_VERSION,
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
    S.pos = { lat: g.coords.latitude, lon: g.coords.longitude, acc: g.coords.accuracy < 2 ? Number(g.coords.accuracy.toFixed(2)) : Math.round(g.coords.accuracy), alt: g.coords.altitude == null ? null : Number(g.coords.altitude.toFixed(2)), altAcc: g.coords.altitudeAccuracy == null ? null : Number(g.coords.altitudeAccuracy.toFixed(2)), at: Date.now() }; // centimeters are kept: an RTK receiver gives them (until 0.32 the height was rounded to a whole meter)
    gpsNote = ''; gpsShow();
    if (S.walk) S.walk.pts.push([S.pos.lat, S.pos.lon, S.pos.acc]);
    if (meMarker) { meMarker.setLatLng([S.pos.lat, S.pos.lon]); if (!mapCentered) { map.setView([S.pos.lat, S.pos.lon], 16); mapCentered = true; } }
    if (S.walk && walkLine) walkLine.setLatLngs(S.walk.pts.map((p) => [p[0], p[1]]));
  }, (e) => { if (e.code === 1) { gpsNote = 'not allowed'; gpsShow(); return; } setTimeout(startGps, 3000); }, { enableHighAccuracy: true, maximumAge: 0 });
}
function gpsShow() {
  const el = $('stGps'); const mmss = (ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  // GPS accuracy as a scale (owner, 2026-12-18): 15 m or better is green, up to 30 m yellow, worse or no position red.
  const age = S.pos ? Date.now() - S.pos.at : 0; const acc = S.pos && age < 120000 ? S.pos.acc : null;
  const at = acc == null ? 95 : acc <= 15 ? 4 + (acc / 15) * 28 : acc <= 30 ? 38 + ((acc - 15) / 15) * 26 : Math.min(96, 72 + ((acc - 30) / 70) * 24);
  $('stPtr').style.left = at.toFixed(0) + '%';
  if (gpsNote) el.textContent = gpsNote;
  else if (!S.pos) el.textContent = 'searching ' + mmss(Date.now() - gpsSince);
  else el.textContent = age > 60000 ? Math.floor(age / 60000) + ' min old' : '';
  const here = placeAt(S.pos); $('stPlace').textContent = here ? here.text : S.pos ? 'Place: not in the table of locations' : '';
  $('stPos').textContent = !S.pos ? 'no position yet' : inIsrael(S.pos) ? (gridItm ? itmText(S.pos) : S.pos.lat.toFixed(6) + ' ' + S.pos.lon.toFixed(6)) + '  ⇄' : S.pos.lat.toFixed(6) + ' ' + S.pos.lon.toFixed(6);
  $('stPos').onclick = () => { if (!inIsrael(S.pos)) return; gridItm = !gridItm; try { localStorage.setItem('pda:grid', gridItm ? 'itm' : 'deg'); } catch (e) { /* kept for this visit */ } gpsShow(); };
  const t = times();
  $('stClock').textContent = t.local.slice(0, 16) + ' ' + t.label;
  $('stInet').textContent = 'Internet: ' + (navigator.onLine ? 'connected' : 'not connected'); // the device's own word; the app sends nothing to find out
}
// The device lines of the status block: last upload, photos waiting, free storage. Filled when the Home screen is
// refreshed (after a save, a sync, at start).
async function statusDevice(phos, sp) {
  const ls = await get('kv', 'last_sync');
  $('stUp').textContent = 'Last upload: ' + (ls && ls.at ? times(new Date(ls.at)).local : 'none yet');
  $('stPics').textContent = 'Photos to upload: ' + phos.filter((p) => !p.synced).length;
  wxLine();
  $('stStore').textContent = 'Free storage: ' + (sp.quota ? (sp.free / 1e9).toFixed(1) + ' GB' : 'not told by the device');
}

// ---------- screens ----------
let busy = false;
function setBusy(on, text) { busy = on; $('busy').style.display = on ? 'block' : 'none'; if (text) $('busyT').textContent = text; }
let curScr = 'home', signShow = async () => {}, signSel = {};
const ROLES = ['Admin', 'PI', 'Team leader', 'Area manager', 'Expert', 'Team member', 'Viewer'];
// The user list (trial 25): Admin and PI, and the full rights that go with them, come only from the team list in the
// cloud, by a sign-in with email and a code. A person who is not on the list signs in as a tester with another role.
const DEV = ['localhost', '127.0.0.1'].includes(location.hostname); // the machine test signs in without the list
const LIST_ROLES = ['Admin', 'PI'];
const isFull = () => !!S.user && (S.user.listed ? S.user.rights === 'full' : DEV && S.role === 'Admin');
const fitUser = (u) => (!u || u.listed || DEV || !LIST_ROLES.includes(u.role)) ? u : { ...u, role: 'Team member', was: u.role };
const openDesign = () => { if (!isFull()) return alert('Creating and changing forms is for the Admin and the PI. Touch your name at the top and sign in with your email.'); DS = null; go('design'); };
// The tools of the app and the roles each is meant for. Shown on the Tools screen; not enforced in the trial.
const TOOLS = [
  ['New record', 'By the method picked above. Ein Gedi: Area, Square, Locus, Feature, Basket, Object. Mongolia: Area, Excavation Unit, Basket. Also Day log and designed forms', 'Team leader, Area manager; Expert and Team member: their own forms', () => go('pick')],
  ['Map and drawing', 'The map with its layers; the daily top plan drawn on it; shapes that open their form', 'Team leader, Area manager', () => go('home')],
  ['Walk a point, line or area', 'Geometry taken by walking with the GPS', 'Everyone who records', () => go('home')],
  ['Import an orthophoto or map drawing', 'A GeoTIFF, or a picture with its world file, laid on the map at its true place', 'Team leader, Area manager', () => { go('home'); $('plFile').click(); }],
  ['Team orthophoto folder', 'Look in the folder and take an orthophoto; publish one for the whole team (the daily drone orthophoto)', 'Everyone looks and takes; Admin, Team leader and Area manager publish', () => go('home')],
  ['Weather', 'Forecast, sun and moon, work-day chart, regional map, climate outlook and the season\'s record for ZBK, Ein Gedi and Jerusalem; fetched only when you press Fetch, then kept on the device. Sky observations and the work-day limits for Admin and PI', 'Everyone; observations and limits: Admin, PI', () => go('weather')],
  ['Locations', 'The table of places in four levels (country and site, area, square, point); the place is written into records and photo names', 'Admin, PI, Team leader, Area manager', () => go('loc')],
  ['Harris matrix (unit\'s tree)', 'The stratigraphic sequence of an area, drawn from the relations of its loci and features, or of its Excavation Units in the Mongolia method (the unit\'s tree, genealogy); contradictions are named', 'Team leader, Area manager', () => go('matrix')],
  ['My records', 'See, open and edit the records of this device, by kind', 'Everyone: their own records. Team leader: all records (not yet)', () => go('recs')],
  ['Associate records', 'Tie a record to several others, found with filters', 'Everyone who records', null],
  ['Create or change a form', 'The form builder: fields, lists, required fields; save as a spreadsheet, load from one', 'Admin, PI', () => openDesign()],
  ['Feature types', 'The table of feature types offered in the Feature form: add, rename, remove; shared with the team at Sync', 'Admin, PI', () => openFtypes()],
  ['Reports', 'Daily, weekly, square and season reports, printable; in the Mongolia method the Daily Basket List, the daily check and the export to Access in the columns of the 2024 database', 'Everyone (their device); Admin and PI: the whole team from the cloud', () => go('reports')],
  ['Team list (people and roles)', 'Add a person to the team, change a role or projects, remove a person; the list behind sign-in by email', 'Admin, PI', () => go('people')],
  ['People on this device', 'Add a person, change the person, remove a person', 'Admin, PI', () => go('sign')],
  ['Sync', 'Upload records and reduced photos; upload full-size photos', 'Everyone', () => go('sync')],
  ['Request a fix', 'Ask the developer for a fix or a change', 'Everyone', () => go('fix')],
  ['Sign in, change person', 'Another person takes this device; roles and PIN', 'Everyone', () => go('sign')],
  ['Proof tools', 'Test layers, test data, report, delete everything on this device', 'Developer and Team leader', () => go('proof')] ];
// Update from inside the app (owner, 2026-12-17). Only on the user's press: asks the server for a newer copy of the
// app's files, waits until they are all on the device, then opens the new version. Records are not touched.
async function updateApp() {
  const say = (t) => { $('updMsg').textContent = t; }; const b = $('updApp'); b.disabled = true;
  try {
    if (!('serviceWorker' in navigator)) { location.reload(); return; }
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) { await navigator.serviceWorker.register('sw.js'); say('The app was not installed for work with no network. It is now; press again in a minute.'); return; }
    say('Looking for a newer version…');
    try { await reg.update(); } catch (e) { say('No connection to the server. The app stays at ' + APP_VERSION + '. Try again with internet.'); return; }
    const w = reg.installing || reg.waiting;
    if (!w) { say('This device already has the newest version (' + APP_VERSION + ').'); return; }
    say('A newer version was found. Downloading it… keep the app open.');
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('slow')), 120000);
      const look = () => { if (w.state === 'activated') { clearTimeout(t); res(); } else if (w.state === 'redundant') { clearTimeout(t); rej(new Error('failed')); } };
      w.addEventListener('statechange', look); look(); });
    say('Updated. Opening the new version…'); location.reload();
  } catch (e) { say('The download did not finish (' + e.message + '). The app stays at ' + APP_VERSION + '. Try again with a better connection.'); }
  finally { b.disabled = false; }
}
// ---------- weather (0.29; owner, 2026-12-19: "integrate this weather into the PDA") ----------
// The Weather screen shows the weather page of lane ZWF (folder weather/, beside the app on the site; source
// pda/tools/weather/) inside the app. The page asks the app, through pdaWeatherCtx(), for the rights of the person
// signed in (observations and limits for Admin and PI only), the position and the table of locations. It fetches
// only on the user's press and keeps the forecast on the device ('pdaw:fc:<place>' in localStorage), so the status
// block can show the forecast's age without any network.
window.pdaWeatherCtx = () => ({ full: isFull(), person: S.name, role: S.role, pos: S.pos ? { lat: S.pos.lat, lon: S.pos.lon } : null, locs: LOCS });
function wxAge() { let at = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('pdaw:fc:')) { const f = JSON.parse(localStorage.getItem(k) || 'null'); const t = f && f.fetched ? Date.parse(f.fetched) : 0; if (t > at) at = t; } } } catch (e) { /* private mode */ } return at; }
function wxLine() { const at = wxAge(), el = $('stWx'); if (!el) return; el.onclick = () => go('weather');
  if (!at) { el.textContent = 'Weather: no forecast on this device'; return; }
  const h = (Date.now() - at) / 3600000; el.textContent = 'Weather forecast: fetched ' + (h < 1 ? Math.max(1, Math.round(h * 60)) + ' min' : h < 48 ? Math.round(h) + ' h' : Math.round(h / 24) + ' days') + ' ago'; el.style.color = h > 24 ? '#b02a20' : h > 12 ? '#9a6a00' : ''; }
// The weather page keeps its sky observations in IndexedDB 'pdaw' (store 'obs', photos as reduced JPEG data) and the
// season's record in localStorage ('pdaw:hist:<place>', one entry per day). At Sync now they go up as records of the
// forms 'sky_observation' and 'weather_day' (0.30; section 9 item 5 of ZWF_WEATHER_DESIGN.md), with ids derived from
// their own keys, so a day sent again replaces itself in the cloud and nothing is doubled.
async function uuidFrom(s) { const h = await sha256(s); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-5' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32); }
function wxObsAll() { return new Promise((res) => { let r; try { r = indexedDB.open('pdaw', 1); } catch (e) { return res([]); }
  r.onupgradeneeded = () => r.result.createObjectStore('obs', { keyPath: 'id' });
  r.onsuccess = () => { try { const q = r.result.transaction('obs', 'readonly').objectStore('obs').getAll(); q.onsuccess = () => { res(q.result || []); r.result.close(); }; q.onerror = () => res([]); } catch (e) { res([]); } };
  r.onerror = () => res([]); }); }
async function wxItems() {
  const recs = [], photos = [];
  for (const o of await wxObsAll()) {
    const id = await uuidFrom('sky:' + o.id), ph = [];
    for (let i = 0; i < (o.photos || []).length; i++) { const blob = await (await fetch(o.photos[i])).blob(); const pid = await uuidFrom('skyphoto:' + o.id + ':' + i); photos.push({ id: pid, sha: await sha256(blob), blob, record: id }); ph.push(pid); }
    const { photos: _p, ...rest } = o; const auto = { person: o.by && o.by !== 'Admin or PI' ? o.by : S.name, device: S.device, device_type: deviceType(), app: APP_VERSION, time_utc: o.t };
    const payload = JSON.stringify({ id, form: 'sky_observation', auto, observation: rest, photos: ph }); recs.push({ id, sha: await sha256(payload), payload });
  }
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!k || !k.startsWith('pdaw:hist:')) continue; const place = k.slice(10), h = JSON.parse(localStorage.getItem(k) || '{}');
    for (const date of Object.keys(h)) { const id = await uuidFrom('wxday:' + place + ':' + date); const payload = JSON.stringify({ id, form: 'weather_day', place, date, day: h[date], auto: { device: S.device, app: APP_VERSION } }); recs.push({ id, sha: await sha256(payload), payload }); } } } catch (e) { /* private mode */ }
  return { recs, photos };
}
async function wxSend(hr, hp) {
  const it = await wxItems(); const todoR = it.recs.filter((r) => hr.get(r.id) !== r.sha), todoP = it.photos.filter((p) => hp.get(p.id) !== p.sha);
  for (let i = 0; i < todoR.length; i += 100) await api('records', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, person: S.name, records: todoR.slice(i, i + 100).map((r) => ({ id: r.id, sha256: r.sha, payload: r.payload })) }) });
  for (const p of todoP) { let tries = 0; for (;;) { try { await api('photo', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: p.blob }, { device: S.device, id: p.id, record: p.record, sha: p.sha }); break; } catch (e) { if (++tries >= 3) throw e; await sleep(2000 * tries); } } }
  return { recs: it.recs, photos: it.photos, sentR: todoR.length, sentP: todoP.length };
}
// The work-day limits are the team's (0.30): kept in the cloud (pda.config 'weather_limits'), changed only by the Admin
// and the PI. The weather page saves a change on the device and marks it ('pdaw:th_dirty'); the app sends it at once
// when it can, else at the next Sync, and every Sync takes the team's limits back into the page's store ('pdaw:th').
async function wxLimitsSync() {
  let dirty = false; try { dirty = localStorage.getItem('pdaw:th_dirty') === 'true'; } catch (e) { return; }
  if (dirty && isFull() && S.user.token) { await api('wx_limits_put', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, token: S.user.token, limits: JSON.parse(localStorage.getItem('pdaw:th') || '{}') }) }); localStorage.removeItem('pdaw:th_dirty'); dirty = false; }
  if (dirty) return; // a change made here that could not be sent stays until it can
  const r = await api('wx_limits'); localStorage.setItem('pdaw:th', JSON.stringify(r.limits || {}));
}
window.pdaWxLimitsSaved = () => wxLimitsSync().then(() => 'shared', (e) => 'kept on this device (' + e.message + '); it is sent at the next Sync');
window.pdaWxCanShare = () => isFull() && !!(S.user && S.user.token);
// ---------- the team list (0.30; fix request 51, owner 2026-12-19: "I am administrator I should be able to add change roles add people remove people") ----------
let PPL = [], pplEd = null, pplMe = null;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pplPost = (op, body) => api(op, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, token: S.user.token, ...body }) });
async function pplShow() {
  const msg = $('pplMsg'), box = $('pplList'); $('pplForm').style.display = 'none'; box.innerHTML = ''; $('pplAdd').style.display = 'none';
  if (!isFull()) { msg.textContent = 'The team list is for the Admin and the PI.'; return; }
  if (!S.user.token) { msg.textContent = 'To change the team list, sign in once more with your email and the code it receives (touch your name at the top, then "Sign in with your email"). Since version 0.30 the server asks for that sign-in, so that only the Admin and the PI can change the list.'; return; }
  msg.textContent = 'Reading the team list…';
  try { const r = await pplPost('people_list', {}); PPL = r.people || []; pplMe = r.me; msg.textContent = ''; } catch (e) { msg.textContent = 'Could not read the list: ' + e.message + '.'; return; }
  $('pplAdd').style.display = '';
  for (const p of PPL) { const li = document.createElement('div'); li.className = 'li';
    li.innerHTML = '<span><b>' + esc(p.short_name) + '</b>' + (p.full_name && p.full_name !== p.short_name ? ' · ' + esc(p.full_name) : '') + ' · ' + esc(p.role) + (p.active ? '' : ' <span class="warn">removed</span>') + '<br><span class="sm">' + esc(p.email) + ' · ' + ((p.projects || []).join(', ') || 'no project') + (p.note ? ' · ' + esc(p.note) : '') + '</span></span><span class="sm">change ›</span>';
    li.onclick = () => pplEdit(p); box.appendChild(li); }
}
function pplEdit(p) {
  pplEd = p ? { ...p } : { id: null, full_name: '', short_name: '', email: '', role: 'Team member', projects: ['ZBK'], active: true, note: '' };
  $('pplForm').style.display = 'block'; $('pplFormT').textContent = p ? 'Change: ' + p.short_name : 'New person';
  $('pplFull').value = pplEd.full_name || ''; $('pplShort').value = pplEd.short_name || ''; $('pplEmail').value = pplEd.email || ''; $('pplNote').value = pplEd.note || '';
  const rb = $('pplRole'); rb.innerHTML = ''; for (const r of ROLES) { const c = document.createElement('span'); c.className = 'chip' + (r === pplEd.role ? ' on' : ''); c.textContent = r; c.onclick = () => { pplEd.role = r; rb.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === c)); }; rb.appendChild(c); }
  const pb = $('pplProj'); pb.innerHTML = ''; for (const pr of ['ZBK', 'EGA']) { const c = document.createElement('span'); c.className = 'chip' + ((pplEd.projects || []).includes(pr) ? ' on' : ''); c.textContent = pr; c.onclick = () => { const s = new Set(pplEd.projects || []); if (s.has(pr)) s.delete(pr); else s.add(pr); pplEd.projects = [...s]; c.classList.toggle('on'); }; pb.appendChild(c); }
  const a = $('pplActive'); a.style.display = p ? '' : 'none'; a.textContent = pplEd.active ? 'Remove from the team' : 'Bring back to the team';
  $('pplForm').scrollIntoView();
}
async function pplSave(toggle) {
  const x = { ...pplEd, full_name: $('pplFull').value.trim(), short_name: $('pplShort').value.trim(), email: $('pplEmail').value.trim().toLowerCase(), note: $('pplNote').value.trim() };
  if (toggle) { if (x.active && !confirm('Remove ' + x.short_name + ' from the team? They can no longer sign in with their email. Their records stay.')) return; x.active = !x.active; }
  if (!x.short_name || !/^\S+@\S+\.\S+$/.test(x.email)) return alert('A short name and an email address are needed.');
  $('pplMsg').textContent = 'Saving…';
  try { await pplPost('people_put', { person: x }); await pplShow(); $('pplMsg').textContent = 'Saved: ' + x.short_name + ', ' + x.role + (x.active ? '' : ' (removed from the team)') + '.'; }
  catch (e) { $('pplMsg').textContent = 'Not saved: ' + e.message; }
}
function weatherShow() {
  const f = $('wxFrame');
  if (!f.src) { f.onload = () => { try { const d = f.contentDocument; const fit = () => { f.style.height = Math.max(d.documentElement.scrollHeight, d.body.scrollHeight) + 'px'; }; fit(); if (window.ResizeObserver) new ResizeObserver(fit).observe(d.body); } catch (e) { f.style.height = '85vh'; } }; f.src = 'weather/index.html'; }
  else { try { f.contentWindow.PDAWeather.refresh(); } catch (e) { /* still loading */ } }
}
function toolsShow() { methodShow(); document.querySelectorAll('#methodBox .chip').forEach((c) => { c.onclick = () => methodPick(c.dataset.m); }); $('methodLock').onclick = methodLockToggle; const box = $('toolList'); box.innerHTML = ''; for (const [name, what, who, open] of TOOLS) { const li = document.createElement('div'); li.className = 'li'; li.innerHTML = '<span><b>' + name + '</b><br><span class="sm">' + what + '<br>For: ' + who + '</span></span><span class="sm">' + (open ? 'open ›' : 'inside each record') + '</span>'; if (open) li.onclick = open; box.appendChild(li); } }
function show(name) {
  if (name === 'rec' && !S.draft) name = 'home'; if (!S.user) name = 'sign';
  if (curScr === 'cam' && name !== 'cam') camStop();
  if (curScr === 'assoc' && name === 'rec' && S.draft) parsedRecs().then((r) => assocShow(r.filter((x) => x.id !== S.draft.id)));
  curScr = name;
  document.querySelectorAll('.scr').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
  document.querySelectorAll('nav div').forEach((n) => n.classList.toggle('on', n.dataset.go === name));
  $('back').style.visibility = name === 'home' || !S.user ? 'hidden' : 'visible'; document.querySelector('nav').style.display = S.user ? '' : 'none';
  if (name === 'home') { refreshHome(); if (S.name) showMap(); } if (name === 'recs') showRecs(); if (name === 'sync') fullLine(); if (name === 'pick') buildPicker($('pickForms'), (id) => newRecord(null, id), true); if (name === 'fix') fixShow(); if (name === 'matrix') matrixShow(); if (name === 'loc') locShow(); if (name === 'tools') toolsShow(); if (name === 'weather') weatherShow(); if (name === 'people') pplShow(); if (name === 'reports') reportsShow(); if (curScr !== 'weather') wxLine(); if (name === 'sign') signShow(); if (name === 'design') designShow(); if (name === 'ftypes') ftShow();
  window.scrollTo(0, 0);
}
function go(name) {
  if (busy) return; // an upload is running: stay on the Sync screen until it is complete
    if (name !== curScr) history.pushState({ s: name }, ''); show(name);
}
window.onpopstate = (e) => { if (!busy) show((e.state && e.state.s) || 'home'); };
function tick() {
  const t = times();
  $('stClock').textContent = t.local.slice(0, 16) + ' ' + t.label;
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
  statusDevice(phos, sp);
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
// ---------- botany and soil (trial 14): initial forms, from the botanists' 2025 sheets and their method
// (line-point intercept, Herrick et al. 2017); the soil form is a first proposal for the geologists to correct ----------
const SPECIES = [['Leymus chinensis', 'Graminoid'], ['Cleistogenes squarrosa', 'Graminoid'], ['Stipa sp.', 'Graminoid'], ['Carex sp.', 'Graminoid'], ['Agropyron cristatum', 'Graminoid'], ['Achnatherum sp.', 'Graminoid'], ['Echinochloa crus-galli', 'Graminoid'], ['Juncus sp.', 'Graminoid'],
  ['Convolvulus ammannii', 'Forb'], ['Convolvulus arvensis', 'Forb'], ['Sibbaldianthe bifurca', 'Forb'], ['Heteropappus sp.', 'Forb'], ['Oxytropis sp.', 'Forb'], ['Oxytropis glabra', 'Forb'], ['Potentilla sericea', 'Forb'], ['Potentilla tanacetifolia', 'Forb'], ['Potentilla acaulis', 'Forb'], ['Plantago depressa', 'Forb'], ['Plantago major', 'Forb'], ['Lespedeza sp.', 'Forb'], ['Geranium sibiricum', 'Forb'], ['Chenopodium acuminatum', 'Forb'], ['Chenopodium album', 'Forb'], ['Crepidiastrum tenuifolium', 'Forb'], ['Taraxacum officinale', 'Forb'], ['Halerpestes sarmentosa', 'Forb'], ['Iris sp.', 'Forb'], ['Mentha sp.', 'Forb'], ['Ranunculus propinquus', 'Forb'], ['Carum sp.', 'Forb'], ['Persicaria sp.', 'Forb'], ['Panzerina lanata', 'Forb'], ['Urtica cannabina', 'Forb'], ['Dracocephalum sp.', 'Forb'], ['Lagopsis supina', 'Forb'], ['Amaranthus sp.', 'Forb'], ['Lappula sp.', 'Forb'], ['Klasea sp.', 'Forb'], ['Cymbaria dahurica', 'Forb'],
  ['Artemisia adamsii', 'Subshrub'], ['Neopallasia pectinata', 'Subshrub'], ['Artemisia frigida', 'Shrub'], ['Artemisia commutata', 'Shrub'], ['Caragana stenophylla', 'Shrub'], ['Caragana microphylla', 'Shrub']];
const SPECIES_NAMES = SPECIES.map((s) => s[0]); const LIFE = Object.fromEntries(SPECIES);
const GROUND = ['Nothing (dirt)', 'Litter', 'Dung', 'Gravel'];
const ZONES = ['Interridge (IR, greener part)', 'Ridge (RD, grey part)', 'Not a field', 'Outside the canal', 'Outer slope of the bank', 'Top of the bank', 'Inner slope of the bank', 'Canal bed'];
const SUBSITES = ['Ancient cropland', 'Diversion canal', 'Runoff canal', 'Irrigation canal', 'Reservoir', 'Comparison area'];
const transectStats = (rs) => { const n = rs.length || 1; const plants = rs.filter((r) => r.h.some((x) => !GROUND.includes(x))).length; const bare = rs.filter((r) => r.h.length === 1 && r.h[0] === GROUND[0]).length; const sp = new Set(rs.flatMap((r) => r.h).filter((x) => !GROUND.includes(x)));
  return rs.length + ' points · plant cover ' + Math.round(100 * plants / n) + '% · bare ground ' + Math.round(100 * bare / n) + '% · ' + sp.size + ' species'; };
FORMS.transect = { id: 'transect', version: 1, name: 'Vegetation transect', about: 'Line-point intercept (Herrick et al. 2017): what is under the point at every step along a tape.', fields: [
  { key: 'subsite', label: 'Kind of sub-site', type: 'choice', options: SUBSITES, must: true, kept: true }, { key: 'subsite_name', label: 'Name or number of the sub-site', type: 'line', kept: true },
  { key: 'number', label: 'Transect number, given by the app', type: 'auto' },
  { key: 'pattern', label: 'Pattern seen on the ground', type: 'chips', options: ['floral', 'edaphic (soil)', 'both'] },
  { key: 'observer', label: 'Observer', type: 'line', kept: true }, { key: 'recorder', label: 'Recorder', type: 'line', kept: true },
  { key: 'length', label: 'Length of the transect (m)', type: 'number' }, { key: 'step', label: 'Step between points (m); 0.2 unless changed', type: 'number', kept: true }, { key: 'azimuth', label: 'Direction of the line (degrees from north)', type: 'number' },
  { key: 'readings', label: 'Readings along the tape', type: 'readings' }, { key: 'text', label: 'Notes', type: 'text' } ],
  derive: (a, recs) => { if (!a.number) a.number = Math.max(0, ...recs.filter((r) => r.form === 'transect').map((r) => r.answers.number || 0)) + 1; a.code = 'T-' + a.number; return { number: a.code }; },
  title: (a) => a.code + ' · ' + a.subsite + (a.subsite_name ? ' ' + a.subsite_name : '') + ' · ' + transectStats(a.readings || []) };
FORMS.plantlist = { id: 'plantlist', version: 1, name: 'Plant list of a spot', about: 'The general vegetation survey of a site, or the plants of one spot, by how often they are met.', fields: [
  { key: 'spot', label: 'Kind of spot', type: 'choice', options: ['General vegetation survey of the site', ...SUBSITES, 'Canal bank', 'Canal bed', 'Around a ruin', 'Marsh', 'Gate', 'Kiln', 'Garbage pit'], must: true }, { key: 'name', label: 'Name of the spot', type: 'line' },
  { key: 'predominant', label: 'Predominant', type: 'multi', options: SPECIES_NAMES }, { key: 'several', label: 'Encountered several times', type: 'multi', options: SPECIES_NAMES }, { key: 'present', label: 'Present', type: 'multi', options: SPECIES_NAMES },
  { key: 'others', label: 'Plants not in the list (one per line)', type: 'text' }, { key: 'community', label: 'Plant structure and community, in words', type: 'text' } ],
  title: (a) => 'Plants · ' + a.spot + (a.name ? ' · ' + a.name : '') };
FORMS.soil = { id: 'soil', version: 1, name: 'Soil sample', about: 'One sample taken by the geologists, with where and how it was taken. A first proposal, to be corrected by them.', fields: [
  { key: 'number', label: 'Sample number, given by the app', type: 'auto' },
  { key: 'place', label: 'Where it was taken', type: 'choice', options: ['Canal bed', 'Canal bank', 'Outside the canal', 'Field: ridge', 'Field: interridge', 'Outside the field (comparison)', 'Excavation section', 'Excavation floor or surface', 'Pit dug for the sample', 'Reservoir', 'Kiln', 'Other'], must: true },
  { key: 'method', label: 'How it was taken', type: 'chips', options: ['Pit', 'Section (profile)', 'Auger or corer', 'Surface'] },
  { key: 'kind', label: 'Kind of sample (several may be chosen)', type: 'multi', options: ['Bulk', 'Block (micromorphology)', 'Geochemistry', 'Grain size', 'Phytoliths', 'Pollen', 'Flotation', 'C14', 'OSL (dating by light)', 'Soil DNA'], must: true },
  { key: 'depth_from', label: 'Depth from (cm below the surface)', type: 'number' }, { key: 'depth_to', label: 'Depth to (cm)', type: 'number' },
  { key: 'horizon', label: 'Horizon or layer', type: 'chips', options: ['O', 'A', 'B', 'C', 'Buried soil', 'Fill', 'Plow layer', 'Not determined'] },
  { key: 'color', label: 'Color (Munsell, for example 10YR 5/3)', type: 'line' },
  { key: 'texture', label: 'Texture', type: 'choice', options: ['Sand', 'Loamy sand', 'Sandy loam', 'Loam', 'Silt loam', 'Silt', 'Clay loam', 'Silty clay', 'Clay', 'Gravelly'] },
  { key: 'structure', label: 'Structure', type: 'choice', options: ['Single grain', 'Massive', 'Granular', 'Blocky', 'Platy', 'Prismatic', 'Laminated'] },
  { key: 'carbonate', label: 'Reaction to acid (carbonates)', type: 'chips', options: ['none', 'weak', 'strong'] }, { key: 'moisture', label: 'Moisture', type: 'chips', options: ['dry', 'moist', 'wet'] },
  { key: 'inclusions', label: 'Inclusions', type: 'multi', options: ['Charcoal', 'Roots', 'Shells', 'Gravel', 'Pottery', 'Bone', 'Ash', 'Salt or carbonate nodules'] },
  { key: 'amount', label: 'Amount (grams or liters, with the unit)', type: 'line' }, { key: 'collector', label: 'Collected by', type: 'line', kept: true }, { key: 'text', label: 'Notes', type: 'text' } ],
  derive: (a, recs) => { if (!a.number) a.number = Math.max(0, ...recs.filter((r) => r.form === 'soil').map((r) => r.answers.number || 0)) + 1; a.code = 'S27-' + String(a.number).padStart(3, '0'); return { number: a.code + '    bag label: ZBK / ' + a.code + (a.depth_from != null ? ' / ' + a.depth_from + '-' + (a.depth_to ?? '') + ' cm' : '') }; },
  title: (a) => a.code + ' · ' + a.place + ' · ' + (a.kind || []).join(', ') };
FORM_GROUPS.splice(2, 0, ['Botany', ['transect', 'plantlist']], ['Soil and geology', ['soil']]);
// The fast entry of a transect: one touch records the point and moves on by one step.
function readingsField(w, ans, key, after) {
  if (!Array.isArray(ans[key])) ans[key] = []; const rs = ans[key]; let several = false, pending = []; let zone = rs.length ? rs[rs.length - 1].z : '';
  const el = (tag, props) => Object.assign(document.createElement(tag), props || {}); const box = el('div'); w.appendChild(box);
  const commit = (h) => { const step = Number(ans.step) || 0.2; rs.push({ p: Number(((rs.length + 1) * step).toFixed(2)), z: zone, h }); pending = []; after(); draw(); };
  const hit = (name) => { if (several) { if (!pending.includes(name) && pending.length < 3) pending.push(name); draw(); } else commit([name]); };
  const draw = () => { box.innerHTML = ''; const step = Number(ans.step) || 0.2;
    box.appendChild(el('div', { className: 'auto big', textContent: 'Point ' + (rs.length + 1) + ' at ' + ((rs.length + 1) * step).toFixed(1) + ' m' + (pending.length ? ' · chosen: ' + pending.join(' + ') : '') }));
    const zs = el('select'); zs.innerHTML = '<option value="">zone of the line here (stays until changed)</option>' + ZONES.map((z) => '<option>' + z + '</option>').join(''); zs.value = zone; zs.onchange = () => { zone = zs.value; }; box.appendChild(zs);
    const g = el('div', { className: 'grid' }); for (const n of GROUND) { const b = el('button', { textContent: n }); b.onclick = () => hit(n); g.appendChild(b); } box.appendChild(g);
    const freq = {}; for (const r of rs) for (const x of r.h) if (!GROUND.includes(x)) freq[x] = (freq[x] || 0) + 1;
    const used = Object.keys(freq).sort((a, b) => freq[b] - freq[a]); const g2 = el('div', { className: 'grid' });
    for (const n of used) { const b = el('button', { innerHTML: n + '<br><span class="sm">' + (LIFE[n] || 'unknown') + ' · ' + freq[n] + '</span>' }); b.style.borderColor = '#1e7a3c'; b.onclick = () => hit(n); g2.appendChild(b); } box.appendChild(g2);
    const s = el('select'); s.innerHTML = '<option value="">another plant…</option>' + SPECIES_NAMES.filter((n) => !used.includes(n)).map((n) => '<option value="' + n + '">' + n + ' (' + LIFE[n] + ')</option>').join(''); s.onchange = () => { if (s.value) hit(s.value); }; box.appendChild(s);
    const row = el('div', { className: 'grid g3' }); const u = el('button', { textContent: 'Unknown plant' }); u.onclick = () => { const n = Math.max(0, ...rs.flatMap((r) => r.h).concat(pending).filter((x) => /^U\d+$/.test(x)).map((x) => Number(x.slice(1)))) + 1; alert('This plant is U' + n + '. Take its photo with the Photo button below, with a note of the number.'); hit('U' + n); };
    const m = el('button', { textContent: several ? 'Several plants: ON' : 'Several plants at this point' }); m.style.background = several ? '#cfe0ec' : '#fff'; m.onclick = () => { several = !several; pending = []; draw(); };
    const nx = el('button', { textContent: 'Next point', className: 'sv' }); nx.style.display = several ? '' : 'none'; nx.onclick = () => { if (!pending.length) return alert('Choose what is at this point first.'); commit(pending); };
    row.append(u, m, nx); box.appendChild(row);
    box.appendChild(el('div', { className: 'sm', innerHTML: '<b>' + transectStats(rs) + '</b>' }));
    for (const r of rs.slice(-5).reverse()) box.appendChild(el('div', { className: 'li sm', innerHTML: '<span>' + r.p.toFixed(1) + ' m · ' + r.h.join(' + ') + '</span><span>' + (r.z || '') + '</span>' }));
    if (rs.length) { const un = el('button', { textContent: 'Undo the last point' }); un.onclick = () => { rs.pop(); after(); draw(); }; box.appendChild(un); } };
  draw();
}

// ---------- number blocks (trial 14): each tablet takes blocks of numbers for an area from the cloud, so that two
// tablets offline in one area never give the same number. With no numbers left the number is provisional. ----------
// The table of feature types (0.32): Admin and PI change it here; it is kept on the device and shared through the cloud.
// Known locations on the map (0.34; owner, 2026-12-21): layers of points that came from the team's tables, first the
// auger holes in which artifacts were found and a few other places (kilns, garrisons). They come with Sync (operation
// lists, table pda.survey_points), stay on the device, and each opens a card with its attributes. The most promising
// ones are drawn larger and in a vivid color so that they stand out on the orthophoto.
let SPOTS = [], spotLayer = null;
const SPOT_SITES = { ZK: 'Zuun Kherem', BK: 'Baruun Kherem', ZBK: 'ZBK' };
const SPOT_COUNTS = [['bone', 'Bone'], ['tiles', 'Tiles'], ['body_sherds', 'Body sherds'], ['rim', 'Rims'], ['base', 'Bases'], ['metal', 'Metal'], ['charcoal', 'Charcoal'], ['total', 'Total artifacts']];
const spotAuger = (s) => /^Auger/.test(s.layer);
const spotTitle = (s) => (spotAuger(s) ? 'Auger point ' + s.point : s.point);
async function spotsKeep(list) { if (!Array.isArray(list)) return; SPOTS = list.map((s) => ({ ...s, lat: s.lat === null ? null : Number(s.lat), lon: s.lon === null ? null : Number(s.lon) })); await put('kv', SPOTS, 'survey_points'); spotsRender(); spotsList(); }
function spotsRender() {
  if (!map || !spotLayer) return; spotLayer.clearLayers(); if (!PL.show.locs) return; const z = map.getZoom();
  const dot = (s, o) => L.circleMarker([s.lat, s.lon], { pane: 'plocs', interactive: false, color: '#fff', weight: o.w, radius: o.r, fillColor: o.c, fillOpacity: 1 }).addTo(spotLayer);
  const tag = (s, html, col, off) => L.marker([s.lat, s.lon], { interactive: false, pane: 'plocs', icon: L.divIcon({ className: 'ml', html: '<b style="color:' + col + ';position:relative;left:' + (off || 9) + 'px;top:-9px">' + html + '</b>', iconSize: null }) }).addTo(spotLayer);
  const on = SPOTS.filter((s) => s.lat !== null && !LY.loc[s.layer]);
  for (const s of on.filter((x) => !x.promising && spotAuger(x))) { dot(s, { r: 5, w: 1, c: '#f2c400' }); if (z >= 18) tag(s, s.point, '#5a4700'); }
  for (const s of on.filter((x) => !spotAuger(x))) { dot(s, { r: 7, w: 2, c: '#00a6d6' }); if (z >= 13) tag(s, esc(s.point), '#005f7a'); }
  for (const s of on.filter((x) => x.promising)) { L.circleMarker([s.lat, s.lon], { pane: 'plocs', interactive: false, color: '#ff00c8', weight: 2, radius: 15, fill: false, opacity: 0.55 }).addTo(spotLayer); dot(s, { r: 10, w: 2.5, c: '#ff00c8' }); if (z >= 15) tag(s, (s.priority ? '#' + s.priority + ' · ' : '') + s.point, '#b0008a', 18); }
}
function spotAtClick(e) { // the nearest location within a finger's width of the touch
  if (!PL.show.locs || PL.tool !== 'move') return; const p = map.latLngToContainerPoint(e.latlng); let best = null, bd = 22;
  for (const s of SPOTS) { if (s.lat === null || LY.loc[s.layer]) continue; const d = map.latLngToContainerPoint([s.lat, s.lon]).distanceTo(p) - (s.promising ? 6 : 0); if (d < bd) { bd = d; best = s; } }
  if (best) spotCard(best);
}
function spotCard(s) {
  const a = s.attrs || {}, box = $('spotCard'); let h = '<div style="display:flex;justify-content:space-between;align-items:start;gap:8px"><div><b style="font-size:17px">' + esc(spotTitle(s)) + '</b><br><span class="sm">' + esc(s.layer) + ' · site ' + esc(s.site) + (SPOT_SITES[s.site] && SPOT_SITES[s.site] !== s.site ? ' (' + SPOT_SITES[s.site] + ')' : '') + '</span></div><span class="chip" id="spotClose">Close</span></div>';
  if (s.promising) h += '<div style="margin:6px 0"><span style="background:#ff00c8;color:#fff;border-radius:10px;padding:3px 10px;font-weight:bold">Most promising' + (s.priority ? ' · priority #' + s.priority : '') + '</span></div>';
  if (spotAuger(s)) h += '<table class="spt">' + SPOT_COUNTS.map(([k, n]) => '<tr' + (k === 'total' ? ' style="font-weight:bold;border-top:1px solid #9aa7b4"' : a[k] ? '' : ' style="color:#9aa7b4"') + '><td>' + n + '</td><td style="text-align:right">' + (a[k] ?? '') + '</td></tr>').join('') + '</table>';
  if (s.lat === null) h += '<div class="sm warn">The table gives no coordinates for this location, so it has no dot on the map.</div>';
  else { h += '<div class="sm" style="margin-top:6px">WGS84: ' + s.lat.toFixed(5) + ', ' + s.lon.toFixed(5) + (a.utm_e ? '<br>UTM zone 49 north: ' + a.utm_e + ' E, ' + a.utm_n + ' N' + (a.utm_computed ? ' (computed from WGS84; the table leaves it empty)' : '') : '');
    if (S.pos) { const m = geoMeasure([[S.pos.lat, S.pos.lon], [s.lat, s.lon]], false).length_m; h += '<br>From you: ' + (m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m'); } h += '</div>'; }
  box.innerHTML = h; box.style.display = 'block'; $('spotClose').onclick = () => { box.style.display = 'none'; };
}
function spotsList() {
  const box = $('spotList'); if (!box) return; $('spotSum').textContent = SPOTS.length ? 'Locations: ' + SPOTS.length + ' (' + SPOTS.filter((s) => s.promising).length + ' most promising)' : 'Locations: none on this device yet (they come with Sync)';
  box.innerHTML = ''; let last = '';
  const group = (s) => (s.promising ? 'Most promising' : s.layer);
  for (const s of [...SPOTS].sort((x, y) => (y.promising - x.promising) || ((x.priority || 9) - (y.priority || 9)) || (spotAuger(y) - spotAuger(x)) || ((y.attrs.total || 0) - (x.attrs.total || 0)))) {
    if (group(s) !== last) { last = group(s); const hd = document.createElement('div'); hd.className = 'sgrp'; hd.textContent = last; box.appendChild(hd); }
    const c = document.createElement('span'); c.className = 'chip' + (s.promising ? ' spp' : ''); c.dataset.spot = s.site + ' ' + s.point; c.style.padding = '4px 9px';
    c.textContent = (s.priority ? '#' + s.priority + ' ' : '') + s.site + ' ' + s.point + (spotAuger(s) ? ' · ' + (s.attrs.total ?? '') : '') + (s.lat === null ? ' · no coordinates' : '');
    c.onclick = () => { if (s.lat !== null && map) { PL.show.locs = true; delete LY.loc[s.layer]; lsKeep('pda:locOff', LY.loc); plTools(); spotsRender(); map.setView([s.lat, s.lon], Math.max(map.getZoom(), 18)); } spotCard(s); }; box.appendChild(c); }
}
async function ftLoad() { const v = await get('kv', 'feature_types'); if (Array.isArray(v) && v.length) FEATURE_TYPES = v; const st = await get('kv', 'sites'); if (sitesOk(st)) SITES = st; const sp = await get('kv', 'survey_points'); if (Array.isArray(sp)) SPOTS = sp; METHOD_LOCK = (await get('kv', 'method_lock')) || ''; METHOD = CFG.method_only || METHOD_LOCK || (await get('kv', 'method')) || 'eingedi'; }
async function methodKeep(r) { if (!r || typeof r.method_lock !== 'string') return; METHOD_LOCK = r.method_lock === 'mongolia' ? 'mongolia' : ''; await put('kv', METHOD_LOCK, 'method_lock'); if (METHOD_LOCK) METHOD = METHOD_LOCK; methodShow(); }
function methodShow() { const box = $('methodBox'); if (!box) return; $('stMethod').textContent = isMon() ? 'Mongolia method' : 'Ein Gedi method';
  if (CFG.method_only) { box.style.display = 'none'; $('methodNote').textContent = 'This season\'s version records by the ' + (isMon() ? 'Mongolia' : 'Ein Gedi') + ' method only.'; $('methodLock').style.display = 'none'; return; }
  box.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.m === METHOD));
  $('methodNote').textContent = METHOD_LOCK ? 'The Mongolia method is locked for the whole team by the Admin.' : (isMon() ? 'New record offers: Excavation Unit, Basket, Area.' : 'New record offers: Area, Square, Locus, Feature, Basket, Object.');
  const lk = $('methodLock'); lk.style.display = isFull() ? '' : 'none'; lk.textContent = METHOD_LOCK ? 'Admin: unlock the method for the whole team' : 'Admin: lock the Mongolia method for the whole team'; }
async function methodPick(m) { if (METHOD_LOCK && m !== METHOD_LOCK) return alert('The Mongolia method is locked for the whole team by the Admin.'); METHOD = m; await put('kv', m, 'method'); methodShow(); }
async function methodLockToggle() { const msg = $('methodNote');
  if (!(isFull() && S.user && S.user.token)) return alert('Only the Admin and the PI, signed in with their email, can lock the method. Touch your name at the top and sign in with your email.');
  const want = METHOD_LOCK ? '' : 'mongolia';
  try { await api('lists_put', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, token: S.user.token, key: 'method_lock', value: want }) });
    await methodKeep({ method_lock: want }); if (want) await put('kv', want, 'method'); msg.textContent = want ? 'Locked. Every device takes the Mongolia method at its next Sync.' : 'Unlocked. Every device picks its method by hand again.';
  } catch (e) { msg.textContent = 'Could not reach the cloud: ' + e.message + '. The lock needs internet.'; } }
async function ftSync() {
  const dirty = await get('kv', 'feature_types_dirty');
  if (!dirty) { /* nothing to send: only read the team's tables below */ } else if (isFull() && S.user.token) { await api('lists_put', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, token: S.user.token, key: 'feature_types', list: FEATURE_TYPES }) }); await put('kv', false, 'feature_types_dirty'); }
  else { const r0 = await api('lists'); if (sitesOk(r0.sites)) { SITES = r0.sites; await put('kv', SITES, 'sites'); } await spotsKeep(r0.locations); await methodKeep(r0); return; } // a change made here that could not be sent stays until it can; the sites are read all the same
  const r = await api('lists'); if (sitesOk(r.sites)) { SITES = r.sites; await put('kv', SITES, 'sites'); } await spotsKeep(r.locations); await methodKeep(r); if (Array.isArray(r.feature_types) && r.feature_types.length) { FEATURE_TYPES = r.feature_types; await put('kv', FEATURE_TYPES, 'feature_types'); }
}
async function ftKeep(list) { FEATURE_TYPES = list; await put('kv', list, 'feature_types'); await put('kv', true, 'feature_types_dirty'); ftShow(); $('ftMsg').textContent = 'Kept on this device.';
  ftSync().then(() => { $('ftMsg').textContent = S.user.token ? 'Kept, and shared with the team.' : 'Kept on this device. Sign in with your email to share it with the team.'; ftShow(); }, (e) => { $('ftMsg').textContent = 'Kept on this device; it is shared at the next Sync (' + e.message + ').'; }); }
function ftShow() {
  const box = $('ftList'); box.innerHTML = '';
  FEATURE_TYPES.forEach((t, i) => { const li = document.createElement('div'); li.className = 'li'; li.innerHTML = '<span><b>' + esc(t) + '</b></span>'; const sp = document.createElement('span');
    const acts = [['rename', () => { const n = (prompt('New name for "' + t + '"', t) || '').trim(); if (n && n !== t) ftKeep(FEATURE_TYPES.map((x, j) => (j === i ? n : x))); }], ['remove', () => { if (FEATURE_TYPES.length > 1 && confirm('Remove "' + t + '" from the table? Features already recorded keep their type.')) ftKeep(FEATURE_TYPES.filter((x, j) => j !== i)); }]];
    for (const [txt, fn] of acts) { const c = document.createElement('span'); c.className = 'chip'; c.textContent = txt; c.onclick = fn; sp.appendChild(c); } li.appendChild(sp); box.appendChild(li); });
}
const openFtypes = () => { if (!isFull()) return alert('The table of feature types is for the Admin and the PI. Touch your name at the top and sign in with your email.'); go('ftypes'); };
async function numbersShow() {
  const recs = await parsedRecs(); const box = $('numList'); const areas = Object.keys(S.blocks || {}).sort(); box.innerHTML = areas.length ? '' : '<div class="sm warn">This tablet has taken no numbers yet. Touch the letter of your area below, with internet.</div>';
  for (const a of areas) box.insertAdjacentHTML('beforeend', '<div class="li"><span><b>Area ' + a + '</b><br><span class="sm">blocks: ' + ['unit', 'basket'].map((k) => (S.blocks[a][k] || []).map((r) => r[0] + ' to ' + r[1]).join(', ')).join(' · baskets ') + '</span></span><span>' + blockLeft(recs, a, 'unit') + ' locus and feature numbers left<br>' + blockLeft(recs, a, 'basket') + ' basket numbers left</span></div>');
  const row = $('numAreas'); row.innerHTML = ''; for (const a of AREAS) { const c = document.createElement('span'); c.className = 'chip'; c.textContent = 'Area ' + a; c.onclick = async () => { $('numMsg').textContent = 'Asking the cloud for numbers of area ' + a + '…'; try { const b = await takeNumbers(a); $('numMsg').textContent = 'Taken for area ' + a + ': loci and features ' + b.unit.join(' to ') + ', baskets ' + b.basket.join(' to ') + '.'; } catch (e) { $('numMsg').textContent = 'Not taken: ' + e.message + '.'; } numbersShow(); }; row.appendChild(c); }
}

// ---------- the form builder (trial 14): a form is a list of fields; it can be saved as a spreadsheet and loaded from one ----------
const FIELD_TYPES = [['line', 'One line of text'], ['text', 'Several lines of text'], ['number', 'Number'], ['check', 'Yes or no'], ['choice', 'One of a list'], ['multi', 'Several of a list'], ['chips', 'One of a few (buttons)'], ['levels', 'Levels by compass position']];
let DS = null;
function customForm(c) {
  const src = c.fields || c.lines.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [label, type, opts] = l.split('|').map((x) => x.trim()); return { label, type, options: opts || '' }; });
  const fields = src.map((f, i) => ({ key: 'f' + i, label: f.label, must: !!f.must, type: FIELD_TYPES.some((t) => t[0] === f.type) ? f.type : 'line', options: String(f.options || '').split(',').map((x) => x.trim()).filter(Boolean) }));
  return { id: c.id, version: c.version || 1, name: c.name, about: c.about || 'A form designed on this device.', custom: true, group: c.group || 'Other', fields, title: (a) => c.name + (a.f0 ? ' · ' + String(a.f0).slice(0, 40) : '') };
}
async function designShow() {
  if (!DS) DS = { id: null, name: '', group: 'Other', about: '', fields: [{ label: '', type: 'line', options: '', must: false }] };
  $('dName').value = DS.name; $('dAbout').value = DS.about || ''; $('dGroup').innerHTML = FORM_GROUPS.map((g) => '<option>' + g[0].replace(/ \(.*/, '') + '</option>').join(''); $('dGroup').value = DS.group;
  const box = $('dFields'); box.innerHTML = '';
  DS.fields.forEach((f, i) => { const w = document.createElement('div'); w.className = 'dfield';
    w.innerHTML = '<div class="grid"><input type="text" placeholder="Name of the field" data-k="label"><select data-k="type">' + FIELD_TYPES.map((t) => '<option value="' + t[0] + '">' + t[1] + '</option>').join('') + '</select></div><input type="text" placeholder="The list, separated by commas: brown, grey, black" data-k="options"><div class="tb"><label style="margin:0"><input type="checkbox" data-k="must" style="width:22px;height:22px"> must be filled</label><button data-a="up">↑</button><button data-a="down">↓</button><button data-a="del">Remove</button></div>';
    w.querySelectorAll('[data-k]').forEach((e) => { const k = e.dataset.k; if (k === 'must') e.checked = !!f.must; else e.value = f[k] || ''; e.oninput = e.onchange = () => { f[k] = k === 'must' ? e.checked : e.value; if (k === 'type') designShow(); }; });
    w.querySelector('[data-k=options]').style.display = ['choice', 'multi', 'chips'].includes(f.type) ? '' : 'none';
    w.querySelector('[data-a=up]').onclick = () => { if (i) { DS.fields.splice(i - 1, 0, DS.fields.splice(i, 1)[0]); designShow(); } }; w.querySelector('[data-a=down]').onclick = () => { if (i < DS.fields.length - 1) { DS.fields.splice(i + 1, 0, DS.fields.splice(i, 1)[0]); designShow(); } };
    w.querySelector('[data-a=del]').onclick = () => { DS.fields.splice(i, 1); designShow(); }; box.appendChild(w); });
  const list = (await get('kv', 'custom_forms')) || []; const lb = $('dList'); lb.innerHTML = list.length ? '' : '<div class="sm">No designed forms yet.</div>';
  for (const c of list) { const li = document.createElement('div'); li.className = 'li'; li.innerHTML = '<span><b>' + c.name + '</b><br><span class="sm">' + (c.group || 'Other') + ' · ' + (c.fields ? c.fields.length : c.lines.split('\n').length) + ' fields · version ' + (c.version || 1) + '</span></span>'; const act = document.createElement('span');
    for (const [t, fn] of [['Edit', () => { const f = customForm(c); DS = { id: c.id, name: c.name, group: c.group || 'Other', about: c.about || '', version: c.version || 1, fields: f.fields.map((x) => ({ label: x.label, type: x.type, options: x.options.join(', '), must: x.must })) }; designShow(); window.scrollTo(0, 0); }],
      ['Spreadsheet', () => { const f = customForm(c); const q = (v) => '"' + String(v).replace(/"/g, '""') + '"'; const csv = 'form,' + q(c.name) + '\ngroup,' + q(c.group || 'Other') + '\nlabel,type,options,required\n' + f.fields.map((x) => [q(x.label), x.type, q(x.options.join(', ')), x.must ? 'yes' : ''].join(',')).join('\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = c.name.replace(/\W+/g, '_') + '_form.csv'; a.click(); }],
      ['Delete', async () => { if (!confirm('Delete the form "' + c.name + '"? Records made with it stay.')) return; await put('kv', list.filter((x) => x.id !== c.id), 'custom_forms'); delete FORMS[c.id]; designShow(); }]]) { const b = document.createElement('span'); b.className = 'chip'; b.textContent = t; b.onclick = fn; act.appendChild(b); }
    li.appendChild(act); lb.appendChild(li); }
}
async function saveDesign() {
  DS.name = $('dName').value.trim(); DS.about = $('dAbout').value.trim(); DS.group = $('dGroup').value; const fields = DS.fields.filter((f) => f.label && f.label.trim());
  if (!DS.name || !fields.length) return alert('Give the form a name and at least one field with a name.');
  const list = (await get('kv', 'custom_forms')) || []; const old = list.find((x) => x.id === DS.id); const c = { id: DS.id || 'c_' + uuid().slice(0, 8), name: DS.name, group: DS.group, about: DS.about, version: old ? (old.version || 1) + 1 : 1, fields };
  await put('kv', [...list.filter((x) => x.id !== c.id), c], 'custom_forms'); FORMS[c.id] = customForm(c); DS = null; alert('The form "' + c.name + '" is saved (version ' + c.version + '). It is in the list of New record, under ' + c.group + '.'); designShow();
}
// A form from a spreadsheet saved as CSV: rows "form,<name>", "group,<group>", then the header label,type,options,required and one row per field.
async function designLoadCsv(file) {
  const rows = (await file.text()).replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim()).map((l) => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',' || ch === ';' || ch === '\t') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); });
  const meta = {}; const fields = []; for (const r of rows) { const k = r[0].toLowerCase(); if (k === 'form' || k === 'group') meta[k] = r[1]; else if (k === 'label') continue; else if (r[0]) fields.push({ label: r[0], type: (r[1] || 'line').toLowerCase(), options: r[2] || '', must: /^(yes|y|true|1|x)$/i.test(r[3] || '') }); }
  if (!fields.length) return alert('No fields were found in the file.'); DS = { id: null, name: meta.form || file.name.replace(/\.\w+$/, ''), group: meta.group || 'Other', about: '', fields }; designShow();
}

// ---------- a record: opened new, resumed from the automatic draft, or opened again to edit ----------
const saveDraft = () => (S.draft ? put('kv', S.draft, 'draft') : null);
const dropDraft = () => tx('kv', 'readwrite', (o) => o.delete('draft'));
async function newRecord(geom, formId, planRef) {
  const F = formOf(formId || 'context'); const kept = { ...((await get('kv', 'kept_shared')) || {}), ...((await get('kv', 'kept_' + F.id)) || {}) }; if (F.id === 'area') delete kept.area;
  S.draft = { id: uuid(), form: F.id, form_version: F.version, answers: {}, photos: [], geometry: geom || null, auto: autoFields(), planRef: planRef || null };
  for (const f of F.fields) if (f.kept && kept[f.key] != null) S.draft.answers[f.key] = kept[f.key];
  for (const f of F.fields) if (f.def != null && S.draft.answers[f.key] == null) { const v = typeof f.def === 'function' ? f.def() : f.def; if (v != null) S.draft.answers[f.key] = v; }
  await openForm();
}
async function editRecord(id) {
  const row = await get('records', id); if (!row) return; const p = JSON.parse(row.payload);
  if (p.form === 'plan') { PL.area = p.answers.area; return plOpen(false, p.answers.date, p.drawing); }
  S.draft = { ...p, answers: p.answers || {}, photos: p.photos || [], editing: true }; await openForm();
}
function geomText(g) { return !g ? '' : '<br>Shape: ' + g.type + (g.area_m2 ? ', ' + g.area_m2.toFixed(1) + ' m²' : '') + (g.length_m ? ', ' + g.length_m.toFixed(1) + ' m' : '') + ', ' + g.points.length + ' point(s)'; }
// Levels below sea level (Ein Gedi): the number fields take a minus sign; where a tablet's number keyboard has none, this button turns the sign.
function signBtn(target) { const b = document.createElement('span'); b.className = 'chip'; b.textContent = '±'; b.style.cssText = 'flex:none;margin:0;padding:8px 14px'; b.onclick = () => { const e = target(); if (!e || e.value === '') return; e.value = String(-Number(e.value)); e.dispatchEvent(new Event('input')); }; return b; }
async function openForm() {
  const d = S.draft, F = formOf(d.form), a = d.auto, ans = d.answers; const recs = (await parsedRecs()).filter((r) => r.id !== d.id);
  const head = () => { $('recTitle').innerHTML = '<b>' + F.name + (ans.code && F.id !== 'area' ? ' · ' + ans.code : '') + '</b>' + (d.editing ? ' · editing' : '') + '<br><span class="sm">' + (F.about || '') + '</span>';
    $('placeRow').style.display = ['area', 'square', 'locus', 'feature', 'basket', 'object', 'unit', 'mbasket'].includes(F.id) ? 'none' : ''; // the excavation's own records sit in their area, and the area in its site
    if (document.activeElement !== $('placeEdit')) $('placeEdit').value = a.place || '';
    $('placeEdit').oninput = () => { a.place = $('placeEdit').value.trim() || null; a.place_edited = true; saveDraft(); };
    $('autoBox').innerHTML = '<b>Filled by the app:</b> ' + a.person + ' · ' + a.device_type + '<br>' + (a.lat == null ? 'no position yet' : a.lat.toFixed(5) + ', ' + a.lon.toFixed(5) + ' ±' + a.acc_m + ' m' + heightText(a) + (a.itm_e ? '<br>ITM ' + a.itm_e.toFixed(1) + ' E, ' + a.itm_n.toFixed(1) + ' N' : '')) + '<br>' + recTime(a) + geomText(d.geometry); };
  const box = $('formBox'); box.innerHTML = ''; const wraps = [];
  const changed = () => {
    const shown = F.derive ? F.derive(ans, recs) || {} : {};
    for (const [f, w] of wraps) { w.style.display = !f.showIf || f.showIf(ans) ? '' : 'none'; if (f.type === 'auto') w.querySelector('.auto').textContent = shown[f.key] || ''; }
    head(); saveDraft(); assocShow(recs);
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
        else { const areaChanged = f.key === 'area' && ans.area !== o; if (areaChanged) ans.number = null; ans[f.key] = o; c0.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === c)); if (areaChanged && F.id !== 'area') { saveDraft(); return openForm(); } }
        changed(); }; c0.appendChild(c); }
      if (!opts.length) c0.appendChild(el('span', { className: 'sm', textContent: 'none recorded yet' })); w.appendChild(c0);
    } else if (f.type === 'choice') {
      const all_ = ans[f.key] && !opts.includes(ans[f.key]) ? [ans[f.key], ...opts] : opts;
      const e = el('select'); e.innerHTML = '<option value=""></option>' + all_.map((o) => '<option>' + o + '</option>').join(''); if (ans[f.key]) e.value = ans[f.key];
      e.onchange = () => { if (f.key === 'parent') ans.number = null; ans[f.key] = e.value; changed(); }; w.appendChild(e);
    } else if (f.type === 'number') {
      const e = el('input', { type: 'number', step: 'any', value: ans[f.key] == null ? '' : ans[f.key] }); e.oninput = () => { ans[f.key] = e.value === '' ? null : Number(e.value); saveDraft(); };
      if (/level/i.test(f.label)) { const row = el('div'); row.style.cssText = 'display:flex;gap:8px;align-items:center'; e.style.margin = '0'; row.append(e, signBtn(() => e)); w.appendChild(row); } else w.appendChild(e);
    } else if (f.type === 'line') {
      const e = el('input', { type: 'text', value: ans[f.key] || '' }); e.oninput = () => { ans[f.key] = e.value; saveDraft(); }; w.appendChild(e);
    } else if (f.type === 'check') {
      const e = el('input', { type: 'checkbox', checked: !!ans[f.key] }); e.style.cssText = 'width:26px;height:26px'; e.onchange = () => { ans[f.key] = e.checked; changed(); }; w.appendChild(e);
    } else if (f.type === 'checkdate') { // a yes or no with its date (closed, floating, dismantled)
      const row = el('div'); row.style.cssText = 'display:flex;align-items:center;gap:12px'; const e = el('input', { type: 'checkbox', checked: !!ans[f.key] }); e.style.cssText = 'width:26px;height:26px;flex:none';
      const dt = el('input', { type: 'date', value: ans[f.key + '_date'] || '' }); dt.style.cssText = 'max-width:210px;margin:0'; dt.style.display = ans[f.key] ? '' : 'none';
      e.onchange = () => { ans[f.key] = e.checked; if (e.checked && !ans[f.key + '_date']) ans[f.key + '_date'] = times().local.slice(0, 10); if (!e.checked) delete ans[f.key + '_date']; dt.value = ans[f.key + '_date'] || ''; dt.style.display = e.checked ? '' : 'none'; changed(); };
      dt.oninput = () => { ans[f.key + '_date'] = dt.value; saveDraft(); }; row.append(e, dt); w.appendChild(row);
    } else if (f.type === 'auto') { w.appendChild(el('div', { className: 'auto big' }));
    } else if (f.type === 'levels') {
      if (!ans[f.key] || typeof ans[f.key] !== 'object') ans[f.key] = {}; const g = el('div', { className: 'lv' }); let lastLv = null; const sb = signBtn(() => lastLv); sb.textContent = '± of the level touched last (below sea level: minus)'; sb.style.width = 'auto'; w.appendChild(sb);
      for (const pos of (f.pos || LEVEL_POS)) { const c = el('div'); c.appendChild(el('span', { className: 'sm', textContent: pos })); const e = el('input', { type: 'number', step: 'any', value: ans[f.key][pos] == null ? '' : ans[f.key][pos] }); e.onfocus = () => { lastLv = e; };
        e.oninput = () => { if (e.value === '') delete ans[f.key][pos]; else ans[f.key][pos] = Number(e.value); saveDraft(); }; c.appendChild(e); g.appendChild(c); }
      w.appendChild(g);
    } else if (f.type === 'readings') { readingsField(w, ans, f.key, () => { head(); saveDraft(); });
    } else if (f.type === 'relations') {
      if (!Array.isArray(ans[f.key])) ans[f.key] = []; const list = el('div'); const others = strat(recs, ans.area).map((r) => r.answers.code);
      const draw = () => { list.innerHTML = '';
        ans[f.key].forEach((r, i) => { const li = el('div', { className: 'li' }); li.innerHTML = '<span>This ' + r.rel + ' <b>' + r.to + '</b></span>'; const x = el('span', { className: 'warn', textContent: 'remove' }); x.onclick = () => { ans[f.key].splice(i, 1); draw(); saveDraft(); }; li.appendChild(x); list.appendChild(li); });
        for (const o of recs) for (const r of (o.answers.relations || [])) if (ans.code && r.to === ans.code) list.appendChild(el('div', { className: 'li sm', innerHTML: '<span>This ' + (REL_INV[r.rel] || r.rel) + ' <b>' + o.answers.code + '</b> (written on ' + o.answers.code + ')</span>' })); };
      const row = el('div', { className: 'grid g3' }); const s1 = el('select'); s1.innerHTML = (f.rels || RELS).map((o) => '<option>' + o + '</option>').join(''); const s2 = el('select'); s2.innerHTML = '<option value=""></option>' + others.map((o) => '<option>' + o + '</option>').join('');
      const b = el('button', { textContent: 'Add relation' }); b.style.margin = '0'; b.onclick = () => { if (!s2.value) return alert(others.length ? (isMon() ? 'Choose the other unit.' : 'Choose the other locus or feature.') : (isMon() ? 'No other unit in this area yet.' : 'No other locus or feature in this area yet.')); ans[f.key].push({ rel: s1.value, to: s2.value }); draw(); saveDraft(); };
      row.append(s1, s2, b); w.append(list, row); draw();
    } else { const t = el('textarea', { rows: f.rows || 3, value: ans[f.key] || '' }); t.oninput = () => { ans[f.key] = t.value; saveDraft(); }; w.appendChild(t); }
  }
  changed(); assocShow(recs); await showThumbs(); go('rec');
}
async function showThumbs() {
  const box = $('thumbs'); box.innerHTML = '';
  for (const id of S.draft.photos) { const f = await readFile('small', id + '.jpg'); if (!f) continue; const w = document.createElement('span'); w.className = 'th'; const im = document.createElement('img'); im.src = URL.createObjectURL(f);
    const x = document.createElement('b'); x.textContent = '×'; x.onclick = async () => { if (!confirm('Delete this photo from the record?')) return; S.draft.photos = S.draft.photos.filter((p) => p !== id); await tx('photos', 'readwrite', (o) => o.delete(id)); await saveDraft(); showThumbs(); };
    w.append(im, x); box.appendChild(w); }
}
async function attachPhoto(blob, kind) { const { row } = await addPhoto(blob, kind, S.draft.id); S.draft.photos.push(row.id); (S.draft.photo_names = S.draft.photo_names || {})[row.id] = row.file_name; await saveDraft(); await showThumbs(); }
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
  if (S.draft && S.draft.id === recordId && S.draft.auto.place !== undefined) { row.auto.place = S.draft.auto.place; row.auto.place_ids = S.draft.auto.place_ids || null; }
  row.file_name = photoFileName(row.auto, id);
  await put('photos', row); return { row, small };
}
async function storeRecord(p, title) { const payload = JSON.stringify(p); await put('records', { id: p.id, payload, sha: await sha256(payload), at: p.auto.time_utc, title, form: p.form, n_photos: (p.photos || []).length, synced: false }); }
async function saveRecord() {
  const d = S.draft, F = formOf(d.form);
  for (const f of F.fields) { const v = d.answers[f.key]; if (f.must && (!f.showIf || f.showIf(d.answers)) && (v == null || v === '' || (Array.isArray(v) && !v.length))) { alert('Please fill: ' + f.label); return; } }
  const loops = matrixCheck(await parsedRecs(), d); if (loops.length && !confirm('These stratigraphic relations contradict each other:\n\n' + loops.map((c) => c.join('\n')).join('\n\n') + '\n\nSave anyway? (OK saves; Cancel lets you correct the relations.)')) return;
  const p = { id: d.id, form: d.form, form_version: d.form_version, answers: d.answers, photos: d.photos, geometry: d.geometry, auto: d.auto, assoc: d.assoc && d.assoc.length ? d.assoc : undefined, planRef: d.planRef || undefined, inferred: ((x) => (x.length ? x : undefined))(assocInferred(d, (await parsedRecs()).filter((r) => r.id !== d.id))), edited_at: d.editing ? new Date().toISOString() : undefined };
  await storeRecord(p, F.title(d.answers, d));
  if (!d.editing) { const kept = {}; for (const f of F.fields) if (f.kept) kept[f.key] = d.answers[f.key]; await put('kv', kept, 'kept_' + F.id); if (d.answers.area) await put('kv', { area: d.answers.area }, 'kept_shared'); }
  if (d.planRef) { const items = (await get('kv', d.planRef.key)) || []; const it = items.find((i) => i.id === d.planRef.item); if (it) { it.code = d.answers.code || F.name; it.rec = d.id; await put('kv', items, d.planRef.key); if (PL.key === d.planRef.key) PL.items = items; } }
  S.draft = null; await dropDraft(); go('home');
}
const methodGroup = (k) => (['unit', 'mbasket', 'pottery'].includes(k) ? isMon() : ['square', 'locus', 'feature', 'basket', 'object'].includes(k) ? !isMon() : true); // the kinds of the other method are not offered as a filter
const REC_GROUPS = [['all', 'All'], ['area', 'Areas'], ['unit', 'Excavation Units'], ['mbasket', 'Baskets'], ['pottery', 'Pottery sorting'], ['square', 'Squares'], ['locus', 'Loci'], ['feature', 'Features'], ['basket', 'Baskets'], ['object', 'Objects'], ['transect', 'Transects'], ['plantlist', 'Plant lists'], ['soil', 'Soil samples'], ['plan', 'Plans'], ['log', 'Logs'], ['other', 'Other']];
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
  parsedRecs().then((recs) => { $('whatRec').innerHTML = '<option value="">choose the record…</option>' + recs.filter((r) => r.answers.code && methodGroup(r.form)).reverse().map((r) => '<option value="' + r.id + '">' + formOf(r.form).name + ' ' + r.answers.code + '</option>').join(''); });
  buildPicker($('whatForms'), (id) => newRecord(geom, id, planRef), false); go('what');
}
async function linkExisting() {
  const id = $('whatRec').value; if (!id) return alert('Choose the record.'); const { geom, planRef } = S.pending; const row = await get('records', id); const p = JSON.parse(row.payload);
  p.geometry = geom; p.planRef = planRef || undefined; p.edited_at = new Date().toISOString(); await storeRecord(p, row.title);
  if (planRef) { const items = (await get('kv', planRef.key)) || []; const it = items.find((i) => i.id === planRef.item); if (it) { it.code = p.answers.code; it.rec = id; await put('kv', items, planRef.key); } await plLoad(); } go('home'); // 0.37: the plan on the map takes the record's number at once
}
function buildPicker(box, pick, withExtras) {
  box.innerHTML = ''; const groups = [...(isMon() ? [MON_GROUP, ...FORM_GROUPS.filter((g) => !/^(Technical|Archaeological)/.test(g[0]))] : FORM_GROUPS).map(([n, ids]) => [n, [...ids]])]; for (const k of Object.keys(FORMS).filter((x) => FORMS[x].custom)) (groups.find((g) => g[0].replace(/ \(.*/, '') === FORMS[k].group) || groups[groups.length - 1])[1].push(k);
  for (const [name, ids] of groups) { box.insertAdjacentHTML('beforeend', '<h4>' + name + '</h4>');
    for (const id of ids) { const b = document.createElement('button'); b.className = 'p'; b.dataset.form = id; b.innerHTML = FORMS[id].name + '<br><span style="font-size:13px;font-weight:normal">' + (FORMS[id].about || '') + '</span>'; b.onclick = () => pick(id); box.appendChild(b); } }
  const t = document.createElement('button'); t.dataset.form = 'context'; t.textContent = FORMS.context.name; t.onclick = () => pick('context'); box.appendChild(t);
  if (withExtras) { const p = document.createElement('button'); p.dataset.form = 'plan'; p.textContent = 'Daily top plan: draw on the map'; p.onclick = () => plOpen(); const n = document.createElement('button'); n.id = 'designBtn'; n.textContent = 'Design a new form'; n.onclick = () => openDesign(); box.append(p, n); }
}
// ---------- "Associated with": any record can be tied to several others, found through filters ----------
let assocF = { form: 'all', area: 'all' };
// What a record is tied to by its own answers (0.32): a basket to its locus, area and site, a locus to its area and site.
// Shown pale beside the associations set by hand, and written into the record as "inferred".
function assocInferred(d, recs) {
  const out = []; let a = d.answers; const byCode = (c) => recs.find((r) => r.answers.code === c);
  if (d.form === 'object' && a.basket) { const c = a.basket.split(' ')[0], b = byCode(c); out.push(c); if (b) a = b.answers; }
  if (a.parent) out.push(a.parent.split(' ')[0]);
  const area = a.area || (a.parent ? a.parent[3] : null); if (!area || d.form === 'area' || !['square', 'locus', 'feature', 'basket', 'object', 'log', 'unit', 'mbasket'].includes(d.form)) return out;
  out.push('Area ' + area); const site = siteOf(recs, area); if (site) out.push('Site ' + site); return out;
}
function assocShow(recs) {
  const d = S.draft, box = $('assocBox'); box.innerHTML = ''; if (!Array.isArray(d.assoc)) d.assoc = [];
  for (const a of d.assoc) { const c = document.createElement('span'); c.className = 'chip on'; c.textContent = a.title + '  ×'; c.onclick = () => { d.assoc = d.assoc.filter((x) => x.id !== a.id); saveDraft(); assocShow(recs); }; box.appendChild(c); }
  for (const o of recs) if ((o.assoc || []).some((x) => x.id === d.id)) box.insertAdjacentHTML('beforeend', '<span class="chip">' + recTitle(o) + ' (set on that record)</span>');
  const inf = assocInferred(d, recs); for (const t of inf) box.insertAdjacentHTML('beforeend', '<span class="chip inf">' + esc(t) + '</span>');
  if (inf.length) box.insertAdjacentHTML('beforeend', '<div class="sm">Pale: known from the record itself (inferred), not set by hand.</div>');
  if (!box.innerHTML) box.innerHTML = '<span class="sm">Not associated with anything yet.</span>';
}
const recTitle = (r) => r.answers.code || formOf(r.form).title(r.answers, r);
async function assocOpen() { go('assoc'); assocF = { form: 'all', area: S.draft.answers.area || 'all' }; $('assocQ').value = ''; assocList(); }
async function assocList() {
  const d = S.draft; const recs = (await parsedRecs()).filter((r) => r.id !== d.id && r.form !== 'plan'); const q = $('assocQ').value.trim().toLowerCase();
  const chips = (box, opts, key) => { box.innerHTML = ''; for (const [k, name] of opts) { const c = document.createElement('span'); c.className = 'chip' + (assocF[key] === k ? ' on' : ''); c.textContent = name; c.onclick = () => { assocF[key] = k; assocList(); }; box.appendChild(c); } };
  chips($('assocForms'), REC_GROUPS.filter((g) => g[0] !== 'plan' && methodGroup(g[0])), 'form'); chips($('assocAreas'), [['all', 'All areas'], ...[...new Set(recs.map((r) => r.answers.area).filter(Boolean))].sort().map((a) => [a, 'Area ' + a])], 'area');
  const grp = (r) => (REC_GROUPS.some((g) => g[0] === r.form) ? r.form : 'other');
  const list = recs.filter((r) => (assocF.form === 'all' || grp(r) === assocF.form) && (assocF.area === 'all' || r.answers.area === assocF.area) && (!q || JSON.stringify([recTitle(r), r.answers]).toLowerCase().includes(q)));
  const box = $('assocList'); box.innerHTML = list.length ? '' : '<div class="sm">Nothing matches.</div>';
  for (const r of list.slice(0, 150)) { const on = d.assoc.some((x) => x.id === r.id); const li = document.createElement('div'); li.className = 'li'; li.innerHTML = '<span><b>' + recTitle(r) + '</b><br><span class="sm">' + formOf(r.form).name + ' · ' + formOf(r.form).title(r.answers, r) + '</span></span><span class="' + (on ? 'ok' : 'sm') + '">' + (on ? '✓ associated' : 'touch to associate') + '</span>';
    li.onclick = () => { if (on) d.assoc = d.assoc.filter((x) => x.id !== r.id); else d.assoc.push({ id: r.id, title: recTitle(r), form: r.form }); saveDraft(); assocList(); }; box.appendChild(li); }
}
// ---------- request a fix: written in the app, sent by the user's press, read and answered by the developer ----------
let fixType = 'fix';
// Files attached to a request (0.30): screenshots and pictures, kept on the device with the request until it is sent.
// A picture over 4 MB is reduced to 2,000 pixels (JPEG); a PNG screenshot under that stays as it is, sharp.
async function fixPrep(file) {
  if (file.size <= 4e6 && /^image\/(png|jpeg)$/.test(file.type)) return { blob: file, type: file.type, name: file.name };
  const img = await createImageBitmap(file), k = Math.min(1, 2000 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { blob: await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85)), type: 'image/jpeg', name: file.name };
}
async function fixShow() {
  // The address for the answer belongs to the person, not to the device (0.32): until 0.31 it was kept per device, so a
  // request by the next person on a shared tablet was confirmed to the person before. A person signed in by email gets
  // that email; a tester gets the address typed last under the same name.
  const fe = $('fixEmail'); if (fe.dataset.who !== S.name || !fe.value) { fe.value = (S.user && S.user.email) || (await get('kv', 'fix_email:' + S.name)) || ''; fe.dataset.who = S.name; }
  const list = (await get('kv', 'fix_requests')) || []; const box = $('fixList'); box.innerHTML = list.length ? '' : '<div class="sm">No requests yet.</div>';
  for (const r of [...list].reverse()) box.insertAdjacentHTML('beforeend', '<div class="li"><span>' + (r.type === 'question' ? '<b>Question:</b> ' : '') + r.text.replace(/</g, '&lt;') + '<br><span class="sm">' + times(new Date(r.at)).local.slice(0, 16) + ' · ' + r.app + ((r.files || r.attachments || []).length ? ' · ' + (r.files || r.attachments).length + ' attached' : '') + '</span></span><span class="' + (r.sent ? 'ok' : 'warn') + '">' + (r.sent ? 'sent' : 'waiting to be sent') + '</span></div>');
}
async function fixSend() {
  const text = $('fixText').value.trim(); const list = (await get('kv', 'fix_requests')) || []; const email = $('fixEmail').value.trim();
  if (text && email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return alert('The email address does not look right. Correct it, or leave it empty.');
  if (fixType === 'question' && text && !email) return alert('A question is answered by email: type your email address.');
  if (text) { const files = []; for (const f of [...$('fixFiles').files].slice(0, 3)) { try { files.push(await fixPrep(f)); } catch (e) { /* not a picture */ } }
    await put('kv', email, 'fix_email:' + S.name); list.push({ id: uuid(), type: fixType, text, email, email_ok: $('fixMailOk').checked, at: new Date().toISOString(), app: APP_VERSION, person: S.name, role: S.role, device_type: deviceType(), screen: screen.width + 'x' + screen.height, files, sent: false }); $('fixText').value = ''; $('fixFiles').value = ''; $('fixFilesT').textContent = ''; await put('kv', list, 'fix_requests'); }
  let n = 0; for (const r of list.filter((x) => !x.sent)) { try {
    r.attachments = r.attachments || []; for (let i = r.attachments.length; i < (r.files || []).length; i++) { const f = r.files[i]; const sha = await sha256(f.blob); const a = await api('attach', { method: 'POST', headers: { 'content-type': f.type }, body: f.blob }, { device: S.device, req: r.id, n: i, sha, type: f.type }); r.attachments.push({ key: a.key, name: f.name, bytes: a.bytes }); }
    const { files, sent, ...rep } = r; await api('report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, report: { kind: 'fix_request', ...rep } }) }); r.sent = true; delete r.files; n++; } catch (e) { break; } }
  await put('kv', list, 'fix_requests'); $('fixMsg').textContent = list.some((x) => !x.sent) ? 'No connection now. The request is kept on this device, with its pictures; press the button again when there is internet.' : n ? 'Sent. A copy comes to your email. A question is answered by email, usually within the hour.' : ''; fixShow();
}
async function loadCustomForms() { for (const c of (await get('kv', 'custom_forms')) || []) FORMS[c.id] = customForm(c); }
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

// ---------- drawing on the map (trial 12): the daily top plan is the drawing layer of an area and a day, kept in
// real coordinates, over any background: the offline layers, an imported orthophoto, a white sheet, a metric grid ----------
const PL = { items: [], tool: 'move', color: '#c0392b', area: 'A', key: '', show: { ortho: true, mm: false, outline: true, fills: true, shapes: true, labels: true, levels: true, records: true, locs: true },
  cur: null, poly: null, drag: null, penAt: 0, recs: [], forDraft: false, note: '', orthos: [], active: false, day: '', redo: [], codeForm: {}, pastDrawing: null };
const PL_COL = { L: '#c0392b', F: '#1e7a3c', W: '#1e7a3c', B: '#1f4fa8', A: '#7a3c9a', S: '#7a3c9a' };
const PL_LAYERS = [['ortho', 'All orthophotos'], ['mm', 'Metric grid'], ['outline', 'Drawing'], ['fills', 'Fills'], ['shapes', 'Shapes'], ['labels', 'Labels'], ['levels', 'All elevations'], ['records', 'All records'], ['locs', 'All locations']];
// The Layers menu (0.37): every thing the map shows is chosen in one place. Under a group, single orthophotos, kinds of
// records, tables of locations and days of elevations are switched one by one; the choice is kept on the device.
const lsSet = (k) => { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } };
const lsKeep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* kept for this visit */ } };
const LY = { ortho: lsSet('pda:orthoOff'), rec: lsSet('pda:recOff'), loc: lsSet('pda:locOff'), elv: {} };
const plOn = (it) => PL.show[layerOf(it)] && !(it.t === 'v' && LY.elv[it.date || '']) && !(it.t === 'p' && it.code && LY.rec[PL.codeForm[it.code]]);
const plDay = () => PL.day || today(); // the day of the plan on the map: today, or a past day opened from Records
const plPast = () => plDay() !== today();
const layerOf = (it) => (it.t === 's' ? (it.fill ? 'fills' : 'outline') : it.t === 'p' ? 'shapes' : it.t === 'l' ? 'labels' : 'levels');
const polyArea = (pts) => Math.abs(pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const today = () => times().ub.slice(0, 10);
// Area and length of a shape, in meters, from its latitude and longitude.
function geoMeasure(pts, closed) {
  const lat0 = pts[0][0] * Math.PI / 180; const m = pts.map((p) => [p[1] * 111320 * Math.cos(lat0), p[0] * 110540]);
  let len = 0; for (let i = 1; i < m.length; i++) len += Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]);
  return closed ? { area_m2: polyArea(m), length_m: len + Math.hypot(m[0][0] - m[m.length - 1][0], m[0][1] - m[m.length - 1][1]) } : { length_m: len };
}
const centroid = (pts) => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
const cpt = (ll) => map.latLngToContainerPoint(ll);
function plHeaderText() {
  const bs = PL.recs.filter((r) => r.form === (isMon() ? 'mbasket' : 'basket') && r.answers.area === PL.area && recTime(r.auto).slice(0, 10) === plDay()).sort((a, b) => String(a.answers.prefix || '').localeCompare(String(b.answers.prefix || '')) || a.answers.number - b.answers.number).map((r) => r.answers.code);
  const us = strat(PL.recs, PL.area).filter((r) => recTime(r.auto).slice(0, 10) === plDay());
  if (isMon()) return ['Daily Top Plan · Site: ' + (siteOf(PL.recs, PL.area) || (siteAt(S.pos) || {}).name || CFG.project) + ' · Area: ' + PL.area + ' · Date: ' + plDay() + ' · Day: ' + new Date(plDay() + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' }),
    'Registered by: ' + S.name + '   First basket: ' + (bs.length ? bs[0] : '-') + '   Last basket: ' + (bs.length ? bs[bs.length - 1] : '-'), 'New today: ' + (us.map((r) => r.answers.code).join(', ') || 'none') + (PL.note ? '   · ' + PL.note : '')];
  return [(siteOf(PL.recs, PL.area) || (siteAt(S.pos) || {}).name || CFG.project) + ' · Daily top plan · Area ' + PL.area + ' · ' + plDay(), 'First basket: ' + (bs.length ? bs[0] : '-') + '   Last basket: ' + (bs.length ? bs[bs.length - 1] : '-') + '   Supervisor: ' + S.name,
    'New today: ' + (us.map((r) => r.answers.code).join(', ') || 'none') + (PL.note ? '   · ' + PL.note : '')];
}
function plRender() {
  if (!map) return; drawLayer.clearLayers(); const txt = (ll, html) => L.marker(ll, { interactive: false, pane: 'pdraw', icon: L.divIcon({ className: 'ml', html, iconSize: null }) }).addTo(drawLayer);
  for (const it of PL.items) { if (!plOn(it)) continue;
    if (it.t === 's') L.polyline(it.pts, { color: it.color, weight: it.fill ? 14 : 2.5, opacity: it.fill ? 0.5 : 1, interactive: false, pane: 'pdraw' }).addTo(drawLayer);
    else if (it.t === 'p') { const col = PL_COL[(it.code || '')[0]] || '#56677a'; L.polygon(it.pts, { color: col, weight: 2, fillOpacity: 0.13, interactive: false, pane: 'pdraw' }).addTo(drawLayer);
      txt(centroid(it.pts), '<b style="color:' + col + '">' + (it.code || '?') + '</b><br><span style="color:' + col + '">' + geoMeasure(it.pts, true).area_m2.toFixed(1) + ' m²</span>');
      if (PL.tool === 'edit') for (const p of it.pts) L.circleMarker(p, { radius: 6, color: col, fillColor: '#fff', fillOpacity: 1, weight: 2, interactive: false, pane: 'pdraw' }).addTo(drawLayer); }
    else if (it.t === 'l') txt(it.at, '<b style="color:' + (PL_COL[it.text[0]] || '#1c2733') + '">' + it.text + '</b>');
    else txt(it.at, '<b style="color:#000">▪ ' + it.text + '</b>'); }
  if (PL.poly) { L.polyline(PL.poly.pts, { color: '#b5532a', weight: 2, dashArray: '6 5', interactive: false, pane: 'pdraw' }).addTo(drawLayer); for (const p of PL.poly.pts) L.circleMarker(p, { radius: 5, color: '#b5532a', fillOpacity: 1, interactive: false, pane: 'pdraw' }).addTo(drawLayer); }
  if (PL.show.records) recLayer.addTo(map); else map.removeLayer(recLayer);
  spotsRender();
  if (PL.show.mm) mmLayer.addTo(map); else map.removeLayer(mmLayer);
  for (const o of PL.orthos) { if (PL.show.ortho && !LY.ortho[o.id]) o.overlay.addTo(map); else map.removeLayer(o.overlay); o.overlay.setOpacity($('orthoOp').value / 100); }
  if (!PL.active) lyFill();
  $('plHdr').innerHTML = plHeaderText().map((l, i) => (i ? l : '<b>' + l + '</b>')).join('<br>');
}
const kvKeys = () => tx('kv', 'readonly', (o) => o.getAllKeys());
async function plLoad() {
  PL.recs = await parsedRecs(); PL.key = 'mplan_' + PL.area + '_' + plDay(); PL.note = ''; PL.poly = null; PL.redo = [];
  PL.codeForm = {}; for (const r of PL.recs) if (r.answers.code) PL.codeForm[r.answers.code] = r.form;
  let items = await get('kv', PL.key);
  if (!items && plPast()) items = PL.pastDrawing || [];
  else if (!items) { const prev = (await kvKeys()).filter((k) => String(k).startsWith('mplan_' + PL.area + '_') && k < PL.key).sort().pop();
    if (prev) { items = JSON.parse(JSON.stringify(await get('kv', prev))); PL.note = 'continued from ' + prev.slice(-10); await put('kv', items, PL.key); } else items = []; }
  for (const it of items) if (it.t === 'v') { if (!it.id) it.id = uuid(); if (!it.date) it.date = PL.key.slice(-10); }
  PL.items = items; const codes = PL.recs.filter((r) => r.answers.code && r.answers.area === PL.area).map((r) => r.answers.code);
  $('plLabel').innerHTML = codes.map((o) => '<option>' + o + '</option>').join('') || '<option value="">nothing recorded in this area yet</option>';
  $('plArea').value = PL.area; plTools(); plRender();
}
async function plOpen(forDraft, day, drawing) { PL.forDraft = !!forDraft; PL.day = day && day !== today() ? day : ''; PL.pastDrawing = drawing || null; if (forDraft) PL.tool = 'poly'; if (plPast()) PL.tool = 'move'; go('home'); await plLoad();
  $('plMsg').textContent = plPast() ? 'This is the daily top plan of ' + plDay() + ', as it was left that day. It is shown to look at; drawing is for today\'s plan.' : forDraft ? 'Draw the shape of this record on the map: touch its corners one after the other, then press "Close shape".' : PL.note ? 'This drawing was ' + PL.note + '. Erase what is gone, add what is new.' : ''; }
const plStore = () => put('kv', PL.items, PL.key);
function plHit(pt, forErase) {
  const near = (ll, r) => cpt(ll).distanceTo(pt) < r;
  for (let i = PL.items.length - 1; i >= 0; i--) { const it = PL.items[i]; if (!plOn(it)) continue;
    if (it.t === 'l' || it.t === 'v') { const c = cpt(it.at); if (pt.x > c.x - 12 && pt.x < c.x + 100 && pt.y > c.y - 14 && pt.y < c.y + 22) return { it }; }
    else if (it.t === 'p') { const j = it.pts.findIndex((p) => near(p, 18)); if (j >= 0) return { it, idx: j }; }
    else { if (it.straight) { const j = it.pts.findIndex((p) => near(p, 18)); if (j >= 0) return { it, idx: j }; } if (it.pts.some((p) => near(p, 13))) return { it, move: true }; } }
  if (forErase) for (let i = PL.items.length - 1; i >= 0; i--) { const it = PL.items[i]; if (it.t === 'p' && PL.show.shapes && near(centroid(it.pts), 34)) return { it }; }
  return null;
}
async function plClosePoly() {
  const it = PL.poly; if (!it || it.pts.length < 3) return alert('A shape needs at least three corners.'); PL.poly = null; PL.items.push(it); await plStore(); plRender();
  const geom = { type: 'polygon', points: it.pts.map((p) => [Number(p[0].toFixed(7)), Number(p[1].toFixed(7))]), ...geoMeasure(it.pts, true), drawn: PL.key }; const ref = { key: PL.key, item: it.id };
  if (PL.forDraft && S.draft) { S.draft.geometry = geom; S.draft.planRef = ref; it.code = S.draft.answers.code || formOf(S.draft.form).name; await plStore(); await saveDraft(); PL.forDraft = false; PL.tool = 'move'; return openForm(); }
  askWhat(geom, ref);
}
const penNow = () => Date.now() - PL.penAt < 60000;
const plDrag = () => { if (map) map.dragging[PL.tool === 'move' || penNow() || plPast() ? 'enable' : 'disable'](); }; // under a drawing tool the map itself is held still
// The order of the map's layers (0.32): the orthophoto lies at the bottom, the metric grid, the drawing and the record
// points above it; a touch on a name brings that layer to the top, and the order is kept on the device.
const PL_ORDER_STD = ['ortho', 'mm', 'locs', 'draw', 'recs'], PL_ORDER_NAMES = { ortho: 'Orthophoto', mm: 'Metric grid', locs: 'Locations', draw: 'Drawing', recs: 'Record points' };
let plOrder = PL_ORDER_STD.slice(); try { const v = JSON.parse(localStorage.getItem('pda:order') || 'null'); if (Array.isArray(v) && v.length === PL_ORDER_STD.length && PL_ORDER_STD.every((k) => v.includes(k))) plOrder = v; else if (Array.isArray(v) && v.length === 4 && !v.includes('locs')) { const i = v.indexOf('ortho'); plOrder = [...v.slice(0, i + 1), 'locs', ...v.slice(i + 1)]; } } catch (e) { /* the standard order */ }
const undoName = (it) => (it.t === 's' ? (it.fill ? 'the last fill' : it.straight ? 'the last straight line' : 'the last pen line') : it.t === 'p' ? 'the shape ' + (it.code || 'without a record') : it.t === 'l' ? 'the label ' + it.text : 'the elevation ' + it.text);
function plUndo() { // asks first and names what goes (0.37); what is undone can be brought back with Redo
  if (plPast()) return;
  if (PL.poly) { if (!confirm('Undo the last corner of the shape being drawn?')) return; PL.redo.push({ corner: PL.poly.pts.pop() }); if (!PL.poly.pts.length) PL.poly = null; }
  else { const it = PL.items[PL.items.length - 1]; if (!it) return alert('Nothing to undo on this plan.'); if (!confirm('Undo ' + undoName(it) + '?')) return; PL.redo.push(PL.items.pop()); }
  plRender(); plStore(); plTools();
}
function plRedo() {
  const r = PL.redo.pop(); if (!r) return;
  if (r.corner) { if (!PL.poly) PL.poly = { t: 'p', id: uuid(), pts: [] }; PL.poly.pts.push(r.corner); } else PL.items.push(r);
  plRender(); plStore(); plTools();
}
// The record an elevation belongs to, found by itself: the smallest drawn shape of a record that holds the point.
function elvParent(w) {
  const inside = (pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i][0] > w[0]) !== (pts[j][0] > w[0]) && w[1] < (pts[j][1] - pts[i][1]) * (w[0] - pts[i][0]) / (pts[j][0] - pts[i][0]) + pts[i][1]) c = !c; return c; };
  const hit = PL.items.filter((i) => i.t === 'p' && i.code && inside(i.pts)).sort((x, y) => geoMeasure(x.pts, true).area_m2 - geoMeasure(y.pts, true).area_m2)[0]; if (!hit) return '';
  const r = PL.recs.find((x) => x.answers.code === hit.code), up = r && r.form !== 'unit' && r.answers.parent ? String(r.answers.parent).split(' ')[0] : '';
  return (r ? formOf(r.form).name + ' ' : '') + hit.code + (up ? ' (in ' + up + ')' : '');
}
function recsRender() {
  if (!recLayer) return; recLayer.clearLayers();
  for (const p of PL.recs) { if (LY.rec[p.form]) continue; const g = p.geometry;
    if (g && g.type === 'point') L.circleMarker(g.points[0], { pane: 'precs', radius: 6, color: '#b5532a', fillOpacity: 0.9 }).addTo(recLayer);
    else if (g && g.type === 'line') L.polyline(g.points, { pane: 'precs', color: '#2b6ea3', weight: 4 }).addTo(recLayer);
    else if (g && g.type === 'polygon') { /* drawn on the map: it is part of the drawing layer */ }
    else if (g && g.type === 'area') L.polygon(g.points, { pane: 'precs', color: '#8a6d10', fillColor: '#d9b44a', fillOpacity: 0.4 }).addTo(recLayer);
    else if (p.auto && p.auto.lat != null) L.circleMarker([p.auto.lat, p.auto.lon], { pane: 'precs', radius: 4, color: '#56677a' }).addTo(recLayer); }
}
function lyFill() {
  const pn = $('lyPanel'); if (!pn || pn.style.display === 'none') return;
  const sub = (id, list, off, keep, after) => { const box = $(id); box.innerHTML = '';
    for (const [k, name] of list) { const c = document.createElement('span'); c.className = 'chip' + (off[k] ? '' : ' on'); c.style.padding = '4px 9px'; c.dataset.sub = k; c.textContent = name;
      c.onclick = () => { if (off[k]) delete off[k]; else off[k] = 1; if (keep) lsKeep(keep, off); after(); lyFill(); }; box.appendChild(c); } };
  const ev = PL.items.filter((i) => i.t === 'v');
  sub('lyElvDates', [...new Set(ev.map((i) => i.date || ''))].sort().map((d) => [d, d || 'no date']), LY.elv, null, plRender);
  const kinds = [...new Set([...PL.recs.filter((r) => r.geometry || (r.auto && r.auto.lat != null)).map((r) => r.form), ...PL.items.filter((i) => i.t === 'p' && PL.codeForm[i.code]).map((i) => PL.codeForm[i.code])])].filter((k) => k !== 'plan');
  sub('lyRecKinds', kinds.map((k) => [k, formOf(k).name]), LY.rec, 'pda:recOff', () => { recsRender(); plRender(); });
  sub('lyLocs', [...new Set(SPOTS.map((s) => s.layer))].sort().map((k) => [k, k + ' (' + SPOTS.filter((s) => s.layer === k).length + ')']), LY.loc, 'pda:locOff', spotsRender);
  $('lyElvSum').textContent = 'Table of elevations on this plan (' + ev.length + ')';
  $('lyElvTable').innerHTML = ev.length ? '<table class="spt"><tr><td><b>Date</b></td><td><b>Elevation</b></td><td><b>Associated with</b></td></tr>' + ev.map((i) => '<tr><td>' + esc(i.date || '') + '</td><td style="text-align:right">' + esc(i.text) + '</td><td>' + esc(i.parent || '') + '</td></tr>').join('') + '</table>' : '<div class="sm">No elevation on this plan yet. Choose "Elv." and touch the map.</div>';
}
function plOrderApply() {
  if (map) plOrder.forEach((k, i) => { map.getPane('p' + k).style.zIndex = 250 + i * 35; });
  const box = $('plOrder'); box.innerHTML = '<span class="sm">Layers, bottom first (touch one to bring it to the top): </span>';
  plOrder.forEach((k) => { const c = document.createElement('span'); c.className = 'chip'; c.style.padding = '4px 9px'; c.dataset.ord = k; c.textContent = PL_ORDER_NAMES[k];
    c.onclick = () => { plOrder = [...plOrder.filter((x) => x !== k), k]; try { localStorage.setItem('pda:order', JSON.stringify(plOrder)); } catch (e) { /* kept for this visit */ } plOrderApply(); }; box.appendChild(c); });
}
function plInit() {
  const wrap = $('mapWrap'); const takes = (e) => PL.tool !== 'move' && !plPast() && !(penNow() && e.pointerType === 'touch') && !e.target.closest('.leaflet-control');
  // The drawing tools take the pen or finger before the map does; with the Move tool the map moves. A finger moves the map
  // under a drawing tool only while a pen is in use (a pen stroke in the last minute): until 0.31 one pen touch, or a
  // tablet that reports one, left the finger moving the map for good, so nothing could be drawn (tester, 2026-12-21).
  wrap.addEventListener('touchstart', (e) => { if (PL.active && PL.tool !== 'move' && !e.target.closest('.leaflet-control')) e.stopPropagation(); }, true); // 0.37: a stroke the drawing took (pen or finger) never also moves the map
  wrap.addEventListener('mousedown', (e) => { if (PL.tool !== 'move' && !e.target.closest('.leaflet-control')) e.stopPropagation(); }, true);
  wrap.addEventListener('pointerdown', (e) => { if (e.pointerType === 'pen') { PL.penAt = Date.now(); plDrag(); } if (!map || !takes(e)) return; e.stopPropagation(); PL.active = true; if (['pen', 'fill', 'line', 'poly', 'label', 'level'].includes(PL.tool)) PL.redo = [];
    const ll = map.mouseEventToLatLng(e), w = [ll.lat, ll.lng], pt = map.mouseEventToContainerPoint(e);
    if (PL.tool === 'pen' || PL.tool === 'fill') { PL.cur = { t: 's', color: PL.color, fill: PL.tool === 'fill', pts: [w] }; PL.items.push(PL.cur); }
    else if (PL.tool === 'line') { PL.cur = { t: 's', color: PL.color, straight: true, pts: [w, w] }; PL.items.push(PL.cur); }
    else if (PL.tool === 'poly') { if (!PL.poly) PL.poly = { t: 'p', id: uuid(), pts: [] }; const f = PL.poly.pts[0]; if (PL.poly.pts.length >= 3 && cpt(f).distanceTo(pt) < 18) return plClosePoly(); PL.poly.pts.push(w); plRender(); }
    else if (PL.tool === 'label') { const t = $('plLabel').value; if (!t) return alert('Record something in this area first; labels are picked, not typed.'); PL.items.push({ t: 'l', text: t, at: w }); plRender(); plStore(); }
    else if (PL.tool === 'level') { const par = elvParent(w); const t = prompt('Elevation at this point, in meters and centimeters (for example 761.32; below sea level with a minus, for example -392.45)' + (par ? '\nAssociated with: ' + par : ''));
      if (t != null && t.trim()) { const n = Number(t.trim().replace(',', '.')); if (!isFinite(n)) { alert('An elevation is a number, for example 761.32.'); } else { PL.items.push({ t: 'v', id: uuid(), date: today(), elev: Number(n.toFixed(2)), text: n.toFixed(2), parent: par, at: w }); plRender(); plStore(); } } }
    else if (PL.tool === 'edit') { const h = plHit(pt); if (h) PL.drag = { ...h, last: w }; }
    else if (PL.tool === 'erase') { const h = plHit(pt, true); if (h && (!h.it.rec || confirm('This shape belongs to ' + h.it.code + '. Remove it from the drawing? The record stays.'))) { PL.items.splice(PL.items.indexOf(h.it), 1); plRender(); plStore(); } } }, true);
  window.addEventListener('pointermove', (e) => { if (!PL.active || (!PL.cur && !PL.drag)) return; const ll = map.mouseEventToLatLng(e), w = [ll.lat, ll.lng];
    if (PL.cur) { if (PL.cur.straight) PL.cur.pts[1] = w; else PL.cur.pts.push(w); }
    else { const it = PL.drag.it, dx = w[0] - PL.drag.last[0], dy = w[1] - PL.drag.last[1]; PL.drag.last = w;
      if (it.t === 'l' || it.t === 'v') it.at = [it.at[0] + dx, it.at[1] + dy]; else if (PL.drag.idx != null) it.pts[PL.drag.idx] = w; else it.pts = it.pts.map((p) => [p[0] + dx, p[1] + dy]); }
    plRender(); }, true);
  const end = () => { if (PL.cur || PL.drag) plStore(); PL.cur = null; PL.drag = null; PL.active = false; }; window.addEventListener('pointerup', end, true); window.addEventListener('pointercancel', end, true);
  document.querySelectorAll('[data-pcol]').forEach((b) => { b.onclick = () => { PL.color = b.dataset.pcol; if (!['pen', 'line', 'fill'].includes(PL.tool)) PL.tool = 'pen'; plTools(); }; });
  document.querySelectorAll('[data-ptool]').forEach((b) => { b.onclick = () => { PL.tool = b.dataset.ptool; if (PL.tool === 'fill' && !['#f2c400', '#e67e22'].includes(PL.color)) PL.color = '#f2c400'; plTools(); plRender(); }; });
  $('plArea').innerHTML = AREAS.map((a) => '<option>' + a + '</option>').join(''); $('plArea').onchange = () => { PL.area = $('plArea').value; PL.pastDrawing = null; plLoad(); };
  $('plClose').onclick = plClosePoly; $('orthoOp').oninput = plRender;
  $('plBg').onclick = () => $('plFile').click(); $('plFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; orthoImport(fs); };
  $('plUndo').onclick = plUndo; $('plRedo').onclick = plRedo; $('plToday').onclick = () => plOpen();
  $('lyBtn').onclick = () => { const pn = $('lyPanel'); pn.style.display = pn.style.display === 'none' ? '' : 'none'; lyFill(); if (pn.style.display !== 'none') pn.scrollIntoView({ block: 'nearest' }); }; $('lyClose').onclick = () => { $('lyPanel').style.display = 'none'; };
  $('plSave').onclick = () => plRecord(false); $('plSnip').onclick = () => plRecord(true);
  for (const [k, name] of PL_LAYERS) { const lb = $('ly_' + k); const s = document.createElement('span'); s.className = 'chip'; s.dataset.layer = k; s.textContent = name; s.onclick = () => { PL.show[k] = !PL.show[k]; plTools(); plRender(); }; lb.appendChild(s); }
  plOrderApply();
}
// UTM (WGS84, northern hemisphere) to latitude and longitude, for orthophotos that come with a world file in meters.
function utmToLatLon(E, N, zone) {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2), x = E - 500000, M = N / k0;
  const mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256)), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1), N1 = a / Math.sqrt(1 - e2 * s * s), T1 = t * t, C1 = ep2 * c * c, R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5), D = x / (N1 * k0);
  const lat = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / c;
  return [lat * 180 / Math.PI, (zone * 6 - 183) + lon * 180 / Math.PI];
}
// Import an orthophoto or a map drawing as a picture (JPG or PNG). With its world file (.jgw, .pgw, .wld) chosen together
// with it, the picture sits at its true place; without one it is laid at the middle of the map at a width typed in meters.
// A picture is laid on the map by three of its corners (top left, top right, bottom left, as latitude and longitude).
// The grid of a projection such as UTM is slightly turned against true north, so the picture is turned to match
// before it is stored; laid square it would be off by decimeters at its edges.
async function warpToBounds(src, sw, sh, tl, tr, bl) {
  const br = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1]], cs = [tl, tr, bl, br]; const S = Math.min(...cs.map((p) => p[0])), N = Math.max(...cs.map((p) => p[0])), Wn = Math.min(...cs.map((p) => p[1])), E = Math.max(...cs.map((p) => p[1]));
  const mLat = 111200, mLon = 111320 * Math.cos((S + N) / 2 * Math.PI / 180); const pxm = Math.hypot((tr[1] - tl[1]) * mLon, (tr[0] - tl[0]) * mLat) / sw; let k = 1 / pxm; const X = (p) => (p[1] - Wn) * mLon * k, Y = (p) => (N - p[0]) * mLat * k;
  let W2 = Math.ceil(X([0, E])), H2 = Math.ceil(Y([S, 0])); if (Math.max(W2, H2) > 4096) { k *= 4096 / Math.max(W2, H2); W2 = Math.ceil(X([0, E])); H2 = Math.ceil(Y([S, 0])); }
  const c = document.createElement('canvas'); c.width = Math.max(1, W2); c.height = Math.max(1, H2); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.setTransform((X(tr) - X(tl)) / sw, (Y(tr) - Y(tl)) / sw, (X(bl) - X(tl)) / sh, (Y(bl) - Y(tl)) / sh, X(tl), Y(tl)); g.drawImage(src, 0, 0);
  const blob = await new Promise((r) => c.toBlob((b) => (b ? r(b) : c.toBlob(r, 'image/png')), 'image/webp', 0.9));
  return { blob, bounds: [[S, Wn], [N, E]], turned: Math.atan2((tr[0] - tl[0]) * mLat, (tr[1] - tl[1]) * mLon) * 180 / Math.PI };
}
// A GeoTIFF read directly (trial 18), with the open library geotiff.js kept inside the app. The file's own
// georeferencing places it; the picture is read at reduced size (the file's overviews are used when it has them).
const loadScript = (src) => new Promise((res, rej) => { if (window.GeoTIFF) return res(); const e = document.createElement('script'); e.src = src; e.onload = res; e.onerror = () => rej(new Error('the GeoTIFF reader did not load')); document.head.appendChild(e); });
const mercToLatLon = (x, y) => [(2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180 / Math.PI, x / 6378137 * 180 / Math.PI];
async function tiffImport(file) {
  $('plMsg').textContent = 'Reading the GeoTIFF "' + file.name + '" (' + mb(file.size) + '). A large file takes a while…'; await loadScript('geotiff.js');
  const tiff = await GeoTIFF.fromBlob(file); const im = await tiff.getImage(); const W = im.getWidth(), H = im.getHeight(), keys = im.getGeoKeys() || {};
  let bb; try { bb = im.getBoundingBox(); } catch (e) { bb = null; } if (!bb) throw new Error('this TIFF carries no georeferencing; save it as JPG with a world file, or import it and type its width');
  const epsg = keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey || 0; let conv, crs;
  if (keys.GeographicTypeGeoKey && !keys.ProjectedCSTypeGeoKey || (Math.abs(bb[0]) <= 180 && Math.abs(bb[3]) <= 90)) { conv = (x, y) => [y, x]; crs = 'degrees' + (epsg ? ' (EPSG ' + epsg + ')' : ''); }
  else if (epsg >= 32601 && epsg <= 32660) { conv = (x, y) => utmToLatLon(x, y, epsg - 32600); crs = 'UTM zone ' + (epsg - 32600) + ' north'; }
  else if (epsg === 3857 || epsg === 900913) { conv = mercToLatLon; crs = 'web mercator'; }
  else if (epsg === 2039 || (!(epsg >= 32601 && epsg <= 32760) && bb[1] > 300000 && bb[3] < 900000 && bb[0] > 90000 && bb[2] < 320000)) { conv = itmToLatLon; crs = 'ITM, the Israeli grid'; }
  else if (epsg >= 32701 && epsg <= 32760) throw new Error('a southern UTM zone is not supported');
  else { const zone = Number(prompt('The GeoTIFF is in meters but does not name a known system' + (epsg ? ' (EPSG ' + epsg + ')' : '') + '. If it is UTM north, which zone? (ZBK on the Kherlen: 49)', '49')); if (!zone) throw new Error('the coordinate system is not known'); conv = (x, y) => utmToLatLon(x, y, zone); crs = 'UTM zone ' + zone + ' north (typed)'; }
  const k = Math.min(1, 4096 / Math.max(W, H)), tw = Math.max(1, Math.round(W * k)), th = Math.max(1, Math.round(H * k)), spp = im.getSamplesPerPixel(), bits = im.getBitsPerSample();
  const hasAlpha = spp === 4 && bits === 8; const samples = hasAlpha ? [0, 1, 2, 3] : spp >= 3 ? [0, 1, 2] : [0]; const data = await tiff.readRasters({ width: tw, height: th, samples, interleave: true, resampleMethod: 'bilinear' });
  let lo = 0, hi = 255; if (bits > 8 || data instanceof Float32Array || data instanceof Float64Array) { lo = Infinity; hi = -Infinity; for (let i = 0; i < data.length; i += 7) { const v = data[i]; if (v < lo) lo = v; if (v > hi) hi = v; } if (hi <= lo) hi = lo + 1; }
  const cv = document.createElement('canvas'); cv.width = tw; cv.height = th; const g = cv.getContext('2d'), id = g.createImageData(tw, th), n = samples.length, sc = 255 / (hi - lo);
  for (let i = 0, j = 0; i < tw * th; i++, j += 4) { const r = (data[i * n] - lo) * sc; id.data[j] = r; id.data[j + 1] = n >= 3 ? (data[i * n + 1] - lo) * sc : r; id.data[j + 2] = n >= 3 ? (data[i * n + 2] - lo) * sc : r; id.data[j + 3] = hasAlpha ? data[i * n + 3] : 255; } // the fourth band of a drone orthophoto is its mask: empty margins stay see-through
  g.putImageData(id, 0, 0); const wp = await warpToBounds(cv, tw, th, conv(bb[0], bb[3]), conv(bb[2], bb[3]), conv(bb[0], bb[1])); const blob = wp.blob, bounds = wp.bounds;
  return { blob, bounds, note: 'GeoTIFF, ' + crs + ', ' + W + ' x ' + H + ' pixels' + (k < 1 ? ' shown at ' + tw + ' x ' + th : '') };
}
async function orthoImport(files) {
  const tif = files.find((f) => /\.tiff?$/i.test(f.name) || f.type === 'image/tiff');
  if (tif) { try { const t = await tiffImport(tif); const o = { id: uuid(), name: tif.name, bounds: t.bounds, blob: t.blob, placed: 'by its own georeferencing (' + t.note + ')' }; const list = (await get('kv', 'orthos')) || []; list.push(o); await put('kv', list, 'orthos'); await orthoShow(o); PL.show.ortho = true; plTools(); plRender(); map.fitBounds(o.bounds); $('plMsg').textContent = 'GeoTIFF "' + tif.name + '" is on the map at its true place: ' + t.note + '. It stays on this device.'; }
    catch (e) { $('plMsg').textContent = 'The GeoTIFF was not imported: ' + e.message + '.'; } return; }
  const img = files.find((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name)); const wf = files.find((f) => /\.(jgw|pgw|wld|jpgw|pngw|tfw)$/i.test(f.name));
  if (!img) return alert('Choose a GeoTIFF, or a picture (JPG or PNG) together with its world file.');
  const small = await reduce(img, 4096); const bmp0 = await createImageBitmap(img); const W = bmp0.width, H = bmp0.height; bmp0.close(); const bmp = await createImageBitmap(small); let tl, tr, bl;
  if (wf) { const v = (await wf.text()).trim().split(/\s+/).map(Number); if (v.length < 6 || v.some(isNaN)) return alert('The world file could not be read.');
    const [A, D, B, E, C, F] = v; const at = (col, row) => [A * col + B * row + C - (A + B) / 2, D * col + E * row + F - (D + E) / 2]; let conv;
    if (Math.abs(C) <= 180 && Math.abs(F) <= 90) conv = (p) => [p[1], p[0]];
    else if (F > 300000 && F < 900000 && C > 90000 && C < 320000) conv = (p) => itmToLatLon(p[0], p[1]); // the Israeli grid (ITM): its numbers cannot be UTM north of 9 degrees
    else { const zone = Number(prompt('The world file is in meters (UTM). Which UTM zone? (ZBK on the Kherlen: 49)', '49')) || 49; conv = (p) => utmToLatLon(p[0], p[1], zone); }
    tl = conv(at(0, 0)); tr = conv(at(W, 0)); bl = conv(at(0, H)); }
  else { const wm = Number(prompt('No world file was chosen with the picture, so it is laid at the middle of the map.\nHow many meters wide is the ground it shows?', '50')) || 50; const c = map.getCenter(), hm = wm * H / W, dLat = hm / 2 / 111200, dLon = wm / 2 / (111320 * Math.cos(c.lat * Math.PI / 180)); tl = [c.lat + dLat, c.lng - dLon]; tr = [c.lat + dLat, c.lng + dLon]; bl = [c.lat - dLat, c.lng - dLon]; }
  const wp = await warpToBounds(bmp, bmp.width, bmp.height, tl, tr, bl); const bounds = wp.bounds; const o = { id: uuid(), name: img.name, bounds, blob: wp.blob, placed: wf ? 'world file' : 'by hand' };
  const list = (await get('kv', 'orthos')) || []; list.push(o); await put('kv', list, 'orthos'); await orthoShow(o); PL.show.ortho = true; plTools(); plRender(); map.fitBounds(bounds);
  $('plMsg').textContent = 'Picture "' + img.name + '" is on the map (' + o.placed + '). It stays on this device.';
}
// ---------- the team's orthophoto folder (trial 20): one device publishes an orthophoto in its app-ready form, every
// other device looks in the folder, by the user's press, and takes what it needs. The standard orthophotos of the
// site and each afternoon's drone orthophoto travel this way. ----------
const CAN_PUBLISH = ['Admin', 'PI', 'Team leader', 'Area manager'];
async function orthoCloudGet(row) {
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 180000);
  try { const r = await fetch(API + '?op=ortho_get&id=' + row.id, { signal: ac.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); const blob = await r.blob(); if ((await sha256(blob)) !== row.sha256) throw new Error('the file arrived damaged');
    const o = { id: row.id, name: row.name, bounds: row.bounds, blob, placed: 'from the team folder' + (row.flown ? ', flown ' + row.flown : ''), cloud: true, site: row.site, site_group: row.site_group, flown: row.flown, standard: row.standard };
    const list = ((await get('kv', 'orthos')) || []).filter((x) => x.id !== o.id); list.push(o); await put('kv', list, 'orthos'); const old = PL.orthos.find((x) => x.id === o.id); if (old) { map.removeLayer(old.overlay); PL.orthos = PL.orthos.filter((x) => x !== old); } await orthoShow(o); return o; }
  catch (e) { throw new Error(e.name === 'AbortError' || e.message === 'Failed to fetch' ? 'the connection is too weak or gone' : e.message); } finally { clearTimeout(timer); }
}
async function orthoCloudShow(rows) {
  const box = $('orthoCloud'); box.innerHTML = rows.length ? '' : '<div class="sm">The team folder is empty.</div>';
  // Grouped by site, the site where the device stands first (0.33): one folder serves every site of the project.
  const here = siteAt(S.pos), grp = (r) => r.site_group || 'Other'; let last = null;
  for (const r of [...rows].sort((a, b) => (grp(b) === (here && here.name)) - (grp(a) === (here && here.name)) || grp(a).localeCompare(grp(b)))) { if (grp(r) !== last) { last = grp(r); box.insertAdjacentHTML('beforeend', '<div class="sgrp"><b>' + esc(last) + '</b>' + (here && here.name === last ? ' <span class="sm">(you are here)</span>' : '') + '</div>'); }
    const have = PL.orthos.some((x) => x.id === r.id); const li = document.createElement('div'); li.className = 'li';
    li.innerHTML = '<span><b>' + r.name + '</b>' + (r.standard ? ' · <span class="ok">standard</span>' : '') + '<br><span class="sm">' + [r.site, r.flown ? 'flown ' + r.flown : '', mb(r.bytes), r.person ? 'by ' + r.person : '', r.note].filter(Boolean).join(' · ') + '</span></span>';
    const c = document.createElement('span'); c.className = 'chip' + (have ? ' on' : ''); c.textContent = have ? '✓ on this device' : 'Get'; c.onclick = async () => { if (have) { const o = PL.orthos.find((x) => x.id === r.id); PL.show.ortho = true; plTools(); plRender(); return map.fitBounds(o.bounds); }
      $('orthoMsg').textContent = 'Getting "' + r.name + '" (' + mb(r.bytes) + ')…'; try { const o = await orthoCloudGet(r); PL.show.ortho = true; plTools(); plRender(); map.fitBounds(o.bounds); $('orthoMsg').textContent = '"' + r.name + '" is on the map and stays on this device.'; } catch (e) { $('orthoMsg').textContent = 'Not taken: ' + e.message + '.'; } orthoCloudShow(rows); };
    li.appendChild(c); box.appendChild(li); }
}
async function orthoLook(getStandard) {
  $('orthoMsg').textContent = 'Looking in the team folder…'; let rows;
  try { rows = (await api('ortho_list')).orthos; } catch (e) { $('orthoMsg').textContent = 'The team folder could not be reached: ' + e.message + '.'; return; }
  const here = siteAt(S.pos); // the standard orthophotos of the site where the device stands; of every site while the place is not known
  let n = 0; if (getStandard) for (const r of rows.filter((x) => x.standard && (!here || !x.site_group || x.site_group === here.name) && !PL.orthos.some((o) => o.id === x.id))) { try { await orthoCloudGet(r); n++; } catch (e) { break; } }
  if (n) { PL.show.ortho = true; plTools(); plRender(); }
  $('orthoMsg').textContent = rows.length + ' orthophoto(s) in the team folder' + (n ? '; ' + n + ' standard one(s)' + (here ? ' of ' + here.name : '') + ' taken to this device' : '') + '. Touch "Get" to take one.'; orthoCloudShow(rows);
}
async function orthoPublish(o) {
  if (!CAN_PUBLISH.includes(S.role)) return alert('Publishing an orthophoto to the team is for the Admin, the Team leader and Area managers.');
  const sg = prompt('Publish "' + o.name + '" to the team folder.\nOf which site? (' + sitesList().join(', ') + ')', o.site_group || (siteAt({ lat: (o.bounds[0][0] + o.bounds[1][0]) / 2, lon: (o.bounds[0][1] + o.bounds[1][1]) / 2 }) || {}).name || ''); if (sg === null) return;
  const site = prompt('Which place or area of the site does it show? (for example: Zuun, Area A)', o.site || ''); if (site === null) return;
  const flown = prompt('On which day was it flown? (year-month-day)', o.flown || today()); if (flown === null) return; const note = prompt('A note for the team (may stay empty)', '') || '';
  $('orthoMsg').textContent = 'Publishing "' + o.name + '" (' + mb(o.blob.size) + '). Keep the app open…';
  try { const meta = { name: o.name, site, site_group: sg.trim(), flown, note, bounds: o.bounds, mime: o.blob.type || 'image/webp', person: S.name }; const u = new URL(API); u.searchParams.set('op', 'ortho_put'); u.searchParams.set('device', S.device); u.searchParams.set('id', o.id); u.searchParams.set('sha', await sha256(o.blob)); u.searchParams.set('meta', JSON.stringify(meta));
    const r = await fetch(u, { method: 'POST', headers: { 'content-type': meta.mime }, body: o.blob }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    o.cloud = true; o.site = site; o.flown = flown; const list = (await get('kv', 'orthos')) || []; const st = list.find((x) => x.id === o.id); if (st) { st.cloud = true; st.site = site; st.flown = flown; await put('kv', list, 'orthos'); }
    $('orthoMsg').textContent = '"' + o.name + '" is published. The other devices find it with "Look in the team folder".'; orthoList(); }
  catch (e) { $('orthoMsg').textContent = 'Not published: ' + (e.message === 'Failed to fetch' ? 'no connection' : e.message) + '. Press Publish again when there is internet.'; }
}
async function orthoList() { const box = $('orthoList'); box.innerHTML = PL.orthos.length ? '' : '<div class="sm">No orthophoto on this device yet. With internet, press "Look in the team folder"; or import a GeoTIFF above the map.</div>';
  for (const o of PL.orthos) { const li = document.createElement('div'); li.className = 'li'; li.innerHTML = '<span><b>' + o.name + '</b><br><span class="sm">placed ' + o.placed + ' · ' + mb(o.blob.size) + '</span></span>'; const a = document.createElement('span');
    for (const [t, fn] of [[LY.ortho[o.id] ? '☐ hidden' : '☑ shown', () => { if (LY.ortho[o.id]) delete LY.ortho[o.id]; else { LY.ortho[o.id] = 1; } lsKeep('pda:orthoOff', LY.ortho); plRender(); orthoList(); }], ['Jump to', () => { map.fitBounds(o.bounds); $('mapWrap').scrollIntoView({ block: 'nearest' }); }], ...(o.cloud ? [] : [['Publish to the team', () => orthoPublish(o)]]), ['Remove', async () => { if (!confirm('Remove "' + o.name + '" from this device?')) return; map.removeLayer(o.overlay); PL.orthos = PL.orthos.filter((x) => x !== o); await put('kv', ((await get('kv', 'orthos')) || []).filter((x) => x.id !== o.id), 'orthos'); orthoList(); }]]) { const c = document.createElement('span'); c.className = 'chip'; c.textContent = t; c.onclick = fn; a.appendChild(c); } li.appendChild(a); box.appendChild(li); } }
async function orthoShow(o) { o.bmp = await createImageBitmap(o.blob); o.overlay = L.imageOverlay(URL.createObjectURL(o.blob), o.bounds, { pane: 'portho', interactive: false }); PL.orthos.push(o); orthoList(); }
// A picture of the present map view with the drawing over it (the tiles of the test layers are left out).
async function plPicture() {
  const sz = map.getSize(), k = 2, c = document.createElement('canvas'); c.width = sz.x * k; c.height = (sz.y + 60) * k; const g = c.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, sz.x, sz.y + 60); g.translate(0, 60);
  if (PL.show.ortho) for (const o of PL.orthos.filter((x) => !LY.ortho[x.id])) { const p = cpt(o.bounds[1][0] > o.bounds[0][0] ? [o.bounds[1][0], o.bounds[0][1]] : o.bounds[0]), q = cpt([o.bounds[0][0], o.bounds[1][1]]); g.globalAlpha = $('orthoOp').value / 100; g.drawImage(o.bmp, p.x, p.y, q.x - p.x, q.y - p.y); g.globalAlpha = 1; }
  g.lineJoin = g.lineCap = 'round'; const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const s = cpt(p); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); }); if (close) g.closePath(); };
  for (const it of PL.items) { if (!plOn(it)) continue;
    if (it.t === 's') { g.strokeStyle = it.color; g.lineWidth = it.fill ? 14 : 2.5; g.globalAlpha = it.fill ? 0.5 : 1; path(it.pts); g.stroke(); g.globalAlpha = 1; }
    else if (it.t === 'p') { const col = PL_COL[(it.code || '')[0]] || '#56677a'; path(it.pts, true); g.fillStyle = col + '22'; g.fill(); g.strokeStyle = col; g.lineWidth = 2; g.stroke(); const s = cpt(centroid(it.pts)); g.fillStyle = col; g.font = 'bold 14px Arial'; g.textAlign = 'center'; g.fillText(it.code || '?', s.x, s.y); g.font = '12px Arial'; g.fillText(geoMeasure(it.pts, true).area_m2.toFixed(1) + ' m²', s.x, s.y + 15); g.textAlign = 'left'; }
    else { const s = cpt(it.at); g.font = 'bold 14px Arial'; g.fillStyle = it.t === 'v' ? '#000' : PL_COL[it.text[0]] || '#1c2733'; g.fillText((it.t === 'v' ? '▪ ' : '') + it.text, s.x, s.y + 12); } }
  g.translate(0, -60); g.fillStyle = '#fff'; g.fillRect(0, 0, sz.x, 60); g.strokeStyle = '#1c2733'; g.strokeRect(0.5, 0.5, sz.x - 1, 60); g.fillStyle = '#1c2733'; plHeaderText().forEach((l, i) => { g.font = (i ? '' : 'bold ') + '13px Arial'; g.fillText(l + (i ? '' : '   N ↑'), 8, 17 + i * 18); });
  const mpp = 40075016.686 * Math.cos(map.getCenter().lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8), bar = [0.5, 1, 5, 10, 50, 100, 500].find((b) => b / mpp > 60) || 1000; g.fillRect(10, sz.y + 44, bar / mpp, 4); g.font = '12px Arial'; g.fillText(bar + ' m', 10, sz.y + 40);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
}
// The drawing as a record: one per area and day, updated at each save; a snippet adds a picture of the present view.
async function plRecord(snippet) {
  const blob = await plPicture(); const idKey = 'planrec_' + PL.key; const id = (await get('kv', idKey)) || uuid(); await put('kv', id, idKey);
  const old = await get('records', id); const prev = old ? JSON.parse(old.payload) : null; let photos = prev ? prev.photos : [];
  const { row } = await addPhoto(blob, 'sketch', id);
  if (snippet) photos = [...photos, row.id]; else { if (photos[0]) await tx('photos', 'readwrite', (o) => o.delete(photos[0])); photos = [row.id, ...photos.slice(1)]; }
  const ans = { area: PL.area, date: plDay(), labels: PL.items.filter((i) => i.t === 'l').map((i) => i.text), shapes: PL.items.filter((i) => i.t === 'p').map((i) => i.code || '?'), levels: PL.items.filter((i) => i.t === 'v').length, strokes: PL.items.filter((i) => i.t === 's').length };
  await storeRecord({ id, form: 'plan', form_version: 3, answers: ans, photos, geometry: null, auto: prev ? prev.auto : autoFields(), drawing: PL.items, edited_at: prev ? new Date().toISOString() : undefined }, FORMS.plan.title(ans));
  $('plMsg').textContent = snippet ? 'A picture of this view was added to the plan record (' + (photos.length - 1) + ' snippet(s)).' : 'Daily top plan saved as a record. The drawing stays open and can be continued.';
}
function plTools() {
  document.querySelectorAll('[data-ptool]').forEach((b) => { b.style.background = b.dataset.ptool === PL.tool ? '#cfe0ec' : '#fff'; });
  document.querySelectorAll('[data-pcol]').forEach((b) => { b.style.outline = b.dataset.pcol === PL.color ? '3px solid #27455c' : 'none'; });
  document.querySelectorAll('[data-layer]').forEach((s) => s.classList.toggle('on', !!PL.show[s.dataset.layer]));
  $('plRedo').disabled = !PL.redo.length; $('plToday').style.display = plPast() ? '' : 'none';
  plDrag(); $('plClose').style.display = PL.tool === 'poly' ? '' : 'none'; $('map').style.cursor = PL.tool === 'move' ? '' : 'crosshair';
}

// ---------- GIS file (trial 17): every shape drawn on the map or walked is kept in real coordinates (latitude and
// longitude, WGS84), so a shape drawn over a georeferenced orthophoto is georeferenced itself. This writes them as
// GeoJSON, which QGIS and ArcGIS open directly. ----------
async function gisCollect() {
  const feats = []; for (const r of await parsedRecs()) { const g = r.geometry; if (!g || !g.points || g.on_plan) continue; const ll = g.points.map((p) => [Number(p[1].toFixed(7)), Number(p[0].toFixed(7))]);
    const geometry = g.type === 'point' ? { type: 'Point', coordinates: ll[0] } : g.type === 'line' ? { type: 'LineString', coordinates: ll } : { type: 'Polygon', coordinates: [[...ll, ll[0]]] };
    feats.push({ type: 'Feature', geometry, properties: { number: r.answers.code || '', form: formOf(r.form).name, title: formOf(r.form).title(r.answers, r), area_code: r.answers.area || '', area_m2: g.area_m2 ? Number(g.area_m2.toFixed(2)) : null, length_m: g.length_m ? Number(g.length_m.toFixed(2)) : null, made: g.drawn ? 'drawn on the map' : 'walked with GPS', gps_accuracy_m: g.acc_m || null, person: r.auto.person, time_utc: r.auto.time_utc, record_id: r.id } }); }
  for (const it of PL.items.filter((i) => i.t === 'v')) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [Number(it.at[1].toFixed(7)), Number(it.at[0].toFixed(7))] }, properties: { form: 'Elevation', id: it.id || '', date: it.date || '', elevation: it.elev != null ? it.elev : Number(it.text), associated_with: it.parent || '', area_code: PL.area } });
  return { type: 'FeatureCollection', name: CFG.project + '_shapes', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } }, features: feats };
}
async function gisDownload() { const fc = await gisCollect(); if (!fc.features.length) return alert('No record has a shape, line or point yet.'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(fc, null, 1)], { type: 'application/geo+json' })); a.download = CFG.project + '_shapes_' + today() + '.geojson'; a.click(); $('plMsg').textContent = fc.features.length + ' shapes saved as a GIS file (GeoJSON, WGS84). It opens in QGIS and ArcGIS.'; }
// ---------- Harris matrix (trial 16): drawn from the stratigraphic relations written on loci and features.
// Later units stand above earlier ones. "Is the same as" joins units into one box; "is contemporary with" and
// "bonds with" put them on one level; a circle of relations is a contradiction and is named, never repaired silently;
// a relation that already follows from others is left out of the drawing. ----------
const MX_LATER = ['is above', 'cuts', 'fills', 'abuts', 'seals'], MX_EARLIER = ['is below', 'is cut by', 'is filled by', 'is abutted by', 'is sealed by'], MX_LEVEL = ['is contemporary with', 'bonds with'];
function matrixBuild(recs, area) {
  const info = new Map(); for (const r of strat(recs, area)) info.set(r.answers.code, { code: r.answers.code, id: r.id, what: typeText(r.answers), phase: r.answers.phase || '', q: !!r.answers.uncertain });
  const rels = []; for (const r of strat(recs, area)) for (const x of r.answers.relations || []) { if (!info.has(x.to)) info.set(x.to, { code: x.to, ghost: true, what: 'not on this tablet', phase: '' }); rels.push({ a: r.answers.code, rel: x.rel, b: x.to }); }
  const par = new Map([...info.keys()].map((k) => [k, k])); const find = (k) => { while (par.get(k) !== k) k = par.get(k); return k; };
  for (const x of rels) if (x.rel === 'is the same as') par.set(find(x.a), find(x.b));
  const adj = new Map(), why = new Map(), level = [], cycles = []; for (const k of info.keys()) if (find(k) === k) adj.set(k, new Set());
  for (const x of rels) { const a = find(x.a), b = find(x.b), say = x.a + ' ' + x.rel + ' ' + x.b;
    if (MX_LEVEL.includes(x.rel)) { if (a !== b) level.push([a, b, say]); continue; } if (x.rel === 'is the same as') continue;
    const [u, v] = MX_LATER.includes(x.rel) ? [a, b] : [b, a]; if (u === v) { cycles.push([say + ', although the two were recorded as the same']); continue; }
    adj.get(u).add(v); const key = u + '>' + v; if (!why.has(key)) why.set(key, say); }
  // contradictions: a circle in the "later than" relations; each circle found is cut at its last relation and reported
  const color = new Map(); const path = [];
  const dfs = (u) => { color.set(u, 1); path.push(u); for (const v of [...adj.get(u)]) { if (color.get(v) === 1) { const loop = path.slice(path.indexOf(v)).concat(v); cycles.push(loop.slice(0, -1).map((n, i) => why.get(n + '>' + loop[i + 1]))); adj.get(u).delete(v); } else if (!color.get(v)) dfs(v); } path.pop(); color.set(u, 2); };
  for (const k of adj.keys()) if (!color.get(k)) dfs(k);
  for (const [a, b, say] of level) { const reach = (s, t, seen = new Set()) => s === t || [...adj.get(s)].some((n) => !seen.has(n) && (seen.add(n), reach(n, t, seen))); if (reach(a, b) || reach(b, a)) cycles.push([say + ', although one is recorded as later than the other']); }
  // levels: the longest way down from the top; contemporary units are brought to the same level
  const indeg = new Map([...adj.keys()].map((k) => [k, 0])); for (const s of adj.values()) for (const v of s) indeg.set(v, indeg.get(v) + 1);
  const order = [], q = [...adj.keys()].filter((k) => !indeg.get(k)); while (q.length) { const u = q.shift(); order.push(u); for (const v of adj.get(u)) { indeg.set(v, indeg.get(v) - 1); if (!indeg.get(v)) q.push(v); } }
  const rank = new Map([...adj.keys()].map((k) => [k, 0]));
  for (let pass = 0; pass < 25; pass++) { let moved = false; for (const u of order) for (const v of adj.get(u)) if (rank.get(v) < rank.get(u) + 1) { rank.set(v, rank.get(u) + 1); moved = true; }
    for (const [a, b] of level) { const m = Math.max(rank.get(a), rank.get(b)); if (rank.get(a) !== m || rank.get(b) !== m) { rank.set(a, m); rank.set(b, m); moved = true; } } if (!moved) break; }
  // relations that already follow from others are not drawn
  const edges = []; let redundant = 0; for (const [u, s] of adj) for (const v of s) { const other = (n, seen = new Set()) => n === v || [...adj.get(n)].some((m) => !seen.has(m) && (seen.add(m), other(m, seen))); if ([...s].some((n) => n !== v && other(n))) redundant++; else edges.push([u, v]); }
  const members = new Map(); for (const k of info.keys()) { const r = find(k); if (!members.has(r)) members.set(r, []); members.get(r).push(k); }
  const linked = new Set(); for (const [u, v] of edges) { linked.add(u); linked.add(v); } for (const [a, b] of level) { linked.add(a); linked.add(b); }
  const floating = [...adj.keys()].filter((k) => !linked.has(k) && members.get(k).length === 1).sort();
  return { info, members, rank, edges, level, cycles, redundant, floating, nodes: [...adj.keys()].filter((k) => !floating.includes(k)) };
}
function matrixSvg(m, area) {
  const BW = 156, BH = 50, GX = 22, GY = 46, rows = []; for (const n of m.nodes) { const r = m.rank.get(n); (rows[r] = rows[r] || []).push(n); }
  for (let i = 0; i < rows.length; i++) rows[i] = (rows[i] || []).sort();
  const pos = new Map(); const place = () => { const maxN = Math.max(1, ...rows.map((r) => r.length)); rows.forEach((r, i) => r.forEach((n, j) => pos.set(n, [GX + (maxN - r.length) * (BW + GX) / 2 + j * (BW + GX), 40 + i * (BH + GY)]))); return maxN; };
  let maxN = place(); for (let sweep = 0; sweep < 3; sweep++) { for (let i = 1; i < rows.length; i++) { const bary = (n) => { const ps = m.edges.filter((e) => e[1] === n).map((e) => pos.get(e[0])[0]); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : pos.get(n)[0]; }; rows[i].sort((a, b) => bary(a) - bary(b)); } maxN = place(); }
  const W = maxN * (BW + GX) + GX, H = 40 + rows.length * (BH + GY); const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let s = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" font-family="Arial, Helvetica, sans-serif"><rect width="' + W + '" height="' + H + '" fill="#fff"/><text x="' + GX + '" y="22" font-size="15" font-weight="bold" fill="#1c2733">ZBK · Harris matrix · Area ' + esc(area) + ' · ' + today() + '</text>';
  for (const [u, v] of m.edges) { const [x1, y1] = pos.get(u), [x2, y2] = pos.get(v); const my = y2 - GY / 2; s += '<path d="M' + (x1 + BW / 2) + ',' + (y1 + BH) + ' V' + my + ' H' + (x2 + BW / 2) + ' V' + y2 + '" fill="none" stroke="#3c4d5c" stroke-width="1.8"/>'; }
  for (const [a, b] of m.level) { const [x1, y1] = pos.get(a), [x2] = pos.get(b); const l = Math.min(x1, x2) + BW, r = Math.max(x1, x2); s += '<path d="M' + l + ',' + (y1 + BH / 2 - 3) + ' H' + r + ' M' + l + ',' + (y1 + BH / 2 + 3) + ' H' + r + '" stroke="#1e7a3c" stroke-width="1.6"/>'; }
  for (const n of m.nodes) { const [x, y] = pos.get(n), mem = m.members.get(n), i0 = m.info.get(mem[0]); const col = i0.ghost ? '#8796a5' : PL_COL[mem[0][0]] || '#3c4d5c';
    s += '<g class="mxb" data-id="' + (i0.id || '') + '" style="cursor:pointer"><rect x="' + x + '" y="' + y + '" width="' + BW + '" height="' + BH + '" rx="6" fill="#fff" stroke="' + col + '" stroke-width="2"' + (i0.ghost ? ' stroke-dasharray="5 4"' : '') + '/><text x="' + (x + BW / 2) + '" y="' + (y + 19) + '" text-anchor="middle" font-size="' + (mem.length > 1 ? 11 : 14) + '" font-weight="bold" fill="' + col + '">' + esc(mem.join(' = ')) + '</text><text x="' + (x + BW / 2) + '" y="' + (y + 35) + '" text-anchor="middle" font-size="11" fill="#1c2733">' + esc((i0.what + (i0.q ? ' (?)' : '')).slice(0, 26)) + '</text>' + (i0.phase ? '<text x="' + (x + BW / 2) + '" y="' + (y + 46) + '" text-anchor="middle" font-size="9" fill="#56677a">phase ' + esc(i0.phase.slice(0, 20)) + '</text>' : '') + '</g>'; }
  return s + '</svg>';
}
let mxArea = null, mxSvg = '';
async function matrixShow() {
  const recs = await parsedRecs(); const areas = [...new Set(strat(recs).map((r) => r.answers.area))].sort(); if (!mxArea || !areas.includes(mxArea)) mxArea = areas.includes(PL.area) ? PL.area : areas[0] || null;
  const bar = $('mxAreas'); bar.innerHTML = ''; for (const a of areas) { const c = document.createElement('span'); c.className = 'chip' + (a === mxArea ? ' on' : ''); c.textContent = 'Area ' + a; c.onclick = () => { mxArea = a; matrixShow(); }; bar.appendChild(c); }
  if (!mxArea) { $('mxBox').innerHTML = ''; $('mxMsg').innerHTML = 'No locus or feature is recorded yet.'; $('mxFloat').textContent = ''; mxSvg = ''; return; }
  const m = matrixBuild(recs, mxArea); mxSvg = m.nodes.length ? matrixSvg(m, mxArea) : ''; $('mxBox').innerHTML = mxSvg || '<div class="sm">No stratigraphic relations are written in this area yet. Open a locus or a feature and add them under "Stratigraphic relations".</div>';
  $('mxBox').querySelectorAll('.mxb').forEach((g) => { if (g.dataset.id) g.onclick = () => editRecord(g.dataset.id); });
  $('mxMsg').innerHTML = (m.cycles.length ? '<div class="warn">Contradictions (' + m.cycles.length + '): look at these in the trench.</div>' + m.cycles.map((c) => '<div class="li warn"><span>' + c.join(' · ') + (c.length > 1 ? ' · which closes a circle' : '') + '</span></div>').join('') : '<span class="ok">No contradictions.</span>')
    + '<div class="sm">' + m.nodes.length + ' boxes, ' + m.edges.length + ' relations drawn' + (m.redundant ? ', ' + m.redundant + ' left out because they follow from others' : '') + '. Later is above, earlier below. A double green line joins contemporary units; "=" joins units recorded as the same. Touch a box to open its record.</div>';
  $('mxFloat').textContent = m.floating.length ? 'Without any relation yet (' + m.floating.length + '): ' + m.floating.join(', ') : '';
}
function matrixDownload(png) {
  if (!mxSvg) return alert('There is no matrix to save yet.'); const name = CFG.project + '_Harris_matrix_Area_' + mxArea + '_' + today(); const save = (blob, ext) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name + ext; a.click(); };
  const svgBlob = new Blob([mxSvg], { type: 'image/svg+xml' }); if (!png) return save(svgBlob, '.svg');
  const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width * 2; c.height = im.height * 2; const g = c.getContext('2d'); g.scale(2, 2); g.drawImage(im, 0, 0); c.toBlob((b) => save(b, '.png'), 'image/png'); }; im.src = URL.createObjectURL(svgBlob);
}
// Asked when a locus or feature is saved: do its relations close a circle with those already recorded?
function matrixCheck(recs, d) { if (!['locus', 'feature', 'unit'].includes(d.form) || !(d.answers.relations || []).length) return []; return matrixBuild([...recs.filter((r) => r.id !== d.id), { id: d.id, form: d.form, answers: d.answers }], d.answers.area).cycles; }

// ---------- map: two offline layers read from the device, a slider between them ----------
let map, meMarker, mapCentered = false, walkLine, recLayer, drawLayer, mmLayer; const layers = {};
const LAYER_NAMES = { a: 'Test layer A (warm)', b: 'Test layer B (cool)', none: 'White sheet (none)' };
function tileLayer(name) {
  const L_ = L.GridLayer.extend({ createTile(coords, done) {
    const d = document.createElement('div'); d.style.background = name === 'a' ? '#efe3cf' : '#d5e3ea'; d.style.outline = '1px solid #0002';
    const lab = document.createElement('span'); lab.className = 'tl'; lab.textContent = name.toUpperCase() + ' ' + coords.z + '/' + coords.x + '/' + coords.y; d.appendChild(lab);
    readFile('tiles_' + name, coords.z + '_' + coords.x + '_' + coords.y + '.jpg').then((f) => { if (f) { const u = URL.createObjectURL(f); d.style.backgroundImage = 'url(' + u + ')'; d.style.backgroundSize = 'cover'; setTimeout(() => URL.revokeObjectURL(u), 20000); } else lab.textContent += ' (not on device)'; done(null, d); });
    return d; } });
  return new L_({ maxZoom: 24, maxNativeZoom: 18, minZoom: 12 });
}
async function showMap() {
  if (!map) {
    map = L.map('map', { zoomControl: true, attributionControl: false, preferCanvas: true, maxZoom: 24, doubleClickZoom: false }).setView(S.pos ? [S.pos.lat, S.pos.lon] : [47.9, 106.9], 16); mapCentered = !!S.pos;
    layers.a = tileLayer('a'); layers.b = tileLayer('b');
    for (const id of ['baseSel', 'overSel']) $(id).innerHTML = Object.keys(LAYER_NAMES).map((k) => '<option value="' + k + '">' + LAYER_NAMES[k] + '</option>').join('');
    $('baseSel').value = 'a'; $('overSel').value = 'b'; $('baseSel').onchange = $('overSel').onchange = applyLayers; $('op').oninput = applyLayers;
    meMarker = L.circleMarker(S.pos ? [S.pos.lat, S.pos.lon] : [47.9, 106.9], { radius: 8, color: '#fff', weight: 2, fillColor: '#1e63d6', fillOpacity: 1 }).addTo(map);
    recLayer = L.layerGroup().addTo(map); drawLayer = L.layerGroup().addTo(map); for (const k of PL_ORDER_STD) map.createPane('p' + k); plOrderApply(); plDrag(); applyLayers();
    spotLayer = L.layerGroup().addTo(map); map.on('click', spotAtClick); map.on('zoomend', spotsRender); spotsList();
    // A metric grid in place of millimetric paper: lines every 10 m, 1 m or 10 cm by the zoom, heavier at every tenth.
    const lat0 = map.getCenter().lat; const MM = L.GridLayer.extend({ createTile(coords) { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); const b = this._tileCoordsToBounds(coords);
      const step = coords.z >= 23 ? 0.1 : coords.z >= 20 ? 1 : 10, dLat = step / 110540, dLon = step / (111320 * Math.cos(lat0 * Math.PI / 180));
      for (let i = Math.ceil(b.getWest() / dLon); i * dLon <= b.getEast(); i++) { const x = (i * dLon - b.getWest()) / (b.getEast() - b.getWest()) * 256; g.strokeStyle = i % 10 ? '#eebfae' : '#d07a5c'; g.lineWidth = i % 10 ? 0.6 : 1.2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke(); }
      for (let i = Math.ceil(b.getSouth() / dLat); i * dLat <= b.getNorth(); i++) { const y = (b.getNorth() - i * dLat) / (b.getNorth() - b.getSouth()) * 256; g.strokeStyle = i % 10 ? '#eebfae' : '#d07a5c'; g.lineWidth = i % 10 ? 0.6 : 1.2; g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
      return c; } }); mmLayer = new MM({ minZoom: 17, maxZoom: 24, pane: 'pmm' });
    for (const o of (await get('kv', 'orthos')) || []) await orthoShow(o);
    await plLoad();
  }
  setTimeout(() => map.invalidateSize(), 50);
  PL.recs = await parsedRecs(); PL.codeForm = {}; for (const r of PL.recs) if (r.answers.code) PL.codeForm[r.answers.code] = r.form; recsRender(); plRender();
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
    let wx = null, wxErr = ''; try { msg.textContent = 'Sending the weather records…'; wx = await wxSend(hr, hp); } catch (e) { wxErr = e.message; }
    msg.textContent = 'Checking every item against the cloud…';
    have = await api('have', {}, { device: S.device });
    const cr = new Map(have.records.map((r) => [r.id, r.sha256])), cp = new Map(have.photos.map((p) => [p.id, p.sha256]));
    let lostR = 0, lostP = 0;
    for (const r of recs) { const ok = cr.get(r.id) === r.sha; if (!ok) lostR++; if (r.synced !== ok) { r.synced = ok; await put('records', r); } }
    for (const p of phos) { const ok = cp.get(p.id) === p.sha_small; if (!ok) lostP++; if (p.synced !== ok) { p.synced = ok; await put('photos', p); } }
    let wxLost = 0; if (wx) { wxLost = wx.recs.filter((r) => cr.get(r.id) !== r.sha).length + wx.photos.filter((p) => cp.get(p.id) !== p.sha).length; }
    try { await wxLimitsSync(); } catch (e) { /* the limits are taken at the next sync */ }
    const secs = Math.round((Date.now() - t0) / 1000);
    try { await ftSync(); } catch (e) { /* the table of feature types is taken at the next sync */ }
    try { await locSync(); } catch (e) { /* the table of locations is taken at the next sync */ }
    try { if (map) await orthoLook(true); } catch (e) { /* the folder can be looked into at the next sync */ }
    const res = { at: new Date().toISOString(), records: recs.length, photos: phos.length, sent_records: todoR.length, sent_photos: todoP.length, sent_bytes: sentBytes, seconds: secs, missing_records: lostR, missing_photos: lostP };
    await put('kv', res, 'last_sync');
    msg.innerHTML = lostR + lostP === 0 ? '<span class="ok">UPLOAD COMPLETE. Nothing lost.</span> All ' + recs.length + ' records and ' + phos.length + ' reduced photos are in the cloud, each checked by its checksum. Sent now: ' + todoR.length + ' records, ' + todoP.length + ' photos (' + mb(sentBytes) + ') in ' + secs + ' s.'
      : '<span class="warn">Not complete:</span> ' + lostR + ' records and ' + lostP + ' photos are not confirmed. Press Sync now again.';
    if (wx && (wx.recs.length || wx.photos.length)) msg.innerHTML += '<br>Weather: ' + wx.recs.length + ' records (season days and sky observations) and ' + wx.photos.length + ' sky photos on this device; ' + (wxLost ? '<span class="warn">' + wxLost + ' not confirmed, press Sync now again.</span>' : 'all in the cloud (sent now: ' + wx.sentR + ' records, ' + wx.sentP + ' photos).');
    if (wxErr) msg.innerHTML += '<br><span class="warn">Weather records stopped: ' + wxErr + '.</span> Press Sync now again.';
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
    await reg.backgroundFetch.fetch(id, reqs, { title: 'PDA: uploading ' + reqs.length + ' photos', icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }], downloadTotal: 0 });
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
  $('updApp').onclick = updateApp; $('updMsg').textContent = 'This device has version ' + APP_VERSION + '.';
  S.device = await get('kv', 'device'); if (!S.device) { S.device = uuid(); await put('kv', S.device, 'device'); }
  await ftLoad(); if (!SPOTS.length && navigator.onLine) ftSync().catch(() => { /* the known locations come at the next Sync */ });
  S.user = fitUser(await get('kv', 'user') || null); S.name = S.user ? S.user.name : ''; S.role = S.user ? S.user.role : '';
  if (S.user && S.user.was) { await put('kv', S.user, 'user'); setTimeout(() => alert('The role ' + S.user.was + ' now comes from the team list. You are signed in as Team member. To get your role back, touch your name at the top and sign in with your email.'), 800); }
  if (!(await get('kv', 'battery_start'))) try { const b = await navigator.getBattery(); await put('kv', { level: Math.round(b.level * 100), at: new Date().toISOString() }, 'battery_start'); } catch (e) { /* not offered */ }
  plInit(); plTools();
  const ready = () => { $('who').textContent = S.name + ' · ' + S.role + ' ▾'; $('home2').style.display = 'block'; if (gpsWatch === null) startGps(); go('home'); };
  // Sign-in (trial 13): a person, a role and, if wanted, a PIN, kept on this device. The roles prepare the permissions
  // of the real system; in the trial nothing is refused, the Tools list only shows who each tool is meant for.
  const signIn = async (u) => { if (u.pin && prompt('PIN of ' + u.name) !== u.pin) return alert('The PIN is not right.'); u = fitUser(u); S.user = u; S.name = u.name; S.role = u.role; await put('kv', u, 'user'); await put('kv', u.name, 'name'); ready(); };
  signShow = async () => { const users = (await get('kv', 'users')) || []; const box = $('signUsers'); $('signNow').style.display = S.user ? '' : 'none'; $('signNow').innerHTML = S.user ? 'Signed in now: <b>' + esc(S.name) + ' · ' + esc(S.role) + '</b><br>To change the user, touch another person below, or sign in with another email, or as a tester.' : ''; box.innerHTML = users.length ? '<h4>' + (S.user ? 'Change user: people on this device' : 'People on this device') + '</h4>' : '';
    for (const u of users) { const b = document.createElement('button'); b.textContent = u.name + ' · ' + fitUser(u).role + (u.listed ? ' · team list' : '') + (u.area ? ' · Area ' + u.area : '') + (u.pin ? ' · PIN' : ''); b.onclick = () => signIn(u); box.appendChild(b); if (isFull() && u.name !== S.name) { const x = document.createElement('span'); x.className = 'chip'; x.textContent = 'remove ' + u.name; x.onclick = async () => { if (confirm('Remove ' + u.name + ' from this device? Records stay.')) { await put('kv', users.filter((y) => y.name !== u.name), 'users'); signShow(); } }; box.appendChild(x); } }
    const legacy = await get('kv', 'name'); if (legacy && !$('name').value) $('name').value = legacy;
    for (const [id, opts, key] of [['signRoles', DEV ? ROLES : ROLES.filter((r) => !LIST_ROLES.includes(r)), 'role'], ['signAreas', ['-', ...AREAS], 'area']]) { const c0 = $(id); c0.innerHTML = ''; for (const o of opts) { const c = document.createElement('span'); c.className = 'chip'; c.textContent = o; c.onclick = () => { signSel[key] = o; c0.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === c)); }; c0.appendChild(c); } } };
  const siSay = (t) => { $('siMsg').textContent = t; }; const siMail = () => $('siEmail').value.trim().toLowerCase();
  const siPost = async (op, body) => { const r = await fetch(API + '?op=' + op, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: S.device, ...body }) }); if (!r.ok) throw new Error('server ' + r.status); return r.json(); };
  $('siSend').onclick = async () => { const email = siMail(); if (!/^\S+@\S+\.\S+$/.test(email)) return siSay('Type your email address first.'); siSay('Asking for a code…');
    try { await siPost('signin_start', { email }); $('siStep2').style.display = 'block'; siSay('If this address is on the team list, a code is on its way to it by email. It can take a minute. The code is good for 15 minutes.'); } catch (e) { siSay('No connection to the server. Signing in with email needs internet.'); } };
  $('siGo').onclick = async () => { const email = siMail(); const code = $('siCode').value.replace(/\D/g, ''); if (code.length !== 6) return siSay('The code has 6 digits.'); siSay('Checking…');
    try { const r = await siPost('signin_check', { email, code }); if (!r.ok) return siSay('The code is not right, or it is too old, or the address is not on the team list. Ask for a new code, or sign in below as a tester.');
      const p = r.person; const u = { name: p.short_name || p.full_name, full_name: p.full_name, role: p.role, rights: p.rights, projects: p.projects, email, listed: true, area: '', pin: '', token: r.token || '' };
      const users = ((await get('kv', 'users')) || []).filter((x) => x.name !== u.name); users.push(u); await put('kv', users, 'users'); $('siCode').value = ''; $('siStep2').style.display = 'none'; siSay(''); await signIn(u);
    } catch (e) { siSay('No connection to the server. Signing in with email needs internet.'); } };
  $('saveName').onclick = async () => { const n = $('name').value.trim(); if (!n || !signSel.role) return alert('Give your name and choose your role.'); const u = { name: n, role: signSel.role, area: signSel.area && signSel.area !== '-' ? signSel.area : '', pin: $('pin').value.trim() };
    const users = ((await get('kv', 'users')) || []).filter((x) => x.name !== n); users.push(u); await put('kv', users, 'users'); $('name').value = $('pin').value = ''; signSel = {}; await signIn({ ...u, pin: '' }); S.user = u; await put('kv', u, 'user'); };
  $('who').onclick = () => go('sign');
  $('ftAdd').onclick = () => { const n = $('ftNew').value.trim(); if (!n) return; if (FEATURE_TYPES.some((x) => x.toLowerCase() === n.toLowerCase())) { $('ftMsg').textContent = 'That type is in the table already.'; return; } $('ftNew').value = ''; ftKeep([...FEATURE_TYPES, n]); };
  $('ftStd').onclick = () => { if (confirm('Put the standard table back (' + FEATURE_STD.join(', ') + ')?')) ftKeep(FEATURE_STD.slice()); };
  if (S.user) ready(); else show('sign');
  document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { if (S.user) go(b.dataset.go); }; });
  await loadCustomForms(); await locLoad(); history.replaceState({ s: 'home' }, '');
  document.querySelectorAll('#fixType .chip').forEach((c) => { c.onclick = () => { fixType = c.dataset.t; document.querySelectorAll('#fixType .chip').forEach((x) => x.classList.toggle('on', x === c)); $('fixText').placeholder = fixType === 'question' ? 'What do you want to know? For example: where is the list of tools?' : 'What does not work, or what should change? Say on which screen.'; }; });
  $('fixFiles').onchange = () => { const n = $('fixFiles').files.length; $('fixFilesT').textContent = n ? Math.min(n, 3) + ' file(s) will be sent with the request' + (n > 3 ? ' (only the first 3)' : '') : ''; };
  reportsInit();
  $('pplAdd').onclick = () => pplEdit(null); $('pplSave').onclick = () => pplSave(false); $('pplActive').onclick = () => pplSave(true); $('pplCancel').onclick = () => { $('pplForm').style.display = 'none'; };
  $('locAdd').onclick = () => locEdit(null); $('locSave').onclick = () => locSave(false); $('locRemove').onclick = () => locSave(true); $('locCancel').onclick = () => locShow();
  $('locUseGps').onclick = () => { if (!S.pos) return alert('No position yet.'); $('locLat').value = S.pos.lat.toFixed(6); $('locLon').value = S.pos.lon.toFixed(6); };
  $('locRefresh').onclick = async () => { $('locMsg').textContent = 'Working…'; try { const r = await locSync(); locShow(); $('locMsg').textContent = 'Done. Sent ' + r.sent + ', the table now holds ' + r.total + ' locations.'; } catch (e) { $('locMsg').textContent = 'No connection to the server. The table on this device is unchanged.'; } };
  $('back').onclick = () => history.back();
  $('newRec').onclick = () => go('pick');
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
  $('gisBtn').onclick = gisDownload; $('orthoLook').onclick = () => orthoLook(true); $('mxOpen').onclick = () => go('matrix'); $('mxSvgBtn').onclick = () => matrixDownload(false); $('mxPngBtn').onclick = () => matrixDownload(true); $('assocAdd').onclick = assocOpen; $('assocDone').onclick = () => history.back(); $('assocQ').oninput = assocList; $('fixSend').onclick = fixSend;
  $('whatLink').onclick = linkExisting; $('whatNone').onclick = () => go('home'); $('dSave').onclick = saveDesign; $('dName').oninput = () => { DS.name = $('dName').value; }; $('dAbout').oninput = () => { DS.about = $('dAbout').value; }; $('dGroup').onchange = () => { DS.group = $('dGroup').value; }; $('dAdd').onclick = () => { DS.name = $('dName').value; DS.about = $('dAbout').value; DS.group = $('dGroup').value; DS.fields.push({ label: '', type: 'line', options: '', must: false }); designShow(); }; $('dCsv').onclick = () => $('dFile').click(); $('dFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) designLoadCsv(f); };
  $('gPoint').onclick = () => geomButton('point'); $('gLine').onclick = () => geomButton('line'); $('gArea').onclick = () => geomButton('area');
  $('syncNow').onclick = sync; $('syncFull').onclick = syncFull; $('mk50').onclick = bulkRecords; $('mk20').onclick = bulkPhotos; $('mkReport').onclick = report; $('wipe').onclick = wipe; $('bgUp').onclick = bgUpload;
  document.querySelectorAll('[data-tiles]').forEach((b) => { b.onclick = () => loadTiles(Number(b.dataset.tiles)); });
  setInterval(tick, 15000); tick(); setInterval(gpsShow, 1000);
})();
