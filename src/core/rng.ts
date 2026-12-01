// Seeded mulberry32. Every random choice in a battle goes through this, so a seed and a list of
// commands replay the same battle exactly (the tests rely on it).

export type Rng = () => number;

export const nextRandom = (state: number): [number, number] => {
  const s = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, s];
};

// A stateful view over the pure function, for use inside one simulation step. The caller reads
// `state()` back afterwards so the step as a whole stays a pure function of its input.
export const rngFrom = (seed: number): { next: Rng; state: () => number } => {
  let s = seed | 0;
  return {
    next: () => {
      const [value, after] = nextRandom(s);
      s = after;
      return value;
    },
    state: () => s,
  };
};
