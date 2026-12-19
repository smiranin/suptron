import {
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import WebGL from 'three/addons/capabilities/WebGL.js';
import { MapControls } from 'three/addons/controls/MapControls.js';
import type { PanelSelection } from '../../missions/model/types';
import {
  elementKey,
  type CorePiece,
  type ElementRef,
  type MissionPicture,
} from '../../missions/picture';
import { createAtmosphere, type Atmosphere } from '../backdrop/atmosphere';
import { createCoreObject } from '../objects/core-object';
import { createSlotObject, type SlotObject } from '../objects/slot-object';
import type { Ambience, Marks, PlacedObject, ViewObject } from '../objects/view-object';
import type { UniverseFailure } from '../types';
import { WORLD } from '../world/world';
import type { LoadedAssets } from './assets';
import { composeFrame } from './framing';
import { layoutUniverse, type UniverseLayout } from './layout';

export interface UniverseSceneOptions {
  canvas: HTMLCanvasElement;
  /** The element whose size the scene follows. */
  container: HTMLElement;
  picture: MissionPicture;
  selection: PanelSelection;
  assets: LoadedAssets;
  /** The label of an element, by `elementKey`; the scene writes its position each frame. */
  labelElement(key: string): HTMLElement | null;
  onSelect(selection: PanelSelection): void;
  /** Called when the zoom changes; 1 is "the whole Assembly in view". */
  onZoom(zoom: number): void;
  onFailure(failure: UniverseFailure): void;
}

export interface UniverseScene {
  /** A new picture or a new selection; the scene hands every view object its piece. */
  update(picture: MissionPicture, selection: PanelSelection): void;
  /** Marks an element as under the pointer from outside the canvas (a label); null clears it. */
  hover(ref: ElementRef | null): void;
  /** Back to "the whole Assembly in view". */
  fit(): void;
  dispose(): void;
}

/** The smallest change of zoom worth reporting. */
const ZOOM_EPSILON = 1e-3;
const DEGREES_TO_RADIANS = Math.PI / 180;

/** True when the browser can draw the Universe: it needs WebGL 2. */
export function canDrawUniverse(): boolean {
  return WebGL.isWebGL2Available();
}

/** True for an element the page can select: a Loop and an Exit Point are only looked at. */
function isSelectable(ref: ElementRef): ref is PanelSelection {
  return ref.kind !== 'loop' && ref.kind !== 'exitPoint';
}

/**
 * The direction from the point looked at towards the camera at `tiltDegrees` down from the
 * horizontal; the azimuth is fixed, the view never turns.
 */
function viewDirection(tiltDegrees: number): Vector3 {
  const tilt = tiltDegrees * DEGREES_TO_RADIANS;
  const azimuth = WORLD.camera.azimuth * DEGREES_TO_RADIANS;
  return new Vector3(
    Math.sin(azimuth) * Math.cos(tilt),
    Math.sin(tilt),
    Math.cos(azimuth) * Math.cos(tilt),
  );
}

/** The world around the Assembly and the view objects of the picture, built together. */
interface SceneContent {
  atmosphere: Atmosphere;
  core: ViewObject<CorePiece>;
  slots: Map<string, SlotObject>;
}

/**
 * Builds the atmosphere and one view object per element of the picture. When any of them throws,
 * the ones already built are released before the error goes on.
 */
function buildContent(
  layout: UniverseLayout,
  picture: MissionPicture,
  assets: LoadedAssets,
): SceneContent {
  const built: { dispose(): void }[] = [];
  try {
    const atmosphere = createAtmosphere(layout.flatRadius);
    built.push(atmosphere);
    const core = createCoreObject(assets);
    built.push(core);
    const slots = new Map<string, SlotObject>();
    for (const piece of picture.slots) {
      const place = layout.slots.get(piece.name);
      if (!place) continue;
      const slot = createSlotObject(piece, place, layout.loops.get(piece.name), assets);
      built.push(slot);
      slots.set(piece.name, slot);
    }
    return { atmosphere, core, slots };
  } catch (error) {
    for (const object of built) object.dispose();
    throw error;
  }
}

/**
 * Creates the Universe on `canvas`: renderer, camera, controls, the world around the Assembly,
 * one view object per element of the picture, the frame loop, the pointer and the label
 * positions. Everything it creates, listens to or observes is released by `dispose`. When the
 * world or a view object cannot be built, what was created is released and the error is thrown.
 */
export function createUniverseScene(options: UniverseSceneOptions): UniverseScene {
  const { canvas, container } = options;
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, WORLD.camera.maxPixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const layout: UniverseLayout = layoutUniverse(options.picture);
  let content: SceneContent;
  try {
    content = buildContent(layout, options.picture, options.assets);
  } catch (error) {
    renderer.dispose();
    // Gives the drawing context back to the browser at once: it allows only a few at a time.
    renderer.forceContextLoss();
    throw error;
  }
  const { atmosphere, core, slots } = content;
  const scene = new Scene();
  const camera = new PerspectiveCamera(WORLD.camera.fov, 1, WORLD.camera.near, WORLD.camera.far);
  const controls = new MapControls(camera, canvas);
  // Tilting is the controls' rotation, locked around the vertical and held between two limits.
  const azimuth = WORLD.camera.azimuth * DEGREES_TO_RADIANS;
  controls.enableRotate = true;
  controls.minAzimuthAngle = azimuth;
  controls.maxAzimuthAngle = azimuth;
  controls.minPolarAngle = (90 - WORLD.camera.tilt.max) * DEGREES_TO_RADIANS;
  controls.maxPolarAngle = (90 - WORLD.camera.tilt.min) * DEGREES_TO_RADIANS;
  controls.enableDamping = true;
  controls.dampingFactor = WORLD.camera.dampingFactor;
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;

  scene.fog = atmosphere.fog;
  scene.add(atmosphere.root);
  /** Every view object by the key of its element: what labels and the pointer are matched by. */
  const objects = new Map<string, PlacedObject>();
  const register = (object: PlacedObject) => objects.set(elementKey(object.ref), object);
  register(core);
  scene.add(core.root);
  for (const slot of slots.values()) {
    register(slot);
    for (const child of slot.children) register(child);
    scene.add(slot.root);
  }
  /** What the pointer can hit, and the element each mesh belongs to. */
  const targets = new Map<Object3D, ElementRef>();
  for (const object of objects.values()) {
    for (const target of object.targets) targets.set(target, object.ref);
  }
  const targetList = [...targets.keys()];

  let picture = options.picture;
  let selection = options.selection;
  let canvasHover: string | null = null;
  let labelHover: string | null = null;
  let fittedDistance = 1;
  let lastZoom = Number.NaN;
  let failed = false;
  let size = { width: 0, height: 0 };

  /** Hands every view object its piece of the picture with its marks; unchanged ones do nothing. */
  const handOut = () => {
    const selected = elementKey(selection);
    const hovered = labelHover ?? canvasHover;
    const marks = (key: string): Marks => ({
      selected: key === selected,
      hovered: key === hovered,
    });
    const scope: Ambience = { power: picture.power, alarm: picture.alarm };
    atmosphere.apply(scope);
    core.apply(picture.core, marks(elementKey(picture.core.ref)), scope);
    for (const piece of picture.slots) {
      const slot = slots.get(piece.name);
      if (!slot) continue;
      slot.apply(piece, marks(elementKey(piece.ref)), scope);
      for (const sub of piece.subPilots) {
        slot.subPilot(sub.unit)?.apply(sub, marks(elementKey(sub.ref)), scope);
      }
      for (const side of piece.sideSlots) {
        slot.sideSlot(side.name)?.apply(side, marks(elementKey(side.ref)), scope);
      }
      if (piece.loop) slot.loop?.apply(piece.loop, marks(elementKey(piece.loop.ref)), scope);
      if (piece.exitPoint) {
        slot.exitPoint?.apply(piece.exitPoint, marks(elementKey(piece.exitPoint.ref)), scope);
      }
    }
  };

  const fail = (failure: UniverseFailure) => {
    if (failed) return;
    failed = true;
    options.onFailure(failure);
  };

  /**
   * Back to the opening view: the opening tilt, and the nearest frame that holds the whole
   * Assembly in the lower two thirds. Sets the zoom limits and the haze around that distance.
   */
  const fit = () => {
    const { center, radius } = layout.bounds;
    const { fov, shift, tilt, frameMargin } = WORLD.camera;
    const frame = composeFrame({
      radius,
      height: WORLD.layout.frameHeight,
      fovDegrees: fov,
      aspect: camera.aspect,
      tiltDegrees: tilt.opening,
      shift,
      margin: frameMargin,
    });
    fittedDistance = frame.distance;
    const toCamera = viewDirection(tilt.opening);
    // Along the ground, away from the viewer.
    const away = new Vector3(-toCamera.x, 0, -toCamera.z).normalize();
    controls.target.copy(center).addScaledVector(away, frame.ahead);
    camera.position.copy(controls.target).addScaledVector(toCamera, fittedDistance);
    controls.minDistance = fittedDistance / WORLD.camera.maxZoom;
    controls.maxDistance = fittedDistance / WORLD.camera.minZoom;
    atmosphere.fog.near = fittedDistance * WORLD.haze.nearFactor;
    atmosphere.fog.far = fittedDistance * WORLD.haze.farFactor;
    controls.update();
  };

  /**
   * Follows the size of the container; the Commander's zoom and position stay as they are. The
   * frame is shifted up, as a lens with shift: the looked-at point sits below the middle.
   */
  const resize = (width: number, height: number) => {
    if (width === 0 || height === 0) return;
    const first = size.width === 0;
    size = { width, height };
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.setViewOffset(width, height, 0, (-WORLD.camera.shift * height) / 2, width, height);
    camera.updateProjectionMatrix();
    if (first) fit();
  };

  const panLimit = layout.flatRadius - WORLD.camera.panMargin;
  const pullBack = new Vector3();
  /** Keeps the looked-at point on the flat ground: the camera moves back with it by the same step. */
  const keepOnFlatGround = () => {
    const { target } = controls;
    const reach = Math.hypot(target.x, target.z);
    if (reach <= panLimit) return;
    const share = panLimit / reach;
    pullBack.set(target.x * share - target.x, 0, target.z * share - target.z);
    target.add(pullBack);
    camera.position.add(pullBack);
  };
  const observer = new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect;
    if (box) resize(box.width, box.height);
  });
  observer.observe(container);
  resize(container.clientWidth, container.clientHeight);

  const projected = new Vector3();
  /** Writes the screen position of every label straight onto its element; React is not involved. */
  const placeLabels = () => {
    for (const [key, object] of objects) {
      const element = options.labelElement(key);
      if (!element) continue;
      object.anchor.getWorldPosition(projected).project(camera);
      const outside = projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
      element.style.visibility = outside ? 'hidden' : 'visible';
      if (outside) continue;
      const x = ((projected.x + 1) / 2) * size.width;
      const y = ((1 - projected.y) / 2) * size.height - WORLD.labels.offsetPx;
      element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    }
  };

  const reportZoom = () => {
    const zoom = fittedDistance / camera.position.distanceTo(controls.target);
    if (Math.abs(zoom - lastZoom) < ZOOM_EPSILON) return;
    lastZoom = zoom;
    options.onZoom(zoom);
  };

  const timer = new Timer();
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    // Capped, so a tab that was hidden does not jump on its return.
    const deltaSeconds = Math.min(timer.getDelta(), WORLD.motion.maxDeltaSeconds);
    const now = Date.now();
    controls.update(deltaSeconds);
    keepOnFlatGround();
    // After the camera has its final place: the sky, the planets and the ridges follow it.
    atmosphere.frame(now, deltaSeconds, camera);
    core.frame(now, deltaSeconds);
    for (const slot of slots.values()) slot.frame(now, deltaSeconds);
    renderer.render(scene, camera);
    placeLabels();
    reportZoom();
  });

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  /** The element under a pointer event, or null. */
  const hitAt = (event: PointerEvent): ElementRef | null => {
    const box = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      -((event.clientY - box.top) / box.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(targetList, false)[0];
    return hit ? (targets.get(hit.object) ?? null) : null;
  };
  let pressedAt: { x: number; y: number } | null = null;
  const onPointerMove = (event: PointerEvent) => {
    const ref = hitAt(event);
    const key = ref ? elementKey(ref) : null;
    canvas.style.cursor = ref && isSelectable(ref) ? 'pointer' : '';
    if (key === canvasHover) return;
    canvasHover = key;
    handOut();
  };
  const onPointerLeave = () => {
    canvas.style.cursor = '';
    if (canvasHover === null) return;
    canvasHover = null;
    handOut();
  };
  const onPointerDown = (event: PointerEvent) => {
    pressedAt = { x: event.clientX, y: event.clientY };
  };
  // A press and a release without a drag in between is a click.
  const onPointerUp = (event: PointerEvent) => {
    const start = pressedAt;
    pressedAt = null;
    if (!start) return;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved > WORLD.camera.clickTolerancePx) return;
    const ref = hitAt(event);
    if (ref && isSelectable(ref)) options.onSelect(ref);
  };
  const onContextLost = () => fail('context-lost');
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('webglcontextlost', onContextLost);

  handOut();

  return {
    update(nextPicture, nextSelection) {
      picture = nextPicture;
      selection = nextSelection;
      handOut();
    },
    hover(ref) {
      const key = ref ? elementKey(ref) : null;
      if (key === labelHover) return;
      labelHover = key;
      handOut();
    },
    fit,
    dispose() {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      timer.dispose();
      for (const slot of slots.values()) slot.dispose();
      core.dispose();
      atmosphere.dispose();
      renderer.dispose();
      // Gives the drawing context back to the browser at once: it allows only a few at a time.
      renderer.forceContextLoss();
    },
  };
}
