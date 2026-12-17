// Track graph, loaded from the track files of pjsavola/formulad
// (https://github.com/pjsavola/formulad), copied in tracks/.
//
// File format: a header line, then squares "id x y type [F]", an empty line,
// links "from to", an empty line, attributes "id value" (box flag for pit
// squares, curve distance for curve squares), an empty line, grid "id angle".
//
// Square types: 1 straight, 2 curve with 2 stops, 3 curve with 1 stop,
// 4 blocked, 5 finish line (older files; newer ones use the F flag),
// 6 curve with 3 stops, 7 pit lane.
//
// Squares are numbered 0..n-1, so everything is stored in arrays by id.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BLOCKED = 4;
const FINISH = 5;
const PIT = 7;
const STOPS_BY_TYPE = { 2: 2, 3: 1, 6: 3 };
const LOOKAHEAD = 40;

export const TRACKS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tracks');

export function listTracks() {
  return fs.readdirSync(TRACKS_DIR).filter((f) => f.endsWith('.dat')).map((f) => f.slice(0, -4)).sort();
}

function parse(text) {
  const squares = [];
  const edges = [];
  const attributes = new Map();
  const grid = [];
  let section = 0;
  for (const line of text.replace(/\r/g, '').split('\n').slice(1)) {
    if (!line.trim()) { section++; continue; }
    const p = line.trim().split(/\s+/);
    if (section === 0) squares[+p[0]] = { type: +p[3], finish: p.slice(4).includes('F') || +p[3] === FINISH };
    else if (section === 1) edges.push([+p[0], +p[1]]);
    else if (section === 2) attributes.set(+p[0], +p[1]);
    else grid.push(+p[0]);
  }
  return { squares, edges, attributes, grid };
}

export function loadTrack(name) {
  const file = path.join(TRACKS_DIR, `${name}.dat`);
  if (!fs.existsSync(file)) throw new Error(`Unknown track "${name}". Available: ${listTracks().join(', ')}`);
  const { squares, edges, attributes, grid } = parse(fs.readFileSync(file, 'utf8'));
  const size = squares.length;
  const type = squares.map((s) => s.type);
  const pitFlag = type.map((t) => t === PIT);
  const isPit = (n) => pitFlag[n];

  const children = Array.from({ length: size }, () => []);
  const parents = Array.from({ length: size }, () => []);
  for (const [a, b] of edges) {
    if (type[a] === BLOCKED || type[b] === BLOCKED) continue;
    children[a].push(b);
    parents[b].push(a);
  }

  // Squares from the finish line along the lap (racing lanes only).
  const dist = new Array(size).fill(-1);
  const queue = [];
  squares.forEach((s, n) => { if (s.finish) { dist[n] = 0; queue.push(n); } });
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    for (const c of children[n]) if (!isPit(c) && dist[c] < 0) { dist[c] = dist[n] + 1; queue.push(c); }
  }
  const lap = Math.max(...dist) + 1;

  // Pit lane squares in order, and the ones with a box.
  const pit = [];
  const pitEntry = type.findIndex((t, n) => t === PIT && parents[n].some((p) => !isPit(p)));
  if (pitEntry >= 0) {
    const base = Math.min(...parents[pitEntry].filter((p) => !isPit(p)).map((p) => dist[p]));
    for (let n = pitEntry; n !== undefined; n = children[n].find(isPit)) {
      dist[n] = base + 1 + pit.length; // can exceed the lap: the exit crosses the line
      pit.push(n);
    }
  }
  const boxes = pit.filter((n) => attributes.has(n));
  const pitEntryDist = pit.length ? dist[pit[0]] - 1 : null; // last track square before the pit lane

  // Curves: connected squares of the same curve type.
  const curves = [];
  const curveIdx = new Array(size).fill(-1);
  const curveSquares = [...type.keys()].filter((n) => STOPS_BY_TYPE[type[n]]).sort((a, b) => dist[a] - dist[b]);
  for (const start of curveSquares) {
    if (curveIdx[start] >= 0) continue;
    const curve = { idx: curves.length, stops: STOPS_BY_TYPE[type[start]], squares: [], straightAfter: false };
    curveIdx[start] = curve.idx;
    for (const stack = [start]; stack.length;) {
      const x = stack.pop();
      curve.squares.push(x);
      for (const y of [...children[x], ...parents[x]]) {
        if (curveIdx[y] < 0 && type[y] === type[start]) { curveIdx[y] = curve.idx; stack.push(y); }
      }
    }
    curves.push(curve);
  }

  const track = {
    name, size, children, dist, lap, curves, curveIdx, pit, boxes, pitEntryDist, isPit,
    grid: grid.sort((a, b) => dist[b] - dist[a]), // pole position first
    curveAt: (n) => (curveIdx[n] >= 0 ? curves[curveIdx[n]] : null),
    isStraight: (n) => curveIdx[n] < 0 && !pitFlag[n],
  };
  computeRoom(track);
  return track;
}

// For every square, how far a car can move and still stop where it has to.
// Uses the real lanes, so inside and outside lanes differ.
//   roomIn[n]       curve squares: most squares that still end in the same curve
//   roomStraight[n] curve squares: most squares that end on the straight after it
//   ahead[n]        the next curve, the most squares that end inside it (room)
//                   and, for curves with 2+ stops, the most squares that leave
//                   space for the following stops (roomFirst)
function computeRoom(track) {
  const { children, curveIdx, curves, isPit, size } = track;
  track.roomIn = new Array(size).fill(0);
  track.roomStraight = new Array(size).fill(0);
  track.ahead = new Array(size).fill(null);
  const reached = new Array(size);

  for (let n = 0; n < size; n++) {
    const own = curveIdx[n];
    const seen = [];
    let ahead = null;
    let layer = [n];
    for (let k = 1; k <= LOOKAHEAD && layer.length; k++) {
      const next = new Set();
      for (const x of layer) for (const c of children[x]) if (!isPit(c) || isPit(n)) next.add(c);
      layer = [...next];
      let touches = false;
      for (const x of layer) {
        seen.push([x, k]);
        const c = curveIdx[x];
        if (c < 0) continue;
        if (c === own) { track.roomIn[n] = k; touches = true; continue; }
        if (!ahead) ahead = { curve: curves[c], room: k, roomFirst: k };
        if (c === ahead.curve.idx) { ahead.room = k; touches = true; }
      }
      if (ahead && !touches) break;
    }
    track.ahead[n] = ahead;
    reached[n] = seen;
  }

  for (let n = 0; n < size; n++) {
    const ahead = track.ahead[n];
    if (ahead && ahead.curve.stops > 1) {
      const need = 2 * (ahead.curve.stops - 1); // leave 2 squares per stop still to make
      ahead.roomFirst = Math.max(0, ...reached[n]
        .filter(([x]) => curveIdx[x] === ahead.curve.idx && track.roomIn[x] >= need)
        .map(([, k]) => k));
    }
    if (curveIdx[n] >= 0) {
      const next = ahead?.curve;
      const room = Math.max(0, ...reached[n]
        .filter(([x]) => track.isStraight(x) && track.ahead[x]?.curve === next)
        .map(([, k]) => k));
      track.roomStraight[n] = room;
      if (room > 0) curves[curveIdx[n]].straightAfter = true;
    }
  }
}
