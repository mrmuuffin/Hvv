// Betriebssimulation: Gleise -> Fahrwege -> Blockabschnitte -> Züge mit Fahrphysik
// Koordinaten in Metern (x Ost, y Nord), Zeit in Sekunden.

export const CHUNK = 600;            // maximale Blocklänge in Metern
export const TYPES = {
  U: { vmax: 22.2, acc: 1.0, dec: 1.0, len: 120, dwell: 25, name: 'U-Bahn' },
  S: { vmax: 27.8, acc: 0.9, dec: 1.0, len: 200, dwell: 35, name: 'S-Bahn' },
};
const LAT = 1.0;                     // zulässige Querbeschleunigung in Kurven (m/s²)
const VMIN_CURVE = 11;               // nie langsamer als 40 km/h wegen Kurven

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function wayInfo(way) {
  if (way._cum) return way;
  const c = [0];
  for (let i = 1; i < way.pts.length; i++) c.push(c[i - 1] + d2(way.pts[i - 1], way.pts[i]));
  way._cum = c; way.len = c[c.length - 1];
  return way;
}

// Verkettet die Gleisstücke einer Fahrtrichtung zu einem durchgehenden Fahrweg.
export function buildPath(dir, ways) {
  const list = dir.ways.map(id => ways.get(id)).filter(w => w && w.pts.length > 1).map(wayInfo);
  if (!list.length) return null;
  const pts = [], edge = []; // edge[i]: Kante pts[i] -> pts[i+1]: {w, o (Offset im Gleis), sense}
  // Orientierung des ersten Gleisstücks: Ende soll am nächsten Stück liegen
  let fwd = true;
  if (list.length > 1) {
    const a = list[0].pts, n = list[1].pts, ends = [n[0], n[n.length - 1]];
    const de = Math.min(...ends.map(e => d2(a[a.length - 1], e))), ds = Math.min(...ends.map(e => d2(a[0], e)));
    fwd = de <= ds;
  }
  list.forEach((w, wi) => {
    if (wi > 0) {
      const last = pts[pts.length - 1];
      fwd = d2(last, w.pts[0]) <= d2(last, w.pts[w.pts.length - 1]);
    }
    const n = w.pts.length;
    for (let k = 0; k < n; k++) {
      const i = fwd ? k : n - 1 - k, p = w.pts[i];
      if (pts.length && d2(pts[pts.length - 1], p) < 0.5) continue;
      if (pts.length) {
        // Kante vom vorherigen Punkt zu p gehört zu diesem Gleisstück
        const prevI = fwd ? i - 1 : i + 1;
        const o = prevI >= 0 && prevI < n ? (w._cum[i] + w._cum[prevI]) / 2 : (fwd ? w._cum[i] : w._cum[i]);
        edge.push({ w: w.id, o, sense: fwd ? 1 : -1 });
      }
      pts.push(p);
    }
  });
  if (pts.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + d2(pts[i - 1], pts[i]));
  const len = cum[cum.length - 1];
  // Blöcke
  const blocks = [];
  edge.forEach((e, i) => {
    const id = e.w + '#' + Math.floor(e.o / CHUNK);
    if (!blocks.length || blocks[blocks.length - 1].id !== id) blocks.push({ id, start: cum[i], sense: e.sense, e0: i });
  });
  blocks.forEach((b, i) => b.end = i + 1 < blocks.length ? blocks[i + 1].start : len);
  // Haltestellen auf den Fahrweg projizieren (in Reihenfolge)
  const stops = [];
  let from = 0;
  for (const s of dir.stops) {
    let best = -1, bd = 250, bt = 0;
    for (let i = from; i < pts.length - 1; i++) {
      if (best >= 0 && cum[i] - cum[best] > 2000) break; // erster Treffer zählt (wichtig für Ringlinien)
      const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((s.x - a[0]) * dx + (s.y - a[1]) * dy) / l2));
      const dd = Math.hypot(a[0] + dx * t - s.x, a[1] + dy * t - s.y);
      if (dd < bd) { bd = dd; best = i; bt = t; }
    }
    if (best < 0) continue;
    const d = cum[best] + (cum[best + 1] - cum[best]) * bt;
    if (stops.length && d - stops[stops.length - 1].d < 150) continue;
    stops.push({ d, name: s.name, x: s.x, y: s.y });
    from = best;
  }
  // Kurvengeschwindigkeit pro Kante, rückwärts mit Bremskurve verrechnet
  const lim = edge.map((_, i) => {
    if (i === 0 || i >= pts.length - 2) return 99;
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const ab = d2(a, b), bc = d2(b, c), ac = d2(a, c);
    if (ab < 8 || bc < 8) return 99;
    const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    if (area < 1e-3) return 99;
    const r = ab * bc * ac / (4 * area);
    return Math.max(VMIN_CURVE, Math.sqrt(LAT * r));
  });
  const allow = new Float32Array(edge.length);
  for (let i = edge.length - 1; i >= 0; i--) {
    const next = i + 1 < edge.length ? allow[i + 1] : 99;
    allow[i] = Math.min(lim[i], Math.sqrt(next * next + 2 * 1.0 * (cum[i + 1] - cum[i])));
  }
  return { pts, cum, len, blocks, stops, allow };
}

// Findet Blöcke, die in beiden Richtungen befahren werden (eingleisig) und fasst sie zu Gruppen zusammen.
export function markSingleTrack(paths) {
  const senses = new Map();
  paths.forEach(p => p.blocks.forEach(b => senses.set(b.id, (senses.get(b.id) || 0) | (b.sense > 0 ? 1 : 2))));
  paths.forEach(p => {
    const B = p.blocks;
    for (let i = B.length - 1; i >= 0; i--) {
      B[i].bidir = senses.get(B[i].id) === 3;
      B[i].gEnd = B[i].bidir ? (i + 1 < B.length && B[i + 1].bidir ? B[i + 1].gEnd : i) : i;
    }
  });
}

export class Sim {
  constructor() {
    this.t = 7 * 3600; this.occ = new Map(); this.trains = []; this.lines = []; this.seq = 1; this.stat = { arrived: 0, waits: 0 };
  }
  setLines(lines) {
    this.lines = lines;
    markSingleTrack(lines.flatMap(l => l.paths));
    lines.forEach(l => l.next = l.next || l.paths.map(() => this.t + Math.random() * 60));
  }
  headway(l) { const h = Math.floor(this.t / 3600) % 24; if (h < 4 || h >= 24) return 0; const hvz = (h >= 6 && h < 9) || (h >= 15 && h < 19); return (hvz ? l.h[0] : l.h[1]) * 60; }
  free(id, tr) { const o = this.occ.get(id); return o === undefined || o === tr.id; }
  tryReserve(tr, i) {
    const B = tr.path.blocks, g = B[i].gEnd;
    for (let k = i; k <= g; k++) if (!this.free(B[k].id, tr)) return false;
    for (let k = i; k <= g; k++) this.occ.set(B[k].id, tr.id);
    tr.resv = g; return true;
  }
  spawn(l, pi) {
    const path = l.paths[pi]; if (!path || !path.stops.length || !path.blocks.length) return true;
    const s0 = path.stops[0].d;
    let bi = path.blocks.findIndex(b => b.end > s0); if (bi < 0) bi = 0;
    const tr = { id: this.seq++, line: l, path, ty: TYPES[l.t], s: s0, v: 0, held: bi, resv: bi - 1, nextStop: 1, dwell: 15, ei: 0, wait: 0 };
    // Zuglänge muss hinter den Startpunkt passen: nur der Startblock wird belegt
    if (!this.tryReserve(tr, bi)) return false;
    while (tr.ei < path.cum.length - 2 && path.cum[tr.ei + 1] <= tr.s) tr.ei++;
    this.trains.push(tr); return true;
  }
  remove(tr) {
    const B = tr.path.blocks;
    for (let k = tr.held; k <= tr.resv && k < B.length; k++) if (this.occ.get(B[k].id) === tr.id) this.occ.delete(B[k].id);
    tr.dead = true;
  }
  step(dt) {
    this.t += dt;
    if (this.t >= 86400) this.t -= 86400;
    // Abfahrten an den Endstationen
    for (const l of this.lines) {
      if (!l.on) continue;
      const hw = this.headway(l); if (!hw) { l.next = l.paths.map(() => this.t + 60); continue; }
      l.paths.forEach((p, pi) => {
        if (this.t >= l.next[pi] && this.t - l.next[pi] < 3600) { if (this.spawn(l, pi)) l.next[pi] += hw; }
        else if (this.t - l.next[pi] >= 3600 || l.next[pi] - this.t > 86000) l.next[pi] = this.t + hw;
      });
    }
    let waits = 0;
    for (const tr of this.trains) {
      const P = tr.path, B = P.blocks, ty = tr.ty;
      // Blöcke hinter dem Zugende freigeben
      const tail = tr.s - ty.len;
      while (tr.held < tr.resv && B[tr.held].end <= tail) { if (this.occ.get(B[tr.held].id) === tr.id) this.occ.delete(B[tr.held].id); tr.held++; }
      // vorausliegende Blöcke anfordern (Bremsweg + Sicherheitsabstand)
      const look = tr.v * tr.v / (2 * ty.dec) + 150;
      while (tr.resv + 1 < B.length && B[tr.resv + 1].start - tr.s < look) { if (!this.tryReserve(tr, tr.resv + 1)) break; }
      const auth = tr.resv + 1 < B.length ? B[tr.resv + 1].start - 15 : P.len;
      if (tr.dwell > 0) { tr.dwell -= dt; tr.v = 0; continue; }
      const stop = tr.nextStop < P.stops.length ? P.stops[tr.nextStop].d : P.len;
      const target = Math.min(auth, stop);
      const dist = Math.max(0, target - tr.s);
      while (tr.ei < P.cum.length - 2 && P.cum[tr.ei + 1] <= tr.s) tr.ei++;
      const vt = Math.min(ty.vmax, P.allow[tr.ei] || ty.vmax, Math.sqrt(2 * ty.dec * dist));
      if (tr.v < vt) tr.v = Math.min(vt, tr.v + ty.acc * dt); else tr.v = Math.max(vt, tr.v - ty.dec * 1.5 * dt);
      tr.s += tr.v * dt;
      if (tr.s >= target - 0.5) {
        tr.s = Math.min(tr.s, target);
        if (target === stop) {
          tr.v = 0;
          if (tr.nextStop >= P.stops.length - 1 || stop >= P.len - 1) { this.remove(tr); this.stat.arrived++; continue; }
          tr.nextStop++; tr.dwell = ty.dwell;
        } else { tr.v = 0; }
      }
      tr.waiting = tr.v < 0.5 && tr.dwell <= 0 && auth <= stop;
      if (tr.waiting) { tr.wait += dt; waits++; } else tr.wait = 0;
    }
    this.stat.waits = waits;
    if (this.trains.some(t => t.dead)) this.trains = this.trains.filter(t => !t.dead);
  }
  run(sec, dt = 1) { for (let x = 0; x < sec; x += dt) this.step(dt); }
}

// Position eines Zuges auf seinem Fahrweg (für die Karte)
export function posAt(P, s, hint = 0) {
  let i = Math.max(0, Math.min(hint, P.cum.length - 2));
  while (i > 0 && P.cum[i] > s) i--;
  while (i < P.cum.length - 2 && P.cum[i + 1] < s) i++;
  const a = P.pts[i], b = P.pts[i + 1], l = P.cum[i + 1] - P.cum[i] || 1, u = Math.max(0, Math.min(1, (s - P.cum[i]) / l));
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, Math.atan2(b[1] - a[1], b[0] - a[0])];
}

// Kleinster Kurvenradius einer gezeichneten Linie
export function minRadius(pts) {
  let r = Infinity, at = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1], ab = d2(a, b), bc = d2(b, c), ac = d2(a, c);
    const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    if (area < 1e-6) continue;
    const rr = ab * bc * ac / (4 * area); if (rr < r) { r = rr; at = i; }
  }
  return { r, at };
}

// Glätten (Chaikin) und gleichmäßig neu abtasten
export function smooth(pts, step = 25) {
  let p = pts;
  for (let k = 0; k < 3; k++) {
    if (p.length < 3) break;
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
    }
    q.push(p[p.length - 1]); p = q;
  }
  const out = [p[0]]; let acc = 0;
  for (let i = 1; i < p.length; i++) {
    let a = p[i - 1]; const b = p[i]; let l = d2(a, b);
    while (acc + l >= step) { const u = (step - acc) / l; a = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; out.push(a); l = d2(a, b); acc = 0; }
    acc += l;
  }
  if (d2(out[out.length - 1], p[p.length - 1]) > 1) out.push(p[p.length - 1]);
  return out;
}
