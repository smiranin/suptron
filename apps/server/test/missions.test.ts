import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  briefAssembly,
  briefUnits,
  coreCallName,
  defaultCoreScript,
  defaultMissionTitle,
  folderProfile,
  isEphemeralEvent,
  noneProfile,
  type MissionDetail,
  type MissionEvent,
} from '@suptron/runtime';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from './helpers.js';

/** The `ping` heartbeat of the stream: a sign of life, never a Mission event. */
const PING = 'ping';

/**
 * Reads the event stream until `count` Mission events or resyncs and `pings` heartbeats arrived,
 * or until a Mission event `until` holds for.
 * A `ping` is never counted as a Mission event; the names of the skipped events are kept apart.
 */
async function readSse(
  url: string,
  count: number,
  {
    timeoutMs = 5000,
    pings = 0,
    until,
  }: { timeoutMs?: number; pings?: number; until?: (event: MissionEvent) => boolean } = {},
): Promise<{ ids: string[]; events: string[]; data: MissionEvent[]; skipped: string[] }> {
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const ids: string[] = [];
  const names: string[] = [];
  const skipped: string[] = [];
  const data: MissionEvent[] = [];
  const deadline = Date.now() + timeoutMs;
  while (
    (data.length + names.filter((n) => n === 'resync').length < count ||
      skipped.filter((n) => n === PING).length < pings) &&
    !(until && data.some(until)) &&
    Date.now() < deadline
  ) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      if (block.startsWith(':')) continue;
      let name = 'message';
      let payload = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('id: ')) ids.push(line.slice(4));
        else if (line.startsWith('event: ')) name = line.slice(7);
        else if (line.startsWith('data: ')) payload = line.slice(6);
      }
      if (name === PING) {
        skipped.push(name);
        continue;
      }
      names.push(name);
      if (name === 'message') data.push(JSON.parse(payload));
    }
  }
  controller.abort();
  return { ids, events: names, data, skipped };
}

describe('Missions routes', () => {
  let s: TestServer;
  beforeEach(async () => {
    s = await testServer();
  });
  afterEach(() => s.cleanup());

  it('validates the start request and refuses a busy Checkout', async () => {
    const bad = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: s.startBody({ task: { kind: 'path', path: '/nope' }, assembly: 'missing' }),
    });
    expect(bad.statusCode).toBe(400);
    expect(
      bad
        .json()
        .issues.map((i: { field: string }) => i.field)
        .sort(),
    ).toEqual(['assembly', 'taskPath']);
    const emptyText = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: s.startBody({ task: { kind: 'text', text: '   ' } }),
    });
    expect(emptyText.statusCode).toBe(400);
    expect(emptyText.json().issues).toEqual([
      { field: 'taskText', message: 'The Task text is empty' },
    ]);
    const malformed = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: s.startBody({ task: { kind: 'text' } }),
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().issues[0].field).toBe('taskText');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    s.engine.script('pilot', 'analyst', [{ wait: gate }, { result: { output: 'ok' } }]);
    const first = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: s.startBody({ workItemId: 'ABC-1', title: '  Add login ' }),
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      state: 'running',
      taskPath: s.taskDir,
      taskTitle: 'Add login',
      workItemId: 'ABC-1',
      workspace: { kind: 'repository', branch: 'main' },
      cost: { estimated: true },
    });
    const busy = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: s.startBody(),
    });
    expect(busy.statusCode).toBe(409);
    expect(busy.json()).toEqual({ reason: 'workspace_busy', missionId: first.json().id });
    const checkouts = await s.app.inject({ method: 'GET', url: '/api/projects/my-app/checkouts' });
    expect(checkouts.json()[0].busyMissionId).toBe(first.json().id);
    expect(
      (await s.app.inject({ method: 'DELETE', url: `/api/missions/${first.json().id}` })).json(),
    ).toMatchObject({ reason: 'not_finished' });
    release();
  });

  it('starts a none Mission without a Checkout and refuses a Checkout for a folder Project', async () => {
    await s.cleanup();
    const folder = await mkdtemp(join(tmpdir(), 'suptron-notes-'));
    s = await testServer({
      units: briefUnits(),
      projects: [
        { profile: noneProfile(), assemblies: [briefAssembly()] },
        { profile: folderProfile(folder), assemblies: [briefAssembly()] },
      ],
    });
    const none = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: { project: 'research', assembly: 'brief', task: { kind: 'text', text: '# Q' } },
    });
    expect(none.statusCode).toBe(201);
    expect(none.json()).toMatchObject({
      state: 'running',
      taskTitle: defaultMissionTitle('research', new Date()),
      workspace: { kind: 'none', path: null, branch: null },
    });
    await s.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const detail = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${none.json().id}` })
    ).json() as MissionDetail;
    expect(detail.result).toMatchObject({ exitSlot: 'brief-writer', pr: null });

    const withCheckout = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        project: 'notes',
        assembly: 'brief',
        task: { kind: 'path', path: s.taskDir },
        checkoutPath: s.repo.clonePath,
      },
    });
    expect(withCheckout.statusCode).toBe(400);
    expect(withCheckout.json().issues).toEqual([
      { field: 'checkoutPath', message: expect.stringContaining('no Checkouts') },
    ]);
    const onFolder = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: { project: 'notes', assembly: 'brief', task: { kind: 'path', path: s.taskDir } },
    });
    expect(onFolder.statusCode).toBe(201);
    expect(onFolder.json().workspace).toEqual({ kind: 'folder', path: folder, branch: null });
    expect(
      (await s.app.inject({ method: 'GET', url: '/api/projects/notes/checkouts' })).statusCode,
    ).toBe(404);
    await rm(folder, { recursive: true, force: true });
  });

  it('builds the Mission detail with transcript sections after a Loop and a Retry', async () => {
    let judgeCalls = 0;
    s.engine.script('core', 'core', (call) => {
      if (coreCallName(call.prompt) === 'judge') {
        judgeCalls += 1;
        return [
          {
            result: {
              structured: {
                holds: judgeCalls > 1,
                reason: judgeCalls > 1 ? 'Clean.' : 'Blocking finding.',
              },
            },
          },
        ];
      }
      return defaultCoreScript(call);
    });
    s.engine.script('pilot', 'tester', (call) =>
      call.index === 0
        ? [{ error: 'engine exploded' }]
        : [{ text: 'testing' }, { result: { output: 'tests pass' } }],
    );
    s.engine.pilot('implementer', 'implemented', [
      { toolCall: { name: 'Write', input: { file_path: 'a.ts' } }, result: { output: 'ok' } },
    ]);
    s.host.seedPullRequest('main', { ci: 'success', unresolvedThreads: 0 });
    const start = await s.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: s.startBody(),
    });
    const id = start.json().id as string;
    await s.waitForState(id, 'needs_attention');
    let detail = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(detail.summary.state).toBe('needs_attention');
    expect(detail.attention).toMatchObject({ cause: 'engine_error', slot: 'tester' });
    expect(detail.result).toBeUndefined();
    expect(
      detail.transcript.map((t) => [t.execution.slot, t.execution.attempt, t.execution.loopFrom]),
    ).toEqual([
      ['analyst', 1, undefined],
      ['implementer', 1, undefined],
      ['reviewer', 1, undefined],
      ['implementer', 1, 'reviewer'],
      ['reviewer', 1, undefined],
      ['tester', 1, undefined],
    ]);
    const implementerSection = detail.transcript[1]!;
    expect(implementerSection.entries.map((e) => e.kind)).toEqual(['text', 'tool_call', 'check']);
    expect(implementerSection.entries[1]).toMatchObject({
      kind: 'tool_call',
      name: 'Write',
      result: { output: 'ok', isError: false },
    });
    expect(detail.transcript[4]!.entries.find((e) => e.kind === 'check')).toMatchObject({
      holds: true,
      detail: 'Clean.',
    });
    expect(detail.transcript[5]!.entries.map((e) => e.kind)).toEqual(['error']);

    const retry = await s.app.inject({
      method: 'POST',
      url: `/api/missions/${id}/retry`,
      payload: { note: 'please try again' },
    });
    expect(retry.statusCode).toBe(204);
    await s.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    detail = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(detail.summary.state).toBe('completed');
    expect(detail.attention).toBeUndefined();
    expect(detail.result).toMatchObject({ exitSlot: 'pr-reviewer', pr: { number: 1 } });
    const retried = detail.transcript[6]!;
    expect(retried.execution).toEqual({ slot: 'tester', attempt: 2 });
    expect(retried.entries[0]).toMatchObject({ kind: 'note', text: 'please try again' });
    expect(detail.slots.map((sl) => sl.name)).toEqual([
      'analyst',
      'implementer',
      'reviewer',
      'tester',
      'publisher',
      'pr-reviewer',
      'core',
    ]);
    expect(detail.slots.find((sl) => sl.name === 'reviewer')?.loops).toBe(1);
    expect(detail.seq).toBe(s.events.filter((e) => e.missionId === id).length);
    expect(
      (await s.app.inject({ method: 'POST', url: `/api/missions/${id}/retry` })).statusCode,
    ).toBe(409);
    expect((await s.app.inject({ method: 'GET', url: '/api/missions' })).json()).toHaveLength(1);
    expect((await s.app.inject({ method: 'DELETE', url: `/api/missions/${id}` })).statusCode).toBe(
      204,
    );
    expect((await s.app.inject({ method: 'GET', url: '/api/missions' })).json()).toEqual([]);
    expect((await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })).statusCode).toBe(
      404,
    );
    expect(s.events.at(-1)).toMatchObject({ type: 'mission.dismissed', missionId: id });
  });

  it('answers a Human Checkpoint and records it in the transcript', async () => {
    s.engine.script('pilot', 'analyst', [
      {
        question: [
          {
            question: 'Which DB?',
            header: 'DB',
            options: [{ label: 'Postgres', description: 'pg' }],
            multiSelect: false,
          },
        ],
      },
      { result: { output: 'analysis' } },
    ]);
    const id = (
      await s.app.inject({ method: 'POST', url: '/api/missions', payload: s.startBody() })
    ).json().id as string;
    await s.waitForState(id, 'waiting_for_owner');
    const detail = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(detail.pendingQuestion).toMatchObject({ slot: 'analyst' });
    const wrong = await s.app.inject({
      method: 'POST',
      url: `/api/missions/${id}/answer`,
      payload: { questionId: 'x', answers: {} },
    });
    expect(wrong.statusCode).toBe(409);
    const ok = await s.app.inject({
      method: 'POST',
      url: `/api/missions/${id}/answer`,
      payload: { questionId: detail.pendingQuestion!.id, answers: { 'Which DB?': 'Postgres' } },
    });
    expect(ok.statusCode).toBe(204);
    await s.waitFor((es) => es.some((e) => e.type === 'slot.done' && e.slot === 'analyst'));
    const after = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(after.pendingQuestion).toBeUndefined();
    expect(after.transcript[0]!.entries.map((e) => e.kind)).toEqual(['question', 'answer']);
    expect(
      (await s.app.inject({ method: 'POST', url: `/api/missions/${id}/stop` })).statusCode,
    ).toBe(204);
    expect(
      (await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })).json().summary.state,
    ).toBe('stopped');
  });

  it('streams events over SSE with replay, resync and the global filter', async () => {
    const address = await s.app.listen({ host: '127.0.0.1', port: 0 });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    s.engine.script('pilot', 'reviewer', [{ wait: gate }, { result: { output: 'ok' } }]);
    const id = (
      await s.app.inject({ method: 'POST', url: '/api/missions', payload: s.startBody() })
    ).json().id as string;
    await s.waitFor((es) => es.some((e) => e.type === 'slot.started' && e.slot === 'reviewer'));
    // Ephemeral events (signs of life, the end of a call of the Core) are never replayed.
    const replayable = s.events.filter(
      (e) => e.missionId === id && e.seq > 2 && !isEphemeralEvent(e),
    );
    const replay = await readSse(`${address}/api/events?mission=${id}&after=2`, replayable.length);
    expect(replay.data.map((e) => e.seq)).toEqual(replayable.map((e) => e.seq));
    expect(replay.ids[0]).toBe(String(replayable[0]!.seq));
    const resync = await readSse(`${address}/api/events?mission=${id}&after=0`, 1);
    expect(resync.events[0]).toBe('message');
    s.context.events.publish({
      type: 'mission.state',
      missionId: 'ghost',
      seq: 50,
      state: 'running',
    });
    const gap = await readSse(`${address}/api/events?mission=ghost&after=10`, 1);
    expect(gap.events[0]).toBe('resync');

    const livePromise = readSse(`${address}/api/events`, 3);
    await new Promise((r) => setTimeout(r, 50));
    release();
    const live = await livePromise;
    expect(
      live.data.every((e) => !e.type.startsWith('agent.') && e.type !== 'check.evaluated'),
    ).toBe(true);
    expect(
      live.data.some(
        (e) => e.type === 'slot.done' || e.type === 'slot.started' || e.type === 'cost.updated',
      ),
    ).toBe(true);
  });

  it('measures the Usage of a Mission: on the list stream and in the summary', async () => {
    const address = await s.app.listen({ host: '127.0.0.1', port: 0 });
    s.engine.account.perResult = { current: 1, weekly: 0.5 };
    s.host.seedPullRequest('main', { ci: 'success', unresolvedThreads: 0 });
    const stream = readSse(`${address}/api/events`, Number.POSITIVE_INFINITY, {
      until: (event) => event.type === 'mission.completed',
    });
    await new Promise((r) => setTimeout(r, 50));
    const id = (
      await s.app.inject({ method: 'POST', url: '/api/missions', payload: s.startBody() })
    ).json().id as string;
    await s.waitForState(id, 'completed');
    const updates = (await stream).data.flatMap((e) => (e.type === 'usage.updated' ? [e] : []));
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.at(-1)!.usage.current.percent).toBeGreaterThan(0);
    // The hooks the Usage is measured by stay off the list stream.
    expect(
      (await stream).data.some((e) => e.type === 'step.ended' || e.type === 'mission.working'),
    ).toBe(false);

    const account = s.engine.account.usage;
    const grown = account.kind === 'windows' ? account : undefined;
    const expected = {
      current: { percent: grown!.current.percent, atLeast: false },
      weekly: { percent: grown!.weekly.percent, atLeast: false },
      precision: 'fine',
      otherMissions: [],
    };
    await s.waitFor((es) =>
      es.some(
        (e) => e.type === 'usage.updated' && e.usage.current.percent === grown!.current.percent,
      ),
    );
    const detail = (await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })).json();
    expect(detail.summary.usage).toEqual(expected);
    const list = (await s.app.inject({ method: 'GET', url: '/api/missions' })).json();
    expect(list[0].usage).toEqual(expected);
  });

  it('sends its heartbeat as a ping event a page can see', async () => {
    const address = await s.app.listen({ host: '127.0.0.1', port: 0 });
    // The test server beats every 50 ms; three beats arrive well within the timeout.
    const stream = await readSse(`${address}/api/events`, 0, { pings: 3 });
    expect(stream.skipped.filter((name) => name === 'ping').length).toBeGreaterThanOrEqual(3);
    expect(stream.data).toEqual([]);
  });

  it('exposes interrupted Missions recovered from the ledger', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    s.engine.script('pilot', 'analyst', [{ wait: gate }, { result: { output: 'ok' } }]);
    const id = (
      await s.app.inject({ method: 'POST', url: '/api/missions', payload: s.startBody() })
    ).json().id as string;
    await s.waitFor((es) => es.some((e) => e.type === 'slot.started'));
    await s.registry.flush();
    const { MissionRegistry, RealGitClient } = await import('@suptron/runtime');
    const { buildApp } = await import('../src/app.js');
    const restarted = new MissionRegistry({
      home: s.home,
      engine: s.engine,
      host: s.host,
      git: new RealGitClient(),
    });
    await restarted.recoverInterrupted();
    const second = await buildApp({
      home: s.home,
      registry: restarted,
      engine: s.engine,
      host: s.host,
      git: new RealGitClient(),
    });
    const list = await second.app.inject({ method: 'GET', url: '/api/missions' });
    expect(list.json()).toEqual([
      expect.objectContaining({ id, state: 'stopped', note: 'interrupted', currentSlot: null }),
    ]);
    const detail = (
      await second.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(detail).toMatchObject({ transcriptLost: true, transcript: [], seq: 0 });
    expect(detail.assembly.name).toBe('feature');
    expect(detail.slots.map((sl) => sl.name)).toContain('core');
    expect(
      (await second.app.inject({ method: 'DELETE', url: `/api/missions/${id}` })).statusCode,
    ).toBe(204);
    await Promise.all([second.app.close(), second.remote.close()]);
    release();
  });

  it('resumes a Stopped Mission and refuses a Resume in any other state', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    s.engine.script('pilot', 'analyst', (call) =>
      call.index === 0
        ? [{ text: 'busy' }, { wait: gate }, { result: { output: 'never' } }]
        : [{ text: 'again' }, { wait: gate }, { result: { output: 'ok' } }],
    );
    const id = (
      await s.app.inject({ method: 'POST', url: '/api/missions', payload: s.startBody() })
    ).json().id as string;
    await s.waitFor((es) => es.some((e) => e.type === 'agent.text'));
    const resume = () => s.app.inject({ method: 'POST', url: `/api/missions/${id}/resume` });

    const early = await resume();
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({ reason: 'not_stopped' });
    expect(
      (await s.app.inject({ method: 'POST', url: '/api/missions/nope/resume' })).statusCode,
    ).toBe(404);

    await s.app.inject({ method: 'POST', url: `/api/missions/${id}/stop` });
    const stopped = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(stopped).toMatchObject({ summary: { state: 'stopped' }, resumable: true });

    const resumed = await resume();
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json()).toMatchObject({ id, state: 'running' });
    await s.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.payload.text === 'again'));
    const detail = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(detail).toMatchObject({ summary: { state: 'running' }, resumable: false });
    // The transcript goes on: the section before the Stop and the one of the resumed Attempt.
    expect(detail.transcript.map((section) => section.execution)).toEqual([
      { slot: 'analyst', attempt: 1 },
      { slot: 'analyst', attempt: 2 },
    ]);
    expect(detail.transcript[1]!.entries[0]).toMatchObject({ kind: 'note' });
    await s.app.inject({ method: 'POST', url: `/api/missions/${id}/stop` });
    release();
  });

  it('stops and runs again a Side Slot, and carries the Side Slots in the detail and the stream', async () => {
    await s.cleanup();
    const brief = briefAssembly();
    const withSide = {
      ...brief,
      slots: [
        brief.slots[0]!,
        { ...brief.slots[1]!, sideSlots: [{ name: 'notes', unit: 'researcher' }] },
      ],
    };
    s = await testServer({
      units: briefUnits(),
      projects: [{ profile: noneProfile(), assemblies: [withSide] }],
    });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    s.engine.script('pilot', 'notes', (call) =>
      call.index === 0
        ? [{ text: 'noting' }, { wait: gate }, { result: { output: 'never' } }]
        : [{ result: { output: 'Notes written.' } }],
    );
    const id = (
      await s.app.inject({
        method: 'POST',
        url: '/api/missions',
        payload: { project: 'research', assembly: 'brief', task: { kind: 'text', text: '# Q' } },
      })
    ).json().id as string;
    await s.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'notes'));
    const post = (name: string, action: string) =>
      s.app.inject({ method: 'POST', url: `/api/missions/${id}/side-slots/${name}/${action}` });

    expect((await post('nope', 'stop')).statusCode).toBe(404);
    const notRunnable = await post('notes', 'run');
    expect(notRunnable.statusCode).toBe(409);
    expect(notRunnable.json()).toMatchObject({ reason: 'side_slot_not_runnable' });
    const running = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(running.sideSlots).toMatchObject([
      { name: 'notes', parent: 'brief-writer', status: 'running' },
    ]);
    expect(running.result?.exitSlot).toBe('brief-writer');
    expect(running.transcript.at(-1)).toMatchObject({ sideSlotOf: 'brief-writer' });

    expect((await post('notes', 'stop')).statusCode).toBe(204);
    await s.waitForState(id, 'completed');
    const notRunning = await post('notes', 'stop');
    expect(notRunning.statusCode).toBe(409);
    expect(notRunning.json()).toMatchObject({ reason: 'side_slot_not_running' });

    expect((await post('notes', 'run')).statusCode).toBe(204);
    await s.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 2);
    const detail = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(detail.sideSlots).toMatchObject([{ name: 'notes', status: 'done', starts: 2 }]);
    expect(detail.transcript.filter((t) => t.sideSlotOf === 'brief-writer')).toHaveLength(2);
    release();
  });

  it('asks Slot Questions, answers a Side Slot and switches one on both doors', async () => {
    await s.cleanup();
    const brief = briefAssembly();
    const withSide = {
      ...brief,
      slots: [
        { ...brief.slots[0]!, memoryMode: 'persistent' as const },
        {
          ...brief.slots[1]!,
          sideSlots: [
            {
              name: 'notes',
              unit: 'researcher',
              mayAskCommander: true,
              slotQuestions: [{ slot: 'researcher', text: 'What was missing?' }],
            },
            { name: 'log', unit: 'researcher' },
          ],
        },
      ],
    };
    s = await testServer({
      units: briefUnits(),
      projects: [{ profile: noneProfile(), assemblies: [withSide] }],
    });
    s.engine.script('pilot', 'researcher', (call) =>
      call.index === 0
        ? [{ result: { output: 'Research done.' } }]
        : [{ result: { output: 'The glossary.', handover: null } }],
    );
    s.engine.script('pilot', 'notes', [
      {
        question: [
          {
            question: 'Write it?',
            header: 'Write',
            options: [{ label: 'Yes', description: '' }],
            multiSelect: false,
          },
        ],
      },
      { result: { output: 'Notes written.' } },
    ]);
    const OWN = { 'sec-fetch-site': 'same-origin' };
    const id = (
      await s.app.inject({
        method: 'POST',
        url: '/api/missions',
        payload: { project: 'research', assembly: 'brief', task: { kind: 'text', text: '# Q' } },
      })
    ).json().id as string;
    const turn = (door: 'app' | 'remote', name: string, on: unknown) =>
      s[door].inject({
        method: 'PUT',
        url: `/api/missions/${id}/side-slots/${name}/switch`,
        payload: { on },
        headers: OWN,
      });
    expect((await turn('app', 'log', false)).statusCode).toBe(204);
    expect((await turn('remote', 'log', true)).statusCode).toBe(204);
    expect((await turn('remote', 'log', false)).statusCode).toBe(204);
    expect((await turn('app', 'log', 'off')).statusCode).toBe(400);
    expect((await turn('app', 'nope', false)).statusCode).toBe(404);

    await s.waitFor((es) => es.some((e) => e.type === 'question.asked' && e.slot === 'notes'));
    const asking = (
      await s.remote.inject({ method: 'GET', url: `/api/missions/${id}`, headers: OWN })
    ).json() as MissionDetail;
    expect(asking.summary).toMatchObject({ state: 'running', sideSlotsAsking: ['notes'] });
    expect(asking.sideSlotsOff).toEqual(['log']);
    expect(asking.sideQuestions).toMatchObject([{ slot: 'notes' }]);
    const running = await turn('app', 'notes', false);
    expect(running.statusCode).toBe(409);
    expect(running.json()).toMatchObject({ reason: 'side_slot_running' });
    const answered = await s.remote.inject({
      method: 'POST',
      url: `/api/missions/${id}/answer`,
      payload: { questionId: asking.sideQuestions[0]!.id, answers: { 'Write it?': 'Yes' } },
      headers: OWN,
    });
    expect(answered.statusCode).toBe(204);
    await s.waitForState(id, 'completed');

    const detail = (
      await s.app.inject({ method: 'GET', url: `/api/missions/${id}` })
    ).json() as MissionDetail;
    expect(detail.sideSlots.map((side) => [side.name, side.status])).toEqual([
      ['notes', 'done'],
      ['log', 'skipped'],
    ]);
    const notes = detail.transcript.find((t) => t.execution.slot === 'notes')!;
    expect(notes.entries.map((e) => e.kind)).toEqual([
      'slot_question',
      'slot_answer',
      'question',
      'answer',
      'note',
    ]);
    expect(notes.entries[1]).toMatchObject({ asked: 'researcher', answer: 'The glossary.' });
    // a switched-off Side Slot has no run, hence no section
    expect(detail.transcript.some((t) => t.execution.slot === 'log')).toBe(false);
  });
});
