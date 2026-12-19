import { describe, expect, it } from 'vitest';
import {
  composeFrame,
  horizonInFrame,
  projectToFrame,
  type Frame,
  type FrameInput,
} from '../../src/features/universe/scene/framing';
import { WORLD } from '../../src/features/universe/world/world';

const SAMPLES = 90;
/** A frame this much nearer must no longer hold the Assembly. */
const NEARER = 0.97;
/** How many places of the looked-at point are tried for the nearer frame. */
const AHEAD_TRIES = 400;
/** Room for the points of the circle that fall between those the frame was composed from. */
const EDGE_TOLERANCE = 1e-3;

/** The opening frame's input for an Assembly of `radius` in an area of `aspect`. */
function input(radius: number, aspect: number): FrameInput {
  const { fov, shift, tilt, frameMargin } = WORLD.camera;
  return {
    radius,
    height: WORLD.layout.frameHeight,
    fovDegrees: fov,
    aspect,
    tiltDegrees: tilt.opening,
    shift,
    margin: frameMargin,
  };
}

/**
 * True when every sampled point of the circle, on the ground and at its height, lies in the lower
 * two thirds, with the input's margin kept free at the edges.
 */
function holds(frame: Frame, given: FrameInput): boolean {
  for (let i = 0; i < SAMPLES; i++) {
    const turn = (2 * Math.PI * i) / SAMPLES;
    for (const up of [0, given.height]) {
      const point = {
        across: given.radius * Math.sin(turn),
        up,
        ahead: given.radius * Math.cos(turn),
      };
      const { x, y } = projectToFrame(point, frame, given);
      const edge = given.margin - EDGE_TOLERANCE;
      const inside = Math.abs(x) <= 1 - edge && y >= -1 + edge && y <= 1 / 3 - edge;
      if (!inside) return false;
    }
  }
  return true;
}

describe('composeFrame', () => {
  for (const radius of [15, 30, 60]) {
    for (const aspect of [0.8, 1.5, 2.4]) {
      it(`holds an Assembly of radius ${radius} in the lower two thirds at ${aspect}:1`, () => {
        const given = input(radius, aspect);
        const frame = composeFrame(given);
        expect(holds(frame, given)).toBe(true);
      });

      it(`finds the nearest such frame for radius ${radius} at ${aspect}:1`, () => {
        const given = input(radius, aspect);
        const frame = composeFrame(given);
        const distance = frame.distance * NEARER;
        // No place of the looked-at point lets a nearer camera hold the Assembly.
        for (let i = 0; i <= AHEAD_TRIES; i++) {
          const ahead = -2 * radius + (4 * radius * i) / AHEAD_TRIES;
          expect(holds({ distance, ahead }, given)).toBe(false);
        }
      });
    }
  }
});

describe('horizonInFrame', () => {
  it('puts the horizon in the upper third with the camera of world.ts', () => {
    const { fov, shift, tilt } = WORLD.camera;
    const horizon = horizonInFrame(tilt.opening, fov, shift);
    expect(horizon).toBeGreaterThan(1 / 3);
    expect(horizon).toBeLessThan(1);
  });
});
