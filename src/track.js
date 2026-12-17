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
    if (section === 0) squares[+p[0]] = { x: +p[1], y: +p[2], type: +p[3], finish: p.slice(4).includes('F') || +p[3] === FINISH };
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

  // Squares from the finish line (racing lanes only); replaced below by the
  // real positions, this is only used to number the curves in order.
  const dist = new Array(size).fill(-1);
  const queue = [];
  squares.forEach((s, n) => { if (s.finish) { dist[n] = 0; queue.push(n); } });
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    for (const c of children[n]) if (!isPit(c) && dist[c] < 0) { dist[c] = dist[n] + 1; queue.push(c); }
  }

  // Pit lane squares in order, and the ones with a box.
  const pit = [];
  const pitEntry = type.findIndex((t, n) => t === PIT && parents[n].some((p) => !isPit(p)));
  if (pitEntry >= 0) for (let n = pitEntry; n !== undefined; n = children[n].find(isPit)) pit.push(n);
  const boxes = pit.filter((n) => attributes.has(n));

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

  const { laneShift, straightChild, neighbours } = computeLanes(squares, children, parents, curveIdx, pitFlag);
  const lap = computePositions(dist, squares, children, laneShift, curveIdx, attributes, pitFlag);
  if (pit.length) {
    const entry = Math.max(...parents[pit[0]].filter((p) => !isPit(p)).map((p) => dist[p]));
    pit.forEach((n, i) => { dist[n] = entry + 0.5 + i; }); // can exceed the lap: the exit crosses the line
  }
  const pitEntryDist = pit.length ? dist[pit[0]] - 0.5 : null; // last track square before the pit lane

  const track = {
    name, size, children, dist, lap, curves, curveIdx, pit, boxes, pitEntryDist, isPit,
    laneShift, straightChild, neighbours,
    grid: grid.sort((a, b) => dist[b] - dist[a]), // pole position first
    curveAt: (n) => (curveIdx[n] >= 0 ? curves[curveIdx[n]] : null),
    isStraight: (n) => curveIdx[n] < 0 && !pitFlag[n],
  };
  computeRoom(track);
  return track;
}

// Lanes, from the square positions on the board.
//   laneShift[n][i]  for the link n -> children[n][i]: 0 keeps the lane, +1 or
//                    -1 changes lane to one side or the other (straights only;
//                    links in and out of curves follow the arrows and are 0)
//   straightChild[n] the next square in the same lane
//   neighbours[n]    squares next to or in front of n (for collisions)
function computeLanes(squares, children, parents, curveIdx, pitFlag) {
  const size = squares.length;
  const laneShift = children.map((list) => list.map(() => 0));
  const straightChild = new Array(size).fill(-1);
  const neighbours = Array.from({ length: size }, () => []);
  const centre = (list) => [
    list.reduce((sum, n) => sum + squares[n].x, 0) / list.length,
    list.reduce((sum, n) => sum + squares[n].y, 0) / list.length,
  ];
  for (let n = 0; n < size; n++) {
    if (pitFlag[n]) continue;
    const next = children[n].filter((c) => !pitFlag[c]);
    if (!next.length) continue;
    // direction of travel: from the squares before to the squares after
    const before = parents[n].filter((p) => !pitFlag[p]);
    const [fx, fy] = before.length ? centre(before) : [squares[n].x, squares[n].y];
    const [tx, ty] = centre(next);
    const dx = tx - fx;
    const dy = ty - fy;
    const angle = (c) => {
      const vx = squares[c].x - squares[n].x;
      const vy = squares[c].y - squares[n].y;
      return { cos: (vx * dx + vy * dy) / (Math.hypot(vx, vy) * Math.hypot(dx, dy) || 1), side: Math.sign(dx * vy - dy * vx) };
    };
    const straight = next.reduce((a, b) => (angle(b).cos > angle(a).cos ? b : a));
    straightChild[n] = straight;
    const onStraight = (x) => curveIdx[x] < 0;
    children[n].forEach((c, i) => {
      if (c !== straight && !pitFlag[c] && onStraight(n) && onStraight(c)) laneShift[n][i] = angle(c).side || 1;
    });
    const near = new Set(next);
    for (const p of before) for (const s of children[p]) if (s !== n && !pitFlag[s]) near.add(s);
    neighbours[n] = [...near];
  }
  return { laneShift, straightChild, neighbours };
}

// Position of every square along the lap, in squares from the finish line,
// so that cars level with each other have the same position: +1 along a lane,
// +0.5 changing lane (lanes are staggered), and in corners the distances
// given in the track file (attributes), measured from the corner's start.
// Fills `dist` and returns the length of the lap.
function computePositions(dist, squares, children, laneShift, curveIdx, attributes, pitFlag) {
  const size = squares.length;
  dist.fill(-1);
  const done = new Uint8Array(size);
  let frontier = [];
  squares.forEach((s, n) => { if (s.finish) { dist[n] = 0; frontier.push(n); } });
  let max = 0;
  while (frontier.length) {
    // a straight: shortest distances, stopping at corners
    const open = [...frontier];
    const entries = new Set();
    while (open.length) {
      let i = 0;
      for (let j = 1; j < open.length; j++) if (dist[open[j]] < dist[open[i]]) i = j;
      const n = open.splice(i, 1)[0];
      if (done[n]) continue;
      done[n] = 1;
      max = Math.max(max, dist[n]);
      children[n].forEach((c, k) => {
        if (pitFlag[c] || done[c]) return;
        if (curveIdx[c] >= 0) { entries.add(c); return; }
        const d = dist[n] + (laneShift[n][k] ? 0.5 : 1);
        if (dist[c] < 0 || d < dist[c]) { dist[c] = d; open.push(c); }
      });
    }
    // the corner (or corners, with no straight between them) that follows
    const corner = [];
    for (const stack = [...entries]; stack.length;) {
      const n = stack.pop();
      if (done[n]) continue;
      done[n] = 1;
      corner.push(n);
      for (const c of children[n]) if (!done[c] && !pitFlag[c] && curveIdx[c] >= 0) stack.push(c);
    }
    if (!corner.length) break;
    const base = max + 0.5;
    for (const n of corner) dist[n] = base + (attributes.get(n) ?? 0);
    const end = Math.max(...corner.map((n) => dist[n]));
    max = Math.max(max, end);
    frontier = [];
    for (const n of corner) {
      for (const c of children[n]) {
        if (done[c] || pitFlag[c] || curveIdx[c] >= 0 || frontier.includes(c)) continue;
        dist[c] = end + 0.5;
        frontier.push(c);
      }
    }
  }
  return max + 1;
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
