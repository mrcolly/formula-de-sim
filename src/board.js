// Track graph, built from the text of a track file of pjsavola/formulad
// (https://github.com/pjsavola/formulad), copied in tracks/. No Node.js
// modules here, so the browser (the GUI) can use it too; src/track.js reads
// the files.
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

const BLOCKED = 4;
const FINISH = 5;
const PIT = 7;
const STOPS_BY_TYPE = { 2: 2, 3: 1, 6: 3 };
const LOOKAHEAD = 40; // squares looked ahead for the next corner

/**
 * Builds a track from the text of its file. The result has, by square id:
 *   children[n], neighbours[n], laneShift[n], straightChild[n]   links and lanes
 *   dist[n]     position along the lap (cars level with each other have the same)
 *   curveIdx[n] index in `curves` of the corner of the square, or -1
 * and: lap (length), curves ({ idx, stops, squares, straightAfter }), pit
 * (pit lane squares in order), pitSlots (the same, with the twin squares at
 * the entry and the exit: see doublePitEnds()), pitSlot[n] (index of the
 * slot of a pit square), boxes, pitEntryDist, grid (pole first), and
 * what bots use to plan (roomIn, roomStraight, ahead: see computeRoom()),
 * and xy[n], where the square is on the board picture (for drawing).
 */
export function buildTrack(name, text) {
  const { squares, edges, attributes, grid } = parse(text);
  const type = squares.map((s) => s.type);
  const { children, parents } = links(squares.length, edges, type);
  const pit = pitLane(type, children, parents);
  const boxes = pit.filter((n) => attributes.has(n));
  const pitSlots = doublePitEnds(pit, squares, type, children, parents);

  const size = squares.length;
  const pitFlag = type.map((t) => t === PIT);
  const isPit = (n) => pitFlag[n];
  const pitSlot = new Array(size).fill(-1);
  pitSlots.forEach((slot, i) => slot.forEach((n) => { pitSlot[n] = i; }));
  const { curves, curveIdx } = findCurves(squares, type, children, parents, isPit);
  const { laneShift, straightChild, neighbours } = computeLanes(squares, children, parents, curveIdx, pitFlag);
  const { dist, lap } = computePositions(squares, children, laneShift, curveIdx, attributes, pitFlag);

  // the pit lane runs alongside the track from its entry; past the finish
  // line its positions go beyond the lap
  if (pit.length) {
    const entry = Math.max(...parents[pit[0]].filter((p) => !isPit(p)).map((p) => dist[p]));
    pitSlots.forEach((slot, i) => slot.forEach((n) => { dist[n] = entry + 0.5 + i; }));
  }

  const track = {
    name, size, children, dist, lap, curves, curveIdx, pit, pitSlots, pitSlot, boxes, isPit,
    xy: squares.map((sq) => [sq.x, sq.y]),
    pitEntryDist: pit.length ? dist[pit[0]] - 0.5 : null, // last track square before the pit lane
    laneShift, straightChild, neighbours,
    grid: grid.sort((a, b) => dist[b] - dist[a]), // pole position first
    curveAt: (n) => (curveIdx[n] >= 0 ? curves[curveIdx[n]] : null),
    isStraight: (n) => curveIdx[n] < 0 && !pitFlag[n],
  };
  computeRoom(track);
  return track;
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

/** Links between squares, without blocked squares. */
function links(size, edges, type) {
  const children = Array.from({ length: size }, () => []);
  const parents = Array.from({ length: size }, () => []);
  for (const [a, b] of edges) {
    if (type[a] === BLOCKED || type[b] === BLOCKED) continue;
    children[a].push(b);
    parents[b].push(a);
  }
  return { children, parents };
}

/** Pit lane squares in order, from the entry. */
function pitLane(type, children, parents) {
  const isPit = (n) => type[n] === PIT;
  const pit = [];
  const entry = type.findIndex((t, n) => t === PIT && parents[n].some((p) => !isPit(p)));
  if (entry >= 0) for (let n = entry; n !== undefined; n = children[n].find(isPit)) pit.push(n);
  return pit;
}

/**
 * The pit lane is entered and left two cars abreast (house decision, 17/12):
 * the first and the last pit squares get a twin beside them, with the same
 * links. Returns the pit lane as slots, each a list of squares side by side.
 */
function doublePitEnds(pit, squares, type, children, parents) {
  if (pit.length < 2) return pit.map((n) => [n]);
  const twin = (n, along) => {
    const id = squares.length;
    squares.push({ ...squares[n], ...besideOf(squares, n, along, [...parents[n], ...children[n]].filter((x) => type[x] !== PIT)), finish: false });
    type.push(PIT);
    children.push([...children[n]]);
    parents.push([...parents[n]]);
    for (const p of parents[n]) children[p].push(id);
    for (const c of children[n]) parents[c].push(id);
    return id;
  };
  const slots = pit.map((n) => [n]);
  slots[0].push(twin(pit[0], pit[1]));
  slots.at(-1).push(twin(pit.at(-1), pit.at(-2)));
  return slots;
}

/** Where to draw a twin of square n: beside it, across the lane n-along, on the side away from the `track` squares. */
function besideOf(squares, n, along, track) {
  const { x, y } = squares[n];
  const [dx, dy] = [squares[along].x - x, squares[along].y - y];
  let [px, py] = [-dy, dx];
  const away = track.length ? [x - squares[track[0]].x, y - squares[track[0]].y] : [px, py];
  if (px * away[0] + py * away[1] < 0) [px, py] = [-px, -py];
  return { x: x + px, y: y + py };
}

/** Corners: connected squares of the same curve type, numbered in lap order. */
function findCurves(squares, type, children, parents, isPit) {
  const order = stepsFromLine(squares, children, isPit);
  const curves = [];
  const curveIdx = new Array(type.length).fill(-1);
  const curveSquares = [...type.keys()].filter((n) => STOPS_BY_TYPE[type[n]]).sort((a, b) => order[a] - order[b]);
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
  return { curves, curveIdx };
}

/** Fewest steps from the finish line to every square (racing lanes only, -1 if not reached). */
function stepsFromLine(squares, children, isPit) {
  const steps = new Array(squares.length).fill(-1);
  const queue = [];
  squares.forEach((s, n) => { if (s.finish) { steps[n] = 0; queue.push(n); } });
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    for (const c of children[n]) if (!isPit(c) && steps[c] < 0) { steps[c] = steps[n] + 1; queue.push(c); }
  }
  return steps;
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
    const [dx, dy] = [tx - fx, ty - fy];
    // a link's direction against the direction of travel: how straight, and to which side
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
    // the squares after n, and the squares beside it (the other children of its parents)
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
// Goes round the lap one straight and one corner at a time.
function computePositions(squares, children, laneShift, curveIdx, attributes, pitFlag) {
  const size = squares.length;
  const dist = new Array(size).fill(-1);
  const done = new Uint8Array(size);
  let max = 0;

  // A straight from its first squares: shortest distances (Dijkstra), up to
  // the corner. Returns the corner squares it leads into.
  const measureStraight = (first) => {
    const open = [...first];
    const cornerEntries = new Set();
    while (open.length) {
      const n = open.splice(closest(open, dist), 1)[0];
      if (done[n]) continue;
      done[n] = 1;
      max = Math.max(max, dist[n]);
      children[n].forEach((c, k) => {
        if (pitFlag[c] || done[c]) return;
        if (curveIdx[c] >= 0) { cornerEntries.add(c); return; }
        const d = dist[n] + (laneShift[n][k] ? 0.5 : 1);
        if (dist[c] < 0 || d < dist[c]) { dist[c] = d; open.push(c); }
      });
    }
    return cornerEntries;
  };

  // The corner (or corners, with no straight between them) from its entries:
  // positions from the track file. Returns the first squares of the next straight.
  const measureCorner = (entries) => {
    const corner = [];
    for (const stack = [...entries]; stack.length;) {
      const n = stack.pop();
      if (done[n]) continue;
      done[n] = 1;
      corner.push(n);
      for (const c of children[n]) if (!done[c] && !pitFlag[c] && curveIdx[c] >= 0) stack.push(c);
    }
    if (!corner.length) return [];
    const base = max + 0.5;
    for (const n of corner) dist[n] = base + (attributes.get(n) ?? 0);
    const end = Math.max(...corner.map((n) => dist[n]));
    max = Math.max(max, end);
    const next = [];
    for (const n of corner) {
      for (const c of children[n]) {
        if (done[c] || pitFlag[c] || curveIdx[c] >= 0 || next.includes(c)) continue;
        dist[c] = end + 0.5;
        next.push(c);
      }
    }
    return next;
  };

  let straight = [];
  squares.forEach((s, n) => { if (s.finish) { dist[n] = 0; straight.push(n); } });
  while (straight.length) straight = measureCorner(measureStraight(straight));
  return { dist, lap: max + 1 };
}

/** Index of the square of `list` with the smallest distance (the first one if tied). */
function closest(list, dist) {
  let best = 0;
  for (let j = 1; j < list.length; j++) if (dist[list[j]] < dist[list[best]]) best = j;
  return best;
}

// For every square, how far a car can move and still stop where it has to.
// Uses the real lanes, so inside and outside lanes differ.
//   roomIn[n]       curve squares: most squares that still end in the same curve
//   roomStraight[n] curve squares: most squares that end on the straight after it
//   ahead[n]        the next curve, the most squares that end inside it (room)
//                   and, for curves with 2+ stops, the most squares that leave
//                   space for the following stops (roomFirst)
function computeRoom(track) {
  const { curveIdx, curves, size } = track;
  track.roomIn = new Array(size).fill(0);
  track.roomStraight = new Array(size).fill(0);
  track.ahead = new Array(size).fill(null);
  const reached = new Array(size); // square -> [[square reached, squares moved], ...]

  for (let n = 0; n < size; n++) {
    const own = curveIdx[n];
    const seen = [];
    let ahead = null;
    for (const [k, layer] of squaresAhead(track, n)) {
      let touches = false; // this layer still reaches the own corner or the next one
      for (const x of layer) {
        seen.push([x, k]);
        const c = curveIdx[x];
        if (c < 0) continue;
        if (c === own) { track.roomIn[n] = k; touches = true; continue; }
        ahead ??= { curve: curves[c], room: k, roomFirst: k };
        if (c === ahead.curve.idx) { ahead.room = k; touches = true; }
      }
      if (ahead && !touches) break;
    }
    track.ahead[n] = ahead;
    reached[n] = seen;
  }

  const farthest = (n, test) => Math.max(0, ...reached[n].filter(([x]) => test(x)).map(([, k]) => k));
  for (let n = 0; n < size; n++) {
    const ahead = track.ahead[n];
    if (ahead && ahead.curve.stops > 1) {
      const need = 2 * (ahead.curve.stops - 1); // leave 2 squares per stop still to make
      ahead.roomFirst = farthest(n, (x) => curveIdx[x] === ahead.curve.idx && track.roomIn[x] >= need);
    }
    if (curveIdx[n] >= 0) {
      const next = ahead?.curve;
      const room = farthest(n, (x) => track.isStraight(x) && track.ahead[x]?.curve === next);
      track.roomStraight[n] = room;
      if (room > 0) curves[curveIdx[n]].straightAfter = true;
    }
  }
}

/** The squares reachable from `n` in exactly k = 1, 2, ... LOOKAHEAD steps (the pit lane only from it). */
function* squaresAhead(track, n) {
  let layer = [n];
  for (let k = 1; k <= LOOKAHEAD && layer.length; k++) {
    const next = new Set();
    for (const x of layer) for (const c of track.children[x]) if (!track.isPit(c) || track.isPit(n)) next.add(c);
    layer = [...next];
    yield [k, layer];
  }
}
