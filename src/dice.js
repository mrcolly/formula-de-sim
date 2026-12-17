// Gear dice of Formula Dé and a seeded random number generator.

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Faces of the die used for each gear. */
export const DICE = {
  1: [1, 1, 2, 2],
  2: [2, 3, 3, 4, 4, 4],
  3: [4, 5, 6, 6, 7, 7, 8, 8],
  4: [...range(7, 12), ...range(7, 12)],
  5: [...range(11, 20), ...range(11, 20)],
  6: [...range(21, 30), ...range(21, 30), ...range(21, 30)],
};

/** gear -> [[face, probability], ...] with distinct faces. */
export const FACES = {};
/** gear -> average roll. */
export const AVG = {};

for (const [gear, faces] of Object.entries(DICE)) {
  const count = new Map();
  for (const f of faces) count.set(f, (count.get(f) ?? 0) + 1);
  FACES[gear] = [...count].map(([f, c]) => [f, c / faces.length]);
  AVG[gear] = faces.reduce((a, b) => a + b, 0) / faces.length;
}

/** Small, fast, seeded generator (mulberry32), so runs can be repeated. */
export function createRng(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
    shuffle(items) {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      return items;
    },
  };
}
