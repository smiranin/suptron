import type { MissionEvent } from '@suptron/runtime';
import { describe, expect, it } from 'vitest';
import { EventHub } from '../src/sse.js';
import { testServer } from './helpers.js';

/** Reads an event stream as text for `ms` milliseconds. */
async function listen(url: string, ms: number): Promise<string> {
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // The abort ends the read: the text so far is the answer.
  } finally {
    clearTimeout(timer);
  }
  return text;
}

describe('EventHub', () => {
  it('replays buffered events after a seq but never a sign of life or the end of a Core call', () => {
    const hub = new EventHub();
    const text: MissionEvent = {
      type: 'agent.text',
      missionId: 'm',
      seq: 1,
      slot: 'a',
      payload: { type: 'text', text: 'hi' },
    };
    const activity: MissionEvent = {
      type: 'agent.activity',
      missionId: 'm',
      seq: 2,
      slot: 'a',
      payload: { type: 'activity', phase: 'thinking' },
    };
    const done: MissionEvent = {
      type: 'slot.done',
      missionId: 'm',
      seq: 3,
      slot: 'a',
      output: 'ok',
    };
    const coreIdle: MissionEvent = { type: 'core.idle', missionId: 'm', seq: 4 };
    hub.publish(text);
    hub.publish(activity);
    hub.publish(done);
    hub.publish(coreIdle);
    expect(hub.buffered('m', 0).events.map((e) => e.seq)).toEqual([1, 3]);
    expect(hub.buffered('m', 1)).toEqual({ events: [done], gap: false });
  });

  it('sends a reading of the account to the list stream as a named message, and to no Mission stream', async () => {
    const s = await testServer();
    try {
      const address = await s.app.listen({ host: '127.0.0.1', port: 0 });
      const list = listen(`${address}/api/events`, 300);
      const mission = listen(`${address}/api/events?mission=m1`, 300);
      await new Promise((r) => setTimeout(r, 100));
      const read = await s.registry.accountUsage.read();
      const sent = `event: account-usage\ndata: ${JSON.stringify(read)}\n\n`;
      expect(await list).toContain(sent);
      expect(await mission).not.toContain('account-usage');
      // It belongs to no Mission: no id goes with it.
      expect(await list).not.toContain('id: ');
    } finally {
      await s.cleanup();
    }
  });
});
