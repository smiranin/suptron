import {
  CanvasTexture,
  Color,
  Group,
  Mesh,
  MeshLambertMaterial,
  SRGBColorSpace,
  SphereGeometry,
  Vector3,
} from 'three';
import { Resources } from '../objects/resources';
import { seededRandom } from '../world/seeded-random';
import { WORLD } from '../world/world';
import type { BackdropPart } from './part';

const DEGREES_TO_RADIANS = Math.PI / 180;

type Body = (typeof WORLD.planets.bodies)[number];
type Range = { readonly min: number; readonly max: number };

/** A number between the two ends of `range`, drawn from `random`. */
function within(random: () => number, range: Range): number {
  return range.min + (range.max - range.min) * random();
}

/** A colour of the palette as CSS with an opacity, for the painter's canvas. */
function cssColour(hex: number, opacity: number): string {
  const colour = new Color(hex);
  return `rgba(${Math.round(colour.r * 255)}, ${Math.round(colour.g * 255)}, ${Math.round(colour.b * 255)}, ${opacity})`;
}

/**
 * Paints the surface of a planet on a 2D canvas, wrapped round its sphere: a base colour, bands
 * across it, soft blotches and craters with a lighter rim. The same seed paints the same planet.
 */
function paintSurface(body: Body, seed: number): HTMLCanvasElement {
  const { width, height } = WORLD.planets.texture;
  const paint = WORLD.planets.paint;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A planet cannot be painted: this browser gives no 2D canvas');
  const random = seededRandom(seed);
  context.fillStyle = cssColour(body.colours.base, 1);
  context.fillRect(0, 0, width, height);
  for (let i = 0; i < body.bands; i++) {
    const bandHeight = within(random, paint.bandHeight) * height;
    context.fillStyle = cssColour(body.colours.band, within(random, paint.bandOpacity));
    context.fillRect(0, random() * height - bandHeight / 2, width, bandHeight);
  }
  // A blotch or a crater near the left or right edge is painted again across it, so the seam
  // where the canvas meets itself round the sphere does not show.
  const wrapped = (x: number, reach: number, draw: (at: number) => void) => {
    draw(x);
    if (x - reach < 0) draw(x + width);
    if (x + reach > width) draw(x - width);
  };
  for (let i = 0; i < body.blotches; i++) {
    const radius = within(random, paint.blotchRadius) * height;
    const x = random() * width;
    const y = random() * height;
    context.fillStyle = cssColour(body.colours.blotch, within(random, paint.blotchOpacity));
    wrapped(x, radius * paint.blotchStretch, (at) => {
      context.beginPath();
      context.ellipse(at, y, radius * paint.blotchStretch, radius, 0, 0, 2 * Math.PI);
      context.fill();
    });
  }
  for (let i = 0; i < body.craters; i++) {
    const radius = within(random, paint.craterRadius) * height;
    const x = random() * width;
    const y = random() * height;
    const opacity = within(random, paint.craterOpacity);
    wrapped(x, radius, (at) => {
      context.beginPath();
      context.arc(at, y, radius, 0, 2 * Math.PI);
      context.fillStyle = cssColour(body.colours.crater, opacity);
      context.fill();
      context.lineWidth = radius * paint.craterRim;
      context.strokeStyle = cssColour(body.colours.base, opacity);
      context.stroke();
    });
  }
  return canvas;
}

/** The direction from the camera to a planet: degrees right of straight ahead and above the horizon. */
function directionOf(body: Body): Vector3 {
  // Straight ahead is the way the camera looks along the ground, set by its azimuth.
  const azimuth = (WORLD.camera.azimuth + 180 - body.bearing) * DEGREES_TO_RADIANS;
  const elevation = body.elevation * DEGREES_TO_RADIANS;
  return new Vector3(
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation),
  );
}

/**
 * The planets: solid spheres lit by the same sun as the Assembly, their surfaces painted by code
 * from the world's seed. Their shadowed side takes the colour of the sky, so they are pale like
 * a moon in the morning. They are endlessly far away, so they follow the camera.
 */
export function createPlanets(): BackdropPart {
  const resources = new Resources();
  const root = new Group();
  const { widthSegments, heightSegments, shadeIntensity } = WORLD.planets;
  const sphere = resources.track(new SphereGeometry(1, widthSegments, heightSegments));
  const materials = WORLD.planets.bodies.map((body, index) => {
    const texture = resources.track(new CanvasTexture(paintSurface(body, WORLD.seed + index)));
    texture.colorSpace = SRGBColorSpace;
    const material = resources.track(
      new MeshLambertMaterial({ map: texture, emissiveIntensity: shadeIntensity, fog: false }),
    );
    const planet = new Mesh(sphere, material);
    planet.position.copy(directionOf(body).multiplyScalar(body.distance));
    planet.scale.setScalar(body.radius);
    planet.rotation.z = body.lean;
    root.add(planet);
    return material;
  });

  return {
    root,
    frame(mood, camera) {
      root.position.copy(camera.position);
      for (const material of materials) {
        material.color.setScalar(mood.levels.planets);
        material.emissive.copy(mood.colours.planetShade);
      }
    },
    dispose() {
      resources.dispose();
    },
  };
}
