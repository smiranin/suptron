import { SHIP_COLOURS, SHIP_MODELS, type UnitShip } from '@suptron/runtime/browser';

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** The 32-bit FNV-1a hash of a string, as an unsigned number. */
function fnv1a(text: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
}

/**
 * The ship of a Unit that chose none, picked by the Unit's name: the same Unit has the same ship
 * in the same colour in every Mission and after every reload. The model and the colour come from
 * different parts of one hash, so they do not follow each other.
 */
export function shipFor(unitName: string): UnitShip {
  const hash = fnv1a(unitName);
  const model = SHIP_MODELS[hash % SHIP_MODELS.length]!;
  const colour = SHIP_COLOURS[Math.floor(hash / SHIP_MODELS.length) % SHIP_COLOURS.length]!;
  return { model, colour };
}

/** What the Universe needs of a Slot to give it a ship. */
export interface ShipSlot {
  name: string;
  unit: string;
  /** The ship the Slot's Unit chose; without it the ship follows the Unit's name. */
  chosenShip?: UnitShip;
}

/** The key that tells two ships apart: the model and the colour together. */
function shipKey(ship: UnitShip): string {
  return `${ship.model}/${ship.colour}`;
}

/**
 * The ship of each Slot, by Slot name. A Slot flies the model of its Unit. The first Slot of each
 * Unit, in Assembly order, takes the Unit's own colour when no earlier Slot holds that ship; every
 * other Slot takes the next colour of the model, after the Unit's own, that no Slot holds yet. So
 * no two Slots look alike while a model has a colour to spare; past that, the Unit's own colour
 * repeats.
 */
export function shipsOfSlots(slots: readonly ShipSlot[]): Map<string, UnitShip> {
  const ships = new Map<string, UnitShip>();
  const taken = new Set<string>();
  const unitShip = (slot: ShipSlot) => slot.chosenShip ?? shipFor(slot.unit);

  /** Gives the Slot its Unit's ship in the first colour, from the Unit's own on, still free. */
  const place = (slot: ShipSlot) => {
    const own = unitShip(slot);
    const start = SHIP_COLOURS.indexOf(own.colour);
    const free = SHIP_COLOURS.map(
      (_, step) => SHIP_COLOURS[(start + step) % SHIP_COLOURS.length]!,
    ).find((colour) => !taken.has(shipKey({ model: own.model, colour })));
    const ship = { model: own.model, colour: free ?? own.colour };
    ships.set(slot.name, ship);
    taken.add(shipKey(ship));
  };

  // The first Slots of the Units go first, so a Unit keeps its own colour wherever it can.
  const seen = new Set<string>();
  const firsts: ShipSlot[] = [];
  const others: ShipSlot[] = [];
  for (const slot of slots) {
    (seen.has(slot.unit) ? others : firsts).push(slot);
    seen.add(slot.unit);
  }
  firsts.forEach(place);
  others.forEach(place);
  return ships;
}
