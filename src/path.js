// The path of a move: what happened on the way that the rules care about.
//
//   markers  damage markers crossed
//   corners  corners entered, in order: { curve, first, last }, the curve's
//            index, the step that entered it and the last step spent in it
//
// Paths are never changed: every function returns a new one.

export const EMPTY_PATH = Object.freeze({ markers: 0, corners: [] });

/** The path after stepping, at step `step`, onto a square of curve `curve` (-1: no curve). */
export function stepInto(path, curve, step) {
  if (curve < 0) return path;
  const i = path.corners.findIndex((c) => c.curve === curve);
  const corners = path.corners.slice();
  if (i < 0) corners.push({ curve, first: step, last: step });
  else corners[i] = { ...corners[i], last: step };
  return { markers: path.markers, corners };
}

/** The path after crossing one more damage marker. */
export function crossMarker(path) {
  return { markers: path.markers + 1, corners: path.corners };
}

/**
 * Two paths reach the same square: keep what is best for the car, the fewest
 * markers and, in every corner, the latest steps (the fewer squares are left
 * to move after the corner, the fewer tyres it costs).
 */
export function bestPath(a, b) {
  if (a === b) return a;
  const corners = a.corners.slice();
  for (const corner of b.corners) {
    const i = corners.findIndex((c) => c.curve === corner.curve);
    if (i < 0) corners.push(corner);
    else corners[i] = { curve: corner.curve, first: Math.max(corners[i].first, corner.first), last: Math.max(corners[i].last, corner.last) };
  }
  return { markers: Math.min(a.markers, b.markers), corners };
}

/** Last step spent in `curve`, or 0 if the path never entered it. */
export function lastStepIn(path, curve) {
  return path.corners.find((c) => c.curve === curve)?.last ?? 0;
}

/** Does the path enter a corner after its first `squares` squares? */
export function entersCornerAfter(path, squares) {
  return path.corners.some((c) => c.first > squares);
}
