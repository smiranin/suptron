import { AmbientLight, DirectionalLight, Fog, Group } from 'three';
import { WORLD } from '../world/world';
import type { BackdropPart } from './part';

const DEGREES_TO_RADIANS = Math.PI / 180;

/**
 * The light of the world: the low sun behind the viewer's left shoulder, which casts the
 * shadows of the Assembly over its flat ground, the fill light of the sky, and the haze.
 */
export function createLights(flatRadius: number): BackdropPart & { readonly fog: Fog } {
  const root = new Group();
  const sun = new DirectionalLight();
  const azimuth = WORLD.sun.azimuth * DEGREES_TO_RADIANS;
  const elevation = WORLD.sun.elevation * DEGREES_TO_RADIANS;
  const sunDistance = flatRadius * WORLD.sun.distanceFactor;
  sun.position.set(
    Math.sin(azimuth) * Math.cos(elevation) * sunDistance,
    Math.sin(elevation) * sunDistance,
    Math.cos(azimuth) * Math.cos(elevation) * sunDistance,
  );
  // The sun aims at the centre; its shadow area is a square round the flat ground.
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  const { mapSize, margin, softness, bias, normalBias } = WORLD.shadows;
  const reach = flatRadius + margin;
  const shadowCamera = sun.shadow.camera;
  shadowCamera.left = -reach;
  shadowCamera.right = reach;
  shadowCamera.top = reach;
  shadowCamera.bottom = -reach;
  shadowCamera.near = sunDistance - reach;
  shadowCamera.far = sunDistance + reach;
  shadowCamera.updateProjectionMatrix();
  sun.shadow.mapSize.set(mapSize, mapSize);
  sun.shadow.radius = softness;
  sun.shadow.bias = bias;
  sun.shadow.normalBias = normalBias;
  const fill = new AmbientLight();
  root.add(sun, sun.target, fill);
  const fog = new Fog(WORLD.moods.dawn.colours.haze);

  return {
    root,
    fog,
    frame(mood) {
      sun.color.copy(mood.colours.sun);
      sun.intensity = mood.levels.sun;
      fill.color.copy(mood.colours.fill);
      fill.intensity = mood.levels.fill;
      fog.color.copy(mood.colours.haze);
    },
    dispose() {
      sun.shadow.dispose();
      sun.dispose();
      fill.dispose();
    },
  };
}
