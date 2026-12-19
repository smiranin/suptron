import { describe, expect, it } from 'vitest';
import type { MissionPicture, SlotPiece } from '../../src/features/missions/picture';
import { layoutUniverse } from '../../src/features/universe/scene/layout';
import { WORLD } from '../../src/features/universe/world/world';

/** The ring's radius by the rule before the ring was widened. */
function oldRingRadius(slotCount: number): number {
  return Math.max(9, 1.5 * (slotCount + 1));
}

/** A Slot with only the fields the layout reads. */
function slot(index: number, extra: Partial<SlotPiece> = {}): SlotPiece {
  const name = `slot-${index}`;
  return {
    kind: 'slot',
    ref: { kind: 'slot', name },
    name,
    unit: 'unit',
    index,
    state: 'pending',
    current: false,
    attempts: 0,
    skipped: 0,
    returnedFrom: [],
    subPilots: [],
    sideSlots: [],
    ...extra,
  };
}

/** A picture of `count` plain Slots, with `extra` on the Slot at `richIndex`. */
function picture(count: number, richIndex = -1, extra: Partial<SlotPiece> = {}): MissionPicture {
  return {
    power: 'normal',
    alarm: false,
    core: { kind: 'core', ref: { kind: 'mission' }, state: 'running', atWork: true },
    slots: Array.from({ length: count }, (_, i) => slot(i, i === richIndex ? extra : {})),
  };
}

/** A Slot's belongings that stretch the layout outwards: Sub-pilots, Side Slots, an Exit Point. */
const RICH: Partial<SlotPiece> = {
  subPilots: ['a', 'b', 'c'].map((unit) => ({
    kind: 'subPilot',
    ref: { kind: 'subPilot', slot: 'slot-2', unit },
    unit,
    status: 'idle',
  })),
  sideSlots: ['one', 'two', 'three'].map((name) => ({
    kind: 'sideSlot',
    ref: { kind: 'sideSlot', name },
    name,
    unit: 'unit',
    status: 'idle',
  })),
  exitPoint: { kind: 'exitPoint', ref: { kind: 'exitPoint', slot: 'slot-2' }, lit: false },
};

/** The distance of a point from the centre along the ground. */
function reach(point: { x: number; z: number }): number {
  return Math.hypot(point.x, point.z);
}

describe('layoutUniverse', () => {
  it('makes the ring a third wider than before at every number of Slots', () => {
    for (const count of [1, 5, 8, 20]) {
      expect(layoutUniverse(picture(count)).radius).toBeCloseTo((oldRingRadius(count) * 4) / 3);
    }
  });

  it('keeps every dock, Sub-pilot, Side Slot pad and gate inside the flat ground', () => {
    const { sizes } = WORLD;
    for (const count of [1, 5, 8, 20]) {
      const layout = layoutUniverse(picture(count, 2, RICH));
      for (const place of layout.slots.values()) {
        expect(reach(place.dock) + sizes.dock.radius).toBeLessThanOrEqual(layout.flatRadius);
        for (const sub of place.subPilots) {
          expect(reach(sub) + sizes.subPilot.span).toBeLessThanOrEqual(layout.flatRadius);
        }
        for (const pad of place.sideSlots) {
          expect(reach(pad) + sizes.sideSlotPad.radius).toBeLessThanOrEqual(layout.flatRadius);
        }
        if (place.exitPoint) {
          expect(reach(place.exitPoint) + sizes.exitGate.span / 2).toBeLessThanOrEqual(
            layout.flatRadius,
          );
        }
      }
    }
  });

  it('gives the same layout for the same picture', () => {
    const first = layoutUniverse(picture(8, 2, RICH));
    const second = layoutUniverse(picture(8, 2, RICH));
    expect(second.flatRadius).toBe(first.flatRadius);
    expect(second.bounds.radius).toBe(first.bounds.radius);
    expect([...second.slots.values()].map((place) => place.dock.toArray())).toEqual(
      [...first.slots.values()].map((place) => place.dock.toArray()),
    );
  });
});
