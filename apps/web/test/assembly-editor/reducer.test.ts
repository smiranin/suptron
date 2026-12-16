import { describe, expect, it } from 'vitest';
import { reduce, type Command } from '../../src/features/assembly-editor/model/reducer';
import {
  cardSummary,
  effectiveSlot,
  unitIndex,
} from '../../src/features/assembly-editor/model/selectors';
import { validate } from '../../src/features/assembly-editor/model/validate';
import { primaryAssembly, primaryUnits } from '../fixtures/primary';

const run = (...cmds: Command[]) => cmds.reduce((doc, cmd) => reduce(doc, cmd), primaryAssembly());
const names = (doc: ReturnType<typeof primaryAssembly>) => doc.slots.map((s) => s.name);

describe('reduce', () => {
  it('addSlot names the Slot after its Unit with a numeric suffix when taken', () => {
    const doc = run(
      { type: 'addSlot', unit: 'tester', index: 1 },
      { type: 'addSlot', unit: 'tester', index: 1 },
    );
    expect(names(doc)).toEqual([
      'analyst',
      'tester-3',
      'tester-2',
      'implementer',
      'reviewer',
      'tester',
      'publisher',
      'pr-reviewer',
    ]);
    const appended = run({ type: 'addSlot', unit: 'analyst', index: 99 });
    expect(names(appended).at(-1)).toBe('analyst-2');
    expect(appended.slots.at(-1)?.exitPoint).toBe(true);
    expect(appended.slots.at(-2)?.exitPoint).toBe(true);
  });

  it('moveSlot reorders and turns the new last Slot into an Exit Point while the old one keeps its flag (FR-40)', () => {
    const doc = run({ type: 'moveSlot', name: 'pr-reviewer', toIndex: 0 });
    expect(names(doc)).toEqual([
      'pr-reviewer',
      'analyst',
      'implementer',
      'reviewer',
      'tester',
      'publisher',
    ]);
    expect(doc.slots[0]?.exitPoint).toBe(true);
    expect(doc.slots.at(-1)).toMatchObject({ name: 'publisher', exitPoint: true });
    expect(validate(doc, primaryUnits(), null).errors.map((e) => e.code)).toContain(
      'exit_condition_required',
    );
    expect(reduce(primaryAssembly(), { type: 'moveSlot', name: 'nope', toIndex: 1 })).toEqual(
      primaryAssembly(),
    );
  });

  it('removeSlot strips Loop targets and slotOutputs that point at it (FR-28)', () => {
    const doc = run({ type: 'removeSlot', name: 'implementer' });
    expect(names(doc)).toEqual(['analyst', 'reviewer', 'tester', 'publisher', 'pr-reviewer']);
    expect(doc.slots.every((s) => s.loop === undefined)).toBe(true);
    const noAnalyst = run({ type: 'removeSlot', name: 'analyst' });
    expect(noAnalyst.slots.find((s) => s.name === 'implementer')?.context).toBeUndefined();
    const last = run({ type: 'removeSlot', name: 'pr-reviewer' });
    expect(last.slots.at(-1)).toMatchObject({ name: 'publisher', exitPoint: true });
  });

  it('renameSlot rewrites every reference', () => {
    const doc = run({ type: 'renameSlot', name: 'implementer', newName: 'builder' });
    expect(names(doc)[1]).toBe('builder');
    expect(doc.slots.filter((s) => s.loop?.target === 'builder')).toHaveLength(3);
    const withOutput = run({ type: 'renameSlot', name: 'analyst', newName: 'planner' });
    expect(withOutput.slots[1]?.context?.slotOutputs).toEqual(['planner']);
    expect(run({ type: 'renameSlot', name: 'analyst', newName: 'tester' })).toEqual(
      primaryAssembly(),
    );
  });

  it('patchSlot removes a field when the patch value is undefined', () => {
    const doc = run(
      { type: 'patchSlot', name: 'reviewer', patch: { model: 'opus' } },
      { type: 'patchSlot', name: 'reviewer', patch: { model: undefined } },
    );
    expect('model' in doc.slots[2]!).toBe(false);
  });

  it('setLoop states a limit only when one is given and null removes the Loop', () => {
    const doc = run({ type: 'setLoop', name: 'publisher', loop: { target: 'implementer' } });
    expect(doc.slots[4]?.loop).toEqual({ target: 'implementer' });
    const limited = run({
      type: 'setLoop',
      name: 'publisher',
      loop: { target: 'implementer', limit: 5 },
    });
    expect(limited.slots[4]?.loop).toEqual({ target: 'implementer', limit: 5 });
    const removed = reduce(doc, { type: 'setLoop', name: 'publisher', loop: null });
    expect(removed.slots[4]?.loop).toBeUndefined();
  });

  it('setLoop keeps a non-empty Accept Condition and drops an empty one', () => {
    const accept = [{ kind: 'llm_judgment' as const, criterion: 'Nothing blocking remains.' }];
    const doc = run({
      type: 'setLoop',
      name: 'publisher',
      loop: { target: 'implementer', limit: 2, acceptCondition: accept },
    });
    expect(doc.slots[4]?.loop).toEqual({
      target: 'implementer',
      limit: 2,
      acceptCondition: accept,
    });
    const cleared = reduce(doc, {
      type: 'setLoop',
      name: 'publisher',
      loop: { target: 'implementer', limit: 2, acceptCondition: [] },
    });
    expect(cleared.slots[4]?.loop).toEqual({ target: 'implementer', limit: 2 });
  });

  it('setTitle sets the title and drops an empty one', () => {
    expect(run({ type: 'setTitle', title: 'Feature to PR' }).title).toBe('Feature to PR');
    expect(run({ type: 'setTitle', title: '' })).not.toHaveProperty('title');
  });

  it('adds, patches, moves and removes Sub-pilots of a Slot, dropping an empty list', () => {
    const doc = run(
      { type: 'addAttached', slot: 'tester', list: 'subPilots', unit: 'reviewer' },
      { type: 'addAttached', slot: 'tester', list: 'subPilots', unit: 'analyst' },
      {
        type: 'patchAttached',
        slot: 'tester',
        list: 'subPilots',
        index: 0,
        patch: { required: true, model: 'opus' },
      },
      { type: 'moveAttached', slot: 'tester', list: 'subPilots', index: 1, toIndex: 0 },
      {
        type: 'patchAttached',
        slot: 'tester',
        list: 'subPilots',
        index: 1,
        patch: { model: undefined },
      },
    );
    const tester = doc.slots.find((s) => s.name === 'tester')!;
    expect(tester.subPilots).toEqual([{ unit: 'analyst' }, { unit: 'reviewer', required: true }]);
    const emptied = [0, 0].reduce(
      (d, index) => reduce(d, { type: 'removeAttached', slot: 'tester', list: 'subPilots', index }),
      doc,
    );
    expect(emptied.slots.find((s) => s.name === 'tester')).not.toHaveProperty('subPilots');
  });

  it('names a Side Slot after its Unit, or uniquely when a Slot or Side Slot has that name', () => {
    const doc = run(
      { type: 'addAttached', slot: 'publisher', list: 'sideSlots', unit: 'tester' },
      { type: 'addAttached', slot: 'publisher', list: 'sideSlots', unit: 'tester' },
      { type: 'addSlot', unit: 'tester', index: 0 },
    );
    const publisher = doc.slots.find((s) => s.name === 'publisher')!;
    expect(publisher.sideSlots).toEqual([
      { name: 'tester-2', unit: 'tester' },
      { name: 'tester-3', unit: 'tester' },
    ]);
    expect(doc.slots[0]!.name).toBe('tester-4');
  });

  it('renameSlot and removeSlot also rewrite what Side Slots read', () => {
    const doc = run(
      { type: 'addAttached', slot: 'publisher', list: 'sideSlots', unit: 'docs' },
      {
        type: 'patchAttached',
        slot: 'publisher',
        list: 'sideSlots',
        index: 0,
        patch: { context: { slotOutputs: ['analyst', 'publisher'] } },
      },
      { type: 'renameSlot', name: 'analyst', newName: 'planner' },
    );
    const side = () => doc.slots.find((s) => s.name === 'publisher')!.sideSlots![0]!;
    expect(side().context).toEqual({ slotOutputs: ['planner', 'publisher'] });
    const removed = reduce(doc, { type: 'removeSlot', name: 'planner' });
    expect(removed.slots.find((s) => s.name === 'publisher')!.sideSlots![0]!.context).toEqual({
      slotOutputs: ['publisher'],
    });
    // a Slot may not take a Side Slot's name
    expect(reduce(doc, { type: 'renameSlot', name: 'tester', newName: 'docs' })).toBe(doc);
  });

  it('renameSlot and removeSlot also rewrite the Slots that Slot Questions name', () => {
    const doc = run(
      { type: 'addAttached', slot: 'publisher', list: 'sideSlots', unit: 'docs' },
      {
        type: 'patchAttached',
        slot: 'publisher',
        list: 'sideSlots',
        index: 0,
        patch: {
          slotQuestions: [
            { slot: 'analyst', text: 'What did you find out?' },
            { slot: 'publisher', text: 'Anything left?' },
          ],
        },
      },
      { type: 'renameSlot', name: 'analyst', newName: 'planner' },
    );
    const side = (d: typeof doc) => d.slots.find((s) => s.name === 'publisher')!.sideSlots![0]!;
    expect(side(doc).slotQuestions).toEqual([
      { slot: 'planner', text: 'What did you find out?' },
      { slot: 'publisher', text: 'Anything left?' },
    ]);
    const removed = reduce(doc, { type: 'removeSlot', name: 'planner' });
    expect(side(removed).slotQuestions).toEqual([{ slot: 'publisher', text: 'Anything left?' }]);
    const allGone = reduce(reduce(doc, { type: 'removeSlot', name: 'planner' }), {
      type: 'patchAttached',
      slot: 'publisher',
      list: 'sideSlots',
      index: 0,
      patch: {
        slotQuestions: [{ slot: 'implementer', text: 'q' }],
      },
    });
    expect(side(reduce(allGone, { type: 'removeSlot', name: 'implementer' }))).not.toHaveProperty(
      'slotQuestions',
    );
  });

  it('patchCore and replaceDoc', () => {
    expect(run({ type: 'patchCore', patch: { model: 'sonnet' } }).core.model).toBe('sonnet');
    const other = { ...primaryAssembly(), name: 'other' };
    expect(run({ type: 'replaceDoc', doc: other })).toBe(other);
  });

  it('every result keeps names unique, the last Slot an Exit Point and no dangling references', () => {
    const commands: Command[] = [
      { type: 'addSlot', unit: 'reviewer', index: 2 },
      { type: 'moveSlot', name: 'analyst', toIndex: 5 },
      { type: 'removeSlot', name: 'tester' },
      { type: 'renameSlot', name: 'reviewer-2', newName: 'second-review' },
      { type: 'setLoop', name: 'second-review', loop: { target: 'implementer', limit: 2 } },
      { type: 'removeSlot', name: 'implementer' },
    ];
    let doc = primaryAssembly();
    for (const cmd of commands) {
      doc = reduce(doc, cmd);
      const slotNames = names(doc);
      expect(new Set(slotNames).size).toBe(slotNames.length);
      expect(doc.slots.at(-1)?.exitPoint).toBe(true);
      for (const slot of doc.slots) {
        if (slot.loop) expect(slotNames).toContain(slot.loop.target);
        for (const ref of slot.context?.slotOutputs ?? []) expect(slotNames).toContain(ref);
      }
    }
  });
});

describe('selectors', () => {
  const units = unitIndex(primaryUnits());

  it('resolves effective values with their source', () => {
    const doc = run({ type: 'patchSlot', name: 'reviewer', patch: { model: 'sonnet' } });
    const reviewer = effectiveSlot(doc, doc.slots[2]!, units);
    expect(reviewer.model).toEqual({ value: 'sonnet', source: 'slot', inherited: 'opus' });
    expect(reviewer.doneCondition.source).toBe('unit');
    expect(reviewer.memoryMode).toEqual({ value: 'fresh', source: 'default', inherited: 'fresh' });
    const implementer = effectiveSlot(doc, doc.slots[1]!, units);
    expect(implementer.memoryMode.source).toBe('slot');
    expect(implementer.attemptLimit).toEqual({ value: 2, source: 'default', inherited: 2 });
  });

  it('summarizes a card', () => {
    const doc = primaryAssembly();
    expect(cardSummary(doc, doc.slots[2]!, units, true)).toEqual({
      name: 'reviewer',
      unitName: 'reviewer',
      showUnit: false,
      model: 'opus',
      mayAskCommander: false,
      persistent: false,
      doneSummary: 'judgment: No blocking findings remain in the review.',
      loopBadge: '↩ implementer, max 3',
      hasErrors: true,
    });
    expect(cardSummary(doc, doc.slots[1]!, units, false)).toMatchObject({
      persistent: true,
      doneSummary: 'pnpm test',
    });
  });

  it('validate groups errors by Slot', () => {
    const doc = run({
      type: 'patchSlot',
      name: 'analyst',
      patch: { loop: { target: 'tester', limit: 3 } },
    });
    const issues = validate(doc, primaryUnits(), null);
    expect(issues.bySlot.get('analyst')?.[0]?.code).toBe('loop_target_not_earlier');
    expect(issues.errors).toHaveLength(1);
  });
});
