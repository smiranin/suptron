import { describe, expect, it } from 'vitest';
import { groundHeight } from '../../src/features/universe/backdrop/ground-height';
import { WORLD } from '../../src/features/universe/world/world';

const FLAT_RADIUS = 30;
const DIRECTIONS = 36;
const STEPS = 200;
const LOWEST_SLOPE = Math.tan((WORLD.camera.tilt.min * Math.PI) / 180);

/** Points on every side, from the edge of the flat area out to the ground's reach. */
function pointsAround(): { x: number; z: number; beyond: number }[] {
  const points = [];
  for (let i = 0; i < DIRECTIONS; i++) {
    const turn = (2 * Math.PI * i) / DIRECTIONS;
    for (let j = 1; j <= STEPS; j++) {
      const radius = FLAT_RADIUS + ((WORLD.terrain.reach - FLAT_RADIUS) * j) / STEPS;
      points.push({
        x: radius * Math.cos(turn),
        z: radius * Math.sin(turn),
        beyond: radius - FLAT_RADIUS,
      });
    }
  }
  return points;
}

describe('groundHeight', () => {
  it('is flat at the centre, inside the flat area and at its edge', () => {
    expect(groundHeight(0, 0, FLAT_RADIUS)).toBe(0);
    expect(groundHeight(12, -9, FLAT_RADIUS)).toBe(0);
    expect(groundHeight(FLAT_RADIUS, 0, FLAT_RADIUS)).toBe(0);
    expect(groundHeight(0, -FLAT_RADIUS, FLAT_RADIUS)).toBe(0);
  });

  it('gives the same height on every call', () => {
    expect(groundHeight(140, 75, FLAT_RADIUS)).toBe(groundHeight(140, 75, FLAT_RADIUS));
  });

  it('stays under the lowest line of sight on every side', () => {
    for (const { x, z, beyond } of pointsAround()) {
      expect(groundHeight(x, z, FLAT_RADIUS)).toBeLessThanOrEqual(beyond * LOWEST_SLOPE);
    }
  });

  it('rises into dunes somewhere outside the flat area', () => {
    const heights = pointsAround().map(({ x, z }) => groundHeight(x, z, FLAT_RADIUS));
    expect(Math.max(...heights)).toBeGreaterThan(0);
  });
});
