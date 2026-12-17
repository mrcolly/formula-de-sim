// Lane changes during one move, on the straights (official rule): at most two,
// all to the same side. Going back the other way (a zig-zag) is allowed only
// after passing a car, and ends the lane changes of the move.
//
// A lane state is a short string: the changes made so far ('none', '+1',
// '+1+1', '-1', '-1-1' or 'back'), with ' passed' added once the move has
// gone alongside a car. The two sides are +1 and -1 (see laneShift in track.js).

export const START_LANE = 'none';

// changes made so far -> after one more change to side +1 / -1 (null: not allowed)
const AFTER_CHANGE = {
  'none': { '1': '+1', '-1': '-1' },
  '+1': { '1': '+1+1', '-1': 'back' },
  '+1+1': { '1': null, '-1': 'back' },
  '-1': { '1': 'back', '-1': '-1-1' },
  '-1-1': { '1': 'back', '-1': null },
  'back': { '1': null, '-1': null },
};

const PASSED = ' passed';

/**
 * Lane state after one step that shifts lane by `shift` (0, +1 or -1) onto a
 * square that is `alongside` a car, or null if the step is not allowed.
 */
export function nextLane(state, shift, alongside) {
  const passed = state.endsWith(PASSED) || alongside;
  const changes = state.replace(PASSED, '');
  const next = shift ? AFTER_CHANGE[changes][shift] : changes;
  if (next === null || (next === 'back' && !passed)) return null;
  return passed ? next + PASSED : next;
}
