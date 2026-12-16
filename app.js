/* Golfama — free golf GPS, scoring and stats. Data stays on this device. */
'use strict';
(() => {
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad2 = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const today = () => ymd(new Date());
const fmtDate = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString(undefined, {day:'numeric', month:'short', year:'numeric'}); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const tp = x => x === 0 ? 'E' : (x > 0 ? '+' : '−') + Math.abs(x);
const r1 = x => Math.round(x * 10) / 10;
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const clone = o => JSON.parse(JSON.stringify(o));
const sum = a => a.reduce((x, y) => x + y, 0);

const PARS = [4,4,3,5,4,4,3,4,5,4,3,4,5,4,4,3,5,4];
const SIS = [7,11,15,1,9,3,17,13,5,8,16,2,6,12,4,18,10,14];
const defClubs = () => [['Driver',210],['3 wood',190],['5 hybrid',175],['5 iron',162],['6 iron',152],['7 iron',142],['8 iron',131],['9 iron',120],['PW',108],['GW',95],['SW',80],['LW',62],['Putter',0]].map(([name, carry]) => ({id: uid(), name, carry, shots: []}));

/* ================= storage ================= */
const KEY = 'golfama.v2', CKEY = 'golfama.courses', EKEY = 'golfama.elev';
let prefs = {hcp: 18, unit: 'm', clubs: defClubs(), activeId: null, track: true, layer: 'sat', wake: true, headUp: true, voice: false, autoHole: true, tips: false, name: '', lastBackup: 0, gcaKey: '', gender: 'male', lastTee: {}};
let rounds = [], courses = {}, elevC = {};
function load() {
  try { const j = JSON.parse(localStorage.getItem(KEY) || '{}'); if (j.prefs) prefs = {...prefs, ...j.prefs}; if (Array.isArray(j.rounds)) rounds = j.rounds; } catch (e) {}
  try { courses = JSON.parse(localStorage.getItem(CKEY) || '{}') || {}; } catch (e) { courses = {}; }
  try { elevC = JSON.parse(localStorage.getItem(EKEY) || '{}') || {}; } catch (e) { elevC = {}; }
  if (!Array.isArray(prefs.clubs) || !prefs.clubs.length) prefs.clubs = defClubs();
}
let saveT = null;
function writeNow() { clearTimeout(saveT); saveT = null; try { localStorage.setItem(KEY, JSON.stringify({prefs, rounds})); } catch (e) { flash('Phone storage is full. Download a backup in Bag.'); } }
function save() { clearTimeout(saveT); saveT = setTimeout(writeNow, 250); }
function saveCourses() { chMemo = {k: '', v: null}; try { localStorage.setItem(CKEY, JSON.stringify(courses)); } catch (e) { flash('Storage full. Remove a saved course in Bag.'); } }
addEventListener('pagehide', () => { if (saveT) writeNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && saveT) writeNow(); });

/* ================= geometry ================= */
const RE = 6371000, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
function dist(a, b) { const dLa = rad(b[0] - a[0]), dLo = rad(b[1] - a[1]); const s = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLo / 2) ** 2; return 2 * RE * Math.asin(Math.min(1, Math.sqrt(s))); }
function bearing(a, b) { const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0])); const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1])); return (deg(Math.atan2(y, x)) + 360) % 360; }
function dest(a, brg, d) { const dl = d / RE, th = rad(brg), p1 = rad(a[0]), l1 = rad(a[1]); const p2 = Math.asin(Math.sin(p1) * Math.cos(dl) + Math.cos(p1) * Math.sin(dl) * Math.cos(th)); const l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(dl) * Math.cos(p1), Math.cos(dl) - Math.sin(p1) * Math.sin(p2)); return [deg(p2), deg(l2)]; }
function plane(o) { const kx = Math.cos(rad(o[0])) * 111320, ky = 110540; return {f: p => [(p[1] - o[1]) * kx, (p[0] - o[0]) * ky], b: q => [o[0] + q[1] / ky, o[1] + q[0] / kx]}; }
function centroid(poly) { let a = 0, x = 0, y = 0; const pl = plane(poly[0]), q = poly.map(pl.f); for (let i = 0; i < q.length; i++) { const [x0, y0] = q[i], [x1, y1] = q[(i + 1) % q.length]; const c = x0 * y1 - x1 * y0; a += c; x += (x0 + x1) * c; y += (y0 + y1) * c; } if (Math.abs(a) < 1e-6) { return [sum(poly.map(p => p[0])) / poly.length, sum(poly.map(p => p[1])) / poly.length]; } return pl.b([x / (3 * a), y / (3 * a)]); }
function inPoly(pt, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[0] > pt[0]) !== (b[0] > pt[0]) && pt[1] < (b[1] - a[1]) * (pt[0] - a[0]) / (b[0] - a[0]) + a[1]) c = !c; } return c; }
function segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
function polyMinDist(P, poly) { if (inPoly(P, poly)) return 0; const pl = plane(P), q = poly.map(pl.f); let m = Infinity; for (let i = 0; i < q.length; i++) m = Math.min(m, segDist([0, 0], q[i], q[(i + 1) % q.length])); return m; }
function densify(path, step) { const out = [path[0]]; for (let i = 1; i < path.length; i++) { const d = dist(path[i - 1], path[i]), n = Math.max(1, Math.ceil(d / step)); for (let k = 1; k <= n; k++) out.push([path[i - 1][0] + (path[i][0] - path[i - 1][0]) * k / n, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * k / n]); } return out; }
function pathPolyDist(path, poly) { let m = lineDist(path, poly); if (m === 0) return 0; for (const p of densify(path, 8)) { if (inPoly(p, poly)) return 0; } return m; }
function lineDist(a, b) { /* min distance between two polylines/polygons (vertex to segment both ways) */ const pl = plane(a[0]), A = a.map(pl.f), B = b.map(pl.f); let m = Infinity; const run = (P, Q) => { for (const p of P) for (let i = 0; i < Q.length - 1; i++) { const d = segDist(p, Q[i], Q[i + 1]); if (d < m) m = d; } }; run(A, B.concat([B[0]])); run(B, A); return m; }
function lineHits(P, C, poly) { const pl = plane(P), c = pl.f(C), q = poly.map(pl.f), L = Math.hypot(c[0], c[1]); if (!L) return []; const ux = c[0] / L, uy = c[1] / L, out = []; for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length], ex = b[0] - a[0], ey = b[1] - a[1], den = ux * ey - uy * ex; if (Math.abs(den) < 1e-9) continue; const t = (a[0] * ey - a[1] * ex) / den, s = (a[0] * uy - a[1] * ux) / den; if (s >= 0 && s <= 1 && t >= 0) out.push(t); } return out.sort((x, y) => x - y); }
function lateral(from, to, target) { /* + = right of the line from→target */ const pl = plane(from), t = pl.f(target), p = pl.f(to), L = Math.hypot(t[0], t[1]) || 1; return {lat: (p[0] * t[1] - p[1] * t[0]) / L, along: (p[0] * t[0] + p[1] * t[1]) / L}; }
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/* ================= units ================= */
const yd = () => prefs.unit === 'yd';
const show = m => m == null ? '–' : Math.round(yd() ? m * 1.0936 : m);
const fromIn = v => yd() ? v / 1.0936 : v;
const sgn = v => { const n = Math.round(yd() ? v * 1.0936 : v); return (n >= 0 ? '+' : '') + n; };
const U = () => yd() ? 'yd' : 'm';
const clubDist = c => c.shots && c.shots.length >= 3 ? sum(c.shots) / c.shots.length : c.carry;
const fullClubs = () => prefs.clubs.filter(c => c.name.toLowerCase() !== 'putter' && clubDist(c) > 0);
function pickClub(d) { const cl = fullClubs().map(c => ({c, d: clubDist(c)})).sort((a, b) => a.d - b.d); return cl.find(x => x.d >= d - 3) || cl[cl.length - 1] || null; }

/* ================= scoring ================= */
function shotsOn(r, i) {
  const N = r.holes.length, h = Math.round(r.hcp || 0); if (!h) return 0;
  const si = r.holes[i].si || i + 1;
  const rank = r.holes.filter((x, j) => { const s = x.si || j + 1; return s < si || (s === si && j < i); }).length + 1;
  const a = Math.abs(h), base = Math.floor(a / N), rem = a % N;
  return h > 0 ? base + (rank <= rem ? 1 : 0) : -(base + (rank > N - rem ? 1 : 0));
}
function summ(r) {
  let g = 0, p = 0, n = 0, net = 0, pts = 0, putts = 0, pn = 0, fw = 0, fwT = 0, gir = 0, girT = 0;
  r.holes.forEach((h, i) => { if (h.strokes == null) return; const s = shotsOn(r, i); g += h.strokes; p += h.par; n++; net += h.strokes - s; pts += Math.max(0, 2 + h.par + s - h.strokes);
    if (h.par > 3 && h.fw) { fwT++; if (h.fw === 'hit') fw++; }
    if (h.putts != null) { putts += h.putts; pn++; girT++; if (h.strokes - h.putts <= h.par - 2) gir++; } });
  return {g, p, n, toPar: g - p, net, pts, putts, pn, fw, fwT, gir, girT};
}
const cls = h => { if (!h || h.strokes == null) return ''; const d = h.strokes - h.par; return d <= -2 ? 's-eagle' : d === -1 ? 's-birdie' : d === 0 ? '' : d === 1 ? 's-bogey' : 's-dbl'; };
const NAMES = {'-3':'Albatross','-2':'Eagle','-1':'Birdie','0':'Par','1':'Bogey','2':'Double bogey','3':'Triple bogey'};
const scoreName = d => d <= -4 ? 'Condor' : NAMES[d] || ('+' + d);

/* ================= samples (shown until a real round exists) ================= */
const SAMPLES = (() => {
  let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647; const out = [], now = new Date();
  for (let k = 0; k < 10; k++) { const d = new Date(now); d.setDate(d.getDate() - 6 * (10 - k));
    const holes = PARS.map((par, i) => { const x = rnd() - k * .006; let st = par + (x < .06 ? -1 : x < .4 ? 0 : x < .77 ? 1 : x < .93 ? 2 : 3);
      const putts = rnd() < .28 ? 1 : rnd() < .86 ? 2 : 3, pen = rnd() < .06 ? 1 : 0, sand = rnd() < .12 ? 1 : 0; st = Math.max(st, putts + 1 + pen);
      const f = rnd(); return {par, si: SIS[i], strokes: st, putts, fw: par > 3 ? (f < .48 ? 'hit' : f < .8 ? 'right' : 'left') : '', sand, pen, club: '', shots: []}; });
    out.push({id: 's' + k, isSample: true, done: true, date: ymd(d), created: '', course: k % 3 ? 'Riverbend Golf Club' : 'Hillside Public Course', tees: 'Blue', hcp: 17, holes}); }
  return out;
})();
const doneRounds = () => rounds.filter(r => r.done);
const active = () => rounds.find(r => r.id === prefs.activeId) || null;
const sortRounds = () => rounds.sort((a, b) => (a.date + a.created).localeCompare(b.date + b.created));

/* ================= network: OSM, elevation, weather ================= */
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
async function overpass(q, ms = 45000) {
  const one = u => { const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    return fetch(u, {method: 'POST', body: 'data=' + encodeURIComponent(q), headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: ac.signal})
      .then(async r => { if (!r.ok) throw new Error(r.status === 429 || r.status === 504 ? 'busy' : 'map server ' + r.status); const j = await r.json(); if (j.remark && /timed out|out of memory/i.test(j.remark) && !(j.elements || []).length) throw new Error('busy'); return j; })
      .catch(e => { throw e.name === 'AbortError' ? new Error('busy') : e; }).finally(() => clearTimeout(t)); };
  const any = ps => new Promise((res, rej) => { let n = ps.length, last; ps.forEach(p => p.then(res, e => { last = e; if (--n === 0) rej(last); })); });
  try { return await any([one(OVERPASS[0]), one(OVERPASS[1])]); }
  catch (e) { await new Promise(r => setTimeout(r, 1500)); return await any([one(OVERPASS[2]), one(OVERPASS[0])]); }
}
const bboxKm = b => b && b.length === 4 ? dist([+b[0], +b[2]], [+b[1], +b[3]]) / 1000 : 0;
const ek = p => p[0].toFixed(4) + ',' + p[1].toFixed(4);
let eq = new Set(), eT = null, eFailUntil = 0;
function elevOf(p) { if (!p) return null; const k = ek(p); if (k in elevC) return elevC[k]; if (Date.now() > eFailUntil) { eq.add(k); clearTimeout(eT); eT = setTimeout(flushElev, 600); } return null; }
async function flushElev() {
  const ks = [...eq].filter(k => !(k in elevC)).slice(0, 100); eq = new Set([...eq].filter(k => !ks.includes(k))); if (!ks.length) return;
  const la = ks.map(k => k.split(',')[0]).join(','), lo = ks.map(k => k.split(',')[1]).join(',');
  try { const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${la}&longitude=${lo}`); const j = await r.json(); if (!Array.isArray(j.elevation)) throw 0;
    ks.forEach((k, i) => { elevC[k] = j.elevation[i]; }); const keys = Object.keys(elevC); if (keys.length > 3000) keys.slice(0, keys.length - 3000).forEach(k => delete elevC[k]);
    try { localStorage.setItem(EKEY, JSON.stringify(elevC)); } catch (e) {} if (eq.size) flushElev(); updateLive(); if (tab === 'haz' && $('#sheet').classList.contains('open')) renderPanel();
  } catch (e) { eFailUntil = Date.now() + 60000; }
}
let wx = null, wxAt = 0, wxBusy = false, stormWarned = false;
async function fetchWx(pt, force) {
  if (!pt || wxBusy || (!force && Date.now() - wxAt < 15 * 60000)) return; wxBusy = true;
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${pt[0].toFixed(4)}&longitude=${pt[1].toFixed(4)}&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,weather_code&hourly=precipitation_probability,wind_speed_10m,weather_code&forecast_hours=5&wind_speed_unit=kmh&timezone=auto`;
    const j = await (await fetch(u)).json(); const c = j.current;
    wx = {temp: c.temperature_2m, speed: c.wind_speed_10m, dir: c.wind_direction_10m, gust: c.wind_gusts_10m, now: c.precipitation, rain: (j.hourly?.time || []).map((t, i) => ({t, p: j.hourly.precipitation_probability[i], w: j.hourly.wind_speed_10m[i], code: (j.hourly.weather_code || [])[i]}))};
    const ST = [95, 96, 99], nx = wx.rain.slice(0, 4).find(x => ST.includes(x.code)); wx.storm = ST.includes(c.weather_code) ? 'now' : nx ? nx.t.slice(11, 16) : null;
    if (wx.storm && !stormWarned) { stormWarned = true; flash(wx.storm === 'now' ? 'Thunderstorms in the area. Leave the course if you hear thunder.' : `Thunderstorms possible from ${wx.storm}. Keep an eye on the sky.`); }
    wxAt = Date.now(); updateLive(); if (tab === 'wx') renderPanel();
  } catch (e) { if (force) flash('Couldn’t get the weather. Check your signal.'); }
  wxBusy = false;
}
function windComp(brg) { if (!wx) return null; const rel = rad(wx.dir - brg); return {head: wx.speed * Math.cos(rel), cross: wx.speed * Math.sin(rel)}; }
function windWords(brg) { const c = windComp(brg); if (!c) return ''; if (wx.speed < 4) return 'Calm';
  const h = Math.abs(c.head) >= 3 ? (c.head > 0 ? 'into you' : 'helping') : ''; const x = Math.abs(c.cross) >= 3 ? (c.cross > 0 ? 'from the right' : 'from the left') : ''; return [h, x].filter(Boolean).join(', ') || 'light'; }
function windShort(brg) { const c = windComp(brg); if (!c || wx.speed < 4) return 'calm'; const h = Math.abs(c.head) >= 3 ? (c.head > 0 ? 'into' : 'helping') : ''; const x = Math.abs(c.cross) >= 3 ? (c.cross > 0 ? 'R→L' : 'L→R') : ''; return [h, x].filter(Boolean).join(' · ') || 'light'; }
function playsLike(d, from, to) {
  const parts = []; let tot = d;
  if (wx && from && to) { const c = windComp(bearing(from, to)); const w = c.head > 0 ? d * 0.0062 * c.head : d * 0.0031 * c.head; parts.push(['Wind', w]); tot += w; }
  const e1 = elevOf(from), e2 = elevOf(to); if (e1 != null && e2 != null) { parts.push(['Slope', e2 - e1]); tot += e2 - e1; }
  if (wx) { const t = -d * 0.0015 * (wx.temp - 21); parts.push(['Temperature', t]); tot += t; }
  if (e1 != null) { const a = -d * 0.0033 * (e1 / 100); parts.push(['Altitude', a]); tot += a; }
  return {tot, parts};
}

/* ================= course building from OpenStreetMap ================= */
const rnd6 = g => [+g.lat.toFixed(6), +g.lon.toFixed(6)];
function geomOf(e) {
  if (e.type === 'node') return [[[e.lat, e.lon]]];
  if (e.type === 'way') return [(e.geometry || []).map(rnd6)];
  if (e.type === 'relation') return (e.members || []).filter(m => m.geometry && (m.role === 'outer' || !m.role)).map(m => m.geometry.map(rnd6));
  return [];
}
function thin(p, max) { return p.length > max ? p.filter((_, i) => i % Math.ceil(p.length / max) === 0) : p; }
function buildCourse(els, m) {
  const F = {holes: [], greens: [], tees: [], fair: [], bunk: [], water: [], pins: []};
  for (const e of els) { const t = e.tags || {}, g = t.golf, gs = geomOf(e); if (!gs.length || !gs[0].length) continue;
    if (g === 'hole' && e.type === 'way') F.holes.push({ref: parseInt(t.ref), par: parseInt(t.par), si: parseInt(t.handicap), path: gs[0]});
    else if (g === 'pin' && e.type === 'node') F.pins.push({ref: parseInt(t.ref), pt: gs[0][0]});
    else { const polys = gs.filter(p => p.length > 2); if (!polys.length) continue;
      const k = g === 'green' ? 'greens' : g === 'tee' ? 'tees' : g === 'fairway' ? 'fair' : g === 'bunker' ? 'bunk' : (g === 'water_hazard' || g === 'lateral_water_hazard' || t.natural === 'water') ? 'water' : null;
      if (k) F[k].push(...polys.map(p => thin(p, k === 'water' ? 300 : 150)));
      const rf = parseInt(t.ref); if (rf > 0 && (k === 'greens' || k === 'tees')) (F[k + 'Ref'] = F[k + 'Ref'] || []).push({ref: rf, poly: thin(polys[0], 150)}); } }
  let hs = F.holes.filter(h => h.ref > 0 && h.path.length > 1).sort((a, b) => a.ref - b.ref);
  const seen = new Set(); hs = hs.filter(h => !seen.has(h.ref) && seen.add(h.ref));
  const refMax = Math.max(0, ...(F.greensRef || []).map(x => x.ref), ...F.pins.map(p => p.ref || 0)); const maxRef = hs.length ? hs[hs.length - 1].ref : Math.min(27, refMax), N = maxRef > 9 ? Math.max(18, maxRef) : maxRef > 0 ? 9 : 18;
  const holes = [];
  for (let i = 0; i < N; i++) {
    const h = hs.find(x => x.ref === i + 1);
    if (!h) { const gr = (F.greensRef || []).find(x => x.ref === i + 1), tr = (F.teesRef || []).find(x => x.ref === i + 1), pn = F.pins.find(p => p.ref === i + 1);
      let gp = gr ? gr.poly : null; if (!gp && pn) gp = F.greens.find(p => inPoly(pn.pt, p) || polyMinDist(pn.pt, p) < 8) || null;
      holes.push({par: PARS[i % 18], si: SIS[i % 18], tee: tr ? centroid(tr.poly) : null, path: null, green: gp ? {center: pn ? pn.pt : centroid(gp), poly: gp} : pn ? {center: pn.pt, poly: null} : null, hazards: [], fair: []}); continue; }
    const end = h.path[h.path.length - 1];
    let gp = F.greens.find(p => inPoly(end, p)); if (!gp) { let best = 70; F.greens.forEach(p => { const d = polyMinDist(end, p); if (d < best) { best = d; gp = p; } }); }
    const pin = F.pins.find(p => p.ref === h.ref && (!gp || polyMinDist(p.pt, gp) < 10));
    const near = (p, lim) => pathPolyDist(h.path, p) < lim || (gp && lineDist(gp, p) < 25);
    const hazards = [...F.bunk.filter(p => near(p, 30)).map(p => ({kind: 'bunker', poly: p})), ...F.water.filter(p => near(p, 30)).map(p => ({kind: 'water', poly: p}))];
    holes.push({par: h.par || PARS[i % 18], si: h.si || SIS[i % 18], tee: h.path[0], path: h.path, green: {center: pin ? pin.pt : gp ? centroid(gp) : end, poly: gp || null}, hazards, fair: F.fair.filter(p => pathPolyDist(h.path, p) < 4)});
  }
  const center = m.lat != null ? [+m.lat, +m.lon] : holes.find(h => h.tee)?.tee || [0, 0];
  return {id: m.type[0] + m.id, name: m.name, osm: {type: m.type, id: m.id}, center, holes, feat: {greens: F.greens, bunk: F.bunk, water: F.water}, fetched: today()};
}
const mappedCount = c => c.holes.filter(h => h.green && h.green.center).length;

/* ================= state for play ================= */
let cur = 0, tab = 'score', tgt = null, pos = null, watchId = null, gpsMsg = '', shotClub = '', shotClubSet = false, editTool = '', armed = null, openId = null, range = 10;
let setup = {stage: 'pick', msg: '', results: [], courseId: null, opt: 0, busy: false};
const courseOf = r => r && r.courseId ? courses[r.courseId] || null : null;
const chRaw = (r, i) => { const c = courseOf(r); return c ? c.holes[(r.start || 0) + i] || null : null; };
const gkey = p => p && p[0] ? p[0][0].toFixed(5) + ',' + p[0][1].toFixed(5) : '';
function autoGreen(r, i) {
  const c = courseOf(r); if (!c || !c.feat || !(c.feat.greens || []).length) return null;
  const hr = r.holes[i]; if (hr.autoG) { const g = c.feat.greens.find(p => gkey(p) === hr.autoG); if (g) return g; }
  const P = pos && onCourse() ? pos.pt : null; if (!P) return null;
  const used = new Set(c.holes.filter(h => h.green && h.green.poly).map(h => gkey(h.green.poly)));
  let best = null, bd = 700; c.feat.greens.forEach(g => { if (used.has(gkey(g))) return; const d = polyMinDist(P, g); if (d < bd) { bd = d; best = g; } });
  return best;
}
function autoHazards(c, P, C, gpoly) {
  if (!c || !c.feat) return []; const near = p => (P && pathPolyDist([P, C], p) < 28) || (gpoly && lineDist(gpoly, p) < 22);
  return [...(c.feat.bunk || []).filter(near).map(p => ({kind: 'bunker', poly: p})), ...(c.feat.water || []).filter(near).map(p => ({kind: 'water', poly: p}))];
}
let chMemo = {k: '', v: null};
const ch = (r, i) => {
  const h0 = chRaw(r, i), c0 = courseOf(r); if (!c0 || !c0.feat) return h0;
  const k = r.id + ':' + i + ':' + (pos ? pos.pt[0].toFixed(4) + pos.pt[1].toFixed(4) : '') + ':' + (h0 && h0.green ? gkey(h0.green.poly) + (h0.green.center || []).join() : '') + ':' + (r.holes[i].autoG || '') + ':' + (h0 ? (h0.hazards || []).length : 0);
  if (chMemo.k === k) return chMemo.v; const v = chCalc(r, i); chMemo = {k, v}; return v;
};
const chCalc = (r, i) => {
  const h = chRaw(r, i), c = courseOf(r); if (!c) return h;
  if (h && h.green && h.green.center) { if ((h.hazards || []).length || h.path || !c.feat) return h; const P = pos && onCourse() ? pos.pt : h.tee; return {...h, hazards: autoHazards(c, P, h.green.center, h.green.poly)}; }
  const g = autoGreen(r, i); if (!g) return h;
  const C = centroid(g), P = pos && onCourse() ? pos.pt : null;
  return {...(h || {par: r.holes[i].par, si: r.holes[i].si, tee: null, path: null, fair: []}), green: {center: C, poly: g, auto: true}, hazards: autoHazards(c, P, C, g)};
};
function commitAuto(r, i) { const v = ch(r, i); if (!v || !v.green || !v.green.auto || !r.courseId) return; const real = ensureCourseHoleAt(r, i); if (real.green && real.green.center) return; real.green = {center: v.green.center, poly: v.green.poly}; saveCourses(); }
function greenC(r, i) { const h = r.holes[i]; if (h.pin) return h.pin; const c = ch(r, i); return c && c.green ? c.green.center : null; }
function onCourse() { const r = active(), c = courseOf(r); if (!pos || !c) return false; const ref = c.holes.find(h => h.green)?.green.center || c.center; return dist(pos.pt, ref) < 4000 || dist(pos.pt, c.center) < 4000; }
function here() { const r = active(); if (onCourse()) return {pt: pos.pt, live: true}; const c = ch(r, cur); if (c && c.tee) return {pt: c.tee, live: false}; return null; }

/* ================= GPS & wake lock ================= */
function startGPS() {
  if (watchId != null) return; if (!navigator.geolocation) { gpsMsg = 'This browser has no GPS access.'; return; }
  watchId = navigator.geolocation.watchPosition(p => {
    const prev = pos; pos = {pt: [p.coords.latitude, p.coords.longitude], acc: p.coords.accuracy, t: Date.now()}; gpsMsg = ''; if (!prefs.lastPos || dist(prefs.lastPos, pos.pt) > 2000) { prefs.lastPos = pos.pt; save(); }
    if (!prev || dist(prev.pt, pos.pt) > 3 || !onCourse()) schedLive(); if (onCourse()) fetchWx(pos.pt);
  }, err => { gpsMsg = err.code === 1 ? 'Location is off for Golfama. Turn it on in Settings › Privacy › Location Services › Safari Websites.' : 'Waiting for GPS…'; schedLive(); },
  {enableHighAccuracy: true, maximumAge: 2000, timeout: 25000});
}
function stopGPS() { if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId); watchId = null; }
let liveT = null, liveAt = 0, hazAt = 0, lastGk = '';
function schedLive() { if (liveT) return; const wait = Math.max(0, 700 - (Date.now() - liveAt)); liveT = setTimeout(() => { liveT = null; liveAt = Date.now(); safe(() => { const cg = (ch(active(), cur) || {}).green; const gk = cg ? gkey(cg.poly) + (cg.center || []).join() : ''; if (gk !== lastGk) { lastGk = gk; drawHole(false); } updateLive(); autoHole(); if (tab === 'haz' && $('#sheet').classList.contains('open') && Date.now() - hazAt > 2500) { hazAt = Date.now(); renderPanel(); } }); }, wait); }
let lock = null;
async function wake(on) { try { if (on && prefs.wake && 'wakeLock' in navigator && !lock && !document.hidden) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } else if (!on && lock) { await lock.release(); lock = null; } } catch (e) { lock = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && active() && curView === 'play') wake(true); });

/* ================= map ================= */
let map = null, lyr = {}, G = {};
const LL = p => [p[0], p[1]];
function ensureMap() {
  if (map) return map; if (typeof L === 'undefined') return null;
  const rot = canRotate();
  const m = L.map('map', rot ? {zoomControl: false, attributionControl: true, tapTolerance: 20, fadeAnimation: false, rotate: true, bearing: 0, touchRotate: false, rotateControl: false, shiftKeyRotate: false, compassBearing: false} : {zoomControl: false, attributionControl: true, tapTolerance: 20, fadeAnimation: false});
  m.setView([-37.81, 144.96], 12);
  lyr.sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagery © Esri'});
  lyr.map = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap'});
  (lyr[prefs.layer] || lyr.sat).addTo(m);
  G.course = L.layerGroup().addTo(m); G.hole = L.layerGroup().addTo(m); G.live = L.layerGroup().addTo(m);
  m.on('click', e => safe(() => onMapClick(e)));
  map = m; return map;
}
const lbl = (p, html, c = '') => L.marker(LL(p), {icon: L.divIcon({className: 'lw', html: `<div class="lbl ${c}">${html}</div>`, iconSize: [0, 0]}), interactive: false, keyboard: false});
function drawHole(fit) {
  const m = ensureMap(), r = active(); if (!m || !r || !G.hole) return;
  G.course.clearLayers(); G.hole.clearLayers();
  const c = courseOf(r), h = ch(r, cur);
  if (c && c.feat) { c.feat.greens.forEach(p => L.polygon(p, {color: '#9be38f', weight: 1, fillOpacity: .08, interactive: false}).addTo(G.course)); }
  if (h) {
    (h.fair || []).forEach(p => L.polygon(p, {color: '#b9f5a8', weight: 1, opacity: .6, fillOpacity: .08, interactive: false}).addTo(G.hole));
    if (h.path) L.polyline(h.path, {color: '#fff', weight: 2, opacity: .5, dashArray: '4 8', interactive: false}).addTo(G.hole);
    (h.hazards || []).forEach(z => { const col = z.kind === 'water' ? '#5fb4ff' : '#ffe9a8'; if (z.poly) L.polygon(z.poly, {color: col, weight: 2, fillOpacity: .15, interactive: false}).addTo(G.hole); else if (z.pt) L.circleMarker(LL(z.pt), {radius: 9, color: col, weight: 3, fillOpacity: .3, interactive: false}).addTo(G.hole); });
    if (h.green && h.green.poly) L.polygon(h.green.poly, {color: '#ffd447', weight: 2.5, fillOpacity: .1, interactive: false}).addTo(G.hole);
    if (h.tee) L.circleMarker(LL(h.tee), {radius: 6, color: '#fff', weight: 2, fillColor: '#3f8f4e', fillOpacity: 1, interactive: false}).addTo(G.hole);
  }
  const C = greenC(r, cur);
  if (C) L.marker(LL(C), {icon: L.divIcon({className: 'lw', html: '<div class="pinm"><svg width="26" height="40" viewBox="0 0 26 40"><line x1="2" y1="2" x2="2" y2="40" stroke="#fff" stroke-width="3"/><path d="M3 2 L25 9 L3 16Z" fill="#ffd447" stroke="#1a1405" stroke-width="1"/></svg></div>', iconSize: [0, 0]}), interactive: false}).addTo(G.hole);
  if (fit) { applyBearing(); fitHole(); }
}
function fitHole() {
  const r = active(), h = ch(r, cur), c = courseOf(r); if (!map) return;
  const pts = []; const P = here(); const C = greenC(r, cur);
  if (h && h.tee) pts.push(h.tee); if (C) pts.push(C); if (h && h.green && h.green.poly) pts.push(...h.green.poly);
  if (P && P.live && C && dist(P.pt, C) < 650) pts.push(P.pt);
  if (pts.length >= 2) map.fitBounds(L.latLngBounds(pts.map(LL)), {paddingTopLeft: [40, 170], paddingBottomRight: [70, ($('#sheet').offsetHeight || 150) + 30], maxZoom: 19});
  else if (pts.length === 1) map.setView(LL(pts[0]), 18);
  else if (c) map.setView(LL(c.center), 16); else if (pos) map.setView(LL(pos.pt), 17); else map.setView([-37.81, 144.96], 12);
}
function fmb(P, C, h) {
  const m = dist(P, C), g = h && h.green;
  if (g && g.poly && g.poly.length > 2 && !active().holes[cur].pin) {
    const hits = lineHits(P, C, g.poly), inside = inPoly(P, g.poly);
    if (inside) return {f: 0, m, b: hits.length ? hits[hits.length - 1] : m, exact: true};
    if (hits.length >= 2) return {f: hits[0], m, b: hits[hits.length - 1], exact: true};
    const ds = g.poly.map(p => dist(P, p)); return {f: Math.min(...ds), m, b: Math.max(...ds), exact: true};
  }
  if (g && g.poly && g.poly.length > 2) { const hits = lineHits(P, C, g.poly); if (hits.length >= 2) return {f: hits[0], m, b: hits[hits.length - 1], exact: true}; }
  if (g && g.front && g.back) return {f: dist(P, g.front), m, b: dist(P, g.back), exact: true};
  return {f: Math.max(0, m - 12), m, b: m + 12, exact: false};
}
function hazardsFrom(P, C, h) {
  if (!h || !h.hazards) return [];
  const dC = dist(P, C), brgC = bearing(P, C), out = [];
  h.hazards.forEach(z => {
    let reach, carry = null, side = '';
    if (z.poly && z.poly.length > 2) {
      if (inPoly(P, z.poly)) return;
      const hits = lineHits(P, C, z.poly).filter(t => t < dC + 40);
      if (hits.length >= 2) { reach = hits[0]; carry = hits[hits.length - 1]; side = 'In your line'; }
      else { reach = polyMinDist(P, z.poly); const pl = plane(P), c = pl.f(C), L0 = Math.hypot(c[0], c[1]) || 1, u = [c[0] / L0, c[1] / L0]; let far = 0, latS = 0;
        z.poly.forEach(p => { const q = pl.f(p); const along = q[0] * u[0] + q[1] * u[1], off = q[0] * u[1] - q[1] * u[0]; latS += off; if (along > 0) far = Math.max(far, along); });
        carry = far || null; side = latS > 0 ? 'Right' : 'Left'; }
      const cen = centroid(z.poly); if (angDiff(bearing(P, cen), brgC) > 75 || reach > dC + 20) return;
      out.push({z, reach, carry, side, at: cen});
    } else if (z.pt) {
      reach = dist(P, z.pt); if (angDiff(bearing(P, z.pt), brgC) > 75 || reach > dC + 20) return;
      side = lateral(P, z.pt, C).lat > 0 ? 'Right' : 'Left'; out.push({z, reach, carry: null, side, at: z.pt});
    }
  });
  return out.sort((a, b) => a.reach - b.reach);
}
function updateLive() {
  const r = active(); if (!r || curView !== 'play' || !map || !G.live) { renderMapOverlays(); return; }
  G.live.clearLayers();
  const P = here(), C = greenC(r, cur), h = ch(r, cur), hr = r.holes[cur];
  // shots this hole
  (hr.shots || []).forEach((s, i) => { L.circleMarker(LL(s.from), {radius: 5, color: '#fff', weight: 2, fillColor: '#cf3a2b', fillOpacity: 1, interactive: false}).addTo(G.live); if (s.to) { L.polyline([LL(s.from), LL(s.to)], {color: '#ff8a7a', weight: 2, interactive: false}).addTo(G.live); lbl(midpt(s.from, s.to), `${i + 1}${s.club ? ' · ' + esc(s.club) : ''} · ${show(s.d)}`).addTo(G.live); } });
  if (pos) { const col = onCourse() ? '#2f8cff' : '#999'; L.circle(LL(pos.pt), {radius: Math.min(pos.acc, 80), color: col, weight: 1, fillOpacity: .12, interactive: false}).addTo(G.live); L.marker(LL(pos.pt), {icon: L.divIcon({className: 'lw', html: `<div class="me ${onCourse() ? '' : 'off'}"></div>`, iconSize: [0, 0]}), interactive: false, keyboard: false}).addTo(G.live); }
  if (P && C) {
    const T = tgt || C, dT = dist(P.pt, T), brg = bearing(P.pt, C), dC = dist(P.pt, C);
    // club arcs
    const cl = fullClubs().map(c => ({c, d: clubDist(c)})).filter(x => x.d <= dC + 10 && x.d >= Math.min(dC * .4, dC - 120)).sort((a, b) => b.d - a.d).slice(0, 3);
    cl.forEach(x => { const pts = []; for (let a = -18; a <= 18; a += 3) pts.push(LL(dest(P.pt, brg + a, x.d))); L.polyline(pts, {color: '#fff', weight: 2, opacity: .85, dashArray: '2 6', interactive: false}).addTo(G.live); lbl(dest(P.pt, brg + 21, x.d), esc(x.c.name) + ' ' + show(x.d), 'arc').addTo(G.live); });
    // hazards labels
    hazardsFrom(P.pt, C, h).slice(0, 6).forEach(x => lbl(x.at, show(x.reach) + (x.carry ? ' · ' + show(x.carry) : ''), 'hz' + (x.z.kind === 'water' ? ' w' : '')).addTo(G.live));
    // target lines
    L.polyline([LL(P.pt), LL(T)], {color: '#ffd447', weight: 3.5, interactive: false}).addTo(G.live);
    if (tgt) { L.polyline([LL(T), LL(C)], {color: '#ffd447', weight: 2.5, dashArray: '6 8', interactive: false}).addTo(G.live); lbl(midpt(T, C), show(dist(T, C))).addTo(G.live); }
    lbl(midpt(P.pt, T), show(dT), 'big').addTo(G.live);
    const tm = L.marker(LL(T), {icon: L.divIcon({className: 'lw', html: '<div class="tgt"></div>', iconSize: [0, 0]}), draggable: true, keyboard: false, autoPan: false}).addTo(G.live);
    tm.on('drag', e => { const ll = e.target.getLatLng(); tgt = [ll.lat, ll.lng]; renderMapOverlays(); });
    tm.on('dragend', () => updateLive());
    if (!shotClubSet) { const pc = pickClub(playsLike(dT, P.pt, T).tot); shotClub = pc ? pc.c.name : ''; }
  }
  renderMapOverlays();
}
const midpt = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
function renderMapOverlays() {
  const r = active(); if (!r) return;
  const P = here(), C = greenC(r, cur), h = ch(r, cur), ydEl = $('#yd');
  if (P && C) {
    const f = fmb(P.pt, C, h), pl = playsLike(f.m, P.pt, C);
    ydEl.innerHTML = `<div class="fb"><span>Front<b>${show(f.f)}</b></span><span>Back<b>${show(f.b)}</b></span></div><span class="m">${show(f.m)}</span><div class="pl">${h && h.green && h.green.auto ? 'Auto green · ' : f.exact ? '' : '≈ '}Plays <b>${show(pl.tot)}</b></div>`;
    const T = tgt; const tg = $('#tg');
    if (T) { const d = dist(P.pt, T), p2 = playsLike(d, P.pt, T), pc = pickClub(p2.tot); tg.hidden = false; const aim = aimFor(shotClubSet ? shotClub : pc && pc.c.name); tg.innerHTML = `<b>${show(d)}</b><span><span class="ln">to target${pc ? ' · ' + esc(pc.c.name) : ''}${aim ? ' · ' + aim.txt : ''}</span><span class="ln sub">plays ${show(p2.tot)} · ${show(dist(T, C))} more to pin</span></span>`; }
    else $('#tg').hidden = true;
    const w = $('#wxc'); if (wx) { w.hidden = false; const blow = (wx.dir + 180) % 360; w.innerHTML = `<svg width="20" height="20" viewBox="0 0 22 22" style="transform:rotate(${blow + northAngle()}deg)" aria-hidden="true"><path d="M11 2 L17 14 L11 11 L5 14 Z" fill="#ffd23f"/></svg><b>${Math.round(wx.speed)}</b><span><span class="ln">km/h ${esc(windShort(bearing(P.pt, tgt || C)))}</span>${wx.gust > wx.speed + 8 ? `<span class="ln sub">gusts ${Math.round(wx.gust)}</span>` : ''}</span>`; } else w.hidden = true;
  } else {
    ydEl.innerHTML = `<div class="wait">${C ? 'Waiting for GPS…' : 'Green not mapped yet. Tap the flag button to map it.'}</div>`; $('#tg').hidden = true; $('#wxc').hidden = true;
  }
  const st = $('#storm'); st.hidden = !(wx && wx.storm); if (wx && wx.storm) st.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="#fff"/></svg><span class="ln">${wx.storm === 'now' ? 'Thunderstorms nearby' : 'Storms from ' + esc(wx.storm)}</span>`;
  const ntx = h && h.note, nt = $('#nt'); nt.hidden = !ntx; if (ntx && nt.dataset.v !== ntx) { nt.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z" fill="none" stroke="#ffd447" stroke-width="2"/></svg><span class="ln">${esc(ntx)}</span>`; nt.dataset.v = ntx; }
  const gn = $('#gn'); let note = '';
  if (gpsMsg) note = esc(gpsMsg);
  else if (pos && !onCourse() && courseOf(r)) note = 'You’re not at this course, so distances are from the tee.';
  else if (!pos) note = 'Finding your location…';
  if (!note && pos && onCourse() && C && dist(pos.pt, C) < 18 && r.holes[cur].strokes == null) note = 'On the green. Enter your score when you’ve holed out.';
  if (!note && h && h.green && h.green.auto && cur < 2) { note = 'Using the nearest green. Wrong one? Tap the right green on the map.'; }
  const nx = nearTee(); if (!note && nx != null) note = `You’re on the tee of hole ${nx + 1}<button data-act="goto" data-i="${nx}">Go</button>`;
  gn.hidden = !note || !!editTool; if (gn.dataset.v !== note) { gn.innerHTML = note; gn.dataset.v = note; }
  if (pos && pos.acc > 25 && !gpsMsg && onCourse() && !nx) { gn.hidden = false; gn.textContent = `GPS accuracy ±${show(pos.acc)} ${U()}`; }
  const sc = $('#shotClub'), sig = prefs.clubs.map(c => c.name).join('|');
  if (sc.dataset.sig !== sig) { sc.innerHTML = `<option value="">Club…</option>` + prefs.clubs.map(c => `<option>${esc(c.name)}</option>`).join(''); sc.dataset.sig = sig; }
  if (document.activeElement !== sc && sc.value !== shotClub) sc.value = shotClub;
  $('#act').hidden = !prefs.track; $('#bGreen').hidden = !(r.holes[cur].shots || []).some(s => !s.to);
}
function nearTee() { const r = active(); if (!r || !onCourse()) return null; for (let i = 0; i < r.holes.length; i++) { if (i === cur) continue; const h = ch(r, i); if (h && h.tee && dist(pos.pt, h.tee) < 22 && (r.holes[cur].strokes != null || i === cur + 1)) return i; } return null; }

/* ================= map taps: target or editing ================= */
function onMapClick(e) {
  const p = [e.latlng.lat, e.latlng.lng], r = active(); if (!r) return;
  if (editTool) return editAt(p);
  const raw = chRaw(r, cur), c = courseOf(r);
  if (c && c.feat && !(raw && raw.green && raw.green.center)) { const g = (c.feat.greens || []).find(q => inPoly(p, q)); if (g) { const real = ensureCourseHole(r); real.green = {center: centroid(g), poly: g}; saveCourses(); tgt = null; drawHole(true); updateLive(); renderPanel(); flash(`Green set for hole ${(r.start || 0) + cur + 1}`); return; } }
  tgt = p; updateLive();
}
function ensureCourseHole(r) { return ensureCourseHoleAt(r, cur); }
function ensureCourseHoleAt(r, at) {
  if (!r.courseId) { const id = 'm' + uid(); courses[id] = {id, name: r.course, osm: null, center: pos ? pos.pt : map ? [map.getCenter().lat, map.getCenter().lng] : [0, 0], holes: [], feat: {greens: [], bunk: [], water: []}, fetched: today()}; r.courseId = id; r.start = 0; save(); }
  const c = courses[r.courseId], idx = (r.start || 0) + at;
  while (c.holes.length <= idx) { const i = c.holes.length; c.holes.push({par: PARS[i % 18], si: SIS[i % 18], tee: null, path: null, green: null, hazards: [], fair: []}); }
  return c.holes[idx];
}
function editAt(p) {
  const r = active(), h = ensureCourseHole(r), c = courses[r.courseId];
  if (editTool === 'green') { const poly = (c.feat.greens || []).find(g => inPoly(p, g)); h.green = {center: poly ? centroid(poly) : p, poly: poly || null}; flash(poly ? 'Green set from the map outline' : 'Green centre set'); }
  else if (editTool === 'front') { h.green = h.green || {center: p, poly: null}; h.green.front = p; flash('Front of green set'); }
  else if (editTool === 'back') { h.green = h.green || {center: p, poly: null}; h.green.back = p; flash('Back of green set'); }
  else if (editTool === 'tee') { h.tee = p; flash('Tee set'); }
  else if (editTool === 'bunker' || editTool === 'water') { const src = editTool === 'bunker' ? c.feat.bunk : c.feat.water; const poly = (src || []).find(g => inPoly(p, g)); h.hazards = h.hazards || []; h.hazards.push(poly ? {kind: editTool, poly} : {kind: editTool, pt: p}); flash(editTool === 'bunker' ? 'Bunker added' : 'Water added'); }
  else if (editTool === 'pin') { r.holes[cur].pin = p; save(); flash('Today’s pin set for this round'); }
  if (!c.center || (!c.center[0] && !c.center[1])) c.center = p;
  saveCourses(); drawHole(false); updateLive(); renderPanel(); renderEditBar();
}
function renderEditBar() {
  const e = $('#edb'); if (!editTool) { e.hidden = true; return; }
  const words = {green: 'Tap the middle of the green', front: 'Tap the front edge of the green', back: 'Tap the back edge of the green', tee: 'Tap the tee', bunker: 'Tap each bunker for this hole', water: 'Tap each water hazard', pin: 'Tap where the pin is today'};
  e.hidden = false; e.innerHTML = `<p>${words[editTool]}<span>Pinch to zoom in on the photo first</span></p><button class="btn y" data-act="edone">Done</button>`;
  $('#gn').hidden = true;
}

/* ================= rendering: play ================= */
const HERO_SVG = `<svg viewBox="0 0 400 560" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><radialGradient id="hg" cx="72%" cy="18%" r="85%"><stop offset="0" stop-color="#2d6139"/><stop offset=".55" stop-color="#143820"/><stop offset="1" stop-color="#07170d"/></radialGradient><linearGradient id="fw" x1="0" y1="1" x2=".6" y2="0"><stop offset="0" stop-color="#245f34"/><stop offset="1" stop-color="#4c9d5a"/></linearGradient><radialGradient id="gr" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#93dc86"/><stop offset="1" stop-color="#5fb262"/></radialGradient><filter id="gl"><feGaussianBlur stdDeviation="6"/></filter></defs>
<rect width="400" height="560" fill="url(#hg)"/>
${[[20,40,46],[70,10,34],[380,250,52],[350,330,40],[30,300,44],[10,420,50],[390,470,46],[200,20,30],[120,60,22],[330,520,40]].map(([x,y,r])=>`<circle cx="${x}" cy="${y}" r="${r}" fill="#0c2614"/><circle cx="${x-r*.25}" cy="${y-r*.25}" r="${r*.55}" fill="#13361d"/>`).join('')}
<path d="M70 600 C 110 430, 330 380, 300 150" stroke="url(#fw)" stroke-width="96" stroke-linecap="round" fill="none"/>
<path d="M70 600 C 110 430, 330 380, 300 150" stroke="#5aae63" stroke-width="96" stroke-dasharray="16 16" fill="none" opacity=".18"/>
<path d="M110 300 q40 -36 92 -12 q26 20 -8 34 q-50 18 -84 -22z" fill="#1d5f8c"/><path d="M110 300 q40 -36 92 -12" stroke="#7cc8ff" stroke-width="2" fill="none" opacity=".5"/>
<ellipse cx="302" cy="128" rx="58" ry="40" fill="url(#gr)"/>
<ellipse cx="236" cy="168" rx="20" ry="10" fill="#efdcaa"/><ellipse cx="356" cy="96" rx="16" ry="9" fill="#efdcaa"/><ellipse cx="262" cy="292" rx="15" ry="8" fill="#efdcaa"/>
<g stroke="#fff" stroke-width="2" stroke-dasharray="2 7" fill="none" opacity=".7"><path d="M120 300 A 170 170 0 0 1 210 260"/><path d="M150 240 A 210 210 0 0 1 250 200"/></g>
<line x1="160" y1="430" x2="302" y2="128" stroke="#ffd447" stroke-width="3"/><line x1="160" y1="430" x2="302" y2="128" stroke="#ffd447" stroke-width="10" opacity=".25" filter="url(#gl)"/>
<line x1="306" y1="128" x2="306" y2="70" stroke="#fff" stroke-width="3"/><path d="M307 70 l30 10 l-30 10z" fill="#ffd447"/>
<circle cx="160" cy="430" r="22" fill="#2f8cff" opacity=".25"/><circle cx="160" cy="430" r="10" fill="#2f8cff" stroke="#fff" stroke-width="4"/>
<rect x="204" y="262" width="62" height="34" rx="10" fill="rgba(6,15,10,.8)" stroke="rgba(255,212,71,.5)"/><text x="235" y="287" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="800" font-size="24" fill="#ffd447">164</text></svg>`;
const meter = (a, b) => `<div class="meter" aria-hidden="true"><i style="width:${b ? Math.round(a / b * 100) : 0}%"></i></div>`;
function resultsHTML() { const S = setup;
  return `${S.msg ? `<p class="small" role="status">${S.busy ? '<span class="spin"></span>' : ''}${esc(S.msg)}</p>` : ''}
    ${S.failed && !S.busy ? `<div class="row"><button class="btn y" data-act="retry">Try again</button><button class="btn alt" data-act="manualcourse">Map it myself</button></div>` : ''}
    ${S.results.length ? `<div class="res" style="margin-top:12px">${S.results.map((x, i) => `<button data-act="pick" data-i="${i}"><span><b>${esc(x.name)}</b><span>${esc(x.sub || '')}${x.km != null ? `${x.sub ? ' · ' : ''}${x.km.toFixed(1)} km away` : ''}</span></span></button>`).join('')}</div>` : ''}`; }
function renderResults() { const el = $('#sres'); if (el && setup.stage === 'pick') el.innerHTML = resultsHTML(); else renderSetup(); }
function renderSetup() {
  const el = $('#setup'), S = setup;
  const saved = Object.values(courses).sort((a, b) => a.name.localeCompare(b.name));
  if (S.stage === 'confirm' && courses[S.courseId]) {
    const c = courses[S.courseId], N = c.holes.length, mp = mappedCount(c), fg = ((c.feat || {}).greens || []).length, hz = sum(c.holes.map(h => (h.hazards || []).length)) || ((c.feat || {}).bunk || []).length + ((c.feat || {}).water || []).length;
    const opts = N >= 18 ? [[0, 18, '18 holes'], [0, 9, 'Front 9'], [9, 9, 'Back 9']].concat(N > 18 ? [[18, N - 18, `19–${N}`]] : []) : [[0, N, `${N} holes`]];
    if (S.opt >= opts.length) S.opt = 0;
    const hc = Math.round(prefs.hcp), n = opts[S.opt][1];
    el.innerHTML = `<div class="ptitle"><div><div class="eyebrow">New round</div><h1>${esc(c.name)}</h1></div></div>
    <div class="card"><div class="row" style="justify-content:space-between"><b>${mp === N ? 'Fully mapped' : mp ? `${mp} of ${N} holes mapped` : fg ? `${fg} greens found` : 'No map data yet'}</b><span class="small" style="margin:0">${hz} hazards</span></div>${meter(mp, N)}
      <p class="small">${mp === N ? 'GPS is ready for every hole.' : fg ? `<b>GPS works now.</b> The map shows ${fg} greens but not which hole each belongs to, so Golfama uses the green nearest you and learns the layout as you score each hole. If it picks the wrong green, just tap the right one.` : 'OpenStreetMap has no golf detail for this course yet. GPS still works: tap each green on the satellite photo as you reach it (Map hole), and it’s saved for every round after.'}</p></div>
    <form id="startF" class="card grid">
      <div style="grid-column:1/-1"><label>Holes</label><div class="seg" id="st-opt">${opts.map((o, i) => `<button type="button" data-opt="${i}" aria-pressed="${S.opt === i}">${o[2]}</button>`).join('')}</div></div>
      ${teesBlock(c, S)}
      <div><label for="st-date">Date</label><input id="st-date" type="date" value="${today()}"></div>
      <div><label for="st-cr">Course rating</label><input id="st-cr" type="number" step="0.1" inputmode="decimal" placeholder="e.g. 70.5" value=""></div>
      <div><label for="st-sl">Slope</label><input id="st-sl" type="number" inputmode="numeric" placeholder="e.g. 128" value=""></div>
      <div><label for="st-hcp">Playing handicap</label><input id="st-hcp" type="number" inputmode="numeric" step="1" value="${n < 18 ? Math.round(hc / 2) : hc}"></div><p class="small" id="hcpnote" style="grid-column:1/-1;margin:-6px 0 0"></p>
      <p class="small" style="grid-column:1/-1;margin:-4px 0 0">Your playing handicap sets net and Stableford scores. With rating and slope it’s worked out from your handicap index (${prefs.hcp}, set in Bag), and your index is tracked from your rounds.</p>
      <div style="grid-column:1/-1"><label>Playing with</label><div id="plist">${(S.players || []).map(p => prow(p.name, p.hcp)).join('')}</div><button type="button" class="btn alt" data-act="addp" style="margin-top:8px">Add a player</button></div>
      <div style="grid-column:1/-1" id="fmtw" ${(S.players || []).length ? '' : 'hidden'}><label>Game</label><div class="seg g4" id="st-fmt">${FMTS.map(([k, t]) => `<button type="button" data-fmt="${k}" aria-pressed="${(S.fmt || 'stroke') === k}">${t}</button>`).join('')}</div><p class="small">Match play is you against the first player you add, using handicaps.</p></div>
      <div style="grid-column:1/-1"><label class="tog"><input type="checkbox" id="st-track" ${prefs.track ? 'checked' : ''}> Track my shots with GPS</label></div>
      <div style="grid-column:1/-1" class="row"><button class="btn y" style="flex:1;font-size:18px">Tee off</button><button type="button" class="btn alt" data-act="back">Back</button></div>
    </form>`;
    setTimeout(() => safe(() => {
      if (setup.stage !== 'confirm' || setup.courseId !== c.id) return;
      const tl = teeList(c);
      if (tl.length) { const want = (prefs.lastTee || {})[c.id], k = setup.tee != null ? setup.tee : tl.findIndex(t => t.name === want); if (k >= 0) applyTee(c, k); else recalcHcp(); }
      else if (prefs.gcaKey && !c.gca && !c.gcaNone && !setup.gcaBusy && !setup.gcaMsg && !setup.gcaList) gcaLink(c);
      else { const m = (prefs.lastTee || {})[c.id], mem = m && (c.ratings || {})[m.toLowerCase()]; if (mem) { $('#st-tees').value = mem.name; $('#st-cr').value = mem.cr; $('#st-sl').value = mem.sl; } recalcHcp(); }
    }), 0);
    return;
  }
  el.innerHTML = `<div class="hero">${HERO_SVG}<div class="brand"><img src="icon-192.png" alt=""><span>Golf<em>ama</em></span></div>
    <div class="hc"><h2>Stop guessing.<br><em>Start scoring.</em></h2><p>GPS distances, hole maps, plays-like numbers, shot tracking and stats.</p>
    <div class="row"><button class="btn y" data-act="near" ${S.busy ? 'disabled' : ''}>Find courses near me</button></div></div></div>
  <div class="card"><h3>Search</h3>
    <form id="searchF" class="row"><input id="q" type="search" placeholder="Start typing a course name" style="flex:1" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" value="${esc(S.q || '')}"><button class="btn" ${S.busy ? 'disabled' : ''}>Search</button></form>
    <div id="sres">${resultsHTML()}</div>
  </div>
  ${saved.length ? `<div class="card"><h3>Your courses</h3><div class="res">${saved.map(c => `<button data-act="usecourse" data-id="${esc(c.id)}"><span style="flex:1"><b>${esc(c.name)}</b><span>${mappedCount(c)} of ${c.holes.length} holes mapped · works offline</span>${meter(mappedCount(c), c.holes.length)}</span></button>`).join('')}</div></div>` : ''}
  <div class="card"><h3>Just keep score</h3><form id="quickF" class="row"><input id="qn" placeholder="Course name" style="flex:1" required><button class="btn alt">Start</button></form>
  <p class="small">No map needed. You can still map greens on the satellite photo during the round.</p></div>`;
}
async function findNear() {
  setup.busy = true; setup.results = []; setup.msg = 'Finding your location…'; renderResults();
  const p = await new Promise(res => navigator.geolocation ? navigator.geolocation.getCurrentPosition(x => res([x.coords.latitude, x.coords.longitude]), () => res(null), {enableHighAccuracy: false, timeout: 15000, maximumAge: 60000}) : res(null));
  if (!p) { setup.busy = false; setup.msg = 'Couldn’t get your location. Allow location for this site, or search by name.'; renderResults(); return; }
  setup.msg = 'Looking for golf courses nearby…'; renderResults();
  try {
    prefs.lastPos = p; save();
    const j = await overpass(`[out:json][timeout:20];nwr["leisure"="golf_course"](around:30000,${p[0]},${p[1]});out center bb tags 40;`, 25000);
    setup.results = (j.elements || []).map(e => { const c = e.center || {lat: e.lat, lon: e.lon}, bd = e.bounds; return {type: e.type, id: e.id, name: (e.tags && e.tags.name) || 'Unnamed golf course', sub: (e.tags && (e.tags['addr:suburb'] || e.tags['addr:city'])) || '', lat: c.lat, lon: c.lon, bb: bd ? [bd.minlat, bd.minlon, bd.maxlat, bd.maxlon] : null, km: dist(p, [c.lat, c.lon]) / 1000}; }).sort((a, b) => a.km - b.km).slice(0, 25);
    setup.msg = setup.results.length ? '' : 'No golf courses found within 30 km.';
  } catch (e) { setup.msg = 'Couldn’t reach the map server. Check your signal and try again.'; }
  setup.busy = false; renderResults();
}
const biasPt = () => (pos && pos.pt) || prefs.lastPos || (Object.values(courses)[0] || {}).center || null;
const ptype = t => ({N: 'node', W: 'way', R: 'relation'}[t] || null);
function photon(q, n = 10) {
  const b = biasPt();
  return fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${n}&osm_tag=leisure:golf_course${b ? `&lat=${b[0].toFixed(3)}&lon=${b[1].toFixed(3)}` : ''}`).then(r => r.json()).then(j => (j.features || []).map(f => { const p = f.properties || {}, c = f.geometry && f.geometry.coordinates, e = p.extent;
    return {type: ptype(p.osm_type), id: p.osm_id, name: p.name || 'Golf course', sub: [p.city || p.district || p.county, p.state].filter(Boolean).join(', '), lat: c ? c[1] : null, lon: c ? c[0] : null, bb: e ? [e[3], e[0], e[1], e[2]] : null, size: e ? dist([e[3], e[0]], [e[1], e[2]]) / 1000 : 1, golf: true, km: b && c ? dist(b, [c[1], c[0]]) / 1000 : null}; }).filter(x => x.type && x.id && x.lat != null));
}
function nominatim(q) {
  const qq = /golf/i.test(q) ? q : q + ' golf';
  return fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&q=${encodeURIComponent(qq)}`).then(r => r.json()).then(j => j.filter(x => x.osm_type && x.osm_id).map(x => { const bb = x.boundingbox ? x.boundingbox.map(Number) : null; return {type: x.osm_type, id: x.osm_id, name: x.name || x.display_name.split(',')[0], sub: x.display_name.split(',').slice(1, 3).join(',').trim(), lat: +x.lat, lon: +x.lon, bb: bb ? [bb[0], bb[2], bb[1], bb[3]] : null, size: bboxKm(x.boundingbox), golf: x.type === 'golf_course' || /golf/i.test(x.name || '')}; }));
}
let searchSeq = 0, liveT2 = null;
function mergeResults(list) { const seen = new Set(setup.results.map(x => x.type + x.id)); list.filter(x => x.size < 6 && !seen.has(x.type + x.id) && seen.add(x.type + x.id)).forEach(x => setup.results.push(x)); if (setup.results.some(x => x.golf)) setup.results = setup.results.filter(x => x.golf); setup.results.sort((a, b) => (b.golf - a.golf) || ((a.km ?? 9e9) - (b.km ?? 9e9))); setup.results = setup.results.slice(0, 15); }
async function search(q, quick) {
  q = (q || '').trim(); setup.q = q; if (q.length < 2) { setup.results = []; setup.msg = ''; renderResults(); return; }
  const my = ++searchSeq; setup.results = []; setup.failed = null; setup.busy = true; setup.msg = 'Searching…'; renderResults();
  const live = () => my === searchSeq; let failures = 0;
  const add = p => p.then(list => { if (!live()) return; mergeResults(list); if (setup.results.length) setup.msg = ''; renderResults(); }).catch(() => { failures++; });
  await Promise.all([add(photon(q)), quick ? Promise.resolve() : add(nominatim(q))]);
  if (!live()) return;
  if (!quick && !setup.results.length) {
    const word = q.replace(/golf|club|course|country/gi, '').trim().replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(w => w.length > 2)[0] || '', b = biasPt();
    if (word) { setup.msg = 'Searching the golf map…'; renderResults();
      await add(overpass(`[out:json][timeout:20];nwr["leisure"="golf_course"]["name"~"${word}",i]${b ? `(around:150000,${b[0]},${b[1]})` : '(-44,112,-10,154)'};out center bb tags 20;`, 25000).then(j => (j.elements || []).map(e => { const c = e.center || {lat: e.lat, lon: e.lon}, bd = e.bounds; return {type: e.type, id: e.id, name: (e.tags && e.tags.name) || 'Golf course', sub: (e.tags && (e.tags['addr:suburb'] || e.tags['addr:city'])) || 'Golf course', lat: c.lat, lon: c.lon, bb: bd ? [bd.minlat, bd.minlon, bd.maxlat, bd.maxlon] : null, size: 1, golf: true, km: b ? dist(b, [c.lat, c.lon]) / 1000 : null}; }))); }
  }
  if (!live()) return;
  setup.busy = false;
  setup.msg = setup.results.length ? '' : failures >= (quick ? 1 : 2) ? 'Couldn’t reach the course search. Check your signal and try again.' : quick ? 'No match yet. Keep typing, or tap Search.' : 'No courses found. Try the club’s official name, or use “Find courses near me” at the course.';
  renderResults();
}
async function loadCourse(m) {
  setup.busy = true; setup.results = []; setup.msg = `Downloading the course map for ${m.name}…`; renderSetup();
  let els = [];
  const big = m.size && m.size > 4, rad = Math.round(Math.min(2500, Math.max(1300, (m.size || 1.3) * 600)));
  try {
    try {
    if (m.bb && !big) { const pd = 0.0015, b = `${m.bb[0] - pd},${m.bb[1] - pd},${m.bb[2] + pd},${m.bb[3] + pd}`; const j = await overpass(`[out:json][timeout:25][bbox:${b}];(nwr["golf"];way["natural"="water"];);out tags geom;`, 35000); els = j.elements || []; }
    else if (m.type !== 'node' && !big) { const j = await overpass(`[out:json][timeout:40];${m.type}(${m.id});map_to_area->.a;(nwr["golf"](area.a);way["natural"="water"](area.a););out tags geom;`, 30000); els = j.elements || []; }
    } catch (e0) { els = []; }
    if (!els.some(e => e.tags && e.tags.golf)) {
      try { const j = await overpass(`[out:json][timeout:25];(nwr["golf"](around:${rad},${m.lat},${m.lon});way["natural"="water"](around:${rad},${m.lat},${m.lon}););out tags geom;`, 35000); els = j.elements || []; }
      catch (e1) { setup.msg = 'Map server is slow. Trying a smaller area…'; renderResults(); const j = await overpass(`[out:json][timeout:25];nwr["golf"](around:1000,${m.lat},${m.lon});out tags geom;`, 35000); els = j.elements || []; }
    }
  } catch (e) { setup.busy = false; setup.failed = m; setup.msg = e.message === 'busy' ? 'The free map server is busy right now. Try again in a minute, or map the course yourself as you play.' : 'Couldn’t download the course map. Check your signal and try again, or map it yourself as you play.'; renderSetup(); return; }
  setup.failed = null;
  const c = buildCourse(els, m), old = courses[c.id];
  if (old) c.holes.forEach((h, i) => { const o = old.holes[i]; if (!o) return; if (!h.green && o.green) { h.green = o.green; h.tee = h.tee || o.tee; h.hazards = h.hazards.length ? h.hazards : o.hazards; } h.par = o.par || h.par; h.si = o.si || h.si; });
  courses[c.id] = c; saveCourses(); c.holes.forEach(h => { if (h.tee) elevOf(h.tee); if (h.green) elevOf(h.green.center); });
  setup.busy = false; setup.msg = ''; setup.courseId = c.id; setup.stage = 'confirm'; setup.opt = 0; setup.tee = null; setup.gcaMsg = ''; setup.gcaList = null; renderSetup();
}
function startRound(quickName) {
  let r;
  if (quickName) {
    r = {id: 'r' + uid(), date: today(), created: new Date().toISOString(), course: quickName, courseId: null, start: 0, tees: '', hcp: Math.round(prefs.hcp), holes: PARS.map((p, i) => blankHole(p, SIS[i])), done: false};
  } else {
    const c = courses[setup.courseId], N = c.holes.length, opts = N >= 18 ? [[0, 18], [0, 9], [9, 9]].concat(N > 18 ? [[18, N - 18]] : []) : [[0, N]], [st, n] = opts[setup.opt] || opts[0];
    prefs.track = $('#st-track').checked;
    const cr = Number($('#st-cr').value) || null, sl = Number($('#st-sl').value) || null, tn = $('#st-tees').value.trim();
    if (cr && sl && tn && !c.gca) { c.ratings = c.ratings || {}; c.ratings[tn.toLowerCase()] = {name: tn, cr, sl}; prefs.lastTee = prefs.lastTee || {}; prefs.lastTee[c.id] = tn; saveCourses(); }
    const others = $$('#plist .prow').map(x => ({name: x.querySelector('.pn').value.trim(), hcp: Math.round(Number(x.querySelector('.ph').value) || 0)})).filter(p => p.name).slice(0, 3);
    r = {id: 'r' + uid(), date: $('#st-date').value || today(), created: new Date().toISOString(), course: c.name, courseId: c.id, start: st, tees: $('#st-tees').value.trim(), hcp: Math.round(Number($('#st-hcp').value) || 0), cr, slope: sl, holes: c.holes.slice(st, st + n).map(h => blankHole(h.par, h.si)), done: false};
    if (others.length) { r.players = [{name: prefs.name || 'You', hcp: r.hcp}, ...others]; r.fmt = setup.fmt || 'stroke'; r.holes.forEach(h => { h.ps = others.map(() => null); }); }
  }
  rounds.push(r); sortRounds(); prefs.activeId = r.id; cur = 0; r.holes[0].t = Date.now(); tgt = null; tab = 'score'; setup = {stage: 'pick', msg: '', results: [], courseId: null, opt: 0, busy: false}; save(); renderPlay(); scrollTo(0, 0);
}
const blankHole = (par, si) => ({par, si, strokes: null, putts: null, fw: '', sand: 0, pen: 0, club: '', shots: [], pin: null});

function renderPlay() {
  const r = active(), on = !!r && curView === 'play';
  $('#setup').hidden = !!r; $('#live').hidden = !on; document.body.classList.toggle('live', on);
  if (!r) { stopGPS(); wake(false); renderSetup(); return; }
  if (cur >= r.holes.length) cur = r.holes.length - 1;
  startGPS(); wake(true);
  renderHoleInfo();
  $$('#tabs button').forEach(b => { b.setAttribute('aria-selected', b.dataset.tab === tab); b.hidden = (b.dataset.tab === 'shots' && !prefs.track); });
  const m = ensureMap();
  if (!m) { $('#map').innerHTML = '<p style="color:#fff;padding:120px 24px">The map needs an internet connection the first time. Scoring still works.</p>'; }
  else { setTimeout(() => { map.invalidateSize(); drawHole(true); updateLive(); }, 30); }
  const c = ch(r, cur), ref = (c && c.green && c.green.center) || (courseOf(r) || {}).center || (pos && pos.pt); if (ref && ref[0]) fetchWx(ref);
  renderPanel(); renderEditBar();
  if (!prefs.tips && $('#modal').hidden) setTimeout(() => { if (!prefs.tips && $('#modal').hidden && active()) showTips(); }, 900);
}
function openMenu() {
  const r = active(); if (!r) return; const s = summ(r), m = $('#modal');
  const pc = pace(r);
  m.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mt"><h3 id="mt">Round options</h3><p class="small">${esc(r.course)} · ${s.n} hole${s.n === 1 ? '' : 's'} scored${s.n ? ` · ${s.g} (${tp(s.toPar)})` : ''} · ${dur(pc.el)}${pc.proj && !r.done ? ` · on pace for ${dur(pc.proj)}` : ''}</p>
  <div class="mlist">${r.done ? `<button class="btn y" data-act="mfinish">Done editing</button>` : `<button class="btn y" data-act="mfinish" ${s.n ? '' : 'disabled'}>Finish and save round</button>
  <button class="btn warn" data-act="mdiscard">${armed === 'mdiscard' ? 'Tap again to delete this round' : 'Cancel round and start again'}</button>`}
  <div class="row" style="flex-wrap:nowrap"><button class="btn alt" style="flex:1" data-act="mmap">Map this hole</button><button class="btn alt" style="flex:1" data-act="mlayer">${prefs.layer === 'sat' ? 'Street map' : 'Satellite'}</button></div>
  <button class="btn alt" data-act="tips">Show the quick tour</button><button class="btn alt" data-act="mx">Keep playing</button></div></div>`;
  m.hidden = false;
}
function closeMenu() { $('#modal').hidden = true; if (armed === 'mdiscard') armed = null; }
function endRound(r, keep) {
  closeMenu(); setSheet(false); editTool = ''; tgt = null; tab = 'score'; shotClubSet = false;
  if (keep) { const was = r.done; r.done = true; if (!was) r.ended = Date.now(); prefs.activeId = null; openId = r.id; save(); location.hash = '#rounds'; if (!was) setTimeout(() => showRoundImage(r.id, true), 250); else flash('Changes saved'); return; }
  rounds = rounds.filter(x => x.id !== r.id); prefs.activeId = null; save();
  setup = {stage: 'pick', msg: '', results: [], courseId: null, opt: 0, busy: false};
  flash('Round cancelled'); if (location.hash !== '#play') location.hash = '#play'; else { renderPlay(); scrollTo(0, 0); }
}
function setSheet(open) { const s = $('#sheet'); s.classList.toggle('open', open); $('#grab').setAttribute('aria-expanded', open); $('#grab').setAttribute('aria-label', open ? 'Show less' : 'Show more'); $('#bEdit').setAttribute('aria-pressed', open && tab === 'edit'); }
function renderQuick() {
  const r = active(); if (!r) return; const h = r.holes[cur], last = cur === r.holes.length - 1;
  const q = (k, lab, v) => `<div class="qs"><button data-act="dec" data-k="${k}" aria-label="${lab} down">−</button><div class="mid"><small>${lab}</small>${v == null ? `<b class="ph">${k === 'strokes' ? h.par : 2}</b>` : `<b>${v}</b>`}</div><button data-act="inc" data-k="${k}" aria-label="${lab} up">+</button></div>`;
  const nextB = `<button class="qn" data-act="${last ? 'finish' : 'next'}">${last ? (r.done ? 'Save' : 'Finish') : 'Next ›'}</button>`;
  if (isGroup(r)) { const ps = players(r); $('#qk').innerHTML = `<div class="pgrid" style="--n:${ps.length}">${ps.map((p, k) => { const v = pScore(r, cur, k), sh = shotsFor(r, cur, pHcp(r, k)); return `<div class="pc${k === 0 ? ' me1' : ''}"><small>${esc(p.name)}${sh > 0 ? ' <i>' + '•'.repeat(Math.min(sh, 3)) + '</i>' : ''}</small><b class="${v == null ? 'ph' : ''}">${v ?? h.par}</b><div class="pm"><button data-act="pdec" data-p="${k}" aria-label="${esc(p.name)} score down">−</button><button data-act="pinc" data-p="${k}" aria-label="${esc(p.name)} score up">+</button></div></div>`; }).join('')}</div><div class="qrow g">${q('putts', 'Your putts', h.putts)}${nextB}</div>`; }
  else $('#qk').innerHTML = `<div class="qrow">${q('strokes', 'Score', h.strokes)}${q('putts', 'Putts', h.putts)}${nextB}</div>`;
  $('#act').hidden = !prefs.track;
  requestAnimationFrame(() => document.documentElement.style.setProperty('--sheetq', ($('#sheet').offsetHeight + 6) + 'px'));
}
function goHole(i, auto) { const r = active(); if (!r) return; cur = Math.max(0, Math.min(r.holes.length - 1, i)); r.holes[cur].t = r.holes[cur].t || Date.now(); save(); if (prefs.voice) setTimeout(() => speakNow(distanceWords()), auto ? 900 : 350); tgt = null; if (tab !== 'edit') tab = 'score'; $$('#tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.tab === tab)); shotClubSet = false; editTool = ''; renderPlay(); }

function renderPanel() {
  const r = active(), el = $('#panel'); if (!r) return; renderQuick(); const h = r.holes[cur], sh = shotsOn(r, cur), c = ch(r, cur), s = summ(r), last = cur === r.holes.length - 1;
  if (tab === 'score') {
    let res = 'Enter your score';
    if (h.strokes != null) { const d = h.strokes - h.par, pts = Math.max(0, 2 + h.par + sh - h.strokes), nd = h.strokes - sh - h.par;
      res = `${scoreName(d)} · ${pts} pt${pts === 1 ? '' : 's'} · net ${nd === 0 ? 'par' : scoreName(nd).toLowerCase()}${h.putts != null && h.strokes - h.putts <= h.par - 2 ? ' · green in reg' : ''}`; }
    const step = (k, lab, v) => `<div><label>${lab}</label><div class="step"><button data-act="dec" data-k="${k}" aria-label="${lab} down">−</button><span class="num" aria-live="polite">${v ?? '–'}</span><button data-act="inc" data-k="${k}" aria-label="${lab} up">+</button></div></div>`;
    const tracked = (h.shots || []).length, sugg = tracked + (h.putts || 0) + (h.pen || 0);
    el.innerHTML = `<div class="strip" role="group" aria-label="Holes">${r.holes.map((x, i) => `<button class="chip ${cls(x)} ${i === cur ? 'cur' : ''}" data-act="goto" data-i="${i}" aria-label="Hole ${(r.start || 0) + i + 1}">${(r.start || 0) + i + 1}<b>${x.strokes ?? '·'}</b></button>`).join('')}</div>
    <div class="tot"><div><span class="num">${s.n ? tp(s.toPar) : '–'}</span>To par</div><div><span class="num">${s.n ? s.net : '–'}</span>Net</div><div><span class="num">${s.pts}</span>Stableford</div><div><span class="num">${s.putts || '–'}</span>Putts</div></div>
    <div class="pcard"><div class="ed">
            <div><label>Par</label><div class="seg">${[3, 4, 5].map(p => `<button data-act="par" data-v="${p}" aria-pressed="${h.par === p}">Par ${p}</button>`).join('')}</div></div>
      ${h.par > 3 ? `<div><label>Tee shot</label><div class="seg">${[['left', '← Left'], ['hit', 'Fairway'], ['right', 'Right →']].map(([v, t]) => `<button data-act="fw" data-v="${v}" aria-pressed="${h.fw === v}">${t}</button>`).join('')}</div></div>` : ''}
      ${step('sand', 'Bunker shots', h.sand)}${step('pen', 'Penalties', h.pen)}
      <div><label for="h-club">Club off the tee</label><select id="h-club"><option value="">—</option>${prefs.clubs.map(x => `<option ${h.club === x.name ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      <div><label for="h-si">Stroke index</label><input id="h-si" type="number" inputmode="numeric" min="1" max="27" value="${h.si || ''}"></div>
    </div>
    ${tracked ? `<p class="small">${tracked} shot${tracked > 1 ? 's' : ''} tracked + putts + penalties = <b>${sugg}</b> <button class="btn alt" style="min-height:36px;padding:4px 10px;margin-left:6px" data-act="usetracked">Use ${sugg}</button></p>` : ''}
    <p class="rs">${res}</p>
    <div class="navrow"><button class="btn alt" data-act="prev" ${cur === 0 ? 'disabled' : ''}>← Back</button>
    ${last ? `<button class="btn y" data-act="finish">${r.done ? 'Save & close' : 'Finish round'}</button>` : `<button class="btn" data-act="next">Hole ${(r.start || 0) + cur + 2} →</button>`}</div></div>`;
  } else if (tab === 'haz') {
    const P = here(), C = greenC(r, cur);
    if (!P || !C) { el.innerHTML = `<div class="pcard"><p>${C ? 'Waiting for GPS…' : 'This green isn’t mapped yet. Use <b>Map hole</b> to tap it on the satellite photo.'}</p></div>`; return; }
    const f = fmb(P.pt, C, c), hz = hazardsFrom(P.pt, C, c), pl = playsLike(f.m, P.pt, C), pf = holeProfile(r);
    const e1 = elevOf(P.pt), e2 = elevOf(C), dh = e1 != null && e2 != null ? e2 - e1 : null;
    el.innerHTML = `${c && c.note ? `<div class="note"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z" fill="none" stroke="#ffd447" stroke-width="2"/></svg><span>${esc(c.note)}</span></div>` : ''}<div class="pcard"><h3>Green</h3><div class="hz">
      ${[['Front', f.f], ['Middle', f.m], ['Back', f.b]].map(([l, v]) => `<div class="hzr"><i style="background:#82cc76"></i><span>${l}${!f.exact && l !== 'Middle' ? ' (approx)' : ''}</span><span></span><span class="num">${show(v)}</span></div>`).join('')}
      <div class="hzr"><i style="background:var(--flag)"></i><span>Plays like (middle)<br><span class="small">${pl.parts.map(([l, v]) => `${l} ${sgn(v)}`).join(' · ') || 'Needs weather and elevation'}</span></span><span></span><span class="num">${show(pl.tot)}</span></div></div>
      <h3 style="margin-top:16px">Hazards ahead</h3>
      ${hz.length ? `<div class="hz">${hz.map(x => `<div class="hzr"><i style="background:${x.z.kind === 'water' ? 'var(--water)' : 'var(--sand)'}"></i><span>${x.z.kind === 'water' ? 'Water' : 'Bunker'}<br><span class="small">${esc(x.side)}</span></span><span class="num">${show(x.reach)}<small>reach</small></span><span class="num">${x.carry ? show(x.carry) : '–'}<small>carry</small></span></div>`).join('')}</div>` : `<p class="small">${c && (c.hazards || []).length ? 'Nothing between you and the green.' : 'No hazards mapped on this hole. Add them in Map hole.'}</p>`}
      <h3 style="margin-top:16px">Height</h3>
      ${pf && pf.el ? `<div class="prof">${profileSVG(pf)}<div class="row" style="justify-content:space-between"><span class="small" style="margin:0">Tee ${Math.round(pf.el[0])} m</span><b>${dh == null ? '' : Math.abs(dh) < 2 ? 'Flat to the green' : `${Math.abs(Math.round(dh))} m ${dh > 0 ? 'uphill' : 'downhill'} to the green`}</b><span class="small" style="margin:0">Green ${Math.round(pf.el[pf.el.length - 1])} m</span></div></div>` : `<p class="small">${pf && pf.pending ? '<span class="spin"></span>Loading heights…' : 'Map the tee and green to see the height profile.'}</p>`}
      <p class="small">Distances in ${yd() ? 'yards' : 'metres'} from ${P.live ? 'you' : 'the tee'}. Heights are approximate (terrain data on a 90 m grid). Tap the map to measure to any spot.</p></div>`;
  } else if (tab === 'shots') {
    const list = h.shots || [];
    const aims = [...new Set(prefs.clubs.map(x => x.name))].map(n => [n, aimFor(n)]).filter(x => x[1]);
    el.innerHTML = `<div class="pcard"><h3>Shot tracking</h3>
      <p class="small">Stand at your ball, pick the club at the bottom of the map, then tap <b>Mark shot</b> before you hit. Your next mark measures that shot. When you reach the green, tap <b>On green</b>. Distances feed your club averages in Bag.</p>
      ${aims.length ? `<div class="aims">${aims.map(([n, a]) => `<span><b>${esc(n)}</b> ${esc(a.txt)}</span>`).join('')}</div>` : ''}
      ${list.length ? `<div class="shl">${list.map((x, i) => `<div><span><b>${i + 1}.</b> ${esc(x.club || 'No club')}</span><span>${x.to ? show(x.d) + ' ' + U() + (x.target ? ` · ${(v => Math.abs(v) < 3 ? 'on line' : show(Math.abs(v)) + ' ' + (v > 0 ? 'right' : 'left'))(lateral(x.from, x.to, x.target).lat)}` : '') : 'in play'}</span><button data-act="rmshot" data-i="${i}" aria-label="Remove shot ${i + 1}">✕</button></div>`).join('')}</div>` : '<p>No shots marked on this hole yet.</p>'}
    </div>`;
  } else if (tab === 'wx') {
    if (!wx) { el.innerHTML = `<div class="pcard"><p>No weather yet.</p><button class="btn" data-act="wx">Get weather</button></div>`; return; }
    const P = here(), C = greenC(r, cur), brg = P && C ? bearing(P.pt, tgt || C) : null, cmp = brg != null ? windComp(brg) : null, mx = Math.max(10, ...wx.rain.map(x => x.p || 0));
    el.innerHTML = `<div class="pcard"><h3>Weather on the course</h3>
      <div class="figs" style="margin:8px 0"><div class="fig"><span class="num">${Math.round(wx.speed)}</span><span>Wind km/h${wx.gust ? `, gusts ${Math.round(wx.gust)}` : ''}</span></div><div class="fig"><span class="num">${Math.round(wx.temp)}°</span><span>Temperature</span></div>
      ${cmp ? `<div class="fig"><span class="num">${Math.abs(Math.round(cmp.head))}</span><span>km/h ${cmp.head >= 0 ? 'into you' : 'helping'} on this shot</span></div><div class="fig"><span class="num">${Math.abs(Math.round(cmp.cross))}</span><span>km/h ${cmp.cross >= 0 ? 'from the right' : 'from the left'}</span></div>` : ''}</div>
      <label>Chance of rain, next hours</label><div class="rain">${wx.rain.map(x => `<div><span>${x.p ?? 0}%</span><i style="height:${(x.p || 0) / mx * 70}%"></i><span>${x.t.slice(11, 16)}</span></div>`).join('')}</div>
      <p class="small">Updated ${new Date(wxAt).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})} from Open-Meteo. Wind is measured 10 m up, so it’s usually a bit lighter at ball height.</p>
      <button class="btn alt" data-act="wx">Refresh</button></div>`;
  } else if (tab === 'card') {
    const pc = pace(r);
    el.innerHTML = `${leaderboard(r)}<div class="tot"><div><span class="num">${s.n ? s.g : '–'}</span>Thru ${s.n}</div><div><span class="num">${s.n ? tp(s.toPar) : '–'}</span>To par</div><div><span class="num">${s.n ? s.net : '–'}</span>Net</div><div><span class="num">${s.pts}</span>Stableford</div></div>
    <p class="small">Round time <b>${dur(pc.el)}</b>${pc.proj ? ` · on pace for <b>${dur(pc.proj)}</b>` : ''}</p>
    <div class="scroll">${scorecard(r, true)}</div>
    <div class="row" style="margin-top:10px">${r.done ? `<button class="btn y" data-act="finish">Save & close</button>` : `<button class="btn y" data-act="finish">Finish round</button><button class="btn alt" data-act="discard">${armed === 'discard' ? 'Tap again to discard' : 'Discard round'}</button>`}</div>`;
  } else if (tab === 'edit') {
    const hc = c || {}; const has = hc.green && hc.green.center;
    el.innerHTML = `<div class="pcard"><h3>Map hole ${(r.start || 0) + cur + 1}</h3>
      <p class="small">Choose what to place, then tap it on the satellite photo. Greens already outlined on OpenStreetMap snap to their full shape. Your map is saved for next time.</p>
      <div class="grid">${[['green', 'Green centre'], ['front', 'Green front'], ['back', 'Green back'], ['tee', 'Tee'], ['bunker', 'Add bunker'], ['water', 'Add water'], ['pin', 'Today’s pin']].map(([k, t]) => `<button class="btn ${editTool === k ? 'y' : 'alt'}" data-act="tool" data-v="${k}">${t}</button>`).join('')}</div>
      <p class="small" style="margin-top:12px">This hole: ${has ? (hc.green.poly ? 'green outline' : 'green centre') : 'no green yet'}${hc.green && hc.green.front ? ', front' : ''}${hc.green && hc.green.back ? ', back' : ''}${hc.tee ? ', tee' : ''}, ${(hc.hazards || []).length} hazards${h.pin ? ', today’s pin' : ''}.</p>
      <label for="h-note" style="margin-top:14px">Hole note</label><textarea id="h-note" rows="2" placeholder="e.g. Lay up short of the creek with a 7 iron">${esc(hc.note || '')}</textarea>
      <div class="row" style="margin-top:12px">${(hc.hazards || []).length ? `<button class="btn alt" data-act="clrhz">Clear hazards</button>` : ''}${courseOf(r) ? `<button class="btn alt" data-act="sharecourse" data-id="${esc(courseOf(r).id)}">Share course map</button>` : ''}${h.pin ? `<button class="btn alt" data-act="clrpin">Clear today’s pin</button>` : ''}</div></div>`;
  }
}
function scorecard(r, live) {
  const N = r.holes.length, st = r.start || 0, parts = N === 18 ? [[0, 9, 'Out'], [9, 18, 'In']] : [[0, N, 'Tot']];
  return parts.map(([a, b, lab]) => { const hs = r.holes.slice(a, b), tot = f => sum(hs.map(h => f(h) ?? 0));
    const cell = (h, i) => live ? `<td><button data-act="goto" data-i="${a + i}" style="border:0;background:none;padding:0" aria-label="Go to hole ${st + a + i + 1}"><span class="mk ${cls(h)}">${h.strokes ?? '·'}</span></button></td>` : `<td><span class="mk ${cls(h)}">${h.strokes ?? '·'}</span></td>`;
    return `<table class="c9"><tr><th>Hole</th>${hs.map((h, i) => `<th>${st + a + i + 1}</th>`).join('')}<th>${lab}</th></tr>
    <tr><td>Par</td>${hs.map(h => `<td>${h.par}</td>`).join('')}<td>${tot(h => h.par)}</td></tr>
    <tr><td>Score</td>${hs.map(cell).join('')}<td><b>${tot(h => h.strokes) || '–'}</b></td></tr>
    <tr><td>Putts</td>${hs.map(h => `<td>${h.putts ?? ''}</td>`).join('')}<td>${tot(h => h.putts) || ''}</td></tr>
    ${isGroup(r) ? players(r).slice(1).map((p, k) => `<tr><td>${esc(p.name.slice(0, 8))}</td>${hs.map(h => { const v = (h.ps || [])[k]; return `<td><span class="mk ${v == null ? '' : cls({strokes: v, par: h.par})}">${v ?? '·'}</span></td>`; }).join('')}<td><b>${sum(hs.map(h => (h.ps || [])[k] ?? 0)) || '–'}</b></td></tr>`).join('') : ''}</table>`; }).join('');
}
function bump(h, k, dl) {
  let v = h[k];
  if (v == null) v = k === 'strokes' ? (dl > 0 ? h.par : h.par - 1) : (dl > 0 ? 2 : 1); else v = Math.max(k === 'strokes' ? 1 : 0, v + dl);
  h[k] = v; if (h.strokes != null && h.putts != null && h.putts > h.strokes) h.putts = h.strokes;
}
function markShot(onGreen) {
  const r = active(); if (!r) return;
  if (!pos || !onCourse()) { flash('Shot tracking needs a GPS fix at the course'); return; }
  const h = r.holes[cur]; h.shots = h.shots || []; const P = pos.pt;
  const open = h.shots.find(s => !s.to); if (open) closeShot(r, cur, open, P);
  if (!onGreen) { h.shots.push({from: P, to: null, club: shotClub || '', target: tgt || greenC(r, cur), acc: Math.round(pos.acc)}); flash(`Shot ${h.shots.length} marked${shotClub ? ' · ' + shotClub : ''}`); }
  else flash(open ? `Last shot: ${show(open.d)} ${U()}` : 'No shot to end');
  shotClubSet = false; save(); updateLive(); if (tab === 'shots' || tab === 'score') renderPanel();
}
function closeShot(r, i, s, P) {
  s.to = P; s.d = Math.round(dist(s.from, P));
  const c = prefs.clubs.find(x => x.name === s.club); if (c && s.d > 25 && c.name.toLowerCase() !== 'putter') { c.shots.push(s.d); if (c.shots.length > 40) c.shots.shift(); }
  const h = r.holes[i], ch0 = ch(r, i);
  if (h.shots[0] === s && h.par > 3 && !h.fw && ch0 && (ch0.fair || []).length && s.target) { h.fw = ch0.fair.some(p => inPoly(P, p)) ? 'hit' : lateral(s.from, P, s.target).lat > 0 ? 'right' : 'left'; }
}

/* ================= rounds ================= */
function renderRounds() {
  const real = doneRounds(), list = (real.length ? real : SAMPLES).slice().reverse(), el = $('#v-rounds'), a = active();
  el.innerHTML = `<div class="ptitle"><div><div class="eyebrow">${real.length ? `${real.length} round${real.length > 1 ? 's' : ''} played` : 'Sample rounds until you finish one'}</div><h1>Rounds</h1></div></div>
  ${a && !a.done ? `<a href="#play" class="resume"><div>Resume round<span>${esc(a.course)} · hole ${(a.start || 0) + cur + 1}</span></div><span style="font-size:26px">›</span></a>` : ''}
  ${list.map(r => { const s = summ(r); return `<details class="rd" ${openId === r.id ? 'open' : ''}><summary><span class="crs">${esc(r.course)}</span><span class="sc"><span class="num">${s.g}</span><span>${tp(s.toPar)} · net ${s.net} · ${s.pts} pts</span></span><span class="dt">${fmtDate(r.date)} · ${r.holes.length} holes${r.tees ? ' · ' + esc(r.tees) : ''}</span></summary>
    <div class="in">${leaderboard(r)}<div class="rst">${r.ended ? `<span>Time <b>${dur(r.ended - Date.parse(r.created))}</b></span>` : ''}<span>Fairways <b>${s.fw}/${s.fwT}</b></span><span>Greens <b>${s.gir}/${s.girT}</b></span><span>Putts <b>${s.putts}</b></span><span>Handicap <b>${r.hcp}</b></span></div>
    <div class="scroll">${scorecard(r, false)}</div>
    ${r.isSample ? '' : `<div class="row"><button class="btn y" data-act="rimg" data-id="${r.id}">Share image</button><button class="btn alt" data-act="edit" data-id="${r.id}">Edit</button><button class="btn ${armed === r.id ? 'warn' : 'alt'}" data-act="del" data-id="${r.id}">${armed === r.id ? 'Tap again to delete' : 'Delete'}</button></div>`}</div></details>`; }).join('')}`;
}

/* ================= stats ================= */
let charts = {};
function agg(list) {
  const A = {holes: 0, toPar: 0, pts: 0, fwT: 0, fwH: 0, fwL: 0, fwR: 0, girT: 0, gir: 0, putts: 0, puttsN: 0, girPutts: 0, scrT: 0, scr: 0, sandT: 0, sand: 0, pen: 0, dist: [0, 0, 0, 0, 0, 0], byPar: {3: [0, 0], 4: [0, 0], 5: [0, 0]}, g18: [], n18: [], courses: {}, shots: [], appr: [[0, 0], [0, 0], [0, 0], [0, 0]]};
  list.forEach(r => { const s = summ(r);
    if (r.holes.length === 18 && s.n === 18) { A.g18.push(s.g); A.n18.push(s.net); const c = A.courses[r.course] || (A.courses[r.course] = {n: 0, t: 0, best: 999}); c.n++; c.t += s.g; c.best = Math.min(c.best, s.g); }
    r.holes.forEach((h, i) => { (h.shots || []).forEach(x => { if (x.to && x.target && x.club) A.shots.push({club: x.club, d: x.d, lat: lateral(x.from, x.to, x.target).lat}); });
      if (h.strokes == null) return; A.holes++; A.toPar += h.strokes - h.par; A.pts += Math.max(0, 2 + h.par + shotsOn(r, i) - h.strokes); A.pen += h.pen || 0;
      const d = h.strokes - h.par; A.dist[d <= -2 ? 0 : d === -1 ? 1 : d === 0 ? 2 : d === 1 ? 3 : d === 2 ? 4 : 5]++;
      const bp = A.byPar[h.par]; if (bp) { bp[0] += h.strokes; bp[1]++; }
      if (h.par > 3 && h.fw) { A.fwT++; if (h.fw === 'hit') A.fwH++; else if (h.fw === 'left') A.fwL++; else A.fwR++; }
      if (h.putts != null) { A.putts += h.putts; A.puttsN++; A.girT++; const g = h.strokes - h.putts <= h.par - 2; if (g) { A.gir++; A.girPutts += h.putts; } else { A.scrT++; if (h.strokes <= h.par) A.scr++; }
        const ap = (h.shots || []).filter(x => x.target).slice(-1)[0]; if (ap) { const ad = dist(ap.from, ap.target), b = ad < 100 ? 0 : ad < 150 ? 1 : ad < 200 ? 2 : 3; A.appr[b][1]++; if (g) A.appr[b][0]++; } }
      if (h.sand > 0) { A.sandT++; if (h.strokes <= h.par) A.sand++; } }); });
  return A;
}
let dispClub = '';
function hcpCard() {
  const H = hcpIndex();
  if (H.idx == null) return `<div class="card"><h3>Handicap index</h3><p class="small">Enter the course rating and slope when you start a round. After ${3 - H.n} more complete 18-hole round${3 - H.n === 1 ? '' : 's'} with them, Golfama estimates your index the World Handicap System way.</p></div>`;
  const last = H.ds.slice(-8);
  return `<div class="card hcp"><div class="row" style="justify-content:space-between;align-items:flex-end"><div><h3 style="margin:0">Handicap index</h3><span class="small">Estimate from your last ${H.n} rated rounds (best ${H.k})</span></div><span class="num big">${H.idx.toFixed(1)}</span></div>
  <div class="diffs">${last.map(x => `<span title="${esc(x.r.course)}">${x.d.toFixed(1)}</span>`).join('')}</div>
  <p class="small">Not an official Golf Australia handicap. Official ones come from rounds you submit through your club.</p>${Math.abs(H.idx - prefs.hcp) >= 0.1 ? `<button class="btn alt" data-act="useidx" data-v="${H.idx}">Use ${H.idx.toFixed(1)} as my handicap</button>` : ''}</div>`;
}
function sgCard(A) {
  const rows = sgEstimate(A); if (!rows || !rows.length) return '';
  const worst = rows.slice().sort((a, b) => b[1] - a[1])[0], mx = Math.max(1, ...rows.map(x => Math.abs(x[1])));
  return `<div class="card"><h3>Where your shots go</h3><p class="small">Shots lost per round against a scratch golfer, estimated from your stats.</p>
  <div class="sg">${rows.map(([l, v]) => `<div class="sgr${l === worst[0] && v > 0.5 ? ' worst' : ''}"><span>${l}</span><div class="sgb"><i style="width:${Math.abs(v) / mx * 50}%;${v > 0 ? 'right:50%;background:var(--birdie)' : 'left:50%;background:var(--grn)'}"></i></div><b>${v > 0 ? '−' : '+'}${Math.abs(r1(v)).toFixed(1)}</b></div>`).join('')}</div>
  ${worst[1] > 0.5 ? `<p class="rs" style="margin-top:12px">Biggest opportunity: ${worst[0].toLowerCase()}</p>` : ''}</div>`;
}
function renderStats() {
  const real = doneRounds(), all = real.length ? real : SAMPLES, list = range ? all.slice(-range) : all, A = agg(list), el = $('#v-stats');
  const per18 = x => A.holes ? r1(x / A.holes * 18) : 0, avg = a => a.length ? r1(sum(a) / a.length) : '–';
  charts.trend = list.map(r => { const s = summ(r); return s.n ? s.toPar / s.n * 18 : null; }).filter(v => v != null);
  const v = charts.trend, half = Math.ceil(v.length / 2), mean = a => sum(a) / (a.length || 1), delta = v.length > 3 ? r1(mean(v.slice(half)) - mean(v.slice(0, half))) : 0;
  const bar = (lab, a, b, note) => `<div class="bl"><span>${lab}</span><div class="bar"><i style="width:${pct(a, b)}%"></i></div><b>${b ? pct(a, b) + '%' : '–'}</b></div>${note ? `<p class="small" style="margin:-6px 0 0">${note}</p>` : ''}`;
  const dl = ['Eagle or better', 'Birdie', 'Par', 'Bogey', 'Double', 'Triple +'], dc = ['var(--eagle)', 'var(--birdie)', 'var(--fair)', 'var(--bogey)', 'var(--dbl)', '#555'], mx = Math.max(...A.dist, 1);
  const mL = pct(A.fwL, A.fwT), mH = pct(A.fwH, A.fwT), mR = A.fwT ? 100 - mL - mH : 0;
  const clubsWith = [...new Set(A.shots.map(s => s.club))]; if (!clubsWith.includes(dispClub)) dispClub = clubsWith[0] || '';
  const ds = A.shots.filter(s => s.club === dispClub); charts.disp = ds;
  const dAvg = ds.length ? sum(ds.map(s => s.d)) / ds.length : 0, dLat = ds.length ? sum(ds.map(s => s.lat)) / ds.length : 0, dSd = ds.length > 1 ? Math.sqrt(sum(ds.map(s => (s.lat - dLat) ** 2)) / ds.length) : 0;
  el.innerHTML = `<div class="ptitle"><div><div class="eyebrow">${real.length ? 'Your game' : 'Sample rounds until you finish one'}</div><h1>Stats</h1></div></div><div class="seg" style="margin-top:12px" role="group" aria-label="Rounds included">${[[5, 'Last 5'], [10, 'Last 10'], [20, 'Last 20'], [0, 'All']].map(([x, t]) => `<button data-act="range" data-v="${x}" aria-pressed="${range === x}">${t}</button>`).join('')}</div>
  <h2 class="find">${A.holes ? `You average ${tp(per18(A.toPar))} per 18 holes` : 'No holes scored yet'}</h2>
  <p class="small">${list.length} round${list.length === 1 ? '' : 's'}${delta ? ` · ${delta < 0 ? 'improving by ' + Math.abs(delta) + ' shots' : 'up ' + delta + ' shots'} from your earlier to your later rounds` : ''}</p>
  <div class="figs"><div class="fig hl"><span class="num">${avg(A.g18)}</span><span>Avg score, 18 holes</span></div><div class="fig"><span class="num">${avg(A.n18)}</span><span>Avg net score</span></div><div class="fig"><span class="num">${per18(A.pts)}</span><span>Stableford pts per 18</span></div><div class="fig"><span class="num">${A.puttsN ? r1(A.putts / A.puttsN * 18) : '–'}</span><span>Putts per 18</span></div></div>
  ${hcpCard()}${sgCard(A)}
  <div class="card"><h3>Score to par, round by round</h3><svg id="trend" class="chart" style="height:180px" role="img" aria-label="Score to par per 18 holes for each round, oldest to newest"></svg><p class="small">Oldest on the left. 9-hole rounds are doubled to compare.</p></div>
  <div class="two">
    <div class="card"><h3>Ball striking and short game</h3><div class="bars">${bar('Fairways hit', A.fwH, A.fwT)}${bar('Greens in reg', A.gir, A.girT)}${bar('Scrambling', A.scr, A.scrT, 'Par or better after missing the green')}${bar('Sand saves', A.sand, A.sandT, 'Par or better on holes with a bunker shot')}</div>
      <p class="small" style="margin-top:12px">Putts per green hit <b>${A.gir ? r1(A.girPutts / A.gir) : '–'}</b> · Penalties per 18 <b>${per18(A.pen)}</b></p></div>
    <div class="card"><h3>Off the tee</h3>
      ${A.fwT ? `<div class="miss"><div style="width:${mL}%;background:var(--bogey)">${mL > 12 ? 'Left ' + mL + '%' : ''}</div><div style="width:${mH}%;background:var(--fair)">${mH > 12 ? 'Fairway ' + mH + '%' : ''}</div><div style="width:${mR}%;background:var(--birdie)">${mR > 12 ? 'Right ' + mR + '%' : ''}</div></div>
      <p class="small">${A.fwL === A.fwR ? 'Misses are even both sides.' : `Most misses go ${A.fwR > A.fwL ? 'right' : 'left'}: ${Math.max(A.fwL, A.fwR)} of ${A.fwL + A.fwR}.`} Par 4s and 5s only.</p>` : '<p class="small">Mark the tee shot on par 4s and 5s to see this.</p>'}
      <h3 style="margin-top:16px">By par</h3>${[3, 4, 5].map(p => { const [t, n] = A.byPar[p]; return `<div class="bl"><span>Par ${p}s</span><span>${n ? r1(t / n) : '–'}</span><b>${n ? tp(r1(t / n - p)) : ''}</b></div>`; }).join('')}</div>
  </div>
  <div class="card"><h3>Dispersion</h3>
    ${dispClub ? `<label for="dc">Club</label><select id="dc" style="max-width:220px">${clubsWith.map(c => `<option ${c === dispClub ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <svg id="disp" class="chart" style="height:260px;margin-top:8px" role="img" aria-label="Where tracked shots with this club finished, left and right of the target line"></svg>
      <p class="small">${ds.length} shot${ds.length > 1 ? 's' : ''} · average ${show(dAvg)} ${U()} · ${Math.abs(dLat) < 2 ? 'centred on your line' : `${show(Math.abs(dLat))} ${U()} ${dLat > 0 ? 'right' : 'left'} on average`} · spread ±${show(dSd)} ${U()}</p>` : '<p class="small">Mark shots during a round (Play › Mark shot) to see where each club really goes.</p>'}</div>
  <div class="two"><div class="card"><h3>Approach</h3>${A.appr.some(x => x[1]) ? `<div class="bars">${['Under 100', '100–150', '150–200', '200 +'].map((l, i) => bar(l + ' ' + U(), A.appr[i][0], A.appr[i][1])).join('')}</div><p class="small">Greens hit from each distance, using your last tracked shot into each hole.</p>` : '<p class="small">Track shots to see your greens-hit rate by approach distance.</p>'}</div>
  <div class="card"><h3>How your holes finish</h3><div class="bars">${dl.map((l, i) => `<div class="bl"><span>${l}</span><div class="bar"><i style="width:${A.dist[i] / mx * 100}%;background:${dc[i]}"></i></div><b>${pct(A.dist[i], A.holes)}%</b></div>`).join('')}</div></div></div>
  <div class="card"><h3>By course</h3>${Object.keys(A.courses).length ? `<div class="scroll"><table class="ct"><tr><th>Course</th><th>Rounds</th><th>Avg</th><th>Best</th></tr>${Object.entries(A.courses).map(([c, x]) => `<tr><td>${esc(c)}</td><td>${x.n}</td><td>${r1(x.t / x.n)}</td><td>${x.best}</td></tr>`).join('')}</table></div>` : '<p class="small">Complete 18-hole rounds show here.</p>'}</div>`;
  ['trend', 'disp'].forEach(id => { const s = document.getElementById(id); if (s) chartRO.observe(s); }); drawCharts();
}
function drawCharts() {
  const t = $('#trend'); if (t) { const v = charts.trend, w = t.clientWidth || 320, h = 180, px = 30; t.setAttribute('viewBox', `0 0 ${w} ${h}`);
    if (!v.length) t.innerHTML = ''; else { const mn = Math.min(0, ...v), mx = Math.max(1, ...v), x = i => v.length < 2 ? w / 2 : px + i * (w - 2 * px) / (v.length - 1), y = q => 22 + (mx - q) / ((mx - mn) || 1) * (h - 44), lo = Math.min(...v);
      t.innerHTML = `<line x1="${px}" x2="${w - px}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)" stroke-width="2" stroke-dasharray="5 5"/><text x="2" y="${y(0) + 4}" class="tl">Par</text><polyline points="${v.map((q, i) => x(i) + ',' + y(q)).join(' ')}" fill="none" stroke="var(--fair)" stroke-width="3" stroke-linejoin="round"/>` + v.map((q, i) => `<circle cx="${x(i)}" cy="${y(q)}" r="5" fill="var(--deep)" stroke="var(--bg)" stroke-width="2"/>` + ((i === 0 || i === v.length - 1 || q === lo) ? `<text x="${x(i)}" y="${y(q) - 10}" text-anchor="middle" class="tl">${tp(Math.round(q))}</text>` : '')).join(''); } }
  const d = $('#disp'); if (d) { const v = charts.disp, w = d.clientWidth || 320, h = 260; d.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const maxD = Math.max(50, ...v.map(s => s.d)) * 1.1, maxL = Math.max(20, ...v.map(s => Math.abs(s.lat))) * 1.2, cx = w / 2, x = l => cx + l / maxL * (w / 2 - 20), y = q => h - 20 - q / maxD * (h - 40);
    d.innerHTML = `<line x1="${cx}" x2="${cx}" y1="10" y2="${h - 20}" stroke="var(--line)" stroke-width="2" stroke-dasharray="5 5"/><text x="${cx}" y="${h - 4}" text-anchor="middle" class="tl">Target line</text><text x="6" y="${h - 4}" class="tl">Left</text><text x="${w - 6}" y="${h - 4}" text-anchor="end" class="tl">Right</text>` + v.map(s => `<circle cx="${x(s.lat)}" cy="${y(s.d)}" r="6" fill="var(--birdie)" opacity=".75"/>`).join('') + (v.length ? `<text x="${cx + 6}" y="${y(maxD / 1.1) + 4}" class="tl">${show(maxD / 1.1)} ${U()}</text>` : ''); }
}
const chartRO = new ResizeObserver(() => drawCharts());

/* ================= bag & settings ================= */
const pl = {d: 140, wind: 0, elev: 0, temp: 21, alt: 0};
function plCalc() { const d = fromIn(pl.d), w = pl.wind, parts = [['Wind', w > 0 ? d * 0.0062 * w : d * 0.0031 * w], ['Slope', fromIn(pl.elev)], ['Temperature', -d * 0.0015 * (pl.temp - 21)], ['Altitude', -d * 0.0033 * (pl.alt / 100)]]; const tot = d + sum(parts.map(p => p[1])); return {tot, parts, pick: pickClub(tot)}; }
function plOut() {
  const p = plCalc(), o = $('#plout'); if (!o) return;
  o.innerHTML = `<p>Plays like</p><span class="num">${show(p.tot)}<small>${U()}</small></span><p>${p.pick ? `Club: <b>${esc(p.pick.c.name)}</b> (${show(p.pick.d)} ${U()})` : 'Add clubs to get a suggestion'}</p><div class="brk">${p.parts.map(([l, v]) => { const n = Math.round(yd() ? v * 1.0936 : v); return `<span>${l}: ${n >= 0 ? '+' : ''}${n} ${U()}</span>`; }).join('')}</div>`;
  const lab = {d: `${pl.d} ${U()}`, wind: pl.wind === 0 ? 'Calm' : `${Math.abs(pl.wind)} km/h ${pl.wind > 0 ? 'into you' : 'helping'}`, elev: `${pl.elev > 0 ? '+' : ''}${pl.elev} ${U()} ${pl.elev > 0 ? 'uphill' : pl.elev < 0 ? 'downhill' : ''}`, temp: `${pl.temp} °C`, alt: `${pl.alt} m above sea level`};
  for (const k in lab) { const e = document.getElementById('lv-' + k); if (e) e.textContent = lab[k]; }
}
let installEvt = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (curView === 'bag') renderBag(); });
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function renderBag() {
  const el = $('#v-bag'), rg = (k, lab, min, max, st) => `<div class="rng"><div><label for="pl-${k}" style="margin:0">${lab}</label><span id="lv-${k}"></span></div><input type="range" id="pl-${k}" data-pl="${k}" min="${min}" max="${max}" step="${st}" value="${pl[k]}"></div>`;
  const cs = Object.values(courses);
  el.innerHTML = `<div class="ptitle"><div><div class="eyebrow">Clubs, tools and settings</div><h1>Bag</h1></div></div>${standalone() ? '' : `<div class="card" style="background:linear-gradient(135deg,#1f9d57,#105a32);border:0"><h3>Install Golfama</h3>${installEvt ? `<button class="btn y" data-act="install">Install app</button>` : `<p style="margin:0">On iPhone: tap the <b>Share</b> button in Safari, then <b>Add to Home Screen</b>. It opens full screen like a normal app and works offline once you’ve loaded your course.</p>`}</div>`}
  <h3 style="font-size:28px;margin:22px 0 12px">Plays-like calculator</h3>
  <div class="pl2"><div>${rg('d', 'Distance to the pin', yd() ? 30 : 25, yd() ? 260 : 240, 1)}${rg('wind', 'Wind', -40, 40, 1)}${rg('elev', 'Elevation change', -30, 30, 1)}${rg('temp', 'Temperature', 0, 42, 1)}${rg('alt', 'Course altitude', 0, 2000, 50)}</div><div class="plout" id="plout" aria-live="polite"></div></div>
  <p class="small">Rules of thumb: headwind adds about 1% per mph and tailwind takes off about half that; each ${U()} of rise adds a ${U()}; warm air and altitude make the ball fly further. During a round these come from live weather and terrain height automatically.</p>
  <div class="card"><h3>Range session</h3><p class="small">Hit a few balls with one club and enter each carry from the range markers or a launch monitor. They count towards your club averages.</p>
    <form id="rangeF" class="grid"><div><label for="rg-club">Club</label><select id="rg-club">${fullClubs().map(c => `<option ${c.name === rangeS.club ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div><div><label for="rg-d">Carry (${U()})</label><div class="row" style="flex-wrap:nowrap"><input id="rg-d" type="number" inputmode="numeric" placeholder="e.g. 140"><button class="btn y">Add</button></div></div></form>
    <div id="rg-out">${rangeOut()}</div></div>
  <div class="card"><h3>My bag</h3><p class="small">Once a club has 3 or more tracked shots, its average replaces the carry you typed.</p>
  ${prefs.clubs.map(c => `<details class="club" data-id="${c.id}"><summary><span>${esc(c.name)}</span><span class="d">${c.name.toLowerCase() === 'putter' ? '' : show(clubDist(c)) + '<small>' + U() + (c.shots.length ? ' · ' + c.shots.length + ' shot' + (c.shots.length > 1 ? 's' : '') : '') + '</small>'}</span></summary>
    <div class="in"><div class="grid"><div><label>Name</label><input data-cf="name" data-id="${c.id}" value="${esc(c.name)}"></div><div><label>Carry (${U()})</label><input type="number" inputmode="numeric" data-cf="carry" data-id="${c.id}" value="${show(c.carry)}"></div></div>
    <form class="row" data-log="${c.id}"><input type="number" inputmode="numeric" placeholder="Add a measured shot (${U()})" style="flex:1" aria-label="Measured shot distance"><button class="btn">Add</button></form>
    ${c.shots.length ? `<div class="shots">${c.shots.map((s, i) => `<button data-act="rmcshot" data-id="${c.id}" data-i="${i}" aria-label="Remove ${show(s)}">${show(s)} ✕</button>`).join('')}</div>` : ''}
    ${(a => a ? `<p class="small" style="margin:0">Finishes ${show(Math.abs(a.m))} ${U()} ${a.m > 0 ? 'right' : 'left'} on average from ${a.n} tracked shots: <b>${esc(a.txt)}</b>.</p>` : '')(aimFor(c.name))}
    <div><button class="btn alt" data-act="rmclub" data-id="${c.id}">${armed === c.id ? 'Tap again to remove' : 'Remove club'}</button></div></div></details>`).join('')}
  <div class="row" style="margin-top:12px"><button class="btn" data-act="addclub">Add club</button></div></div>
  <div class="card"><h3>Settings</h3><div class="grid">
    <div><label for="set-hcp">Handicap index</label><input id="set-hcp" type="number" step="0.1" inputmode="decimal" value="${prefs.hcp}"></div>
    <div><label>Distances in</label><div class="seg">${[['m', 'Metres'], ['yd', 'Yards']].map(([x, t]) => `<button data-act="unit" data-v="${x}" aria-pressed="${prefs.unit === x}">${t}</button>`).join('')}</div></div></div>
    <div style="margin-top:12px"><label for="set-name">Your name (for group games)</label><input id="set-name" value="${esc(prefs.name || '')}" placeholder="You" autocomplete="given-name"></div>
    <label class="tog" style="margin-top:10px"><input type="checkbox" id="set-headup" ${prefs.headUp ? 'checked' : ''}> Turn the map so each hole points up</label>
    <label class="tog"><input type="checkbox" id="set-voice" ${prefs.voice ? 'checked' : ''}> Read distances out on each new hole</label>
    <label class="tog"><input type="checkbox" id="set-auto" ${prefs.autoHole ? 'checked' : ''}> Switch holes when I reach the next tee</label>
    <label class="tog"><input type="checkbox" id="set-track" ${prefs.track ? 'checked' : ''}> Track shots with GPS</label>
    <label class="tog"><input type="checkbox" id="set-wake" ${prefs.wake ? 'checked' : ''}> Keep the screen on during a round</label></div>
  <div class="card"><h3>Tee ratings</h3><p class="small">Fill in tees, course rating, slope, par and stroke index automatically from GolfCourseAPI.com. It’s free: sign up with your email, copy your API key, and paste it here. The key stays on this phone.</p>
    <div class="row"><a class="btn alt" href="https://golfcourseapi.com" target="_blank" rel="noopener">Get a free key</a></div>
    <label for="set-gca" style="margin-top:12px">Your API key</label><input id="set-gca" value="${esc(prefs.gcaKey || '')}" placeholder="Paste your key" autocomplete="off" autocapitalize="off" spellcheck="false">
    <label style="margin-top:12px">Show tees for</label><div class="seg">${[['male', 'Men'], ['female', 'Women']].map(([x, t]) => `<button data-act="gender" data-v="${x}" aria-pressed="${(prefs.gender || 'male') === x}">${t}</button>`).join('')}</div>
    <p class="small">Free keys allow 35 look-ups a day. Each course uses two the first time, then it’s saved on your phone.</p></div>
  <div class="card"><h3>Saved courses</h3>${cs.length ? cs.map(c => `<div class="lrow"><span><b>${esc(c.name)}</b><br><span class="small">${mappedCount(c)} of ${c.holes.length} holes mapped${c.gca ? ' · tee ratings saved' : ''}</span></span><span class="row"><button class="btn alt" data-act="sharecourse" data-id="${esc(c.id)}">Share</button>${c.osm ? `<button class="btn alt" data-act="refresh" data-id="${esc(c.id)}">Update</button>` : ''}<button class="btn ${armed === c.id ? 'warn' : 'alt'}" data-act="rmcourse" data-id="${esc(c.id)}">${armed === c.id ? 'Tap again' : 'Remove'}</button></span></div>`).join('') : '<p class="small">Courses you play are saved here so they work without signal.</p>'}
    <p class="small">“Share” sends your map, notes and all, to a mate. “Update” downloads the latest OpenStreetMap data and keeps the greens you mapped yourself.</p>
    <label class="btn alt" style="margin:0;color:var(--ink);font-size:16px">Add a course file<input type="file" id="importf" accept=".json,application/json" hidden></label></div>
  <div class="card"><h3>Your data</h3>${rounds.length >= 3 && Date.now() - (prefs.lastBackup || 0) > 30 * 864e5 ? `<p class="nudge">${prefs.lastBackup ? 'It’s been over a month since your last backup.' : 'You haven’t backed up yet.'} Your rounds only live on this phone.</p>` : ''}<p class="small">Everything stays on this phone. Save a backup to iCloud Drive (choose <b>Save to Files</b>), then restore it on a new phone.</p>
    <div class="row"><button class="btn y" data-act="backup">Save backup</button><label class="btn alt" style="margin:0;color:var(--ink);font-size:16px">Restore backup<input type="file" id="restore" accept=".json,application/json" hidden></label></div></div>
  <p class="small">Map data © OpenStreetMap contributors. Satellite imagery © Esri. Weather and terrain height by Open-Meteo.</p>`;
  plOut();
}

/* ================= extras: orientation, voice, auto hole ================= */
const canRotate = () => typeof L !== 'undefined' && L.Map && typeof L.Map.prototype.setBearing === 'function';
function northAngle() { try { if (!map || !canRotate()) return 0; const c = map.getCenter(), a = map.latLngToContainerPoint(c), b = map.latLngToContainerPoint([c.lat + 0.0005, c.lng]); return deg(Math.atan2(b.x - a.x, a.y - b.y)); } catch (e) { return 0; } }
function holeBearing() { const r = active(), h = ch(r, cur), C = greenC(r, cur); const from = (h && h.tee) || (pos && onCourse() ? pos.pt : null); return from && C && dist(from, C) > 30 ? bearing(from, C) : null; }
function applyBearing() {
  if (!map || !canRotate()) return;
  try {
    const b = prefs.headUp ? holeBearing() : null;
    if (b == null) { map.setBearing(0); return; }
    let best = 0, err = 999;
    for (const cand of [b, (360 - b) % 360]) { map.setBearing(cand); const e = Math.abs((((northAngle() + b) % 360) + 540) % 360 - 180); if (e < err) { err = e; best = cand; } }
    map.setBearing(best);
  } catch (e) {}
  const n = $('#bNorth svg'); if (n) n.style.transform = `rotate(${northAngle()}deg)`;
}
function speakNow(t) { try { if (!('speechSynthesis' in window)) { flash('Voice isn’t available on this phone'); return; } speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'en-AU'; u.rate = 1; speechSynthesis.speak(u); } catch (e) {} }
function distanceWords() {
  const r = active(); if (!r) return ''; const P = here(), C = greenC(r, cur), h = ch(r, cur), hr = r.holes[cur], unit = yd() ? 'yards' : 'metres';
  let t = `Hole ${(r.start || 0) + cur + 1}, par ${hr.par}. `;
  if (!P || !C) return t + (C ? 'Waiting for GPS.' : 'This green is not mapped yet.');
  const f = fmb(P.pt, C, h), p = playsLike(f.m, P.pt, C);
  t += `${show(f.m)} ${unit} to the middle. Front ${show(f.f)}, back ${show(f.b)}.`;
  if (Math.abs(p.tot - f.m) >= 3) t += ` Plays ${show(p.tot)}.`;
  const z = hazardsFrom(P.pt, C, h)[0]; if (z) t += ` ${z.z.kind === 'water' ? 'Water' : 'Bunker'} ${z.side === 'In your line' ? 'in your line' : 'on the ' + z.side.toLowerCase()}, ${show(z.reach)} to reach${z.carry ? `, ${show(z.carry)} to carry` : ''}.`;
  if (wx && wx.speed >= 8) t += ` Wind ${Math.round(wx.speed)} kilometres an hour, ${windWords(bearing(P.pt, C)).toLowerCase()}.`;
  if (h && h.note) t += ' Your note: ' + h.note;
  return t;
}
let autoAt = 0;
function autoHole() {
  const r = active(); if (!r || !prefs.autoHole || !onCourse() || editTool) return;
  const nx = cur + 1; if (nx >= r.holes.length) return; const h = ch(r, nx);
  if (h && h.tee && r.holes[cur].strokes != null && dist(pos.pt, h.tee) < 25 && Date.now() - autoAt > 45000) { autoAt = Date.now(); goHole(nx, true); flash(`Hole ${(r.start || 0) + nx + 1} · par ${r.holes[nx].par}`); }
}

/* ================= extras: time, elevation ================= */
const dur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${pad2(m % 60)}m` : `${m} min`; };
function pace(r) { const t0 = Date.parse(r.created) || Date.now(), t1 = r.ended || Date.now(), n = summ(r).n, el = t1 - t0; return {el, n, proj: n >= 3 ? el / n * r.holes.length : null}; }
function holeProfile(r) {
  const h = ch(r, cur), C = greenC(r, cur), P = here(); const a = (h && h.tee) || (P && P.pt); if (!a || !C) return null;
  const path = h && h.path && h.path.length > 1 ? h.path : [a, C], len = sum(path.slice(1).map((p, i) => dist(path[i], p)));
  let pts = densify(path, Math.max(8, len / 12)); if (pts.length > 16) pts = pts.filter((_, i) => i % Math.ceil(pts.length / 16) === 0).concat([C]);
  const el = pts.map(elevOf); if (el.some(v => v == null)) return {pending: true};
  return {el, len};
}
function profileSVG(pf) {
  const w = 320, hgt = 70, mn = Math.min(...pf.el), mx = Math.max(...pf.el), sp = Math.max(4, mx - mn), x = i => i / (pf.el.length - 1) * w, y = v => hgt - 8 - (v - mn) / sp * (hgt - 20);
  const line = pf.el.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${hgt}" preserveAspectRatio="none" class="chart" style="height:70px" role="img" aria-label="Height profile from tee to green"><polygon points="0,${hgt} ${line} ${w},${hgt}" fill="rgba(52,209,122,.18)"/><polyline points="${line}" fill="none" stroke="var(--grn)" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>`;
}

/* ================= extras: group play ================= */
const FMTS = [['stroke', 'Stroke'], ['stableford', 'Stableford'], ['match', 'Match play'], ['skins', 'Skins']];
const players = r => r.players && r.players.length > 1 ? r.players : [{name: prefs.name || 'You', hcp: r.hcp}];
const isGroup = r => !!(r && r.players && r.players.length > 1);
function shotsFor(r, i, hcp) { const N = r.holes.length, h = Math.round(hcp || 0); if (!h) return 0; const si = r.holes[i].si || i + 1; const rank = r.holes.filter((x, j) => { const s = x.si || j + 1; return s < si || (s === si && j < i); }).length + 1; const a = Math.abs(h), base = Math.floor(a / N), rem = a % N; return h > 0 ? base + (rank <= rem ? 1 : 0) : -(base + (rank > N - rem ? 1 : 0)); }
const pHcp = (r, k) => k === 0 ? r.hcp : players(r)[k].hcp;
function pScore(r, i, k) { const h = r.holes[i]; return k === 0 ? h.strokes : ((h.ps || [])[k - 1] ?? null); }
function pSumm(r, k) { let g = 0, p = 0, n = 0, net = 0, pts = 0; r.holes.forEach((h, i) => { const s = pScore(r, i, k); if (s == null) return; const sh = shotsFor(r, i, pHcp(r, k)); g += s; p += h.par; n++; net += s - sh; pts += Math.max(0, 2 + h.par + sh - s); }); return {g, p, n, toPar: g - p, net, netPar: net - p, pts}; }
function matchStatus(r) {
  const ps = players(r); if (ps.length < 2) return ''; const diff = Math.round((r.hcp || 0) - (ps[1].hcp || 0)), N = r.holes.length; let up = 0, played = 0;
  for (let i = 0; i < N; i++) { const a = pScore(r, i, 0), b = pScore(r, i, 1); if (a == null || b == null) continue; played++; const s = shotsFor(r, i, Math.abs(diff)); const na = a - (diff > 0 ? s : 0), nb = b - (diff < 0 ? s : 0); if (na < nb) up++; else if (nb < na) up--; }
  if (!played) return `${ps[0].name} v ${ps[1].name}: all square`;
  const lead = up > 0 ? ps[0].name : ps[1].name, left = N - played;
  if (up === 0) return `All square after ${played}`;
  if (Math.abs(up) > left) return left ? `${lead} won ${Math.abs(up)}&${left}` : `${lead} won ${Math.abs(up)} up`;
  return `${lead} ${Math.abs(up)} up after ${played}`;
}
function skins(r) { const ps = players(r), won = ps.map(() => 0); let carry = 1; r.holes.forEach((h, i) => { const sc = ps.map((p, k) => { const s = pScore(r, i, k); return s == null ? null : s - shotsFor(r, i, pHcp(r, k)); }); if (sc.some(v => v == null)) return; const mn = Math.min(...sc); if (sc.filter(v => v === mn).length === 1) { won[sc.indexOf(mn)] += carry; carry = 1; } else carry++; }); return {won, carry}; }
function leaderboard(r) {
  if (!isGroup(r)) return ''; const ps = players(r), fm = r.fmt || 'stroke', sk = skins(r), rows = ps.map((p, k) => ({p, k, s: pSumm(r, k)}));
  rows.sort((a, b) => fm === 'stableford' ? b.s.pts - a.s.pts : fm === 'skins' ? sk.won[b.k] - sk.won[a.k] : (a.s.n && b.s.n ? a.s.netPar - b.s.netPar : b.s.n - a.s.n));
  const ms = fm === 'match' ? matchStatus(r) : '';
  return `<div class="lb">${ms ? `<div class="ms">${esc(ms)}</div>` : ''}<table class="ct"><tr><th>${esc((FMTS.find(f => f[0] === fm) || FMTS[0])[1])}</th><th>Thru</th><th>Gross</th><th>Net</th><th>${fm === 'skins' ? 'Skins' : 'Pts'}</th></tr>${rows.map((x, i) => `<tr${i === 0 && rows[0].s.n ? ' class="lead"' : ''}><td>${esc(x.p.name)}</td><td>${x.s.n}</td><td>${x.s.n ? x.s.g : '–'}</td><td>${x.s.n ? tp(x.s.netPar) : '–'}</td><td>${fm === 'skins' ? sk.won[x.k] : x.s.pts}</td></tr>`).join('')}</table>${fm === 'skins' && sk.carry > 1 ? `<p class="small">${sk.carry - 1} skin${sk.carry > 2 ? 's' : ''} carrying over</p>` : ''}</div>`;
}
const prow = (n = '', hc = '') => `<div class="prow"><input class="pn" placeholder="Name" value="${esc(n)}" autocomplete="off" aria-label="Player name"><input class="ph" type="number" inputmode="numeric" placeholder="Hcp" value="${esc(hc)}" aria-label="Player playing handicap"><button type="button" class="btn alt" data-act="rmp" aria-label="Remove player">✕</button></div>`;

/* ================= extras: handicap, strokes gained, aim ================= */
function differentials() { return doneRounds().filter(r => r.holes.length === 18 && r.cr && r.slope && r.holes.every(h => h.strokes != null)).map(r => { const ags = sum(r.holes.map((h, i) => Math.min(h.strokes, h.par + 2 + shotsOn(r, i)))); return {r, d: r1((113 / r.slope) * (ags - r.cr))}; }); }
const WHS = {3: [1, -2], 4: [1, -1], 5: [1, 0], 6: [2, -1], 7: [2, 0], 8: [2, 0], 9: [3, 0], 10: [3, 0], 11: [3, 0], 12: [4, 0], 13: [4, 0], 14: [4, 0], 15: [5, 0], 16: [5, 0], 17: [6, 0], 18: [6, 0], 19: [7, 0], 20: [8, 0]};
function hcpIndex() { const ds = differentials().slice(-20); if (ds.length < 3) return {n: ds.length, idx: null, ds}; const [k, adj] = WHS[ds.length]; const best = ds.map(x => x.d).sort((a, b) => a - b).slice(0, k); return {n: ds.length, idx: Math.min(54, r1(sum(best) / k + adj)), ds, k}; }
function courseHcp(idx, cr, sl, par, nine) { if (!(sl > 0) || !(cr > 0)) return null; const i = nine ? idx / 2 : idx; return Math.round(i * sl / 113 + (cr - par)); }
function sgEstimate(A) {
  if (A.holes < 9) return null; const f = 18 / A.holes;
  const fwMiss = A.fwT ? (1 - A.fwH / A.fwT) * 14 : null, pen = A.pen * f, gir = A.girT ? A.gir / A.girT * 18 : null, scr = A.scrT ? A.scr / A.scrT : null, putts = A.puttsN ? A.putts / A.puttsN * 18 : null;
  const rows = [['Off the tee', fwMiss == null ? null : (fwMiss - 5.6) * 0.3 + pen * 0.8], ['Approach', gir == null ? null : (12 - gir) * 0.55], ['Short game', gir == null || scr == null ? null : (18 - gir) * (0.55 - scr)], ['Putting', putts == null ? null : putts - 29.5]];
  return rows.filter(x => x[1] != null);
}
function aimFor(club) { if (!club) return null; const xs = []; rounds.forEach(r => r.holes.forEach(h => (h.shots || []).forEach(s => { if (s.club === club && s.to && s.target && s.d > 30) xs.push(lateral(s.from, s.to, s.target).lat); }))); if (xs.length < 4) return null; const m = sum(xs) / xs.length; return Math.abs(m) < 4 ? {n: xs.length, m, txt: 'aim straight'} : {n: xs.length, m, txt: `aim ${show(Math.abs(m))} ${U()} ${m > 0 ? 'left' : 'right'}`}; }

/* ================= extras: sharing ================= */
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'course';
async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); } catch (x) {} a.remove(); return true; } }
function shareFile(file, title) {
  try { if (navigator.canShare && navigator.canShare({files: [file]})) return navigator.share({files: [file], title}).catch(e => { if (e.name !== 'AbortError') downloadFile(file); }); } catch (e) {}
  downloadFile(file); return Promise.resolve();
}
function downloadFile(file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
function packCourse(c) { const q = p => p ? [+p[0].toFixed(5), +p[1].toFixed(5)] : null, poly = p => p ? thin(p, 24).map(q) : null;
  return {app: 'golfama-course', v: 1, name: c.name, center: q(c.center), osm: c.osm || null, holes: c.holes.map(h => ({par: h.par, si: h.si, tee: q(h.tee), green: h.green ? {center: q(h.green.center), front: q(h.green.front), back: q(h.green.back), poly: poly(h.green.poly)} : null, hazards: (h.hazards || []).map(z => ({kind: z.kind, pt: q(z.pt), poly: poly(z.poly)})), note: h.note || ''}))}; }
async function gz(str) { if (typeof CompressionStream === 'undefined') return null; const s = new Blob([str]).stream().pipeThrough(new CompressionStream('gzip')); const buf = new Uint8Array(await new Response(s).arrayBuffer()); let b = ''; for (let i = 0; i < buf.length; i += 8192) b += String.fromCharCode.apply(null, buf.subarray(i, i + 8192)); return btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function ungz(b64) { const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/')); const u = Uint8Array.from(bin, c => c.charCodeAt(0)); const s = new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip')); return await new Response(s).text(); }
let shareCache = {};
async function prepCourseShare(id) {
  const c = courses[id]; if (!c) return; const json = JSON.stringify(packCourse(c), (k, v) => v === null || v === '' ? undefined : v);
  let z = null; try { z = await gz(json); } catch (e) {}
  const base = location.href.split('#')[0];
  shareCache[id] = z && z.length < 6000 ? {url: base + '#course=' + z} : {file: new File([json], slug(c.name) + '.golfama.json', {type: 'application/json'})};
}
function doCourseShare(id) {
  const c = courses[id], s = shareCache[id]; if (!c || !s) return;
  if (s.url) { if (navigator.share) navigator.share({title: c.name + ' on Golfama', text: `My ${c.name} map for Golfama. Tap to add it:`, url: s.url}).catch(e => { if (e.name !== 'AbortError') copyText(s.url).then(() => flash('Link copied. Paste it to your mates.')); }); else copyText(s.url).then(() => flash('Link copied. Paste it to your mates.')); }
  else shareFile(s.file, c.name);
}
function importCourse(o) {
  if (!o || o.app !== 'golfama-course' || !Array.isArray(o.holes)) { flash('That isn’t a Golfama course'); return; }
  const id = o.osm && o.osm.type ? o.osm.type[0] + o.osm.id : 'x' + slug(o.name);
  const fresh = {id, name: o.name, osm: o.osm || null, center: o.center || [0, 0], feat: {greens: [], bunk: [], water: []}, fetched: today(),
    holes: o.holes.map(h => ({par: h.par || 4, si: h.si || null, tee: h.tee || null, path: null, fair: [], note: h.note || '', green: h.green && h.green.center ? {center: h.green.center, front: h.green.front || null, back: h.green.back || null, poly: h.green.poly || null} : null, hazards: (h.hazards || []).map(z => z.poly ? {kind: z.kind, poly: z.poly} : {kind: z.kind, pt: z.pt}).filter(z => z.poly || z.pt)}))};
  const old = courses[id]; let added = 0;
  if (old) { fresh.holes.forEach((h, i) => { const oh = old.holes[i]; if (!oh) { old.holes.push(h); added++; return; } if ((!oh.green || !oh.green.center) && h.green) { oh.green = h.green; added++; } if (!oh.tee && h.tee) oh.tee = h.tee; if (!(oh.hazards || []).length && h.hazards.length) oh.hazards = h.hazards; if (!oh.note && h.note) oh.note = h.note; }); }
  else { courses[id] = fresh; added = mappedCount(fresh); }
  saveCourses(); closeMenu(); flash(old ? `${o.name} updated · ${added} hole${added === 1 ? '' : 's'} added` : `${o.name} added · ${added} greens mapped`);
  setup = {stage: 'confirm', msg: '', results: [], courseId: id, opt: 0, busy: false}; if (!active()) { if (location.hash !== '#play') location.hash = '#play'; else renderPlay(); }
}
let pendingImport = null;
function offerImport(o) {
  if (!o || o.app !== 'golfama-course') { flash('That link isn’t a Golfama course'); return; }
  pendingImport = o; const mp = (o.holes || []).filter(h => h.green && h.green.center).length;
  openModal(`<h3 id="mt">Add ${esc(o.name)}?</h3><p class="small">A mate shared their course map: ${mp} of ${o.holes.length} greens mapped${(o.holes || []).some(h => h.note) ? ', with hole notes' : ''}. Anything you’ve already mapped is kept.</p><div class="mlist"><button class="btn y" data-act="doimport">Add course</button><button class="btn alt" data-act="mx">Not now</button></div>`);
}
async function checkHashImport() {
  const m = location.hash.match(/^#course=([A-Za-z0-9_-]+)/); if (!m) return false;
  history.replaceState(null, '', location.href.split('#')[0] + '#play');
  try { offerImport(JSON.parse(await ungz(m[1]))); } catch (e) { flash('That course link is damaged or incomplete'); }
  return true;
}
function backupFile() { return new File([JSON.stringify({app: 'golfama', v: 3, prefs, rounds, courses}, null, 1)], `golfama-backup-${today()}.json`, {type: 'application/json'}); }

/* ================= extras: round image ================= */
let imgCache = null;
async function roundImage(r) {
  try { await document.fonts.ready; } catch (e) {}
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d'), s = summ(r), grp = isGroup(r);
  const F = (w, sz, fam = 'Barlow Condensed') => `${w} ${sz}px "${fam}", Inter, sans-serif`;
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#13321f'); g.addColorStop(.55, '#0a1c12'); g.addColorStop(1, '#060f0a'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  const rg = x.createRadialGradient(W - 120, 120, 10, W - 120, 120, 520); rg.addColorStop(0, 'rgba(255,212,71,.18)'); rg.addColorStop(1, 'rgba(255,212,71,0)'); x.fillStyle = rg; x.fillRect(0, 0, W, H);
  x.fillStyle = '#fff'; x.font = F(800, 46); x.fillText('Golf', 80, 110); const gw = x.measureText('Golf').width; x.fillStyle = '#ffd447'; x.fillText('ama', 80 + gw, 110);
  x.fillStyle = '#8ea698'; x.font = F(600, 30, 'Inter'); x.fillText(fmtDate(r.date) + (r.tees ? ' · ' + r.tees + ' tees' : '') + ' · ' + r.holes.length + ' holes', 80, 230);
  x.fillStyle = '#f1f6f2'; x.font = F(800, 72); let cn = r.course; while (x.measureText(cn).width > W - 160 && cn.length > 4) cn = cn.slice(0, -2); if (cn !== r.course) cn += '…'; x.fillText(cn, 80, 315);
  x.fillStyle = '#ffd447'; x.font = F(800, 300); x.fillText(String(s.g), 70, 600); const sw = x.measureText(String(s.g)).width;
  x.fillStyle = '#f1f6f2'; x.font = F(800, 96); x.fillText(tp(s.toPar), 70 + sw + 40, 470); x.fillStyle = '#8ea698'; x.font = F(600, 32, 'Inter'); x.fillText('to par', 70 + sw + 44, 520);
  const stats = [['Net', s.net], ['Stableford', s.pts + ' pts'], ['Putts', s.putts || '–'], ['Fairways', s.fwT ? `${s.fw}/${s.fwT}` : '–'], ['Greens', s.girT ? `${s.gir}/${s.girT}` : '–']];
  stats.forEach(([l, v], i) => { const cx = 80 + i * 188; x.fillStyle = 'rgba(255,255,255,.06)'; rr(x, cx, 660, 170, 130, 22); x.fill(); x.fillStyle = '#f1f6f2'; x.font = F(800, 54); x.fillText(String(v), cx + 20, 735); x.fillStyle = '#8ea698'; x.font = F(600, 24, 'Inter'); x.fillText(l, cx + 20, 770); });
  const rowsY = [880, 1030], N = r.holes.length; const parts = N === 18 ? [[0, 9], [9, 18]] : [[0, N]];
  parts.forEach(([a, b], ri) => { r.holes.slice(a, b).forEach((h, j) => { const cx = 80 + j * 102 + 40, cy = rowsY[ri]; x.fillStyle = '#5f7769'; x.font = F(600, 22, 'Inter'); x.textAlign = 'center'; x.fillText(String((r.start || 0) + a + j + 1), cx, cy - 52);
    const c = cls(h), col = {'s-eagle': '#ff5fae', 's-birdie': '#ff5a4e', 's-bogey': '#4d8dff', 's-dbl': '#2a4fc0'}[c];
    if (col) { x.fillStyle = col; if (c === 's-eagle' || c === 's-birdie') { x.beginPath(); x.arc(cx, cy - 10, 36, 0, 7); x.fill(); } else { rr(x, cx - 36, cy - 46, 72, 72, 12); x.fill(); } } else { x.strokeStyle = 'rgba(255,255,255,.14)'; x.lineWidth = 2; rr(x, cx - 36, cy - 46, 72, 72, 12); x.stroke(); }
    x.fillStyle = '#fff'; x.font = F(800, 46); x.fillText(h.strokes == null ? '·' : String(h.strokes), cx, cy + 6); x.textAlign = 'left'; }); });
  let y = N === 18 ? 1140 : 990;
  if (grp) { x.fillStyle = '#8ea698'; x.font = F(600, 26, 'Inter'); const fm = (FMTS.find(f => f[0] === (r.fmt || 'stroke')) || FMTS[0])[1]; x.fillText(fm + (r.fmt === 'match' ? ' · ' + matchStatus(r) : ''), 80, y); y += 14;
    const sk = skins(r); players(r).map((p, k) => ({p, k, s: pSumm(r, k)})).sort((a, b) => r.fmt === 'stableford' ? b.s.pts - a.s.pts : a.s.netPar - b.s.netPar).slice(0, 4).forEach((q, i) => { y += 46; x.fillStyle = i === 0 ? '#ffd447' : '#f1f6f2'; x.font = F(700, 34, 'Inter'); x.fillText(q.p.name, 80, y); x.textAlign = 'right'; x.fillText(`${q.s.g}  ·  net ${tp(q.s.netPar)}  ·  ${r.fmt === 'skins' ? sk.won[q.k] + ' skins' : q.s.pts + ' pts'}`, W - 80, y); x.textAlign = 'left'; }); }
  x.fillStyle = '#5f7769'; x.font = F(600, 24, 'Inter'); x.fillText('Tracked with Golfama', 80, H - 60);
  return new Promise(res => cv.toBlob(b => res(b), 'image/png'));
}
function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
async function showRoundImage(id, saved) {
  const r = rounds.find(q => q.id === id) || SAMPLES.find(q => q.id === id); if (!r) return;
  openModal(`<h3 id="mt">${saved ? 'Round saved' : 'Share your round'}</h3><p class="small"><span class="spin"></span>Making your scorecard image…</p>`);
  const blob = await roundImage(r); if (!blob) { closeMenu(); flash('Couldn’t make the image'); return; }
  if (imgCache && imgCache.url) URL.revokeObjectURL(imgCache.url);
  imgCache = {file: new File([blob], `golfama-${slug(r.course)}-${r.date}.png`, {type: 'image/png'}), url: URL.createObjectURL(blob)};
  const s = summ(r);
  openModal(`<h3 id="mt">${saved ? 'Round saved' : 'Share your round'}</h3><p class="small">${esc(r.course)} · ${s.g} (${tp(s.toPar)}) · ${s.pts} pts${r.ended ? ' · ' + dur(r.ended - Date.parse(r.created)) : ''}</p><img class="rimg" src="${imgCache.url}" alt="Scorecard image for this round"><div class="mlist"><button class="btn y" data-act="shareimg">Share image</button><button class="btn alt" data-act="mx">Done</button></div><p class="small" style="text-align:center">You can also press and hold the image to save it.</p>`);
}
function openModal(html) { const m = $('#modal'); m.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mt">${html}</div>`; m.hidden = false; }
function showTips() {
  openModal(`<h3 id="mt">Quick tour</h3><div class="tips">
  ${[['Tap the map', 'Measure to any spot: you’ll see the distance there and what’s left to the pin. Drag the yellow ring to fine-tune.'], ['Swipe up', 'Hazards, weather, the height profile, your scorecard and hole notes live in the panel at the bottom.'], ['Mark shot', 'Tap before each shot to track it. Your club averages and aim advice build up automatically.'], ['Round options', 'The ⋯ button finishes your round, or cancels it to start again.']].map(([t, d], i) => `<div><b>${i + 1}</b><span><strong>${t}</strong>${d}</span></div>`).join('')}
  </div><div class="mlist"><button class="btn y" data-act="tipsok">Got it</button></div>`);
}

/* ================= extras: range ================= */
let rangeS = {club: '', shots: []};
function rangeOut() { if (!rangeS.shots.length) return ''; const c = prefs.clubs.find(x => x.name === rangeS.club), a = sum(rangeS.shots) / rangeS.shots.length; return `<div class="shots" style="margin-top:10px">${rangeS.shots.map(v => `<span class="chipv">${show(v)}</span>`).join('')}</div><p class="small">${esc(rangeS.club)}: ${rangeS.shots.length} ball${rangeS.shots.length > 1 ? 's' : ''}, averaging <b>${show(a)} ${U()}</b>${c ? ` · bag average now ${show(clubDist(c))} ${U()}` : ''} <button class="btn alt" style="min-height:34px;padding:2px 10px;margin-left:6px" data-act="rgclear">New session</button></p>`; }

/* ================= tee ratings ================= */
const setupOpts = c => { const N = c.holes.length; return N >= 18 ? [[0, 18], [0, 9], [9, 9]].concat(N > 18 ? [[18, N - 18]] : []) : [[0, N]]; };
function recalcHcp() {
  const c = courses[setup.courseId]; if (!c || !$('#st-hcp')) return; const [st, n] = setupOpts(c)[setup.opt] || setupOpts(c)[0];
  const par = sum(c.holes.slice(st, st + n).map(h => h.par)), cr = Number(($('#st-cr') || {}).value), sl = Number(($('#st-sl') || {}).value);
  const v = courseHcp(prefs.hcp, cr, sl, par, n < 18); const hc = Math.round(prefs.hcp);
  $('#st-hcp').value = v != null ? v : n < 18 ? Math.round(hc / 2) : hc;
  const note = $('#hcpnote'); if (note) note.textContent = v != null ? `From your ${prefs.hcp} index: ${prefs.hcp} × ${sl} ÷ 113 ${cr - par >= 0 ? '+' : '−'} ${Math.abs(r1(cr - par))} (rating minus par)${n < 18 ? ', halved for 9 holes' : ''}.` : '';
}
async function gca(path) {
  const k = (prefs.gcaKey || '').trim(); if (!k) throw new Error('nokey');
  let r; try { r = await fetch('https://api.golfcourseapi.com' + path, {headers: {Authorization: 'Key ' + k}}); } catch (e) { throw new Error('blocked'); }
  if (r.status === 401 || r.status === 403) throw new Error('badkey'); if (r.status === 429) throw new Error('limit'); if (!r.ok) throw new Error('http');
  return r.json();
}
const gcaErr = e => ({blocked: 'Couldn’t reach the ratings service (no signal, or it doesn’t accept requests from web apps). Enter the numbers from the scorecard and Golfama remembers them.', badkey: 'Your ratings key wasn’t accepted. Check it in Bag › Settings.', limit: 'Your free ratings key has hit today’s limit. Try again tomorrow, or enter the numbers from the scorecard.'}[e.message] || 'Couldn’t get tee ratings right now. Enter the numbers from the scorecard.');
async function gcaLink(c) {
  setup.gcaBusy = true; setup.gcaMsg = 'Looking up tees and ratings…'; setup.gcaList = null; renderSetup();
  try {
    const q = c.name.replace(/\b(golf|country|club|course|links|resort|public|the)\b/gi, ' ').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim() || c.name;
    const j = await gca('/v1/search?search_query=' + encodeURIComponent(q));
    const list = (j.courses || []).map(x => { const L0 = x.location || {}; return {id: x.id, name: [x.club_name, x.course_name].filter((v, i, a) => v && a.indexOf(v) === i).join(' · '), sub: [L0.city, L0.state, L0.country].filter(Boolean).join(', '), km: L0.latitude != null && c.center && c.center[0] ? dist(c.center, [L0.latitude, L0.longitude]) / 1000 : null}; }).sort((a, b) => (a.km ?? 9e9) - (b.km ?? 9e9));
    const near = list.filter(x => x.km != null && x.km < 6);
    if (near.length === 1) { await gcaLoad(c, near[0].id); return; }
    if (!list.length) { c.gcaNone = true; saveCourses(); setup.gcaBusy = false; setup.gcaMsg = 'This course isn’t in the ratings database. Enter the rating and slope from the scorecard once, and Golfama remembers them for these tees.'; renderSetup(); return; }
    setup.gcaBusy = false; setup.gcaList = (near.length ? near : list).slice(0, 8); setup.gcaMsg = 'Which one is your course?'; renderSetup();
  } catch (e) { setup.gcaBusy = false; setup.gcaMsg = gcaErr(e); renderSetup(); }
}
async function gcaLoad(c, id) {
  setup.gcaBusy = true; setup.gcaMsg = 'Getting the tees…'; setup.gcaList = null; renderSetup();
  try {
    const j = await gca('/v1/courses/' + encodeURIComponent(id)), x = j.course || j, T = x.tees || {};
    const mt = v => v ? Math.round(v * 0.9144) : null;
    const slim = t => ({name: t.tee_name || 'Tees', cr: t.course_rating, sl: t.slope_rating, par: t.par_total, m: t.total_meters || mt(t.total_yards), n: t.number_of_holes, fcr: t.front_course_rating, fsl: t.front_slope_rating, bcr: t.back_course_rating, bsl: t.back_slope_rating, holes: (t.holes || []).map(h => ({par: h.par, si: h.handicap, m: h.meters || mt(h.yardage)}))});
    c.gca = {id, name: [x.club_name, x.course_name].filter((v, i, a) => v && a.indexOf(v) === i).join(' · '), male: (T.male || []).map(slim).filter(t => t.cr && t.sl), female: (T.female || []).map(slim).filter(t => t.cr && t.sl)};
    saveCourses(); setup.gcaMsg = c.gca.male.length + c.gca.female.length ? '' : 'No rated tees listed for this course. Enter them from the scorecard.';
  } catch (e) { setup.gcaMsg = gcaErr(e); }
  setup.gcaBusy = false; renderSetup();
}
function teeList(c) { const g = c.gca; if (!g) return []; const want = prefs.gender || 'male', other = want === 'male' ? 'female' : 'male'; return (g[want].length ? g[want] : g[other]).map((t, i) => ({...t, i})); }
function applyTee(c, i) {
  const t = teeList(c)[i]; if (!t) return; setup.tee = i; prefs.lastTee = prefs.lastTee || {}; prefs.lastTee[c.id] = t.name; save();
  const [st, n] = setupOpts(c)[setup.opt] || setupOpts(c)[0];
  let cr = t.cr, sl = t.sl;
  if (n < 18) { if (st === 0 && t.fcr && t.fsl) { cr = t.fcr; sl = t.fsl; } else if (st >= 9 && t.bcr && t.bsl) { cr = t.bcr; sl = t.bsl; } else if (t.n === 18) cr = r1(t.cr / 2); }
  $('#st-tees').value = t.name; $('#st-cr').value = cr; $('#st-sl').value = sl;
  if (t.holes.length) { t.holes.forEach((h, k) => { const ch0 = c.holes[k]; if (!ch0) return; if (h.par) ch0.par = h.par; if (h.si) ch0.si = h.si; if (h.m) ch0.len = h.m; }); saveCourses(); }
  $$('#teel button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.tee === i));
  recalcHcp();
}
function teesBlock(c, S) {
  const tl = teeList(c);
  if (tl.length) return `<div style="grid-column:1/-1"><label>Tees <span style="font-weight:500">· ${esc(c.gca.name)}</span></label><div class="teel" id="teel">${tl.map(t => `<button type="button" data-tee="${t.i}" aria-pressed="${S.tee === t.i}"><b>${esc(t.name)}</b><span>${t.m ? t.m.toLocaleString() + ' m · ' : ''}par ${t.par || '–'} · ${t.cr} / ${t.sl}</span></button>`).join('')}</div><input type="hidden" id="st-tees" value=""></div>`;
  const mem = Object.values(c.ratings || {});
  return `<div style="grid-column:1/-1"><label for="st-tees">Tees</label><input id="st-tees" placeholder="e.g. Blue" autocomplete="off">
    ${mem.length ? `<div class="aims" style="margin:8px 0 0">${mem.map(m => `<button type="button" class="tm" data-tmem="${esc(m.name)}"><b>${esc(m.name)}</b> ${m.cr} / ${m.sl}</button>`).join('')}</div>` : ''}
    ${S.gcaMsg ? `<p class="small">${S.gcaBusy ? '<span class="spin"></span>' : ''}${esc(S.gcaMsg)}</p>` : ''}
    ${S.gcaList ? `<div class="res">${S.gcaList.map(x => `<button type="button" data-act="gcapick" data-id="${esc(x.id)}"><span><b>${esc(x.name)}</b><span>${esc(x.sub)}${x.km != null ? ` · ${x.km.toFixed(1)} km away` : ''}</span></span></button>`).join('')}</div>` : ''}
    ${prefs.gcaKey && !S.gcaBusy && !S.gcaList && !c.gca ? `<button type="button" class="btn alt" data-act="gcalink" style="margin-top:8px">Look up tees and ratings</button>` : ''}
    ${!prefs.gcaKey && !mem.length ? `<p class="small">Want tees, ratings and slope filled in for you? Add a free key in Bag › Settings › Tee ratings.</p>` : ''}</div>`;
}

/* ================= safety net ================= */
let lastErr = 0;
function report(e) { try { console.error(e); } catch (x) {} if (Date.now() - lastErr > 4000) { lastErr = Date.now(); flash('Something went wrong: ' + ((e && e.message) || e) + '. Your round is saved.'); } }
function safe(f) { try { return f(); } catch (e) { report(e); } }
addEventListener('error', e => { if (e.message && !/Script error/.test(e.message)) report(e.error || e.message); });

/* ================= router ================= */
let curView = 'play';
const VIEWS = {play: renderPlay, rounds: renderRounds, stats: renderStats, bag: renderBag};
function route() { safe(routeInner); }
function routeInner() {
  if (/^#course=/.test(location.hash)) { checkHashImport(); return; }
  let v = location.hash.slice(1); if (!VIEWS[v]) v = 'play'; curView = v;
  $$('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  $$('.tabbar a').forEach(a => { if (a.getAttribute('href') === '#' + v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (v !== 'play') { wake(false); $('#live').hidden = true; document.body.classList.remove('live'); }
  VIEWS[v]();
}
addEventListener('hashchange', () => { armed = null; route(); scrollTo(0, 0); });
let ft; function flash(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(ft); ft = setTimeout(() => e.classList.remove('on'), 2400); }

/* ================= events ================= */
$('#hPrev').onclick = () => safe(() => goHole(cur - 1));
$('#hNext').onclick = () => safe(() => goHole(cur + 1));
$('#bMark').onclick = () => safe(() => markShot(false));
$('#bGreen').onclick = () => safe(() => markShot(true));
$('#bFit').onclick = () => safe(() => fitHole());
$('#grab').onclick = () => { const o = !$('#sheet').classList.contains('open'); setSheet(o); if (o) renderPanel(); };
{ let y0 = null; const sh = $('#sheet');
  sh.addEventListener('touchstart', e => { const t = e.target; if (t.closest('.more') && sh.classList.contains('open') && $('.more').scrollTop > 0) { y0 = null; return; } if (t.closest('input,select')) { y0 = null; return; } y0 = e.touches[0].clientY; }, {passive: true});
  sh.addEventListener('touchend', e => { if (y0 == null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null; if (dy < -40 && !sh.classList.contains('open')) { setSheet(true); renderPanel(); } else if (dy > 50 && sh.classList.contains('open')) setSheet(false); }, {passive: true}); }
$('#bMenu').onclick = () => safe(openMenu);
$('#bSpeak').onclick = () => safe(() => speakNow(distanceWords()));
$('#bNorth').onclick = () => safe(() => { if (!canRotate()) { flash('Hole-up map isn’t available on this connection'); return; } prefs.headUp = !prefs.headUp; save(); applyBearing(); fitHole(); updateLive(); flash(prefs.headUp ? 'Hole points up' : 'North is up'); });
$('#nt').onclick = () => safe(() => { tab = 'haz'; $$('#tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.tab === 'haz')); setSheet(true); renderPanel(); });
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeMenu(); });
$('#bEdit').onclick = () => { const o = $('#sheet').classList.contains('open') && tab === 'edit'; if (o) { editTool = ''; setSheet(false); } else { tab = 'edit'; $$('#tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.tab === 'edit')); setSheet(true); } renderPanel(); renderEditBar(); renderMapOverlays(); };
$('#bLayer').onclick = () => { if (!map) return; prefs.layer = prefs.layer === 'sat' ? 'map' : 'sat'; save(); Object.values(lyr).forEach(l => map.removeLayer(l)); lyr[prefs.layer].addTo(map); };
$('#shotClub').onchange = e => { shotClub = e.target.value; shotClubSet = true; };
$('#tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; if (tab !== 'edit') editTool = ''; $$('#tabs button').forEach(x => x.setAttribute('aria-selected', x === b)); setSheet(true); renderPanel(); renderEditBar(); renderMapOverlays(); });

document.addEventListener('click', e => safe(() => onClick(e)));
function onClick(e) {
  const fb = e.target.closest('[data-fmt]'); if (fb) { setup.fmt = fb.dataset.fmt; $$('#st-fmt button').forEach(b => b.setAttribute('aria-pressed', b === fb)); return; }
  const o = e.target.closest('[data-opt]'); if (o) { setup.opt = +o.dataset.opt; $$('#st-opt button').forEach(b => b.setAttribute('aria-pressed', b === o)); const c = courses[setup.courseId]; if (setup.tee != null && teeList(c).length) applyTee(c, setup.tee); else recalcHcp(); return; }
  const tb = e.target.closest('[data-tee]'); if (tb) { applyTee(courses[setup.courseId], +tb.dataset.tee); return; }
  const tmb = e.target.closest('[data-tmem]'); if (tmb) { const c = courses[setup.courseId], m = (c.ratings || {})[tmb.dataset.tmem.toLowerCase()]; if (m) { $('#st-tees').value = m.name; $('#st-cr').value = m.cr; $('#st-sl').value = m.sl; recalcHcp(); } return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, r = active(), h = r && r.holes[cur];
  if (!['discard', 'del', 'rmclub', 'rmcourse', 'mdiscard'].includes(act)) armed = null;
  switch (act) {
    case 'mx': closeMenu(); break;
    case 'tips': showTips(); break;
    case 'gcalink': gcaLink(courses[setup.courseId]); break;
    case 'gcapick': gcaLoad(courses[setup.courseId], b.dataset.id); break;
    case 'gender': prefs.gender = b.dataset.v; save(); renderBag(); break;
    case 'gcaforget': { const c = courses[b.dataset.id]; if (c) { delete c.gca; delete c.gcaNone; saveCourses(); flash('Tee ratings cleared for ' + c.name); renderBag(); } break; }
    case 'mmap': closeMenu(); $('#bEdit').click(); break;
    case 'mlayer': closeMenu(); $('#bLayer').click(); break;
    case 'tipsok': prefs.tips = true; save(); closeMenu(); break;
    case 'addp': { const pl0 = $('#plist'); if (pl0.children.length >= 3) { flash('Up to 4 players in a group'); break; } pl0.insertAdjacentHTML('beforeend', prow()); $('#fmtw').hidden = false; pl0.lastElementChild.querySelector('.pn').focus(); break; }
    case 'rmp': b.closest('.prow').remove(); $('#fmtw').hidden = !$('#plist').children.length; break;
    case 'pinc': case 'pdec': { const k = +b.dataset.p; if (k === 0) { bump(h, 'strokes', act === 'pinc' ? 1 : -1); commitAuto(r, cur); } else { h.ps = h.ps || []; const v = h.ps[k - 1]; h.ps[k - 1] = v == null ? (act === 'pinc' ? h.par : h.par - 1) : Math.max(1, v + (act === 'pinc' ? 1 : -1)); } save(); renderPanel(); renderHoleInfo(); break; }
    case 'shareimg': if (imgCache) shareFile(imgCache.file, 'My round'); break;
    case 'rimg': showRoundImage(b.dataset.id, false); break;
    case 'sharecourse': { const id = b.dataset.id; if (shareCache[id]) { doCourseShare(id); delete shareCache[id]; } else { b.disabled = true; prepCourseShare(id).then(() => { b.disabled = false; openModal(`<h3 id="mt">Share ${esc(courses[id].name)}</h3><p class="small">${shareCache[id].url ? 'Sends a link. When your mate opens it in Golfama, the course is added with your greens, hazards and notes.' : 'This map is detailed, so it goes as a small file. Your mate adds it in Golfama under Bag › Saved courses › Add a course file.'}</p><div class="mlist"><button class="btn y" data-act="sharecourse2" data-id="${esc(id)}">Share</button><button class="btn alt" data-act="mx">Cancel</button></div>`); }); } break; }
    case 'sharecourse2': doCourseShare(b.dataset.id); closeMenu(); break;
    case 'doimport': if (pendingImport) { importCourse(pendingImport); pendingImport = null; } break;
    case 'useidx': prefs.hcp = +b.dataset.v; save(); flash('Handicap updated'); renderStats(); break;
    case 'rgclear': rangeS.shots = []; $('#rg-out').innerHTML = rangeOut(); break;
    case 'mfinish': if (r) endRound(r, true); break;
    case 'mdiscard': if (armed !== 'mdiscard') { armed = 'mdiscard'; openMenu(); break; } armed = null; if (r) endRound(r, false); break;
    case 'retry': if (setup.failed) loadCourse(setup.failed); break;
    case 'manualcourse': { const f = setup.failed; if (!f) break; const id = 'm' + f.type[0] + f.id; if (!courses[id]) courses[id] = {id, name: f.name, osm: null, center: [+f.lat, +f.lon], holes: PARS.map((p, k) => ({par: p, si: SIS[k], tee: null, path: null, green: null, hazards: [], fair: []})), feat: {greens: [], bunk: [], water: []}, fetched: today()}; saveCourses(); setup.failed = null; setup.msg = ''; setup.courseId = id; setup.stage = 'confirm'; setup.opt = 0; renderSetup(); break; }
    case 'near': findNear(); break;
    case 'pick': loadCourse(setup.results[+b.dataset.i]); break;
    case 'usecourse': setup.courseId = b.dataset.id; setup.stage = 'confirm'; setup.opt = 0; setup.tee = null; setup.gcaMsg = ''; setup.gcaList = null; renderSetup(); break;
    case 'back': setup.stage = 'pick'; renderSetup(); break;
    case 'goto': goHole(+b.dataset.i); break;
    case 'inc': case 'dec': bump(h, b.dataset.k, act === 'inc' ? 1 : -1); if (b.dataset.k === 'strokes' && h.strokes != null) commitAuto(r, cur); save(); renderPanel(); renderHoleInfo(); break;
    case 'par': h.par = +b.dataset.v; if (h.par === 3) h.fw = ''; { const c = ch(r, cur); if (c) { c.par = h.par; saveCourses(); } } save(); renderPanel(); renderHoleInfo(); break;
    case 'fw': h.fw = h.fw === b.dataset.v ? '' : b.dataset.v; save(); renderPanel(); break;
    case 'usetracked': h.strokes = (h.shots || []).length + (h.putts || 0) + (h.pen || 0); save(); renderPanel(); renderHoleInfo(); break;
    case 'prev': goHole(cur - 1); break;
    case 'next': goHole(cur + 1); break;
    case 'finish': if (!r.holes.some(x => x.strokes != null)) { flash('Score at least one hole first'); break; }
      endRound(r, true); break;
    case 'discard': if (armed !== 'discard') { armed = 'discard'; renderPanel(); break; }
      armed = null; endRound(r, false); break;
    case 'rmshot': h.shots.splice(+b.dataset.i, 1); save(); renderPanel(); updateLive(); break;
    case 'wx': { const P = here(); const C = greenC(r, cur); fetchWx((P && P.pt) || C || (courseOf(r) || {}).center, true); flash('Getting the weather…'); break; }
    case 'tool': editTool = editTool === b.dataset.v ? '' : b.dataset.v; if (editTool) setSheet(false); renderPanel(); renderEditBar(); break;
    case 'edone': editTool = ''; setSheet(true); renderPanel(); renderEditBar(); renderMapOverlays(); break;
    case 'clrhz': { const c = ch(r, cur); if (c) { c.hazards = []; saveCourses(); drawHole(false); updateLive(); renderPanel(); } break; }
    case 'clrpin': h.pin = null; save(); drawHole(false); updateLive(); renderPanel(); break;
    case 'edit': { const x = rounds.find(q => q.id === b.dataset.id); if (!x) break; if (r && !r.done && r !== x) { flash('Finish or discard your current round first'); break; } prefs.activeId = x.id; cur = 0; tab = 'score'; save(); location.hash = '#play'; break; }
    case 'del': if (armed !== b.dataset.id) { armed = b.dataset.id; openId = armed; renderRounds(); break; }
      armed = null; if (prefs.activeId === b.dataset.id) prefs.activeId = null; rounds = rounds.filter(x => x.id !== b.dataset.id); save(); flash('Round deleted'); renderRounds(); break;
    case 'range': range = +b.dataset.v; renderStats(); break;
    case 'unit': prefs.unit = b.dataset.v; pl.d = Math.round(yd() ? pl.d * 1.0936 : pl.d / 1.0936); save(); renderBag(); break;
    case 'addclub': { const c = {id: uid(), name: 'New club', carry: 100, shots: []}; prefs.clubs.push(c); save(); renderBag(); reopen(c.id); break; }
    case 'rmclub': if (armed !== b.dataset.id) { armed = b.dataset.id; b.textContent = 'Tap again to remove'; b.classList.add('warn'); break; }
      armed = null; prefs.clubs = prefs.clubs.filter(c => c.id !== b.dataset.id); save(); renderBag(); break;
    case 'rmcshot': { const c = prefs.clubs.find(x => x.id === b.dataset.id); c.shots.splice(+b.dataset.i, 1); save(); renderBag(); reopen(c.id); break; }
    case 'refresh': { const c = courses[b.dataset.id]; if (!c || !c.osm) break; location.hash = '#play'; setTimeout(() => loadCourse({type: c.osm.type, id: c.osm.id, name: c.name, lat: c.center[0], lon: c.center[1]}), 50); break; }
    case 'rmcourse': if (armed !== b.dataset.id) { armed = b.dataset.id; renderBag(); break; }
      armed = null; delete courses[b.dataset.id]; saveCourses(); renderBag(); break;
    case 'install': if (installEvt) { installEvt.prompt(); installEvt = null; } break;
    case 'backup': prefs.lastBackup = Date.now(); save(); shareFile(backupFile(), 'Golfama backup'); break;
  }
}
function renderHoleInfo() { const r = active(); if (!r) return; const h = r.holes[cur], s = summ(r); const ln = (chRaw(r, cur) || {}).len; $('#hInfo').innerHTML = `<b>Hole ${(r.start || 0) + cur + 1}</b><span>Par ${h.par}${ln ? ' · ' + show(ln) + ' ' + U() : ''} · ${s.n ? `${tp(s.toPar)} thru ${s.n}` : 'SI ' + (h.si || '–')}</span>`; $('#hPrev').disabled = cur === 0; $('#hNext').disabled = cur === r.holes.length - 1; }
function reopen(id) { const d = document.querySelector(`details.club[data-id="${id}"]`); if (d) d.open = true; }
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'startF') return startRound();
  if (f.id === 'searchF') { clearTimeout(liveT2); $('#q').blur(); return search($('#q').value); }
  if (f.id === 'rangeF') { const v = Number($('#rg-d').value), cl = $('#rg-club').value; if (!(v > 0)) return; const c = prefs.clubs.find(x => x.name === cl); if (!c) return; if (rangeS.club !== cl) rangeS = {club: cl, shots: []}; const m0 = Math.round(fromIn(v)); rangeS.shots.push(m0); c.shots.push(m0); if (c.shots.length > 40) c.shots.shift(); save(); $('#rg-d').value = ''; $('#rg-d').focus(); $('#rg-out').innerHTML = rangeOut(); return; }
  if (f.id === 'quickF') { const n = $('#qn').value.trim(); if (n) startRound(n); return; }
  const id = f.dataset.log; if (!id) return; const inp = f.querySelector('input'), v = Number(inp.value); if (!(v > 0)) return;
  const c = prefs.clubs.find(x => x.id === id); c.shots.push(Math.round(fromIn(v))); if (c.shots.length > 40) c.shots.shift(); save(); renderBag(); reopen(id); flash('Shot added');
});
document.addEventListener('input', e => { if (e.target.id === 'q') { clearTimeout(liveT2); const v = e.target.value; setup.q = v; liveT2 = setTimeout(() => safe(() => search(v, true)), 350); return; }
  const k = e.target.dataset.pl; if (k) { pl[k] = Number(e.target.value); plOut(); }
  if ((e.target.id === 'st-cr' || e.target.id === 'st-sl') && setup.courseId) recalcHcp();
  if (e.target.id === 'st-tees' && setup.courseId) { const c = courses[setup.courseId], m = (c.ratings || {})[e.target.value.trim().toLowerCase()]; if (m) { $('#st-cr').value = m.cr; $('#st-sl').value = m.sl; recalcHcp(); } } });
document.addEventListener('change', e => {
  const t = e.target, r = active();
  if (t.id === 'h-si' && r) { const v = Math.round(Number(t.value)); r.holes[cur].si = v >= 1 && v <= 27 ? v : null; const c = ch(r, cur); if (c && r.holes[cur].si) { c.si = r.holes[cur].si; saveCourses(); } save(); renderPanel(); renderHoleInfo(); }
  else if (t.id === 'h-club' && r) { r.holes[cur].club = t.value; save(); }
  else if (t.id === 'h-note' && r) { const c = ensureCourseHole(r); c.note = t.value.trim().slice(0, 200); saveCourses(); renderMapOverlays(); flash('Note saved'); }
  else if (t.id === 'set-gca') { prefs.gcaKey = t.value.trim(); save(); Object.values(courses).forEach(c => { delete c.gcaNone; }); saveCourses(); flash(prefs.gcaKey ? 'Key saved. Tees will be looked up when you start a round.' : 'Key removed'); }
  else if (t.id === 'set-name') { prefs.name = t.value.trim().slice(0, 20); save(); }
  else if (t.id === 'set-headup') { prefs.headUp = t.checked; save(); flash(t.checked ? 'Hole-up map on' : 'North-up map on'); }
  else if (t.id === 'set-voice') { prefs.voice = t.checked; save(); if (t.checked) speakNow('Distances will be read out on each new hole.'); }
  else if (t.id === 'set-auto') { prefs.autoHole = t.checked; save(); }
  else if (t.id === 'rg-club') { rangeS = {club: t.value, shots: []}; $('#rg-out').innerHTML = rangeOut(); }
  else if (t.id === 'importf') { const file = t.files[0]; if (!file) return; file.text().then(txt => { const j = JSON.parse(txt); if (j.app === 'golfama-course') offerImport(j); else throw 0; }).catch(() => flash('That file isn’t a Golfama course')); t.value = ''; }
  else if (t.id === 'dc') { dispClub = t.value; renderStats(); }
  else if (t.id === 'set-hcp') { const v = Number(t.value); if (!isNaN(v)) { prefs.hcp = Math.max(-10, Math.min(54, v)); save(); flash('Handicap saved'); } }
  else if (t.id === 'set-track') { prefs.track = t.checked; save(); }
  else if (t.id === 'set-wake') { prefs.wake = t.checked; save(); }
  else if (t.id === 'restore') { const file = t.files[0]; if (!file) return; file.text().then(txt => { const j = JSON.parse(txt); if (j.app !== 'golfama' || !Array.isArray(j.rounds)) throw 0; prefs = {...prefs, ...j.prefs}; rounds = j.rounds; courses = j.courses || courses; sortRounds(); writeNow(); saveCourses(); flash('Backup restored'); renderBag(); }).catch(() => flash('That file isn’t a Golfama backup')); }
  else if (t.dataset.cf) { const c = prefs.clubs.find(x => x.id === t.dataset.id); if (!c) return; if (t.dataset.cf === 'name') c.name = t.value.trim() || c.name; else { const v = Number(t.value); if (v >= 0) c.carry = Math.round(fromIn(v)); } save(); renderBag(); reopen(c.id); }
});

/* ================= start ================= */
const BUILD = '8';
{ const mb = document.querySelector('meta[name=golfama-build]'); const hb = mb && mb.content;
  if (hb !== BUILD) { let tried = null; try { tried = sessionStorage.getItem('golfama.reload'); } catch (e) {}
    if (tried !== BUILD) { try { sessionStorage.setItem('golfama.reload', BUILD); } catch (e) {} if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.update())); setTimeout(() => location.reload(), 300); } } }
load(); sortRounds();
if (prefs.activeId && !active()) prefs.activeId = null;
const a0 = active(); if (a0) { const i = a0.holes.findIndex(x => x.strokes == null); cur = i < 0 ? 0 : i; }
route();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
