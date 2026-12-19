import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { seededRandom } from '../world/seeded-random';
import { WORLD } from '../world/world';

const DEGREES_TO_RADIANS = Math.PI / 180;
/** How far into the noise the world's seed may move the dunes, in wavelengths. */
const NOISE_SPAN = 1000;

const noise = new ImprovedNoise();
/** Where in the noise the dunes and the swells are read: moved by the world's seed. */
const shift = (() => {
  const random = seededRandom(WORLD.seed);
  return {
    crestX: random() * NOISE_SPAN,
    crestZ: random() * NOISE_SPAN,
    swellX: random() * NOISE_SPAN,
    swellZ: random() * NOISE_SPAN,
    layer: random() * NOISE_SPAN,
  };
})();

/** How steeply the dunes may rise from the edge of the flat area: below the lowest line of sight. */
const MAX_SLOPE = Math.tan(WORLD.camera.tilt.min * DEGREES_TO_RADIANS) * WORLD.terrain.clearance;

/** Keeps a value of the noise inside -1 and 1. */
function clampUnit(value: number): number {
  return Math.min(1, Math.max(-1, value));
}

/**
 * The shape of the dunes at (x, z), from 0 to 1: sharp crests over wide swells. The crests are
 * the folded noise, so they meet in ridges as wind-blown sand does.
 */
function duneShape(x: number, z: number): number {
  const { wavelength, swellWavelength, crestShare } = WORLD.terrain.dunes;
  const crest = clampUnit(
    noise.noise(x / wavelength + shift.crestX, z / wavelength + shift.crestZ, shift.layer),
  );
  const swell = clampUnit(
    noise.noise(
      x / swellWavelength + shift.swellX,
      z / swellWavelength + shift.swellZ,
      shift.layer,
    ),
  );
  const folded = (1 - Math.abs(crest)) ** 2;
  return crestShare * folded + (1 - crestShare) * (0.5 + 0.5 * swell);
}

/**
 * How tall the dunes may be at `beyond` from the edge of the flat area. It starts at nothing and
 * never rises faster than the lowest line of sight, then levels off at the dunes' height:
 * `height × (1 − e^(−slope × beyond / height))` stays under `slope × beyond` everywhere, so the
 * camera is never inside the sand and no dune hides the Assembly, at any zoom.
 */
function duneEnvelope(beyond: number): number {
  const { height } = WORLD.terrain.dunes;
  return height * (1 - Math.exp((-MAX_SLOPE * beyond) / height));
}

/** The height of the ground at (x, z) for a flat area of `flatRadius` around the centre. */
export function groundHeight(x: number, z: number, flatRadius: number): number {
  const beyond = Math.hypot(x, z) - flatRadius;
  if (beyond <= 0) return 0;
  return duneEnvelope(beyond) * duneShape(x, z);
}
