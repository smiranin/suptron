import type { AccountUsage, MissionEvent } from '@suptron/runtime/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EventSourceLiveEvents,
  RECONNECT_MS,
  STALE_AFTER_MS,
} from '../../src/features/missions/live/EventSourceLiveEvents';
import type {
  LiveHandlers,
  LiveStatus,
  SubscribeOptions,
} from '../../src/features/missions/live/LiveEvents';

/** A stand-in for the browser's `EventSource`: the test opens it, fails it and sends events. */
class FakeSource {
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  constructor(readonly url: string) {}

  addEventListener(name: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.(new Event('open'));
  }

  error(): void {
    this.onerror?.(new Event('error'));
  }

  message(event: MissionEvent): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(event) }));
  }

  /** Sends a named message; `data` is its payload, as the server would write it. */
  named(name: string, data = ''): void {
    const event = new MessageEvent(name, { data });
    for (const listener of this.listeners.get(name) ?? []) listener(event);
  }
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

function textEvent(seq: number): MissionEvent {
  return {
    type: 'agent.text',
    missionId: 'm',
    seq,
    slot: 'a',
    payload: { type: 'text', text: `t${seq}` },
  };
}

describe('EventSourceLiveEvents', () => {
  let sources: FakeSource[];
  let statuses: LiveStatus[];
  let events: MissionEvent[];
  let resyncs: number;
  let live: EventSourceLiveEvents;
  const handlers: LiveHandlers = {
    onEvent: (event) => events.push(event),
    onResync: () => resyncs++,
    onStatus: (status) => statuses.push(status),
  };
  let unsubscribes: (() => void)[];
  const latest = () => sources.at(-1)!;
  /** Subscribes with the recording handlers; every subscription ends after the test. */
  const subscribe = (options: SubscribeOptions) => {
    const unsubscribe = live.subscribe(options, handlers);
    unsubscribes.push(unsubscribe);
    return unsubscribe;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sources = [];
    statuses = [];
    events = [];
    resyncs = 0;
    unsubscribes = [];
    live = new EventSourceLiveEvents({
      createSource: (url) => {
        const source = new FakeSource(url);
        sources.push(source);
        return source as unknown as EventSource;
      },
    });
  });
  afterEach(() => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('reports connecting, then open, and hands on events', () => {
    subscribe({});
    expect(statuses).toEqual(['connecting']);
    expect(latest().url).toBe('/api/events');
    latest().open();
    latest().message(textEvent(1));
    expect(statuses).toEqual(['connecting', 'open']);
    expect(events.map((e) => e.seq)).toEqual([1]);
  });

  it('hands the named account-usage message to a list subscription only', () => {
    const usage: AccountUsage = {
      kind: 'windows',
      current: { percent: 30.1, resetsAt: '2026-12-10T22:10:00.000Z' },
      weekly: { percent: 13.3, resetsAt: null },
      precision: 'fine',
      readAt: '2026-12-10T19:51:18.945Z',
    };
    const readings: AccountUsage[] = [];
    unsubscribes.push(
      live.subscribe({}, { ...handlers, onAccountUsage: (reading) => readings.push(reading) }),
    );
    latest().open();
    latest().named('account-usage', JSON.stringify(usage));
    expect(readings).toEqual([usage]);
    // A payload that is no JSON is dropped without ending the stream.
    latest().named('account-usage', 'not json');
    expect(readings).toHaveLength(1);
    expect(latest().closed).toBe(false);

    unsubscribes.push(
      live.subscribe(
        { missionId: 'm' },
        { ...handlers, onAccountUsage: (reading) => readings.push(reading) },
      ),
    );
    latest().open();
    latest().named('account-usage', JSON.stringify(usage));
    expect(readings).toHaveLength(1);
  });

  it('closes a failed stream itself and makes the next attempt after RECONNECT_MS', () => {
    subscribe({});
    latest().open();
    latest().error();
    expect(statuses).toEqual(['connecting', 'open', 'closed']);
    expect(sources[0]!.closed).toBe(true);
    vi.advanceTimersByTime(RECONNECT_MS - 1);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(2);
    // A failed retry keeps the status closed and tries again.
    latest().error();
    vi.advanceTimersByTime(RECONNECT_MS);
    expect(sources).toHaveLength(3);
    expect(statuses).toEqual(['connecting', 'open', 'closed']);
    latest().open();
    expect(statuses).toEqual(['connecting', 'open', 'closed', 'open']);
    expect(sources.filter((s) => !s.closed)).toHaveLength(1);
  });

  it('keeps a stream with pings alive and gives up a silent one', () => {
    subscribe({});
    latest().open();
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(STALE_AFTER_MS - 1000);
      latest().named('ping');
    }
    expect(sources).toHaveLength(1);
    expect(statuses).toEqual(['connecting', 'open']);
    vi.advanceTimersByTime(STALE_AFTER_MS);
    expect(statuses).toEqual(['connecting', 'open', 'closed']);
    expect(sources[0]!.closed).toBe(true);
    vi.advanceTimersByTime(RECONNECT_MS);
    expect(sources).toHaveLength(2);
  });

  it('gives up an attempt that never opens', () => {
    subscribe({});
    vi.advanceTimersByTime(STALE_AFTER_MS);
    expect(statuses).toEqual(['connecting', 'closed']);
    expect(sources[0]!.closed).toBe(true);
    vi.advanceTimersByTime(RECONNECT_MS);
    expect(sources).toHaveLength(2);
  });

  it('reopens at once when the page becomes visible, also while it waits for a retry', () => {
    subscribe({});
    latest().open();
    setVisibility('hidden');
    expect(sources).toHaveLength(1);
    setVisibility('visible');
    expect(sources).toHaveLength(2);
    expect(sources[0]!.closed).toBe(true);
    expect(statuses).toEqual(['connecting', 'open', 'connecting']);
    latest().open();
    latest().error();
    setVisibility('visible');
    expect(sources).toHaveLength(3);
    // The retry that was waiting is dropped: no fourth stream comes after RECONNECT_MS.
    vi.advanceTimersByTime(RECONNECT_MS);
    expect(sources).toHaveLength(3);
  });

  it('reopens a Mission stream after the last delivered seq', () => {
    subscribe({ missionId: 'm', after: 4 });
    expect(latest().url).toBe('/api/events?mission=m&after=4');
    latest().error();
    vi.advanceTimersByTime(RECONNECT_MS);
    expect(latest().url).toBe('/api/events?mission=m&after=4');
    latest().open();
    latest().message(textEvent(5));
    latest().message(textEvent(7));
    latest().error();
    vi.advanceTimersByTime(RECONNECT_MS);
    expect(latest().url).toBe('/api/events?mission=m&after=7');
  });

  it('hands on a resync and counts it as a sign of life', () => {
    subscribe({ missionId: 'm', after: 0 });
    latest().open();
    vi.advanceTimersByTime(STALE_AFTER_MS - 1);
    latest().named('resync');
    vi.advanceTimersByTime(STALE_AFTER_MS - 1);
    expect(resyncs).toBe(1);
    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('leaves no stream, timer or listener after unsubscribing', () => {
    const unsubscribe = subscribe({});
    latest().open();
    latest().error();
    unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
    setVisibility('visible');
    vi.advanceTimersByTime(RECONNECT_MS + STALE_AFTER_MS);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.closed).toBe(true);

    const second = subscribe({});
    second();
    expect(sources[1]!.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
