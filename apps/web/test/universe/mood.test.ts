import { describe, expect, it } from 'vitest';
import {
  createMood,
  mixMoods,
  type MoodColour,
  type MoodLevel,
} from '../../src/features/universe/backdrop/mood';
import { WORLD } from '../../src/features/universe/world/world';

const { dawn, night } = WORLD.moods;
const COLOURS = Object.keys(dawn.colours) as MoodColour[];
const LEVELS = Object.keys(dawn.levels) as MoodLevel[];

describe('mixMoods', () => {
  it('gives every colour and level of the first set at 0', () => {
    const mood = mixMoods(dawn, night, 0, createMood());
    for (const key of COLOURS) expect(mood.colours[key].getHex()).toBe(dawn.colours[key]);
    for (const key of LEVELS) expect(mood.levels[key]).toBe(dawn.levels[key]);
  });

  it('gives every colour and level of the second set at 1', () => {
    const mood = mixMoods(dawn, night, 1, createMood());
    for (const key of COLOURS) expect(mood.colours[key].getHex()).toBe(night.colours[key]);
    for (const key of LEVELS) expect(mood.levels[key]).toBeCloseTo(night.levels[key]);
  });

  it('gives the middle of every level at 0.5', () => {
    const mood = mixMoods(dawn, night, 0.5, createMood());
    for (const key of LEVELS) {
      expect(mood.levels[key]).toBeCloseTo((dawn.levels[key] + night.levels[key]) / 2);
    }
  });

  it('writes into the mood it was given and returns it', () => {
    const into = createMood();
    expect(mixMoods(dawn, night, 0.3, into)).toBe(into);
  });
});
