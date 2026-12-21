import { Sim, buildPath, posAt, TYPES, smooth, minRadius } from './sim.js';
import { fetchOSM, fallback, cacheGet, cacheSet, pack, unpack } from './net.js';
import { toXY, toLL, O } from './geo.js';

const STYLE = 'https://tiles.openfreemap.org/styles/positron';
const KEY = 'hvv-netzbau-karte-v1';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ART = { tunnel: ['Tunnel', 280, 90], hoch: ['Hochbahn', 110, 40], eben: ['ebenerdig', 45, 15] };
const RMIN = { U: 150, S: 300 };
const PAL = ['#f08a00', '#8a5a2b', '#d6338f', '#56701a', '#3b4cc0', '#444c56'];

let net, sim, map, saved = {}, tab = 'lines', selected = null, showSig = false, build = null;
const fc = features => ({ type: 'FeatureCollection', features });
const line = (pts, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: pts.map(p => toLL(p[0], p[1])) } });
const point = (p, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: toLL(p[0], p[1]) } });

function load() { try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { saved = {}; } saved.custom = saved.custom || { ways: [], lines: [] }; saved.lines = saved.lines || {}; }
function save() {
  if (!sim) return;
  sim.lines.forEach(l => { if (!l.custom) saved.lines[l.id] = { h: l.h, on: l.on }; });
  saved.spd = speed; saved.t = sim.t;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { }
}
const loader = t => { $('loadtxt').textContent = t; };

// ---------- Start ----------
async function start() {
  load();
  let cached = await cacheGet('net');
  if (cached && cached.source === 'osm') { net = unpack(cached); loader('Netz aus dem Speicher geladen'); }
  else {
    try { net = await fetchOSM(loader); await cacheSet('net', pack(net)); }
    catch (e) { net = fallback(); $('notice').textContent = 'OpenStreetMap war nicht erreichbar. Es läuft ein vereinfachtes Ersatznetz. Unter „Info“ kannst du es später erneut laden.'; }
  }
  // eigene Strecken ergänzen
  saved.custom.ways.forEach(w => net.ways.set(w.id, w));
  const lines = [...net.lines, ...saved.custom.lines.map(l => ({ ...l, custom: true }))];
  lines.forEach(l => { const s = saved.lines[l.id]; if (s) { l.h = [...s.h]; l.on = s.on; } });
  loader('Berechne Fahrwege und Signale …');
  await new Promise(r => setTimeout(r, 30));
  sim = new Sim();
  const target = saved.t ?? 7 * 3600;
  sim.t = target - 5400 < 0 ? target + 86400 - 5400 : target - 5400;
  sim.setLines(lines.map(l => ({ ...l, paths: l.dirs.map(d => buildPath(d, net.ways)).filter(Boolean) })));
  loader('Lasse die Züge anrollen …');
  await new Promise(r => setTimeout(r, 30));
  sim.run(5400, 2);
  speed = saved.spd ?? 1;
  initMap();
}

// ---------- Karte ----------
function initMap() {
  if (!window.maplibregl) { loader('Die Kartenbibliothek konnte nicht geladen werden. Bitte prüfe deine Internetverbindung.'); return; }
  map = new maplibregl.Map({ container: 'map', style: STYLE, center: [O.lon - 0.01, O.lat + 0.005], zoom: 12, attributionControl: { compact: true }, pitchWithRotate: false, dragRotate: false });
  map.touchZoomRotate.disableRotation();
  map.on('error', e => console.warn(e?.error?.message || e));
  map.on('load', () => {
    map.addSource('tracks', { type: 'geojson', data: tracksFC() });
    map.addSource('routes', { type: 'geojson', data: routesFC() });
    map.addSource('occ', { type: 'geojson', data: fc([]) });
    map.addSource('signals', { type: 'geojson', data: fc([]) });
    map.addSource('stations', { type: 'geojson', data: stationsFC() });
    map.addSource('trains', { type: 'geojson', data: fc([]) });
    map.addSource('draft', { type: 'geojson', data: fc([]) });
    map.addLayer({ id: 'tracks', type: 'line', source: 'tracks', paint: { 'line-color': '#8a9099', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 15, 3] } });
    map.addLayer({ id: 'routes', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 15, 5], 'line-opacity': ['case', ['get', 'on'], 0.9, 0.25] } });
    map.addLayer({ id: 'occ', type: 'line', source: 'occ', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#e2001a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 8], 'line-opacity': .55 } });
    map.addLayer({ id: 'signals', type: 'circle', source: 'signals', minzoom: 12.5, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 2.5, 16, 5], 'circle-color': ['case', ['get', 'red'], '#e2001a', '#2ea043'], 'circle-stroke-color': '#111', 'circle-stroke-width': 1 } });
    map.addLayer({ id: 'draft', type: 'line', source: 'draft', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'c'], '#e2001a'], 'line-width': 5, 'line-dasharray': [2, 1] } });
    map.addLayer({ id: 'stations', type: 'circle', source: 'stations', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 7], 'circle-color': '#fff', 'circle-stroke-color': '#15191e', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'draft-st', type: 'circle', source: 'draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 7, 'circle-color': '#fff', 'circle-stroke-color': '#e2001a', 'circle-stroke-width': 3 } });
    map.addLayer({ id: 'trains', type: 'circle', source: 'trains', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 6, 17, 10], 'circle-color': ['get', 'c'], 'circle-stroke-color': ['case', ['get', 'w'], '#e2001a', '#ffffff'], 'circle-stroke-width': ['case', ['get', 'w'], 3, 1.5] } });
    map.addLayer({ id: 'station-names', type: 'symbol', source: 'stations', minzoom: 11.5, layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#15191e', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
    map.addLayer({ id: 'train-names', type: 'symbol', source: 'trains', minzoom: 14.5, layout: { 'text-field': ['get', 'l'], 'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } });
    map.on('click', 'trains', e => { const id = e.features[0].properties.id; selected = { train: id }; tab = 'sel'; openPanel(); panel(); });
    map.on('click', 'stations', e => { if (build) return; selected = { station: e.features[0].properties.n }; tab = 'sel'; openPanel(); panel(); });
    map.on('click', e => { if (build?.phase === 'stations') addDraftStation(e.point); });
    ['trains', 'stations'].forEach(l => { map.on('mouseenter', l, () => map.getCanvas().style.cursor = 'pointer'); map.on('mouseleave', l, () => map.getCanvas().style.cursor = ''); });
    $('loader').hidden = true;
    speedUI(); panel(); requestAnimationFrame(loop);
  });
}
function tracksFC() { return fc([...net.ways.values()].map(w => line(w.pts))); }
function routesFC() { return fc(sim.lines.flatMap(l => l.paths.map(p => line(p.pts, { c: l.c, on: !!l.on })))); }
function stationsFC() {
  const m = new Map();
  sim.lines.forEach(l => l.paths.forEach(p => p.stops.forEach(s => {
    const k = s.name; const e = m.get(k) || { x: 0, y: 0, n: 0, lines: new Set() };
    e.x += s.x; e.y += s.y; e.n++; e.lines.add(l.id); m.set(k, e);
  })));
  stationIndex = m;
  return fc([...m.entries()].map(([n, e]) => point([e.x / e.n, e.y / e.n], { n })));
}
let stationIndex = new Map();
// Geometrie der Blöcke für die Signalansicht
let blockGeo = null;
function blockGeometry() {
  blockGeo = new Map();
  sim.lines.forEach(l => l.paths.forEach(p => p.blocks.forEach(b => {
    if (blockGeo.has(b.id)) return;
    const pts = [posAt(p, b.start), ...p.pts.filter((_, i) => p.cum[i] > b.start && p.cum[i] < b.end), posAt(p, b.end)].map(q => [q[0], q[1]]);
    blockGeo.set(b.id, { pts, sig: posAt(p, b.start) });
  })));
}
function updateSignals() {
  if (!blockGeo) blockGeometry();
  const occ = [], sig = [];
  for (const [id, g] of blockGeo) {
    const red = sim.occ.has(id);
    if (red) occ.push(line(g.pts));
    sig.push(point(g.sig, { red }));
  }
  map.getSource('occ').setData(fc(occ)); map.getSource('signals').setData(fc(sig));
}

// ---------- Schleife ----------
let speed = 1, last = performance.now(), sigT = 0, uiT = 0, saveT = 0;
function loop(now) {
  const real = Math.min(0.25, (now - last) / 1000); last = now;
  let simDt = real * speed;
  while (simDt > 0) { const d = Math.min(1, simDt); sim.step(d); simDt -= d; }
  map.getSource('trains').setData(fc(sim.trains.map(tr => {
    const p = posAt(tr.path, tr.s - tr.ty.len / 2, tr.ei);
    return point(p, { id: tr.id, c: tr.line.c, l: tr.line.id, w: !!(tr.waiting && tr.wait > 20) });
  })));
  if ((sigT += real) > 0.4) { sigT = 0; if (showSig) updateSignals(); }
  if ((uiT += real) > 1) { uiT = 0; clock(); if (tab === 'info' || tab === 'sel') panel(true); }
  if ((saveT += real) > 10) { saveT = 0; save(); }
  requestAnimationFrame(loop);
}
function clock() {
  const t = sim.t, h = Math.floor(t / 3600) % 24, m = Math.floor(t / 60) % 60;
  $('clk').textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  $('phase').textContent = h < 4 ? 'Betriebsruhe' : (h >= 6 && h < 9) || (h >= 15 && h < 19) ? 'Hauptverkehrszeit' : 'Normalverkehr';
}

// ---------- Bedienleiste ----------
const SP = [[0, '‖', 'Pause'], [1, '1×', 'Echtzeit'], [10, '10×', 'Schnell'], [60, '60×', 'Sehr schnell']];
function speedUI() { $('spd').innerHTML = SP.map(([v, l, n]) => `<button data-s="${v}" aria-label="${n}" class="${speed === v ? 'on' : ''}">${l}</button>`).join(''); clock(); }
$('spd').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (b) { speed = +b.dataset.s; speedUI(); save(); } });
$('sig').addEventListener('click', () => {
  showSig = !showSig; $('sig').classList.toggle('on', showSig);
  if (showSig) updateSignals(); else { map.getSource('occ').setData(fc([])); map.getSource('signals').setData(fc([])); }
});

// ---------- Panel ----------
const TABS = [['lines', 'Linien'], ['build', 'Bauen'], ['info', 'Info'], ['sel', 'Auswahl']];
const badge = l => `<span class="bd ${l.t}" style="background:${l.c}${l.c === '#f5c800' ? ';color:#15191e' : ''}">${esc(l.id)}</span>`;
function openPanel() { $('pan').classList.remove('min'); }
function panel(soft) {
  if (soft && document.activeElement?.closest?.('#body')) return;
  $('tabs').innerHTML = TABS.filter(t => t[0] !== 'sel' || selected).map(([k, n]) => `<button data-a="tab" data-v="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`).join('') + `<button class="fold" data-a="fold" aria-label="Panel ein- oder ausklappen">${$('pan').classList.contains('min') ? '▴' : '▾'}</button>`;
  const b = $('body');
  if (tab === 'lines') {
    b.innerHTML = sim.lines.map(l => {
      const p = l.paths[0], a = p?.stops[0]?.name, z = p?.stops[p.stops.length - 1]?.name, n = sim.trains.filter(t => t.line === l).length;
      return `<div class="row ${l.on ? '' : 'off'}">${badge(l)}<div class="ends">${a === z ? 'Ring über ' + esc(a || '') : esc(a || '') + ' – ' + esc(z || '')}<small>${l.on ? n + ' Züge unterwegs' : 'stillgelegt'} · ${l.paths.length} Richtung${l.paths.length > 1 ? 'en' : ''}${l.custom ? ' · eigene Strecke' : ''}</small></div>
      <div class="tk">HVZ<button data-a="h" data-l="${l.id}" data-i="0" data-d="-1" aria-label="Takt verkürzen">−</button><span>${l.h[0]} min</span><button data-a="h" data-l="${l.id}" data-i="0" data-d="1" aria-label="Takt verlängern">+</button></div>
      <div class="tk">sonst<button data-a="h" data-l="${l.id}" data-i="1" data-d="-1" aria-label="Takt verkürzen">−</button><span>${l.h[1]} min</span><button data-a="h" data-l="${l.id}" data-i="1" data-d="1" aria-label="Takt verlängern">+</button></div>
      <button data-a="on" data-l="${l.id}">${l.on ? 'Stilllegen' : 'Reaktivieren'}</button>${l.custom ? `<button data-a="del" data-l="${l.id}">Abreißen</button>` : ''}</div>`;
    }).join('');
  } else if (tab === 'build') b.innerHTML = buildHTML();
  else if (tab === 'info') {
    const w = sim.trains.filter(t => t.waiting && t.wait > 20).length;
    b.innerHTML = `<div class="kpi"><div><b>${sim.trains.length}</b><small>Züge im Netz</small></div><div><b>${w}</b><small>warten vor rotem Signal</small></div>
      <div><b>${sim.occ.size}</b><small>belegte Blockabschnitte</small></div><div><b>${sim.stat.arrived}</b><small>Fahrten beendet</small></div></div>
      <h3>Daten</h3><p>${net.source === 'osm' ? `Gleise und Haltestellen aus OpenStreetMap${net.at ? ', geladen am ' + new Date(net.at).toLocaleDateString('de-DE') : ''}.` : 'Vereinfachtes Ersatznetz mit geraden Strecken.'}</p>
      <div class="btns"><button data-a="reload">Netz neu aus OpenStreetMap laden</button></div>
      <p class="note">Kartendaten © OpenStreetMap-Mitwirkende, Kartenstil von OpenFreeMap.</p>`;
  } else if (tab === 'sel' && selected) {
    if (selected.train) {
      const tr = sim.trains.find(t => t.id === selected.train);
      if (!tr) { b.innerHTML = '<p>Dieser Zug hat seine Fahrt beendet.</p>'; return; }
      const P = tr.path, nx = P.stops[tr.nextStop], dest = P.stops[P.stops.length - 1];
      const st = tr.dwell > 0 ? `hält an ${esc(P.stops[tr.nextStop - 1]?.name || '')}` : tr.waiting ? `wartet seit ${Math.round(tr.wait)} s vor rotem Signal` : 'fährt';
      b.innerHTML = `<div class="btns">${badge(tr.line)}<b style="align-self:center">nach ${esc(dest?.name || '')}</b></div>
        <div class="kpi"><div><b>${Math.round(tr.v * 3.6)} km/h</b><small>${st}</small></div><div><b>${esc(nx?.name || '–')}</b><small>nächster Halt in ${nx ? ((nx.d - tr.s) / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' km' : '–'}</small></div>
        <div><b>${TYPES[tr.line.t].name}</b><small>${tr.ty.len} m Zuglänge</small></div><div><b>${tr.resv - tr.held + 1}</b><small>reservierte Blöcke</small></div></div>
        <div class="btns"><button data-a="follow">Zug zeigen</button></div>`;
    } else {
      const s = stationIndex.get(selected.station);
      const ls = s ? sim.lines.filter(l => s.lines.has(l.id)) : [];
      b.innerHTML = `<h3 style="margin-top:0">${esc(selected.station)}</h3><div class="btns">${ls.map(badge).join('')}</div>`;
    }
  }
}
$('pan').addEventListener('click', async e => {
  const el = e.target.closest('[data-a]'); if (!el) return;
  const a = el.dataset.a, l = sim.lines.find(x => x.id === el.dataset.l);
  if (a === 'tab') tab = el.dataset.v;
  else if (a === 'fold') $('pan').classList.toggle('min');
  else if (a === 'h') { const steps = [2, 2.5, 3, 4, 5, 6, 7.5, 10, 12, 15, 20, 30, 60], i = +el.dataset.i; let j = steps.indexOf(l.h[i]); if (j < 0) j = 6; l.h[i] = steps[Math.max(0, Math.min(steps.length - 1, j + +el.dataset.d))]; save(); }
  else if (a === 'on') { l.on = !l.on; if (!l.on) sim.trains.filter(t => t.line === l).forEach(t => sim.remove(t)); sim.trains = sim.trains.filter(t => !t.dead); refreshNet(); save(); }
  else if (a === 'del') { sim.trains.filter(t => t.line === l).forEach(t => sim.remove(t)); sim.trains = sim.trains.filter(t => !t.dead); sim.lines = sim.lines.filter(x => x !== l); l.dirs.forEach(d => d.ways.forEach(id => net.ways.delete(id))); saved.custom.lines = saved.custom.lines.filter(x => x.id !== l.id); saved.custom.ways = saved.custom.ways.filter(w => net.ways.has(w.id)); sim.setLines(sim.lines); refreshNet(); save(); }
  else if (a === 'reload') { el.disabled = true; el.textContent = 'Lade …'; try { const n = await fetchOSM(t => el.textContent = t); await cacheSet('net', pack(n)); location.reload(); } catch { el.textContent = 'Nicht erreichbar, später erneut versuchen'; } return; }
  else if (a === 'follow') { const tr = sim.trains.find(t => t.id === selected.train); if (tr) { const p = posAt(tr.path, tr.s, tr.ei); map.easeTo({ center: toLL(p[0], p[1]), zoom: 15 }); } }
  else buildAction(a, el);
  panel();
});
function refreshNet() { blockGeo = null; map.getSource('tracks').setData(tracksFC()); map.getSource('routes').setData(routesFC()); map.getSource('stations').setData(stationsFC()); if (showSig) updateSignals(); }

// ---------- Gleisbau ----------
function buildHTML() {
  if (!build) return `<h3>Neue Strecke bauen</h3><p>Zeichne mit dem Finger eine Strecke auf die Karte. Danach tippst du die Stellen an, an denen Stationen entstehen sollen. Die Strecke wird zweigleisig gebaut und bekommt eigene Blocksignale.</p>
    <div class="btns"><button class="on" data-a="bnew" data-v="U">U-Bahn-Strecke</button><button class="on" data-a="bnew" data-v="S">S-Bahn-Strecke</button></div>
    <p class="note">Anschlüsse ans bestehende Netz mit Weichen kommen im nächsten Schritt.</p>`;
  const c = cost(), r = build.r;
  return `<h3>Neue ${build.t}-Bahn-Strecke</h3>
    <div class="btns">${Object.entries(ART).map(([k, v]) => `<button data-a="bart" data-v="${k}" class="${build.art === k ? 'on' : ''}">${v[0]}</button>`).join('')}</div>
    <p>${build.phase === 'draw' ? 'Ziehe jetzt mit dem Finger die Strecke auf der Karte.' : `Tippe auf die Strecke, um Stationen zu setzen (${build.stops.length} gesetzt).`}</p>
    ${build.pts ? `<div class="kpi"><div><b>${(c.km).toLocaleString('de-DE', { maximumFractionDigits: 1 })} km</b><small>Streckenlänge</small></div><div><b>${c.eur >= 1000 ? (c.eur / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' Mrd. €' : Math.round(c.eur) + ' Mio. €'}</b><small>Baukosten, grob geschätzt</small></div>
      <div><b>${r === Infinity ? 'gerade' : Math.round(r) + ' m'}</b><small>engster Kurvenradius</small></div><div><b>${RMIN[build.t]} m</b><small>Mindestradius ${build.t}-Bahn</small></div></div>
      ${r < RMIN[build.t] ? '<p class="warn">Die Kurve ist zu eng. Zeichne die Strecke neu und mit weiteren Bögen.</p>' : ''}` : ''}
    <div class="btns">${build.pts ? '<button data-a="bredraw">Neu zeichnen</button>' : ''}${build.stops.length ? '<button data-a="bundo">Letzte Station weg</button>' : ''}<button data-a="bcancel">Abbrechen</button>
    ${build.pts ? `<button class="on" data-a="bdone" ${build.stops.length < 2 || r < RMIN[build.t] ? 'disabled' : ''}>In Betrieb nehmen</button>` : ''}</div>`;
}
function cost() { const [, pkm, pst] = ART[build.art]; const km = build.len / 1000; return { km, eur: km * pkm + build.stops.length * pst }; }
function buildAction(a, el) {
  if (a === 'bnew') { build = { t: el.dataset.v, art: el.dataset.v === 'U' ? 'tunnel' : 'eben', phase: 'draw', pts: null, stops: [], r: Infinity, len: 0 }; drawMode(true); }
  else if (a === 'bart') build.art = el.dataset.v;
  else if (a === 'bredraw') { build.pts = null; build.stops = []; build.phase = 'draw'; drawMode(true); draft(); }
  else if (a === 'bundo') { build.stops.pop(); draft(); }
  else if (a === 'bcancel') { build = null; drawMode(false); draft(); }
  else if (a === 'bdone') commit();
  hint();
}
function hint() { const h = $('hint'); h.hidden = !build; if (build) h.textContent = build.phase === 'draw' ? 'Strecke mit dem Finger zeichnen' : 'Stationen auf der Strecke antippen'; }
let drawing = null;
function drawMode(on) {
  if (on) { map.dragPan.disable(); map.touchZoomRotate.disable(); map.scrollZoom.disable(); map.doubleClickZoom.disable(); }
  else { map.dragPan.enable(); map.touchZoomRotate.enable(); map.touchZoomRotate.disableRotation(); map.scrollZoom.enable(); map.doubleClickZoom.enable(); }
}
const cont = () => map.getCanvasContainer();
function xyFromEvent(e) { const r = cont().getBoundingClientRect(), ll = map.unproject([e.clientX - r.left, e.clientY - r.top]); return toXY(ll.lng, ll.lat); }
document.getElementById('map').addEventListener('pointerdown', e => { if (build?.phase !== 'draw') return; drawing = [xyFromEvent(e)]; e.preventDefault(); });
document.getElementById('map').addEventListener('pointermove', e => {
  if (!drawing) return; const p = xyFromEvent(e), q = drawing[drawing.length - 1];
  const mpp = 40075016 * Math.cos(O.lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
  if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 8 * mpp) { drawing.push(p); map.getSource('draft').setData(fc([line(drawing)])); }
});
const endDraw = () => {
  if (!drawing) return; const raw = drawing; drawing = null;
  if (raw.length < 3) return;
  const pts = smooth(raw, 20); let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (len < 300) return;
  build.pts = pts; build.len = len; build.r = minRadius(pts).r; build.phase = 'stations'; drawMode(false); draft(); hint(); panel();
};
document.getElementById('map').addEventListener('pointerup', endDraw);
document.getElementById('map').addEventListener('pointercancel', endDraw);
function addDraftStation(pt) {
  const ll = map.unproject(pt), p = toXY(ll.lng, ll.lat);
  const mpp = 40075016 * Math.cos(O.lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
  let bi = -1, bd = 30 * mpp;
  build.pts.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; bi = i; } });
  if (bi < 0) return;
  if (build.stops.some(s => Math.abs(s.i - bi) < 10)) return;
  let n = 1; const names = new Set([...stationIndex.keys(), ...build.stops.map(s => s.name)]); while (names.has('Neue Station ' + n)) n++;
  build.stops.push({ i: bi, name: 'Neue Station ' + n }); build.stops.sort((a, b) => a.i - b.i); draft(); panel();
}
function draft() {
  if (!build || !build.pts) { map.getSource('draft').setData(fc([])); return; }
  const r = minRadius(build.pts), ok = r.r >= RMIN[build.t];
  const f = [line(build.pts, { c: ok ? '#15191e' : '#e2001a' }), ...build.stops.map(s => point(build.pts[s.i]))];
  map.getSource('draft').setData(fc(f));
}
function commit() {
  let n = 1; while (sim.lines.some(l => l.id === build.t + n) || saved.custom.lines.some(l => l.id === build.t + n)) n++;
  const id = build.t + (build.t === 'U' ? Math.max(n, 5) : Math.max(n, 4)), k = Date.now().toString(36);
  // zwei Richtungsgleise, 4 m Gleisabstand
  const off = (pts, s) => pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [p[0] + dy / l * 2 * s, p[1] - dx / l * 2 * s]; });
  const wa = { id: 'c' + k + 'a', pts: off(build.pts, 1) }, wb = { id: 'c' + k + 'b', pts: off(build.pts, -1).reverse() };
  const stops = build.stops.map(s => ({ name: s.name, x: build.pts[s.i][0], y: build.pts[s.i][1] }));
  const L = { id, t: build.t, c: PAL[saved.custom.lines.length % PAL.length], h: build.t === 'U' ? [5, 10] : [10, 20], on: true, art: build.art, dirs: [{ name: id, ways: [wa.id], stops }, { name: id, ways: [wb.id], stops: [...stops].reverse() }] };
  [wa, wb].forEach(w => { net.ways.set(w.id, w); saved.custom.ways.push(w); });
  saved.custom.lines.push(L);
  sim.lines.push({ ...L, custom: true, paths: L.dirs.map(d => buildPath(d, net.ways)).filter(Boolean) });
  sim.setLines(sim.lines);
  build = null; drawMode(false); draft(); hint(); refreshNet(); tab = 'lines'; save();
}

$('pan').classList.toggle('min', matchMedia('(max-width:899px)').matches);
start().catch(e => { console.error(e); loader('Fehler beim Start: ' + e.message); });
