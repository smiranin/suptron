import { LOADING_CSS } from '../loading';

/**
 * Everything about the look of the Universe: palette, the moods of dawn and night, the sun, the
 * sky, the planets, the ground, sizes, distances, durations, the camera and the labels. No other
 * file of the module writes a colour, a size, a distance or a duration as a literal. Plain data:
 * this file imports only the loading colours, which import nothing, so the labels can read it.
 *
 * Colours are 0xRRGGBB numbers for the scene and CSS strings for the labels. Distances are in
 * world units; one unit is roughly the width of a dock's ship.
 *
 * From near to far, every distance stays below `camera.far`: the ground's reach, the ridges, the
 * planets, the stars, the dome of the sky. The ground's reach is larger than the haze's far
 * distance plus how far the camera can stand from the centre, so its edge is always in the haze.
 */
export const WORLD = {
  /** The one seed of everything the world generates: the same world after every reload. */
  seed: 0x5eed,

  palette: {
    /** Matte grey surfaces: hulls, docks, pads. */
    hull: 0x59616b,
    hullDark: 0x262b32,
    dock: 0x2e333a,
    dockEdge: 0x4a525c,
    /** The body of the Core's crystal, under the light it gives off. */
    crystal: 0x1b2330,
    /** The route between docks that the Mission has not run yet. */
    route: 0x8a96a6,
    /** The tint over a model's own picture: white leaves the picture as it was painted. */
    paint: 0xffffff,
    /** The calm light of things at work: running engines, the beam, the Core's glow. */
    work: 0x9fc3e6,
    /** The light of a dock whose Slot has not run. */
    idle: 0x3a4250,
    done: 0x3fae6a,
    failed: 0xd04545,
    waiting: 0xe0b23a,
    /** Needs Attention: a call to the Commander, apart from the yellow of waiting and the red of failed. */
    signal: 0xf2711c,
    /** The mark of the Slot the Mission stands at. */
    current: 0xc8d2dc,
    /** The ring around the selected element. */
    selected: 0xe8eef4,
    loop: 0x7f9cc0,
    loopFired: 0xd8ecff,
    exit: 0x55606c,
    exitLit: 0xd8ecff,
  },

  /** Matte surfaces: rough, barely metallic. */
  surface: { roughness: 0.85, metalness: 0.15 },

  /**
   * The two moods of the world. The atmosphere mixes the one of this moment from them: dawn while
   * the Mission works, night while it is Stopped or Waiting for usage. Both have the same keys.
   */
  moods: {
    dawn: {
      colours: {
        skyHorizon: 0xf4caa2,
        skyZenith: 0x8a8fd0,
        /** The haze over the far ground and the lowest part of the dome, so the two meet without a seam. */
        haze: 0xe9c7b6,
        sand: 0xe2c4a2,
        ridge: 0x7c6478,
        sun: 0xffe0bf,
        fill: 0xc4b6d8,
        /** The shadowed side of a planet: the colour of the sky behind it. */
        planetShade: 0xb9acd2,
      },
      levels: { stars: 0.6, sun: 2.8, fill: 1.6, planets: 1 },
    },
    night: {
      colours: {
        skyHorizon: 0x34375e,
        skyZenith: 0x0f1230,
        haze: 0x2a2c4c,
        sand: 0x7a7088,
        ridge: 0x14172b,
        sun: 0x9fb0e0,
        fill: 0x5a6390,
        planetShade: 0x232846,
      },
      levels: { stars: 1, sun: 0.35, fill: 0.55, planets: 0.45 },
    },
  },

  /**
   * The sun, in degrees: around the vertical as the camera's azimuth is, and above the ground.
   * Behind the viewer's left shoulder and low, so shadows fall long, away and to the right.
   */
  sun: { azimuth: -62, elevation: 22, distanceFactor: 4 },

  /** Where the haze begins and where it hides everything, as multiples of the fitted distance. */
  haze: { nearFactor: 1, farFactor: 6 },

  /**
   * The dome of the sky. Heights are sines of the angle above the horizon: where the haze gives
   * way to the sky, how high the horizon's colour reaches into the zenith's, and how high the
   * band of Needs Attention rises.
   */
  sky: {
    radius: 4200,
    widthSegments: 48,
    heightSegments: 24,
    hazeHeight: 0.035,
    zenithHeight: 0.32,
    zenithCurve: 0.6,
    bandHeight: 0.14,
  },

  /**
   * The stars: seeded points over the upper sky. `lowest` is the sine of the lowest star's angle;
   * a star fades in from `fadeFrom` to `fadeTo` (sines too), so at dawn a few show near the top.
   */
  stars: {
    count: 900,
    radius: 3800,
    size: 1.6,
    color: 0xf3f0ff,
    lowest: 0.02,
    fadeFrom: 0.03,
    fadeTo: 0.35,
  },

  /**
   * The planets: where each hangs, seen from the camera (degrees to the right of straight ahead
   * and above the horizon), how far and how large, and what its painted surface holds.
   */
  planets: {
    widthSegments: 64,
    heightSegments: 32,
    /** How strongly the shadowed side takes the colour of the sky. */
    shadeIntensity: 0.55,
    /** The size of a painted surface in pixels: twice as wide as high, wrapped round the sphere. */
    texture: { width: 512, height: 256 },
    bodies: [
      {
        bearing: 27,
        elevation: 8,
        distance: 3300,
        radius: 520,
        /** Radians the planet is turned about the line of sight, so its bands lean. */
        lean: -0.35,
        colours: { base: 0xe8d9cf, band: 0xc9a99a, blotch: 0xb0909a, crater: 0xa88f8c },
        bands: 9,
        blotches: 14,
        craters: 10,
      },
      {
        bearing: -20,
        elevation: 6.5,
        distance: 3100,
        radius: 103,
        lean: 0.2,
        colours: { base: 0xd9dcea, band: 0xb3b5cf, blotch: 0x9c9fbf, crater: 0x8f92b0 },
        bands: 3,
        blotches: 8,
        craters: 22,
      },
      {
        bearing: -6,
        elevation: 9,
        distance: 3000,
        radius: 63,
        lean: 0.5,
        colours: { base: 0xf0dcc4, band: 0xd8b996, blotch: 0xc49e84, crater: 0xb08c78 },
        bands: 6,
        blotches: 6,
        craters: 12,
      },
    ],
    /** The painter's sizes, as shares of the texture's height. */
    paint: {
      bandHeight: { min: 0.02, max: 0.09 },
      bandOpacity: { min: 0.15, max: 0.45 },
      blotchRadius: { min: 0.03, max: 0.12 },
      blotchOpacity: { min: 0.12, max: 0.3 },
      craterRadius: { min: 0.008, max: 0.035 },
      craterOpacity: { min: 0.25, max: 0.5 },
      /** How much wider than high a blotch is. */
      blotchStretch: 2.2,
      /** The rim of a crater, as a share of its radius. */
      craterRim: 0.25,
    },
  },

  /** The ground: flat under the Assembly, dunes around it, rock ridges far away. */
  terrain: {
    /** How far the ground reaches from the centre. */
    reach: 2000,
    /** Packed sand: no shine at all. */
    surface: { roughness: 1, metalness: 0 },
    /** The ground mesh is a polar grid: points around each ring, rings of the flat area. */
    segments: 384,
    flatRings: 4,
    /** The first ring outside the flat area, and how much wider apart each next ring is. */
    firstStep: 1,
    stepGrowth: 1.04,
    /**
     * The dunes: crests of `wavelength`, and wide swells under them. `height` is how tall they
     * grow far from the flat area; near it they rise slowly from nothing.
     */
    dunes: {
      height: 30,
      wavelength: 38,
      swellWavelength: 260,
      /** The share of the crests in the height; the rest is the swells. */
      crestShare: 0.65,
    },
    /** How far below the line of the lowest tilt the dunes stay, as a share of it; below 1. */
    clearance: 0.8,
    /**
     * The ridges of rock: silhouettes around the camera, nearest first. `haze` is how much each
     * takes the haze's colour; `height` its tallest peak; `roughness` how often its outline turns.
     */
    ridges: [
      { distance: 2200, height: 70, haze: 0.4, roughness: 9 },
      { distance: 2450, height: 120, haze: 0.6, roughness: 6 },
      { distance: 2700, height: 180, haze: 0.78, roughness: 4 },
    ],
    /** The lowest share of its height an outline falls to between peaks. */
    ridgeFloor: 0.3,
    /** How far below the ground a silhouette reaches, so no gap shows under it. */
    ridgeFoot: 400,
    ridgeSegments: 720,
  },

  /** The sun's shadows: the size of their map, the room around the flat area, how soft, the bias. */
  shadows: { mapSize: 2048, margin: 14, softness: 3, bias: -0.0004, normalBias: 0.03 },

  layout: {
    /** The radius of the ring of docks, at least, and per Slot. */
    minRadius: 12,
    radiusPerSlot: 2,
    /** How high a ship hovers over its dock. */
    shipHeight: 1.8,
    /** How high a Slot's label stands over its dock. */
    slotLabelHeight: 2.6,
    /** Sub-pilots: outward from the ship, on the side the ring comes from. */
    subPilotOutward: 2.6,
    subPilotAside: 1.6,
    subPilotStep: 1.1,
    subPilotHeight: 2.2,
    /** Side Slots: on their own pads, on the side the ring runs on to. */
    sideSlotOutward: 2.4,
    sideSlotAside: 2.4,
    sideSlotStep: 1.9,
    /** The gate of an Exit Point, behind the dock. */
    exitOutward: 4.4,
    exitHeight: 1.6,
    /** How far a Loop's arc is drawn towards the Core, as a share of the radius. */
    loopInward: 0.45,
    /** Flat ground kept beyond the farthest placed thing: room for a dock, a gate, a pad. */
    flatMargin: 5,
    /** The height of the tallest thing at the rim of the Assembly (a beacon over its dock), for framing. */
    frameHeight: 3.6,
  },

  sizes: {
    /** The column the Core's crystal floats over: its width and its height. */
    coreColumn: { span: 1.1, height: 3 },
    /** The Core's crystal: half its width, how much taller than wide it is, its gap over the column. */
    crystal: { radius: 0.9, stretch: 1.5, lift: 0.5 },
    /** The rings around the crystal, each tilted by its own angle in radians. */
    coreRings: [
      { radius: 1.8, tilt: 0.35 },
      { radius: 2.3, tilt: -0.6 },
    ],
    coreRingTube: 0.035,
    /** The plinth under the Core. */
    plinth: { radius: 3.2, height: 0.3 },
    /** The dock's platform model is stretched to this height; it is flatter by itself. */
    dock: { radius: 1.7, height: 0.2 },
    /** The ring of lights around a dock's edge. */
    dockLights: { radius: 1.75, tube: 0.07 },
    /** The longest side of a ship across the ground: its length or its wingspan. */
    ship: { span: 6.4 },
    currentRing: { inner: 2.05, outer: 2.3 },
    selectedRing: { inner: 2.45, outer: 2.6 },
    coreSelectedRing: { inner: 3.7, outer: 3.9 },
    beacon: { radius: 0.28, height: 3.2 },
    /** The band on the ground from a running dock to the Core. */
    beam: { width: 0.3 },
    /** The longest side of a Sub-pilot's drone across the ground. */
    subPilot: { span: 0.7 },
    sideSlotPad: { radius: 0.75, height: 0.18 },
    sideSlotShuttle: { radius: 0.32, height: 0.9 },
    smallSelectedRing: { inner: 0.55, outer: 0.65 },
    padSelectedRing: { inner: 0.9, outer: 1.02 },
    /** The band on the ground a Loop draws from one dock back to another. */
    loop: { width: 0.22, segments: 48 },
    /** How far marks on the ground float over it, so they never flicker into it. */
    markLift: 0.03,
    /** The route on the ground from dock to dock: its width, and the room left at each dock. */
    route: { width: 0.22, gap: 0.35, segments: 32 },
    /** The frame of an Exit Point's gate: its width and its height. */
    exitGate: { span: 2.6, height: 2.7 },
  },

  /** Light levels (emissive intensities) of the parts that glow. */
  glow: {
    off: 0,
    dim: 0.25,
    on: 1.2,
    hovered: 0.35,
    /** How much of its glow a thing keeps while the Mission is Stopped or Waiting for usage. */
    lowPower: 0.6,
    /** How bright a dock's platform lights up under the pointer. */
    dockHovered: 0.6,
    /** How bright a dock's platform glows while its ship is at work. */
    dockRunning: 0.5,
    /** How much lighter a ship is while it is at work: it glows in its own paint. */
    shipRunning: 0.35,
    /** The Core's crystal at rest, at work, and calling the Commander in Needs Attention. */
    core: { idle: 0.15, atWork: 0.9, attention: 1.1 },
    exit: { rest: 0.1, lit: 1.6 },
    /** The light the Core casts on its plinth and the docks near it, at full glow. */
    coreLight: { intensity: 60, distance: 40 },
  },

  /**
   * How opaque each sign is: an unlit colour drawn over the ground, so it reads in daylight and
   * at night. Signs lift slightly towards the camera so they never flicker into the ground.
   */
  sign: {
    /** The route into a dock: before the Mission reaches it, and after. */
    route: { ahead: 0.35, reached: 0.85 },
    beam: 0.75,
    loop: { rest: 0.55, fired: 1 },
    mark: { selected: 0.95, current: 0.75, hovered: 0.45 },
    /** The rings around the crystal, as a share of the crystal's glow. */
    coreRings: 0.8,
    beacon: 1,
    polygonOffset: { factor: -1, units: -4 },
  },

  motion: {
    /** How fast a value moves towards its target, per second; higher is quicker. */
    approachRate: 3,
    /** The longest step of time one frame may take, so a tab coming back does not jump. */
    maxDeltaSeconds: 0.1,
    hover: { amplitude: 0.18, periodSeconds: 6 },
    /** The phase between two neighbouring ships, so they do not bob together. */
    hoverPhaseStep: 1.3,
    breathe: { periodSeconds: 5, depth: 0.15 },
    corePulse: { periodSeconds: 1.6, depth: 0.6 },
    beaconBlink: { periodSeconds: 1.2 },
    /** Needs Attention: the crystal, the band over the horizon and the beacon rise and fall together. */
    signalPulse: { periodSeconds: 2.4, depth: 0.55 },
    /** How long a fired Loop flashes. */
    loopFlashMs: 1500,
    subPilotSpin: 1.2,
    /** How fast the Core's crystal turns, and its rings at rest and at work, in radians a second. */
    coreSpin: { crystal: 0.25, ringsIdle: 0.15, ringsAtWork: 0.9 },
  },

  camera: {
    /** The field of view, in degrees: wide enough for a sky over the Assembly. */
    fov: 50,
    /**
     * How far the frame is shifted up, in halves of its height, like a lens with shift: the
     * looked-at point sits below the middle. Chosen together with `fov` and `tilt.opening`, so the
     * horizon lies in the upper third at opening.
     */
    shift: 0.4,
    /** Degrees the camera looks down from the horizontal: at opening, and its two limits. */
    tilt: { opening: 22, min: 8, max: 52 },
    /** Degrees around the vertical axis, from straight in front; the view never turns. */
    azimuth: -18,
    near: 0.5,
    far: 6000,
    /** How far the Commander may zoom in and out, relative to "the whole Assembly in view". */
    minZoom: 0.45,
    maxZoom: 6,
    /** Room kept free at the edges of the frame when the Assembly is fitted, in halves of the frame. */
    frameMargin: 0.04,
    /** How far inside the edge of the flat ground the looked-at point stops. */
    panMargin: 2,
    dampingFactor: 0.12,
    /** A press and release closer than this, in pixels, is a click and not a drag. */
    clickTolerancePx: 4,
    /** Sharper than this costs more than it shows. */
    maxPixelRatio: 2,
  },

  labels: {
    /** From this zoom on, labels show their details. */
    closeFromZoom: 1.7,
    /** Pixels between a label and its anchor. */
    offsetPx: 6,
    text: '#d4dae1',
    muted: '#8c96a3',
    background: 'rgba(8, 10, 14, 0.72)',
    border: 'rgba(140, 150, 163, 0.25)',
    selectedBorder: 'rgba(232, 238, 244, 0.7)',
    done: '#5cc786',
    failed: '#e36a6a',
    waiting: '#ecc45a',
    running: '#a9cbec',
  },

  /** The CSS colours of the area while the Universe loads. */
  loadingCss: LOADING_CSS,

  /** The still pictures of the ships that the Unit editor offers to choose from. */
  shipPreview: {
    /** The side of a picture, in pixels. */
    sizePx: 256,
    /** Where the camera looks from, as a direction from the ship: ahead, aside and above. */
    from: [0.9, 0.65, 1.1],
    /** The field of view of the camera, in degrees. */
    fov: 30,
    /** The lights of the pictures: their own, so the light of the world does not change them. */
    lights: {
      ambient: { color: 0x8090a8, intensity: 0.55 },
      key: { color: 0xdfe6ef, intensity: 1.6, position: [-40, 80, 50] },
      rim: { color: 0x6c87b0, intensity: 0.9, position: [50, 30, -70] },
    },
    /** How much stronger every light is here: a picture on a light page. */
    lightBoost: 2.2,
    /** How much room is left around the ship, as a share of its size. */
    margin: 1.12,
    /** The quality of the WebP picture, from 0 to 1. */
    quality: 0.9,
  },
} as const;

/** How much a label shows: only what matters from far away, or the details close up. */
export type LabelDetail = 'far' | 'close';

/** The detail a label shows at this zoom (1 is "the whole Assembly in view"). */
export function labelDetail(zoom: number): LabelDetail {
  return zoom >= WORLD.labels.closeFromZoom ? 'close' : 'far';
}
