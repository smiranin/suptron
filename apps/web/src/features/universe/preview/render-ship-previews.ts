import { SHIP_COLOURS, SHIP_MODELS, type UnitShip } from '@suptron/runtime/browser';
import {
  AmbientLight,
  DirectionalLight,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { paintedMesh } from '../objects/materials';
import { Resources } from '../objects/resources';
import { loadAssets } from '../scene/assets';
import { WORLD } from '../world/world';

/** The query parameter that names where each picture is sent; the script that opens the page sets it. */
const SAVE_PARAMETER = 'save';
const DEGREES_TO_RADIANS = Math.PI / 180;

/** The name of a ship's picture: the model and the colour, as the picture files of the pack. */
function previewName(ship: UnitShip): string {
  return `${ship.model}_${ship.colour}`;
}

/** Every ship of the pack in every colour. */
function everyShip(): UnitShip[] {
  return SHIP_MODELS.flatMap((model) => SHIP_COLOURS.map((colour) => ({ model, colour })));
}

/** Sends one finished picture, or the word that all are sent, to the script that opened the page. */
async function send(address: string, body: unknown): Promise<void> {
  const response = await fetch(address, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Sending to ${address} failed: ${response.status}`);
}

/**
 * Draws every ship in every colour, alone on a clear background, in its paint and the lights of
 * the pictures, and sends each as a WebP picture to the address in the `save` parameter. A
 * failure is sent too, so the script stops instead of waiting.
 */
async function renderShipPreviews(): Promise<void> {
  const address = new URLSearchParams(location.search).get(SAVE_PARAMETER);
  if (!address) throw new Error(`The page needs the ?${SAVE_PARAMETER}= address to send to`);
  try {
    const { sizePx, from, fov, margin, quality, lightBoost, lights } = WORLD.shipPreview;
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setSize(sizePx, sizePx, false);
    renderer.setClearAlpha(0);

    const scene = new Scene();
    const { ambient, key, rim } = lights;
    const keyLight = new DirectionalLight(key.color, key.intensity * lightBoost);
    keyLight.position.set(...key.position);
    const rimLight = new DirectionalLight(rim.color, rim.intensity * lightBoost);
    rimLight.position.set(...rim.position);
    scene.add(new AmbientLight(ambient.color, ambient.intensity * lightBoost), keyLight, rimLight);

    // The ship is fitted to its span and centred, so one camera frames every ship alike.
    const camera = new PerspectiveCamera(fov, 1);
    const distance =
      (WORLD.sizes.ship.span * margin) / 2 / Math.tan((fov * DEGREES_TO_RADIANS) / 2);
    camera.position.copy(new Vector3(...from).normalize().multiplyScalar(distance));
    camera.lookAt(0, 0, 0);

    const ships = everyShip();
    const names = ships.map(previewName);
    const assets = await loadAssets(
      ships.map((ship, i) => ({ name: names[i]!, unit: names[i]!, chosenShip: ship })),
    );
    for (const name of names) {
      const resources = new Resources();
      const mesh = paintedMesh(resources, assets.ship(name));
      scene.add(mesh);
      renderer.render(scene, camera);
      await send(`${address}/picture`, { name, data: canvas.toDataURL('image/webp', quality) });
      scene.remove(mesh);
      resources.dispose();
    }
    assets.dispose();
    renderer.dispose();
    await send(`${address}/done`, { count: names.length });
  } catch (error) {
    await send(`${address}/failed`, { message: String(error) });
    throw error;
  }
}

void renderShipPreviews();
