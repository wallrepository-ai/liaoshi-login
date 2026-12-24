// Reports of PDA (version 0.31; owner, 2026-12-19: "add a tool - reports, the PI wants the option to request a final
// report of a season ... You should be able to provide some kind of format which can be imported to access; other
// reports might include a weekly report, a daily report, a specific square report; for now you design reports as you
// think they should look like, the testers will comment on reports").
// Four reports, made on the device from the records: daily, weekly, square, season. The source is this device's records,
// or, for the Admin and the PI signed in by email, every device's records from the cloud (op season_records). A report is
// shown on the screen, printed or saved as PDF by the browser's Print, or saved as an HTML file. The season report also
// gives "For Access": a ZIP of CSV tables in the structure of the PI's 2024 Access database (pda/zbk/ZBK_PI_PROCEDURES.md,
// section 2, requirement O-09): the same column names first, the columns PDA adds at the right.
'use strict';
const REP = { kind: 'daily', source: 'device', recs: null, html: '' };
const repArr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]); // older trial records kept some lists as one text
const repEsc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const repDay = (r) => (recTime(r.auto || {}) || '').slice(0, 10);
const repNum = (code) => { const m = /^[A-Z]27[A-Z](.+)$/.exec(code || ''); return m ? m[1] : code || ''; };
const repLv = (o) => (o && typeof o === 'object' ? Object.values(o).filter((v) => Number.isFinite(v)) : []);
const repMin = (o) => { const v = repLv(o); return v.length ? Math.min(...v).toFixed(2) : ''; };
const repMax = (o) => { const v = repLv(o); return v.length ? Math.max(...v).toFixed(2) : ''; };
const repUnits = (rs, area) => rs.filter((r) => (r.form === 'locus' || r.form === 'feature') && r.answers.code && (!area || r.answers.area === area));
const repUnitOf = (b) => (b.answers.parent || '').split(' ')[0];
const repSiteName = (rs) => [...new Set(rs.filter((r) => r.form === 'area' && r.answers.site).map((r) => r.answers.site))].join(', ') || 'ZBK'; // the site of the records (0.33)
const REP_WEATHER = false; // no weather in the reports for now (owner, 2026-12-21); the code stays for when it returns
const repDef = (u) => typeText(u.answers) + (u.answers.uncertain ? ' (?)' : '');
const repSquares = (u) => [...new Set([...repArr(u.answers.squares), ...String(u.answers.square || '').split(/[,;]\s*/), ...repArr(u.assoc).map((x) => (/^Square (\S+)/.exec((x && x.title) || '') || [])[1])].filter(Boolean))]; // since 0.32 a unit is tied to its squares by association
const repRel = (u, rel) => repArr(u.answers.relations).filter((x) => x.rel === rel).map((x) => x.to);
function repTable(head, rows) {
  if (!rows.length) return '<p class="rsm">None.</p>';
  return '<div class="rscroll"><table class="rt"><tr>' + head.map((h) => '<th>' + repEsc(h) + '</th>').join('') + '</tr>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + repEsc(c) + '</td>').join('') + '</tr>').join('') + '</table></div>';
}
function repCount(list) { const m = new Map(); for (const x of list) m.set(x, (m.get(x) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); }

// ---------- the records ----------
async function repLoad() {
  if (REP.source === 'device') { REP.recs = await parsedRecs(); REP.from = 'the records of this device (' + (S.name || '') + ')'; return; }
  const r = await api('season_records', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: S.device, token: S.user.token }) });
  const out = []; for (const x of r.records || []) { try { const p = JSON.parse(x.t); if (!p.answers) p.answers = {}; if (!p.auto) p.auto = {}; p.auto.person = p.auto.person || x.person; out.push(p); } catch (e) { /* not a record */ } }
  REP.recs = out; REP.from = 'the records of the whole team in the cloud (' + new Set(out.map((p) => p.auto.device || '')).size + ' devices, as of their last Sync)';
}
function repWeather(rs, from, to) { // weather_day records (Sync since 0.30) and, on this device, the weather page's own record
  const days = new Map();
  for (const r of rs.filter((x) => x.form === 'weather_day' && x.date >= from && x.date <= to)) days.set(r.place + r.date, { place: r.place, date: r.date, ...r.day });
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!k || !k.startsWith('pdaw:hist:')) continue; const pl = k.slice(10), h = JSON.parse(localStorage.getItem(k) || '{}'); for (const d of Object.keys(h)) if (d >= from && d <= to && !days.has(pl + d)) days.set(pl + d, { place: pl, date: d, ...h[d] }); } } catch (e) { /* private mode */ }
  // a day of the weather page holds obs (what the model measured afterwards), today (that day's own forecast) and fc
  // (the forecast made the day before); the report takes the first there is and says which
  return [...days.values()].map((d) => { const v = d.obs || d.today || d.fc || {}; return { place: d.place, date: d.date, tx: v.tx, tn: v.tn, rain: v.rain, gust: v.gust, dust: v.dust, src: d.obs ? 'measured' : d.today ? 'forecast of the day' : d.fc ? 'forecast' : '' }; }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.place < b.place ? -1 : 1));
}
function repWeatherTable(days) {
  if (!days.length) return '<p class="rsm">No weather recorded for these days (Weather: Fetch forecast keeps each day; Sync now sends it).</p>';
  const f = (x, n) => (Number.isFinite(x) ? x.toFixed(n) : '');
  return repTable(['Date', 'Place', 'High °C', 'Low °C', 'Rain mm', 'Strongest gust km/h', 'Dust µg/m³', 'From'], days.map((d) => [d.date, ({ zbk: 'ZBK', egd: 'Ein Gedi', jlm: 'Jerusalem' })[d.place] || d.place, f(d.tx, 0), f(d.tn, 0), f(d.rain, 1), f(d.gust, 0), f(d.dust, 0), d.src]));
}
function repHead(title, sub) {
  return '<div class="rhead"><div class="rtitle">' + repEsc(title) + '</div><div class="rsm">' + repEsc(sub) + '</div><div class="rsm">Made ' + repEsc(times().local.slice(0, 16)) + ' by ' + repEsc(S.name || '') + ' with PDA ' + APP_VERSION + ', from ' + repEsc(REP.from) + '.</div></div>';
}
function repUnitRows(us, rs) {
  return us.map((u) => { const bs = rs.filter((b) => b.form === 'basket' && repUnitOf(b) === u.answers.code);
    return [u.answers.code, repDef(u), repSquares(u).join(', '), repDay(u), repMax(u.answers.upper), repMin(u.answers.lower), repRel(u, 'is below').join(', '), repRel(u, 'is above').join(', '), bs.length, u.auto.person || '']; });
}
const UNIT_HEAD = ['Unit', 'Definition', 'Square', 'Opened', 'Top', 'Bottom', 'Below (unit above)', 'Above (unit below)', 'Baskets', 'By'];
function repBasketRows(bs, rs) {
  return bs.map((b) => { const u = rs.find((x) => x.answers.code === repUnitOf(b)); return [b.answers.code, repUnitOf(b), b.answers.upper == null ? '' : b.answers.upper, b.answers.lower == null ? '' : b.answers.lower, repArr(b.answers.contents).join(', '), u ? repDef(u) : '', b.answers.comments || '', repDay(b)]; });
}
const BASKET_HEAD = ['Basket', 'Unit', 'Upper level', 'Lower level', 'Contents', 'Context', 'Comments', 'Date'];
function repObjRows(os) { return os.map((o) => [o.answers.code, o.answers.type, (o.answers.basket || '').split(' ')[0], o.answers.level == null ? '' : o.answers.level, o.answers.text || '', repDay(o)]); }
const OBJ_HEAD = ['Object', 'Kind', 'Basket', 'Level', 'Description', 'Date'];
function repChecks(us, bs) { // what the PI's procedures ask and paper left empty (ZBK_PI_PROCEDURES.md, section 4)
  const out = [];
  for (const u of us) { if (!repLv(u.answers.lower).length) out.push(u.answers.code + ': no lower levels'); if (!repArr(u.answers.relations).length) out.push(u.answers.code + ': no stratigraphic relations'); }
  for (const b of bs) if (b.answers.lower == null) out.push(b.answers.code + ': no lower level');
  return out.length ? '<ul class="rsm">' + out.slice(0, 80).map((x) => '<li>' + repEsc(x) + '</li>').join('') + (out.length > 80 ? '<li>and ' + (out.length - 80) + ' more</li>' : '') + '</ul>' : '<p class="rsm">Nothing missing.</p>';
}
const repAreas = (rs) => [...new Set(rs.filter((r) => r.answers && r.answers.area).map((r) => r.answers.area))].sort();

// ---------- the four reports ----------
function repDaily(rs, day, area) {
  const on = rs.filter((r) => repDay(r) === day && (!area || r.answers.area === area));
  let h = repHead('Daily report · ' + day + (area ? ' · Area ' + area : ''), repSiteName(rs) + ' excavation: what was recorded on this day.');
  if (REP_WEATHER) h += '<h3>Weather</h3>' + repWeatherTable(repWeather(rs, day, day));
  for (const a of area ? [area] : repAreas(on)) {
    const x = on.filter((r) => r.answers.area === a), us = repUnits(x), bs = x.filter((r) => r.form === 'basket'), os = x.filter((r) => r.form === 'object'), logs = x.filter((r) => r.form === 'log');
    h += '<h2>Area ' + repEsc(a) + '</h2>';
    h += '<h3>Day log</h3>' + (logs.length ? logs.map((l) => '<p>' + repEsc(l.answers.text).replace(/\n/g, '<br>') + ' <span class="rsm">(' + repEsc(l.auto.person || '') + ')</span></p>').join('') : '<p class="rsm">No day log.</p>');
    h += '<h3>Units opened or recorded</h3>' + repTable(UNIT_HEAD, repUnitRows(us, rs));
    h += '<h3>Basket list</h3>' + repTable(BASKET_HEAD.slice(0, 7), repBasketRows(bs, rs).map((r) => r.slice(0, 7)));
    h += '<h3>Objects</h3>' + repTable(OBJ_HEAD.slice(0, 5), repObjRows(os).map((r) => r.slice(0, 5)));
    h += '<h3>Photos</h3><p>' + x.reduce((n, r) => n + (r.photos || []).length, 0) + ' photos and sketches in these records.</p>';
    h += '<h3>To complete</h3>' + repChecks(us, bs);
  }
  if (!on.length) h += '<p>No records on this day' + (area ? ' in Area ' + repEsc(area) : '') + '.</p>';
  return h;
}
function repWeekly(rs, end, area) {
  const e = new Date(end + 'T12:00:00Z'), from = new Date(e - 6 * 864e5).toISOString().slice(0, 10), days = Array.from({ length: 7 }, (_, i) => new Date(e - (6 - i) * 864e5).toISOString().slice(0, 10));
  const on = rs.filter((r) => repDay(r) >= from && repDay(r) <= end && (!area || r.answers.area === area));
  let h = repHead('Weekly report · ' + from + ' to ' + end + (area ? ' · Area ' + area : ''), repSiteName(rs) + ' excavation: the week in numbers, per area and per day.');
  const kinds = [['Units', (r) => r.form === 'locus' || r.form === 'feature'], ['Baskets', (r) => r.form === 'basket'], ['Objects', (r) => r.form === 'object'], ['Photos', null], ['Logs', (r) => r.form === 'log']];
  for (const a of area ? [area] : repAreas(on)) {
    const x = on.filter((r) => r.answers.area === a);
    h += '<h2>Area ' + repEsc(a) + '</h2>' + repTable(['', ...days.map((d) => d.slice(5)), 'Week'], kinds.map(([k, f]) => { const per = days.map((d) => { const y = x.filter((r) => repDay(r) === d); return f ? y.filter(f).length : y.reduce((n, r) => n + (r.photos || []).length, 0); }); return [k, ...per, per.reduce((s, n) => s + n, 0)]; }));
    const bs = x.filter((r) => r.form === 'basket');
    h += '<h3>Baskets by contents</h3>' + repTable(['Contents', 'Baskets'], repCount(bs.flatMap((b) => b.answers.contents || [])));
    h += '<h3>Units of the week</h3>' + repTable(UNIT_HEAD, repUnitRows(repUnits(x), rs));
    h += '<h3>Objects of the week</h3>' + repTable(OBJ_HEAD, repObjRows(x.filter((r) => r.form === 'object')));
    const logs = x.filter((r) => r.form === 'log'); h += '<h3>Day logs</h3>' + (logs.length ? logs.map((l) => '<p><b>' + repDay(l) + '</b> ' + repEsc(l.answers.text).replace(/\n/g, '<br>') + '</p>').join('') : '<p class="rsm">None.</p>');
  }
  if (!on.length) h += '<p>No records in this week.</p>';
  if (REP_WEATHER) h += '<h2>Weather of the week</h2>' + repWeatherTable(repWeather(rs, from, end));
  return h;
}
function repSquare(rs, sq) {
  const us = repUnits(rs).filter((u) => repSquares(u).some((s) => s.toLowerCase() === sq.toLowerCase()));
  const sqRec = rs.find((r) => r.form === 'square' && (r.answers.name || '').toLowerCase() === sq.toLowerCase());
  let h = repHead('Square report · ' + sq, repSiteName(rs) + ' excavation: every unit recorded in this square, its baskets and objects, top to bottom.');
  if (sqRec) h += '<p>Area ' + repEsc(sqRec.answers.area) + (sqRec.answers.size ? ' · ' + repEsc(sqRec.answers.size) : '') + (sqRec.answers.text ? ' · ' + repEsc(sqRec.answers.text) : '') + '</p>';
  us.sort((a, b) => (Number(repMax(b.answers.upper)) || -1e9) - (Number(repMax(a.answers.upper)) || -1e9));
  h += '<h3>Units, highest first</h3>' + repTable(UNIT_HEAD, repUnitRows(us, rs));
  const codes = new Set(us.map((u) => u.answers.code)), bs = rs.filter((b) => b.form === 'basket' && codes.has(repUnitOf(b))), bcodes = new Set(bs.map((b) => b.answers.code));
  h += '<h3>Baskets</h3>' + repTable(BASKET_HEAD, repBasketRows(bs, rs));
  h += '<h3>Baskets by contents</h3>' + repTable(['Contents', 'Baskets'], repCount(bs.flatMap((b) => b.answers.contents || [])));
  h += '<h3>Objects</h3>' + repTable(OBJ_HEAD, repObjRows(rs.filter((o) => o.form === 'object' && bcodes.has((o.answers.basket || '').split(' ')[0]))));
  h += '<h3>Stratigraphic relations</h3>' + repTable(['Unit', 'Relation', 'Unit'], us.flatMap((u) => repArr(u.answers.relations).map((x) => [u.answers.code, x.rel, x.to])));
  h += '<h3>To complete</h3>' + repChecks(us, bs);
  if (!us.length) h += '<p>No unit names this square. A locus or feature is tied to a square in its field "Square(s)".</p>';
  return h;
}
function repSeason(rs) {
  const all = rs.filter((r) => r.answers && repDay(r)), dates = all.map(repDay).sort(), from = dates[0] || '', to = dates[dates.length - 1] || '';
  let h = repHead('Season report · ' + repSiteName(rs) + ' ' + (from ? from.slice(0, 4) : '') + (from ? ' · ' + from + ' to ' + to : ''), 'The final report of the season: per area, the units with their stratigraphy (the Harris matrix), the baskets, the objects; the team; the weather.');
  const us = repUnits(rs), bs = rs.filter((r) => r.form === 'basket'), os = rs.filter((r) => r.form === 'object');
  h += '<h2>Summary</h2>' + repTable(['Areas', 'Units', 'Baskets', 'Objects', 'Photos and sketches', 'Days with records', 'People'], [[repAreas(rs).join(', '), us.length, bs.length, os.length, all.reduce((n, r) => n + (r.photos || []).length, 0), new Set(dates).size, new Set(all.map((r) => r.auto.person).filter(Boolean)).size]]);
  h += '<h3>The team</h3>' + repTable(['Person', 'Records', 'First day', 'Last day'], [...new Set(all.map((r) => r.auto.person).filter(Boolean))].map((p) => { const x = all.filter((r) => r.auto.person === p).map(repDay).sort(); return [p, x.length, x[0], x[x.length - 1]]; }));
  for (const a of repAreas(rs)) {
    const ar = rs.find((r) => r.form === 'area' && r.answers.area === a), ua = repUnits(rs, a), ba = bs.filter((b) => b.answers.area === a), oa = os.filter((o) => o.answers.area === a);
    h += '<h2 class="rbreak">Area ' + repEsc(a) + (ar && ar.answers.name ? ' · ' + repEsc(ar.answers.name) : '') + '</h2>';
    if (ar) h += '<p>' + (ar.answers.manager ? 'Area manager: ' + repEsc(ar.answers.manager) + '. ' : '') + repEsc(ar.answers.text || '') + '</p>';
    h += '<p>' + ua.length + ' units, ' + ba.length + ' baskets, ' + oa.length + ' objects; first record ' + (ua.map(repDay).sort()[0] || '') + '.</p>';
    try { const m = matrixBuild(rs, a); if (m.nodes.length) h += '<h3>Harris matrix</h3><div class="rmx">' + matrixSvg(m, a) + '</div>' + (m.cycles && m.cycles.length ? '<p class="rsm">Contradictions to resolve: ' + repEsc(m.cycles.map((c) => c.join(' > ')).join('; ')) + '</p>' : ''); } catch (e) { /* no matrix */ }
    h += '<h3>Units</h3>' + repTable(UNIT_HEAD, repUnitRows(ua, rs));
    h += '<h3>Baskets by contents</h3>' + repTable(['Contents', 'Baskets'], repCount(ba.flatMap((b) => b.answers.contents || [])));
    h += '<h3>Objects</h3>' + repTable(OBJ_HEAD, repObjRows(oa));
    h += '<h3>To complete before the season closes</h3>' + repChecks(ua, ba);
  }
  const wd = REP_WEATHER ? repWeather(rs, from || '0000', to || '9999') : [];
  if (REP_WEATHER) h += '<h2 class="rbreak">Weather of the season</h2>';
  if (wd.length) { const hi = wd.map((d) => d.tx).filter(Number.isFinite), rn = wd.map((d) => d.rain).filter(Number.isFinite);
    h += '<p>' + wd.length + ' days recorded' + (hi.length ? '; hottest ' + Math.max(...hi).toFixed(0) + ' °C' : '') + (rn.length ? '; ' + rn.filter((v) => v >= 1).length + ' days with 1 mm of rain or more, ' + rn.reduce((s, v) => s + v, 0).toFixed(0) + ' mm in all' : '') + '.</p>'; }
  if (REP_WEATHER) h += repWeatherTable(wd);
  h += '<h2>Basket list of the season</h2>' + repTable(BASKET_HEAD, repBasketRows(bs, rs));
  return h;
}

// ---------- For Access: the PI's 2024 tables as CSV in a ZIP ----------
const ACCESS_UNITS = ['Site_Name', 'Site_No', 'Area', 'Unit Name', 'DATE opened', 'DATE Closed', 'CLOSED', 'WRITTEN BY', 'CHECKED BY', 'UNIT ABOVE', 'UNIT BELOW', 'Dimensions', 'UPPER NW', 'UPPER LEVEL NE', 'UPPER LEVEL SW', 'UPPER SE', 'LOWER NW', 'LOWER LEVEL NE', 'LOWER LEVEL SW', 'LOWER SE', 'Reason_for_Opening', 'DEFINITION', 'Borders', 'Matrix', 'Stratigraphy', 'special_finds', 'Baskets', 'ON PLAN', 'CANCELLED',
  'PDA_Code', 'PDA_Kind', 'Square', 'Phase', 'Uncertain', 'Material', 'Orientation', 'Relations', 'PDA_Id'];
const ACCESS_BASKETS = ['BASKET', 'Unit_Name', 'UPPER LEVEL', 'LOWER LEVEL', 'CONTENTS', 'STR COMMENTS', 'Comments', 'DATE', 'Area', 'Site Name', 'Restoration', 'PDA_Code', 'PDA_Unit_Code', 'Kept', 'Discarded', 'Objects', 'Registered_By', 'PDA_Id'];
const ACCESS_OBJECTS = ['OBJECT', 'BASKET', 'Area', 'Kind', 'LEVEL', 'Description', 'DATE', 'Site Name', 'Registered_By', 'PDA_Id'];
function repCsv(head, rows) { const q = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }; return '\ufeff' + [head, ...rows].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n'; }
const repLevel = (o, pos) => (o && Number.isFinite(o[pos]) ? o[pos] : '');
function accessTables(rs) {
  const us = repUnits(rs), bs = rs.filter((r) => r.form === 'basket'), os = rs.filter((r) => r.form === 'object');
  const units = us.map((u) => { const a = u.answers, mine = bs.filter((b) => repUnitOf(b) === a.code);
    return [siteOf(rs, a.area) || 'ZBK', '', a.area, repNum(a.code), repDay(u), a.closed_date || '', a.closed ? 'Yes' : 'No', u.auto.person || '', '', repRel(u, 'is below').map(repNum).join(', '), repRel(u, 'is above').map(repNum).join(', '), a.dimensions || '',
      repLevel(a.upper, 'NW'), repLevel(a.upper, 'NE'), repLevel(a.upper, 'SW'), repLevel(a.upper, 'SE'), repLevel(a.lower, 'NW'), repLevel(a.lower, 'NE'), repLevel(a.lower, 'SW'), repLevel(a.lower, 'SE'),
      a.reason || '', repDef(u), '', a.matrix || a.text || '', repArr(a.relations).map((x) => x.rel + ' ' + repNum(x.to)).join('; '), '', mine.map((b) => repNum(b.answers.code)).join(', '), '', 'No',
      a.code, u.form === 'feature' ? 'Feature' : 'Locus', repSquares(u).join(', '), a.phase || '', a.uncertain ? 'Yes' : 'No', repArr(a.material).join(', '), a.orientation || '', repArr(a.relations).map((x) => x.rel + ' ' + x.to).join('; '), u.id]; });
  const baskets = bs.map((b) => { const a = b.answers, u = rs.find((x) => x.answers.code === repUnitOf(b));
    return [repNum(a.code), repNum(repUnitOf(b)), a.upper == null ? '' : a.upper, a.lower == null ? '' : a.lower, repArr(a.contents).join(', '), u ? repDef(u) : '', a.comments || '', repDay(b), a.area, siteOf(rs, a.area) || 'ZBK', 'No',
      a.code, repUnitOf(b), a.kept_what || '', a.discarded || '', os.filter((o) => (o.answers.basket || '').split(' ')[0] === a.code).map((o) => o.answers.code).join(', '), b.auto.person || '', b.id]; });
  const objects = os.map((o) => { const a = o.answers; return [a.code, repNum((a.basket || '').split(' ')[0]), a.area, a.type, a.level == null ? '' : a.level, a.text || '', repDay(o), 'ZBK', o.auto.person || '', o.id]; });
  return { units, baskets, objects };
}
// A ZIP with stored (not compressed) files: enough for a few CSV tables, and Windows opens it by itself.
function repZip(files) {
  const enc = new TextEncoder(), crcT = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const parts = [], central = []; let off = 0; const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  for (const [name, text] of files) { const nb = enc.encode(name), data = enc.encode(text), c = crc(data);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, c, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint16(10, 0, true); e.setUint16(12, dt, true); e.setUint16(14, dd, true); e.setUint32(16, c, true); e.setUint32(20, data.length, true); e.setUint32(24, data.length, true); e.setUint16(28, nb.length, true); e.setUint32(42, off, true);
    central.push(new Uint8Array(e.buffer), nb); off += 30 + nb.length + data.length; }
  const cs = central.reduce((s, b) => s + b.length, 0), end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cs, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
const ACCESS_README = `PDA export for the PI's Access database (structure of Mongolia_Site_23_Summer_2024_Excavation.accdb)

Units.csv    the excavation units (loci and features): the 2024 columns first, then the columns PDA adds
Baskets.csv  the baskets: the 2024 columns first, then the columns PDA adds
Objects.csv  single finds (a table 2024 did not have)

Unit and basket numbers are the PI's plain numbers (701, 7001); the PDA code (L27G701, B27G7001) is in PDA_Code.
Levels in meters. Dates are local dates (YYYY-MM-DD). Text is UTF-8.

To add the rows to the existing database in Access:
1. External Data, New Data Source, From File, Text File.
2. Choose Units.csv; choose "Append a copy of the records to the table" and pick the units table; OK.
3. Delimited, comma; text qualifier "; First Row Contains Field Names; Next; Finish.
   Columns that the table does not have (the PDA_ ones and others at the right) are refused by Access in an append:
   either add those fields to the table first (recommended, so the links are kept), or import into a new table and
   append from there with a query.
4. The same for Baskets.csv into the basket table. Objects.csv can be imported as a new table.
The pottery sorting table is not produced: PDA has no pottery sorting form yet.
`;
async function repAccess() {
  const msg = $('repMsg'); msg.textContent = 'Preparing the tables…';
  try { if (!REP.recs) await repLoad(); const t = accessTables(REP.recs);
    const zip = repZip([['Units.csv', repCsv(ACCESS_UNITS, t.units)], ['Baskets.csv', repCsv(ACCESS_BASKETS, t.baskets)], ['Objects.csv', repCsv(ACCESS_OBJECTS, t.objects)], ['README.txt', ACCESS_README]]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = 'PDA_ZBK_for_Access_' + times().local.slice(0, 10) + '.zip'; a.click();
    msg.textContent = 'Saved: ' + t.units.length + ' units, ' + t.baskets.length + ' baskets, ' + t.objects.length + ' objects, with a README on how to import them into Access.';
  } catch (e) { msg.textContent = 'Could not make the tables: ' + e.message + '.'; }
}

// ---------- the screen ----------
// ---------- the Mongolia method (0.36): Daily Basket List, daily check, export to Access ----------
// The export has the three tables of the PI's Mongolia_Site_23_Summer_2024_Excavation.accdb exactly: names, columns in
// their order, types and text sizes (read from the file on 2026-12-23; pda/tools/zbk_design_2027/demo_data.py holds the
// same list). It is saved as one Excel file with a sheet per table, which Access appends to the tables of that name.
const M_UNITS = [['Site_Name', 's', 25], ['Unit Name', 's', 255], ['Area', 's', 255], ['DEFINITION', 's', 255], ['DATE opened', 'd'], ['DATE Closed', 'd'], ['UPPER LEVEL NE', 'n'], ['LOWER LEVEL NE', 'n'], ['UPPER LEVEL SW', 'n'], ['LOWER LEVEL SW', 'n'],
  ['UPPER NW', 'n'], ['LOWER NW', 'n'], ['UPPER SE', 'n'], ['LOWER SE', 'n'], ['UNIT ABOVE', 's', 30], ['UNIT BELOW', 's', 30], ['Borders', 's', 255], ['Dimensions', 's', 255], ['Reason_for_Opening', 's', 255], ['CLOSED', 'b'], ['Matrix', 's', 255],
  ['special_finds', 's', 255], ['Stratigraphy', 's', 255], ['WRITTEN BY', 's', 10], ['CHECKED BY', 's', 10], ['ON PLAN', 's', 3], ['CANCELLED', 'b'], ['Baskets', 's', 255], ['Site_No', 's', 255]];
const M_BASKETS = [['Site Name', 's', 255], ['BASKET', 's', 255], ['Unit_Name', 's', 255], ['Area', 's', 1], ['DATE', 'd'], ['UPPER LEVEL', 'n'], ['LOWER LEVEL', 'n'], ['CONTENTS', 's', 255], ['STR  COMMENTS', 's', 66], ['Restoration', 'b'], ['Comments', 's', 255], ['Field1', 's', 255], ['Field2', 'n']];
const M_POTTERY = [['Basket', 's', 255], ['Total_Sherds', 'n'], ['SherdsUnknown', 'n'], ['Neolithic', 'n'], ['Liao', 'n'], ['Modern', 'n'], ['TotalForDrawing', 'n'], ['Ground_Stone_Tools', 'n'], ['Flakes', 'n'], ['remarks', 's', 255], ['Complete vessels', 'b'], ['Field1', 's', 255]];
const mNum = (x) => Number(x.answers.code) || 0;
const mUnits = (rs, area) => rs.filter((x) => x.form === 'unit' && x.answers.code && (!area || x.answers.area === area)).sort((a, b) => mNum(a) - mNum(b));
const mBaskets = (rs, area) => rs.filter((x) => x.form === 'mbasket' && x.answers.code && (!area || x.answers.area === area)).sort((a, b) => mNum(a) - mNum(b));
const mContents = (a) => otherText(a.contents, a.contents_other);
const mLv = (o, k) => (o && Number.isFinite(o[k]) ? o[k] : null);
const mNumOr = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
// The unit above is the one this unit "is below", and every unit that wrote "is above" this one; the unit below the reverse.
function mNeighbors(u, us, own, inv) { const c = u.answers.code; return [...new Set([...repRel(u, own), ...us.filter((o) => o !== u && repArr(o.answers.relations).some((x) => x.rel === inv && x.to === c)).map((o) => o.answers.code)])].sort((a, b) => Number(a) - Number(b)); }
function mAccessTables(rs, area) {
  const us = mUnits(rs, area), bs = mBaskets(rs, area), all = mUnits(rs);
  const units = us.map((u) => { const a = u.answers;
    return [siteOf(rs, a.area), a.code, a.area, typeText(a) + (a.uncertain ? ' (?)' : ''), repDay(u), a.closed ? a.closed_date || '' : '', mLv(a.upper, 'NE'), mLv(a.lower, 'NE'), mLv(a.upper, 'SW'), mLv(a.lower, 'SW'), mLv(a.upper, 'NW'), mLv(a.lower, 'NW'), mLv(a.upper, 'SE'), mLv(a.lower, 'SE'),
      mNeighbors(u, all, 'is below', 'is above').join(', '), mNeighbors(u, all, 'is above', 'is below').join(', '), a.borders || '', a.dimensions || '', otherText(a.reason, a.reason_other), !!a.closed, a.matrix || '', a.special_finds || '',
      repArr(a.relations).map((x) => x.rel.replace(/^is /, '') + ' ' + x.to).join('; '), u.auto.person || '', a.checked_by || '', a.on_plan ? 'Yes' : 'No', !!a.cancelled, bs.filter((b) => repUnitOf(b) === a.code).map((b) => b.answers.code).join(', '), '']; });
  const baskets = bs.map((b) => { const a = b.answers; return [siteOf(rs, a.area), a.code, repUnitOf(b), a.area, repDay(b), mNumOr(a.upper), mNumOr(a.lower), mContents(a), a.context || '', !!a.restoration, a.comments || '', '', 0]; });
  const cut = (cols, rows) => rows.map((row) => row.map((v, i) => (cols[i][1] === 's' ? String(v == null ? '' : v).slice(0, cols[i][2]) : v)));
  const pot = {}; for (const p of rs.filter((x) => x.form === 'pottery' && x.answers.basket && bs.some((b) => b.answers.code === x.answers.basket))) pot[p.answers.basket] = p; // one line per basket: the latest sorting
  const pottery = Object.values(pot).map((p) => { const a = p.answers; return [a.basket, mNumOr(a.total_sherds), mNumOr(a.sherds_unknown), mNumOr(a.neolithic), mNumOr(a.liao), mNumOr(a.modern), mNumOr(a.total_for_drawing), mNumOr(a.ground_stone_tools), mNumOr(a.flakes), a.remarks || '', !!a.complete_vessels, '']; });
  return { units: cut(M_UNITS, units), baskets: cut(M_BASKETS, baskets), pottery: cut(M_POTTERY, pottery) };
}
// An Excel file (.xlsx) written by hand: text, numbers, yes/no and dates as real cell types, so that Access takes each
// column as the type of its table. Dates are day numbers with a date format; empty cells are left out.
function repXlsx(sheets) {
  const X = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ');
  const col = (i) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  const strs = [], idx = new Map(), si = (t) => { if (!idx.has(t)) { idx.set(t, strs.length); strs.push(t); } return idx.get(t); };
  const cell = (v, t, ref) => { if (v == null || v === '') return '';
    if (t === 'n') return Number.isFinite(Number(v)) ? '<c r="' + ref + '"><v>' + Number(v) + '</v></c>' : '';
    if (t === 'b') return '<c r="' + ref + '" t="b"><v>' + (v ? 1 : 0) + '</v></c>';
    if (t === 'd') { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(v)); return m ? '<c r="' + ref + '" s="1"><v>' + (Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 + 25569) + '</v></c>' : ''; }
    return '<c r="' + ref + '" t="s" s="2"><v>' + si(String(v)) + '</v></c>'; };
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files = sheets.map((sh, k) => ['xl/worksheets/sheet' + (k + 1) + '.xml', head + '<worksheet xmlns="' + ns + '"><sheetData>' +
    '<row r="1">' + sh.cols.map((c, i) => '<c r="' + col(i) + '1" t="s"><v>' + si(c[0]) + '</v></c>').join('') + '</row>' +
    sh.rows.map((row, j) => '<row r="' + (j + 2) + '">' + row.map((v, i) => cell(v, sh.cols[i][1], col(i) + (j + 2))).join('') + '</row>').join('') + '</sheetData></worksheet>']);
  return repZip([
    ['[Content_Types].xml', head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + sheets.map((sh, k) => '<Override PartName="/xl/worksheets/sheet' + (k + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>'],
    ['_rels/.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', head + '<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets>' + sheets.map((sh, k) => '<sheet name="' + X(sh.name) + '" sheetId="' + (k + 1) + '" r:id="rId' + (k + 1) + '"/>').join('') + '</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((sh, k) => '<Relationship Id="rId' + (k + 1) + '" Type="' + rel + '/worksheet" Target="worksheets/sheet' + (k + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + rel + '/styles" Target="styles.xml"/><Relationship Id="rId' + (sheets.length + 2) + '" Type="' + rel + '/sharedStrings" Target="sharedStrings.xml"/></Relationships>'],
    ['xl/styles.xml', head + '<styleSheet xmlns="' + ns + '"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>'],
    ...files,
    ['xl/sharedStrings.xml', head + '<sst xmlns="' + ns + '" count="' + strs.length + '" uniqueCount="' + strs.length + '">' + strs.map((t) => '<si><t xml:space="preserve">' + X(t) + '</t></si>').join('') + '</sst>'] ]);
}
async function repAccessM() {
  const msg = $('repMsg'); msg.textContent = 'Preparing the export…';
  try { if (!REP.recs) await repLoad(); const t = mAccessTables(REP.recs, $('repArea').value);
    if (!t.units.length && !t.baskets.length) { msg.textContent = 'No Excavation Units or Baskets of the Mongolia method in these records.'; return; }
    const zip = repXlsx([{ name: 'excavation units', cols: M_UNITS, rows: t.units }, { name: 'Basket List', cols: M_BASKETS, rows: t.baskets }, { name: 'Pottery sorting', cols: M_POTTERY, rows: t.pottery }]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([zip], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = 'ZBK_export_to_Access_' + times().local.slice(0, 10) + '.xlsx'; a.click();
    msg.textContent = 'Saved: ' + t.units.length + ' excavation units and ' + t.baskets.length + ' baskets, in the tables and columns of the 2024 database. In Access: External Data, New Data Source, From File, Excel; "Append a copy of the records to the table"; once for each sheet.';
  } catch (e) { msg.textContent = 'Could not make the export: ' + e.message + '.'; }
}
function repMAreas(rs, area) { return area ? [area] : [...new Set([...mUnits(rs), ...mBaskets(rs)].map((x) => x.answers.area))].sort(); }
function repMList(rs, day, area) { // the Daily Basket List of the PI's paper form: header, then one line per basket
  let h = '';
  for (const a of repMAreas(rs.filter((x) => repDay(x) === day), area)) { const bs = mBaskets(rs, a).filter((b) => repDay(b) === day), first = rs.filter((x) => x.answers.area === a && (x.form === 'unit' || x.form === 'mbasket')).map(repDay).filter(Boolean).sort()[0];
    const dayNo = first ? Math.round((Date.parse(day) - Date.parse(first)) / 86400000) + 1 : 1;
    h += repHead('Daily Basket List', 'Site: ' + (siteOf(rs, a) || repSiteName(rs)) + ' · Area: ' + a + ' · Date: ' + day + ' · Day ' + dayNo + ' · Registered by: ' + [...new Set(bs.map((b) => b.auto.person).filter(Boolean))].join(', '));
    h += repTable(['Basket', 'Excavation Unit', 'Upper level', 'Lower level', 'Contents', 'Context', 'Comments on content of the basket'], bs.map((b) => { const x = b.answers; return [x.code, repUnitOf(b), x.upper == null ? '' : x.upper, x.lower == null ? '' : x.lower, mContents(x), x.context || '', x.comments || '']; }));
    h += '<p class="rsm">First basket: ' + (bs.length ? repEsc(bs[0].answers.code) : '-') + ' · Last basket: ' + (bs.length ? repEsc(bs[bs.length - 1].answers.code) : '-') + ' · ' + bs.length + ' baskets.</p>'; }
  return h || repHead('Daily Basket List', day) + '<p class="rsm">No baskets of the Mongolia method on this day.</p>';
}
function repMCheck(rs, day, area) { // the team leader's daily check of the procedures: what is open, what is missing
  let h = repHead('Daily check by the team leader · ' + day + (area ? ' · Area ' + area : ''), 'Every point is something the Excavation procedures ask for and the records of the day do not show yet.');
  const areas = repMAreas(rs, area); if (!areas.length) return h + '<p class="rsm">No Excavation Units of the Mongolia method yet.</p>';
  for (const a of areas) { const us = mUnits(rs, a).filter((u) => !u.answers.cancelled), bs = mBaskets(rs, a), rows = [], four = ['NW', 'NE', 'SW', 'SE'];
    const open = us.filter((u) => !u.answers.closed || (u.answers.closed_date || '') >= day), today = bs.filter((b) => repDay(b) === day);
    for (const u of us) { const x = u.answers, mine = bs.filter((b) => repUnitOf(b) === x.code), act = repDay(u) === day || x.closed_date === day || mine.some((b) => repDay(b) === day); if (!act && x.closed) continue;
      const add = (t) => rows.push(['Unit ' + x.code, t]);
      if (four.some((k) => mLv(x.upper, k) == null)) add('Upper level is missing at ' + four.filter((k) => mLv(x.upper, k) == null).join(', '));
      if (x.closed && four.some((k) => mLv(x.lower, k) == null)) add('Closed, and the lower level is missing at ' + four.filter((k) => mLv(x.lower, k) == null).join(', '));
      if (!x.dimensions) add('No dimensions'); if (!x.matrix) add('No description of matrix');
      if (!mNeighbors(u, us, 'is below', 'is above').length && !mNeighbors(u, us, 'is above', 'is below').length && us.length > 1) add('No unit above and no unit below');
      if (!x.on_plan) add('Plan not drawn'); if (!mine.length) add('No baskets');
      if (x.closed && !x.checked_by) add('Closed and not checked by the team leader'); }
    for (const b of today) { const x = b.answers, u = us.find((o) => o.answers.code === repUnitOf(b)), add = (t) => rows.push(['Basket ' + x.code, t]);
      if (mNumOr(x.upper) == null || mNumOr(x.lower) == null) add('Level is missing'); if (!u) add('Its unit ' + repUnitOf(b) + ' is not in the records');
      else if (u.answers.closed && (u.answers.closed_date || '') < day) add('Its unit ' + u.answers.code + ' was closed on ' + u.answers.closed_date); }
    const plan = rs.some((x) => x.form === 'plan' && x.answers.area === a && x.answers.date === day); if (!plan) rows.push(['Area ' + a, 'No Daily Top Plan for this day']);
    h += '<h3>Area ' + repEsc(a) + '</h3><p class="rsm">Open units: ' + (open.map((u) => u.answers.code).join(', ') || 'none') + ' · Baskets of the day: ' + (today.length ? today[0].answers.code + ' to ' + today[today.length - 1].answers.code + ' (' + today.length + ')' : 'none') + '</p>';
    h += rows.length ? repTable(['Record', 'Point to check'], rows) : '<p class="rsm">Nothing to correct.</p>'; }
  return h;
}
function repMPreview(rs, area) { const t = mAccessTables(rs, area), pick = (cols, rows, names) => { const ix = names.map((n) => cols.findIndex((c) => c[0] === n)); return rows.map((row) => ix.map((i) => (row[i] === true ? 'Yes' : row[i] === false ? 'No' : row[i] == null ? '' : row[i]))); };
  const un = ['Unit Name', 'Area', 'DEFINITION', 'DATE opened', 'DATE Closed', 'UPPER NW', 'LOWER NW', 'UNIT ABOVE', 'UNIT BELOW', 'Dimensions', 'Reason_for_Opening', 'Baskets'], bn = ['BASKET', 'Unit_Name', 'Area', 'DATE', 'UPPER LEVEL', 'LOWER LEVEL', 'CONTENTS', 'STR  COMMENTS', 'Restoration', 'Comments'];
  return repHead('Export to Access' + (area ? ' · Area ' + area : ''), 'The tables of the 2024 database. Shown here: the main columns; the file holds all of them.') + '<h3>excavation units (' + t.units.length + ')</h3>' + repTable(un, pick(M_UNITS, t.units, un)) + '<h3>Basket List (' + t.baskets.length + ')</h3>' + repTable(bn, pick(M_BASKETS, t.baskets, bn));
}
function reportsShow() {
  document.querySelectorAll('#repKinds .chip').forEach((c) => { const m = ['mlist', 'mcheck', 'maccess'].includes(c.dataset.k); c.style.display = m === isMon() ? '' : 'none'; }); if (['mlist', 'mcheck', 'maccess'].includes(REP.kind) !== isMon()) REP.kind = isMon() ? 'mlist' : 'daily';
  const can = isFull() && S.user && S.user.token;
  $('repSrcTeam').style.display = isFull() ? '' : 'none';
  $('repSrcNote').textContent = isFull() && !can ? 'For the whole team: sign in once more with your email (touch your name at the top).' : '';
  if (!$('repDate').value) $('repDate').value = times().local.slice(0, 10);
  repKind(REP.kind);
}
function repKind(k) {
  REP.kind = k; document.querySelectorAll('#repKinds .chip').forEach((c) => c.classList.toggle('on', c.dataset.k === k));
  const dated = ['daily', 'weekly', 'mlist', 'mcheck'].includes(k); $('repDateRow').style.display = dated ? '' : 'none'; $('repDateL').textContent = k === 'weekly' ? 'Last day of the week' : 'Date';
  $('repAreaRow').style.display = dated || k === 'maccess' ? '' : 'none'; $('repAccessM').style.display = k === 'maccess' ? '' : 'none'; $('repSqRow').style.display = k === 'square' ? '' : 'none'; $('repAccess').style.display = k === 'season' ? '' : 'none';
}
async function repMake() {
  const msg = $('repMsg'), out = $('repOut'); msg.textContent = REP.source === 'team' ? 'Reading the team\'s records from the cloud…' : 'Making the report…'; out.innerHTML = '';
  try { await repLoad(); } catch (e) { msg.textContent = 'Could not read the records: ' + e.message + '.'; return; }
  try {
  const area = $('repArea').value, rs = REP.recs;
  if (REP.kind === 'square') { const sq = $('repSq').value.trim(); if (!sq) { msg.textContent = 'Type or choose the square.'; return; } REP.html = repSquare(rs, sq); }
  else if (REP.kind === 'mlist') REP.html = repMList(rs, $('repDate').value, area); else if (REP.kind === 'mcheck') REP.html = repMCheck(rs, $('repDate').value, area); else if (REP.kind === 'maccess') REP.html = repMPreview(rs, area);
  else REP.html = REP.kind === 'daily' ? repDaily(rs, $('repDate').value, area) : REP.kind === 'weekly' ? repWeekly(rs, $('repDate').value, area) : repSeason(rs);
  out.innerHTML = REP.html; msg.textContent = ''; $('repPrint').style.display = $('repSave').style.display = ''; out.scrollIntoView();
  const sqs = [...new Set(repUnits(rs).flatMap(repSquares))].sort(); $('repSqList').innerHTML = sqs.map((s) => '<option value="' + repEsc(s) + '">').join('');
  } catch (e) { msg.textContent = 'The report could not be made: ' + e.message + '. Please send this with Request a fix.'; return; }
}
function repSaveHtml() {
  const css = document.getElementById('repCss').textContent;
  const doc = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>PDA report</title><style>body{font:14px/1.4 system-ui,sans-serif;margin:20px;color:#1c2733}' + css + '</style></head><body><div id="repOut">' + REP.html + '</div></body></html>';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([doc], { type: 'text/html' })); a.download = 'PDA_report_' + REP.kind + '_' + times().local.slice(0, 10) + '.html'; a.click();
}
function reportsInit() {
  document.querySelectorAll('#repKinds .chip').forEach((c) => { c.onclick = () => repKind(c.dataset.k); });
  document.querySelectorAll('#repSrc .chip').forEach((c) => { c.onclick = () => { if (c.dataset.s === 'team' && !(S.user && S.user.token)) return alert('The whole team\'s records are for the Admin and the PI signed in by email. Touch your name at the top and sign in with your email.'); REP.source = c.dataset.s; REP.recs = null; document.querySelectorAll('#repSrc .chip').forEach((x) => x.classList.toggle('on', x === c)); }; });
  $('repArea').innerHTML = '<option value="">All areas</option>' + AREAS.map((a) => '<option value="' + a + '">Area ' + a + '</option>').join('');
  $('repMake').onclick = repMake; $('repPrint').onclick = () => window.print(); $('repSave').onclick = repSaveHtml; $('repAccess').onclick = repAccess; $('repAccessM').onclick = repAccessM;
}
