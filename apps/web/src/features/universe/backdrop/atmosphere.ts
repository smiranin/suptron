import { Group, type Fog, type PerspectiveCamera } from 'three';
import type { Ambience } from '../objects/view-object';
import { SmoothNumber, wave } from '../objects/smooth';
import { sameLook, type Look } from '../scene/compare';
import { WORLD } from '../world/world';
import { createLights } from './lights';
import { createMood, mixMoods } from './mood';
import type { BackdropPart } from './part';
import { createPlanets } from './planets';
import { createSky } from './sky';
import { createTerrain } from './terrain';

/** The state of the whole world and the parts that show it. */
export interface Atmosphere {
  readonly root: Group;
  /** The haze; the scene sets it as `scene.fog` and sets its near and far in `fit()`. */
  readonly fog: Fog;
  /** Takes the power and the alarm of the picture; the first one is shown at once. */
  apply(ambience: Ambience): void;
  /** Moves night and signal one frame, mixes the mood and hands it to every part. */
  frame(now: number, deltaSeconds: number, camera: PerspectiveCamera): void;
  dispose(): void;
}

/**
 * The owner of the state of the world. It keeps two smooth numbers, how much night and how much
 * signal, mixes the mood of this moment from dawn and night every frame and hands it to the sky,
 * the planets, the terrain and the lights, so all of them change in step. Night falls while the
 * Mission's power is low; the signal rises in Needs Attention.
 */
export function createAtmosphere(flatRadius: number): Atmosphere {
  const root = new Group();
  const parts: BackdropPart[] = [];
  try {
    const lights = createLights(flatRadius);
    parts.push(lights);
    parts.push(createSky());
    parts.push(createPlanets());
    parts.push(createTerrain(flatRadius));
    for (const part of parts) root.add(part.root);
    const mood = createMood();
    const night = new SmoothNumber(0);
    const signal = new SmoothNumber(0);
    let applied: Look | null = null;

    return {
      root,
      fog: lights.fog,
      apply(ambience) {
        const look = { power: ambience.power, alarm: ambience.alarm };
        if (sameLook(applied, look)) return;
        const first = applied === null;
        applied = look;
        const nightTarget = ambience.power === 'low' ? 1 : 0;
        const signalTarget = ambience.alarm ? 1 : 0;
        // The first picture is shown as it is: a page opened on a Stopped Mission opens at night.
        if (first) {
          night.jump(nightTarget);
          signal.jump(signalTarget);
        } else {
          night.set(nightTarget);
          signal.set(signalTarget);
        }
      },
      frame(now, deltaSeconds, camera) {
        mixMoods(WORLD.moods.dawn, WORLD.moods.night, night.step(deltaSeconds), mood);
        const { periodSeconds, depth } = WORLD.motion.signalPulse;
        mood.band = signal.step(deltaSeconds) * (1 - depth * wave(now, periodSeconds));
        for (const part of parts) part.frame(mood, camera);
      },
      dispose() {
        for (const part of parts) part.dispose();
      },
    };
  } catch (error) {
    // A part that cannot be built leaves nothing behind: the ones built before it are released.
    for (const part of parts) part.dispose();
    throw error;
  }
}
