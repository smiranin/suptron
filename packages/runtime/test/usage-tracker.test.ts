import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountUsage, MissionUsage } from '../src/domain/usage.js';
import type { MissionEvent } from '../src/events/mission-event.js';
import { AccountUsageReader, UsageTracker } from '../src/usage/index.js';

const windows = (current: number, weekly = 0): AccountUsage => ({
  kind: 'windows',
  current: { percent: current, resetsAt: null },
  weekly: { percent: weekly, resetsAt: null },
  precision: 'fine',
  readAt: '2026-12-10T20:00:00.000Z',
});

let seq = 0;
const working = (missionId: string, value: boolean): MissionEvent => ({
  type: 'mission.working',
  missionId,
  seq: ++seq,
  working: value,
});
const step = (missionId: string): MissionEvent => ({
  type: 'step.ended',
  missionId,
  seq: ++seq,
  kind: 'attempt',
  slot: 'a',
});
const dismissed = (missionId: string): MissionEvent => ({
  type: 'mission.dismissed',
  missionId,
  seq: ++seq,
});

/** A reader that answers the scripted readings in turn and counts how often it was asked. */
function scriptedReader(readings: AccountUsage[]) {
  const reader = {
    reads: 0,
    read: () => {
      const reading = readings[Math.min(reader.reads, readings.length - 1)]!;
      reader.reads += 1;
      return Promise.resolve(reading);
    },
  };
  return reader;
}

/** A tracker with its reported Usages, per Mission. */
function tracked(
  reader: { read: () => Promise<AccountUsage> },
  initialUsage: (id: string) => MissionUsage | undefined = () => undefined,
) {
  const reported: [string, MissionUsage][] = [];
  const tracker = new UsageTracker({
    reader,
    initialUsage,
    onUsage: (id, usage) => reported.push([id, usage]),
    settleMs: 1000,
  });
  const percents = (id: string) =>
    reported.filter(([mission]) => mission === id).map(([, usage]) => usage.current.percent);
  return { tracker, reported, percents };
}

/** Lets every reading asked for so far be applied. */
const settled = () => vi.advanceTimersByTimeAsync(0);

describe('UsageTracker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reads when work starts, after each step and when work stops, and reports the growing Usage', async () => {
    const reader = scriptedReader([windows(10), windows(11), windows(13), windows(13.5)]);
    const { tracker, percents } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(step('m1'));
    tracker.handle(step('m1'));
    tracker.handle(working('m1', false));
    await settled();
    expect(reader.reads).toBe(4);
    expect(percents('m1')).toEqual([0, 1, 3, 3.5]);
    tracker.dispose();
  });

  it('takes one settle reading after the stretch and reads nothing after it', async () => {
    const reader = scriptedReader([windows(10), windows(12), windows(12.6), windows(50)]);
    const { tracker, percents } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(working('m1', false));
    await vi.advanceTimersByTimeAsync(999);
    expect(reader.reads).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(reader.reads).toBe(3);
    expect(percents('m1').at(-1)).toBe(2.6);
    await vi.advanceTimersByTimeAsync(60_000);
    tracker.handle(step('m1'));
    await settled();
    expect(reader.reads).toBe(3);
    expect(percents('m1').at(-1)).toBe(2.6);
  });

  it('drops the settle reading when the Mission works again before its time', async () => {
    const reader = scriptedReader([windows(10), windows(12), windows(20), windows(21)]);
    const { tracker, percents } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(working('m1', false));
    await vi.advanceTimersByTimeAsync(500);
    tracker.handle(working('m1', true));
    await vi.advanceTimersByTimeAsync(5000);
    expect(reader.reads).toBe(3);
    tracker.handle(working('m1', false));
    await settled();
    // What the account did between the two stretches (12 to 20) is not the Mission's.
    expect(percents('m1').at(-1)).toBe(3);
    tracker.dispose();
  });

  it('applies the readings in the order they were asked for, whenever they resolve', async () => {
    const resolvers: ((usage: AccountUsage) => void)[] = [];
    const reader = {
      read: () => new Promise<AccountUsage>((resolve) => resolvers.push(resolve)),
    };
    const { tracker, percents } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(step('m1'));
    tracker.handle(step('m1'));
    resolvers[2]!(windows(14));
    resolvers[1]!(windows(12));
    await settled();
    expect(percents('m1')).toEqual([]);
    resolvers[0]!(windows(10));
    await settled();
    expect(percents('m1')).toEqual([0, 2, 4]);
    tracker.dispose();
  });

  it('names the Missions that work at the same time, and none for a Mission that works alone', async () => {
    const reader = scriptedReader([windows(10)]);
    const { tracker, reported } = tracked(reader);
    const latest = (id: string) => reported.filter(([mission]) => mission === id).at(-1)![1];
    tracker.handle(working('alone', true));
    tracker.handle(working('alone', false));
    await settled();
    tracker.handle(working('m1', true));
    tracker.handle(working('m2', true));
    tracker.handle(step('m1'));
    await settled();
    expect(latest('alone').otherMissions).toEqual([]);
    expect(latest('m1').otherMissions).toEqual(['m2']);
    expect(latest('m2').otherMissions).toEqual(['m1']);
    tracker.dispose();
  });

  it('never makes the one that hands it an event wait for a reading', () => {
    const reader = { reads: 0, read: () => (reader.reads++, new Promise<AccountUsage>(() => {})) };
    const { tracker, reported } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(step('m1'));
    tracker.handle(working('m1', false));
    expect(reader.reads).toBe(3);
    expect(reported).toEqual([]);
    tracker.dispose();
  });

  it('forgets a dismissed Mission with its settle reading', async () => {
    const reader = scriptedReader([windows(10), windows(12)]);
    const { tracker, reported } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(working('m1', false));
    await settled();
    const before = reported.length;
    tracker.handle(dismissed('m1'));
    await vi.advanceTimersByTimeAsync(5000);
    tracker.handle(step('m1'));
    await settled();
    expect(reader.reads).toBe(2);
    expect(reported).toHaveLength(before);
  });

  it('drops every settle reading when it is disposed', async () => {
    const reader = scriptedReader([windows(10)]);
    const { tracker } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(working('m1', false));
    tracker.handle(working('m2', true));
    tracker.handle(working('m2', false));
    await settled();
    tracker.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(reader.reads).toBe(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports nothing when a reading changed nothing', async () => {
    const reader = scriptedReader([windows(10)]);
    const { tracker, reported } = tracked(reader);
    tracker.handle(working('m1', true));
    tracker.handle(step('m1'));
    tracker.handle(step('m1'));
    await settled();
    expect(reader.reads).toBe(3);
    expect(reported).toHaveLength(1);
    tracker.dispose();
  });

  it('adds to the Usage a Mission had before, and reports only once it grows', async () => {
    const reader = scriptedReader([windows(10), windows(11)]);
    const initial: MissionUsage = {
      current: { percent: 5, atLeast: false },
      weekly: { percent: 1, atLeast: false },
      precision: 'fine',
      otherMissions: [],
    };
    const { tracker, percents } = tracked(reader, () => initial);
    tracker.handle(working('m1', true));
    await settled();
    expect(percents('m1')).toEqual([]);
    tracker.handle(step('m1'));
    await settled();
    expect(percents('m1')).toEqual([6]);
    tracker.dispose();
  });

  it('ignores a step of a Mission that does not work', async () => {
    const reader = scriptedReader([windows(10)]);
    const { tracker } = tracked(reader);
    tracker.handle(step('m1'));
    await settled();
    expect(reader.reads).toBe(0);
  });
});

describe('AccountUsageReader', () => {
  it('shares one read among callers that arrive while it is under way', async () => {
    let resolve!: (usage: AccountUsage) => void;
    let calls = 0;
    const reader = new AccountUsageReader({
      readAccountUsage: () => {
        calls += 1;
        return new Promise<AccountUsage>((r) => (resolve = r));
      },
    });
    const heard: AccountUsage[] = [];
    reader.onReading((usage) => heard.push(usage));
    expect(reader.latest).toBeUndefined();
    const first = reader.read();
    const second = reader.read();
    resolve(windows(10));
    expect(await first).toEqual(windows(10));
    expect(await second).toEqual(windows(10));
    expect(calls).toBe(1);
    expect(reader.latest).toEqual(windows(10));
    expect(heard).toEqual([windows(10)]);
    void reader.read();
    expect(calls).toBe(2);
  });

  it('answers the kind unknown when the Engine rejects, and tells its listeners', async () => {
    const reader = new AccountUsageReader(
      { readAccountUsage: () => Promise.reject(new Error('spawn failed')) },
      () => new Date('2026-12-10T20:00:00.000Z'),
    );
    const heard: AccountUsage[] = [];
    const off = reader.onReading((usage) => heard.push(usage));
    const failed = { kind: 'unknown', reason: 'spawn failed', readAt: '2026-12-10T20:00:00.000Z' };
    expect(await reader.read()).toEqual(failed);
    expect(heard).toEqual([failed]);
    off();
    await reader.read();
    expect(heard).toHaveLength(1);
  });
});
