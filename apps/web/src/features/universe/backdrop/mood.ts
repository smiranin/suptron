import { Color } from 'three';

/** The colours a mood holds. */
export type MoodColour =
  'skyHorizon' | 'skyZenith' | 'haze' | 'sand' | 'ridge' | 'sun' | 'fill' | 'planetShade';

/** The levels a mood holds: brightness of the stars, the lights and the planets. */
export type MoodLevel = 'stars' | 'sun' | 'fill' | 'planets';

/** One set of the world's values, as world.ts writes it: 0xRRGGBB colours and plain levels. */
export interface MoodValues {
  readonly colours: Readonly<Record<MoodColour, number>>;
  readonly levels: Readonly<Record<MoodLevel, number>>;
}

/** The world at one moment: what every part of the backdrop applies. */
export interface Mood {
  readonly colours: Record<MoodColour, Color>;
  readonly levels: Record<MoodLevel, number>;
  /** How strong the band over the horizon is now, 0 to 1: the signal times its pulse. */
  band: number;
}

const MOOD_COLOURS: readonly MoodColour[] = [
  'skyHorizon',
  'skyZenith',
  'haze',
  'sand',
  'ridge',
  'sun',
  'fill',
  'planetShade',
];
const MOOD_LEVELS: readonly MoodLevel[] = ['stars', 'sun', 'fill', 'planets'];

/** A mood of black colours and zero levels, to be written by `mixMoods` and reused every frame. */
export function createMood(): Mood {
  return {
    colours: Object.fromEntries(MOOD_COLOURS.map((key) => [key, new Color()])) as Record<
      MoodColour,
      Color
    >,
    levels: Object.fromEntries(MOOD_LEVELS.map((key) => [key, 0])) as Record<MoodLevel, number>,
    band: 0,
  };
}

const fromColour = new Color();
const toColour = new Color();

/**
 * Writes into `into` the values `share` of the way from `from` to `to`, key by key, and returns
 * `into`. Leaves `band` alone: the atmosphere sets it.
 */
export function mixMoods(from: MoodValues, to: MoodValues, share: number, into: Mood): Mood {
  for (const key of MOOD_COLOURS) {
    fromColour.setHex(from.colours[key]);
    toColour.setHex(to.colours[key]);
    into.colours[key].copy(fromColour).lerp(toColour, share);
  }
  for (const key of MOOD_LEVELS) {
    into.levels[key] = from.levels[key] + (to.levels[key] - from.levels[key]) * share;
  }
  return into;
}
