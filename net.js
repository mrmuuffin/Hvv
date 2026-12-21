// Lädt das echte Schnellbahnnetz aus OpenStreetMap (Overpass-API) oder nutzt ein vereinfachtes Ersatznetz.
import { toXY } from './geo.js';

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const BBOX = '53.30,9.25,53.95,10.55';
const QUERY = `[out:json][timeout:120];
rel[type=route][route~"^(subway|light_rail|train)$"][ref~"^(U[1-5]|S[1-9])$"](${BBOX})->.r;
.r out geom;
(node(r.r:"stop");node(r.r:"stop_entry_only");node(r.r:"stop_exit_only"););
out;`;

const COLORS = { U1: '#0068b4', U2: '#e2001a', U3: '#f5c800', U4: '#00939a', U5: '#8a5a2b', S1: '#2ea043', S2: '#b51143', S3: '#6a2c91', S4: '#d6338f', S5: '#00a0e0' };
const HEADWAY = { U4: [10, 10], S2: [10, 20], S3: [10, 10], S5: [10, 20], S4: [10, 20] };

export async function fetchOSM(onProgress) {
  let lastErr;
  for (const url of ENDPOINTS) {
    try {
      onProgress?.(`Lade Gleise aus OpenStreetMap (${new URL(url).host}) …`);
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(QUERY), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const reader = res.body.getReader(); const chunks = []; let got = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress?.(`Lade Gleise … ${(got / 1e6).toFixed(1)} MB`); }
      const txt = new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
      return parseOSM(JSON.parse(txt));
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Overpass nicht erreichbar');
}

export function parseOSM(json) {
  const nodes = new Map(), rels = [];
  for (const el of json.elements) {
    if (el.type === 'node') nodes.set(el.id, el);
    else if (el.type === 'relation') rels.push(el);
  }
  const ways = new Map(), byRef = {};
  for (const r of rels) {
    const ref = r.tags.ref.trim();
    const wl = [], stops = [];
    for (const m of r.members) {
      if (m.type === 'way' && (m.role === '' || m.role === 'forward' || m.role === 'backward') && m.geometry?.length > 1) {
        const id = 'w' + m.ref;
        if (!ways.has(id)) ways.set(id, { id, pts: m.geometry.map(g => toXY(g.lon, g.lat)) });
        wl.push(id);
      } else if (m.type === 'node' && /^stop/.test(m.role) && m.lat != null) {
        const n = nodes.get(m.ref), [x, y] = toXY(m.lon, m.lat);
        stops.push({ name: cleanName(n?.tags?.name || n?.tags?.['name:de'] || ''), x, y });
      }
    }
    if (wl.length && stops.length > 1) (byRef[ref] = byRef[ref] || []).push({ ref, name: r.tags.name || ref, colour: r.tags.colour, ways: wl, stops });
  }
  const lines = [];
  for (const [ref, list] of Object.entries(byRef)) {
    list.sort((a, b) => b.stops.length - a.stops.length);
    const a = list[0];
    const b = list.find(x => x !== a && x.stops[0].name === a.stops[a.stops.length - 1].name) || list.find(x => x !== a && x.stops[x.stops.length - 1].name === a.stops[0].name);
    lines.push({
      id: ref, t: ref[0], c: COLORS[ref] || normColour(a.colour) || '#666', h: HEADWAY[ref] ? [...HEADWAY[ref]] : [5, 10], on: true,
      dirs: [a, b].filter(Boolean).map(d => ({ name: d.name, ways: d.ways, stops: d.stops })),
    });
  }
  lines.sort((x, y) => x.id.localeCompare(y.id));
  return { ways, lines, source: 'osm' };
}
const cleanName = s => s.replace(/^(Hamburg[- ]|U |S )/, '').replace(/ \((U|S|Bahnsteig).*\)$/, '').trim() || 'Halt';
const normColour = c => c && /^#?[0-9a-f]{6}$/i.test(c) ? (c[0] === '#' ? c : '#' + c) : null;

// ---------- Ersatznetz, falls OpenStreetMap nicht erreichbar ist ----------
const ST = {hbf:['Hauptbahnhof',0,0],jfs:['Jungfernstieg',-0.9,-0.1],ste:['Stephansplatz',-1.4,-0.8],dam:['Dammtor',-1.1,-1.3],rat:['Rathaus',-0.7,0.2],roe:['Rödingsmarkt',-1.3,0.4],bau:['Baumwall',-1.9,0.6],lan:['Landungsbrücken',-2.8,0.6],spa:['St. Pauli',-3,-0.1],fel:['Feldstraße',-2.6,-0.7],stn:['Sternschanze',-2.5,-1.4],sch:['Schlump',-2.6,-2.2],hoh:['Hoheluftbrücke',-2.3,-3],kel:['Kellinghusenstraße',-1.3,-3.6],ohl:['Ohlsdorf',0.6,-6.6],bar:['Barmbek',2.4,-3.4],mun:['Mundsburg',1.6,-2.2],lue:['Lübecker Straße',1.6,-0.8],ber:['Berliner Tor',1,0.1],has:['Hasselbrook',2.9,-1.2],wbm:['Wandsbek Markt',4.6,-1.6],wbg:['Wandsbek-Gartenstadt',5.2,-3.3],far:['Farmsen',7.2,-4.6],vol:['Volksdorf',11,-7],gro:['Großhansdorf',16,-6.5],lgm:['Langenhorn Markt',-0.4,-10],nor:['Norderstedt Mitte',-2.2,-14],nin:['Niendorf Nord',-6.2,-8],hag:['Hagenbecks Tierpark',-4.9,-4.3],ost:['Osterstraße',-3.8,-3.2],hor:['Horner Rennbahn',4.2,0.8],bil:['Billstedt',6.6,1],mue:['Mümmelmannsberg',8.6,1.6],ueb:['Überseequartier',-0.3,1.3],hcu:['HafenCity Universität',0.6,1.6],elb:['Elbbrücken',1.9,2.1],alt:['Altona',-5.6,0.4],hol:['Holstenstraße',-4.6,-0.9],die:['Diebsteich',-5.6,-1.2],oth:['Othmarschen',-7.6,0.6],bla:['Blankenese',-12.5,1.6],wed:['Wedel',-17.5,1.8],ega:['Elbgaustraße',-8.2,-3.4],eid:['Eidelstedt',-7.2,-4.4],pin:['Pinneberg',-13,-10],ved:['Veddel',1.6,2.6],wil:['Wilhelmsburg',1.2,5.2],hbg:['Harburg',1,9],hra:['Harburg Rathaus',0.3,9.6],neu:['Neugraben',-8,10.5],bux:['Buxtehude',-18,11.5],sta:['Stade',-27,6],brg:['Bergedorf',14.5,4.5],aum:['Aumühle',21,2.5],pop:['Poppenbüttel',5.6,-10.2],flu:['Flughafen',-0.9,-8.3]};
const FL = {U1:'nor lgm ohl kel ste jfs hbf lue wbm wbg far vol gro',U2:'nin hag ost sch jfs hbf ber hor bil mue',U3:'bar mun lue ber hbf rat roe bau lan spa fel stn sch hoh kel bar',U4:'elb hcu ueb jfs hbf ber hor bil',S1:'wed bla oth alt lan jfs hbf ber has bar ohl pop',S2:'alt hol stn dam hbf ber brg aum',S3:'pin eid die alt lan jfs hbf ved wil hbg hra neu bux sta',S5:'ega eid die hol stn dam hbf ved wil hbg hra neu bux'};

export function fallback() {
  const ways = new Map(), lines = [];
  // Stationen: km-Versatz zum Hauptbahnhof -> Meter (y nach Norden)
  const P = id => { const s = ST[id]; return [s[1] * 1000, -s[2] * 1000]; };
  const track = (a, b, t) => {
    const id = 'f' + t + ':' + a + '>' + b;
    if (!ways.has(id)) {
      const A = P(a), B = P(b), n = Math.max(1, Math.round(Math.hypot(B[0] - A[0], B[1] - A[1]) / 200));
      // Richtungsgleise 4 m nebeneinander
      const dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1, ox = dy / l * 2, oy = -dx / l * 2;
      ways.set(id, { id, pts: Array.from({ length: n + 1 }, (_, i) => [A[0] + dx * i / n + ox, A[1] + dy * i / n + oy]) });
    }
    return id;
  };
  for (const [ref, seq] of Object.entries(FL)) {
    const s = seq.split(' ');
    const dir = arr => ({ name: ref, ways: arr.slice(1).map((b, i) => track(arr[i], b, ref[0])), stops: arr.map(id => ({ name: ST[id][0], x: P(id)[0], y: P(id)[1] })) });
    lines.push({ id: ref, t: ref[0], c: COLORS[ref], h: HEADWAY[ref] ? [...HEADWAY[ref]] : [5, 10], on: true, dirs: [dir(s), dir([...s].reverse())] });
  }
  return { ways, lines, source: 'fallback' };
}

// ---------- Zwischenspeicher im Browser (IndexedDB) ----------
function db() { return new Promise((ok, no) => { const r = indexedDB.open('hvv-netzbau', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
export async function cacheGet(key) { try { const d = await db(); return await new Promise(ok => { const q = d.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); }); } catch { return null; } }
export async function cacheSet(key, val) { try { const d = await db(); await new Promise(ok => { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(val, key); tx.oncomplete = ok; tx.onerror = ok; }); } catch { } }
export function pack(net) { return { lines: net.lines, ways: [...net.ways.values()].map(w => ({ id: w.id, pts: w.pts })), source: net.source, at: Date.now() }; }
export function unpack(p) { return { lines: p.lines, ways: new Map(p.ways.map(w => [w.id, w])), source: p.source, at: p.at }; }
