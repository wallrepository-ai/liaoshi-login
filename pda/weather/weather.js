// PDA weather, display experiment (task ZWF). Everything runs on the device: the forecast is fetched from
// Open-Meteo straight from the phone when there is a network, kept on the device, and shown with its age.
// Sun and moon come from astro.js (no network). Climate comes from climate.json (built from 30 years of data).
(function () {
  'use strict';
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LS = 'pdaw:';
  const store = {
    get: (k, d) => { try { const v = localStorage.getItem(LS + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  };
  let PLACES = [], CLIMATE = null, place = null;
  // Inside PDA (version 0.29, PDA lane): the app shows this page in its Weather screen and lends it, through
  // window.parent.pdaWeatherCtx(), the signed-in person's rights (Admin and PI from pda.people, isFull() in app.js),
  // the device's position and the table of locations. The checkbox then goes, the sites come from the locations at
  // their exact positions, and the place nearest the device opens first. Alone, the page works as before.
  const APP = (() => { try { return window.parent !== window && typeof window.parent.pdaWeatherCtx === 'function' ? window.parent.pdaWeatherCtx : null; } catch (e) { return null; } })();
  const ctx = () => { try { return APP ? APP() || {} : {}; } catch (e) { return {}; } };
  const isAdmin = () => (APP ? !!ctx().full : store.get('admin', false));
  const kmTo = (a, b, c, d) => { const r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) * r / 2), y = (c - a) * r; return Math.sqrt(x * x + y * y) * 6371; };
  function appSites() { // the team's locations (levels 1 and 2, not withdrawn) within 60 km of each forecast place
    const locs = (ctx().locs || []).filter((l) => !l.withdrawn && l.level <= 2 && l.lat != null && l.lon != null);
    for (const p of PLACES) { const near = locs.filter((l) => kmTo(p.lat, p.lon, +l.lat, +l.lon) <= 60); if (near.length) p.sites = near.map((l, i) => ({ name: l.name, lat: +l.lat, lon: +l.lon, side: i % 2 ? 'w' : undefined })); }
  }

  // ---------- thresholds the team can edit (requirement: a small table, as PDA forms are) ----------
  const DEFAULT_TH = [
    { key: 'heat', label: 'Heat, highest temperature', unit: '°C', caution: 32, stop: 37, dir: 'above' },
    { key: 'cold', label: 'Cold, lowest temperature in work hours', unit: '°C', caution: 5, stop: 0, dir: 'below' },
    { key: 'wind', label: 'Wind, mean', unit: 'km/h', caution: 30, stop: 45, dir: 'above' },
    { key: 'gust', label: 'Wind gusts', unit: 'km/h', caution: 45, stop: 65, dir: 'above' },
    { key: 'rainp', label: 'Chance of rain', unit: '%', caution: 40, stop: 70, dir: 'above' },
    { key: 'rain', label: 'Rain in an hour', unit: 'mm', caution: 0.5, stop: 2, dir: 'above' },
    { key: 'cape', label: 'Thunderstorm energy (CAPE)', unit: 'J/kg', caution: 800, stop: 1500, dir: 'above' },
    { key: 'dust', label: 'Dust near the ground', unit: 'µg/m³', caution: 100, stop: 300, dir: 'above' },
    { key: 'vis', label: 'Visibility', unit: 'km', caution: 5, stop: 1, dir: 'below' },
    { key: 'start', label: 'Work day starts (hour)', unit: 'h', value: 6 },
    { key: 'end', label: 'Work day ends (hour)', unit: 'h', value: 14 },
  ];
  const thresholds = () => {
    const saved = store.get('th', {});
    return DEFAULT_TH.map((t) => Object.assign({}, t, saved[t.key] || {}));
  };

  // ---------- WMO weather codes ----------
  const WMO = { 0: ['Clear', '☀️'], 1: ['Mainly clear', '🌤️'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast', '☁️'], 45: ['Fog', '🌫️'], 48: ['Rime fog', '🌫️'],
    51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Heavy drizzle', '🌧️'], 56: ['Freezing drizzle', '🌧️'], 57: ['Freezing drizzle', '🌧️'],
    61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'], 66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'],
    71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'], 80: ['Showers', '🌦️'], 81: ['Showers', '🌧️'],
    82: ['Violent showers', '⛈️'], 85: ['Snow showers', '🌨️'], 86: ['Snow showers', '❄️'], 95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm, hail', '⛈️'], 99: ['Thunderstorm, hail', '⛈️'] };
  const wx = (c) => WMO[c] || ['?', '·'];
  const compass = (deg) => (deg == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8]);

  // ---------- time ----------
  // Open-Meteo gives local wall times ("2026-12-19T08:20") and the place's offset; turn them into moments.
  const moment = (s, off) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +(s.slice(11, 13) || 0), +(s.slice(14, 16) || 0)) - off * 1000);
  const fmt = (d, tz, opt) => (d ? new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: tz }, opt || { hour: '2-digit', minute: '2-digit' })).format(d) : '–');
  const hm = (d) => fmt(d, place.tz);
  const localDate = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const dayName = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  function age(iso) {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    return h < 48 ? h + ' h ago' : Math.round(h / 24) + ' days ago';
  }

  // ---------- fetching (retry at most twice, then change the method: split the request; owner, 2026-12-19) ----------
  const FC_CUR = 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility,is_day';
  const FC_HOUR = 'temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility,cape,is_day';
  const FC_DAY = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,sunrise,sunset,uv_index_max';
  const AQ_HOUR = 'dust,pm10,pm2_5,aerosol_optical_depth';
  async function getJson(url) {
    let last;
    for (let i = 0; i < 3; i++) { // first try and at most two retries
      try {
        const r = await fetch(url, { cache: 'no-store' });
        const j = await r.json();
        if (!r.ok || j.error) throw new Error(j.reason || ('HTTP ' + r.status));
        return j;
      } catch (e) { last = e; await new Promise((res) => setTimeout(res, 1500 * (i + 1))); }
    }
    throw last;
  }
  async function fetchForecast(p) {
    const base = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&timezone=auto&wind_speed_unit=kmh&forecast_days=8&past_days=31`;
    let fc;
    try { fc = await getJson(`${base}&current=${FC_CUR}&hourly=${FC_HOUR}&daily=${FC_DAY}`); }
    catch (e) { // other method: three smaller requests, merged
      const [c, h, d] = [await getJson(`${base}&current=${FC_CUR}`), await getJson(`${base}&hourly=${FC_HOUR}`), await getJson(`${base}&daily=${FC_DAY}`)];
      fc = Object.assign({}, c, { hourly: h.hourly, hourly_units: h.hourly_units, daily: d.daily, daily_units: d.daily_units, split: true });
    }
    let aq = null;
    try { aq = await getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${p.lat}&longitude=${p.lon}&timezone=auto&forecast_days=5&past_days=31&hourly=${AQ_HOUR}`); }
    catch (e) { aq = { failed: String(e.message || e) }; }
    let grid = null;
    try { grid = await fetchGrid(p); } catch (e) { grid = { failed: String(e.message || e) }; }
    return { fetched: new Date().toISOString(), fc, aq, grid };
  }
  // Our own wind and pressure map: a 12 x 12 grid of points over the regional window, 3 days hourly (144 locations in one request).
  const BOX = { zbk: [38, 96, 56, 124], egd: [26, 27, 38, 43], jlm: [26, 27, 38, 43] };
  async function fetchGrid(p) {
    const b = BOX[p.key] || [p.lat - 6, p.lon - 8, p.lat + 6, p.lon + 8], N = 12, la = [], lo = []; // 12 x 12 so the isobars of the synoptic chart are smooth enough
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { la.push((b[0] + (b[2] - b[0]) * (i + 0.5) / N).toFixed(2)); lo.push((b[1] + (b[3] - b[1]) * (j + 0.5) / N).toFixed(2)); }
    const j = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${la.join(',')}&longitude=${lo.join(',')}&hourly=wind_speed_10m,wind_direction_10m,pressure_msl&wind_speed_unit=kmh&timezone=GMT&forecast_days=3`);
    const arr = Array.isArray(j) ? j : [j];
    const pack = (a, LA, LO) => a.map((x, k) => ({ lat: +LA[k], lon: +LO[k], s: x.hourly.wind_speed_10m.map(Math.round), d: x.hourly.wind_direction_10m, p: x.hourly.pressure_msl.map(Math.round) }));
    // a second, local grid of 5 x 5 points about 50 km across, for the view around the site
    const la2 = [], lo2 = []; for (let i = 0; i < 5; i++) for (let k = 0; k < 5; k++) { la2.push((p.lat - 0.24 + i * 0.12).toFixed(2)); lo2.push((p.lon - 0.36 + k * 0.18).toFixed(2)); }
    let local = [];
    try { const j2 = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${la2.join(',')}&longitude=${lo2.join(',')}&hourly=wind_speed_10m,wind_direction_10m,pressure_msl&wind_speed_unit=kmh&timezone=GMT&forecast_days=3`); local = pack(Array.isArray(j2) ? j2 : [j2], la2, lo2); } catch (e) { local = []; }
    return { box: b, time: arr[0].hourly.time, pts: pack(arr, la, lo), local };
  }

  // ---------- derived values ----------
  function hourRows(data) {
    const h = data.fc.hourly, off = data.fc.utc_offset_seconds, aq = data.aq && data.aq.hourly ? data.aq.hourly : null;
    const aqIdx = {};
    if (aq) aq.time.forEach((t, i) => { aqIdx[t] = i; });
    return h.time.map((t, i) => {
      const a = aqIdx[t];
      return { t, at: moment(t, off), date: t.slice(0, 10), hour: +t.slice(11, 13), temp: h.temperature_2m[i], rh: h.relative_humidity_2m[i],
        rainp: h.precipitation_probability[i], rain: h.precipitation[i], code: h.weather_code[i], cloud: h.cloud_cover[i], wind: h.wind_speed_10m[i],
        gust: h.wind_gusts_10m[i], dir: h.wind_direction_10m[i], vis: h.visibility[i] == null ? null : h.visibility[i] / 1000, cape: h.cape[i], day: h.is_day[i],
        dust: a == null ? null : aq.dust[a], pm10: a == null ? null : aq.pm10[a], aod: a == null ? null : aq.aerosol_optical_depth[a] };
    });
  }
  // One hour against the thresholds: 0 good, 1 caution, 2 stop; with the reasons.
  function judgeHour(r, th, dayMax) {
    let worst = 0; const why = [];
    const val = { heat: dayMax, cold: r.temp, wind: r.wind, gust: r.gust, rainp: r.rainp, rain: r.rain, cape: r.cape, dust: r.dust, vis: r.vis };
    for (const t of th) {
      if (t.caution === undefined) continue;
      const v = val[t.key];
      if (v == null) continue;
      let lvl = 0;
      if (t.dir === 'above') lvl = v >= t.stop ? 2 : v >= t.caution ? 1 : 0;
      else lvl = v <= t.stop ? 2 : v <= t.caution ? 1 : 0;
      if (t.key === 'rainp' && r.code >= 95) lvl = 2;
      if (lvl) why.push([lvl, t.label.split(',')[0]]);
      worst = Math.max(worst, lvl);
    }
    if (r.code >= 95) { worst = 2; why.push([2, 'Thunderstorm']); }
    if (r.obsLvl) for (const [w, l] of Object.entries(r.obsLvl)) { why.push([l, w + ' (seen)']); worst = Math.max(worst, l); }
    return { lvl: worst, why };
  }
  // A day's work score from +1 (green, all good) through 0 (yellow) to -1 (red, stop), over the work hours.
  function workDays(rows, daily) {
    const th = thresholds(), start = th.find((t) => t.key === 'start').value, end = th.find((t) => t.key === 'end').value;
    return daily.time.map((d, i) => {
      const hrs = rows.filter((r) => r.date === d && r.hour >= start && r.hour < end);
      if (!hrs.length) return { date: d, score: null };
      const j = hrs.map((r) => judgeHour(r, th, daily.temperature_2m_max[i]));
      const score = 1 - j.reduce((s, x) => s + x.lvl, 0) / j.length; // 1 .. -1
      const reasons = {};
      j.forEach((x) => x.why.forEach(([l, w]) => { reasons[w] = Math.max(reasons[w] || 0, l); }));
      return { date: d, score, reasons, stopHours: j.filter((x) => x.lvl === 2).length, hours: j.length };
    });
  }
  const scoreColor = (s) => { // +1 green, 0 yellow, -1 red
    if (s == null) return '#ccc';
    const t = Math.max(-1, Math.min(1, s));
    const mix = (a, b, f) => Math.round(a + (b - a) * f);
    const [g, y, r] = [[46, 160, 67], [240, 200, 30], [210, 50, 40]];
    const [c1, c2, f] = t >= 0 ? [y, g, t] : [y, r, -t];
    return `rgb(${mix(c1[0], c2[0], f)},${mix(c1[1], c2[1], f)},${mix(c1[2], c2[2], f)})`;
  };

  // ---------- rendering ----------
  function renderHeader(data) {
    const now = new Date();
    $('#clock').innerHTML = `<b>${esc(place.name)}</b> · ${fmt(now, place.tz, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} local time`;
    const st = $('#status');
    if (!data) { st.className = 'status old'; st.textContent = 'No forecast on this device yet. Press "Fetch forecast" when there is a network.'; return; }
    const f = new Date(data.fetched), hrs = (Date.now() - f) / 3600000;
    st.className = 'status ' + (hrs < 6 ? 'fresh' : hrs < 24 ? 'aging' : 'old');
    st.innerHTML = `Forecast fetched ${fmt(f, place.tz, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} local (${age(data.fetched)})` +
      (hrs >= 24 ? '. <b>Old forecast: fetch a new one at camp.</b>' : '') + (data.aq && data.aq.failed ? ' · dust data not fetched' : '');
  }
  function renderNow(data, rows) {
    const c = data.fc.current, nowH = rows.filter((r) => r.at <= new Date()).pop() || rows[0];
    const [txt, ic] = wx(c.weather_code);
    $('#now').innerHTML = `<div class="big">${ic} ${Math.round(c.temperature_2m)}°C</div>
      <div>${esc(txt)} · feels ${Math.round(c.apparent_temperature)}°C</div>
      <div class="grid4">
        <span>Wind <b>${Math.round(c.wind_speed_10m)}</b> km/h ${compass(c.wind_direction_10m)}</span><span>Gusts <b>${Math.round(c.wind_gusts_10m)}</b> km/h</span>
        <span>Humidity <b>${c.relative_humidity_2m}</b>%</span><span>Cloud <b>${c.cloud_cover}</b>%</span>
        <span>Rain <b>${c.precipitation}</b> mm</span><span>Visibility <b>${c.visibility == null ? '–' : (c.visibility / 1000).toFixed(c.visibility < 10000 ? 1 : 0)}</b> km</span>
        <span>Dust <b>${nowH && nowH.dust != null ? Math.round(nowH.dust) : '–'}</b> µg/m³</span><span>Storm energy <b>${nowH ? Math.round(nowH.cape) : '–'}</b> J/kg</span>
      </div><div class="small">Model values for ${esc(c.time.replace('T', ' '))} local (Open-Meteo, best model for the place).</div>`;
  }
  function renderToday(rows) {
    const nowT = new Date(), next = rows.filter((r) => r.at >= new Date(nowT - 3600000)).slice(0, 24);
    $('#today').innerHTML = '<div class="hscroll"><table class="hours"><tr><th>Hour</th>' + next.map((r) => `<th class="${r.day ? '' : 'night'}">${String(r.hour).padStart(2, '0')}</th>`).join('') + '</tr>' +
      [['', (r) => wx(r.code)[1]], ['°C', (r) => Math.round(r.temp)], ['Rain %', (r) => r.rainp], ['mm', (r) => (r.rain ? r.rain.toFixed(1) : '')],
        ['Wind', (r) => Math.round(r.wind)], ['Gust', (r) => Math.round(r.gust)], ['Dir', (r) => compass(r.dir)], ['Cloud %', (r) => r.cloud], ['Hum %', (r) => r.rh],
        ['Vis km', (r) => (r.vis == null ? '' : r.vis >= 10 ? Math.round(r.vis) : r.vis.toFixed(1))], ['Dust', (r) => (r.dust == null ? '' : Math.round(r.dust))]]
        .map(([l, f]) => `<tr><th>${l}</th>` + next.map((r) => `<td class="${r.day ? '' : 'night'}">${f(r)}</td>`).join('') + '</tr>').join('') + '</table></div>';
  }
  function sunMoonFor(iso) { // iso local date of the place
    const off = (CURRENT && CURRENT.fc.utc_offset_seconds) || tzOffset(place.tz);
    const mid = moment(iso + 'T00:00', off), noon = new Date(mid.valueOf() + 12 * 3600000);
    return { sun: Astro.sunTimes(noon, place.lat, place.lon), moon: Astro.moonTimes(mid, place.lat, place.lon), phase: Astro.moonPhase(noon) };
  }
  function tzOffset(tz) { // seconds east of UTC now, from Intl (offline-safe)
    const d = new Date(), s = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d);
    const g = (t) => +s.find((p) => p.type === t).value;
    return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - d.valueOf()) / 60000) * 60;
  }
  function renderWeek(data, rows) {
    const d = data.fc.daily, today = localDate(new Date(), place.tz);
    const idx = d.time.map((t, i) => i).filter((i) => d.time[i] >= today).slice(0, 8);
    const aqMax = {};
    rows.forEach((r) => { if (r.dust != null) aqMax[r.date] = Math.max(aqMax[r.date] || 0, r.dust); });
    const visMin = {};
    rows.forEach((r) => { if (r.vis != null && r.day) visMin[r.date] = Math.min(visMin[r.date] == null ? 99 : visMin[r.date], r.vis); });
    $('#week').innerHTML = '<div class="hscroll"><table class="days"><tr><th>Day</th><th></th><th>High / low °C</th><th>Rain</th><th>Wind / gust km/h</th><th>Dust max</th><th>Vis. min km</th><th>Sun</th><th>Moon</th></tr>' +
      idx.map((i) => {
        const t = d.time[i], sm = sunMoonFor(t), [txt, ic] = wx(d.weather_code[i]);
        return `<tr><td><b>${t === today ? 'Today' : dayName(t)}</b></td><td title="${esc(txt)}">${ic}<div class="small">${esc(txt)}</div></td>
          <td><b>${Math.round(d.temperature_2m_max[i])}</b> / ${Math.round(d.temperature_2m_min[i])}</td>
          <td>${d.precipitation_probability_max[i] == null ? '–' : d.precipitation_probability_max[i] + '%'}<div class="small">${d.precipitation_sum[i]} mm</div></td>
          <td>${Math.round(d.wind_speed_10m_max[i])} / ${Math.round(d.wind_gusts_10m_max[i])} ${compass(d.wind_direction_10m_dominant[i])}</td>
          <td>${aqMax[t] == null ? '–' : Math.round(aqMax[t])}</td><td>${visMin[t] == null ? '–' : visMin[t].toFixed(visMin[t] < 10 ? 1 : 0)}</td>
          <td class="small">↑${hm(sm.sun.sunrise)}<br>↓${hm(sm.sun.sunset)}</td>
          <td class="small">${Astro.moonSvg(sm.phase.phase, 18)} ${Math.round(sm.phase.fraction * 100)}%<br>↑${hm(sm.moon.rise)} ↓${hm(sm.moon.set)}</td></tr>`;
      }).join('') + '</table></div><div class="small">Dust from the CAMS model (up to 5 days ahead). Sun and moon computed on this device.</div>';
  }
  function renderSky() { // works with no forecast at all
    const today = localDate(new Date(), place.tz), sm = sunMoonFor(today), now = new Date();
    const dl = sm.sun.sunrise && sm.sun.sunset ? (sm.sun.sunset - sm.sun.sunrise) / 3600000 : null;
    $('#sky').innerHTML = `<div class="sky"><div>☀️ Sunrise <b>${hm(sm.sun.sunrise)}</b> · Sunset <b>${hm(sm.sun.sunset)}</b>
      <div class="small">First light ${hm(sm.sun.dawn)} · last light ${hm(sm.sun.dusk)} · daylight ${dl ? Math.floor(dl) + ' h ' + Math.round((dl % 1) * 60) + ' min' : '–'}</div></div>
      <div>${Astro.moonSvg(sm.phase.phase, 40)} <b>${esc(sm.phase.name)}</b>, ${Math.round(sm.phase.fraction * 100)}% lit
      <div class="small">Moonrise ${hm(sm.moon.rise)} · moonset ${hm(sm.moon.set)}${sm.moon.alwaysUp ? ' (up all day)' : ''}${sm.moon.alwaysDown ? ' (down all day)' : ''} · moon now ${Astro.moonAltitude(now, place.lat, place.lon) > 0 ? 'above' : 'below'} the horizon</div></div></div>`;
  }
  function renderWork(data, rows) {
    const d = data.fc.daily, today = localDate(new Date(), place.tz);
    const all = workDays(rows, d).filter((w) => w.date >= today).slice(0, 8);
    const ss = sunMoonFor(today).sun.sunset;
    const target = new Date() < ss ? today : (all[1] && all[1].date); // the nearest day that still has daylight ahead
    const W = 44, H = 150, pad = 26, x0 = 40, width = x0 + all.length * W + 10, y = (s) => pad + (1 - s) / 2 * (H - 2 * pad);
    let svg = `<svg viewBox="0 0 ${width} ${H + 34}" width="100%" role="img" aria-label="Work-day chart">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${scoreColor(1)}"/><stop offset=".5" stop-color="${scoreColor(0)}"/><stop offset="1" stop-color="${scoreColor(-1)}"/></linearGradient></defs>
      <rect x="8" y="${pad}" width="14" height="${H - 2 * pad}" fill="url(#g)" rx="3"/>
      <text x="26" y="${pad + 4}" class="ax">+</text><text x="26" y="${H / 2 + 4}" class="ax">0</text><text x="26" y="${H - pad + 4}" class="ax">−</text>
      <line x1="${x0}" x2="${width - 6}" y1="${y(0)}" y2="${y(0)}" stroke="#bbb" stroke-dasharray="3 3"/>`;
    all.forEach((w, i) => {
      const cx = x0 + i * W + W / 2;
      if (w.score != null) {
        svg += `<rect x="${cx - 14}" y="${Math.min(y(0), y(w.score))}" width="28" height="${Math.max(2, Math.abs(y(w.score) - y(0)))}" fill="${scoreColor(w.score)}" rx="3"/>
          <circle cx="${cx}" cy="${y(w.score)}" r="5" fill="${scoreColor(w.score)}" stroke="#333"/>`;
      }
      svg += `<text x="${cx}" y="${H + 12}" class="dl">${w.date === today ? 'Today' : dayName(w.date).split(' ')[0]}</text><text x="${cx}" y="${H + 26}" class="dl">${+w.date.slice(8)}</text>`;
      if (w.date === target) svg += `<path d="M${cx - 7},${4} L${cx + 7},${4} L${cx},${16} Z" fill="#222"><title>Next daylight day</title></path>`;
    });
    svg += '</svg>';
    const t = all.find((w) => w.date === target) || all[0];
    const why = t && t.reasons ? Object.entries(t.reasons).sort((a, b) => b[1] - a[1]).map(([k, l]) => `${l === 2 ? '🔴' : '🟡'} ${esc(k)}`).join(' · ') : '';
    const th = thresholds();
    $('#work').innerHTML = svg + `<div>▼ ${t ? (t.date === today ? 'Today' : dayName(t.date)) : ''}: <b style="color:${scoreColor(t && t.score)}">${t && t.score != null ? (t.score >= 0 ? '+' : '') + t.score.toFixed(1) : '–'}</b> ${why || '🟢 nothing against work'}${t && t.stopHours ? ` · ${t.stopHours} of ${t.hours} work hours at stop level` : ''}</div>
      <div class="small">Score over work hours ${th.find((x) => x.key === 'start').value}:00 to ${th.find((x) => x.key === 'end').value}:00 local: each hour counts +1 when all is within limits, 0 at caution, −1 at a stop limit; the day is the average. Edit the limits below.</div>`;
  }
  function renderThresholds() {
    const th = thresholds();
    $('#thresholds').innerHTML = '<div class="hscroll"><table class="th"><tr><th>Factor</th><th>Caution</th><th>Stop</th><th></th></tr>' + th.map((t) => t.caution === undefined
      ? `<tr><td>${esc(t.label)}</td><td colspan="2"><input data-k="${t.key}" data-f="value" type="number" value="${t.value}" step="1"></td><td>${t.unit}</td></tr>`
      : `<tr><td>${esc(t.label)} <span class="small">(${t.dir})</span></td><td><input data-k="${t.key}" data-f="caution" type="number" value="${t.caution}" step="any"></td><td><input data-k="${t.key}" data-f="stop" type="number" value="${t.stop}" step="any"></td><td>${t.unit}</td></tr>`).join('') +
      '</table></div><button id="th-save">Save limits</button> <button id="th-reset" class="ghost">Back to defaults</button>' + (APP ? ' <span id="th-msg" class="small">The limits are the team\'s: a change here goes to every device at its next Sync.</span>' : '');
    $('#th-save').onclick = () => {
      const s = {};
      document.querySelectorAll('#thresholds input').forEach((i) => { (s[i.dataset.k] = s[i.dataset.k] || {})[i.dataset.f] = +i.value; });
      store.set('th', s); shareLimits(); render();
    };
    $('#th-reset').onclick = () => { store.set('th', {}); shareLimits(); renderThresholds(); render(); };
  }

  // ---------- regional window ----------
  function regional() {
    const now = new Date(), online = navigator.onLine;
    const imgTimes = store.get('img', {});
    const R = place.key === 'zbk'
      ? { sat: { url: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=Himawari_AHI_Band13_Clean_Infrared,Coastlines_15m&STYLES=&FORMAT=image/jpeg&CRS=EPSG:4326&BBOX=38,96,56,124&WIDTH=640&HEIGHT=412', box: [38, 96, 56, 124], credit: 'Himawari-9 infrared (JMA), via NASA GIBS; colder cloud tops are greener' },
          syn: { list: 'https://www.jma.go.jp/bosai/weather_map/data/list.json', base: 'https://www.jma.go.jp/bosai/weather_map/data/png/', credit: 'Surface analysis of Asia, Japan Meteorological Agency (ASAS)' } }
      : { sat: { url: 'https://view.eumetsat.int/geoserver/ows?service=WMS&request=GetMap&version=1.3.0&layers=mtg_fd:rgb_geocolour&styles=&format=image/jpeg&crs=EPSG:4326&bbox=30.6,31.9,35.9,36.8&width=560&height=606', box: [30.6, 31.9, 35.9, 36.8], credit: 'Clouds from Meteosat-12 (natural colour by day, infrared at night), Cyprus to Amman, © EUMETSAT' },
          syn: { url: 'https://opendata.dwd.de/weather/charts/analysis/Z__C_EDZW_LATEST_nwv01%2Cico_p00_nh_N_000000_999999_LATEST_WV11.png', credit: 'Sea-level pressure, northern hemisphere, ICON model analysis, Deutscher Wetterdienst' } };
    const mark = (b) => `<span class="pin" style="left:${(place.lon - b[1]) / (b[3] - b[1]) * 100}%;top:${(b[2] - place.lat) / (b[2] - b[0]) * 100}%"><span class="pinlab">${esc(place.key === 'zbk' ? 'ZBK' : place.name)}</span></span>`;
    const stamp = (k) => (imgTimes[place.key + k] ? `image fetched ${fmt(new Date(imgTimes[place.key + k]), place.tz, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} local (${age(imgTimes[place.key + k])})` : 'not fetched yet');
    const tab = store.get('tab', 'map');
    let body = '';
    if (tab === 'sat') body = `<div class="pic">${online ? `<img id="satimg" src="${R.sat.url}&_=${Math.floor(now / 600000)}" alt="satellite image">` : `<img id="satimg" src="${R.sat.url}" alt="satellite image (saved copy)">`}${outline(R.sat.box)}${mark(R.sat.box)}</div><div class="small">${esc(R.sat.credit)} · ${stamp('sat')}</div>`;
    if (tab === 'syn') body = mapPanel('syn') + `<div class="small">Official charts (whole region, open in a new page): ${place.key === 'zbk' ? '<a href="https://www.jma.go.jp/bosai/weather_map/" target="_blank" rel="noopener">Japan Meteorological Agency, Asia</a>' : '<a href="https://opendata.dwd.de/weather/charts/analysis/Z__C_EDZW_LATEST_nwv01%2Cico_p00_nh_N_000000_999999_LATEST_WV11.png" target="_blank" rel="noopener">Deutscher Wetterdienst, northern hemisphere</a>'}</div>`;
    if (tab === 'map' || tab === 'wind') body = mapPanel();
    $('#regional').innerHTML = `<div class="tabs">${[['map', 'Map'], ['sat', 'Satellite'], ['syn', 'Synoptic chart']].map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>${body}`;
    document.querySelectorAll('#regional [data-tab]').forEach((b) => { b.onclick = () => { store.set('tab', b.dataset.tab); regional(); }; });
    const stampOk = (k) => () => { if (navigator.onLine) { const t = store.get('img', {}); if (!t[place.key + k] || Date.now() - new Date(t[place.key + k]) > 300000) { t[place.key + k] = new Date().toISOString(); store.set('img', t); } } };
    const si = $('#satimg'); if (si) si.onload = stampOk('sat');
    if ($('#wmap')) mapInit(R, tab === 'syn' ? 'syn' : 'map');
  }

  // Coast, borders and lakes of our base map drawn over a satellite picture; the picture is in plain latitude and longitude, so they fit.
  function outline(b) {
    const bm = BASEMAPS[regionOf(place)]; if (!bm) return '';
    const W = 1000, H = 1000, X = (lon) => ((lon - b[1]) / (b[3] - b[1]) * W).toFixed(1), Y = (lat) => ((b[2] - lat) / (b[2] - b[0]) * H).toFixed(1);
    const pl = (c) => c.map((q) => X(q[1]) + ',' + Y(q[0])).join(' ');
    const rg = bm.regional;
    return `<svg class="satline" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${(rg.coast || []).map((c) => `<polyline points="${pl(c)}" stroke="#ffe680" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>`).join('')}${rg.borders.map((c) => `<polyline points="${pl(c)}" stroke="#ffb3e6" stroke-width="1.2" stroke-dasharray="5 4" fill="none" vector-effect="non-scaling-stroke"/>`).join('')}${rg.lakes.map((c) => `<polygon points="${pl(c.c)}" stroke="#9fd0ff" stroke-width="1.2" fill="none" vector-effect="non-scaling-stroke"/>`).join('')}</svg>`;
  }
  function windTime(k) {
    const g = CURRENT && CURRENT.grid; if (!g || !g.time) return '';
    const t = new Date(g.time[k] + 'Z');
    return `${fmt(t, place.tz, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} local time`;
  }
  // The map: OpenStreetMap as the base (owner, 2026-12-19), the sites marked, and the spatial data laid over it:
  // wind arrows and sea-level pressure from the fetched forecast, and the satellite cloud image as a see-through layer.
  let MAP = null;
  function mapPanel(mode) {
    const g = CURRENT && CURRENT.grid, L0 = store.get('layers', { wind: true, pres: true, cloud: false });
    const ck = (k, l) => `<label><input type="checkbox" data-layer="${k}" ${L0[k] ? 'checked' : ''}> ${l}</label>`;
    let slider = '';
    if (g && g.pts) {
      const nowIdx = Math.max(0, g.time.findIndex((t) => new Date(t + 'Z') >= new Date(Date.now() - 1800000)));
      const k = Math.max(nowIdx, Math.min(store.get('wh', nowIdx), g.time.length - 1));
      slider = `<input id="wslider" type="range" min="${nowIdx}" max="${g.time.length - 1}" value="${k}" style="width:100%"><div><b id="wtime">${windTime(k)}</b></div>`;
    }
    if (mode === 'syn') return `<div id="wmap" class="wmap"></div>${slider}<div class="small">${g && g.pts ? 'Our own synoptic chart of the region: lines of equal sea-level pressure (isobars) every 4 hPa (2 when the pressure differs little across the region), drawn on this device from the fetched forecast; H marks high pressure (usually settled weather), L low pressure (cloud, wind, rain more likely). Wind blows roughly along the isobars and is stronger where they lie close together. Move the slider for the next 3 days.' : 'Fetch a forecast to draw the synoptic chart.'}</div>`;
    return `<div id="wmap" class="wmap"></div>${slider}<div class="layers">${ck('wind', 'Wind')} ${ck('pres', 'Pressure')} ${ck('cloud', 'Clouds (satellite)')}</div>
      <div class="small">${g && g.pts ? 'Wind at 10 m in km/h: the arrow points where the wind blows (green under 15, yellow under 30, orange under 45, red 45 and more); pressure at sea level in hPa. From the forecast fetched with the rest; move the slider for the next 3 days. Zoom out for the regional picture, in for the site.' : 'Fetch a forecast to lay the wind and pressure over the map.'} Base map: our own drawing of OpenStreetMap data with English names; it is on the device, so it works with no network.</div>`;
  }
  // Our own base map (owner, 2026-12-19): OpenStreetMap data with English names, drawn on the device from basemap_<region>.json,
  // so it needs no network and no map tiles. Regional features at small scales, the local detail when zoomed in to the sites.
  const BASEMAPS = {};
  const regionOf = (p) => (p.key === 'zbk' ? 'mn' : 'il');
  async function loadBasemap(r) { if (!BASEMAPS[r]) { try { BASEMAPS[r] = await (await fetch(`basemap_${r}.json`)).json(); } catch (e) { BASEMAPS[r] = null; } } return BASEMAPS[r]; }
  function drawBasemap(map) {
    const bm = BASEMAPS[regionOf(place)];
    map.attributionControl.addAttribution('Base map: own drawing of <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> data (ODbL)');
    if (!bm) return;
    const cv = L.canvas({ padding: 0.3 });
    const ROAD = { 1: ['#e39b2d', 3], 2: ['#efc06a', 2], 3: ['#b9b2a6', 1.3], 4: ['#c7b48f', 1] };
    const group = (lv, isLocal) => {
      const g = L.layerGroup();
      for (const l of lv.lakes) g.addLayer(L.polygon(l.c, { renderer: cv, stroke: true, color: '#7fb0d8', weight: 0.8, fillColor: '#aacde9', fillOpacity: 1, interactive: false }));
      for (const r of lv.rivers) g.addLayer(L.polyline(r.c, { renderer: cv, color: '#5b9bd5', weight: isLocal ? (r.w === 2 ? 2.5 : 1) : 1.6, interactive: false }));
      for (const r of lv.roads) { const [c, w] = ROAD[r.k] || ROAD[3]; g.addLayer(L.polyline(r.c, { renderer: cv, color: c, weight: isLocal ? w : Math.max(1, w - 1), dashArray: r.k === 4 ? '4 3' : null, interactive: false })); }
      for (const c of lv.coast || []) g.addLayer(L.polyline(c, { renderer: cv, color: '#6d9cc6', weight: 1.2, interactive: false }));
      for (const b of lv.borders) g.addLayer(L.polyline(b, { renderer: cv, color: '#8b5fa8', weight: 1.6, dashArray: '6 4', interactive: false }));
      return g;
    };
    const reg = group(bm.regional, false), loc = group(bm.local, true), labels = L.layerGroup().addTo(map);
    const MINZ = { city: 0, town: 6, village: 9, hamlet: 11, isolated_dwelling: 12, locality: 12 };
    const RANK = { city: 0, town: 1, village: 2, hamlet: 3, isolated_dwelling: 4, locality: 4 };
    const pop = (p) => +String(p.p || '0').replace(/[^0-9]/g, '') || 0;
    // Labels that would overlap one already placed are left out; the sites first, then cities, towns, villages, by population.
    const putLabels = () => {
      labels.clearLayers();
      const z = map.getZoom(), lv = z >= 8 ? bm.local : bm.regional, size = map.getSize(), taken = [];
      const free = (pt, w, h) => { const r = [pt.x - 4, pt.y - h / 2, pt.x + w, pt.y + h / 2]; if (r[2] < 0 || r[0] > size.x || r[3] < 0 || r[1] > size.y) return false; if (taken.some((t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1])) return false; taken.push(r); return true; };
      for (const st of place.sites || []) { const pt = map.latLngToContainerPoint([st.lat, st.lon]); const w = st.name.length * 7.5 + 20; taken.push(st.side === 'w' ? [pt.x - w, pt.y - 10, pt.x + 8, pt.y + 10] : [pt.x - 8, pt.y - 10, pt.x + w, pt.y + 10]); }
      const list = lv.places.filter((p) => p.n).sort((a, b) => (RANK[a.k] ?? 5) - (RANK[b.k] ?? 5) || pop(b) - pop(a));
      for (const p of list) {
        const fs = p.k === 'city' ? 8.2 : p.k === 'town' ? 7.6 : 7;
        if (!free(map.latLngToContainerPoint(p.c), p.n.length * fs + 10, 16)) continue;
        labels.addLayer(L.marker(p.c, { interactive: false, icon: L.divIcon({ className: 'bml bml-' + p.k, html: `<i></i>${esc(p.n)}`, iconSize: null, iconAnchor: [3, 3] }) }));
      }
      if (z >= 10) for (const p of lv.peaks) { const t = `▲ ${p.n}${p.e ? ' ' + p.e + ' m' : ''}`; if (free(map.latLngToContainerPoint(p.c), t.length * 6.5, 14)) labels.addLayer(L.marker(p.c, { interactive: false, icon: L.divIcon({ className: 'bml bml-peak', html: esc(t), iconSize: null }) })); }
      for (const l of lv.lakes) if (l.n) { const la = l.c.reduce((a, q) => a + q[0], 0) / l.c.length, lo = l.c.reduce((a, q) => a + q[1], 0) / l.c.length; if (free(map.latLngToContainerPoint([la, lo]), l.n.length * 7.5, 14)) labels.addLayer(L.marker([la, lo], { interactive: false, icon: L.divIcon({ className: 'bml bml-river', html: esc(l.n), iconSize: null }) })); }
      const named = {};
      const ctr = map.getCenter(), bnd = map.getBounds();
      for (const r of lv.rivers) if (r.n && r.w === 2 && !named[r.n]) { const vis = r.c.filter((q) => bnd.contains(q)); if (!vis.length) continue; const m = vis.reduce((a, q) => (Math.hypot(q[0] - ctr.lat, q[1] - ctr.lng) < Math.hypot(a[0] - ctr.lat, a[1] - ctr.lng) ? q : a), vis[0]); if (free(map.latLngToContainerPoint(m), r.n.length * 7, 14)) { named[r.n] = 1; labels.addLayer(L.marker(m, { interactive: false, icon: L.divIcon({ className: 'bml bml-river', html: esc(r.n), iconSize: null }) })); } }
    };
    const swap = () => { if (map.getZoom() >= 8) { map.removeLayer(reg); loc.addTo(map); } else { map.removeLayer(loc); reg.addTo(map); } putLabels(); };
    map.on('zoomend', swap); map.on('moveend', putLabels); swap();
  }
  // Isobars: the grid's sea-level pressure is smoothed (over high, cold ground it is noisy from point to point),
  // refined four times by bilinear interpolation, then traced by marching squares. Every 4 hPa, or 2 when the range is small.
  function isobars(g, k) {
    const N = Math.round(Math.sqrt(g.pts.length)), lat0 = g.pts[0].lat, lat1 = g.pts[(N - 1) * N].lat, lon0 = g.pts[0].lon, lon1 = g.pts[N - 1].lon;
    let F = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => g.pts[i * N + j].p[k]));
    for (let pass = 0; pass < 2; pass++) F = F.map((row, i) => row.map((_, j) => { let s = 0, n = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const r = F[i + a]; if (r && r[j + b] != null) { const w = a || b ? 1 : 2; s += r[j + b] * w; n += w; } } return s / n; }));
    const R = 4, M = (N - 1) * R + 1, la = (i) => lat0 + (lat1 - lat0) * i / (M - 1), lo = (j) => lon0 + (lon1 - lon0) * j / (M - 1);
    const G = Array.from({ length: M }, (_, i) => Array.from({ length: M }, (_, j) => { const y = i / R, x = j / R, i0 = Math.min(N - 2, Math.floor(y)), j0 = Math.min(N - 2, Math.floor(x)), ty = y - i0, tx = x - j0;
      return F[i0][j0] * (1 - ty) * (1 - tx) + F[i0][j0 + 1] * (1 - ty) * tx + F[i0 + 1][j0] * ty * (1 - tx) + F[i0 + 1][j0 + 1] * ty * tx; }));
    const flat = G.flat(), mn = Math.min(...flat), mx = Math.max(...flat), step = mx - mn < 12 ? 2 : 4, lines = {};
    for (let L0 = Math.ceil(mn / step) * step; L0 <= mx; L0 += step) {
      const segs = [];
      for (let i = 0; i < M - 1; i++) for (let j = 0; j < M - 1; j++) {
        const v = [G[i][j], G[i][j + 1], G[i + 1][j + 1], G[i + 1][j]].map((x) => (x === L0 ? x + 1e-6 : x));
        const c = [[la(i), lo(j)], [la(i), lo(j + 1)], [la(i + 1), lo(j + 1)], [la(i + 1), lo(j)]], pts = [];
        for (let e = 0; e < 4; e++) { const a = v[e], b = v[(e + 1) % 4]; if ((a - L0) * (b - L0) < 0) { const t = (L0 - a) / (b - a), p0 = c[e], p1 = c[(e + 1) % 4]; pts.push([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]); } }
        if (pts.length === 2) segs.push(pts);
        else if (pts.length === 4) { const mid = (v[0] + v[1] + v[2] + v[3]) / 4; if ((mid - L0) * (v[0] - L0) > 0) segs.push([pts[0], pts[1]], [pts[2], pts[3]]); else segs.push([pts[0], pts[3]], [pts[1], pts[2]]); }
      }
      lines[L0] = segs;
    }
    const ext = [];
    for (let i = 1; i < N - 1; i++) for (let j = 1; j < N - 1; j++) {
      const v = F[i][j], nb = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) nb.push(F[i + a][j + b]);
      if (nb.every((x) => v > x)) ext.push(['H', g.pts[i * N].lat, g.pts[j].lon, Math.round(v)]); else if (nb.every((x) => v < x)) ext.push(['L', g.pts[i * N].lat, g.pts[j].lon, Math.round(v)]);
    }
    return { lines, ext, step };
  }
  function mapInit(R, mode) {
    if (MAP) { MAP.remove(); MAP = null; }
    const L0 = mode === 'syn' ? { wind: false, pres: false, cloud: false } : store.get('layers', { wind: true, pres: true, cloud: false });
    MAP = L.map('wmap', { zoomControl: true });
    const gb = CURRENT && CURRENT.grid && CURRENT.grid.box;
    if (mode === 'syn' && gb) MAP.fitBounds([[gb[0], gb[1]], [gb[2], gb[3]]]); else MAP.setView([place.lat, place.lon], { zbk: 9, egd: 11, jlm: 10 }[place.key] || 9);
    drawBasemap(MAP);
    const syn = L.layerGroup().addTo(MAP);
    const drawSyn = (k) => {
      syn.clearLayers();
      const g = CURRENT && CURRENT.grid; if (mode !== 'syn' || !g || !g.pts) return;
      const { lines, ext } = isobars(g, k);
      for (const [lv, segs] of Object.entries(lines)) {
        const bold = +lv % 20 === 0;
        for (const s of segs) syn.addLayer(L.polyline(s, { color: '#1f3f8f', weight: bold ? 2.2 : 1.3, interactive: false }));
        const lab = segs.slice().sort((a, b) => a[0][1] - b[0][1])[Math.floor(segs.length * 0.7)]; // one label per line, toward the east
        if (lab) syn.addLayer(L.marker(lab[0], { interactive: false, icon: L.divIcon({ className: 'isolab', html: lv, iconSize: null }) }));
      }
      for (const [t, a, b, v] of ext) syn.addLayer(L.marker([a, b], { interactive: false, icon: L.divIcon({ className: 'hl hl-' + t, html: `${t}<small>${v}</small>`, iconSize: null }) }));
    };
    const cloud = place.key === 'zbk'
      ? L.tileLayer.wms('https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi', { layers: 'Himawari_AHI_Band13_Clean_Infrared', format: 'image/png', transparent: true, opacity: 0.55, attribution: 'Himawari (JMA) via NASA GIBS' })
      : L.tileLayer.wms('https://view.eumetsat.int/geoserver/ows', { layers: 'mtg_fd:rgb_geocolour', format: 'image/png', transparent: true, opacity: 0.55, version: '1.3.0', attribution: '© EUMETSAT' });
    if (L0.cloud) cloud.addTo(MAP);
    if (mode === 'syn') L.marker([place.lat, place.lon], { icon: L.divIcon({ className: 'site', html: `<span class="sdot"></span><span class="slab">${esc(place.key === 'zbk' ? 'ZBK' : place.name)}</span>`, iconSize: [12, 12], iconAnchor: [6, 6] }) }).addTo(MAP);
    else for (const s of place.sites || []) L.marker([s.lat, s.lon], { icon: L.divIcon({ className: 'site', html: `<span class="sdot"></span><span class="slab ${s.side === 'w' ? 'w' : ''}">${esc(s.name)}</span>`, iconSize: [12, 12], iconAnchor: [6, 6] }) }).addTo(MAP);
    const wind = L.layerGroup(), pres = L.layerGroup();
    const col = (s) => (s < 15 ? '#2e9e44' : s < 30 ? '#c9a400' : s < 45 ? '#e07b00' : '#d0302b');
    const draw = (k) => {
      wind.clearLayers(); pres.clearLayers();
      const g = CURRENT && CURRENT.grid; if (!g || !g.pts) return;
      const N = Math.round(Math.sqrt(g.pts.length)), th = N > 6 ? 2 : 1; // every other point of the 12 x 12 grid for the arrows
      const all = g.pts.filter((x, n) => Math.floor(n / N) % th === 0 && (n % N) % th === 0).map((x) => [x, 'r']).concat((g.local || []).map((x) => [x, 'l']));
      const ps = g.pts.map((x) => x.p[k]), pmax = Math.max(...ps), pmin = Math.min(...ps);
      for (const [pt, kind] of all) {
        const s = pt.s[k], d = pt.d[k];
        const svg = `<svg width="44" height="44" viewBox="-22 -22 44 44"><g transform="rotate(${d + 180})"><line x1="0" y1="14" x2="0" y2="-12" stroke="${col(s)}" stroke-width="4"/><path d="M-7,-8 L0,-18 L7,-8 Z" fill="${col(s)}" stroke="#222" stroke-width=".8"/></g></svg><span class="wlab">${s}</span>`;
        wind.addLayer(L.marker([pt.lat, pt.lon], { interactive: false, icon: L.divIcon({ className: 'warrow ' + kind, html: svg, iconSize: [44, 44], iconAnchor: [22, 22] }) }));
        if (kind === 'r') pres.addLayer(L.marker([pt.lat, pt.lon], { interactive: false, icon: L.divIcon({ className: 'plab', html: `${pt.p[k]}${pt.p[k] === pmax ? ' H' : pt.p[k] === pmin ? ' L' : ''}`, iconSize: [70, 16], iconAnchor: [35, -18] }) }));
      }
    };
    const sl = $('#wslider'), k0 = sl ? +sl.value : 0;
    draw(k0); drawSyn(k0);
    if (L0.wind) wind.addTo(MAP);
    if (L0.pres) pres.addTo(MAP);
    // the regional arrows at small scales, the local ones when zoomed in to the site
    const zoomCls = () => { const el = $('#wmap'); if (el) { el.classList.toggle('zin', MAP.getZoom() >= 8); } };
    MAP.on('zoomend', zoomCls); zoomCls();
    if (sl) sl.oninput = () => { store.set('wh', +sl.value); draw(+sl.value); drawSyn(+sl.value); $('#wtime').textContent = windTime(+sl.value); };
    document.querySelectorAll('#regional [data-layer]').forEach((c) => { c.onchange = () => {
      const st = store.get('layers', { wind: true, pres: true, cloud: false }); st[c.dataset.layer] = c.checked; store.set('layers', st);
      const lay = { wind, pres, cloud }[c.dataset.layer]; if (c.checked) lay.addTo(MAP); else MAP.removeLayer(lay); }; });
  }

  // ---------- sky observations by the Admin (owner, 2026-12-19): photos and a description that the forecast takes into account ----------
  // Kept in IndexedDB on the device (photos are too large for localStorage). The quick choices are what the tool reads;
  // the photos and the free description are the record (and the team's evidence for later checks of the forecast).
  let OBS = [];
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('pdaw', 1); r.onupgradeneeded = () => r.result.createObjectStore('obs', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const idbTx = async (mode, fn) => { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('obs', mode), st = tx.objectStore('obs'), out = fn(st); tx.oncomplete = () => res(out && out.result); tx.onerror = () => rej(tx.error); }); };
  const loadObs = async () => { try { OBS = (await idbTx('readonly', (s) => s.getAll())) || []; } catch (e) { OBS = []; } OBS.sort((a, b) => b.t.localeCompare(a.t)); };
  const OBS_CHOICES = {
    cloud: [['none', 'No cloud'], ['cu', 'Fair-weather cumulus (small, flat-based)'], ['tcu', 'Towering cumulus (growing tall)'], ['cb', 'Thunder clouds (cumulonimbus, anvil)'], ['ci', 'High thin cloud (cirrus)'], ['st', 'Grey layer (stratus, overcast)'], ['fog', 'Fog or low cloud on the ground']],
    precip: [['none', 'None'], ['drizzle', 'Drizzle'], ['rain', 'Rain'], ['heavy', 'Heavy rain'], ['hail', 'Hail'], ['snow', 'Snow']],
    wind: [['calm', 'Calm'], ['light', 'Light (leaves move)'], ['moderate', 'Moderate (dust and paper lift)'], ['strong', 'Strong (hard to work on sieves, sheets flap)'], ['gale', 'Gale (hard to walk)']],
    dust: [['none', 'Clear air'], ['haze', 'Haze'], ['blowing', 'Blowing dust'], ['storm', 'Dust storm']],
  };
  // What a seen sky does to the next hours: [what it raises, level 1 caution or 2 stop, for how many hours]
  function obsEffects(o) {
    const e = [];
    if (o.cloud === 'cb' || o.thunder) e.push(['Thunderstorm', 2, 3]);
    else if (o.cloud === 'tcu') e.push(['Thunderstorm', 1, 3]);
    if (o.cloud === 'fog') e.push(['Visibility', 2, 2]);
    if (o.precip === 'heavy' || o.precip === 'hail') e.push(['Rain', 2, 2]); else if (o.precip === 'rain') e.push(['Rain', 1, 2]); else if (o.precip === 'drizzle' || o.precip === 'snow') e.push(['Rain', 1, 1]);
    if (o.wind === 'gale') e.push(['Wind', 2, 3]); else if (o.wind === 'strong') e.push(['Wind', 1, 3]);
    if (o.dust === 'storm') e.push(['Dust', 2, 6]); else if (o.dust === 'blowing') e.push(['Dust', 1, 3]); else if (o.dust === 'haze') e.push(['Visibility', 1, 3]);
    if (o.vis !== '' && o.vis != null) { const th = thresholds().find((t) => t.key === 'vis'); const v = +o.vis; if (v <= th.stop) e.push(['Visibility', 2, 2]); else if (v <= th.caution) e.push(['Visibility', 1, 2]); }
    return e;
  }
  // Apply the latest observation of the last 6 hours to the hourly rows: raised levels for the next hours, and the
  // thermometer's difference from the model added to the temperature, fading out over 6 hours.
  function applyObs(rows) {
    const o = OBS.find((x) => x.place === place.key && Date.now() - new Date(x.t) < 6 * 3600000);
    if (!o) return null;
    const t0 = new Date(o.t), eff = obsEffects(o);
    let bias = null;
    if (o.temp !== '' && o.temp != null) { const near = rows.reduce((a, r) => (Math.abs(r.at - t0) < Math.abs(a.at - t0) ? r : a), rows[0]); bias = +o.temp - near.temp; }
    rows.forEach((r) => {
      const dh = (r.at - t0) / 3600000;
      if (dh < -1) return;
      for (const [w, l, h] of eff) if (dh < h) { r.obsLvl = r.obsLvl || {}; r.obsLvl[w] = Math.max(r.obsLvl[w] || 0, l); }
      if (bias != null && dh < 6) { r.temp = r.temp + bias * (1 - Math.max(0, dh) / 6); r.tempAdj = true; }
    });
    return { o, eff, bias };
  }
  async function shrink(file) { // photo to at most 1600 pixels on the long side, JPEG, so the device keeps a season of them
    const img = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }
  function renderObs() {
    const admin = isAdmin(), el = $('#obs');
    $('#obs-sec').style.display = admin || OBS.some((x) => x.place === place.key) ? '' : 'none';
    const sel = (n) => `<select name="${n}">${OBS_CHOICES[n].map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>`;
    const mine = OBS.filter((x) => x.place === place.key).slice(0, 10);
    const cur = applyObs(CURRENT ? hourRows(CURRENT) : []);
    el.innerHTML = (cur ? `<div class="adj">The forecast now takes into account the observation of ${hm(new Date(cur.o.t))}: ${cur.eff.length ? cur.eff.map(([w, l, h]) => `${l === 2 ? '🔴' : '🟡'} ${esc(w)} for ${h} h`).join(' · ') : 'nothing against work'}${cur.bias != null ? ` · temperature ${cur.bias >= 0 ? '+' : ''}${cur.bias.toFixed(1)}°C against the model, fading over 6 h` : ''}.</div>` : '') +
      (admin ? `<form id="obsform" class="obsform">
        <span>Photos</span><input name="photos" type="file" accept="image/*" capture="environment" multiple>
        <span>Cloud cover</span><select name="okta">${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}">${n}/8${n === 0 ? ' clear' : n === 8 ? ' overcast' : ''}</option>`).join('')}</select>
        <span>Cloud type</span>${sel('cloud')}<span>Falling now</span>${sel('precip')}
        <span>Thunder</span><label><input type="checkbox" name="thunder"> heard thunder or saw lightning</label>
        <span>Wind</span>${sel('wind')}<span>Dust</span>${sel('dust')}
        <span>Visibility</span><span><input name="vis" type="number" step="0.1" min="0" style="width:80px"> km (to the farthest thing you can see; optional)</span>
        <span>Thermometer</span><span><input name="temp" type="number" step="0.1" style="width:80px"> °C in the shade (optional)</span>
        <span>Description</span><textarea name="note" placeholder="What you see: clouds building in the west, wind turning, dust on the horizon..."></textarea>
        <span></span><span><button type="submit">Save observation</button> <span id="obsmsg" class="small"></span></span></form>` : '<p class="small">Only the Admin or the PI records sky observations.</p>') +
      (mine.length ? '<h3 class="small">Recent observations</h3>' + mine.map((o) => `<div class="obsitem"><b>${fmt(new Date(o.t), place.tz, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b> local · ${esc(o.by || 'Admin')} · cloud ${o.okta}/8 ${esc((OBS_CHOICES.cloud.find((c) => c[0] === o.cloud) || ['', ''])[1])}${o.precip !== 'none' ? ' · ' + esc(o.precip) : ''}${o.thunder ? ' · thunder' : ''} · wind ${esc(o.wind)} · ${esc((OBS_CHOICES.dust.find((c) => c[0] === o.dust) || ['', ''])[1])}${o.vis !== '' ? ' · vis ' + o.vis + ' km' : ''}${o.temp !== '' ? ' · ' + o.temp + '°C' : ''}
        ${o.model ? `<div class="small">Model at that hour: ${Math.round(o.model.temp)}°C, cloud ${o.model.cloud}% (${Math.round(o.model.cloud / 12.5)}/8), ${esc(wx(o.model.code)[0])}</div>` : ''}${o.note ? `<div>${esc(o.note)}</div>` : ''}
        <div class="thumbs">${(o.photos || []).map((ph) => `<img src="${ph}" alt="sky photo">`).join('')}</div>${admin ? `<button class="ghost" data-del="${o.id}">Delete</button>` : ''}</div>`).join('') +
        '<div class="save"><button id="obs-save" class="ghost">Save observations with photos (JSON)</button></div>' : '');
    const f = $('#obsform');
    if (f) f.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(f), msg = $('#obsmsg'); msg.textContent = 'Saving…';
      try {
        const photos = []; for (const file of f.photos.files) photos.push(await shrink(file));
        const t = new Date().toISOString(), rows = CURRENT ? hourRows(CURRENT) : [];
        const near = rows.length ? rows.reduce((a, r) => (Math.abs(r.at - new Date(t)) < Math.abs(a.at - new Date(t)) ? r : a), rows[0]) : null;
        const o = { id: place.key + '-' + t, place: place.key, t, by: (APP && ctx().person) || 'Admin or PI', okta: +fd.get('okta'), cloud: fd.get('cloud'), precip: fd.get('precip'), thunder: !!fd.get('thunder'),
          wind: fd.get('wind'), dust: fd.get('dust'), vis: fd.get('vis'), temp: fd.get('temp'), note: fd.get('note').trim(), photos,
          model: near ? { temp: near.temp, cloud: near.cloud, code: near.code, at: near.t } : null };
        await idbTx('readwrite', (s) => s.put(o)); await loadObs(); render();
      } catch (e) { msg.textContent = 'Not saved: ' + (e.message || e); }
    };
    document.querySelectorAll('#obs [data-del]').forEach((b) => { b.onclick = async () => { await idbTx('readwrite', (s) => s.delete(b.dataset.del)); await loadObs(); render(); }; });
    const sv = $('#obs-save');
    if (sv) sv.onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(OBS.filter((x) => x.place === place.key), null, 1)], { type: 'application/json' })); a.download = `PDA_sky_${place.key}_${localDate(new Date(), place.tz)}.json`; a.click(); };
  }

  // ---------- climate outlook ----------
  function renderClimate() {
    const el = $('#climate');
    if (!CLIMATE) { el.textContent = 'Climate file not loaded.'; return; }
    const m = +(store.get('cmonth', 8)), P = CLIMATE.places[place.key];
    const y = 2027, first = Date.UTC(y, m - 1, 1), n = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const doy = (d) => Math.round((d - Date.UTC(y, 0, 1)) / 86400000) + 1;
    const rows = []; for (let i = 0; i < n; i++) rows.push(P.rows[doy(first + i * 86400000) - 1]);
    const c = Object.fromEntries(P.cols.map((k, i) => [k, i]));
    const tmin = Math.min(...rows.map((r) => r[c.tn10])) - 2, tmax = Math.max(...rows.map((r) => r[c.tx90])) + 2;
    const W = 12, H = 160, x0 = 30, width = x0 + n * W + 6, yy = (t) => 8 + (tmax - t) / (tmax - tmin) * (H - 16);
    const band = (lo, hi, col) => `<path d="M${rows.map((r, i) => `${x0 + i * W + W / 2},${yy(r[c[hi]])}`).join(' L')} L${rows.map((r, i) => `${x0 + i * W + W / 2},${yy(r[c[lo]])}`).reverse().join(' L')} Z" fill="${col}" opacity=".35"/>`;
    const line = (k, col) => `<polyline fill="none" stroke="${col}" stroke-width="2" points="${rows.map((r, i) => `${x0 + i * W + W / 2},${yy(r[c[k]])}`).join(' ')}"/>`;
    let ticks = ''; for (let t = Math.ceil(tmin / 5) * 5; t <= tmax; t += 5) ticks += `<text x="2" y="${yy(t) + 4}" class="ax">${t}°</text><line x1="${x0}" x2="${width}" y1="${yy(t)}" y2="${yy(t)}" stroke="#eee"/>`;
    // bars scaled to the month's largest value (owner, 2026-12-19: low values must still show), the largest written beside them
    const bars = (k, col, top) => { const mx = Math.max(5, ...rows.map((r) => r[c[k]] || 0)), f = 30 / mx;
      return rows.map((r, i) => `<rect x="${x0 + i * W + 1}" y="${top + 30 - Math.max(1, (r[c[k]] || 0) * f)}" width="${W - 2}" height="${Math.max(1, (r[c[k]] || 0) * f)}" fill="${col}"><title>${r[c[k]]}%</title></rect>`).join('') + `<text x="${width - 2}" y="${top + 8}" class="ax" text-anchor="end">top ${mx}%</text>`; };
    const days = rows.map((r, i) => (i % 5 === 0 ? `<text x="${x0 + i * W + W / 2}" y="${H + 80}" class="dl">${i + 1}</text>` : '')).join('');
    const svg = `<svg viewBox="0 0 ${width} ${H + 86}" width="100%">${ticks}${band('tx10', 'tx90', '#d9534f')}${band('tn10', 'tn90', '#337ab7')}${line('tx50', '#c9302c')}${line('tn50', '#286090')}
      ${bars('wet', '#2b7bb9', H + 2)}${bars('dust', '#b8860b', H + 36)}<text x="2" y="${H + 26}" class="ax">rain</text><text x="2" y="${H + 60}" class="ax">dust</text>${days}</svg>`;
    const avg = (k) => rows.reduce((s, r) => s + r[c[k]], 0) / n;
    const monthName = new Date(first).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
    el.innerHTML = `<label>Month <select id="cmonth">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i + 1 === m ? 'selected' : ''}>${new Date(Date.UTC(2027, i, 1)).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })}</option>`).join('')}</select></label>
      <p><b>${monthName} 2027 at ${esc(place.name)}: what the last 30 years (${esc(CLIMATE.years)}) make likely.</b> This is a climate outlook, not a forecast.</p>${svg}
      <div class="small">Red band: highest temperature of the day, the middle 80% of years (line: the typical value). Blue: lowest temperature. Blue bars: chance of a day with 1 mm of rain or more; brown bars: chance of a dusty or hazy day (aerosol depth over 0.4). Each row of bars is scaled to its own highest value, written at its right ("top 40%"), so that small chances still show.</div>
      <div class="hscroll"><table class="days"><tr><th></th><th>Typical</th><th>Cool year</th><th>Hot year</th></tr>
      <tr><td>Highest of the day</td><td>${avg('tx50').toFixed(0)}°C</td><td>${avg('tx10').toFixed(0)}°C</td><td>${avg('tx90').toFixed(0)}°C</td></tr>
      <tr><td>Lowest of the day</td><td>${avg('tn50').toFixed(0)}°C</td><td>${avg('tn10').toFixed(0)}°C</td><td>${avg('tn90').toFixed(0)}°C</td></tr>
      <tr><td>Strongest wind of the day</td><td>${avg('wx50').toFixed(0)} km/h</td><td></td><td>${avg('wx90').toFixed(0)} km/h</td></tr></table></div><div class="small">Cool and hot year: 1 year in 10 is below or above these.</div>
      <p>Rain days expected in the month: about <b>${Math.round(rows.reduce((s, r) => s + r[c.wet], 0) / 100)}</b>, rain in the month about <b>${Math.round(rows.reduce((s, r) => s + r[c.rain], 0))}</b> mm; dusty or hazy days about <b>${Math.round(rows.reduce((s, r) => s + r[c.dust], 0) / 100)}</b>; mean humidity ${Math.round(avg('rh'))}%.</p>
      <div class="small">Source: ${esc(CLIMATE.source)}. ${esc(P.note)}. A true seasonal forecast for ${monthName} 2027 (ECMWF and Copernicus seasonal models) becomes available about six months ahead and will be added then.</div>`;
    $('#cmonth').onchange = (e) => { store.set('cmonth', +e.target.value); renderClimate(); };
  }

  // ---------- history: the past 30 days and the season's record ----------
  function updateHistory(data) {
    const h = store.get('hist:' + place.key, {}), d = data.fc.daily, today = localDate(new Date(data.fetched), place.tz);
    const rows = hourRows(data), dust = {};
    rows.forEach((r) => { if (r.dust != null) dust[r.date] = Math.max(dust[r.date] || 0, r.dust); });
    d.time.forEach((t, i) => {
      const v = { tx: d.temperature_2m_max[i], tn: d.temperature_2m_min[i], rain: d.precipitation_sum[i], rainp: d.precipitation_probability_max[i], wind: d.wind_speed_10m_max[i],
        gust: d.wind_gusts_10m_max[i], code: d.weather_code[i], dust: dust[t] == null ? null : Math.round(dust[t]) };
      const e = h[t] || {};
      if (t < today) { e.obs = v; e.obsAt = data.fetched; } // past days: the model's best estimate of what happened
      else if (t > today) { e.fc = v; e.fcAt = data.fetched; } // future days: the last forecast made before the day
      else { e.today = v; e.todayAt = data.fetched; }
      h[t] = e;
    });
    store.set('hist:' + place.key, h);
  }
  function renderHistory() {
    const h = store.get('hist:' + place.key, {}), today = localDate(new Date(), place.tz);
    const past = Object.keys(h).filter((t) => t < today && h[t].obs).sort().slice(-30);
    const el = $('#history');
    if (!past.length) { el.innerHTML = '<p>No past days on this device yet; the first fetch fills the last 31 days.</p>'; return; }
    const o = past.map((t) => h[t].obs), sum = (k) => o.reduce((s, v) => s + (v[k] || 0), 0);
    const hit = past.filter((t) => h[t].fc).map((t) => Math.abs(h[t].fc.tx - h[t].obs.tx));
    el.innerHTML = `<p><b>Past ${past.length} days</b> (${dayName(past[0])} to ${dayName(past[past.length - 1])}): highest ${Math.max(...o.map((v) => v.tx)).toFixed(0)}°C, lowest ${Math.min(...o.map((v) => v.tn)).toFixed(0)}°C,
      mean high ${(sum('tx') / o.length).toFixed(1)}°C, mean low ${(sum('tn') / o.length).toFixed(1)}°C, rain ${sum('rain').toFixed(1)} mm on ${o.filter((v) => v.rain >= 1).length} days,
      strongest gust ${Math.max(...o.map((v) => v.gust)).toFixed(0)} km/h, dusty days ${o.filter((v) => v.dust != null && v.dust >= 100).length}.
      ${hit.length ? `The day-ahead forecast missed the highest temperature by ${(hit.reduce((a, b) => a + b, 0) / hit.length).toFixed(1)}°C on average (${hit.length} days).` : ''}</p>
      <div class="hscroll"><table class="days small"><tr><th>Day</th><th>High</th><th>Low</th><th>Rain mm</th><th>Gust</th><th>Dust</th><th>Forecast high (made before)</th></tr>${past.slice().reverse().map((t) => { const v = h[t].obs, f = h[t].fc; return `<tr><td>${dayName(t)}</td><td>${v.tx}</td><td>${v.tn}</td><td>${v.rain}</td><td>${Math.round(v.gust)}</td><td>${v.dust == null ? '–' : v.dust}</td><td>${f ? f.tx : '–'}</td></tr>`; }).join('')}</table></div>
      <div class="save"><label>Save the past <input id="nn" type="number" value="${store.get('nn', 30)}" min="1" max="400"> days</label> <button id="save-csv">Save as spreadsheet (CSV)</button> <button id="save-json" class="ghost">Save as JSON</button></div>
      <div class="small">Kept on this device for the whole season (${Object.keys(h).length} days so far). In PDA the same button will also send the record to the team's cloud with the evening sync.</div>`;
    const pick = () => { const nn = +$('#nn').value || 30; store.set('nn', nn); return Object.keys(h).filter((t) => t <= today).sort().slice(-nn); };
    const dl = (name, type, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
    $('#save-csv').onclick = () => {
      const days = pick(), cols = ['tx', 'tn', 'rain', 'rainp', 'wind', 'gust', 'dust', 'code'];
      const lines = ['place,date,' + cols.map((k) => 'obs_' + k).join(',') + ',' + cols.map((k) => 'fc_' + k).join(',') + ',fc_made_utc,sky_observations'];
      const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
      days.forEach((t) => { const e = h[t], v = e.obs || e.today || {}, f = e.fc || {};
        const notes = OBS.filter((o) => o.place === place.key && localDate(new Date(o.t), place.tz) === t).map((o) => `${fmt(new Date(o.t), place.tz)} ${o.okta}/8 ${o.cloud} ${o.precip}${o.thunder ? ' thunder' : ''} ${o.wind} ${o.dust}${o.temp !== '' ? ' ' + o.temp + 'C' : ''} ${o.note}`).join(' | ');
        lines.push([place.key, t, ...cols.map((k) => v[k] ?? ''), ...cols.map((k) => f[k] ?? ''), e.fcAt || '', q(notes)].join(',')); });
      dl(`PDA_weather_${place.key}_${days[0]}_${days[days.length - 1]}.csv`, 'text/csv', lines.join('\n') + '\n');
    };
    $('#save-json').onclick = () => { const days = pick(); dl(`PDA_weather_${place.key}_${days[0]}_${days[days.length - 1]}.json`, 'application/json', JSON.stringify({ place: place.key, name: place.name, days: Object.fromEntries(days.map((t) => [t, h[t]])) }, null, 1)); };
  }

  // ---------- main ----------
  let CURRENT = null;
  // Inside PDA (0.30) the limits are the team's: a change is marked, and the app sends it to the cloud (at once when it
  // can, else at the next Sync); every Sync brings the team's limits back into this store.
  function shareLimits() {
    if (!APP) return; store.set('th_dirty', true); const m = $('#th-msg');
    try { const f = window.parent.pdaWxLimitsSaved; if (f) { if (m) m.textContent = 'Sending to the team…'; f().then((r) => { const n = $('#th-msg'); if (n) n.textContent = 'Saved, ' + r + '.'; }); } } catch (e) { /* the app sends it at the next Sync */ }
  }
  // Links to the sites professionals use (tester, 2026-12-21). They open in the browser at this place and need internet;
  // nothing of theirs is kept on the device.
  function renderLinks() {
    const la = place.lat.toFixed(3), lo = place.lon.toFixed(3), il = place.lat > 29.4 && place.lat < 33.4 && place.lon > 34.2 && place.lon < 35.95;
    const list = [['Windy', `https://www.windy.com/${la}/${lo}?${la},${lo},9`, 'wind, gusts, rain and clouds on a moving map; several forecast models'],
      ['Meteoblue', `https://www.meteoblue.com/en/weather/week/${Math.abs(place.lat).toFixed(3)}${place.lat >= 0 ? 'N' : 'S'}${Math.abs(place.lon).toFixed(3)}${place.lon >= 0 ? 'E' : 'W'}`, 'meteograms and a comparison of models'],
      ['Ventusky', `https://www.ventusky.com/?p=${la};${lo};8`, 'weather maps, hour by hour'],
      ['Yr', `https://www.yr.no/en/forecast/daily-table/${la},${lo}`, 'the Norwegian Meteorological Institute, hour by hour']];
    if (il) list.push(['Israel Meteorological Service', 'https://ims.gov.il/en', 'the official forecasts and warnings']);
    $('#links').innerHTML = '<p class="small">For ' + esc(place.name) + '. These open in the browser and need internet.</p><ul>' + list.map(([n, u, w]) => `<li><a href="${u}" target="_blank" rel="noopener">${n}</a> <span class="small">${w}</span></li>`).join('') + '</ul>';
  }
  function render() {
    CURRENT = store.get('fc:' + place.key, null);
    renderHeader(CURRENT); renderSky(); renderLinks(); regional(); renderClimate(); renderHistory(); renderObs();
    const thSec = $('#thresholds').closest('section'); if (thSec) thSec.style.display = APP && !isAdmin() ? 'none' : ''; // the limits: Admin and PI only inside PDA
    const need = ['#now', '#work', '#today', '#week'];
    if (!CURRENT) { need.forEach((s) => { $(s).innerHTML = '<p class="small">Fetch a forecast to see this.</p>'; }); return; }
    const rows = hourRows(CURRENT); applyObs(rows);
    renderNow(CURRENT, rows); renderWork(CURRENT, rows); renderToday(rows); renderWeek(CURRENT, rows);
  }
  async function refresh() {
    const b = $('#fetch'); b.disabled = true; b.textContent = 'Fetching…';
    try {
      const data = await fetchForecast(place);
      if (!store.set('fc:' + place.key, data)) throw new Error('device storage full');
      updateHistory(data);
      $('#err').textContent = '';
    } catch (e) {
      $('#err').textContent = 'Could not fetch (' + (e.message || e) + '). The saved forecast is shown.';
    }
    b.disabled = false; b.textContent = 'Fetch forecast'; render();
  }
  async function init() {
    PLACES = await (await fetch('places.json')).json();
    try { CLIMATE = await (await fetch('climate.json')).json(); } catch (e) { CLIMATE = null; }
    if (APP) appSites();
    const pos = ctx().pos, near = pos ? PLACES.slice().sort((a, b) => kmTo(pos.lat, pos.lon, a.lat, a.lon) - kmTo(pos.lat, pos.lon, b.lat, b.lon))[0] : null;
    const want = new URLSearchParams(location.search).get('place') || (near && kmTo(pos.lat, pos.lon, near.lat, near.lon) < 150 ? near.key : null) || store.get('place', 'zbk');
    place = PLACES.find((p) => p.key === want) || PLACES[0];
    $('#places').innerHTML = PLACES.map((p) => `<button data-p="${p.key}" class="${p.key === place.key ? 'on' : ''}">${esc(p.name)}</button>`).join('');
    document.querySelectorAll('#places [data-p]').forEach((b) => { b.onclick = () => { place = PLACES.find((p) => p.key === b.dataset.p); store.set('place', place.key); document.querySelectorAll('#places button').forEach((x) => x.classList.toggle('on', x === b)); render(); }; });
    $('#fetch').onclick = refresh;
    $('#fetch-all').onclick = async () => { const keep = place; for (const p of PLACES) { place = p; await refresh(); } place = keep; render(); };
    if (APP) { document.body.classList.add('inapp'); $('#admin').closest('.row').style.display = 'none'; }
    else { $('#admin').checked = store.get('admin', false); $('#admin').onchange = (e) => { store.set('admin', e.target.checked); render(); }; }
    await Promise.all(PLACES.map((p) => loadBasemap(regionOf(p))));
    await loadObs(); renderThresholds(); render();
    setInterval(() => renderHeader(CURRENT), 30000);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.PDAWeather = { judgeHour, workDays, scoreColor, refresh: () => { if (place) { if (APP) appSites(); render(); } } };
  document.addEventListener('DOMContentLoaded', init);
})();
