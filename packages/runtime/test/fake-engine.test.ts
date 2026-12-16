import { describe, expect, it } from 'vitest';
import type { AgentEvent, AgentSpec } from '../src/engine/index.js';
import { FakeEngine, handedOver } from '../src/testing/index.js';

const spec: AgentSpec = {
  role: 'pilot',
  label: 'analyst',
  model: 'sonnet',
  systemPrompt: { rules: '', instructions: '' },
  cwd: '/tmp',
  additionalDirectories: [],
  allowQuestions: true,
  guard: {
    cwd: '/tmp',
    writeRoots: ['/tmp'],
    protectedBranch: 'main',
    taskPath: '/tmp',
    taskDocuments: ['/tmp/task.md'],
    configHome: '/tmp',
    missionFolder: '/tmp/missions/m1',
    outerFolders: [],
  },
};

describe('FakeEngine', () => {
  it('blocks a question until it is answered and records the answer', async () => {
    const engine = new FakeEngine();
    engine.script('pilot', 'analyst', [
      { question: [{ question: 'Which DB?', header: 'DB', options: [], multiSelect: false }] },
      { result: { output: 'done' } },
    ]);
    const handle = engine.createAgent(spec);
    handle.send('go');
    const events: AgentEvent[] = [];
    let answered = false;
    for await (const event of handle.events()) {
      events.push(event);
      if (event.type === 'question') {
        await new Promise((r) => setTimeout(r, 10));
        expect(events.at(-1)?.type).toBe('question');
        answered = true;
        event.respond({ 'Which DB?': 'Postgres' });
      }
    }
    expect(answered).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'result', output: handedOver('done') });
    expect(engine.calls[0]?.answers).toEqual([{ 'Which DB?': 'Postgres' }]);
  });

  it('plays a called agent: the call, its marked work and its return', async () => {
    const engine = new FakeEngine();
    engine.script('pilot', 'analyst', [
      { subAgent: { name: 'unit-tests', steps: [{ text: 'Testing.' }], returns: 'All green.' } },
      { subAgent: { name: 'browser-tests', returns: null } },
      { result: { output: 'done' } },
    ]);
    const handle = engine.createAgent(spec);
    handle.send('go');
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) events.push(event);
    const [call, called, text, result, returned, secondCall, secondCalled, end] = events.slice(1);
    expect(call).toMatchObject({ type: 'tool_call', name: 'Agent' });
    const callId = (call as { id: string }).id;
    expect(called).toEqual({ type: 'sub_agent_called', callId, name: 'unit-tests' });
    expect(text).toEqual({ type: 'text', text: 'Testing.', agent: { name: 'unit-tests', callId } });
    expect(result).toEqual({
      type: 'tool_result',
      toolCallId: callId,
      output: 'All green.',
      isError: false,
    });
    expect(returned).toEqual({
      type: 'sub_agent_returned',
      callId,
      name: 'unit-tests',
      isError: false,
    });
    expect(secondCall).toMatchObject({ type: 'tool_call', name: 'Agent' });
    expect(secondCalled).toMatchObject({ type: 'sub_agent_called', name: 'browser-tests' });
    expect(end).toMatchObject({ type: 'result' });
  });

  it('ends without a result when interrupted while waiting', async () => {
    const engine = new FakeEngine();
    engine.script('pilot', 'analyst', [
      { question: [{ question: 'q', header: 'h', options: [], multiSelect: false }] },
      { result: { output: 'never' } },
    ]);
    const handle = engine.createAgent(spec);
    handle.send('go');
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) {
      events.push(event);
      if (event.type === 'question') void handle.interrupt();
    }
    expect(events.map((e) => e.type)).toEqual(['session', 'question']);
    expect(engine.calls[0]?.interrupted).toBe(true);
  });

  it('answers the state of its account as it was set, and counts the reads', async () => {
    const engine = new FakeEngine();
    expect(await engine.readAccountUsage()).toMatchObject({
      kind: 'windows',
      current: { percent: 0, resetsAt: null },
      weekly: { percent: 0, resetsAt: null },
      precision: 'fine',
    });
    engine.account.usage = { kind: 'unknown', reason: 'offline', readAt: '' };
    const read = await engine.readAccountUsage();
    expect(read).toMatchObject({ kind: 'unknown', reason: 'offline' });
    expect(Number.isNaN(Date.parse(read.readAt))).toBe(false);
    expect(engine.account.reads).toBe(2);
  });

  it('lets its account grow with every result an agent reports', async () => {
    const engine = new FakeEngine();
    engine.account.perResult = { current: 2, weekly: 0.5 };
    const before = await engine.readAccountUsage();
    await sessionIdOf(engine.createAgent(spec));
    await sessionIdOf(engine.createAgent(spec));
    expect(await engine.readAccountUsage()).toMatchObject({
      current: { percent: 4 },
      weekly: { percent: 1 },
    });
    // A reading is a copy: what was read before does not change.
    expect(before).toMatchObject({ current: { percent: 0 } });
    engine.account.usage = { kind: 'no_windows', readAt: '' };
    await sessionIdOf(engine.createAgent(spec));
    expect(await engine.readAccountUsage()).toMatchObject({ kind: 'no_windows' });
  });

  it('reuses a resumed session id', async () => {
    const engine = new FakeEngine();
    const id = await sessionIdOf(engine.createAgent(spec));
    expect(await sessionIdOf(engine.createAgent({ ...spec, resumeSessionId: id }))).toBe(id);
  });
});

/** Runs a handle through one empty turn and returns the session id its result reports. */
async function sessionIdOf(handle: ReturnType<FakeEngine['createAgent']>): Promise<string> {
  handle.send('go');
  for await (const event of handle.events()) {
    if (event.type === 'result') return event.sessionId;
  }
  throw new Error('no result');
}
