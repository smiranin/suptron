import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
} from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { Resources } from '../objects/resources';
import { seededRandom } from '../world/seeded-random';
import { WORLD } from '../world/world';
import { groundHeight } from './ground-height';
import type { BackdropPart } from './part';

/** How far into the noise the world's seed may move the outline of a ridge. */
const NOISE_SPAN = 1000;
/** Octaves of the outline of a ridge: each twice as fine and half as tall as the one before. */
const RIDGE_OCTAVES = 3;

/**
 * The radii of the rings of the ground mesh: a few inside the flat area, then rings close
 * together at its edge and wider apart towards the reach, where the haze hides detail.
 */
function ringRadii(flatRadius: number): number[] {
  const { reach, flatRings, firstStep, stepGrowth } = WORLD.terrain;
  const radii = [0];
  for (let i = 1; i <= flatRings; i++) radii.push((flatRadius * i) / flatRings);
  let step = firstStep;
  let radius = flatRadius;
  while (radius < reach) {
    radius = Math.min(reach, radius + step);
    radii.push(radius);
    step *= stepGrowth;
  }
  return radii;
}

/** The ground as one polar grid, raised by `groundHeight`: flat under the Assembly, dunes around it. */
function groundGeometry(resources: Resources, flatRadius: number): BufferGeometry {
  const { segments } = WORLD.terrain;
  const radii = ringRadii(flatRadius);
  const positions: number[] = [0, 0, 0];
  for (const radius of radii.slice(1)) {
    for (let j = 0; j < segments; j++) {
      const turn = (2 * Math.PI * j) / segments;
      const x = radius * Math.cos(turn);
      const z = radius * Math.sin(turn);
      positions.push(x, groundHeight(x, z, flatRadius), z);
    }
  }
  // The index of point `j` of ring `i`; ring 0 is the single centre point.
  const at = (ring: number, j: number) => 1 + (ring - 1) * segments + (j % segments);
  const indices: number[] = [];
  for (let j = 0; j < segments; j++) indices.push(0, at(1, j + 1), at(1, j));
  for (let ring = 1; ring < radii.length - 1; ring++) {
    for (let j = 0; j < segments; j++) {
      const a = at(ring, j);
      const b = at(ring, j + 1);
      const c = at(ring + 1, j);
      const d = at(ring + 1, j + 1);
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = resources.track(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A ridge of rock around the camera: a band whose top edge rises and falls by seeded noise read
 * round a circle, so the outline closes on itself without a seam.
 */
function ridgeGeometry(
  resources: Resources,
  ridge: (typeof WORLD.terrain.ridges)[number],
  layer: number,
): BufferGeometry {
  const { ridgeSegments, ridgeFloor, ridgeFoot } = WORLD.terrain;
  const noise = new ImprovedNoise();
  const random = seededRandom(WORLD.seed + layer);
  const offset = random() * NOISE_SPAN;
  const positions: number[] = [];
  for (let j = 0; j <= ridgeSegments; j++) {
    const turn = (2 * Math.PI * j) / ridgeSegments;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    let outline = 0;
    let weight = 0;
    for (let octave = 0; octave < RIDGE_OCTAVES; octave++) {
      const scale = ridge.roughness * 2 ** octave;
      const share = 1 / 2 ** octave;
      outline += share * noise.noise(cos * scale + offset, sin * scale + offset, layer);
      weight += share;
    }
    // From -1..1 to the floor..1 share of the ridge's height.
    const rise = ridgeFloor + (1 - ridgeFloor) * (0.5 + (0.5 * outline) / weight);
    const x = ridge.distance * cos;
    const z = ridge.distance * sin;
    positions.push(x, ridge.height * rise, z, x, -ridgeFoot, z);
  }
  const indices: number[] = [];
  for (let j = 0; j < ridgeSegments; j++) {
    const top = 2 * j;
    indices.push(top, top + 1, top + 2, top + 1, top + 3, top + 2);
  }
  const geometry = resources.track(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * The terrain: the ground mesh, which stands in the world and receives the shadows of the
 * Assembly, and the ridges of rock far away, which follow the camera over the ground. Each ridge
 * is a flat silhouette in the ridge colour of the mood, taken towards the haze by its own share.
 */
export function createTerrain(flatRadius: number): BackdropPart {
  const resources = new Resources();
  const root = new Group();
  const groundMaterial = resources.track(new MeshStandardMaterial(WORLD.terrain.surface));
  const ground = new Mesh(groundGeometry(resources, flatRadius), groundMaterial);
  ground.receiveShadow = true;
  const ridgeGroup = new Group();
  const ridges = WORLD.terrain.ridges.map((ridge, layer) => {
    const material = resources.track(new MeshBasicMaterial({ side: DoubleSide, fog: false }));
    ridgeGroup.add(new Mesh(ridgeGeometry(resources, ridge, layer), material));
    return { material, haze: ridge.haze };
  });
  root.add(ground, ridgeGroup);
  const ridgeColour = new Color();

  return {
    root,
    frame(mood, camera) {
      groundMaterial.color.copy(mood.colours.sand);
      ridgeGroup.position.set(camera.position.x, 0, camera.position.z);
      for (const ridge of ridges) {
        ridgeColour.copy(mood.colours.ridge).lerp(mood.colours.haze, ridge.haze);
        ridge.material.color.copy(ridgeColour);
      }
    },
    dispose() {
      resources.dispose();
    },
  };
}
