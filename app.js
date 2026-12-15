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
let prefs = {hcp: 18, unit: 'm', clubs: defClubs(), activeId: null, track: true, layer: 'sat', wake: true};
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
function saveCourses() { try { localStorage.setItem(CKEY, JSON.stringify(courses)); } catch (e) { flash('Storage full. Remove a saved course in Bag.'); } }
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
async function overpass(q) {
  let last;
  for (const u of OVERPASS) {
    try { const r = await fetch(u, {method: 'POST', body: 'data=' + encodeURIComponent(q), headers: {'Content-Type': 'application/x-www-form-urlencoded'}}); if (!r.ok) throw new Error('map server ' + r.status); return await r.json(); }
    catch (e) { last = e; }
  }
  throw last || new Error('no map server');
}
const ek = p => p[0].toFixed(4) + ',' + p[1].toFixed(4);
let eq = new Set(), eT = null, eFailUntil = 0;
function elevOf(p) { if (!p) return null; const k = ek(p); if (k in elevC) return elevC[k]; if (Date.now() > eFailUntil) { eq.add(k); clearTimeout(eT); eT = setTimeout(flushElev, 600); } return null; }
async function flushElev() {
  const ks = [...eq].filter(k => !(k in elevC)).slice(0, 100); eq = new Set([...eq].filter(k => !ks.includes(k))); if (!ks.length) return;
  const la = ks.map(k => k.split(',')[0]).join(','), lo = ks.map(k => k.split(',')[1]).join(',');
  try { const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${la}&longitude=${lo}`); const j = await r.json(); if (!Array.isArray(j.elevation)) throw 0;
    ks.forEach((k, i) => { elevC[k] = j.elevation[i]; }); const keys = Object.keys(elevC); if (keys.length > 3000) keys.slice(0, keys.length - 3000).forEach(k => delete elevC[k]);
    try { localStorage.setItem(EKEY, JSON.stringify(elevC)); } catch (e) {} if (eq.size) flushElev(); updateLive();
  } catch (e) { eFailUntil = Date.now() + 60000; }
}
let wx = null, wxAt = 0, wxBusy = false;
async function fetchWx(pt, force) {
  if (!pt || wxBusy || (!force && Date.now() - wxAt < 15 * 60000)) return; wxBusy = true;
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${pt[0].toFixed(4)}&longitude=${pt[1].toFixed(4)}&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation&hourly=precipitation_probability,wind_speed_10m&forecast_hours=5&wind_speed_unit=kmh&timezone=auto`;
    const j = await (await fetch(u)).json(); const c = j.current;
    wx = {temp: c.temperature_2m, speed: c.wind_speed_10m, dir: c.wind_direction_10m, gust: c.wind_gusts_10m, now: c.precipitation, rain: (j.hourly?.time || []).map((t, i) => ({t, p: j.hourly.precipitation_probability[i], w: j.hourly.wind_speed_10m[i]}))};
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
      if (k) F[k].push(...polys.map(p => thin(p, k === 'water' ? 300 : 150))); } }
  let hs = F.holes.filter(h => h.ref > 0 && h.path.length > 1).sort((a, b) => a.ref - b.ref);
  const seen = new Set(); hs = hs.filter(h => !seen.has(h.ref) && seen.add(h.ref));
  const maxRef = hs.length ? hs[hs.length - 1].ref : 0, N = maxRef > 9 ? Math.max(18, maxRef) : maxRef > 0 ? 9 : 18;
  const holes = [];
  for (let i = 0; i < N; i++) {
    const h = hs.find(x => x.ref === i + 1);
    if (!h) { holes.push({par: PARS[i % 18], si: SIS[i % 18], tee: null, path: null, green: null, hazards: [], fair: []}); continue; }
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
const ch = (r, i) => { const c = courseOf(r); return c ? c.holes[(r.start || 0) + i] || null : null; };
function greenC(r, i) { const h = r.holes[i]; if (h.pin) return h.pin; const c = ch(r, i); return c && c.green ? c.green.center : null; }
function onCourse() { const r = active(), c = courseOf(r); if (!pos || !c) return false; const ref = c.holes.find(h => h.green)?.green.center || c.center; return dist(pos.pt, ref) < 4000 || dist(pos.pt, c.center) < 4000; }
function here() { const r = active(); if (onCourse()) return {pt: pos.pt, live: true}; const c = ch(r, cur); if (c && c.tee) return {pt: c.tee, live: false}; return null; }

/* ================= GPS & wake lock ================= */
function startGPS() {
  if (watchId != null) return; if (!navigator.geolocation) { gpsMsg = 'This browser has no GPS access.'; return; }
  watchId = navigator.geolocation.watchPosition(p => {
    const prev = pos; pos = {pt: [p.coords.latitude, p.coords.longitude], acc: p.coords.accuracy, t: Date.now()}; gpsMsg = '';
    if (!prev || dist(prev.pt, pos.pt) > 3 || !onCourse()) schedLive(); if (onCourse()) fetchWx(pos.pt);
  }, err => { gpsMsg = err.code === 1 ? 'Location is off for Golfama. Turn it on in Settings › Privacy › Location Services › Safari Websites.' : 'Waiting for GPS…'; schedLive(); },
  {enableHighAccuracy: true, maximumAge: 2000, timeout: 25000});
}
function stopGPS() { if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId); watchId = null; }
let liveT = null, liveAt = 0, hazAt = 0;
function schedLive() { if (liveT) return; const wait = Math.max(0, 700 - (Date.now() - liveAt)); liveT = setTimeout(() => { liveT = null; liveAt = Date.now(); safe(() => { updateLive(); if (tab === 'haz' && $('#sheet').classList.contains('open') && Date.now() - hazAt > 2500) { hazAt = Date.now(); renderPanel(); } }); }, wait); }
let lock = null;
async function wake(on) { try { if (on && prefs.wake && 'wakeLock' in navigator && !lock && !document.hidden) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } else if (!on && lock) { await lock.release(); lock = null; } } catch (e) { lock = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && active() && curView === 'play') wake(true); });

/* ================= map ================= */
let map = null, lyr = {}, G = {};
const LL = p => [p[0], p[1]];
function ensureMap() {
  if (map) return map; if (typeof L === 'undefined') return null;
  const m = L.map('map', {zoomControl: false, attributionControl: true, tapTolerance: 20, preferCanvas: true, fadeAnimation: false});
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
  if (fit) fitHole();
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
    ydEl.innerHTML = `<div class="fb"><span>Front<b>${show(f.f)}</b></span><span>Back<b>${show(f.b)}</b></span></div><span class="m">${show(f.m)}</span><div class="pl">${f.exact ? '' : '≈ '}Plays <b>${show(pl.tot)}</b></div>`;
    const T = tgt; const tg = $('#tg');
    if (T) { const d = dist(P.pt, T), p2 = playsLike(d, P.pt, T), pc = pickClub(p2.tot); tg.hidden = false; tg.innerHTML = `<b>${show(d)}</b><span><span class="ln">to target${pc ? ' · ' + esc(pc.c.name) : ''}</span><span class="ln sub">plays ${show(p2.tot)} · ${show(dist(T, C))} more to pin</span></span>`; }
    else $('#tg').hidden = true;
    const w = $('#wxc'); if (wx) { w.hidden = false; const blow = (wx.dir + 180) % 360; w.innerHTML = `<svg width="20" height="20" viewBox="0 0 22 22" style="transform:rotate(${blow}deg)" aria-hidden="true"><path d="M11 2 L17 14 L11 11 L5 14 Z" fill="#ffd23f"/></svg><b>${Math.round(wx.speed)}</b><span><span class="ln">km/h ${esc(windShort(bearing(P.pt, tgt || C)))}</span>${wx.gust > wx.speed + 8 ? `<span class="ln sub">gusts ${Math.round(wx.gust)}</span>` : ''}</span>`; } else w.hidden = true;
  } else {
    ydEl.innerHTML = `<div class="wait">${C ? 'Waiting for GPS…' : 'Green not mapped yet. Tap the flag button to map it.'}</div>`; $('#tg').hidden = true; $('#wxc').hidden = true;
  }
  const gn = $('#gn'); let note = '';
  if (gpsMsg) note = esc(gpsMsg);
  else if (pos && !onCourse() && courseOf(r)) note = 'You’re not at this course, so distances are from the tee.';
  else if (!pos) note = 'Finding your location…';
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
  tgt = p; updateLive();
}
function ensureCourseHole(r) {
  if (!r.courseId) { const id = 'm' + uid(); courses[id] = {id, name: r.course, osm: null, center: pos ? pos.pt : map ? [map.getCenter().lat, map.getCenter().lng] : [0, 0], holes: [], feat: {greens: [], bunk: [], water: []}, fetched: today()}; r.courseId = id; r.start = 0; save(); }
  const c = courses[r.courseId], idx = (r.start || 0) + cur;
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
function renderSetup() {
  const el = $('#setup'), S = setup;
  const saved = Object.values(courses).sort((a, b) => a.name.localeCompare(b.name));
  if (S.stage === 'confirm' && courses[S.courseId]) {
    const c = courses[S.courseId], N = c.holes.length, mp = mappedCount(c), hz = sum(c.holes.map(h => (h.hazards || []).length));
    const opts = N >= 18 ? [[0, 18, '18 holes'], [0, 9, 'Front 9'], [9, 9, 'Back 9']].concat(N > 18 ? [[18, N - 18, `19–${N}`]] : []) : [[0, N, `${N} holes`]];
    if (S.opt >= opts.length) S.opt = 0;
    const hc = Math.round(prefs.hcp), n = opts[S.opt][1];
    el.innerHTML = `<div class="ptitle"><div><div class="eyebrow">New round</div><h1>${esc(c.name)}</h1></div></div>
    <div class="card"><div class="row" style="justify-content:space-between"><b>${mp ? `${mp} of ${N} greens mapped` : 'Not mapped yet'}</b><span class="small" style="margin:0">${hz} hazards</span></div>${meter(mp, N)}
      <p class="small">${mp === N ? 'GPS is ready for every hole.' : mp ? 'Map the rest as you play: open Map hole and tap each green once. It’s saved for next time.' : 'OpenStreetMap has no hole data here yet. Map it as you play: one tap on each green, saved for every round after.'}</p></div>
    <form id="startF" class="card grid">
      <div style="grid-column:1/-1"><label>Holes</label><div class="seg" id="st-opt">${opts.map((o, i) => `<button type="button" data-opt="${i}" aria-pressed="${S.opt === i}">${o[2]}</button>`).join('')}</div></div>
      <div><label for="st-tees">Tees</label><input id="st-tees" placeholder="e.g. Blue"></div>
      <div><label for="st-date">Date</label><input id="st-date" type="date" value="${today()}"></div>
      <div><label for="st-hcp">Playing handicap</label><input id="st-hcp" type="number" inputmode="numeric" step="1" value="${n < 18 ? Math.round(hc / 2) : hc}"></div>
      <div style="grid-column:1/-1"><label class="tog"><input type="checkbox" id="st-track" ${prefs.track ? 'checked' : ''}> Track my shots with GPS</label></div>
      <div style="grid-column:1/-1" class="row"><button class="btn y" style="flex:1;font-size:18px">Tee off</button><button type="button" class="btn alt" data-act="back">Back</button></div>
      <p class="small" style="grid-column:1/-1;margin:0">Playing handicap is the strokes you get on this course from the club’s slope chart. It sets your net and Stableford scores.</p>
    </form>`;
    return;
  }
  el.innerHTML = `<div class="hero">${HERO_SVG}<div class="brand"><img src="icon-192.png" alt=""><span>Golf<em>ama</em></span></div>
    <div class="hc"><h2>Stop guessing.<br><em>Start scoring.</em></h2><p>GPS distances, hole maps, plays-like numbers, shot tracking and stats.</p>
    <div class="row"><button class="btn y" data-act="near" ${S.busy ? 'disabled' : ''}>Find courses near me</button></div></div></div>
  <div class="card"><h3>Search</h3>
    <form id="searchF" class="row"><input id="q" placeholder="e.g. Whittlesea Golf Club" style="flex:1" autocomplete="off" enterkeyhint="search"><button class="btn" ${S.busy ? 'disabled' : ''}>Search</button></form>
    ${S.msg ? `<p class="small" role="status">${S.busy ? '<span class="spin"></span>' : ''}${esc(S.msg)}</p>` : ''}
    ${S.results.length ? `<div class="res" style="margin-top:12px">${S.results.map((x, i) => `<button data-act="pick" data-i="${i}"><span><b>${esc(x.name)}</b><span>${esc(x.sub || '')}${x.km != null ? `${x.sub ? ' · ' : ''}${x.km.toFixed(1)} km away` : ''}</span></span></button>`).join('')}</div>` : ''}
  </div>
  ${saved.length ? `<div class="card"><h3>Your courses</h3><div class="res">${saved.map(c => `<button data-act="usecourse" data-id="${esc(c.id)}"><span style="flex:1"><b>${esc(c.name)}</b><span>${mappedCount(c)} of ${c.holes.length} holes mapped · works offline</span>${meter(mappedCount(c), c.holes.length)}</span></button>`).join('')}</div></div>` : ''}
  <div class="card"><h3>Just keep score</h3><form id="quickF" class="row"><input id="qn" placeholder="Course name" style="flex:1" required><button class="btn alt">Start</button></form>
  <p class="small">No map needed. You can still map greens on the satellite photo during the round.</p></div>`;
}
async function findNear() {
  setup.busy = true; setup.msg = 'Finding your location…'; renderSetup();
  const p = await new Promise(res => navigator.geolocation ? navigator.geolocation.getCurrentPosition(x => res([x.coords.latitude, x.coords.longitude]), () => res(null), {enableHighAccuracy: false, timeout: 15000, maximumAge: 60000}) : res(null));
  if (!p) { setup.busy = false; setup.msg = 'Couldn’t get your location. Allow location for this site, or search by name.'; renderSetup(); return; }
  setup.msg = 'Looking for golf courses nearby…'; renderSetup();
  try {
    const j = await overpass(`[out:json][timeout:25];nwr["leisure"="golf_course"](around:30000,${p[0]},${p[1]});out center tags 40;`);
    setup.results = (j.elements || []).map(e => { const c = e.center || {lat: e.lat, lon: e.lon}; return {type: e.type, id: e.id, name: (e.tags && e.tags.name) || 'Unnamed golf course', sub: (e.tags && (e.tags['addr:suburb'] || e.tags['addr:city'])) || '', lat: c.lat, lon: c.lon, km: dist(p, [c.lat, c.lon]) / 1000}; }).sort((a, b) => a.km - b.km).slice(0, 25);
    setup.msg = setup.results.length ? '' : 'No golf courses found within 30 km.';
  } catch (e) { setup.msg = 'Couldn’t reach the map server. Check your signal and try again.'; }
  setup.busy = false; renderSetup();
}
async function search(q) {
  if (!q.trim()) return; setup.busy = true; setup.msg = 'Searching…'; renderSetup();
  try {
    const qq = /golf/i.test(q) ? q : q + ' golf';
    const j = await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=12&q=${encodeURIComponent(qq)}`)).json();
    let res = j.filter(x => x.osm_type && x.osm_id).map(x => ({type: x.osm_type, id: x.osm_id, name: x.name || x.display_name.split(',')[0], sub: x.display_name.split(',').slice(1, 3).join(',').trim(), lat: +x.lat, lon: +x.lon, golf: x.type === 'golf_course' || x.category === 'leisure'}));
    res.sort((a, b) => b.golf - a.golf); setup.results = res; setup.msg = res.length ? 'Pick the golf course (not the clubhouse or the town).' : 'Nothing found. Try the club’s official name.';
  } catch (e) { setup.msg = 'Couldn’t search right now. Check your signal.'; }
  setup.busy = false; renderSetup();
}
async function loadCourse(m) {
  setup.busy = true; setup.results = []; setup.msg = `Downloading the course map for ${m.name}. This can take 20 seconds…`; renderSetup();
  let els = [];
  try {
    if (m.type !== 'node') { const j = await overpass(`[out:json][timeout:90];${m.type}(${m.id});map_to_area->.a;(nwr["golf"](area.a);nwr["natural"="water"](area.a););out tags geom;`); els = j.elements || []; }
    if (!els.some(e => e.tags && e.tags.golf)) { const j = await overpass(`[out:json][timeout:90];(nwr["golf"](around:1400,${m.lat},${m.lon});nwr["natural"="water"](around:1400,${m.lat},${m.lon}););out tags geom;`); els = j.elements || []; }
  } catch (e) { setup.busy = false; setup.msg = 'Couldn’t download the course map. Check your signal and try again.'; renderSetup(); return; }
  const c = buildCourse(els, m), old = courses[c.id];
  if (old) c.holes.forEach((h, i) => { const o = old.holes[i]; if (!o) return; if (!h.green && o.green) { h.green = o.green; h.tee = h.tee || o.tee; h.hazards = h.hazards.length ? h.hazards : o.hazards; } h.par = o.par || h.par; h.si = o.si || h.si; });
  courses[c.id] = c; saveCourses(); c.holes.forEach(h => { if (h.tee) elevOf(h.tee); if (h.green) elevOf(h.green.center); });
  setup.busy = false; setup.msg = ''; setup.courseId = c.id; setup.stage = 'confirm'; setup.opt = 0; renderSetup();
}
function startRound(quickName) {
  let r;
  if (quickName) {
    r = {id: 'r' + uid(), date: today(), created: new Date().toISOString(), course: quickName, courseId: null, start: 0, tees: '', hcp: Math.round(prefs.hcp), holes: PARS.map((p, i) => blankHole(p, SIS[i])), done: false};
  } else {
    const c = courses[setup.courseId], N = c.holes.length, opts = N >= 18 ? [[0, 18], [0, 9], [9, 9]].concat(N > 18 ? [[18, N - 18]] : []) : [[0, N]], [st, n] = opts[setup.opt] || opts[0];
    prefs.track = $('#st-track').checked;
    r = {id: 'r' + uid(), date: $('#st-date').value || today(), created: new Date().toISOString(), course: c.name, courseId: c.id, start: st, tees: $('#st-tees').value.trim(), hcp: Math.round(Number($('#st-hcp').value) || 0), holes: c.holes.slice(st, st + n).map(h => blankHole(h.par, h.si)), done: false};
  }
  rounds.push(r); sortRounds(); prefs.activeId = r.id; cur = 0; tgt = null; tab = 'score'; setup = {stage: 'pick', msg: '', results: [], courseId: null, opt: 0, busy: false}; save(); renderPlay(); scrollTo(0, 0);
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
}
function openMenu() {
  const r = active(); if (!r) return; const s = summ(r), m = $('#modal');
  m.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mt"><h3 id="mt">Round options</h3><p class="small">${esc(r.course)} · ${s.n} hole${s.n === 1 ? '' : 's'} scored${s.n ? ` · ${s.g} (${tp(s.toPar)})` : ''}</p>
  <div class="mlist">${r.done ? `<button class="btn y" data-act="mfinish">Done editing</button>` : `<button class="btn y" data-act="mfinish" ${s.n ? '' : 'disabled'}>Finish and save round</button>
  <button class="btn warn" data-act="mdiscard">${armed === 'mdiscard' ? 'Tap again to delete this round' : 'Cancel round and start again'}</button>`}
  <button class="btn alt" data-act="mx">Keep playing</button></div></div>`;
  m.hidden = false;
}
function closeMenu() { $('#modal').hidden = true; if (armed === 'mdiscard') armed = null; }
function endRound(r, keep) {
  closeMenu(); setSheet(false); editTool = ''; tgt = null; tab = 'score'; shotClubSet = false;
  if (keep) { r.done = true; prefs.activeId = null; openId = r.id; save(); flash('Round saved'); location.hash = '#rounds'; return; }
  rounds = rounds.filter(x => x.id !== r.id); prefs.activeId = null; save();
  setup = {stage: 'pick', msg: '', results: [], courseId: null, opt: 0, busy: false};
  flash('Round cancelled'); if (location.hash !== '#play') location.hash = '#play'; else { renderPlay(); scrollTo(0, 0); }
}
function setSheet(open) { const s = $('#sheet'); s.classList.toggle('open', open); $('#grab').setAttribute('aria-expanded', open); $('#grab').setAttribute('aria-label', open ? 'Show less' : 'Show more'); $('#bEdit').setAttribute('aria-pressed', open && tab === 'edit'); }
function renderQuick() {
  const r = active(); if (!r) return; const h = r.holes[cur], last = cur === r.holes.length - 1;
  const q = (k, lab, v) => `<div class="qs"><button data-act="dec" data-k="${k}" aria-label="${lab} down">−</button><div class="mid"><small>${lab}</small>${v == null ? `<b class="ph">${k === 'strokes' ? h.par : 2}</b>` : `<b>${v}</b>`}</div><button data-act="inc" data-k="${k}" aria-label="${lab} up">+</button></div>`;
  $('#qk').innerHTML = q('strokes', 'Score', h.strokes) + q('putts', 'Putts', h.putts) + `<button class="qn" data-act="${last ? 'finish' : 'next'}">${last ? (r.done ? 'Save' : 'Finish') : 'Next ›'}</button>`;
  $('#act').hidden = !prefs.track;
  requestAnimationFrame(() => document.documentElement.style.setProperty('--sheetq', ($('#sheet').offsetHeight + 6) + 'px'));
}
function goHole(i) { const r = active(); if (!r) return; cur = Math.max(0, Math.min(r.holes.length - 1, i)); tgt = null; if (tab !== 'edit') tab = 'score'; $$('#tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.tab === tab)); shotClubSet = false; editTool = ''; renderPlay(); }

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
    const f = fmb(P.pt, C, c), hz = hazardsFrom(P.pt, C, c), pl = playsLike(f.m, P.pt, C);
    el.innerHTML = `<div class="pcard"><h3>Green</h3><div class="hz">
      ${[['Front', f.f], ['Middle', f.m], ['Back', f.b]].map(([l, v]) => `<div class="hzr"><i style="background:#82cc76"></i><span>${l}${!f.exact && l !== 'Middle' ? ' (approx)' : ''}</span><span></span><span class="num">${show(v)}</span></div>`).join('')}
      <div class="hzr"><i style="background:var(--flag)"></i><span>Plays like (middle)<br><span class="small">${pl.parts.map(([l, v]) => `${l} ${sgn(v)}`).join(' · ') || 'Needs weather and elevation'}</span></span><span></span><span class="num">${show(pl.tot)}</span></div></div>
      <h3 style="margin-top:16px">Hazards ahead</h3>
      ${hz.length ? `<div class="hz">${hz.map(x => `<div class="hzr"><i style="background:${x.z.kind === 'water' ? 'var(--water)' : 'var(--sand)'}"></i><span>${x.z.kind === 'water' ? 'Water' : 'Bunker'}<br><span class="small">${esc(x.side)}</span></span><span class="num">${show(x.reach)}<small>reach</small></span><span class="num">${x.carry ? show(x.carry) : '–'}<small>carry</small></span></div>`).join('')}</div>` : `<p class="small">${c && (c.hazards || []).length ? 'Nothing between you and the green.' : 'No hazards mapped on this hole. Add them in Map hole.'}</p>`}
      <p class="small">Distances in ${yd() ? 'yards' : 'metres'} from ${P.live ? 'you' : 'the tee'}. Tap the map to measure to any spot.</p></div>`;
  } else if (tab === 'shots') {
    const list = h.shots || [];
    el.innerHTML = `<div class="pcard"><h3>Shot tracking</h3>
      <p class="small">Stand at your ball, pick the club at the bottom of the map, then tap <b>Mark shot</b> before you hit. Your next mark measures that shot. When you reach the green, tap <b>On green</b>. Distances feed your club averages in Bag.</p>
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
    el.innerHTML = `<div class="tot"><div><span class="num">${s.n ? s.g : '–'}</span>Thru ${s.n}</div><div><span class="num">${s.n ? tp(s.toPar) : '–'}</span>To par</div><div><span class="num">${s.n ? s.net : '–'}</span>Net</div><div><span class="num">${s.pts}</span>Stableford</div></div>
    <div class="scroll">${scorecard(r, true)}</div>
    <div class="row" style="margin-top:10px">${r.done ? `<button class="btn y" data-act="finish">Save & close</button>` : `<button class="btn y" data-act="finish">Finish round</button><button class="btn alt" data-act="discard">${armed === 'discard' ? 'Tap again to discard' : 'Discard round'}</button>`}</div>`;
  } else if (tab === 'edit') {
    const hc = c || {}; const has = hc.green && hc.green.center;
    el.innerHTML = `<div class="pcard"><h3>Map hole ${(r.start || 0) + cur + 1}</h3>
      <p class="small">Choose what to place, then tap it on the satellite photo. Greens already outlined on OpenStreetMap snap to their full shape. Your map is saved for next time.</p>
      <div class="grid">${[['green', 'Green centre'], ['front', 'Green front'], ['back', 'Green back'], ['tee', 'Tee'], ['bunker', 'Add bunker'], ['water', 'Add water'], ['pin', 'Today’s pin']].map(([k, t]) => `<button class="btn ${editTool === k ? 'y' : 'alt'}" data-act="tool" data-v="${k}">${t}</button>`).join('')}</div>
      <p class="small" style="margin-top:12px">This hole: ${has ? (hc.green.poly ? 'green outline' : 'green centre') : 'no green yet'}${hc.green && hc.green.front ? ', front' : ''}${hc.green && hc.green.back ? ', back' : ''}${hc.tee ? ', tee' : ''}, ${(hc.hazards || []).length} hazards${h.pin ? ', today’s pin' : ''}.</p>
      <div class="row">${(hc.hazards || []).length ? `<button class="btn alt" data-act="clrhz">Clear hazards</button>` : ''}${h.pin ? `<button class="btn alt" data-act="clrpin">Clear today’s pin</button>` : ''}</div></div>`;
  }
}
function scorecard(r, live) {
  const N = r.holes.length, st = r.start || 0, parts = N === 18 ? [[0, 9, 'Out'], [9, 18, 'In']] : [[0, N, 'Tot']];
  return parts.map(([a, b, lab]) => { const hs = r.holes.slice(a, b), tot = f => sum(hs.map(h => f(h) ?? 0));
    const cell = (h, i) => live ? `<td><button data-act="goto" data-i="${a + i}" style="border:0;background:none;padding:0" aria-label="Go to hole ${st + a + i + 1}"><span class="mk ${cls(h)}">${h.strokes ?? '·'}</span></button></td>` : `<td><span class="mk ${cls(h)}">${h.strokes ?? '·'}</span></td>`;
    return `<table class="c9"><tr><th>Hole</th>${hs.map((h, i) => `<th>${st + a + i + 1}</th>`).join('')}<th>${lab}</th></tr>
    <tr><td>Par</td>${hs.map(h => `<td>${h.par}</td>`).join('')}<td>${tot(h => h.par)}</td></tr>
    <tr><td>Score</td>${hs.map(cell).join('')}<td><b>${tot(h => h.strokes) || '–'}</b></td></tr>
    <tr><td>Putts</td>${hs.map(h => `<td>${h.putts ?? ''}</td>`).join('')}<td>${tot(h => h.putts) || ''}</td></tr></table>`; }).join('');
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
    <div class="in"><div class="rst"><span>Fairways <b>${s.fw}/${s.fwT}</b></span><span>Greens <b>${s.gir}/${s.girT}</b></span><span>Putts <b>${s.putts}</b></span><span>Handicap <b>${r.hcp}</b></span></div>
    <div class="scroll">${scorecard(r, false)}</div>
    ${r.isSample ? '' : `<div class="row"><button class="btn alt" data-act="edit" data-id="${r.id}">Edit</button><button class="btn ${armed === r.id ? 'warn' : 'alt'}" data-act="del" data-id="${r.id}">${armed === r.id ? 'Tap again to delete' : 'Delete'}</button></div>`}</div></details>`; }).join('')}`;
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
  <div class="two"><div class="card"><h3>Approach</h3>${A.appr.some(x => x[1]) ? `<div class="bars">${['Under 100', '100–150', '150–200', '200 +'].map((l, i) => bar(l + ' m', A.appr[i][0], A.appr[i][1])).join('')}</div><p class="small">Greens hit from each distance, using your last tracked shot into each hole.</p>` : '<p class="small">Track shots to see your greens-hit rate by approach distance.</p>'}</div>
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
  <div class="card"><h3>My bag</h3><p class="small">Once a club has 3 or more tracked shots, its average replaces the carry you typed.</p>
  ${prefs.clubs.map(c => `<details class="club" data-id="${c.id}"><summary><span>${esc(c.name)}</span><span class="d">${c.name.toLowerCase() === 'putter' ? '' : show(clubDist(c)) + '<small>' + U() + (c.shots.length ? ' · ' + c.shots.length + ' shot' + (c.shots.length > 1 ? 's' : '') : '') + '</small>'}</span></summary>
    <div class="in"><div class="grid"><div><label>Name</label><input data-cf="name" data-id="${c.id}" value="${esc(c.name)}"></div><div><label>Carry (${U()})</label><input type="number" inputmode="numeric" data-cf="carry" data-id="${c.id}" value="${show(c.carry)}"></div></div>
    <form class="row" data-log="${c.id}"><input type="number" inputmode="numeric" placeholder="Add a measured shot (${U()})" style="flex:1" aria-label="Measured shot distance"><button class="btn">Add</button></form>
    ${c.shots.length ? `<div class="shots">${c.shots.map((s, i) => `<button data-act="rmcshot" data-id="${c.id}" data-i="${i}" aria-label="Remove ${show(s)}">${show(s)} ✕</button>`).join('')}</div>` : ''}
    <div><button class="btn alt" data-act="rmclub" data-id="${c.id}">${armed === c.id ? 'Tap again to remove' : 'Remove club'}</button></div></div></details>`).join('')}
  <div class="row" style="margin-top:12px"><button class="btn" data-act="addclub">Add club</button></div></div>
  <div class="card"><h3>Settings</h3><div class="grid">
    <div><label for="set-hcp">Handicap index</label><input id="set-hcp" type="number" step="0.1" inputmode="decimal" value="${prefs.hcp}"></div>
    <div><label>Distances in</label><div class="seg">${[['m', 'Metres'], ['yd', 'Yards']].map(([x, t]) => `<button data-act="unit" data-v="${x}" aria-pressed="${prefs.unit === x}">${t}</button>`).join('')}</div></div></div>
    <label class="tog" style="margin-top:10px"><input type="checkbox" id="set-track" ${prefs.track ? 'checked' : ''}> Track shots with GPS</label>
    <label class="tog"><input type="checkbox" id="set-wake" ${prefs.wake ? 'checked' : ''}> Keep the screen on during a round</label></div>
  <div class="card"><h3>Saved courses</h3>${cs.length ? cs.map(c => `<div class="lrow"><span><b>${esc(c.name)}</b><br><span class="small">${mappedCount(c)} of ${c.holes.length} holes mapped</span></span><span class="row">${c.osm ? `<button class="btn alt" data-act="refresh" data-id="${esc(c.id)}">Update</button>` : ''}<button class="btn ${armed === c.id ? 'warn' : 'alt'}" data-act="rmcourse" data-id="${esc(c.id)}">${armed === c.id ? 'Tap again' : 'Remove'}</button></span></div>`).join('') : '<p class="small">Courses you play are saved here so they work without signal.</p>'}
    <p class="small">“Update” downloads the latest OpenStreetMap data and keeps the greens you mapped yourself.</p></div>
  <div class="card"><h3>Your data</h3><p class="small">Everything stays on this phone. Download a backup now and then, and restore it on a new phone.</p>
    <div class="row"><button class="btn alt" data-act="backup">Download backup</button><label class="btn alt" style="margin:0;color:var(--ink);font-size:16px">Restore backup<input type="file" id="restore" accept=".json,application/json" hidden></label></div></div>
  <p class="small">Map data © OpenStreetMap contributors. Satellite imagery © Esri. Weather and terrain height by Open-Meteo.</p>`;
  plOut();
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
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeMenu(); });
$('#bEdit').onclick = () => { const o = $('#sheet').classList.contains('open') && tab === 'edit'; if (o) { editTool = ''; setSheet(false); } else { tab = 'edit'; $$('#tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.tab === 'edit')); setSheet(true); } renderPanel(); renderEditBar(); renderMapOverlays(); };
$('#bLayer').onclick = () => { if (!map) return; prefs.layer = prefs.layer === 'sat' ? 'map' : 'sat'; save(); Object.values(lyr).forEach(l => map.removeLayer(l)); lyr[prefs.layer].addTo(map); };
$('#shotClub').onchange = e => { shotClub = e.target.value; shotClubSet = true; };
$('#tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; if (tab !== 'edit') editTool = ''; $$('#tabs button').forEach(x => x.setAttribute('aria-selected', x === b)); setSheet(true); renderPanel(); renderEditBar(); renderMapOverlays(); });

document.addEventListener('click', e => safe(() => onClick(e)));
function onClick(e) {
  const o = e.target.closest('[data-opt]'); if (o) { setup.opt = +o.dataset.opt; $$('#st-opt button').forEach(b => b.setAttribute('aria-pressed', b === o)); const n = (courses[setup.courseId].holes.length >= 18 ? [18, 9, 9, 9] : [courses[setup.courseId].holes.length])[setup.opt]; const hc = Math.round(prefs.hcp); $('#st-hcp').value = n < 18 ? Math.round(hc / 2) : hc; return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, r = active(), h = r && r.holes[cur];
  if (!['discard', 'del', 'rmclub', 'rmcourse', 'mdiscard'].includes(act)) armed = null;
  switch (act) {
    case 'mx': closeMenu(); break;
    case 'mfinish': if (r) endRound(r, true); break;
    case 'mdiscard': if (armed !== 'mdiscard') { armed = 'mdiscard'; openMenu(); break; } armed = null; if (r) endRound(r, false); break;
    case 'near': findNear(); break;
    case 'pick': loadCourse(setup.results[+b.dataset.i]); break;
    case 'usecourse': setup.courseId = b.dataset.id; setup.stage = 'confirm'; setup.opt = 0; renderSetup(); break;
    case 'back': setup.stage = 'pick'; renderSetup(); break;
    case 'goto': goHole(+b.dataset.i); break;
    case 'inc': case 'dec': bump(h, b.dataset.k, act === 'inc' ? 1 : -1); save(); renderPanel(); renderHoleInfo(); break;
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
    case 'backup': { const blob = new Blob([JSON.stringify({app: 'golfama', v: 2, prefs, rounds, courses}, null, 1)], {type: 'application/json'}); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `golfama-backup-${today()}.json`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); break; }
  }
}
function renderHoleInfo() { const r = active(); if (!r) return; const h = r.holes[cur], s = summ(r); $('#hInfo').innerHTML = `<b>Hole ${(r.start || 0) + cur + 1}</b><span>Par ${h.par} · ${s.n ? `${tp(s.toPar)} thru ${s.n}` : 'SI ' + (h.si || '–')}</span>`; $('#hPrev').disabled = cur === 0; $('#hNext').disabled = cur === r.holes.length - 1; }
function reopen(id) { const d = document.querySelector(`details.club[data-id="${id}"]`); if (d) d.open = true; }
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'startF') return startRound();
  if (f.id === 'searchF') return search($('#q').value);
  if (f.id === 'quickF') { const n = $('#qn').value.trim(); if (n) startRound(n); return; }
  const id = f.dataset.log; if (!id) return; const inp = f.querySelector('input'), v = Number(inp.value); if (!(v > 0)) return;
  const c = prefs.clubs.find(x => x.id === id); c.shots.push(Math.round(fromIn(v))); if (c.shots.length > 40) c.shots.shift(); save(); renderBag(); reopen(id); flash('Shot added');
});
document.addEventListener('input', e => { const k = e.target.dataset.pl; if (k) { pl[k] = Number(e.target.value); plOut(); } });
document.addEventListener('change', e => {
  const t = e.target, r = active();
  if (t.id === 'h-si' && r) { const v = Math.round(Number(t.value)); r.holes[cur].si = v >= 1 && v <= 27 ? v : null; const c = ch(r, cur); if (c && r.holes[cur].si) { c.si = r.holes[cur].si; saveCourses(); } save(); renderPanel(); renderHoleInfo(); }
  else if (t.id === 'h-club' && r) { r.holes[cur].club = t.value; save(); }
  else if (t.id === 'dc') { dispClub = t.value; renderStats(); }
  else if (t.id === 'set-hcp') { const v = Number(t.value); if (!isNaN(v)) { prefs.hcp = Math.max(-10, Math.min(54, v)); save(); flash('Handicap saved'); } }
  else if (t.id === 'set-track') { prefs.track = t.checked; save(); }
  else if (t.id === 'set-wake') { prefs.wake = t.checked; save(); }
  else if (t.id === 'restore') { const file = t.files[0]; if (!file) return; file.text().then(txt => { const j = JSON.parse(txt); if (j.app !== 'golfama' || !Array.isArray(j.rounds)) throw 0; prefs = {...prefs, ...j.prefs}; rounds = j.rounds; courses = j.courses || courses; sortRounds(); writeNow(); saveCourses(); flash('Backup restored'); renderBag(); }).catch(() => flash('That file isn’t a Golfama backup')); }
  else if (t.dataset.cf) { const c = prefs.clubs.find(x => x.id === t.dataset.id); if (!c) return; if (t.dataset.cf === 'name') c.name = t.value.trim() || c.name; else { const v = Number(t.value); if (v >= 0) c.carry = Math.round(fromIn(v)); } save(); renderBag(); reopen(c.id); }
});

/* ================= start ================= */
const BUILD = '3';
{ const mb = document.querySelector('meta[name=golfama-build]'); const hb = mb && mb.content;
  if (hb !== BUILD) { let tried = null; try { tried = sessionStorage.getItem('golfama.reload'); } catch (e) {}
    if (tried !== BUILD) { try { sessionStorage.setItem('golfama.reload', BUILD); } catch (e) {} if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.update())); setTimeout(() => location.reload(), 300); } } }
load(); sortRounds();
if (prefs.activeId && !active()) prefs.activeId = null;
const a0 = active(); if (a0) { const i = a0.holes.findIndex(x => x.strokes == null); cur = i < 0 ? 0 : i; }
route();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
