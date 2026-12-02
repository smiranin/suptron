import { SHIP_COLOURS, type UnitShip } from '@suptron/runtime/browser';
import { describe, expect, it } from 'vitest';
import { shipFor, shipsOfSlots, type ShipSlot } from '../../src/features/universe/world/ships';

/** The ships of the Slots as `name: Model Colour`, for an easy read in a failure. */
function look(slots: readonly ShipSlot[]): Record<string, string> {
  return Object.fromEntries(
    [...shipsOfSlots(slots)].map(([name, ship]) => [name, `${ship.model} ${ship.colour}`]),
  );
}

describe('shipFor', () => {
  it('gives a Unit the same ship every time', () => {
    expect(shipFor('implementer')).toEqual(shipFor('implementer'));
    expect(shipFor('implementer')).toEqual({ model: 'Imperial', colour: 'Orange' });
  });
});

describe('shipsOfSlots', () => {
  it('keeps the model of a Unit and paints each of its Slots in a colour of its own', () => {
    expect(
      look([
        { name: 'prototype', unit: 'implementer' },
        { name: 'implementer', unit: 'implementer' },
      ]),
    ).toEqual({ prototype: 'Imperial Orange', implementer: 'Imperial Purple' });
  });

  it('lets no two Units look alike when their names give the same ship', () => {
    // `implementer` and `publisher` both hash to Imperial Orange.
    expect(shipFor('publisher')).toEqual(shipFor('implementer'));
    expect(
      look([
        { name: 'prototype', unit: 'implementer' },
        { name: 'implementer', unit: 'implementer' },
        { name: 'reviewer', unit: 'reviewer' },
        { name: 'tester', unit: 'tester' },
        { name: 'publisher', unit: 'publisher' },
      ]),
    ).toEqual({
      prototype: 'Imperial Orange',
      implementer: 'Imperial Red',
      reviewer: 'Zenith Orange',
      tester: 'Bob Red',
      publisher: 'Imperial Purple',
    });
  });

  it('starts from the ship the Unit chose', () => {
    const chosen: UnitShip = { model: 'Omen', colour: 'Green' };
    expect(
      look([
        { name: 'a', unit: 'builder', chosenShip: chosen },
        { name: 'b', unit: 'builder', chosenShip: chosen },
      ]),
    ).toEqual({ a: 'Omen Green', b: 'Omen Orange' });
  });

  it('repeats the Unit’s own colour once every colour of the model is taken', () => {
    const chosen: UnitShip = { model: 'Bob', colour: 'Blue' };
    const slots = Array.from({ length: SHIP_COLOURS.length + 1 }, (_, i) => ({
      name: `s${i}`,
      unit: 'builder',
      chosenShip: chosen,
    }));
    const colours = [...shipsOfSlots(slots).values()].map((ship) => ship.colour);
    expect([...colours.slice(0, SHIP_COLOURS.length)].sort()).toEqual([...SHIP_COLOURS].sort());
    expect(colours.at(-1)).toBe('Blue');
  });
});
