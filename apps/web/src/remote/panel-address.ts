import { sideSlotName, type AssemblyFile } from '@suptron/runtime/browser';
import { z } from 'zod';
import type { PanelSelection } from '../features/missions/model';

/**
 * The search part of a Mission's address in the Remote: which panel is open. A value the
 * schema does not know is dropped, so an odd address shows the Mission without a panel.
 */
export const panelSearchSchema = z.object({
  panel: z.enum(['mission', 'slot', 'subPilot', 'sideSlot']).optional().catch(undefined),
  slot: z.string().optional().catch(undefined),
  unit: z.string().optional().catch(undefined),
  side: z.string().optional().catch(undefined),
});

export type PanelSearch = z.infer<typeof panelSearchSchema>;

/** The selection an address names, or null: no panel, or one the Assembly does not have. */
export function panelOf(search: PanelSearch, assembly: AssemblyFile): PanelSelection | null {
  const slotOf = (name: string | undefined) =>
    name === undefined ? undefined : assembly.slots.find((s) => s.name === name);
  switch (search.panel) {
    case 'mission':
      return { kind: 'mission' };
    case 'slot': {
      const slot = slotOf(search.slot);
      return slot ? { kind: 'slot', name: slot.name } : null;
    }
    case 'subPilot': {
      const slot = slotOf(search.slot);
      const unit = search.unit;
      return slot && unit !== undefined && (slot.subPilots ?? []).some((s) => s.unit === unit)
        ? { kind: 'subPilot', slot: slot.name, unit }
        : null;
    }
    case 'sideSlot': {
      const side = search.side;
      const known = assembly.slots.some((s) =>
        (s.sideSlots ?? []).some((x) => sideSlotName(x) === side),
      );
      return side !== undefined && known ? { kind: 'sideSlot', name: side } : null;
    }
    case undefined:
      return null;
  }
}

/** The search part that opens `selection`. */
export function searchOf(selection: PanelSelection): PanelSearch {
  switch (selection.kind) {
    case 'mission':
      return { panel: 'mission' };
    case 'slot':
      return { panel: 'slot', slot: selection.name };
    case 'subPilot':
      return { panel: 'subPilot', slot: selection.slot, unit: selection.unit };
    case 'sideSlot':
      return { panel: 'sideSlot', side: selection.name };
  }
}
