const LCG_MULTIPLIER = 1664525;
const LCG_INCREMENT = 1013904223;
const UINT32 = 2 ** 32;

/**
 * A repeatable stream of numbers between 0 and 1 (a linear congruential generator). Everything
 * the world generates draws from it, so the world is the same after every reload.
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, LCG_MULTIPLIER) + LCG_INCREMENT) >>> 0;
    return state / UINT32;
  };
}
