import type { MissionEvent, MissionSummary, MissionUsage } from '@suptron/runtime/browser';
import { describe, expect, it } from 'vitest';
import {
  applyMissionsListEvent,
  formatResetTime,
  groupMissions,
  initMissionPage,
  initialMissionsListState,
  liveRow,
  missionTitle,
  needsYouCount,
  reduceMissionPage,
  replaceMissions,
  sectionsOf,
  setAccountUsage,
  sharesOf,
  taskName,
  usageNotes,
  usageText,
  accountWindowText,
  type MissionPageState,
  type ReadyMissionState,
} from '../../src/features/missions/model';
import {
  elementKey,
  loopBadge,
  missionPicture,
  type SlotPiece,
} from '../../src/features/missions/picture';
import {
  attentionDetail,
  completedDetail,
  completedNoneDetail,
  runningDetail,
  sideQuestionDetail,
  stoppedDetail,
  waitingDetail,
} from '../fixtures/missions';

/** The piece of the named Slot in the picture of `state`. */
function slotPiece(state: ReadyMissionState, name: string): SlotPiece {
  const piece = missionPicture(state).slots.find((s) => s.name === name);
  if (!piece) throw new Error(`no Slot ${name} in the picture`);
  return piece;
}

/** The Slots whose Exit Point is lit. */
function litExits(state: ReadyMissionState): string[] {
  return missionPicture(state)
    .slots.filter((s) => s.exitPoint?.lit)
    .map((s) => s.name);
}

function ready(state: MissionPageState): ReadyMissionState {
  if (state.status !== 'ready') throw new Error(`expected ready, got ${state.status}`);
  return state;
}

/** Applies a list of events, stamping seq from `from` upward. */
type EventBody = MissionEvent extends infer E
  ? E extends { seq: number }
    ? Omit<E, 'seq' | 'missionId'>
    : never
  : never;

function play(
  state: MissionPageState,
  events: EventBody[],
  from: number,
  missionId = 'm-running',
): MissionPageState {
  let next = state;
  events.forEach((event, index) => {
    next = reduceMissionPage(next, {
      type: 'event',
      event: { ...event, missionId, seq: from + index } as MissionEvent,
      now: 1000 + index,
    });
  });
  return next;
}

describe('missions list reducer', () => {
  const started = (
    id: string,
    state: MissionSummary['state'],
    startedAt: string,
  ): MissionSummary => ({
    ...runningDetail(id).summary,
    state,
    startedAt,
  });

  it('adds, patches, removes and groups newest first', () => {
    let state = replaceMissions(initialMissionsListState, [
      started('a', 'running', '2026-10-23T09:00:00Z'),
    ]);
    state = applyMissionsListEvent(state, {
      type: 'mission.started',
      missionId: 'b',
      seq: 1,
      mission: started('b', 'running', '2026-10-23T10:00:00Z'),
    });
    state = applyMissionsListEvent(state, {
      type: 'mission.started',
      missionId: 'c',
      seq: 1,
      mission: started('c', 'completed', '2026-10-23T08:00:00Z'),
    });
    state = applyMissionsListEvent(state, {
      type: 'mission.state',
      missionId: 'a',
      seq: 2,
      state: 'waiting_for_owner',
      slot: 'analyst',
    });
    state = applyMissionsListEvent(state, {
      type: 'slot.started',
      missionId: 'b',
      seq: 2,
      slot: 'tester',
      attempt: 1,
    });
    state = applyMissionsListEvent(state, {
      type: 'cost.updated',
      missionId: 'b',
      seq: 3,
      slot: 'tester',
      cost: { usd: 1, inputTokens: 1, outputTokens: 1 },
      missionTotal: { usd: 2, inputTokens: 2, outputTokens: 2 },
    });
    expect(groupMissions(state).needsYou.map((m) => m.id)).toEqual(['a']);
    expect(groupMissions(state).running.map((m) => m.id)).toEqual(['b']);
    expect(groupMissions(state).finished.map((m) => m.id)).toEqual(['c']);
    expect(state.missions.b).toMatchObject({
      currentSlot: 'tester',
      cost: { usd: 2, estimated: true },
    });
    expect(needsYouCount(state)).toBe(1);
    state = applyMissionsListEvent(state, {
      type: 'mission.started',
      missionId: 'd',
      seq: 1,
      mission: started('d', 'needs_attention', '2026-10-23T11:00:00Z'),
    });
    expect(groupMissions(state).needsYou.map((m) => m.id)).toEqual(['d', 'a']);
    state = applyMissionsListEvent(state, {
      type: 'mission.stopped',
      missionId: 'b',
      seq: 4,
      note: 'interrupted',
    });
    expect(state.missions.b).toMatchObject({
      state: 'stopped',
      currentSlot: null,
      note: 'interrupted',
    });
    state = applyMissionsListEvent(state, {
      type: 'mission.completed',
      missionId: 'a',
      seq: 3,
      report: 'r',
      pr: { number: 1, url: 'u' },
      exitSlot: 'x',
      slots: [],
      cost: { usd: 3, inputTokens: 0, outputTokens: 0 },
    });
    expect(state.missions.a).toMatchObject({
      state: 'completed',
      pr: { number: 1 },
      cost: { usd: 3 },
    });
    state = applyMissionsListEvent(state, { type: 'mission.dismissed', missionId: 'c', seq: 9 });
    expect(state.missions.c).toBeUndefined();
    expect(
      applyMissionsListEvent(state, {
        type: 'mission.state',
        missionId: 'zz',
        seq: 1,
        state: 'running',
      }),
    ).toBe(state);
  });

  it('lists a Running Mission whose Side Slot asks under Needs you until the question ends', () => {
    let state = replaceMissions(initialMissionsListState, [
      started('a', 'running', '2026-10-23T09:00:00Z'),
    ]);
    const slotAsked: Extract<MissionEvent, { type: 'question.asked' }> = {
      type: 'question.asked',
      missionId: 'a',
      seq: 0,
      slot: 'analyst',
      questionId: 'q-1',
      questions: [],
    };
    const asked = { ...slotAsked, slot: 'docs', questionId: 'sq-1', sideSlotOf: 'analyst' };
    state = applyMissionsListEvent(state, { ...asked, seq: 2 });
    expect(state.missions.a).toMatchObject({ state: 'running', sideSlotsAsking: ['docs'] });
    expect(groupMissions(state).needsYou.map((m) => m.id)).toEqual(['a']);
    expect(groupMissions(state).running).toEqual([]);
    expect(needsYouCount(state)).toBe(1);
    state = applyMissionsListEvent(state, {
      type: 'question.answered',
      missionId: 'a',
      seq: 3,
      slot: 'docs',
      questionId: 'sq-1',
      answers: {},
      sideSlotOf: 'analyst',
    });
    expect(state.missions.a!.sideSlotsAsking).toBeUndefined();
    expect(groupMissions(state).running.map((m) => m.id)).toEqual(['a']);
    state = applyMissionsListEvent(state, { ...asked, seq: 4 });
    state = applyMissionsListEvent(state, {
      type: 'side_slot.ended',
      missionId: 'a',
      seq: 5,
      slot: 'docs',
      parent: 'analyst',
      attempt: 1,
      status: 'interrupted',
    });
    expect(state.missions.a!.sideSlotsAsking).toBeUndefined();
    expect(needsYouCount(state)).toBe(0);
    // A Slot's own question changes the list only through the Mission's state.
    const slotQuestion = applyMissionsListEvent(state, { ...slotAsked, seq: 6 });
    expect(slotQuestion).toBe(state);
  });

  it('names Tasks and Missions', () => {
    expect(taskName({ taskTitle: 'my-task', workItemId: 'ABC-1' })).toBe('my-task (ABC-1)');
    expect(missionTitle({ assemblyName: 'feature', taskTitle: 'Add login' })).toBe(
      'feature · Add login',
    );
  });
});

/** A Usage with the fixture's numbers and whatever the case changes. */
function usageOf(overrides: Partial<MissionUsage> = {}): MissionUsage {
  return {
    current: { percent: 9.6, atLeast: false },
    weekly: { percent: 4.8, atLeast: false },
    precision: 'fine',
    otherMissions: [],
    ...overrides,
  };
}

describe('Usage and Shares', () => {
  it('usage.updated sets the Usage in the list and on the page, also for a Completed Mission', () => {
    const usage = usageOf({ current: { percent: 12.5, atLeast: false } });
    for (const detail of [runningDetail(), completedDetail()]) {
      const id = detail.summary.id;
      const list = applyMissionsListEvent(
        replaceMissions(initialMissionsListState, [detail.summary]),
        {
          type: 'usage.updated',
          missionId: id,
          seq: 99,
          usage,
        },
      );
      expect(list.missions[id]!.usage).toEqual(usage);
      const page = ready(
        reduceMissionPage(initMissionPage(detail), {
          type: 'event',
          event: { type: 'usage.updated', missionId: id, seq: detail.seq + 1, usage },
        }),
      );
      expect(page.summary.usage).toEqual(usage);
      expect(page.summary.state).toBe(detail.summary.state);
    }
  });

  it('keeps the state of the account in the list state', () => {
    const account = { kind: 'no_windows', readAt: '2026-12-10T19:00:00.000Z' } as const;
    expect(setAccountUsage(initialMissionsListState, account).account).toEqual(account);
  });

  it('usageText: fine and measured', () => {
    expect(usageText(usageOf())).toBe('current +9.6% · weekly +4.8%');
  });

  it('usageText: a window that is "at least"', () => {
    expect(usageText(usageOf({ current: { percent: 9.6, atLeast: true } }))).toBe(
      'current ≥ +9.6% · weekly +4.8%',
    );
  });

  it('usageText: whole percent', () => {
    expect(usageText(usageOf({ precision: 'whole' }))).toBe('current ~+10% · weekly ~+5%');
  });

  it('usageText: whole percent and "at least"', () => {
    expect(
      usageText(usageOf({ precision: 'whole', current: { percent: 9.6, atLeast: true } })),
    ).toBe('current ≥ ~+10% · weekly ~+5%');
  });

  it('usageText: unknown and nothing measured gives the reason', () => {
    expect(
      usageText(
        usageOf({
          current: { percent: 0, atLeast: false },
          weekly: { percent: 0, atLeast: false },
          unknown: 'this account has no Usage Windows',
        }),
      ),
    ).toBe('unknown: this account has no Usage Windows');
  });

  it('usageText: unknown with something measured keeps the numbers, the reason is a note', () => {
    const usage = usageOf({ unknown: 'the reading timed out' });
    expect(usageText(usage)).toBe('current +9.6% · weekly +4.8%');
    expect(usageNotes(usage)).toContain('Latest reading failed: the reading timed out.');
  });

  it('usageText: a Mission that was never measured', () => {
    expect(usageText(undefined)).toBe('not recorded');
    expect(usageNotes(undefined)).toEqual([]);
  });

  it('usageNotes lists what applies, in order', () => {
    expect(usageNotes(usageOf())).toEqual([
      'Holds everything the account did while this Mission worked.',
    ]);
    expect(
      usageNotes(
        usageOf({
          precision: 'whole',
          weekly: { percent: 4.8, atLeast: true },
          otherMissions: ['a', 'b'],
        }),
      ),
    ).toEqual([
      'Holds everything the account did while this Mission worked.',
      '2 other Missions worked at the same time.',
      'At least: a part could not be measured.',
      'Approximate: only whole percent could be read.',
    ]);
    expect(usageNotes(usageOf({ otherMissions: ['a'] }))).toContain(
      '1 other Mission worked at the same time.',
    );
  });

  it('accountWindowText names the percent and, when the account gives one, the reset time', () => {
    const now = new Date('2026-12-10T12:00:00');
    expect(accountWindowText({ percent: 30.1, resetsAt: null }, 'fine', now)).toBe('30.1%');
    expect(accountWindowText({ percent: 31, resetsAt: null }, 'whole', now)).toBe('~31%');
    const resetsAt = '2026-12-10T22:10:00';
    expect(accountWindowText({ percent: 30.1, resetsAt }, 'fine', now)).toBe(
      `30.1% · resets ${formatResetTime(resetsAt, now)}`,
    );
  });

  it('sharesOf adds up to 100 for the running fixture, and the picture carries the Shares', () => {
    const state = ready(initMissionPage(runningDetail()));
    const shares = sharesOf(state);
    expect(shares).toMatchObject({ analyst: 11.9, implementer: 71.4, reviewer: 16.7, core: 0 });
    const sum = Object.values(shares).reduce((total, share) => total + share * 10, 0);
    expect(Math.round(sum)).toBe(1000);
    const picture = missionPicture(state);
    expect(picture.core.share).toBe(0);
    expect(picture.slots.map((s) => s.share)).toEqual([11.9, 71.4, 16.7, 0, 0, 0]);
  });

  it('a Mission without any price has pieces without a Share', () => {
    const picture = missionPicture(ready(initMissionPage(waitingDetail())));
    expect(picture.core).not.toHaveProperty('share');
    for (const slot of picture.slots) expect(slot).not.toHaveProperty('share');
  });

  it('a Mission that was never measured still has Shares', () => {
    const state = ready(initMissionPage(completedNoneDetail()));
    expect(state.summary.usage).toBeUndefined();
    expect(sharesOf(state)).toEqual({ researcher: 75, 'brief-writer': 25, core: 0 });
  });
});

describe('mission page reducer', () => {
  it('initialises from a detail and follows the current Slot', () => {
    const state = ready(initMissionPage(runningDetail()));
    expect(state.panel).toMatchObject({
      selection: { kind: 'slot', name: 'implementer' },
      follow: true,
      tab: 'main',
    });
    expect(state.current).toEqual({
      slot: 'implementer',
      attempt: 1,
      loopIteration: 1,
      loopFrom: 'reviewer',
    });
    expect(sectionsOf(state, 'implementer')).toHaveLength(2);
    expect(slotPiece(state, 'implementer')).toMatchObject({
      unit: 'implementer',
      index: 1,
      state: 'running',
      current: true,
      attempts: 2,
    });
    expect(slotPiece(state, 'analyst').state).toBe('done');
    expect(slotPiece(state, 'reviewer').state).toBe('failed');
    expect(slotPiece(state, 'tester').state).toBe('pending');
    expect(slotPiece(state, 'reviewer').loop).toEqual({
      kind: 'loop',
      ref: { kind: 'loop', slot: 'reviewer' },
      to: 'implementer',
      iterations: 1,
      limit: 3,
    });
    expect(litExits(state)).toEqual([]);
  });

  it('the picture carries the Share of the Core itself and keeps the recorded total in the summary', () => {
    const state = ready(
      play(
        initMissionPage(runningDetail()),
        [
          {
            type: 'cost.updated',
            slot: 'core',
            cost: { usd: 0.5, inputTokens: 500, outputTokens: 50 },
            missionTotal: { usd: 9, inputTokens: 9000, outputTokens: 900 },
          },
        ],
        12,
      ),
    );
    // 0.5 of 0.05 + 0.3 + 0.07 + 0.5
    expect(missionPicture(state).core.share).toBe(54.4);
    expect(state.summary.cost).toMatchObject({ usd: 9, estimated: true });
  });

  it('reviewer fails three times: the chord shows 3 of 3, then Needs Attention with the Attention tab and the reviewer failed', () => {
    let state: MissionPageState = initMissionPage(runningDetail());
    const loop = (iteration: number): EventBody[] => [
      { type: 'slot.done', slot: 'implementer', output: 'ok' },
      { type: 'slot.started', slot: 'reviewer', attempt: 1 },
      {
        type: 'check.evaluated',
        slot: 'reviewer',
        check: { kind: 'llm_judgment', criterion: 'c' },
        holds: false,
        detail: 'no',
      },
      {
        type: 'slot.started',
        slot: 'implementer',
        attempt: 1,
        loopIteration: iteration,
        loopFrom: 'reviewer',
      },
    ];
    state = play(state, [...loop(2), ...loop(3)], 12);
    let r = ready(state);
    expect(slotPiece(r, 'reviewer').loop).toMatchObject({
      iterations: 3,
      limit: 3,
      firedAt: expect.any(Number),
    });
    expect(r.panel.selection).toEqual({ kind: 'slot', name: 'implementer' });
    state = play(
      state,
      [
        { type: 'slot.done', slot: 'implementer', output: 'ok' },
        { type: 'slot.started', slot: 'reviewer', attempt: 1 },
        {
          type: 'check.evaluated',
          slot: 'reviewer',
          check: { kind: 'llm_judgment', criterion: 'c' },
          holds: false,
          detail: 'no',
        },
        {
          type: 'mission.state',
          state: 'needs_attention',
          cause: 'loop_limit',
          reason: 'Stuck.',
          slot: 'reviewer',
          failedChecks: [],
        },
      ],
      20,
    );
    r = ready(state);
    expect(r.summary.state).toBe('needs_attention');
    expect(r.attention).toMatchObject({ cause: 'loop_limit', slot: 'reviewer' });
    expect(r.panel.tab).toBe('attention');
    expect(slotPiece(r, 'reviewer')).toMatchObject({
      state: 'failed',
      marker: 'attention',
    });
    // Retry: running again, Attempt 2 with the note, the tab back to main
    state = play(
      state,
      [
        { type: 'mission.state', state: 'running' },
        { type: 'slot.started', slot: 'reviewer', attempt: 2, note: 'look again' },
      ],
      24,
    );
    r = ready(state);
    expect(r.attention).toBeUndefined();
    expect(r.panel.tab).toBe('main');
    expect(r.sections.at(-1)?.entries[0]).toMatchObject({ kind: 'note', text: 'look again' });
    expect(slotPiece(r, 'reviewer').state).toBe('running');
  });

  it('ignores events with seq <= state.seq and merges tool results into their calls', () => {
    const state = initMissionPage(runningDetail());
    expect(
      reduceMissionPage(state, {
        type: 'event',
        event: {
          type: 'agent.text',
          missionId: 'm-running',
          seq: 11,
          slot: 'implementer',
          payload: { type: 'text', text: 'late' },
        },
      }),
    ).toBe(state);
    const next = ready(
      play(
        state,
        [
          {
            type: 'agent.tool_call',
            slot: 'implementer',
            payload: { type: 'tool_call', id: 'tc', name: 'Bash', input: { command: 'pnpm test' } },
          },
          {
            type: 'agent.tool_result',
            slot: 'implementer',
            payload: { type: 'tool_result', toolCallId: 'tc', output: 'ok', isError: false },
          },
        ],
        12,
      ),
    );
    const entries = next.sections.at(-1)!.entries;
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({
      kind: 'tool_call',
      name: 'Bash',
      result: { output: 'ok', isError: false },
    });
    expect(next.seq).toBe(13);
  });

  it('files the entries of a Slot that is not the last one in its own section', () => {
    const state = initMissionPage(runningDetail());
    const earlier = state.sections.length - 1;
    const next = ready(
      play(
        state,
        [
          { type: 'slot.started', slot: 'reviewer', attempt: 1 },
          {
            type: 'agent.tool_call',
            slot: 'implementer',
            payload: {
              type: 'tool_call',
              id: 'late',
              name: 'Bash',
              input: {},
              agent: { name: 'unit-tests', callId: 'c' },
            },
          },
          { type: 'agent.text', slot: 'reviewer', payload: { type: 'text', text: 'reviewing' } },
          {
            type: 'agent.tool_result',
            slot: 'implementer',
            payload: { type: 'tool_result', toolCallId: 'late', output: 'ok', isError: false },
          },
        ],
        12,
      ),
    );
    expect(next.sections[earlier]!.execution.slot).toBe('implementer');
    expect(next.sections[earlier]!.entries.at(-1)).toMatchObject({
      toolCallId: 'late',
      agent: { name: 'unit-tests' },
      result: { output: 'ok' },
    });
    expect(next.sections.at(-1)!.entries).toMatchObject([{ kind: 'text', text: 'reviewing' }]);
  });

  it('init after a reconnect replaces sections without duplicates and keeps a pinned selection', () => {
    let state = reduceMissionPage(initMissionPage(runningDetail()), {
      type: 'selectSlot',
      name: 'analyst',
    });
    state = play(
      state,
      [{ type: 'agent.text', slot: 'implementer', payload: { type: 'text', text: 'more' } }],
      12,
    );
    const refreshed = runningDetail();
    refreshed.transcript
      .at(-1)!
      .entries.push({ id: 'm-running:12', at: 'x', kind: 'text', text: 'more' });
    refreshed.seq = 12;
    const next = ready(reduceMissionPage(state, { type: 'init', detail: refreshed }));
    expect(next.sections.at(-1)!.entries).toHaveLength(2);
    expect(next.panel).toMatchObject({
      selection: { kind: 'slot', name: 'analyst' },
      follow: false,
    });
  });

  it('a pinned selection does not move on slot.started; Back to current resumes following', () => {
    let state = reduceMissionPage(initMissionPage(runningDetail()), {
      type: 'selectSlot',
      name: 'analyst',
    });
    state = play(
      state,
      [
        { type: 'slot.done', slot: 'implementer', output: 'ok' },
        { type: 'slot.started', slot: 'tester', attempt: 1 },
      ],
      12,
    );
    expect(ready(state).panel.selection).toEqual({ kind: 'slot', name: 'analyst' });
    state = reduceMissionPage(state, { type: 'backToCurrent' });
    expect(ready(state).panel).toMatchObject({
      selection: { kind: 'slot', name: 'tester' },
      follow: true,
    });
    state = play(
      state,
      [
        { type: 'slot.done', slot: 'tester', output: 'ok' },
        { type: 'slot.started', slot: 'publisher', attempt: 1 },
      ],
      14,
    );
    expect(ready(state).panel.selection).toEqual({ kind: 'slot', name: 'publisher' });
  });

  it('a question opens the Question tab; the answer clears it and the transcript holds both', () => {
    const questions = [{ question: 'Which DB?', header: 'DB', options: [], multiSelect: false }];
    let state = play(
      initMissionPage(runningDetail()),
      [
        { type: 'question.asked', slot: 'implementer', questionId: 'q1', questions },
        { type: 'mission.state', state: 'waiting_for_owner', slot: 'implementer' },
      ],
      12,
    );
    let r = ready(state);
    expect(r.pendingQuestion).toMatchObject({ id: 'q1', slot: 'implementer' });
    expect(r.panel.tab).toBe('question');
    expect(slotPiece(r, 'implementer').marker).toBe('waiting');
    state = play(
      state,
      [
        {
          type: 'question.answered',
          slot: 'implementer',
          questionId: 'q1',
          answers: { 'Which DB?': 'Postgres' },
        },
        { type: 'mission.state', state: 'running' },
      ],
      14,
    );
    r = ready(state);
    expect(r.pendingQuestion).toBeUndefined();
    expect(r.panel.tab).toBe('main');
    expect(r.sections.at(-1)!.entries.map((e) => e.kind)).toEqual(['text', 'question', 'answer']);
    // The answer sends the Commander to the Slot that asked, following it again.
    expect(r.panel).toMatchObject({
      selection: { kind: 'slot', name: 'implementer' },
      follow: true,
    });
  });

  it('an answer selects the asking Slot even when another one was pinned', () => {
    let state: MissionPageState = initMissionPage(waitingDetail());
    state = reduceMissionPage(state, { type: 'selectSlot', name: 'analyst' });
    expect(ready(state).panel.follow).toBe(false);
    state = play(
      state,
      [
        {
          type: 'question.answered',
          slot: 'implementer',
          questionId: ready(state).pendingQuestion!.id,
          answers: { q: 'a' },
        },
      ],
      ready(state).seq + 1,
      'm-waiting',
    );
    expect(ready(state).panel).toMatchObject({
      selection: { kind: 'slot', name: 'implementer' },
      follow: true,
      tab: 'main',
    });
  });

  it('the live row follows the activity of the current Slot and any entry resets it', () => {
    const detail = runningDetail();
    let state: MissionPageState = initMissionPage(detail, undefined, 1000);
    expect(liveRow(ready(state), 5000)).toEqual({ text: 'Working… 4 s', stale: false });
    state = play(
      state,
      [
        {
          type: 'agent.activity',
          slot: 'implementer',
          payload: { type: 'activity', phase: 'thinking' },
        },
      ],
      12,
    );
    // play() stamps now = 1000 + index: the phase began at 1000.
    expect(ready(state).activity).toMatchObject({
      slot: 'implementer',
      phase: 'thinking',
      since: 1000,
    });
    expect(liveRow(ready(state), 25_000)).toEqual({ text: 'Thinking… 24 s', stale: false });
    state = play(
      state,
      [
        {
          type: 'agent.activity',
          slot: 'implementer',
          payload: { type: 'activity', phase: 'thinking' },
        },
        {
          type: 'agent.activity',
          slot: 'implementer',
          payload: { type: 'activity', phase: 'tool', detail: 'Read' },
        },
      ],
      13,
    );
    expect(ready(state).activity).toMatchObject({ phase: 'tool', detail: 'Read', since: 1001 });
    expect(liveRow(ready(state), 3001)).toEqual({ text: 'Running Read… 2 s', stale: false });
    state = play(
      state,
      [{ type: 'agent.text', slot: 'implementer', payload: { type: 'text', text: 'Read it.' } }],
      15,
    );
    expect(ready(state).activity).toBeUndefined();
    expect(ready(state).lastEventAt).toBe(1000);
    expect(ready(state).sections.at(-1)!.entries.at(-1)).toMatchObject({
      kind: 'text',
      text: 'Read it.',
    });
  });

  it('the live row warns after two minutes of silence and hides when the Mission is not running', () => {
    const state = ready(initMissionPage(runningDetail(), undefined, 1000));
    expect(liveRow(state, 1000 + 119_999)).toEqual({ text: 'Working… 119 s', stale: false });
    expect(liveRow(state, 1000 + 120_000)).toEqual({ text: 'No activity for 2 min', stale: true });
    expect(liveRow(state, 1000 + 185_000)).toEqual({ text: 'No activity for 3 min', stale: true });
    expect(liveRow(ready(initMissionPage(waitingDetail())), Date.now())).toBeNull();
    expect(liveRow(ready(initMissionPage(completedDetail())), Date.now())).toBeNull();
  });

  it('Completed selects the Mission view and lights the Exit arrow; Stopped shows the note', () => {
    const completed = ready(
      play(
        initMissionPage(runningDetail()),
        [
          {
            type: 'mission.completed',
            report: 'done',
            pr: null,
            exitSlot: 'pr-reviewer',
            slots: [],
            cost: { usd: 9, inputTokens: 1, outputTokens: 1 },
          },
        ],
        12,
      ),
    );
    expect(completed.panel).toMatchObject({ selection: { kind: 'mission' }, follow: false });
    expect(completed.result).toEqual({ report: 'done', pr: null, exitSlot: 'pr-reviewer' });
    expect(litExits(completed)).toEqual(['pr-reviewer']);
    expect(litExits(ready(initMissionPage(completedDetail())))).toEqual(['pr-reviewer']);
    const stopped = ready(
      play(
        initMissionPage(waitingDetail()),
        [{ type: 'mission.stopped', note: 'interrupted' }],
        5,
        'm-waiting',
      ),
    );
    expect(stopped.summary).toMatchObject({ state: 'stopped', note: 'interrupted' });
    expect(stopped.pendingQuestion).toBeUndefined();
    expect(ready(initMissionPage(stoppedDetail())).panel.selection).toEqual({
      kind: 'slot',
      name: 'implementer',
    });
    expect(ready(initMissionPage(attentionDetail())).panel.tab).toBe('attention');
  });

  it('Waiting for usage carries the reset time, counts as in progress and ends with it', () => {
    const resetsAt = '2026-10-23T15:00:00.000Z';
    const waiting = ready(
      play(
        initMissionPage(runningDetail()),
        [{ type: 'mission.state', state: 'waiting_for_usage', resetsAt }],
        12,
      ),
    );
    expect(waiting.summary).toMatchObject({ state: 'waiting_for_usage', usageResetsAt: resetsAt });
    // The Slot is still under way: the clock keeps it lit, the live row says nothing.
    expect(slotPiece(waiting, 'implementer')).toMatchObject({ state: 'running' });
    expect(liveRow(waiting, 2000)).toBeNull();
    const running = ready(play(waiting, [{ type: 'mission.state', state: 'running' }], 13));
    expect(running.summary.state).toBe('running');
    expect(running.summary.usageResetsAt).toBeUndefined();

    let list = replaceMissions(initialMissionsListState, [runningDetail().summary]);
    list = applyMissionsListEvent(list, {
      type: 'mission.state',
      missionId: 'm-running',
      seq: 12,
      state: 'waiting_for_usage',
      resetsAt,
    });
    expect(groupMissions(list).running.map((m) => m.usageResetsAt)).toEqual([resetsAt]);
    expect(needsYouCount(list)).toBe(0);
    list = applyMissionsListEvent(list, {
      type: 'mission.stopped',
      missionId: 'm-running',
      seq: 13,
    });
    expect(list.missions['m-running']!.usageResetsAt).toBeUndefined();
  });

  it('a Stopped Mission can be resumed; the Resume replaces the summary and the Slot runs again', () => {
    const stopped = ready(
      play(
        initMissionPage(runningDetail()),
        [{ type: 'mission.stopped', note: 'interrupted' }],
        12,
      ),
    );
    expect(stopped.resumable).toBe(true);
    const mission: MissionSummary = { ...runningDetail().summary, state: 'running' };
    const resumed = ready(
      play(
        stopped,
        [
          { type: 'mission.resumed', mission },
          { type: 'slot.started', slot: 'implementer', attempt: 3, note: 'Resumed.' },
        ],
        13,
      ),
    );
    expect(resumed.resumable).toBe(false);
    expect(resumed.summary).toMatchObject({ state: 'running', currentSlot: 'implementer' });
    expect(resumed.summary.note).toBeUndefined();
    expect(resumed.sections.at(-1)).toMatchObject({
      execution: { slot: 'implementer', attempt: 3 },
      entries: [{ kind: 'note', text: 'Resumed.' }],
    });

    let list = replaceMissions(initialMissionsListState, [stopped.summary]);
    list = applyMissionsListEvent(list, {
      type: 'mission.resumed',
      missionId: 'm-running',
      seq: 13,
      mission,
    });
    expect(groupMissions(list).running).toHaveLength(1);
    expect(groupMissions(list).finished).toHaveLength(0);
  });

  it('a round of a later Loop renews the count of the Loops inside it; a Slot passed by is counted', () => {
    const state = ready(
      play(
        initMissionPage(runningDetail()),
        [
          {
            type: 'slot.started',
            slot: 'implementer',
            attempt: 1,
            loopIteration: 1,
            loopFrom: 'tester',
          },
          { type: 'slot.skipped', slot: 'reviewer', loopFrom: 'tester' },
        ],
        12,
      ),
    );
    // The fixture's reviewer had looped once; the tester's round is new work for it.
    expect(state.slots.reviewer).toMatchObject({ loops: 0, skipped: 1 });
    expect(state.slots.tester).toMatchObject({ loops: 1 });
    expect(slotPiece(state, 'reviewer')).toMatchObject({ skipped: 1 });
    expect(slotPiece(state, 'tester')).toMatchObject({ skipped: 0 });
  });

  it('absent and connection actions', () => {
    let state: MissionPageState = { status: 'loading', connection: 'connecting' };
    state = reduceMissionPage(state, { type: 'connection', status: 'closed' });
    expect(state.connection).toBe('closed');
    state = reduceMissionPage(state, { type: 'absent' });
    expect(state.status).toBe('absent');
    const ready1 = reduceMissionPage(state, { type: 'init', detail: runningDetail() });
    expect(ready1.status).toBe('ready');
    expect(ready1.connection).toBe('closed');
  });
});

describe('mission page reducer: Side Slots that ask', () => {
  const questions = [
    {
      question: 'Go on?',
      header: 'Go',
      options: [{ label: 'Yes', description: '' }],
      multiSelect: false,
    },
  ];

  it('holds a Side Slot question beside the Mission: no Question tab, no change of selection', () => {
    let state: MissionPageState = initMissionPage(runningDetail());
    const before = ready(state).panel;
    state = play(
      state,
      [
        { type: 'side_slot.started', slot: 'docs', parent: 'analyst', attempt: 1 },
        { type: 'slot_question.asked', slot: 'docs', asked: 'analyst', text: 'What was missing?' },
        {
          type: 'slot_question.answered',
          slot: 'docs',
          asked: 'analyst',
          answer: 'The build steps.',
        },
        {
          type: 'question.asked',
          slot: 'docs',
          questionId: 'sq-1',
          questions,
          sideSlotOf: 'analyst',
        },
      ],
      12,
    );
    const asking = ready(state);
    expect(asking.pendingQuestion).toBeUndefined();
    expect(asking.panel).toEqual(before);
    expect(asking.summary).toMatchObject({ state: 'running', sideSlotsAsking: ['docs'] });
    expect(asking.sideQuestions).toEqual([{ id: 'sq-1', slot: 'docs', questions }]);
    expect(sectionsOf(asking, 'docs')[0]!.entries.map((e) => e.kind)).toEqual([
      'slot_question',
      'slot_answer',
      'question',
    ]);

    state = play(
      state,
      [
        {
          type: 'question.answered',
          slot: 'docs',
          questionId: 'sq-1',
          answers: { 'Go on?': 'Yes' },
          sideSlotOf: 'analyst',
        },
      ],
      16,
    );
    const answered = ready(state);
    expect(answered.sideQuestions).toEqual([]);
    expect(answered.summary.sideSlotsAsking).toBeUndefined();
    expect(answered.panel).toEqual(before);
    expect(sectionsOf(answered, 'docs')[0]!.entries.at(-1)).toMatchObject({ kind: 'answer' });
  });

  it("keeps a Slot's own question apart from a Side Slot's", () => {
    let state: MissionPageState = initMissionPage(waitingDetail());
    state = play(
      state,
      [
        { type: 'side_slot.started', slot: 'docs', parent: 'analyst', attempt: 1 },
        {
          type: 'question.asked',
          slot: 'docs',
          questionId: 'sq-1',
          questions,
          sideSlotOf: 'analyst',
        },
        {
          type: 'question.answered',
          slot: 'docs',
          questionId: 'sq-1',
          answers: {},
          sideSlotOf: 'analyst',
        },
      ],
      5,
      'm-waiting',
    );
    expect(ready(state).pendingQuestion?.id).toBe('q-1');
    expect(ready(state).panel.tab).toBe('question');
  });

  it('drops the question of a Side Slot whose run ends, and keeps the switch per Side Slot', () => {
    let state: MissionPageState = initMissionPage(sideQuestionDetail());
    expect(ready(state).sideQuestions).toHaveLength(1);
    state = play(
      state,
      [
        {
          type: 'side_slot.ended',
          slot: 'docs',
          parent: 'analyst',
          attempt: 1,
          status: 'interrupted',
        },
        { type: 'side_slot.switched', slot: 'docs', on: false },
        { type: 'side_slot.switched', slot: 'notes', on: false },
        { type: 'side_slot.switched', slot: 'docs', on: true },
        {
          type: 'side_slot.ended',
          slot: 'notes',
          parent: 'analyst',
          attempt: 0,
          status: 'skipped',
          note: 'Switched off by the Commander',
        },
      ],
      15,
    );
    const ended = ready(state);
    expect(ended.sideQuestions).toEqual([]);
    expect(ended.summary.sideSlotsAsking).toBeUndefined();
    expect(ended.sideSlotsOff).toEqual(['notes']);
    expect(ended.sideSlots.find((s) => s.name === 'notes')).toMatchObject({
      status: 'skipped',
      note: 'Switched off by the Commander',
    });
  });

  it('marks the piece of a Side Slot that waits for the answer', () => {
    const state = ready(initMissionPage(sideQuestionDetail()));
    expect(slotPiece(state, 'analyst').sideSlots[0]).toMatchObject({
      status: 'running',
      marker: 'waiting',
    });
    const answered = ready(
      play(
        state,
        [
          {
            type: 'question.answered',
            slot: 'docs',
            questionId: 'sq-1',
            answers: {},
            sideSlotOf: 'analyst',
          },
        ],
        15,
      ),
    );
    expect(slotPiece(answered, 'analyst').sideSlots[0]!.marker).toBeUndefined();
  });
});

describe('mission page reducer: Resolutions of the Core', () => {
  it('writes the Resolution into the running Attempt and onto the Slot record', () => {
    const resolution = {
      cause: 'attempt_limit' as const,
      decision: 'retry' as const,
      reason: 'One entry is left.',
      note: 'Drop the unsourced entry.',
      failedChecks: [],
    };
    const state = ready(
      play(
        initMissionPage(runningDetail()),
        [{ type: 'core.resolved', slot: 'implementer', resolution }],
        12,
      ),
    );
    expect(state.summary.state).toBe('running');
    expect(state.attention).toBeUndefined();
    expect(state.sections.at(-1)!.entries.at(-1)).toMatchObject({
      kind: 'note',
      text: 'The Core decided on one more Attempt: One entry is left.\n\nNote to the Pilot: Drop the unsourced entry.',
    });
    expect(state.slots.implementer?.resolutions).toEqual([resolution]);
  });
});

describe('the picture of a Mission', () => {
  /** The running fixture with a Sub-pilot on tester, a Side Slot on pr-reviewer and an Exit Point on analyst. */
  function detailWithChildren() {
    const detail = runningDetail();
    const slots = detail.assembly.slots;
    slots[0] = { ...slots[0]!, exitPoint: true };
    slots[3] = { ...slots[3]!, subPilots: [{ unit: 'reviewer', required: true }] };
    slots[5] = { ...slots[5]!, sideSlots: [{ name: 'docs', unit: 'analyst' }] };
    return detail;
  }

  it('carries the ship a Unit chose to each of its Slots', () => {
    const detail = runningDetail();
    detail.ships = { reviewer: { model: 'Omen', colour: 'Green' } };
    const state = ready(initMissionPage(detail));
    expect(slotPiece(state, 'reviewer').chosenShip).toEqual({ model: 'Omen', colour: 'Green' });
    expect(slotPiece(state, 'implementer').chosenShip).toBeUndefined();
  });

  it('names the Slots the work came back from', () => {
    expect(slotPiece(ready(initMissionPage(stoppedDetail())), 'implementer').returnedFrom).toEqual(
      [],
    );
    const running = ready(initMissionPage(runningDetail()));
    expect(slotPiece(running, 'implementer').returnedFrom).toEqual(['reviewer']);
    expect(slotPiece(running, 'reviewer').returnedFrom).toEqual([]);

    const twice = runningDetail();
    twice.slots.find((s) => s.name === 'tester')!.loops = 1;
    expect(slotPiece(ready(initMissionPage(twice)), 'implementer').returnedFrom).toEqual([
      'reviewer',
      'tester',
    ]);

    // The tester's round sets the reviewer's count back to zero: only the tester remains.
    const later = ready(
      play(
        initMissionPage(runningDetail()),
        [
          {
            type: 'slot.started',
            slot: 'implementer',
            attempt: 1,
            loopIteration: 1,
            loopFrom: 'tester',
          },
        ],
        12,
      ),
    );
    expect(slotPiece(later, 'implementer').returnedFrom).toEqual(['tester']);
  });

  it('gives a Sub-pilot idle, running and done from the calls of the Slot', () => {
    let state: MissionPageState = initMissionPage(detailWithChildren());
    const subPilot = () => slotPiece(ready(state), 'tester').subPilots[0];
    expect(subPilot()).toEqual({
      kind: 'subPilot',
      ref: { kind: 'subPilot', slot: 'tester', unit: 'reviewer' },
      unit: 'reviewer',
      status: 'idle',
    });
    const call = { slot: 'tester', attempt: 1, subPilot: 'reviewer', callId: 'c1' };
    state = play(
      state,
      [
        { type: 'slot.started', slot: 'tester', attempt: 1 },
        { type: 'agent.sub_pilot_called', ...call },
      ],
      12,
    );
    expect(subPilot()?.status).toBe('running');
    state = play(state, [{ type: 'agent.sub_pilot_returned', ...call, isError: false }], 14);
    expect(subPilot()?.status).toBe('done');
  });

  it('gives a Side Slot idle until it was started, then the status of its record', () => {
    let state: MissionPageState = initMissionPage(detailWithChildren());
    const sideSlot = () => slotPiece(ready(state), 'pr-reviewer').sideSlots[0];
    expect(sideSlot()).toEqual({
      kind: 'sideSlot',
      ref: { kind: 'sideSlot', name: 'docs' },
      name: 'docs',
      unit: 'analyst',
      status: 'idle',
    });
    state = play(state, [{ type: 'side_slot.waiting', slot: 'docs', parent: 'pr-reviewer' }], 12);
    expect(sideSlot()?.status).toBe('waiting');
    state = play(
      state,
      [{ type: 'side_slot.started', slot: 'docs', parent: 'pr-reviewer', attempt: 1 }],
      13,
    );
    expect(sideSlot()?.status).toBe('running');
  });

  it('puts an Exit Point on a flagged Slot and on the last one, and none elsewhere', () => {
    const state = ready(initMissionPage(detailWithChildren()));
    expect(
      missionPicture(state)
        .slots.filter((s) => s.exitPoint)
        .map((s) => s.name),
    ).toEqual(['analyst', 'pr-reviewer']);
    expect(slotPiece(state, 'analyst').exitPoint).toEqual({
      kind: 'exitPoint',
      ref: { kind: 'exitPoint', slot: 'analyst' },
      lit: false,
    });
    expect(slotPiece(state, 'implementer').loop).toBeUndefined();
  });

  it('lowers the power when Stopped or Waiting for usage and raises the alarm in Needs Attention', () => {
    const running = ready(initMissionPage(runningDetail()));
    expect(missionPicture(running)).toMatchObject({ power: 'normal', alarm: false });
    expect(missionPicture(running).core).not.toHaveProperty('usageResetsAt');
    expect(missionPicture(ready(initMissionPage(stoppedDetail())))).toMatchObject({
      power: 'low',
      alarm: false,
    });
    expect(missionPicture(ready(initMissionPage(attentionDetail())))).toMatchObject({
      power: 'normal',
      alarm: true,
    });
    const resetsAt = '2026-10-23T15:00:00.000Z';
    const waiting = ready(
      play(
        initMissionPage(runningDetail()),
        [{ type: 'mission.state', state: 'waiting_for_usage', resetsAt }],
        12,
      ),
    );
    expect(missionPicture(waiting)).toMatchObject({
      power: 'low',
      alarm: false,
      core: { state: 'waiting_for_usage', usageResetsAt: resetsAt },
    });
  });

  it('keeps the Slots in Assembly order and names every element by a stable key', () => {
    const state = ready(initMissionPage(runningDetail()));
    expect(missionPicture(state).slots.map((s) => s.name)).toEqual(
      state.assembly.slots.map((s) => s.name),
    );
    expect(elementKey({ kind: 'mission' })).toBe('core');
    expect(elementKey({ kind: 'slot', name: 'a' })).toBe('slot:a');
    expect(elementKey({ kind: 'subPilot', slot: 'a', unit: 'b' })).toBe('subPilot:a/b');
    expect(elementKey({ kind: 'sideSlot', name: 'd' })).toBe('sideSlot:d');
    expect(elementKey({ kind: 'loop', slot: 'a' })).toBe('loop:a');
    expect(elementKey({ kind: 'exitPoint', slot: 'a' })).toBe('exitPoint:a');
    expect(loopBadge(2, 3)).toBe('Loop 2 of 3');
    expect(loopBadge(5, 3)).toBe('Loop 3 of 3 +2');
  });
});

describe('mission page reducer: the Core at work', () => {
  const coreSign = (phase: 'thinking' | 'tool'): EventBody => ({
    type: 'agent.activity',
    slot: 'core',
    payload: { type: 'activity', phase },
  });

  it("keeps the Core's signs of life apart from the live row until the call ends", () => {
    const initial = initMissionPage(runningDetail(), undefined, 1000);
    expect(missionPicture(ready(initial)).core.atWork).toBe(false);
    let state = play(initial, [coreSign('thinking'), coreSign('thinking')], 12);
    expect(ready(state).coreActivity).toMatchObject({
      slot: 'core',
      phase: 'thinking',
      since: 1000,
    });
    expect(ready(state).activity).toBeUndefined();
    // The live row still speaks of the current Slot, not of the Core.
    expect(liveRow(ready(state), 5000)?.text).toMatch(/^Working… /);
    expect(missionPicture(ready(state)).core.atWork).toBe(true);
    state = play(state, [{ type: 'core.idle' }], 14);
    expect(ready(state).coreActivity).toBeUndefined();
    expect(missionPicture(ready(state)).core.atWork).toBe(false);
  });

  it('shows the Core at work only while the Mission runs, and forgets it when the Mission stops', () => {
    let state = play(initMissionPage(runningDetail()), [coreSign('tool')], 12);
    state = play(
      state,
      [{ type: 'mission.state', state: 'waiting_for_usage', resetsAt: '2026-10-23T15:00:00.000Z' }],
      13,
    );
    expect(ready(state).coreActivity).toBeDefined();
    expect(missionPicture(ready(state)).core.atWork).toBe(false);
    state = play(state, [{ type: 'mission.stopped', note: 'interrupted' }], 14);
    expect(ready(state).coreActivity).toBeUndefined();
  });
});
