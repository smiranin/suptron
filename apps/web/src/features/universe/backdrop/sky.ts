import {
  BackSide,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  Points,
  PointsMaterial,
  ShaderMaterial,
  SphereGeometry,
} from 'three';
import { Resources } from '../objects/resources';
import { seededRandom } from '../world/seeded-random';
import { WORLD } from '../world/world';
import type { BackdropPart } from './part';

/** The dome is drawn before everything else: it is the background. */
const DOME_RENDER_ORDER = -1;
/** Red, green, blue and opacity for each star. */
const STAR_CHANNELS = 4;

const DOME_VERTEX = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// The colour of the sky by height: haze under the horizon and just over it, then the horizon's
// colour turning into the zenith's, with the band of Needs Attention laid over the lowest sky.
const DOME_FRAGMENT = /* glsl */ `
  uniform vec3 horizonColour;
  uniform vec3 zenithColour;
  uniform vec3 hazeColour;
  uniform vec3 bandColour;
  uniform float bandStrength;
  uniform float hazeHeight;
  uniform float zenithHeight;
  uniform float zenithCurve;
  uniform float bandHeight;
  varying vec3 vDirection;
  void main() {
    float height = normalize(vDirection).y;
    float up = clamp(height, 0.0, 1.0);
    vec3 sky = mix(horizonColour, zenithColour, pow(smoothstep(0.0, zenithHeight, up), zenithCurve));
    sky = mix(sky, bandColour, bandStrength * (1.0 - smoothstep(0.0, bandHeight, up)));
    gl_FragColor = vec4(mix(hazeColour, sky, smoothstep(0.0, hazeHeight, height)), 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * The stars: seeded points over the sky above the horizon, each with an opacity that fades in
 * with its height, so that at dawn only a few show near the top.
 */
function starGeometry(resources: Resources): BufferGeometry {
  const { count, radius, lowest, fadeFrom, fadeTo } = WORLD.stars;
  const random = seededRandom(WORLD.seed);
  const positions: number[] = [];
  const colours: number[] = [];
  for (let i = 0; i < count; i++) {
    // Spread evenly over the part of the sphere above `lowest`.
    const height = lowest + (1 - lowest) * random();
    const turn = 2 * Math.PI * random();
    const across = Math.sqrt(1 - height * height);
    positions.push(
      radius * across * Math.cos(turn),
      radius * height,
      radius * across * Math.sin(turn),
    );
    const fade = Math.min(1, Math.max(0, (height - fadeFrom) / (fadeTo - fadeFrom)));
    colours.push(1, 1, 1, fade);
  }
  const geometry = resources.track(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colours, STAR_CHANNELS));
  return geometry;
}

/**
 * The sky: a dome seen from inside, painted by a small shader in the colours of the mood, and
 * the stars over it. Both are endlessly far away, so they follow the camera.
 */
export function createSky(): BackdropPart {
  const resources = new Resources();
  const root = new Group();
  const {
    radius,
    widthSegments,
    heightSegments,
    hazeHeight,
    zenithHeight,
    zenithCurve,
    bandHeight,
  } = WORLD.sky;
  const domeMaterial = resources.track(
    new ShaderMaterial({
      uniforms: {
        horizonColour: { value: new Color() },
        zenithColour: { value: new Color() },
        hazeColour: { value: new Color() },
        bandColour: { value: new Color(WORLD.palette.signal) },
        bandStrength: { value: 0 },
        hazeHeight: { value: hazeHeight },
        zenithHeight: { value: zenithHeight },
        zenithCurve: { value: zenithCurve },
        bandHeight: { value: bandHeight },
      },
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    }),
  );
  const dome = new Mesh(
    resources.track(new SphereGeometry(radius, widthSegments, heightSegments)),
    domeMaterial,
  );
  dome.renderOrder = DOME_RENDER_ORDER;
  dome.frustumCulled = false;
  const starMaterial = resources.track(
    new PointsMaterial({
      color: WORLD.stars.color,
      size: WORLD.stars.size,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      // The stars are far beyond the haze; they stay visible through it.
      fog: false,
    }),
  );
  const stars = new Points(starGeometry(resources), starMaterial);
  root.add(dome, stars);
  const uniforms = domeMaterial.uniforms;

  return {
    root,
    frame(mood, camera) {
      root.position.copy(camera.position);
      (uniforms.horizonColour!.value as Color).copy(mood.colours.skyHorizon);
      (uniforms.zenithColour!.value as Color).copy(mood.colours.skyZenith);
      (uniforms.hazeColour!.value as Color).copy(mood.colours.haze);
      uniforms.bandStrength!.value = mood.band;
      starMaterial.opacity = mood.levels.stars;
    },
    dispose() {
      resources.dispose();
    },
  };
}
