import type { SideSlotRecord, SlotRecord } from './mission.js';

/** A Share is kept in tenths of a percent, so the whole is this many units. */
const SHARE_UNITS = 1000;

/**
 * The Share of every Slot, Side Slot and of the Core, in percent with one decimal, by name.
 * Weighed by the recorded price; the values add up to exactly 100. Empty when nothing has a price.
 */
export function missionShares(
  slots: readonly Pick<SlotRecord, 'name' | 'cost'>[],
  sideSlots: readonly Pick<SideSlotRecord, 'name' | 'cost'>[],
): Record<string, number> {
  const records = [...slots, ...sideSlots];
  const total = records.reduce((sum, record) => sum + record.cost.usd, 0);
  if (!(total > 0)) return {};
  const parts = records.map((record, index) => {
    const exact = (record.cost.usd / total) * SHARE_UNITS;
    const units = Math.floor(exact);
    return { name: record.name, index, units, remainder: exact - units };
  });
  // Largest remainder: the units lost by rounding down go to those that lost the most.
  let left = SHARE_UNITS - parts.reduce((sum, part) => sum + part.units, 0);
  const byRemainder = [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const part of byRemainder) {
    if (left <= 0) break;
    part.units += 1;
    left -= 1;
  }
  return Object.fromEntries(parts.map((part) => [part.name, part.units / 10]));
}
