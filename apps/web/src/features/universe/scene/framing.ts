/** What the opening frame is composed from: plain numbers, no camera. */
export interface FrameInput {
  /** The radius of the circle on the ground that holds the Assembly (`layout.bounds.radius`). */
  radius: number;
  /** The height of the tallest thing in the Assembly. */
  height: number;
  fovDegrees: number;
  /** Width over height of the area. */
  aspect: number;
  tiltDegrees: number;
  /** How far the frame is shifted up, in halves of its height. */
  shift: number;
  /** Room kept free at the edges of the frame, in halves of the frame. */
  margin: number;
}

/** Where the camera stands: how far from the point it looks at, and where on the ground that point is. */
export interface Frame {
  /** From the camera to the looked-at point. */
  distance: number;
  /** How far the looked-at point lies beyond the centre, along the ground, away from the viewer. */
  ahead: number;
}

/**
 * A point of the world, measured from the centre of the Assembly: `across` to the viewer's
 * right, `up` from the ground, `ahead` along the ground away from the viewer.
 */
export interface FramePoint {
  across: number;
  up: number;
  ahead: number;
}

/** The Assembly fills the frame from its bottom up to this height: the lower two thirds. */
const TOP_OF_BAND = 1 / 3;
/** How many points of each circle (on the ground and at the height) are checked. */
const CIRCLE_SAMPLES = 360;
/** Enough halvings of a search interval to leave it far below anything seen. */
const BISECTION_STEPS = 60;
/** How many times the first guess of a distance may double before the search gives up. */
const MAX_DOUBLINGS = 40;
/** The first guess of the distance, in radii of the Assembly over the tangent of half the lens. */
const FIRST_GUESS_RADII = 2;
/** A point closer than this share of the distance to the camera's plane counts as behind it. */
const IN_FRONT_SHARE = 1e-6;

const DEGREES_TO_RADIANS = Math.PI / 180;

/** What lies outside every frame: a point behind the camera. */
const OUTSIDE = { x: Number.POSITIVE_INFINITY, y: Number.NEGATIVE_INFINITY };

/** Where the horizon lies in the frame, from -1 (bottom) to 1 (top). */
export function horizonInFrame(tiltDegrees: number, fovDegrees: number, shift: number): number {
  const halfLens = Math.tan((fovDegrees * DEGREES_TO_RADIANS) / 2);
  return Math.tan(tiltDegrees * DEGREES_TO_RADIANS) / halfLens - shift;
}

/**
 * Where a point of the world falls in the frame, x and y from -1 to 1. The camera looks at the
 * point `frame.ahead` beyond the centre, from `frame.distance` away, tilted down by the input's
 * tilt; the frame is shifted up by the input's shift. A point behind the camera falls outside.
 */
export function projectToFrame(
  point: FramePoint,
  frame: Frame,
  input: FrameInput,
): { x: number; y: number } {
  const tilt = input.tiltDegrees * DEGREES_TO_RADIANS;
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const halfLens = Math.tan((input.fovDegrees * DEGREES_TO_RADIANS) / 2);
  const towardsAhead = point.ahead - (frame.ahead - frame.distance * cos);
  const towardsUp = point.up - frame.distance * sin;
  // Along the camera's axis, and along its own up, which leans back by the tilt.
  const depth = towardsAhead * cos - towardsUp * sin;
  const rise = towardsAhead * sin + towardsUp * cos;
  if (depth <= frame.distance * IN_FRONT_SHARE) return OUTSIDE;
  return {
    x: point.across / (depth * halfLens * input.aspect),
    y: rise / (depth * halfLens) - input.shift,
  };
}

/** The points that stand for the Assembly: a circle of its radius on the ground and at its height. */
function assemblyPoints(input: FrameInput): FramePoint[] {
  const points: FramePoint[] = [];
  for (let i = 0; i < CIRCLE_SAMPLES; i++) {
    const turn = (2 * Math.PI * i) / CIRCLE_SAMPLES;
    const across = input.radius * Math.sin(turn);
    const ahead = input.radius * Math.cos(turn);
    points.push({ across, up: 0, ahead }, { across, up: input.height, ahead });
  }
  return points;
}

/** The highest, the lowest and the widest place the points fall in the frame. */
function extent(
  points: readonly FramePoint[],
  frame: Frame,
  input: FrameInput,
): { top: number; bottom: number; side: number } {
  let top = Number.NEGATIVE_INFINITY;
  let bottom = Number.POSITIVE_INFINITY;
  let side = 0;
  for (const point of points) {
    const { x, y } = projectToFrame(point, frame, input);
    top = Math.max(top, y);
    bottom = Math.min(bottom, y);
    side = Math.max(side, Math.abs(x));
  }
  return { top, bottom, side };
}

/**
 * The nearest looked-at point, at this distance, that brings the top of the Assembly down to
 * the top of its band; null when no point does. Moving the looked-at point away lowers every
 * point under the camera in the frame and widens it, so the first point that fits the top is
 * also the best for the bottom and the sides.
 */
function aheadForTop(
  distance: number,
  points: readonly FramePoint[],
  input: FrameInput,
  topLimit: number,
): number | null {
  const tilt = input.tiltDegrees * DEGREES_TO_RADIANS;
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  // Beyond `farthest` some point would be behind the camera.
  let farthest = Number.POSITIVE_INFINITY;
  for (const point of points) {
    farthest = Math.min(farthest, point.ahead + (distance - sin * point.up) / cos);
  }
  let low = -input.radius - distance;
  let high = farthest - distance * IN_FRONT_SHARE * 2;
  const topAt = (ahead: number) => extent(points, { distance, ahead }, input).top;
  if (topAt(low) <= topLimit) return low;
  if (!(high > low) || topAt(high) > topLimit) return null;
  for (let i = 0; i < BISECTION_STEPS; i++) {
    const middle = (low + high) / 2;
    if (topAt(middle) <= topLimit) high = middle;
    else low = middle;
  }
  return high;
}

/** The frame at this distance that holds the Assembly in the lower two thirds, or null. */
function frameAt(distance: number, points: readonly FramePoint[], input: FrameInput): Frame | null {
  // A camera lower than the Assembly's top sees it from the side: never the frame wanted.
  if (distance * Math.sin(input.tiltDegrees * DEGREES_TO_RADIANS) <= input.height) return null;
  const { margin } = input;
  const ahead = aheadForTop(distance, points, input, TOP_OF_BAND - margin);
  if (ahead === null) return null;
  const frame = { distance, ahead };
  const { bottom, side } = extent(points, frame, input);
  return bottom >= -1 + margin && side <= 1 - margin ? frame : null;
}

/**
 * The nearest frame in which the whole Assembly lies in the lower two thirds: every point of
 * its circle, on the ground and at its height, falls between the bottom of the frame and a third
 * of the way from its top, and within its sides, with `margin` kept free at the edges.
 */
export function composeFrame(input: FrameInput): Frame {
  const points = assemblyPoints(input);
  const halfLens = Math.tan((input.fovDegrees * DEGREES_TO_RADIANS) / 2);
  let far = (FIRST_GUESS_RADII * input.radius) / halfLens;
  let farFrame = frameAt(far, points, input);
  for (let i = 0; farFrame === null && i < MAX_DOUBLINGS; i++) {
    far *= 2;
    farFrame = frameAt(far, points, input);
  }
  if (farFrame === null) {
    throw new Error(
      `No frame holds an Assembly of radius ${input.radius} at a tilt of ${input.tiltDegrees}°`,
    );
  }
  let near = input.height / Math.sin(input.tiltDegrees * DEGREES_TO_RADIANS);
  for (let i = 0; i < BISECTION_STEPS; i++) {
    const middle = (near + far) / 2;
    const middleFrame = frameAt(middle, points, input);
    if (middleFrame) {
      far = middle;
      farFrame = middleFrame;
    } else {
      near = middle;
    }
  }
  return farFrame;
}
