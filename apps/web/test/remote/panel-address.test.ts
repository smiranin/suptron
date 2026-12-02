import { describe, expect, it } from 'vitest';
import type { PanelSelection } from '../../src/features/missions/model';
import { panelOf, panelSearchSchema, searchOf } from '../../src/remote/panel-address';
import { runningDetail } from '../fixtures/missions';

/** The primary Assembly with a Sub-pilot on tester and a Side Slot on pr-reviewer. */
function assembly() {
  const doc = runningDetail().assembly;
  doc.slots[3] = { ...doc.slots[3]!, subPilots: [{ unit: 'reviewer', required: true }] };
  doc.slots[5] = { ...doc.slots[5]!, sideSlots: [{ name: 'docs', unit: 'analyst' }] };
  return doc;
}

describe('the open panel in the address', () => {
  const selections: PanelSelection[] = [
    { kind: 'mission' },
    { kind: 'slot', name: 'reviewer' },
    { kind: 'subPilot', slot: 'tester', unit: 'reviewer' },
    { kind: 'sideSlot', name: 'docs' },
  ];

  it('goes from a selection to the address and back', () => {
    for (const selection of selections) {
      expect(panelOf(searchOf(selection), assembly())).toEqual(selection);
    }
    expect(searchOf({ kind: 'slot', name: 'reviewer' })).toEqual({
      panel: 'slot',
      slot: 'reviewer',
    });
  });

  it('names no panel for an address without one or with one the Assembly does not have', () => {
    const doc = assembly();
    expect(panelOf({}, doc)).toBeNull();
    expect(panelOf({ panel: 'slot', slot: 'nobody' }, doc)).toBeNull();
    expect(panelOf({ panel: 'slot' }, doc)).toBeNull();
    expect(panelOf({ panel: 'subPilot', slot: 'tester', unit: 'nobody' }, doc)).toBeNull();
    expect(panelOf({ panel: 'subPilot', slot: 'reviewer', unit: 'reviewer' }, doc)).toBeNull();
    expect(panelOf({ panel: 'sideSlot', side: 'nothing' }, doc)).toBeNull();
  });

  it('drops what the address schema does not know', () => {
    expect(panelSearchSchema.parse({ panel: 'editor', slot: 'reviewer', extra: 1 })).toEqual({
      slot: 'reviewer',
    });
    expect(panelSearchSchema.parse({ panel: 'slot', slot: 3 })).toEqual({ panel: 'slot' });
  });
});
