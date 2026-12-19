import type { Object3D, PerspectiveCamera } from 'three';
import type { Mood } from './mood';

/**
 * One part of the world around the Assembly: the sky, the planets, the terrain or the lights.
 * It decides nothing about how the world looks; it applies the mood it is handed.
 */
export interface BackdropPart {
  readonly root: Object3D;
  /** Applies the mood; a part that is endlessly far away also moves to the camera. */
  frame(mood: Mood, camera: PerspectiveCamera): void;
  /** Releases every geometry, material, texture and light the part created. */
  dispose(): void;
}
