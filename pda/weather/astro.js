// Sun and moon for PDA weather, computed on the device from the coordinates, so they work with no network.
// Low-precision formulas of J. Meeus, "Astronomical Algorithms", and P. Schlyter's notes (the same method as the
// SunCalc library); accuracy about one to two minutes for the sun and a few minutes for the moon, enough for the field.
// Times are Date objects (absolute moments); the page shows them in the place's own time zone.
(function (g) {
  'use strict';
  const rad = Math.PI / 180, DAY = 86400000, J1970 = 2440588, J2000 = 2451545, e = rad * 23.4397;
  const toDays = (d) => d.valueOf() / DAY - 0.5 + J1970 - J2000;
  const fromJulian = (j) => new Date((j + 0.5 - J1970) * DAY);
  const ra = (l, b) => Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
  const dec = (l, b) => Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
  const sidereal = (d, lw) => rad * (280.16 + 360.9856235 * d) - lw;
  const altitude = (H, phi, dc) => Math.asin(Math.sin(phi) * Math.sin(dc) + Math.cos(phi) * Math.cos(dc) * Math.cos(H));
  const solarMeanAnomaly = (d) => rad * (357.5291 + 0.98560028 * d);
  function eclipticLongitude(M) {
    const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
    return M + C + rad * 102.9372 + Math.PI;
  }
  function sunCoords(d) {
    const L = eclipticLongitude(solarMeanAnomaly(d));
    return { dec: dec(L, 0), ra: ra(L, 0) };
  }
  // Sunrise and sunset (sun's upper edge at the horizon with refraction, -0.833 degrees) and the civil twilight.
  function sunTimes(date, lat, lon) {
    const lw = rad * -lon, phi = rad * lat, d = toDays(date);
    const n = Math.round(d - 0.0009 - lw / (2 * Math.PI));
    const ds = 0.0009 + lw / (2 * Math.PI) + n;
    const M = solarMeanAnomaly(ds), L = eclipticLongitude(M), dc = dec(L, 0);
    const Jnoon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
    const out = { noon: fromJulian(Jnoon) };
    for (const [h, a, b] of [[-0.833, 'sunrise', 'sunset'], [-6, 'dawn', 'dusk']]) {
      const cosw = (Math.sin(h * rad) - Math.sin(phi) * Math.sin(dc)) / (Math.cos(phi) * Math.cos(dc));
      if (cosw < -1 || cosw > 1) { out[a] = out[b] = null; continue; }
      const w = Math.acos(cosw);
      const Jset = J2000 + 0.0009 + (w + lw) / (2 * Math.PI) + n + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
      out[b] = fromJulian(Jset); out[a] = fromJulian(Jnoon - (Jset - Jnoon));
    }
    return out;
  }
  function moonCoords(d) {
    // mean longitude, the moon's and the sun's mean anomaly, argument of latitude, elongation; main periodic terms of Meeus ch. 47
    const L = rad * (218.316 + 13.176396 * d), M = rad * (134.963 + 13.064993 * d), F = rad * (93.272 + 13.22935 * d);
    const Ms = rad * (357.529 + 0.98560028 * d), D = rad * (297.850 + 12.190749 * d), S = Math.sin;
    const l = L + rad * (6.289 * S(M) + 1.274 * S(2 * D - M) + 0.658 * S(2 * D) + 0.214 * S(2 * M) - 0.186 * S(Ms) - 0.114 * S(2 * F)
      - 0.059 * S(2 * D - 2 * M) - 0.057 * S(2 * D - Ms - M) + 0.053 * S(2 * D + M) + 0.046 * S(2 * D - Ms) + 0.041 * S(M - Ms)
      - 0.035 * S(D) - 0.031 * S(M + Ms));
    const b = rad * (5.128 * S(F) + 0.281 * S(M + F) + 0.278 * S(M - F) + 0.173 * S(2 * D - F));
    const dist = 385001 - 20905 * Math.cos(M) - 3699 * Math.cos(2 * D - M) - 2956 * Math.cos(2 * D);
    return { ra: ra(l, b), dec: dec(l, b), dist };
  }
  function moonAltitude(date, lat, lon) {
    const lw = rad * -lon, phi = rad * lat, d = toDays(date), c = moonCoords(d);
    const H = sidereal(d, lw) - c.ra;
    let h = altitude(H, phi, c.dec);
    h += rad * 0.017 / Math.tan(h + rad * 10.26 / (h + rad * 5.10)); // refraction
    return h;
  }
  // Moonrise and moonset in the 24 hours from `start` (an absolute moment, usually local midnight).
  function moonTimes(start, lat, lon) {
    const hc = 0.133 * rad, at = (hr) => moonAltitude(new Date(start.valueOf() + hr * 3600000), lat, lon) - hc;
    let h0 = at(0), rise = null, set = null, ye = 0;
    for (let i = 1; i <= 24; i += 2) {
      const h1 = at(i), h2 = at(i + 1);
      const a = (h0 + h2) / 2 - h1, b = (h2 - h0) / 2, xe = -b / (2 * a); ye = (a * xe + b) * xe + h1;
      const dsc = b * b - 4 * a * h1; let roots = 0, x1 = 0, x2 = 0;
      if (dsc >= 0) {
        const dx = Math.sqrt(dsc) / (Math.abs(a) * 2); x1 = xe - dx; x2 = xe + dx;
        if (Math.abs(x1) <= 1) roots++;
        if (Math.abs(x2) <= 1) roots++;
        if (x1 < -1) x1 = x2;
      }
      if (roots === 1) { if (h0 < 0) rise = i + x1; else set = i + x1; }
      else if (roots === 2) { rise = i + (ye < 0 ? x2 : x1); set = i + (ye < 0 ? x1 : x2); }
      if (rise !== null && set !== null) break;
      h0 = h2;
    }
    const t = (x) => (x === null ? null : new Date(start.valueOf() + x * 3600000));
    return { rise: t(rise), set: t(set), alwaysUp: rise === null && set === null && ye > 0, alwaysDown: rise === null && set === null && ye <= 0 };
  }
  // Illuminated fraction, phase (0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter) and its name.
  function moonPhase(date) {
    const d = toDays(date || new Date()), s = sunCoords(d), m = moonCoords(d), sdist = 149598000;
    const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
    const inc = Math.atan2(sdist * Math.sin(phi), m.dist - sdist * Math.cos(phi));
    const angle = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
    const fraction = (1 + Math.cos(inc)) / 2, phase = 0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / Math.PI;
    const names = ['New moon (dark)', 'Growing, thin', 'Growing, half', 'Growing, nearly full', 'Full moon', 'Shrinking, nearly full', 'Shrinking, half', 'Shrinking, thin']; // plain words (owner, 2026-12-19)
    const name = names[Math.floor(((phase + 1 / 16) % 1) * 8)];
    return { fraction, phase, name };
  }
  // A small SVG of the moon's lit shape (as seen from the northern hemisphere).
  // A small picture of the moon's lit shape: a dark box, a dim disc for the shadow and a vivid yellow lit part
  // (owner, 2026-12-19: option D of four compared), as seen from the northern hemisphere.
  function moonSvg(phase, size) {
    const pad = size * 0.12, r = size / 2 - pad, c = size / 2, k = Math.cos(phase * 2 * Math.PI); // 1 new, -1 full
    const waxing = phase < 0.5, rx = Math.abs(k) * r;
    const lit = waxing ? 1 : 0, sweepInner = (k > 0) === waxing ? 0 : 1;
    const d = `M${c},${c - r} A${r},${r} 0 0 ${lit} ${c},${c + r} A${rx},${r} 0 0 ${sweepInner} ${c},${c - r}Z`;
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><rect width="${size}" height="${size}" rx="${size * 0.2}" fill="#2f3a46"/><circle cx="${c}" cy="${c}" r="${r}" fill="#4d5966"/><path d="${d}" fill="#ffd21a"/></svg>`;
  }
  g.Astro = { sunTimes, moonTimes, moonPhase, moonSvg, moonAltitude };
})(typeof window !== 'undefined' ? window : globalThis);
