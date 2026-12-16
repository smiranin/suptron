import { mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MissionRegistry,
  MissionStartError,
  MissionStateError,
  NO_USAGE_WINDOWS_REASON,
  RealGitClient,
  WorkspaceBusyError,
  type AssemblyFile,
  type Check,
  type MissionEvent,
  type MissionRegistryDeps,
  type MissionTask,
  type ProfileFile,
  type Question,
  type UnitFile,
  RESUME_NOTE,
  SLOT_QUESTION_FRAME,
  SWITCHED_OFF_BY_COMMANDER,
  USAGE_CONTINUE_PROMPT,
  defaultMissionTitle,
  ledgerRelPath,
  withHandover,
} from '../src/index.js';
import {
  FakeEngine,
  FakeHost,
  coreCallInput,
  coreCallName,
  defaultCoreScript,
  folderProfile,
  handedOver,
  noneProfile,
  primaryProfile,
  tempRepo,
  writeHome,
  type FakeCall,
  type FakeStep,
  type TempRepo,
} from '../src/testing/index.js';

function unit(name: string, doneCondition: Check[] = [], extra: Partial<UnitFile> = {}): UnitFile {
  return {
    name,
    model: 'sonnet',
    mayAskCommander: false,
    doneCondition,
    rules: `Rules of ${name}`,
    instructions: `Instructions of ${name}`,
    ...extra,
  };
}

const PASS: Check = { kind: 'command', command: 'true' };
const FAIL: Check = { kind: 'command', command: 'false' };

type WorkspaceKind = 'repository' | 'folder' | 'none';

interface Harness {
  repo: TempRepo;
  home: string;
  taskDir: string;
  /** The Workspace folder of a `folder` Project; unused for the other kinds. */
  folder: string;
  kind: WorkspaceKind;
  engine: FakeEngine;
  host: FakeHost;
  registry: MissionRegistry;
  events: MissionEvent[];
  start(
    assembly?: string,
    overrides?: {
      checkoutPath?: string | null;
      toggles?: Record<string, boolean>;
      workItemId?: string;
      task?: MissionTask;
      title?: string;
    },
  ): Promise<string>;
  waitFor(predicate: (events: MissionEvent[]) => boolean, timeoutMs?: number): Promise<void>;
  waitForState(id: string, state: string): Promise<void>;
  types(id?: string): string[];
}

/** The Project is named `my-app` whatever its kind, so every test starts the same way. */
async function harness(
  units: UnitFile[],
  assemblies: AssemblyFile[],
  kind: WorkspaceKind = 'repository',
  profileOverrides: Partial<ProfileFile> = {},
  registryOverrides: Partial<MissionRegistryDeps> = {},
): Promise<Harness> {
  const repo = await tempRepo();
  const home = await mkdtemp(join(tmpdir(), 'suptron-home-'));
  const taskDir = await mkdtemp(join(tmpdir(), 'suptron-task-'));
  const folder = await mkdtemp(join(tmpdir(), 'suptron-folder-'));
  await writeFile(join(taskDir, 'SPEC.md'), '# Add login\n');
  const profile: ProfileFile = {
    ...(kind === 'repository'
      ? primaryProfile(repo.clonePath)
      : kind === 'folder'
        ? folderProfile(folder, 'my-app')
        : noneProfile('my-app')),
    ...profileOverrides,
  };
  await writeHome(home, { units, projects: [{ profile, assemblies }] });
  const engine = new FakeEngine();
  const host = new FakeHost();
  const registry = new MissionRegistry({
    home,
    engine,
    host,
    git: new RealGitClient(),
    ciPollIntervalMs: 5,
    ciNoneGraceMs: 0,
    ciWaitTimeoutMs: 300,
    usageResetMarginMs: 0,
    ...registryOverrides,
  });
  const events: MissionEvent[] = [];
  registry.events.onAny((e) => events.push(e));
  const waitFor = async (predicate: (events: MissionEvent[]) => boolean, timeoutMs = 10_000) => {
    const started = Date.now();
    while (!predicate(events)) {
      if (Date.now() - started > timeoutMs) {
        throw new Error(`Timed out waiting. Events: ${events.map((e) => e.type).join(', ')}`);
      }
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  return {
    repo,
    home,
    taskDir,
    folder,
    kind,
    engine,
    host,
    registry,
    events,
    start: async (assembly = 'feature', overrides = {}) => {
      // A repository Project gets the clone unless the test says otherwise; null sends no Checkout.
      const checkoutPath =
        overrides.checkoutPath === undefined
          ? kind === 'repository'
            ? repo.clonePath
            : undefined
          : (overrides.checkoutPath ?? undefined);
      const summary = await registry.start({
        project: 'my-app',
        assembly,
        task: overrides.task ?? { kind: 'path', path: taskDir },
        ...(checkoutPath !== undefined && { checkoutPath }),
        ...(overrides.workItemId !== undefined && { workItemId: overrides.workItemId }),
        ...(overrides.title !== undefined && { title: overrides.title }),
        ...(overrides.toggles && { mayAskCommander: overrides.toggles }),
      });
      return summary.id;
    },
    waitFor,
    waitForState: (id, state) =>
      waitFor((es) =>
        es.some((e) => e.missionId === id && e.type === 'mission.state' && e.state === state),
      ),
    types: (id) => events.filter((e) => !id || e.missionId === id).map((e) => e.type),
  };
}

async function cleanup(h: Harness | undefined) {
  if (!h) return;
  await h.registry.flush();
  await Promise.all([
    h.repo.cleanup(),
    rm(h.home, { recursive: true, force: true }),
    rm(h.taskDir, { recursive: true, force: true }),
    rm(h.folder, { recursive: true, force: true }),
  ]);
}

function linear(slots: AssemblyFile['slots'], name = 'feature'): AssemblyFile {
  return {
    name,
    core: {
      model: 'opus',
      defaultAttemptLimit: 2,
      defaultLoopLimit: 3,
      resolutionLimit: 2,
      instructions: '',
    },
    slots,
  };
}

const composeCalls = (engine: FakeEngine, slot: string): FakeCall[] =>
  engine
    .callsFor('core', 'core')
    .filter((c) => coreCallName(c.prompt) === 'composeSlotPrompt')
    .filter((c) => (coreCallInput(c.prompt) as { slot: { name: string } }).slot.name === slot);

describe('Runner scenarios', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  it('completes a linear three-Slot Assembly in order', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS]), unit('c', [PASS])],
      [
        linear([
          { name: 'a', unit: 'a' },
          { name: 'b', unit: 'b' },
          { name: 'c', unit: 'c' },
        ]),
      ],
    );
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const slotsStarted = h.events.filter((e) => e.type === 'slot.started').map((e) => e.slot);
    expect(slotsStarted).toEqual(['a', 'b', 'c']);
    const completed = h.events.find((e) => e.type === 'mission.completed')!;
    expect(completed).toMatchObject({
      type: 'mission.completed',
      exitSlot: 'c',
      pr: null,
      report: 'All Slots completed.',
    });
    expect(h.types(id)[0]).toBe('mission.started');
    expect(h.registry.get(id)?.summary.state).toBe('completed');
    expect(h.registry.get(id)?.result?.exitSlot).toBe('c');
    expect(h.events.map((e) => e.seq)).toEqual(h.events.map((_, i) => i + 1));
    // every Slot and the Core got a cost; the Mission total sums them
    const slots = h.registry.get(id)!.slots;
    expect(slots.map((s) => s.name)).toEqual(['a', 'b', 'c', 'core']);
    expect(slots.every((s) => s.cost.usd > 0)).toBe(true);
    expect(h.registry.get(id)!.summary.cost.usd).toBeCloseTo(
      slots.reduce((sum, s) => sum + s.cost.usd, 0),
    );
    expect(h.registry.isCheckoutBusy(h.repo.clonePath)).toBeNull();
    // without a Title the Mission is named after the Project and the day
    expect(h.registry.get(id)!.summary.taskTitle).toBe(defaultMissionTitle('my-app', new Date()));
    // git reports the Checkout by its realpath (/private/var on macOS)
    expect(h.registry.get(id)!.summary.workspace).toEqual({
      kind: 'repository',
      path: await realpath(h.repo.clonePath),
      branch: 'main',
    });
    // every Mission has its folder, also for a path Task; Dismiss removes it
    const missionDir = join(h.home, 'missions', id);
    expect((await stat(missionDir)).isDirectory()).toBe(true);
    await h.registry.dismiss(id);
    await expect(stat(missionDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('stores a text Task in the Mission folder, takes the Title given at start, removes it on Dismiss', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    await expect(
      h.start('feature', { task: { kind: 'text', text: '  \n ' } }),
    ).rejects.toMatchObject({ issues: [{ field: 'taskText' }] });
    const text = '\n## Add login\n\nUsers sign in with email. See https://example.test/spec';
    await expect(
      h.start('feature', { task: { kind: 'text', text }, title: 'x'.repeat(81) }),
    ).rejects.toMatchObject({ issues: [{ field: 'title' }] });
    const id = await h.start('feature', { task: { kind: 'text', text }, title: '  Sign in ' });
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const summary = h.registry.get(id)!.summary;
    expect(summary.taskPath).toBe(join(h.home, 'missions', id));
    expect(summary.taskTitle).toBe('Sign in');
    expect(await readFile(join(summary.taskPath, 'task.md'), 'utf8')).toBe(`${text}\n`);
    const bundle = coreCallInput(composeCalls(h.engine, 'a')[0]!.prompt) as {
      bundle: { taskDocuments: string[] };
    };
    expect(bundle.bundle.taskDocuments).toEqual([join(summary.taskPath, 'task.md')]);
    await h.registry.dismiss(id);
    await expect(stat(summary.taskPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('retries a failing Done Condition with feedback and reaches Needs Attention at the limit; Retry with a note grants one Attempt', async () => {
    h = await harness([unit('a', [FAIL])], [linear([{ name: 'a', unit: 'a' }])]);
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(
      h.events
        .filter((e) => e.type === 'slot.started')
        .map((e) => (e.type === 'slot.started' ? e.attempt : 0)),
    ).toEqual([1, 2]);
    const second = composeCalls(h.engine, 'a')[1]!;
    const input = coreCallInput(second.prompt) as {
      feedback: { kind: string; failedChecks: unknown[] };
    };
    expect(input.feedback.kind).toBe('attempt');
    expect(input.feedback.failedChecks).toHaveLength(1);
    const state = h.events.find(
      (e) => e.type === 'mission.state' && e.state === 'needs_attention',
    )!;
    expect(state).toMatchObject({ cause: 'attempt_limit', slot: 'a' });
    expect(state.type === 'mission.state' && state.failedChecks?.[0]?.holds).toBe(false);
    expect(h.registry.get(id)?.attention?.cause).toBe('attempt_limit');

    h.registry.retry(id, 'try harder');
    await h.waitFor((es) => es.filter((e) => e.type === 'slot.started').length === 3);
    const third = h.events.filter((e) => e.type === 'slot.started')[2]!;
    expect(third).toMatchObject({ attempt: 3, note: 'try harder' });
    const thirdCompose = composeCalls(h.engine, 'a')[2]!;
    expect(
      (coreCallInput(thirdCompose.prompt) as { feedback: { note: string } }).feedback.note,
    ).toBe('try harder');
    await h.waitFor(
      (es) =>
        es.filter((e) => e.type === 'mission.state' && e.state === 'needs_attention').length === 2,
    );
    expect(h.registry.get(id)?.summary.state).toBe('needs_attention');
    await h.registry.stop(id);
    expect(h.registry.get(id)?.summary.state).toBe('stopped');
  });

  it('loops back with Loop feedback, resumes the persistent implementer, and hits the Loop limit', async () => {
    h = await harness(
      [
        unit('impl', [PASS]),
        unit('rev', [{ kind: 'llm_judgment', criterion: 'No blocking findings.' }]),
      ],
      [
        linear([
          { name: 'impl', unit: 'impl', memoryMode: 'persistent' },
          { name: 'rev', unit: 'rev', loop: { target: 'impl', limit: 3 } },
        ]),
      ],
    );
    h.engine.script('core', 'core', (call) => {
      if (coreCallName(call.prompt) === 'judge') {
        return [{ result: { structured: { holds: false, reason: 'Blocking finding remains.' } } }];
      }
      return h!.engine.defaultCoreScript instanceof Function
        ? h!.engine.defaultCoreScript(call)
        : [];
    });
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    const started = h.events.filter((e) => e.type === 'slot.started');
    expect(
      started.map((e) =>
        e.type === 'slot.started' ? [e.slot, e.attempt, e.loopIteration, e.loopFrom] : [],
      ),
    ).toEqual([
      ['impl', 1, undefined, undefined],
      ['rev', 1, undefined, undefined],
      ['impl', 1, 1, 'rev'],
      ['rev', 1, undefined, undefined],
      ['impl', 1, 2, 'rev'],
      ['rev', 1, undefined, undefined],
      ['impl', 1, 3, 'rev'],
      ['rev', 1, undefined, undefined],
    ]);
    const state = h.events.find(
      (e) => e.type === 'mission.state' && e.state === 'needs_attention',
    )!;
    expect(state).toMatchObject({ cause: 'loop_limit', slot: 'rev' });
    const implCalls = h.engine.callsFor('pilot', 'impl');
    expect(implCalls).toHaveLength(4);
    expect(new Set(implCalls.map((c) => c.sessionId)).size).toBe(1);
    expect(implCalls[1]?.spec.resumeSessionId).toBe(implCalls[0]?.sessionId);
    const loopCompose = composeCalls(h.engine, 'impl')[1]!;
    const feedback = (
      coreCallInput(loopCompose.prompt) as {
        feedback: { kind: string; fromSlot: string; output: string };
      }
    ).feedback;
    expect(feedback).toMatchObject({
      kind: 'loop',
      fromSlot: 'rev',
      output: handedOver('rev output'),
    });
    expect(h.registry.get(id)!.slots.find((s) => s.name === 'rev')?.loops).toBe(3);
    await h.registry.stop(id);
  });

  it('accepts the Slot at the Loop limit when the Accept Condition holds', async () => {
    h = await harness(
      [unit('impl', [PASS]), unit('rev', [FAIL])],
      [
        linear([
          { name: 'impl', unit: 'impl', memoryMode: 'persistent' },
          { name: 'rev', unit: 'rev', loop: { target: 'impl', limit: 3, acceptCondition: [PASS] } },
        ]),
      ],
    );
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const done = h.events.find((e) => e.type === 'slot.done' && e.slot === 'rev');
    expect(done).toMatchObject({
      slot: 'rev',
      output: handedOver('rev output'),
      acceptedAtLimit: true,
    });
    const record = h.registry.get(id)!.slots.find((s) => s.name === 'rev')!;
    expect(record.loops).toBe(3);
    expect(record.lastOutput).toBe(handedOver('rev output'));
    // The Done Condition's failure and the Accept Condition's pass both land in the record.
    expect(record.checkResults.map((r) => r.holds)).toEqual([false, true]);
    expect(h.registry.get(id)?.result?.exitSlot).toBe('rev');
    // Before the limit the Accept Condition is never judged: three Loops, four reviews.
    expect(h.events.filter((e) => e.type === 'slot.started' && e.slot === 'rev')).toHaveLength(4);
    expect(h.events.filter((e) => e.type === 'check.evaluated' && e.slot === 'rev')).toHaveLength(
      5,
    );
  });

  it('reports loop_limit with both failed lists when the Accept Condition fails too', async () => {
    h = await harness(
      [unit('impl', [PASS]), unit('rev', [FAIL])],
      [
        linear([
          { name: 'impl', unit: 'impl' },
          { name: 'rev', unit: 'rev', loop: { target: 'impl', limit: 1, acceptCondition: [FAIL] } },
        ]),
      ],
    );
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    const state = h.events.find(
      (e) => e.type === 'mission.state' && e.state === 'needs_attention',
    )!;
    expect(state).toMatchObject({ cause: 'loop_limit', slot: 'rev' });
    expect(state.type === 'mission.state' && state.failedChecks).toHaveLength(2);
    expect(h.events.some((e) => e.type === 'slot.done' && e.slot === 'rev')).toBe(false);
    await h.registry.stop(id);
  });

  it('forwards a sign of life as agent.activity without a transcript entry', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', [
      { activity: { phase: 'thinking' } },
      { activity: { phase: 'tool', detail: 'Read' } },
      { text: 'done' },
      { result: { output: 'ok' } },
    ]);
    await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const activity = h.events.filter((e) => e.type === 'agent.activity');
    expect(activity.map((e) => (e.type === 'agent.activity' ? e.payload : null))).toEqual([
      { type: 'activity', phase: 'thinking' },
      { type: 'activity', phase: 'tool', detail: 'Read' },
    ]);
    expect(activity.every((e) => e.type === 'agent.activity' && e.slot === 'a')).toBe(true);
  });

  it("forwards the Core's signs of life as agent.activity of the slot core and ends each call with core.idle", async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('core', 'core', (call) => [
      { activity: { phase: 'thinking' } },
      { text: 'The Core thinks aloud.' },
      ...defaultCoreScript(call),
    ]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const mission = h.events.filter((e) => e.missionId === id);
    const coreActivity = mission.filter((e) => e.type === 'agent.activity' && e.slot === 'core');
    const calls = h.engine.callsFor('core', 'core').length;
    expect(calls).toBeGreaterThan(0);
    expect(coreActivity).toHaveLength(calls);
    expect(coreActivity[0]).toMatchObject({ payload: { type: 'activity', phase: 'thinking' } });
    expect(mission.filter((e) => e.type === 'core.idle')).toHaveLength(calls);
    // The Core's text is not reported: it has no transcript of its own.
    expect(mission.some((e) => e.type === 'agent.text' && e.slot === 'core')).toBe(false);
    expect(mission.at(-1)?.type).toBe('mission.completed');
  });

  it('leaves early through an Exit Point whose Exit Condition holds', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS])],
      [
        linear([
          { name: 'a', unit: 'a', exitPoint: true, exitCondition: [PASS] },
          { name: 'b', unit: 'b' },
        ]),
      ],
    );
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(h.events.filter((e) => e.type === 'slot.started').map((e) => e.slot)).toEqual(['a']);
    expect(h.registry.get(id)?.result?.exitSlot).toBe('a');
  });

  it('continues past an Exit Point whose Exit Condition fails and reports the last Exit Condition failing', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS])],
      [
        linear([
          { name: 'a', unit: 'a', exitPoint: true, exitCondition: [FAIL] },
          { name: 'b', unit: 'b', exitCondition: [FAIL] },
        ]),
      ],
    );
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(h.events.filter((e) => e.type === 'slot.started').map((e) => e.slot)).toEqual([
      'a',
      'b',
    ]);
    const state = h.events.find(
      (e) => e.type === 'mission.state' && e.state === 'needs_attention',
    )!;
    expect(state).toMatchObject({ cause: 'last_exit_condition_failed', slot: 'b' });
    await h.registry.stop(id);
  });

  it('gives a Slot Output only to Slots that name it', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS]), unit('c', [PASS])],
      [
        linear([
          { name: 'a', unit: 'a' },
          { name: 'b', unit: 'b', context: { slotOutputs: ['a'], gitConventions: true } },
          { name: 'c', unit: 'c' },
        ]),
      ],
    );
    await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const bundleOf = (slot: string) =>
      (
        coreCallInput(composeCalls(h!.engine, slot)[0]!.prompt) as {
          bundle: {
            slotOutputs: unknown[];
            taskDocuments: string[];
            gitConventions: string | null;
          };
        }
      ).bundle;
    expect(bundleOf('b').slotOutputs).toEqual([{ slotName: 'a', output: handedOver('a output') }]);
    expect(bundleOf('c').slotOutputs).toEqual([]);
    // the folder's files are listed, not the folder itself
    expect(bundleOf('b').taskDocuments).toEqual([join(h.taskDir, 'SPEC.md')]);
    expect(bundleOf('b').gitConventions).toContain('Branch convention: feature/');
    expect(bundleOf('c').gitConventions).toBeNull();
  });

  it('waits at a Human Checkpoint and records the answers', async () => {
    h = await harness(
      [unit('a', [PASS], { mayAskCommander: true }), unit('b', [PASS])],
      [
        linear([
          { name: 'a', unit: 'a' },
          { name: 'b', unit: 'b' },
        ]),
      ],
    );
    h.engine.script('pilot', 'a', [
      { text: 'thinking' },
      {
        question: [
          {
            question: 'Which DB?',
            header: 'DB',
            options: [{ label: 'Postgres', description: '' }],
            multiSelect: false,
          },
        ],
      },
      { result: { output: 'a done' } },
    ]);
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_owner');
    const asked = h.events.find((e) => e.type === 'question.asked')!;
    expect(asked).toMatchObject({ slot: 'a' });
    expect(h.registry.get(id)?.pendingQuestion?.slot).toBe('a');
    expect(h.engine.callsFor('pilot', 'a')[0]?.spec.allowQuestions).toBe(true);
    const questionId = asked.type === 'question.asked' ? asked.questionId : '';
    expect(() => h!.registry.answer(id, 'wrong', {})).toThrow(MissionStateError);
    h.registry.answer(id, questionId, { 'Which DB?': 'Postgres' });
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(h.events.find((e) => e.type === 'question.answered')).toMatchObject({
      slot: 'a',
      questionId,
      answers: { 'Which DB?': 'Postgres' },
    });
    expect(h.engine.callsFor('pilot', 'a')[0]?.answers).toEqual([{ 'Which DB?': 'Postgres' }]);
    expect(h.registry.get(id)?.pendingQuestion).toBeUndefined();
  });

  it('respects the per-Mission mayAskCommander toggles', async () => {
    h = await harness(
      [unit('a', [PASS], { mayAskCommander: true })],
      [linear([{ name: 'a', unit: 'a' }])],
    );
    await h.start('feature', { toggles: { a: false } });
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(h.engine.callsFor('pilot', 'a')[0]?.spec.allowQuestions).toBe(false);
  });

  it('stops while a Pilot is running, while waiting for the Commander, and in Needs Attention', async () => {
    h = await harness(
      [unit('a', [PASS], { mayAskCommander: true }), unit('b', [FAIL])],
      [
        linear(
          [
            { name: 'a', unit: 'a' },
            { name: 'b', unit: 'b' },
          ],
          'feature',
        ),
        linear([{ name: 'b', unit: 'b' }], 'failing'),
      ],
    );
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0
        ? [{ text: 'busy' }, { wait: gate }, { result: { output: 'never' } }]
        : [
            { question: [{ question: 'q', header: 'h', options: [], multiSelect: false }] },
            { result: { output: 'never' } },
          ],
    );
    // running
    const running = await h.start();
    await h.waitFor((es) => es.some((e) => e.missionId === running && e.type === 'agent.text'));
    await h.registry.stop(running);
    expect(h.registry.get(running)?.summary.state).toBe('stopped');
    expect(
      h.events
        .filter((e) => e.missionId === running)
        .map((e) => e.type)
        .at(-1),
    ).toBe('mission.stopped');
    expect(h.engine.callsFor('pilot', 'a')[0]?.interrupted).toBe(true);
    expect(h.registry.isCheckoutBusy(h.repo.clonePath)).toBeNull();
    release();
    // waiting for the Commander
    const waiting = await h.start();
    await h.waitForState(waiting, 'waiting_for_owner');
    await h.registry.stop(waiting);
    expect(h.registry.get(waiting)?.summary.state).toBe('stopped');
    expect(h.engine.callsFor('pilot', 'a')[1]?.dismissed).toBe(true);
    // needs attention
    const attention = await h.start('failing');
    await h.waitForState(attention, 'needs_attention');
    await h.registry.stop(attention);
    expect(h.registry.get(attention)?.summary.state).toBe('stopped');
    expect(() => h!.registry.retry(attention)).toThrow(MissionStateError);
    expect(h.registry.list()).toHaveLength(3);
  });

  it('refuses a busy Checkout and runs two Missions in two Checkouts concurrently', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'a', [{ wait: gate }, { result: { output: 'ok' } }]);
    const worktree = join(h.repo.root, 'wt');
    await h.repo.git(['worktree', 'add', '-q', '-b', 'feature/wt', worktree]);
    const first = await h.start();
    await expect(h.start()).rejects.toBeInstanceOf(WorkspaceBusyError);
    const second = await h.start('feature', { checkoutPath: worktree });
    expect(h.registry.get(second)?.summary.workspace.branch).toBe('feature/wt');
    const checkouts = (await h.registry.listCheckouts('my-app'))!;
    expect(checkouts.map((c) => c.busyMissionId)).toEqual([first, second]);
    release();
    await h.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 2);
    await expect(h.start('feature', { checkoutPath: '/nowhere' })).rejects.toBeInstanceOf(
      MissionStartError,
    );
    await expect(h.start('feature', { checkoutPath: null })).rejects.toMatchObject({
      issues: [{ field: 'checkoutPath', message: 'Pick a Checkout' }],
    });
    // a failed start leaves no Mission folder behind; the two Completed ones keep theirs until Dismiss
    expect((await readdir(join(h.home, 'missions'))).sort()).toEqual(
      ['active.json', first, second].sort(),
    );
    await expect(h.start('missing')).rejects.toMatchObject({ issues: [{ field: 'assembly' }] });
    await expect(h.start('feature', { workItemId: 'has space' })).rejects.toMatchObject({
      issues: [{ field: 'workItemId' }],
    });
  });

  it('runs host Checks: pr_exists, pr_no_open_comments and ci_green with a timeout', async () => {
    h = await harness(
      [
        unit('pub', [{ kind: 'pr_exists' }]),
        unit('rev', [{ kind: 'pr_no_open_comments' }, { kind: 'ci_green' }]),
      ],
      [
        linear([
          { name: 'pub', unit: 'pub' },
          { name: 'rev', unit: 'rev', attemptLimit: 1 },
        ]),
      ],
    );
    h.engine.script('pilot', 'pub', (call) =>
      call.index === 0
        ? [
            {
              shell:
                'git checkout -q -b feature/pr && echo x > x.txt && git add x.txt && git commit -q -m x',
            },
            { result: { output: 'pushed' } },
          ]
        : [{ result: { output: 'pushed again' } }],
    );
    const id = await h.start();
    // pub's Done Condition pr_exists fails until the host knows a PR: Attempt 2 after seeding
    await h.waitFor((es) =>
      es.some((e) => e.type === 'check.evaluated' && e.slot === 'pub' && !e.holds),
    );
    const pr = h.host.seedPullRequest('feature/pr', { ci: 'pending', unresolvedThreads: 1 });
    await h.waitFor((es) => es.some((e) => e.type === 'slot.done' && e.slot === 'pub'));
    expect(h.registry.get(id)?.summary.workspace.branch).toBe('feature/pr');
    await h.waitFor((es) =>
      es.some(
        (e) =>
          e.type === 'check.evaluated' &&
          e.slot === 'rev' &&
          e.check.kind === 'pr_no_open_comments' &&
          !e.holds,
      ),
    );
    await h.waitForState(id, 'needs_attention');
    expect(h.registry.get(id)?.attention?.cause).toBe('attempt_limit');
    h.host.setUnresolvedThreads(pr.number, 0);
    // Retry: comments resolved, CI pending forever → ci_timeout (timeout shortened through the registry)
    h.registry.retry(id);
    await h.waitFor(
      (es) =>
        es.filter((e) => e.type === 'mission.state' && e.state === 'needs_attention').length === 2,
    );
    expect(h.registry.get(id)?.attention?.cause).toBe('ci_timeout');
    h.host.setCiStatus(pr.number, 'success');
    h.registry.retry(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(h.registry.get(id)?.summary.pr).toEqual({ number: pr.number, url: pr.url });
    expect(h.registry.get(id)?.result?.pr).toEqual({ number: pr.number, url: pr.url });
  });

  it('sends a conflicting Pull Request back to the Loop target with pr_mergeable', async () => {
    h = await harness(
      [
        unit('impl', [PASS]),
        unit('pub', [
          { kind: 'pr_exists' },
          { kind: 'pr_mergeable' },
          { kind: 'ci_green' },
          { kind: 'pr_mergeable' },
        ]),
      ],
      [
        linear([
          { name: 'impl', unit: 'impl' },
          { name: 'pub', unit: 'pub', loop: { target: 'impl', limit: 3 } },
        ]),
      ],
    );
    const pr = h.host.seedPullRequest('feature/merge', { ci: 'success', merge: 'conflicting' });
    h.engine.script('pilot', 'impl', (call) => {
      if (call.index === 0) {
        return [
          {
            shell:
              'git checkout -q -b feature/merge && echo x > x.txt && git add x.txt && git commit -q -m x',
          },
          { result: { output: 'implemented' } },
        ];
      }
      h!.host.setMergeStatus(pr.number, 'mergeable');
      return [{ result: { output: 'merged the base branch' } }];
    });
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const mergeable = h.events.filter(
      (e) => e.type === 'check.evaluated' && e.check.kind === 'pr_mergeable',
    );
    expect(mergeable.map((e) => e.type === 'check.evaluated' && e.holds)).toEqual([
      false,
      true,
      true,
    ]);
    const started = h.events.filter((e) => e.type === 'slot.started');
    expect(started.map((e) => (e.type === 'slot.started' ? e.slot : ''))).toEqual([
      'impl',
      'pub',
      'impl',
      'pub',
    ]);
    expect(h.registry.get(id)?.summary.state).toBe('completed');
  });

  it('shows questions asked at once one at a time and loses none of them', async () => {
    h = await harness(
      [unit('a', [PASS], { mayAskCommander: true })],
      [linear([{ name: 'a', unit: 'a' }])],
    );
    const q = (text: string): Question => ({
      question: text,
      header: 'h',
      options: [{ label: 'yes', description: '' }],
      multiSelect: false,
    });
    h.engine.script('pilot', 'a', [
      { questionsAtOnce: [[q('first?')], [q('second?')]] },
      { result: { output: 'a done' } },
    ]);
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_owner');
    const first = h.registry.get(id)?.pendingQuestion;
    expect(first?.questions[0]?.question).toBe('first?');
    const asked = () => h!.events.filter((e) => e.type === 'question.asked');
    expect(asked()).toHaveLength(1);
    h.registry.answer(id, first!.id, { 'first?': 'yes' });
    // The second question is shown right away; the Mission never went back to running.
    const second = h.registry.get(id)?.pendingQuestion;
    expect(second?.questions[0]?.question).toBe('second?');
    expect(h.registry.get(id)?.summary.state).toBe('waiting_for_owner');
    expect(asked()).toHaveLength(2);
    expect(() => h!.registry.answer(id, first!.id, {})).toThrow(MissionStateError);
    h.registry.answer(id, second!.id, { 'second?': 'yes' });
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(h.engine.callsFor('pilot', 'a')[0]?.answers).toEqual([
      { 'first?': 'yes' },
      { 'second?': 'yes' },
    ]);
  });

  it('treats an empty Pilot result as an Engine error, not as a failed Check', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0 ? [{ result: { output: '  \n' } }] : [{ result: { output: 'ok' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(h.registry.get(id)?.attention).toMatchObject({ cause: 'engine_error', slot: 'a' });
    expect(h.registry.get(id)?.attention?.reason).toContain('without any output');
    const slotA = h.registry.get(id)?.slots.find((s) => s.name === 'a');
    expect(slotA?.checkResults).toEqual([]);
    h.registry.retry(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
  });

  it('goes to Needs Attention on an Engine error and on a malformed Core output', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0 ? [{ error: 'boom' }] : [{ result: { output: 'ok' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(h.registry.get(id)?.attention).toMatchObject({ cause: 'engine_error', slot: 'a' });
    expect(h.registry.get(id)?.attention?.reason).toContain('boom');
    h.registry.retry(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));

    const steps: FakeStep[] = [{ result: { structured: { nonsense: true } } }];
    h.engine.script('core', 'core', (call) =>
      coreCallName(call.prompt) === 'composeSlotPrompt'
        ? steps
        : (h!.engine.defaultCoreScript as (c: FakeCall) => FakeStep[])(call),
    );
    const second = await h.start();
    await h.waitForState(second, 'needs_attention');
    expect(h.registry.get(second)?.attention?.reason).toContain('malformed');
    await h.registry.stop(second);
  });

  it('keeps working on a pre-existing feature branch', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    await h.repo.git(['checkout', '-q', '-b', 'feature/existing']);
    h.engine.script('pilot', 'a', [
      { shell: 'echo y > y.txt && git add y.txt && git commit -q -m y' },
      { result: { output: 'ok' } },
    ]);
    const id = await h.start();
    expect(h.registry.get(id)?.summary.workspace.branch).toBe('feature/existing');
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect((await h.repo.git(['log', '--oneline'])).split('\n').filter(Boolean)).toHaveLength(2);
  });

  it('marks interrupted Missions from the ledger, keeps terminal Missions until Dismiss', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'a', [{ text: 'busy' }, { wait: gate }, { result: { output: 'ok' } }]);
    const running = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text'));
    await expect(h.registry.dismiss(running)).rejects.toMatchObject({ reason: 'not_finished' });
    // Two registries never share a home outside this test: let the first one finish writing.
    await h.registry.flush();

    // "restart": a new registry on the same home sees the leftover ledger entry
    const restarted = new MissionRegistry({
      home: h.home,
      engine: h.engine,
      host: h.host,
      git: new RealGitClient(),
    });
    const recovered = await restarted.recoverInterrupted();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({
      id: running,
      state: 'stopped',
      note: 'interrupted',
      currentSlot: null,
    });
    const detail = restarted.get(running)!;
    expect(detail.transcriptLost).toBe(true);
    expect(detail.assembly.name).toBe('feature');
    expect(detail.slots.map((s) => s.name)).toEqual(['a', 'core']);
    expect(restarted.isCheckoutBusy(h.repo.clonePath)).toBeNull();
    const dismissed: MissionEvent[] = [];
    restarted.events.onAny((e) => dismissed.push(e));
    await restarted.dismiss(running);
    expect(dismissed).toEqual([{ type: 'mission.dismissed', missionId: running, seq: 1 }]);
    expect(restarted.list()).toEqual([]);
    expect(await restarted.recoverInterrupted()).toEqual([]);

    release();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(h.registry.list().map((m) => m.state)).toEqual(['completed']);
    await h.registry.dismiss(running);
    expect(h.registry.list()).toEqual([]);
    expect(h.events.at(-1)).toMatchObject({ type: 'mission.dismissed', missionId: running });
  });
});

describe('Runner scenarios on a folder and on no folder', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const judgeInputs = (engine: FakeEngine) =>
    engine
      .callsFor('core', 'core')
      .filter((c) => coreCallName(c.prompt) === 'judge')
      .map((c) => coreCallInput(c.prompt) as { diffSummary: string | null });

  it('completes a none Mission with command and llm_judgment Checks, judged without a diff', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [{ kind: 'llm_judgment', criterion: 'BRIEF.md exists.' }])],
      [
        linear([
          { name: 'a', unit: 'a' },
          { name: 'b', unit: 'b', context: { slotOutputs: ['a'] } },
        ]),
      ],
      'none',
    );
    h.engine.script('pilot', 'b', [
      { shell: 'echo brief > BRIEF.md' },
      { result: { output: 'ok' } },
    ]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const summary = h.registry.get(id)!.summary;
    expect(summary.workspace).toEqual({ kind: 'none', path: null, branch: null });
    expect(judgeInputs(h.engine).map((i) => i.diffSummary)).toEqual([null]);
    // the Mission folder is the working directory: the Pilot's file landed there
    const missionDir = join(h.home, 'missions', id);
    expect(await readFile(join(missionDir, 'BRIEF.md'), 'utf8')).toBe('brief\n');
    expect(h.engine.callsFor('pilot', 'b')[0]?.spec.cwd).toBe(missionDir);
    expect(h.engine.callsFor('pilot', 'b')[0]?.spec.guard).toMatchObject({
      cwd: missionDir,
      writeRoots: [missionDir],
      protectedBranch: null,
      taskPath: h.taskDir,
    });
    // the text Knowledge Source reaches the Core verbatim and the fragment names the folder
    const bundle = (
      coreCallInput(composeCalls(h.engine, 'a')[0]!.prompt) as {
        bundle: { knowledgeSources: unknown[]; workspace: string; gitConventions: null };
      }
    ).bundle;
    expect(bundle.knowledgeSources).toEqual([
      {
        kind: 'text',
        title: 'House style',
        text: 'Cite every claim with a dated source. Prefer primary sources over summaries.',
      },
    ]);
    expect(bundle.workspace).toContain(missionDir);
    expect(bundle.gitConventions).toBeNull();
    const report = h.engine
      .callsFor('core', 'core')
      .find((c) => coreCallName(c.prompt) === 'finalReport')!;
    expect(
      (coreCallInput(report.prompt) as { workspace: string; pr?: unknown }).workspace,
    ).toContain(missionDir);
    expect(h.events.find((e) => e.type === 'mission.completed')).toMatchObject({ pr: null });
    expect(await h.registry.listCheckouts('my-app')).toBeNull();
  });

  it('runs two none Missions at once and refuses a Checkout', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])], 'none');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'a', [{ wait: gate }, { result: { output: 'ok' } }]);
    const first = await h.start();
    const second = await h.start();
    expect(h.registry.list().map((m) => m.state)).toEqual(['running', 'running']);
    await expect(h.start('feature', { checkoutPath: h.repo.clonePath })).rejects.toMatchObject({
      issues: [{ field: 'checkoutPath' }],
    });
    release();
    await h.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 2);
    expect([first, second].every((id) => h!.registry.get(id)?.summary.state === 'completed')).toBe(
      true,
    );
  });

  it('runs a folder Mission in the folder, refuses a second one while it runs, and allows one after it stopped', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])], 'folder', {
      knowledgeSources: [{ path: 'conventions.md' }],
    });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'a', [
      { shell: 'echo notes > NOTES.md' },
      { wait: gate },
      { result: { output: 'ok' } },
    ]);
    const first = await h.start();
    expect(h.registry.get(first)?.summary.workspace).toEqual({
      kind: 'folder',
      path: h.folder,
      branch: null,
    });
    await h.waitFor((es) => es.some((e) => e.type === 'agent.tool_result'));
    expect(await readFile(join(h.folder, 'NOTES.md'), 'utf8')).toBe('notes\n');
    await expect(h.start()).rejects.toBeInstanceOf(WorkspaceBusyError);
    expect(h.registry.isCheckoutBusy(h.folder)).toBe(first);
    // a relative Knowledge Source resolves against the folder
    const bundle = (
      coreCallInput(composeCalls(h.engine, 'a')[0]!.prompt) as {
        bundle: { knowledgeSources: unknown[]; workspace: string };
      }
    ).bundle;
    expect(bundle.knowledgeSources).toEqual([
      { kind: 'path', path: join(h.folder, 'conventions.md') },
    ]);
    expect(bundle.workspace).toContain(h.folder);
    await h.registry.stop(first);
    expect(h.registry.isCheckoutBusy(h.folder)).toBeNull();
    release();
    const second = await h.start();
    await h.waitFor((es) =>
      es.some((e) => e.type === 'mission.completed' && e.missionId === second),
    );
    await expect(h.start('feature', { checkoutPath: h.folder })).rejects.toMatchObject({
      issues: [{ field: 'checkoutPath' }],
    });
  });

  it('reads ~ in a Task location as the home folder', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])], 'none');
    const missing = `suptron-no-such-task-${Date.now()}`;
    await expect(
      h.start('feature', { task: { kind: 'path', path: `~/${missing}` } }),
    ).rejects.toMatchObject({
      issues: [{ field: 'taskPath', message: expect.stringContaining(join(homedir(), missing)) }],
    });
  });

  it('refuses to start on a folder that does not exist', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])], 'folder', {
      workspace: { kind: 'folder', path: '/nowhere/at/all' },
    });
    await expect(h.start()).rejects.toMatchObject({
      issues: [{ field: 'workspace', message: expect.stringContaining('/nowhere/at/all') }],
    });
    expect(await readdir(join(h.home, 'missions')).catch(() => [])).toEqual([]);
  });

  it('refuses to start while an Outer Folder is missing and gives the Pilots the list', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])], 'none', {
      outerFolders: ['/nowhere/notes'],
    });
    await expect(h.start()).rejects.toMatchObject({
      issues: [{ field: 'outerFolders', message: expect.stringContaining('/nowhere/notes') }],
    });
    await cleanup(h);

    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])], 'none');
    const notes = h.folder;
    await writeHome(h.home, {
      units: [unit('a', [PASS])],
      projects: [
        {
          profile: { ...noneProfile('my-app'), outerFolders: [notes] },
          assemblies: [linear([{ name: 'a', unit: 'a' }])],
        },
      ],
    });
    const id = await h.start();
    await h.waitForState(id, 'completed');
    expect(h.engine.callsFor('pilot', 'a')[0]!.spec.guard.outerFolders).toEqual([notes]);
  });
});

describe('Runner scenarios with Core Resolutions', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const JUDGED: Check = { kind: 'llm_judgment', criterion: 'The document is complete.' };

  interface ResolveInput {
    cause: string;
    mayAccept: boolean;
    mayRetry: boolean;
    resolutionsLeft: number;
    detail?: string;
    slotOutput?: string;
  }

  /** Scripts the named Core calls; every other call keeps the default answer. */
  function scriptCore(
    engine: FakeEngine,
    answers: Partial<Record<'judge' | 'resolveAttention', (nth: number) => object>>,
  ) {
    const counts = new Map<string, number>();
    engine.script('core', 'core', (call) => {
      const name = coreCallName(call.prompt) as 'judge' | 'resolveAttention';
      const answer = answers[name];
      if (!answer) return (engine.defaultCoreScript as (c: FakeCall) => FakeStep[])(call);
      const nth = counts.get(name) ?? 0;
      counts.set(name, nth + 1);
      return [{ result: { structured: answer(nth) } }];
    });
  }

  const resolveInputs = (engine: FakeEngine): ResolveInput[] =>
    engine
      .callsFor('core', 'core')
      .filter((c) => coreCallName(c.prompt) === 'resolveAttention')
      .map((c) => coreCallInput(c.prompt) as ResolveInput);

  const attempts = (events: MissionEvent[]) =>
    events.flatMap((e) => (e.type === 'slot.started' ? [e.attempt] : []));

  const attentionCount = (events: MissionEvent[]) =>
    events.filter((e) => e.type === 'mission.state' && e.state === 'needs_attention').length;

  const failing = () => ({ holds: false, reason: 'One entry lacks a source.' });

  it('gives the Pilot one more Attempt with the Core note instead of Needs Attention', async () => {
    h = await harness([unit('a', [JUDGED])], [linear([{ name: 'a', unit: 'a' }])], 'none');
    scriptCore(h.engine, {
      judge: (nth) => (nth < 2 ? failing() : { holds: true, reason: 'Complete.' }),
      resolveAttention: () => ({
        decision: 'retry',
        reason: 'One entry is left; dropping it is within the Task.',
        note: 'Drop the unsourced entry.',
      }),
    });
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));

    expect(attentionCount(h.events)).toBe(0);
    expect(attempts(h.events)).toEqual([1, 2, 3]);
    expect(resolveInputs(h.engine)).toMatchObject([
      { cause: 'attempt_limit', mayAccept: true, mayRetry: true, resolutionsLeft: 2 },
    ]);
    // the Core's note reaches the Pilot under the Core's name; the transcript has it with the Resolution
    const third = h.events.filter((e) => e.type === 'slot.started')[2]!;
    expect(third).not.toHaveProperty('note');
    expect(
      (coreCallInput(composeCalls(h.engine, 'a')[2]!.prompt) as { feedback: object }).feedback,
    ).toMatchObject({ note: 'Drop the unsourced entry.', noteFrom: 'core' });
    const resolution = {
      cause: 'attempt_limit',
      decision: 'retry',
      note: 'Drop the unsourced entry.',
    };
    expect(h.events.find((e) => e.type === 'core.resolved')).toMatchObject({
      slot: 'a',
      resolution,
    });
    // the final report is written from records that carry the Resolution
    const report = h.engine
      .callsFor('core', 'core')
      .find((c) => coreCallName(c.prompt) === 'finalReport')!;
    expect(
      (coreCallInput(report.prompt) as { slots: { resolutions?: object[] }[] }).slots[0]
        ?.resolutions,
    ).toMatchObject([resolution]);
    expect(h.registry.get(id)?.slots[0]?.resolutions).toHaveLength(1);
  });

  it('accepts a failed judgment as an open point and moves on', async () => {
    h = await harness(
      [unit('a', [JUDGED]), unit('b', [PASS])],
      [
        linear([
          { name: 'a', unit: 'a' },
          { name: 'b', unit: 'b', context: { slotOutputs: ['a'] } },
        ]),
      ],
      'none',
    );
    scriptCore(h.engine, {
      judge: failing,
      resolveAttention: () => ({ decision: 'accept', reason: 'One entry of seventy is open.' }),
    });
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));

    expect(attentionCount(h.events)).toBe(0);
    expect(h.events.flatMap((e) => (e.type === 'slot.started' ? [e.slot] : []))).toEqual([
      'a',
      'a',
      'b',
    ]);
    const slotA = h.registry.get(id)!.slots[0]!;
    expect(slotA.checkResults.map((r) => r.holds)).toEqual([false]);
    expect(slotA.resolutions).toMatchObject([
      { decision: 'accept', failedChecks: [{ holds: false }] },
    ]);
    expect(slotA.resolutions?.[0]).not.toHaveProperty('note');
    // the accepted Slot Output reaches the Slot that names it
    const bundle = coreCallInput(composeCalls(h.engine, 'b')[0]!.prompt) as {
      bundle: { slotOutputs: { slotName: string }[] };
    };
    expect(bundle.bundle.slotOutputs.map((o) => o.slotName)).toEqual(['a']);
  });

  it('accepts at the Loop limit when the looping Slot fails a judgment', async () => {
    h = await harness(
      [unit('w', [PASS]), unit('r', [JUDGED])],
      [
        linear([
          { name: 'w', unit: 'w' },
          { name: 'r', unit: 'r', loop: { target: 'w', limit: 1 } },
        ]),
      ],
      'none',
    );
    scriptCore(h.engine, {
      judge: failing,
      resolveAttention: () => ({ decision: 'accept', reason: 'The finding is cosmetic.' }),
    });
    await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(attentionCount(h.events)).toBe(0);
    expect(resolveInputs(h.engine)).toMatchObject([{ cause: 'loop_limit', mayAccept: true }]);
  });

  it('never lets the Core accept a Check that is not a judgment', async () => {
    h = await harness([unit('a', [FAIL])], [linear([{ name: 'a', unit: 'a' }])]);
    scriptCore(h.engine, {
      resolveAttention: () => ({ decision: 'accept', reason: 'Close enough.' }),
    });
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(resolveInputs(h.engine)).toMatchObject([{ mayAccept: false }]);
    const attention = h.registry.get(id)!.attention!;
    expect(attention.cause).toBe('attempt_limit');
    expect(attention.reason).toContain('Close enough.');
    expect(attention.reason).toContain('only the Commander may');
    expect(h.events.some((e) => e.type === 'core.resolved')).toBe(false);
    await h.registry.stop(id);
  });

  it('never lets the Core accept the last Exit Condition', async () => {
    h = await harness(
      [unit('a', [PASS])],
      [linear([{ name: 'a', unit: 'a', exitCondition: [JUDGED] }])],
      'none',
    );
    scriptCore(h.engine, {
      judge: failing,
      resolveAttention: () => ({ decision: 'accept', reason: 'Close enough.' }),
    });
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(resolveInputs(h.engine)).toMatchObject([
      { cause: 'last_exit_condition_failed', mayAccept: false },
    ]);
    expect(h.registry.get(id)?.attention?.cause).toBe('last_exit_condition_failed');
    await h.registry.stop(id);
  });

  it('goes to the Commander when the Resolutions of a Slot are used up; a Retry renews them', async () => {
    h = await harness([unit('a', [FAIL])], [linear([{ name: 'a', unit: 'a' }])]);
    scriptCore(h.engine, {
      resolveAttention: (nth) => ({ decision: 'retry', reason: 'Try again.', note: `fix ${nth}` }),
    });
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(attempts(h.events)).toEqual([1, 2, 3, 4]);
    expect(resolveInputs(h.engine).map((i) => i.resolutionsLeft)).toEqual([2, 1]);
    expect(h.registry.get(id)?.attention?.reason).toContain('used its 2 Resolutions');

    h.registry.retry(id, 'my turn');
    await h.waitFor((es) => attentionCount(es) === 2);
    expect(attempts(h.events)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(resolveInputs(h.engine).map((i) => i.resolutionsLeft)).toEqual([2, 1, 2, 1]);
    await h.registry.stop(id);
  });

  it('counts the Resolutions of every Slot from zero', async () => {
    h = await harness(
      [unit('a', [JUDGED]), unit('b', [JUDGED])],
      [
        linear([
          { name: 'a', unit: 'a' },
          { name: 'b', unit: 'b' },
        ]),
      ],
      'none',
    );
    scriptCore(h.engine, {
      // each Slot fails its two Attempts and holds on the third
      judge: (nth) => (nth % 3 < 2 ? failing() : { holds: true, reason: 'Complete.' }),
      resolveAttention: () => ({ decision: 'retry', reason: 'Try again.', note: 'fix it' }),
    });
    await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(resolveInputs(h.engine).map((i) => i.resolutionsLeft)).toEqual([2, 2]);
  });

  it('lets the Core retry one Engine error and sends the second in a row to the Commander', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', [{ error: 'boom' }]);
    scriptCore(h.engine, {
      resolveAttention: () => ({ decision: 'retry', reason: 'A transient failure.' }),
    });
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(attempts(h.events)).toEqual([1, 2]);
    expect(resolveInputs(h.engine)).toMatchObject([
      { cause: 'engine_error', mayAccept: false, detail: expect.stringContaining('boom') },
    ]);
    expect(h.registry.get(id)?.attention).toMatchObject({ cause: 'engine_error' });
    expect(h.registry.get(id)?.attention?.reason).toContain('boom');
    await h.registry.stop(id);
  });

  it('gives the Core the final word when its Resolutions are used up and a judgment is all that failed', async () => {
    h = await harness([unit('a', [JUDGED])], [linear([{ name: 'a', unit: 'a' }])], 'none');
    scriptCore(h.engine, {
      judge: failing,
      resolveAttention: (nth) =>
        nth < 2
          ? { decision: 'retry', reason: 'Try again.', note: `fix ${nth}` }
          : { decision: 'accept', reason: 'One entry of seventy stays open.' },
    });
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(attentionCount(h.events)).toBe(0);
    expect(attempts(h.events)).toEqual([1, 2, 3, 4]);
    expect(resolveInputs(h.engine).map((i) => [i.mayRetry, i.resolutionsLeft])).toEqual([
      [true, 2],
      [true, 1],
      [false, 0],
    ]);
    expect(h.registry.get(id)?.slots[0]?.resolutions?.map((r) => r.decision)).toEqual([
      'retry',
      'retry',
      'accept',
    ]);
  });

  it('refuses a retry at the final word and sends the Mission to the Commander', async () => {
    const assembly = linear([{ name: 'a', unit: 'a' }]);
    assembly.core.resolutionLimit = 1;
    h = await harness([unit('a', [JUDGED])], [assembly], 'none');
    scriptCore(h.engine, {
      judge: failing,
      resolveAttention: () => ({ decision: 'retry', reason: 'One more would do.', note: 'fix' }),
    });
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(attempts(h.events)).toEqual([1, 2, 3]);
    expect(resolveInputs(h.engine).map((i) => i.mayRetry)).toEqual([true, false]);
    const reason = h.registry.get(id)!.attention!.reason;
    expect(reason).toContain('One more would do.');
    expect(reason).toContain('used its 1 Resolutions');
    expect(reason).toContain('only the Commander may');
    expect(h.events.filter((e) => e.type === 'core.resolved')).toHaveLength(1);
    await h.registry.stop(id);
  });

  describe('at the Loop limit', () => {
    const looping = (limit: number): AssemblyFile =>
      linear([
        { name: 'w', unit: 'w', memoryMode: 'persistent' },
        { name: 'r', unit: 'r', loop: { target: 'w', limit } },
      ]);

    const started = (events: MissionEvent[]) =>
      events.flatMap((e) =>
        e.type === 'slot.started' ? [[e.slot, e.loopIteration, e.loopGrantedBy]] : [],
      );

    it('grants one round on the Core retry: the target works with the note, then the looping Slot runs once', async () => {
      h = await harness([unit('w', [PASS]), unit('r', [JUDGED])], [looping(1)], 'none');
      scriptCore(h.engine, {
        judge: (nth) => (nth < 2 ? failing() : { holds: true, reason: 'Clean.' }),
        resolveAttention: () => ({
          decision: 'retry',
          reason: 'One finding is left and its fix is clear.',
          note: 'Fix the date in card 7.',
        }),
      });
      const id = await h.start();
      await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
      expect(attentionCount(h.events)).toBe(0);
      expect(started(h.events)).toEqual([
        ['w', undefined, undefined],
        ['r', undefined, undefined],
        ['w', 1, undefined],
        ['r', undefined, undefined],
        ['w', 2, 'core'],
        ['r', undefined, undefined],
      ]);
      // the target gets the last review and the Core's note as Loop feedback
      expect(
        (coreCallInput(composeCalls(h.engine, 'w')[2]!.prompt) as { feedback: object }).feedback,
      ).toMatchObject({
        kind: 'loop',
        fromSlot: 'r',
        output: handedOver('r output'),
        note: 'Fix the date in card 7.',
        noteFrom: 'core',
      });
      expect(h.registry.get(id)!.slots.find((s) => s.name === 'r')?.loops).toBe(2);
    });

    it('returns to the Core at once when the granted round fails, and gives it the final word after its Resolutions', async () => {
      h = await harness([unit('w', [PASS]), unit('r', [JUDGED])], [looping(1)], 'none');
      scriptCore(h.engine, {
        judge: failing,
        resolveAttention: (nth) =>
          nth < 2
            ? { decision: 'retry', reason: 'Try again.', note: `fix ${nth}` }
            : { decision: 'accept', reason: 'The finding is cosmetic.' },
      });
      await h.start();
      await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
      // one round inside the limit, two granted; the looping Slot ran once after each
      expect(started(h.events).filter(([slot]) => slot === 'w')).toEqual([
        ['w', undefined, undefined],
        ['w', 1, undefined],
        ['w', 2, 'core'],
        ['w', 3, 'core'],
      ]);
      expect(h.events.filter((e) => e.type === 'slot.started' && e.slot === 'r')).toHaveLength(4);
      expect(resolveInputs(h.engine).map((i) => [i.cause, i.mayRetry, i.resolutionsLeft])).toEqual([
        ['loop_limit', true, 2],
        ['loop_limit', true, 1],
        ['loop_limit', false, 0],
      ]);
    });

    it("sends the Commander's Retry down the same path, with their note", async () => {
      h = await harness([unit('w', [PASS]), unit('r', [FAIL])], [looping(1)]);
      const id = await h.start();
      await h.waitForState(id, 'needs_attention');
      expect(h.registry.get(id)?.attention?.cause).toBe('loop_limit');
      h.registry.retry(id, 'rewrite the intro');
      await h.waitFor((es) => attentionCount(es) === 2);
      expect(started(h.events).slice(4)).toEqual([
        ['w', 2, 'commander'],
        ['r', undefined, undefined],
      ]);
      expect(h.events.filter((e) => e.type === 'slot.started')[4]).toMatchObject({
        note: 'rewrite the intro',
      });
      expect(
        (coreCallInput(composeCalls(h.engine, 'w')[2]!.prompt) as { feedback: object }).feedback,
      ).toMatchObject({ kind: 'loop', note: 'rewrite the intro', noteFrom: 'commander' });
      await h.registry.stop(id);
    });
  });

  it('never asks the Core to decide when the Resolution limit is 0', async () => {
    const assembly = linear([{ name: 'a', unit: 'a' }]);
    assembly.core.resolutionLimit = 0;
    h = await harness([unit('a', [FAIL])], [assembly]);
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(resolveInputs(h.engine)).toEqual([]);
    expect(h.registry.get(id)?.attention?.reason).toBe(
      'The Mission needs attention: attempt_limit.',
    );
    await h.registry.stop(id);
  });
});

describe('Runner scenarios with Handovers', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  interface ResolveInput {
    cause: string;
    mayAccept: boolean;
    mayRetry: boolean;
    detail?: string;
    slotOutput?: string;
  }

  const resolveCalls = (engine: FakeEngine): FakeCall[] =>
    engine.callsFor('core', 'core').filter((c) => coreCallName(c.prompt) === 'resolveAttention');

  const resolveInputs = (engine: FakeEngine): ResolveInput[] =>
    resolveCalls(engine).map((c) => coreCallInput(c.prompt) as ResolveInput);

  /** Answers every resolveAttention call in turn; every other Core call keeps its default. */
  function scriptResolutions(engine: FakeEngine, answers: object[]) {
    engine.script('core', 'core', (call) =>
      coreCallName(call.prompt) === 'resolveAttention'
        ? [{ result: { structured: answers[resolveCalls(engine).length - 1] ?? answers.at(-1) } }]
        : (engine.defaultCoreScript as (c: FakeCall) => FakeStep[])(call),
    );
  }

  const checksOf = (events: MissionEvent[], slot: string) =>
    events.filter((e) => e.type === 'check.evaluated' && e.slot === slot);

  it('trusts a Handover that says done: the Core is not asked', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.pilot('a', '### Handover\nProduced: a.md\nOpen: nothing\n**Status:** `done`');
    await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(resolveCalls(h.engine)).toEqual([]);
    // every Pilot is told how to hand over, after its own Instructions
    expect(h.engine.callsFor('pilot', 'a')[0]?.spec.systemPrompt.instructions).toBe(
      withHandover('Instructions of a'),
    );
  });

  it('asks the Core about an open Handover and retries the Slot with its note', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', (call) => [
      {
        result: {
          output: 'Open: one entry has no source',
          handover: call.index === 0 ? 'open' : 'done',
        },
      },
    ]);
    scriptResolutions(h.engine, [
      { decision: 'retry', reason: 'A source can be found.', note: 'Find the source or drop it.' },
    ]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(resolveInputs(h.engine)).toMatchObject([
      {
        cause: 'handover_not_done',
        mayAccept: true,
        mayRetry: true,
        detail: 'The Pilot handed over with Status "open".',
        slotOutput: handedOver('Open: one entry has no source', 'open'),
      },
    ]);
    // the open Attempt never reached its Done Condition
    expect(checksOf(h.events, 'a')).toHaveLength(1);
    expect(
      (coreCallInput(composeCalls(h.engine, 'a')[1]!.prompt) as { feedback: object }).feedback,
    ).toMatchObject({ kind: 'attempt', note: 'Find the source or drop it.', noteFrom: 'core' });
    expect(h.registry.get(id)?.slots[0]?.resolutions).toMatchObject([
      { cause: 'handover_not_done', decision: 'retry' },
    ]);
  });

  it('accepts an open Handover and still runs the Done Condition', async () => {
    h = await harness([unit('a', [FAIL])], [linear([{ name: 'a', unit: 'a', attemptLimit: 1 }])]);
    h.engine.script('pilot', 'a', [{ result: { output: 'Open: a typo', handover: 'open' } }]);
    scriptResolutions(h.engine, [
      { decision: 'accept', reason: 'A typo does not matter here.' },
      { decision: 'commander', reason: 'The command fails.' },
    ]);
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(resolveInputs(h.engine).map((i) => i.cause)).toEqual([
      'handover_not_done',
      'attempt_limit',
    ]);
    expect(checksOf(h.events, 'a')).toHaveLength(1);
    expect(h.registry.get(id)?.attention?.cause).toBe('attempt_limit');
    expect(h.registry.get(id)?.slots[0]?.resolutions).toMatchObject([
      { cause: 'handover_not_done', decision: 'accept', failedChecks: [] },
    ]);
    await h.registry.stop(id);
  });

  it('sends a failed Handover to the Commander when the Core says so', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', [{ result: { output: 'No access.', handover: 'failed' } }]);
    scriptResolutions(h.engine, [{ decision: 'commander', reason: 'The Pilot has no access.' }]);
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    const attention = h.registry.get(id)!.attention!;
    expect(attention).toMatchObject({ cause: 'handover_not_done', slot: 'a', failedChecks: [] });
    expect(attention.reason).toContain('The Pilot has no access.');
    expect(attention.reason).toContain('Status "failed"');
    expect(checksOf(h.events, 'a')).toEqual([]);
    await h.registry.stop(id);
  });

  it('treats a Slot Output without a Status line as a Handover that is not done', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', [{ result: { output: 'All written.', handover: null } }]);
    scriptResolutions(h.engine, [{ decision: 'accept', reason: 'The files are there.' }]);
    await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(resolveInputs(h.engine)).toMatchObject([
      {
        cause: 'handover_not_done',
        detail: 'The Slot Output ends without a Handover Status line.',
        slotOutput: 'All written.',
      },
    ]);
  });

  it('gives the Core the final word on a Handover that stays open', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', [{ result: { output: 'Open: a gap', handover: 'open' } }]);
    scriptResolutions(h.engine, [
      { decision: 'retry', reason: 'Try again.', note: 'close the gap' },
      { decision: 'retry', reason: 'Try again.', note: 'close the gap' },
      { decision: 'accept', reason: 'The gap is minor.' },
    ]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(resolveInputs(h.engine).map((i) => i.mayRetry)).toEqual([true, true, false]);
    expect(h.events.filter((e) => e.type === 'slot.started')).toHaveLength(3);
    expect(h.registry.get(id)?.slots[0]?.resolutions?.map((r) => r.decision)).toEqual([
      'retry',
      'retry',
      'accept',
    ]);
  });

  it('waits for the Commander on an open Handover when the Resolution limit is 0', async () => {
    const assembly = linear([{ name: 'a', unit: 'a' }]);
    assembly.core.resolutionLimit = 0;
    h = await harness([unit('a', [PASS])], [assembly]);
    h.engine.script('pilot', 'a', (call) => [
      { result: { output: 'Open: a gap', handover: call.index === 0 ? 'open' : 'done' } },
    ]);
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(resolveCalls(h.engine)).toEqual([]);
    expect(h.registry.get(id)?.attention?.reason).toContain('Status "open"');
    h.registry.retry(id, 'close it');
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
  });
});

describe('Runner scenarios with Resume', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const twoSlots = () =>
    linear([
      { name: 'a', unit: 'a' },
      { name: 'b', unit: 'b', context: { slotOutputs: ['a'] } },
    ]);

  /** A second registry on the same home: what the server is after a restart. */
  const restart = (harness: Harness) => {
    const registry = new MissionRegistry({
      home: harness.home,
      engine: harness.engine,
      host: harness.host,
      git: new RealGitClient(),
    });
    registry.events.onAny((e) => harness.events.push(e));
    return registry;
  };

  /** `b` hangs in its first turn and answers in every later one. */
  function hangFirstTurnOfB(engine: FakeEngine): () => void {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    engine.script('pilot', 'b', (call) =>
      call.index === 0
        ? [{ text: 'busy' }, { wait: gate }, { result: { output: 'never' } }]
        : [{ result: { output: 'b done' } }],
    );
    return release;
  }

  const composeInput = (engine: FakeEngine, slot: string, nth: number) =>
    coreCallInput(composeCalls(engine, slot)[nth]!.prompt) as {
      interrupted?: true;
      bundle: { slotOutputs: { slotName: string; output: string }[] };
    };

  it('resumes a Mission stopped by hand at the Slot it stood at, in the session of the interrupted Attempt', async () => {
    h = await harness([unit('a', [PASS]), unit('b', [PASS])], [twoSlots()]);
    const release = hangFirstTurnOfB(h.engine);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'b'));
    await expect(h.registry.resume(id)).rejects.toMatchObject({ reason: 'not_stopped' });
    await h.registry.stop(id);
    release();
    expect(h.registry.get(id)).toMatchObject({ resumable: true, transcriptLost: false });
    const costBefore = h.registry.get(id)!.summary.cost.usd;

    const summary = await h.registry.resume(id);
    expect(summary).toMatchObject({ id, state: 'running' });
    expect(summary.cost.usd).toBe(costBefore);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));

    expect(h.engine.callsFor('pilot', 'a')).toHaveLength(1);
    const [first, second] = h.engine.callsFor('pilot', 'b');
    expect(second!.spec.resumeSessionId).toBe(first!.sessionId);
    expect(composeInput(h.engine, 'b', 0).interrupted).toBeUndefined();
    expect(composeInput(h.engine, 'b', 1)).toMatchObject({
      interrupted: true,
      bundle: { slotOutputs: [{ slotName: 'a', output: handedOver('a output') }] },
    });
    const started = h.events.flatMap((e) => (e.type === 'slot.started' ? [e] : []));
    expect(started.map((e) => [e.slot, e.attempt, e.note])).toEqual([
      ['a', 1, undefined],
      ['b', 1, undefined],
      ['b', 2, RESUME_NOTE],
    ]);
    expect(h.types(id)).toContain('mission.resumed');
    expect(h.registry.get(id)!.summary.cost.usd).toBeGreaterThan(costBefore);
  });

  it('resumes an interrupted Mission after a restart on the stored snapshot, the Core in its session', async () => {
    h = await harness([unit('a', [PASS]), unit('b', [PASS])], [twoSlots()]);
    hangFirstTurnOfB(h.engine);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'b'));
    await h.registry.flush();
    const coreSession = h.engine.callsFor('core', 'core').at(-1)!.sessionId;
    // The files on disk change after the start: a Resume must not see it.
    await writeHome(h.home, {
      units: [unit('a', [FAIL]), unit('b', [FAIL])],
      projects: [{ profile: primaryProfile(h.repo.clonePath), assemblies: [twoSlots()] }],
    });

    const restarted = restart(h);
    const [recovered] = await restarted.recoverInterrupted();
    expect(recovered).toMatchObject({ id, state: 'stopped', note: 'interrupted' });
    expect(restarted.get(id)).toMatchObject({ resumable: true, transcriptLost: true });
    // The old registry still holds the Checkout in this test; a real restart has freed it.
    await h.registry.stop(id);

    const summary = await restarted.resume(id);
    expect(summary.note).toBeUndefined();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(h.engine.callsFor('pilot', 'a')).toHaveLength(1);
    expect(h.engine.callsFor('pilot', 'b')[1]!.spec.resumeSessionId).toBe(
      h.engine.callsFor('pilot', 'b')[0]!.sessionId,
    );
    expect(composeInput(h.engine, 'b', 1).interrupted).toBe(true);
    expect(composeCalls(h.engine, 'b')[1]!.spec.resumeSessionId).toBe(coreSession);
    const detail = restarted.get(id)!;
    expect(detail.summary.state).toBe('completed');
    expect(detail.transcriptLost).toBe(true);
    expect(detail.slots.find((s) => s.name === 'a')).toMatchObject({ attempts: 1 });
    expect(detail.slots.find((s) => s.name === 'b')).toMatchObject({ attempts: 2 });
    // Completed: nothing is left to resume, so the ledger lets go of it.
    await restarted.flush();
    expect(await restart(h).recoverInterrupted()).toEqual([]);
  });

  it('keeps a Mission stopped by hand over a restart, without the interrupted note', async () => {
    h = await harness([unit('a', [PASS]), unit('b', [PASS])], [twoSlots()]);
    const release = hangFirstTurnOfB(h.engine);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'b'));
    await h.registry.stop(id);
    release();
    await h.registry.flush();

    const restarted = restart(h);
    const [recovered] = await restarted.recoverInterrupted();
    expect(recovered).toMatchObject({ id, state: 'stopped' });
    expect(recovered!.note).toBeUndefined();
    await restarted.resume(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    await restarted.flush();
  });

  it('starts a new session with the note when the session cannot be resumed', async () => {
    h = await harness([unit('a', [PASS]), unit('b', [PASS])], [twoSlots()]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'b', (call) => {
      if (call.index === 0) return [{ text: 'busy' }, { wait: gate }];
      if (call.spec.resumeSessionId !== undefined) {
        return [{ error: 'No conversation found', sessionLost: true }];
      }
      return [{ result: { output: 'b done' } }];
    });
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'b'));
    await h.registry.stop(id);
    release();
    await h.registry.resume(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const calls = h.engine.callsFor('pilot', 'b');
    expect(calls.map((c) => c.spec.resumeSessionId !== undefined)).toEqual([false, true, false]);
    expect(calls[2]!.prompt).toBe(calls[1]!.prompt);
    // One Attempt for the Resume: the lost session costs none.
    expect(h.registry.get(id)!.slots.find((s) => s.name === 'b')!.attempts).toBe(2);
  });

  it('goes on in a Loop where it stood: the round, the findings and the counts', async () => {
    h = await harness(
      [unit('impl', [PASS]), unit('rev', [FAIL])],
      [
        linear([
          { name: 'impl', unit: 'impl' },
          { name: 'rev', unit: 'rev', loop: { target: 'impl', limit: 1 } },
        ]),
      ],
    );
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'impl', (call) =>
      call.index === 1 ? [{ text: 'round 2' }, { wait: gate }] : [{ result: { output: 'impl' } }],
    );
    const id = await h.start();
    await h.waitFor((es) =>
      es.some((e) => e.type === 'agent.text' && e.payload.text === 'round 2'),
    );
    await h.registry.stop(id);
    release();
    await h.registry.resume(id);
    await h.waitForState(id, 'needs_attention');
    const input = coreCallInput(composeCalls(h.engine, 'impl')[2]!.prompt) as {
      interrupted?: true;
      feedback?: { kind: string; fromSlot: string };
    };
    expect(input).toMatchObject({ interrupted: true, feedback: { kind: 'loop', fromSlot: 'rev' } });
    // The round before the Stop still counts: the reviewer is at its Loop limit, not at round 1.
    expect(h.registry.get(id)!.attention).toMatchObject({ cause: 'loop_limit', slot: 'rev' });
    await h.registry.stop(id);
  });

  it('refuses a Resume on a busy Checkout, without the Workspace folder, and without anything to go on from', async () => {
    h = await harness([unit('a', [PASS]), unit('b', [PASS])], [twoSlots()], 'folder');
    const release = hangFirstTurnOfB(h.engine);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'b'));
    await h.registry.stop(id);
    release();

    // Another Mission took the folder meanwhile.
    let free!: () => void;
    const held = new Promise<void>((r) => (free = r));
    h.engine.script('pilot', 'a', [{ text: 'holding' }, { wait: held }, { result: {} }]);
    const other = await h.start();
    await expect(h.registry.resume(id)).rejects.toBeInstanceOf(WorkspaceBusyError);
    await h.registry.stop(other);
    free();

    await rm(h.folder, { recursive: true, force: true });
    await expect(h.registry.resume(id)).rejects.toMatchObject({
      reason: 'cannot_resume',
      message: expect.stringContaining('does not exist') as string,
    });
    expect(h.registry.get(id)!.summary.state).toBe('stopped');

    // A ledger entry of a version that kept nothing to resume from.
    await h.registry.flush();
    const ledgerPath = join(h.home, ledgerRelPath());
    const ledger = JSON.parse(await readFile(ledgerPath, 'utf8')) as Record<string, object>;
    const { resume: _dropped, ...legacy } = ledger[id] as { resume: unknown };
    void _dropped;
    await writeFile(ledgerPath, JSON.stringify({ [id]: legacy }));
    const restarted = restart(h);
    await restarted.recoverInterrupted();
    expect(restarted.get(id)!.resumable).toBe(false);
    await expect(restarted.resume(id)).rejects.toMatchObject({ reason: 'cannot_resume' });
    await expect(restarted.resume('nope')).rejects.toMatchObject({ reason: 'not_found' });
  });
});

describe('Runner scenarios with the usage limit', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const soon = () => new Date(Date.now() + 40).toISOString();
  const states = (events: MissionEvent[]) =>
    events.flatMap((e) => (e.type === 'mission.state' ? [e.state] : []));

  it('waits for the reset and goes on with the same Attempt in the same session', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    let resetsAt = '';
    h.engine.script('pilot', 'a', (call) => {
      if (call.index > 0) return [{ result: { output: 'a done' } }];
      resetsAt = soon();
      return [{ text: 'half way' }, { usageLimit: { resetsAt } }];
    });
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_usage');
    expect(h.registry.get(id)!.summary).toMatchObject({
      state: 'waiting_for_usage',
      usageResetsAt: resetsAt,
    });
    expect(h.events.find((e) => e.type === 'mission.state')).toMatchObject({ resetsAt });
    expect(h.registry.isCheckoutBusy(h.repo.clonePath)).toBe(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));

    const [refused, continued] = h.engine.callsFor('pilot', 'a');
    expect(continued!.spec.resumeSessionId).toBe(refused!.sessionId);
    expect(continued!.prompt).toBe(USAGE_CONTINUE_PROMPT);
    expect(states(h.events)).toEqual(['waiting_for_usage', 'running', 'completed']);
    // Neither an Attempt nor a Resolution was spent on the wait.
    expect(h.events.filter((e) => e.type === 'slot.started')).toHaveLength(1);
    expect(h.types(id)).not.toContain('core.resolved');
    expect(h.registry.get(id)!.summary.usageResetsAt).toBeUndefined();
  });

  it('starts the Attempt over when the refused session is gone after the reset', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', (call) => {
      if (call.index === 0) return [{ usageLimit: { resetsAt: soon() } }];
      if (call.index === 1) return [{ error: 'No conversation found', sessionLost: true }];
      return [{ result: { output: 'a done' } }];
    });
    await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const calls = h.engine.callsFor('pilot', 'a');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.prompt).toBe(calls[0]!.prompt);
    expect(calls[2]!.spec.resumeSessionId).toBeUndefined();
  });

  it('waits in a Core call too and makes the same call again', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    let refused = false;
    h.engine.script('core', 'core', (call) => {
      if (!refused && coreCallName(call.prompt) === 'composeSlotPrompt') {
        refused = true;
        return [{ usageLimit: { resetsAt: soon() } }];
      }
      return (h!.engine.defaultCoreScript as (c: FakeCall) => FakeStep[])(call);
    });
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(states(h.events)).toEqual(['waiting_for_usage', 'running', 'completed']);
    const composes = composeCalls(h.engine, 'a');
    expect(composes).toHaveLength(2);
    expect(composes[1]!.prompt).toBe(composes[0]!.prompt);
    expect(h.types(id)).not.toContain('agent.error');
  });

  it('stops during the wait and leaves the Mission resumable', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0
        ? [{ usageLimit: { resetsAt: tomorrow } }]
        : [{ result: { output: 'a done' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_usage');
    await h.registry.stop(id);
    expect(h.registry.get(id)).toMatchObject({
      summary: { state: 'stopped' },
      resumable: true,
    });
    expect(h.registry.get(id)!.summary.usageResetsAt).toBeUndefined();
    await h.registry.resume(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
  });
});

describe('Runner scenarios with a Loop inside a Loop', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const REVIEWED = { kind: 'llm_judgment', criterion: 'The review found nothing.' } as const;
  const GREEN = { kind: 'llm_judgment', criterion: 'CI is green.' } as const;

  /** implementer, reviewer (loops to it), publication, a CI Slot that loops to the implementer too. */
  const nested = (reviewer: Partial<AssemblyFile['slots'][number]>) =>
    linear([
      { name: 'impl', unit: 'impl' },
      { name: 'rev', unit: 'rev', loop: { target: 'impl', limit: 1 }, ...reviewer },
      { name: 'pub', unit: 'pub', context: { slotOutputs: ['rev'] } },
      { name: 'ci', unit: 'ci', loop: { target: 'impl', limit: 2 } },
    ]);
  const nestedUnits = () => [
    unit('impl', [PASS]),
    unit('rev', [REVIEWED]),
    unit('pub', [PASS]),
    unit('ci', [GREEN]),
  ];

  /** Answers the judge per criterion from a list of verdicts, in the order of the calls. */
  function scriptJudge(engine: FakeEngine, verdicts: { review: boolean[]; ci: boolean[] }) {
    engine.script('core', 'core', (call) => {
      if (coreCallName(call.prompt) !== 'judge') {
        return (engine.defaultCoreScript as (c: FakeCall) => FakeStep[])(call);
      }
      const { criterion } = coreCallInput(call.prompt) as { criterion: string };
      const holds = (criterion === REVIEWED.criterion ? verdicts.review : verdicts.ci).shift();
      return [{ result: { structured: { holds: holds ?? true, reason: 'Scripted.' } } }];
    });
  }

  const startedSlots = (events: MissionEvent[]) =>
    events.flatMap((e) => (e.type === 'slot.started' ? [e.slot] : []));

  it('passes a done Slot by in the round of a later Loop when the Slot says so', async () => {
    h = await harness(nestedUnits(), [nested({ skipWhenDone: true })]);
    scriptJudge(h.engine, { review: [false, true], ci: [false, true] });
    h.engine.script('pilot', 'rev', (call) => [{ result: { output: `review ${call.index + 1}` } }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));

    // Its own Loop works as ever; in the round the CI Slot started, the reviewer does not run.
    expect(startedSlots(h.events)).toEqual([
      'impl',
      'rev',
      'impl',
      'rev',
      'pub',
      'ci',
      'impl',
      'pub',
      'ci',
    ]);
    expect(h.events.filter((e) => e.type === 'slot.skipped')).toEqual([
      expect.objectContaining({ slot: 'rev', loopFrom: 'ci' }),
    ]);
    expect(h.registry.get(id)!.slots.find((s) => s.name === 'rev')).toMatchObject({
      attempts: 2,
      skipped: 1,
      lastOutput: handedOver('review 2'),
    });
    // The Slots that read it still get its last Slot Output.
    const bundle = coreCallInput(composeCalls(h.engine, 'pub')[1]!.prompt) as {
      bundle: { slotOutputs: { slotName: string; output: string }[] };
    };
    expect(bundle.bundle.slotOutputs).toEqual([
      { slotName: 'rev', output: handedOver('review 2') },
    ]);
    // The report is told which Slots were passed by.
    const report = h.engine
      .callsFor('core', 'core')
      .find((c) => coreCallName(c.prompt) === 'finalReport')!;
    expect(
      (coreCallInput(report.prompt) as { slots: { name: string; skipped?: number }[] }).slots.find(
        (s) => s.name === 'rev',
      )!.skipped,
    ).toBe(1);
  });

  it('runs every Slot again without the setting, the inner Loop counting from zero', async () => {
    h = await harness(nestedUnits(), [nested({})]);
    // The reviewer sends the work back once in the first pass and once in the round of the CI Slot.
    scriptJudge(h.engine, { review: [false, true, false, true], ci: [false, true] });
    const id = await h.start();
    await h.waitFor((es) =>
      es.some(
        (e) =>
          e.type === 'mission.completed' ||
          (e.type === 'mission.state' && e.state === 'needs_attention'),
      ),
    );
    // With its count kept for the whole Mission the reviewer would be at its Loop limit of 1.
    expect(h.registry.get(id)!.summary.state).toBe('completed');
    expect(startedSlots(h.events)).toEqual([
      'impl',
      'rev',
      'impl',
      'rev',
      'pub',
      'ci',
      'impl',
      'rev',
      'impl',
      'rev',
      'pub',
      'ci',
    ]);
    const rounds = h.events.flatMap((e) =>
      e.type === 'slot.started' && e.loopFrom ? [[e.loopFrom, e.loopIteration]] : [],
    );
    expect(rounds).toEqual([
      ['rev', 1],
      ['ci', 1],
      ['rev', 1],
    ]);
    expect(h.types(id)).not.toContain('slot.skipped');
    expect(h.registry.get(id)!.slots.find((s) => s.name === 'rev')!.skipped).toBeUndefined();
  });
});

describe('Runner scenarios with Sub-pilots', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const tester = (subPilots: AssemblyFile['slots'][number]['subPilots']) =>
    linear([{ name: 'tester', unit: 'tester', attemptLimit: 2, subPilots }]);
  const units = () => [unit('tester', [PASS]), unit('unit-tests'), unit('browser-tests')];
  const returnedChecks = (h: Harness) =>
    h.events.filter((e) => e.type === 'check.evaluated' && e.check.kind === 'sub_pilot_returned');

  it('fails an Attempt whose Pilot left a required Sub-pilot out, without asking the Core', async () => {
    h = await harness(units(), [
      tester([
        { unit: 'unit-tests', required: true },
        { unit: 'browser-tests', required: true },
      ]),
    ]);
    h.engine.script('pilot', 'tester', (call) =>
      call.index === 0
        ? [{ subAgent: { name: 'unit-tests' } }, { result: { output: 'tested' } }]
        : [
            { subAgent: { name: 'unit-tests' } },
            { subAgent: { name: 'browser-tests', steps: [{ text: 'Clicking.' }] } },
            { result: { output: 'tested' } },
          ],
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');
    const [first, ...rest] = returnedChecks(h);
    expect(first).toMatchObject({ holds: true, check: { unit: 'unit-tests' } });
    expect(rest[0]).toMatchObject({
      holds: false,
      check: { unit: 'browser-tests' },
      detail: expect.stringContaining('browser-tests'),
    });
    expect(h.events.filter((e) => e.type === 'slot.started').map((e) => e.slot)).toEqual([
      'tester',
      'tester',
    ]);
    // the second Attempt's Pilot was told what failed, and nobody asked the Core to accept it
    const coreCalls = h.engine.callsFor('core', 'core').map((c) => coreCallName(c.prompt));
    expect(coreCalls).not.toContain('resolveAttention');
    // the Pilot was given both Sub-pilots, the marked work reached the events
    expect(h.engine.callsFor('pilot', 'tester')[0]!.spec.subAgents?.map((s) => s.name)).toEqual([
      'unit-tests',
      'browser-tests',
    ]);
    expect(
      h.events.find((e) => e.type === 'agent.text' && e.payload.text === 'Clicking.'),
    ).toMatchObject({ payload: { agent: { name: 'browser-tests' } } });
    expect(h.types(id)).toContain('agent.sub_pilot_called');
    expect(h.registry.get(id)!.slots[0]!.subPilots).toEqual([
      { unit: 'unit-tests', calls: 1, returns: 1 },
      { unit: 'browser-tests', calls: 1, returns: 1 },
    ]);
  });

  it('counts an error return as not returned and leaves general agents out', async () => {
    h = await harness(units(), [tester([{ unit: 'unit-tests', required: true }])]);
    h.engine.script('pilot', 'tester', [
      { subAgent: { name: 'general-purpose' } },
      { subAgent: { name: 'unit-tests', isError: true } },
      { result: { output: 'tested' } },
    ]);
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(returnedChecks(h).every((e) => e.type === 'check.evaluated' && !e.holds)).toBe(true);
    expect(
      h.events.filter((e) => e.type === 'agent.sub_pilot_called').map((e) => e.subPilot),
    ).toEqual(['unit-tests', 'unit-tests']);
    expect(h.registry.get(id)!.slots[0]!.subPilots).toEqual([
      { unit: 'unit-tests', calls: 1, returns: 0 },
    ]);
    await h.registry.stop(id);
  });

  it('is done when an optional Sub-pilot was never called', async () => {
    h = await harness(units(), [tester([{ unit: 'unit-tests' }])]);
    const id = await h.start();
    await h.waitForState(id, 'completed');
    expect(returnedChecks(h)).toEqual([]);
    expect(h.registry.get(id)!.slots[0]!.subPilots).toEqual([
      { unit: 'unit-tests', calls: 0, returns: 0 },
    ]);
  });
});

describe('Runner scenarios with Side Slots', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const sideUnits = () => [
    unit('a', [PASS]),
    unit('b', [PASS]),
    unit('docs'),
    unit('demo'),
    unit('log'),
  ];
  const threeOnLast = linear([
    { name: 'a', unit: 'a' },
    {
      name: 'b',
      unit: 'b',
      sideSlots: [
        { unit: 'docs', context: { slotOutputs: ['a', 'b'] } },
        { unit: 'demo' },
        { unit: 'log' },
      ],
    },
  ]);
  const ended = (h: Harness) =>
    h.events.flatMap((e) => (e.type === 'side_slot.ended' ? [[e.slot, e.status]] : []));

  it('completes with the same result whether its Side Slots are done, failed or stopped', async () => {
    const results = [];
    for (const outcome of ['done', 'failed', 'stopped'] as const) {
      h = await harness(sideUnits(), [threeOnLast]);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      if (outcome === 'failed') {
        h.engine.script('pilot', 'docs', [{ error: 'network down' }]);
        h.engine.script('pilot', 'demo', [{ result: { output: 'half', handover: 'open' } }]);
      }
      if (outcome === 'stopped') {
        h.engine.script('pilot', 'demo', [{ wait: gate }, { result: { output: 'never' } }]);
      }
      const id = await h.start();
      if (outcome === 'stopped') {
        await h.waitFor((es) =>
          es.some((e) => e.type === 'side_slot.started' && e.slot === 'demo'),
        );
        await h.waitFor((es) => es.some((e) => e.type === 'mission.reported'));
        // still Running while a Side Slot runs, with the report already there
        expect(h.registry.get(id)!.summary.state).toBe('running');
        expect(h.registry.get(id)!.result?.exitSlot).toBe('b');
        await expect(h.registry.stopSideSlot(id, 'docs')).rejects.toMatchObject({
          reason: 'side_slot_not_running',
        });
        await h.registry.stopSideSlot(id, 'demo');
      }
      await h.waitForState(id, 'completed');
      release();
      const detail = h.registry.get(id)!;
      results.push({ state: detail.summary.state, result: detail.result });
      const expected = {
        done: [
          ['docs', 'done'],
          ['demo', 'done'],
          ['log', 'done'],
        ],
        failed: [
          ['docs', 'failed'],
          ['demo', 'failed'],
          ['log', 'done'],
        ],
        stopped: [
          ['docs', 'done'],
          ['demo', 'failed'],
          ['log', 'done'],
        ],
      }[outcome];
      expect(ended(h)).toEqual(expected);
      expect(detail.sideSlots.map((s) => [s.name, s.status])).toEqual(expected);
      if (outcome === 'stopped') {
        expect(detail.sideSlots[1]!.note).toBe('Stopped by the Commander');
      }
      if (outcome === 'failed') {
        expect(detail.sideSlots[0]!.note).toContain('network down');
      }
      // a failing Side Slot causes no Needs Attention, Resolution or extra Attempt
      expect(h.types(id)).not.toContain('core.resolved');
      expect(
        h.events.filter((e) => e.type === 'mission.state' && e.state === 'needs_attention'),
      ).toEqual([]);
      expect(detail.slots.map((s) => s.attempts)).toEqual([1, 1, 0]);
      // the report comes before Completed, and Completed after the last Side Slot ended
      const types = h.types(id);
      expect(types.indexOf('mission.reported')).toBeLessThan(types.indexOf('mission.completed'));
      expect(types.lastIndexOf('side_slot.ended')).toBeLessThan(types.indexOf('mission.completed'));
      expect(types.at(-1)).toBe('mission.completed');
      await cleanup(h);
    }
    expect(results.map((r) => r.state)).toEqual(['completed', 'completed', 'completed']);
    expect(results[1]!.result).toEqual(results[0]!.result);
    expect(results[2]!.result).toEqual(results[0]!.result);
    h = undefined;
  });

  it('runs its Side Slots beside the ordered list, without the Core, at their cost', async () => {
    h = await harness(sideUnits(), [
      linear([
        { name: 'a', unit: 'a', sideSlots: [{ unit: 'docs', context: { slotOutputs: ['a'] } }] },
        { name: 'b', unit: 'b' },
      ]),
    ]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'docs', [
      { text: 'Updating the docs.' },
      { wait: gate },
      { result: { output: 'Docs updated.', cost: { usd: 1 } } },
    ]);
    const id = await h.start();
    // the next Slot runs and is done while the Side Slot still waits for its gate
    await h.waitFor((es) => es.some((e) => e.type === 'slot.done' && e.slot === 'b'));
    await h.waitFor((es) => es.some((e) => e.type === 'mission.reported'));
    expect(h.registry.get(id)!.summary.state).toBe('running');
    release();
    await h.waitForState(id, 'completed');
    // the Core neither composed nor judged anything for the Side Slot
    const composed = h.engine
      .callsFor('core', 'core')
      .filter((c) => coreCallName(c.prompt) === 'composeSlotPrompt')
      .map((c) => (coreCallInput(c.prompt) as { slot: { name: string } }).slot.name);
    expect(composed).toEqual(['a', 'b']);
    const docs = h.engine.callsFor('pilot', 'docs')[0]!;
    expect(docs.prompt).toContain('The Slot "a" of this Mission is done');
    expect(docs.prompt).toContain('a output');
    expect(docs.spec.allowQuestions).toBe(false);
    expect(docs.spec.resumeSessionId).toBeUndefined();
    // its events carry its name; its cost counts towards the Mission
    expect(
      h.events.find((e) => e.type === 'agent.text' && e.payload.text === 'Updating the docs.'),
    ).toMatchObject({ slot: 'docs' });
    const detail = h.registry.get(id)!;
    expect(detail.sideSlots[0]!.cost.usd).toBe(1);
    expect(detail.summary.cost.usd).toBeCloseTo(
      detail.slots.reduce((sum, s) => sum + s.cost.usd, 0) + 1,
    );
    // the report names the Side Slots as far as known
    const report = h.engine
      .callsFor('core', 'core')
      .find((c) => coreCallName(c.prompt) === 'finalReport')!;
    expect(
      (coreCallInput(report.prompt) as { sideSlots: { name: string; status: string }[] }).sideSlots,
    ).toMatchObject([{ name: 'docs', status: 'running' }]);
  });

  it('leaves out a start while the chain of an earlier time still runs, and goes on through Needs Attention', async () => {
    h = await harness(
      [unit('w', [PASS]), unit('r', [FAIL]), unit('docs')],
      [
        linear([
          { name: 'w', unit: 'w', sideSlots: [{ unit: 'docs' }] },
          { name: 'r', unit: 'r', loop: { target: 'w', limit: 1 } },
        ]),
      ],
    );
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.engine.script('pilot', 'docs', [{ wait: gate }, { result: { output: 'Docs.' } }]);
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(h.types(id)).toContain('side_slots.left_out');
    expect(h.registry.get(id)!.sideSlots).toMatchObject([{ name: 'docs', status: 'running' }]);
    release();
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.ended'));
    expect(h.registry.get(id)!.sideSlots).toMatchObject([{ name: 'docs', status: 'done' }]);
    expect(h.registry.get(id)!.summary.state).toBe('needs_attention');
    await h.registry.stop(id);
  });

  it('stops every Side Slot with the Mission', async () => {
    h = await harness(sideUnits(), [threeOnLast]);
    h.engine.script('pilot', 'docs', [{ wait: new Promise(() => {}) }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.started'));
    await h.registry.stop(id);
    expect(h.registry.get(id)!.summary.state).toBe('stopped');
    expect(h.registry.get(id)!.sideSlots.map((s) => [s.name, s.status])).toEqual([
      ['docs', 'interrupted'],
      ['demo', 'interrupted'],
      ['log', 'interrupted'],
    ]);
    expect(h.engine.callsFor('pilot', 'demo')).toEqual([]);
  });
});

describe('Side Slots over a restart, a Resume and Run again', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const assembly = linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs' }] }]);
  const units = () => [unit('a', [PASS]), unit('docs')];
  const restart = (harness: Harness) => {
    const registry = new MissionRegistry({
      home: harness.home,
      engine: harness.engine,
      host: harness.host,
      git: new RealGitClient(),
    });
    registry.events.onAny((e) => harness.events.push(e));
    return registry;
  };

  it('marks a running Side Slot interrupted after a restart and completes on Resume without it', async () => {
    h = await harness(units(), [assembly]);
    h.engine.script('pilot', 'docs', [{ wait: new Promise(() => {}) }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.reported'));
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.started'));
    await h.registry.flush();

    const restarted = restart(h);
    await restarted.recoverInterrupted();
    expect(restarted.get(id)!.sideSlots).toMatchObject([
      { name: 'docs', status: 'interrupted', note: expect.stringContaining('restart') },
    ]);
    // The old registry still holds the Checkout in this test; a real restart has freed it.
    await h.registry.stop(id);

    await restarted.resume(id);
    await h.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 1);
    const detail = restarted.get(id)!;
    expect(detail.summary.state).toBe('completed');
    expect(detail.result?.exitSlot).toBe('a');
    expect(detail.sideSlots).toMatchObject([{ name: 'docs', status: 'interrupted' }]);
    expect(h.engine.callsFor('pilot', 'a')).toHaveLength(1);
    expect(h.engine.callsFor('pilot', 'docs')).toHaveLength(1);
    await restarted.flush();
  });

  it('runs a failed Side Slot again in a Completed Mission, which is Completed again after it', async () => {
    h = await harness(units(), [assembly]);
    h.engine.script('pilot', 'docs', (call) =>
      call.index === 0 ? [{ error: 'network down' }] : [{ result: { output: 'Docs.' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');
    expect(h.registry.get(id)!.sideSlots).toMatchObject([{ status: 'failed', starts: 1 }]);
    expect(() => h!.registry.runSideSlot(id, 'nope')).toThrow(
      expect.objectContaining({ reason: 'not_found' }),
    );

    h.registry.runSideSlot(id, 'docs');
    expect(h.registry.get(id)!.summary.state).toBe('running');
    await h.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 2);
    const detail = h.registry.get(id)!;
    expect(detail.summary.state).toBe('completed');
    expect(detail.sideSlots).toMatchObject([{ status: 'done', starts: 2 }]);
    expect(() => h!.registry.runSideSlot(id, 'docs')).toThrow(
      expect.objectContaining({ reason: 'side_slot_not_runnable' }),
    );
  });

  it('refuses Run again while another Mission holds the Workspace, and in a Stopped Mission', async () => {
    h = await harness(units(), [assembly]);
    h.engine.script('pilot', 'docs', [{ error: 'network down' }]);
    const first = await h.start();
    await h.waitForState(first, 'completed');
    h.engine.script('pilot', 'a', [{ wait: new Promise(() => {}) }]);
    const second = await h.start();
    expect(() => h!.registry.runSideSlot(first, 'docs')).toThrow(WorkspaceBusyError);
    await h.registry.stop(second);

    h.engine.script('pilot', 'a', [{ result: { output: 'ok' } }]);
    h.engine.script('pilot', 'docs', [{ wait: new Promise(() => {}) }]);
    const third = await h.start();
    await h.waitFor((es) =>
      es.some((e) => e.type === 'side_slot.started' && e.missionId === third),
    );
    await h.registry.stop(third);
    expect(h.registry.get(third)!.sideSlots).toMatchObject([{ status: 'interrupted' }]);
    expect(() => h!.registry.runSideSlot(third, 'docs')).toThrow(
      expect.objectContaining({ reason: 'side_slot_not_runnable' }),
    );
  });
});

describe('Side Slots that ask', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const question = (text = 'Write the note?'): Question[] => [
    {
      question: text,
      header: 'Note',
      options: [{ label: 'Yes', description: '' }],
      multiSelect: false,
    },
  ];
  /** A held step and the means to let it go. */
  const gate = () => {
    let open!: () => void;
    const promise = new Promise<void>((resolve) => (open = resolve));
    return { step: { wait: promise } as FakeStep, open };
  };
  const ended = (h: Harness) =>
    h.events.flatMap((e) =>
      e.type === 'side_slot.ended' ? [[e.slot, e.status, e.note ?? '']] : [],
    );
  /** a (kept session) → b; on b: docs, which asks the Pilot of a, then log. */
  const asking = (docs: Record<string, unknown> = {}) =>
    linear([
      { name: 'a', unit: 'a', memoryMode: 'persistent' },
      {
        name: 'b',
        unit: 'b',
        sideSlots: [
          {
            unit: 'docs',
            slotQuestions: [{ slot: 'a', text: 'What did you have to find out?' }],
            ...docs,
          },
          { unit: 'log' },
        ],
      },
    ]);
  const units = () => [unit('a', [PASS]), unit('b', [PASS]), unit('docs'), unit('log')];
  /** The Pilot of a: its Attempt first, then the answer turn `answer`. */
  const answering = (answer: FakeStep[]) => (call: FakeCall) =>
    call.prompt.startsWith(SLOT_QUESTION_FRAME) ? answer : [{ result: { output: 'a output' } }];

  it('gives a Side Slot the answer of an earlier Pilot, asked in its kept session after its last Attempt', async () => {
    h = await harness(units(), [asking()]);
    h.engine.script(
      'pilot',
      'a',
      answering([
        { activity: { phase: 'thinking' } },
        { text: 'Let me recall.' },
        { result: { output: 'The API keeps no docs.', cost: { usd: 0.5 }, handover: null } },
      ]),
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');

    const [attempt, asked] = h.engine.callsFor('pilot', 'a');
    expect(asked!.spec.resumeSessionId).toBe(attempt!.sessionId);
    expect(asked!.spec.allowQuestions).toBe(false);
    expect(asked!.spec.systemPrompt).toEqual(attempt!.spec.systemPrompt);
    expect(asked!.prompt).toBe(`${SLOT_QUESTION_FRAME}\n\nWhat did you have to find out?`);
    const docs = h.engine.callsFor('pilot', 'docs')[0]!;
    expect(docs.prompt).toContain(
      '## Answer of the Pilot of "a"\n\nAsked: What did you have to find out?\n\nAnswer:\n\nThe API keeps no docs.',
    );
    // The answer turn is asked after the Side Slot started and before its own Pilot.
    const types = h.types(id).filter((t) => t.startsWith('side_slot') || t.startsWith('slot_q'));
    expect(types.slice(0, 6)).toEqual([
      'side_slot.waiting',
      'side_slot.waiting',
      'side_slot.started',
      'slot_question.asked',
      'slot_question.answered',
      'side_slot.ended',
    ]);
    expect(h.events.find((e) => e.type === 'slot_question.answered')).toMatchObject({
      slot: 'docs',
      asked: 'a',
      answer: 'The API keeps no docs.',
    });
    // What the answering Pilot writes on the way is not reported; its sign of life is the Side Slot's.
    expect(
      h.events.some((e) => e.type === 'agent.text' && e.payload.text === 'Let me recall.'),
    ).toBe(false);
    expect(h.events.some((e) => e.type === 'agent.activity' && e.slot === 'docs')).toBe(true);
    // The cost is the Side Slot's; the asked Slot's record, output and counts stay as they were.
    const detail = h.registry.get(id)!;
    expect(detail.sideSlots[0]!.cost.usd).toBeCloseTo(0.5 + 0.01);
    const a = detail.slots.find((s) => s.name === 'a')!;
    expect(a).toMatchObject({
      attempts: 1,
      loops: 0,
      lastOutput: expect.stringContaining('a output'),
    });
    expect(a.cost.usd).toBeCloseTo(0.01);
    expect(a.resolutions).toBeUndefined();
    // The Core takes no part in a Slot Question: it is called for the Slots and the report only.
    expect(h.engine.callsFor('core', 'core').map((c) => coreCallName(c.prompt))).toEqual([
      'composeSlotPrompt',
      'composeSlotPrompt',
      'finalReport',
    ]);
    expect(ended(h).map(([slot, status]) => [slot, status])).toEqual([
      ['docs', 'done'],
      ['log', 'done'],
    ]);
  });

  it('takes "nothing to tell" for an answer', async () => {
    h = await harness(units(), [asking()]);
    h.engine.script(
      'pilot',
      'a',
      answering([{ result: { output: 'Nothing to tell.', handover: null } }]),
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');
    expect(h.engine.callsFor('pilot', 'docs')[0]!.prompt).toContain('Nothing to tell.');
    expect(h.registry.get(id)!.sideSlots[0]!.status).toBe('done');
  });

  it.each([
    [
      'its session is gone',
      [{ error: 'No conversation found', sessionLost: true }],
      'no longer exists',
    ],
    ['the Engine fails', [{ error: 'network down' }], 'network down'],
    [
      'the usage limit refuses',
      [{ usageLimit: { resetsAt: '2099-01-01T00:00:00Z' } }],
      'usage limit',
    ],
    ['the answer is empty', [{ result: { output: '  ', handover: null } }], 'without an answer'],
  ] as [string, FakeStep[], string][])(
    'skips the Side Slot when %s, and the next one starts',
    async (_cause, steps, reason) => {
      h = await harness(units(), [asking()]);
      h.engine.script('pilot', 'a', answering(steps));
      const id = await h.start();
      await h.waitForState(id, 'completed');
      expect(ended(h)).toEqual([
        [
          'docs',
          'skipped',
          expect.stringMatching(new RegExp(`^No answer from the Pilot of "a": .*${reason}`)),
        ],
        ['log', 'done', expect.any(String)],
      ]);
      expect(h.engine.callsFor('pilot', 'docs')).toEqual([]);
      expect(h.types(id)).not.toContain('slot_question.answered');
      const detail = h.registry.get(id)!;
      expect(detail.summary.state).toBe('completed');
      expect(detail.sideSlots[0]).toMatchObject({ status: 'skipped', starts: 1 });
      expect(detail.slots.find((s) => s.name === 'a')!.attempts).toBe(1);
      // nothing asks again by itself
      expect(h.engine.callsFor('pilot', 'a')).toHaveLength(2);
    },
  );

  it('skips the Side Slot when the asked Slot keeps no session after a toggle at Launch', async () => {
    h = await harness(
      [unit('a', [PASS], { mayAskCommander: true }), unit('b', [PASS]), unit('docs'), unit('log')],
      [
        linear([
          { name: 'a', unit: 'a' },
          {
            name: 'b',
            unit: 'b',
            sideSlots: [{ unit: 'docs', slotQuestions: [{ slot: 'a', text: 'q' }] }],
          },
        ]),
      ],
    );
    const id = await h.start('feature', { toggles: { a: false } });
    await h.waitForState(id, 'completed');
    expect(ended(h)).toEqual([['docs', 'skipped', expect.stringContaining('fresh')]]);
    expect(h.engine.callsFor('pilot', 'a')).toHaveLength(1);
  });

  it('asks again on Run again of a skipped Side Slot', async () => {
    h = await harness(units(), [asking()]);
    let asked = 0;
    h.engine.script('pilot', 'a', (call) => {
      if (!call.prompt.startsWith(SLOT_QUESTION_FRAME)) return [{ result: { output: 'a output' } }];
      asked += 1;
      return asked === 1
        ? [{ error: 'network down' }]
        : [{ result: { output: 'Found it.', handover: null } }];
    });
    const id = await h.start();
    await h.waitForState(id, 'completed');
    expect(h.registry.get(id)!.sideSlots[0]!.status).toBe('skipped');
    h.registry.runSideSlot(id, 'docs');
    await h.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 2);
    expect(h.registry.get(id)!.sideSlots[0]).toMatchObject({ status: 'done', starts: 2 });
    expect(h.engine.callsFor('pilot', 'docs')[0]!.prompt).toContain('Found it.');
  });

  it('lets an Attempt of the asked Slot wait for an answer turn in flight', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [FAIL]), unit('docs')],
      [
        linear([
          {
            name: 'a',
            unit: 'a',
            memoryMode: 'persistent',
            sideSlots: [{ unit: 'docs', slotQuestions: [{ slot: 'a', text: 'q' }] }],
          },
          { name: 'b', unit: 'b', loop: { target: 'a', limit: 1 } },
        ]),
      ],
    );
    const held = gate();
    h.engine.script(
      'pilot',
      'a',
      answering([held.step, { result: { output: 'An answer.', handover: null } }]),
    );
    const id = await h.start();
    // b failed and looped back: the second Attempt of a has started but waits for the answer turn
    await h.waitFor((es) =>
      es.some((e) => e.type === 'slot.started' && e.slot === 'a' && e.loopFrom === 'b'),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(h.engine.callsFor('pilot', 'a')).toHaveLength(2);
    held.open();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'a').length === 3);
    const [first, answer, second] = h.engine.callsFor('pilot', 'a');
    expect(answer!.prompt.startsWith(SLOT_QUESTION_FRAME)).toBe(true);
    expect(second!.prompt.startsWith(SLOT_QUESTION_FRAME)).toBe(false);
    expect(second!.spec.resumeSessionId).toBe(first!.sessionId);
    await h.waitForState(id, 'needs_attention');
    await h.registry.stop(id);
  });

  it('lets a Slot Question wait for an Attempt of the asked Slot in flight', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [FAIL]), unit('log'), unit('docs')],
      [
        linear([
          {
            name: 'a',
            unit: 'a',
            memoryMode: 'persistent',
            sideSlots: [
              { unit: 'log' },
              { unit: 'docs', slotQuestions: [{ slot: 'a', text: 'q' }] },
            ],
          },
          { name: 'b', unit: 'b', loop: { target: 'a', limit: 1 } },
        ]),
      ],
    );
    const log = gate();
    const second = gate();
    h.engine.script('pilot', 'log', [log.step, { result: { output: 'Logged.' } }]);
    h.engine.script('pilot', 'a', (call) =>
      call.prompt.startsWith(SLOT_QUESTION_FRAME)
        ? [{ result: { output: 'An answer.', handover: null } }]
        : call.index === 1
          ? [second.step, { result: { output: 'a output 2' } }]
          : [{ result: { output: 'a output' } }],
    );
    const id = await h.start();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'a').length === 2);
    log.open();
    await h.waitFor((es) => es.some((e) => e.type === 'slot_question.asked'));
    await new Promise((r) => setTimeout(r, 50));
    expect(h.engine.callsFor('pilot', 'a')).toHaveLength(2);
    second.open();
    await h.waitFor((es) => es.some((e) => e.type === 'slot_question.answered'));
    const calls = h.engine.callsFor('pilot', 'a');
    expect(calls[2]!.prompt.startsWith(SLOT_QUESTION_FRAME)).toBe(true);
    await h.waitForState(id, 'needs_attention');
    await h.registry.stop(id);
  });

  it('ends a Side Slot stopped while it asks as failed, and the Mission completes', async () => {
    h = await harness(units(), [asking()]);
    h.engine.script('pilot', 'a', answering([{ wait: new Promise(() => {}) }]));
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'slot_question.asked'));
    await h.waitFor(() => h!.engine.callsFor('pilot', 'a').length === 2);
    await h.registry.stopSideSlot(id, 'docs');
    await h.waitForState(id, 'completed');
    expect(ended(h).map(([s, status, note]) => [s, status, note])).toEqual([
      ['docs', 'failed', 'Stopped by the Commander'],
      ['log', 'done', expect.any(String)],
    ]);
    expect(h.engine.callsFor('pilot', 'a')[1]!.interrupted).toBe(true);
  });

  it('stops a Mission whose Side Slot asks, without waiting for the answer turn', async () => {
    h = await harness(units(), [asking()]);
    h.engine.script('pilot', 'a', answering([{ wait: new Promise(() => {}) }]));
    const id = await h.start();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'a').length === 2);
    await h.registry.stop(id);
    expect(h.registry.get(id)!.summary.state).toBe('stopped');
    expect(h.registry.get(id)!.sideSlots.map((s) => [s.name, s.status])).toEqual([
      ['docs', 'interrupted'],
      ['log', 'interrupted'],
    ]);
  });

  it('lets a flagged Side Slot ask the Commander while the Mission goes on', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS]), unit('docs'), unit('log')],
      [
        linear([
          {
            name: 'a',
            unit: 'a',
            sideSlots: [{ unit: 'docs', mayAskCommander: true }, { unit: 'log' }],
          },
          { name: 'b', unit: 'b' },
        ]),
      ],
    );
    h.engine.script('pilot', 'docs', [
      { question: question() },
      { result: { output: 'Written.' } },
    ]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.reported'));
    const asked = h.events.find((e) => e.type === 'question.asked')!;
    expect(asked).toMatchObject({ slot: 'docs', sideSlotOf: 'a' });
    const questionId = asked.type === 'question.asked' ? asked.questionId : '';
    let detail = h.registry.get(id)!;
    // The Mission does not wait: b is done and the report written; the chain after docs waits.
    expect(detail.summary.state).toBe('running');
    expect(detail.slots.find((s) => s.name === 'b')!.lastOutput).toBeDefined();
    expect(detail.pendingQuestion).toBeUndefined();
    expect(detail.summary.sideSlotsAsking).toEqual(['docs']);
    expect(detail.sideQuestions).toEqual([{ id: questionId, slot: 'docs', questions: question() }]);
    expect(h.registry.list()[0]!.sideSlotsAsking).toEqual(['docs']);
    expect(h.types(id)).not.toContain('mission.completed');
    expect(h.events.some((e) => e.type === 'side_slot.started' && e.slot === 'log')).toBe(false);
    expect(
      h.events.some((e) => e.type === 'mission.state' && e.state === 'waiting_for_owner'),
    ).toBe(false);
    expect(h.engine.callsFor('pilot', 'docs')[0]!.spec.allowQuestions).toBe(true);

    const states = h.events.filter((e) => e.type === 'mission.state').length;
    h.registry.answer(id, questionId, { 'Write the note?': 'Yes' });
    await h.waitForState(id, 'completed');
    expect(h.events.find((e) => e.type === 'question.answered')).toMatchObject({
      slot: 'docs',
      sideSlotOf: 'a',
      answers: { 'Write the note?': 'Yes' },
    });
    // The answer changed no state: the next one is Completed
    expect(h.events.filter((e) => e.type === 'mission.state').length).toBe(states + 1);
    expect(h.engine.callsFor('pilot', 'docs')[0]!.answers).toEqual([{ 'Write the note?': 'Yes' }]);
    detail = h.registry.get(id)!;
    expect(detail.summary.sideSlotsAsking).toBeUndefined();
    expect(detail.sideQuestions).toEqual([]);
    expect(ended(h).map(([s, status]) => [s, status])).toEqual([
      ['docs', 'done'],
      ['log', 'done'],
    ]);
  });

  it('withdraws the question of a Side Slot stopped while it waits, and the Mission completes', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs')],
      [linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs', mayAskCommander: true }] }])],
    );
    h.engine.script('pilot', 'docs', [{ question: question() }, { result: { output: 'never' } }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'question.asked'));
    await h.registry.stopSideSlot(id, 'docs');
    await h.waitForState(id, 'completed');
    expect(h.engine.callsFor('pilot', 'docs')[0]!.dismissed).toBe(true);
    const detail = h.registry.get(id)!;
    expect(detail.summary.sideSlotsAsking).toBeUndefined();
    expect(detail.sideQuestions).toEqual([]);
    expect(detail.sideSlots[0]).toMatchObject({
      status: 'failed',
      note: 'Stopped by the Commander',
    });
  });

  it('withdraws the question of a Side Slot with a Stop of the Mission', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs')],
      [linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs', mayAskCommander: true }] }])],
    );
    h.engine.script('pilot', 'docs', [{ question: question() }, { result: { output: 'never' } }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'question.asked'));
    await h.registry.stop(id);
    expect(h.engine.callsFor('pilot', 'docs')[0]!.dismissed).toBe(true);
    expect(h.registry.get(id)!.sideSlots[0]!.status).toBe('interrupted');
    expect(h.registry.get(id)!.summary.sideSlotsAsking).toBeUndefined();
  });

  it("keeps a Slot's question and a Side Slot's open at once, each answered by its id", async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS], { mayAskCommander: true }), unit('docs')],
      [
        linear([
          { name: 'a', unit: 'a', sideSlots: [{ unit: 'docs', mayAskCommander: true }] },
          { name: 'b', unit: 'b' },
        ]),
      ],
    );
    h.engine.script('pilot', 'docs', [
      { question: question('Side?') },
      { result: { output: 'ok' } },
    ]);
    h.engine.script('pilot', 'b', [{ question: question('Slot?') }, { result: { output: 'ok' } }]);
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_owner');
    await h.waitFor((es) => es.filter((e) => e.type === 'question.asked').length === 2);
    const asked = h.events.flatMap((e) => (e.type === 'question.asked' ? [e] : []));
    const side = asked.find((e) => e.slot === 'docs')!;
    const slot = asked.find((e) => e.slot === 'b')!;
    h.registry.answer(id, side.questionId, { 'Side?': 'Yes' });
    expect(h.registry.get(id)!.summary.state).toBe('waiting_for_owner');
    expect(h.registry.get(id)!.pendingQuestion?.id).toBe(slot.questionId);
    h.registry.answer(id, slot.questionId, { 'Slot?': 'Yes' });
    await h.waitForState(id, 'completed');
  });

  it('leaves an unflagged Side Slot unable to ask, though its Unit may', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs', [], { mayAskCommander: true })],
      [linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs' }] }])],
    );
    h.engine.script('pilot', 'docs', [{ question: question() }, { result: { output: 'ok' } }]);
    const id = await h.start();
    await h.waitForState(id, 'completed');
    const call = h.engine.callsFor('pilot', 'docs')[0]!;
    expect(call.spec.allowQuestions).toBe(false);
    expect(call.dismissed).toBe(true);
    expect(h.types(id)).not.toContain('question.asked');
  });

  it('marks a Side Slot that waited for an answer interrupted after a restart', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs')],
      [linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs', mayAskCommander: true }] }])],
    );
    h.engine.script('pilot', 'docs', [{ question: question() }, { result: { output: 'ok' } }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'question.asked'));
    // the ledger is written on a later change than the question itself
    await h.waitFor(() => h!.registry.get(id)!.summary.sideSlotsAsking !== undefined);
    await new Promise((r) => setTimeout(r, 20));
    await h.registry.flush();
    const restarted = new MissionRegistry({
      home: h.home,
      engine: h.engine,
      host: h.host,
      git: new RealGitClient(),
    });
    await restarted.recoverInterrupted();
    const detail = restarted.get(id)!;
    expect(detail.sideSlots[0]!.status).toBe('interrupted');
    expect(detail.summary.sideSlotsAsking).toBeUndefined();
    expect(detail.sideQuestions).toEqual([]);
    await h.registry.stop(id);
    await restarted.flush();
  });

  it('skips a Side Slot switched off before its turn, without asking anything', async () => {
    h = await harness(units(), [asking()]);
    const held = gate();
    h.engine.script('pilot', 'b', [held.step, { result: { output: 'b output' } }]);
    const id = await h.start();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'b').length === 1);
    h.registry.switchSideSlot(id, 'docs', false);
    expect(h.registry.get(id)!.sideSlotsOff).toEqual(['docs']);
    held.open();
    await h.waitForState(id, 'completed');
    expect(h.events.find((e) => e.type === 'side_slot.switched')).toMatchObject({
      slot: 'docs',
      on: false,
    });
    expect(ended(h)).toEqual([
      ['docs', 'skipped', SWITCHED_OFF_BY_COMMANDER],
      ['log', 'done', expect.any(String)],
    ]);
    expect(h.events.some((e) => e.type === 'side_slot.started' && e.slot === 'docs')).toBe(false);
    expect(h.types(id)).not.toContain('slot_question.asked');
    expect(h.engine.callsFor('pilot', 'a')).toHaveLength(1);
    expect(h.registry.get(id)!.sideSlots[0]).toMatchObject({ status: 'skipped', starts: 0 });
  });

  it('runs a Side Slot switched off and on again before its turn', async () => {
    h = await harness(units(), [asking({ slotQuestions: undefined })]);
    const held = gate();
    h.engine.script('pilot', 'b', [held.step, { result: { output: 'b output' } }]);
    const id = await h.start();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'b').length === 1);
    h.registry.switchSideSlot(id, 'docs', false);
    h.registry.switchSideSlot(id, 'docs', true);
    held.open();
    await h.waitForState(id, 'completed');
    expect(ended(h).map(([s, status]) => [s, status])).toEqual([
      ['docs', 'done'],
      ['log', 'done'],
    ]);
    expect(h.registry.get(id)!.sideSlotsOff).toEqual([]);
  });

  it('refuses to switch a running Side Slot and an unknown one', async () => {
    h = await harness(units(), [asking({ slotQuestions: undefined })]);
    h.engine.script('pilot', 'docs', [{ wait: new Promise(() => {}) }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.started'));
    expect(() => h!.registry.switchSideSlot(id, 'docs', false)).toThrow(
      expect.objectContaining({ reason: 'side_slot_running' }),
    );
    expect(() => h!.registry.switchSideSlot(id, 'nope', false)).toThrow(
      expect.objectContaining({ reason: 'not_found' }),
    );
    // the one waiting behind it may be switched
    h.registry.switchSideSlot(id, 'log', false);
    await h.registry.stop(id);
  });

  it('keeps the switch over a Stop and a Resume, and over a restart', async () => {
    h = await harness(units(), [asking({ slotQuestions: undefined })]);
    h.engine.script('pilot', 'b', (call) =>
      call.index === 0 ? [{ wait: new Promise(() => {}) }] : [{ result: { output: 'b output' } }],
    );
    const id = await h.start();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'b').length === 1);
    h.registry.switchSideSlot(id, 'docs', false);
    await h.registry.stop(id);
    await h.registry.flush();

    const restarted = new MissionRegistry({
      home: h.home,
      engine: h.engine,
      host: h.host,
      git: new RealGitClient(),
    });
    restarted.events.onAny((e) => h!.events.push(e));
    await restarted.recoverInterrupted();
    expect(restarted.get(id)!.sideSlotsOff).toEqual(['docs']);
    expect(() => restarted.switchSideSlot(id, 'docs', true)).toThrow(
      expect.objectContaining({ reason: 'side_slot_not_switchable' }),
    );
    await restarted.resume(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    expect(ended(h).map(([s, status]) => [s, status])).toEqual([
      ['docs', 'skipped'],
      ['log', 'done'],
    ]);
    await restarted.flush();
  });

  it('runs a switched-off Side Slot again and leaves it on', async () => {
    h = await harness(units(), [asking({ slotQuestions: undefined })]);
    const held = gate();
    h.engine.script('pilot', 'b', [held.step, { result: { output: 'b output' } }]);
    const id = await h.start();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'b').length === 1);
    h.registry.switchSideSlot(id, 'docs', false);
    held.open();
    await h.waitForState(id, 'completed');
    h.registry.runSideSlot(id, 'docs');
    await h.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 2);
    expect(
      h.events
        .filter((e) => e.type === 'side_slot.switched')
        .map((e) => e.type === 'side_slot.switched' && e.on),
    ).toEqual([false, true]);
    expect(h.registry.get(id)!.sideSlots[0]).toMatchObject({ status: 'done', starts: 1 });
    expect(h.registry.get(id)!.sideSlotsOff).toEqual([]);
  });

  it('adds to the report how the Side Slots it could not tell the end of ended', async () => {
    h = await harness(units(), [asking()]);
    // The answer turn is held until the report is written, so neither Side Slot has ended then.
    const answer = gate();
    h.engine.script('pilot', 'a', answering([answer.step, { error: 'network down' }]));
    const held = gate();
    h.engine.script('pilot', 'b', [held.step, { result: { output: 'b output' } }]);
    const id = await h.start();
    await h.waitFor(() => h!.engine.callsFor('pilot', 'b').length === 1);
    h.registry.switchSideSlot(id, 'log', false);
    held.open();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.reported'));
    answer.open();
    await h.waitForState(id, 'completed');
    const completed = h.events.find((e) => e.type === 'mission.completed')!;
    const report = completed.type === 'mission.completed' ? completed.report : '';
    expect(report).toBe(
      [
        'All Slots completed.',
        '## Side Slots after the report',
        [
          '- **docs** (after "b"): skipped. No answer from the Pilot of "a": the Engine failed: network down',
          '- **log** (after "b"): skipped. Switched off by the Commander',
        ].join('\n'),
      ].join('\n\n'),
    );
    // The Core's own text is the result; the Core was told what the Commander switched off.
    expect(h.registry.get(id)!.result!.report).toBe('All Slots completed.');
    const finalReport = h.engine
      .callsFor('core', 'core')
      .find((c) => coreCallName(c.prompt) === 'finalReport')!;
    expect(coreCallInput(finalReport.prompt)).toMatchObject({ switchedOff: ['log'] });

    // Run again in the Completed Mission tells the new end, once.
    h.registry.runSideSlot(id, 'log');
    await h.waitFor((es) => es.filter((e) => e.type === 'mission.completed').length === 2);
    const again = h.events.filter((e) => e.type === 'mission.completed').at(-1)!;
    const second = again.type === 'mission.completed' ? again.report : '';
    expect(second.match(/## Side Slots after the report/g)).toHaveLength(1);
    expect(second).toContain('- **log** (after "b"): done');
  });

  it('leaves the report of a Mission without Side Slots as the Core wrote it', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    const id = await h.start();
    await h.waitForState(id, 'completed');
    const completed = h.events.find((e) => e.type === 'mission.completed')!;
    expect(completed.type === 'mission.completed' && completed.report).toBe('All Slots completed.');
  });

  it('completes a Mission resumed after the report with the addendum', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs')],
      [linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs' }] }])],
    );
    h.engine.script('pilot', 'docs', [{ wait: new Promise(() => {}) }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'mission.reported'));
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.started'));
    await h.registry.flush();
    const restarted = new MissionRegistry({
      home: h.home,
      engine: h.engine,
      host: h.host,
      git: new RealGitClient(),
    });
    restarted.events.onAny((e) => h!.events.push(e));
    await restarted.recoverInterrupted();
    await h.registry.stop(id);
    await restarted.resume(id);
    await h.waitFor((es) => es.some((e) => e.type === 'mission.completed'));
    const completed = h.events.find((e) => e.type === 'mission.completed')!;
    expect(completed.type === 'mission.completed' && completed.report).toContain(
      '- **docs** (after "a"): interrupted. Interrupted by a restart of the application',
    );
    await restarted.flush();
  });
});

describe('Runner scenarios with steps and working', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  const question: Question[] = [
    {
      question: 'Go on?',
      header: 'Go',
      options: [{ label: 'Yes', description: '' }],
      multiSelect: false,
    },
  ];
  const workingOf = (events: MissionEvent[]) =>
    events.flatMap((e) => (e.type === 'mission.working' ? [e.working] : []));
  const steps = (events: MissionEvent[], kind: string) =>
    events.filter((e) => e.type === 'step.ended' && e.kind === kind);
  /** A held step and the means to let it go. */
  const gate = () => {
    let open!: () => void;
    const promise = new Promise<void>((resolve) => (open = resolve));
    return { step: { wait: promise } as FakeStep, open };
  };

  it('tells that a linear Mission works, each of its steps, and that it stopped working before it completes', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS])],
      [
        linear([
          { name: 'a', unit: 'a' },
          { name: 'b', unit: 'b' },
        ]),
      ],
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');
    const types = h.types(id);
    expect(types.slice(0, 2)).toEqual(['mission.started', 'mission.working']);
    expect(workingOf(h.events)).toEqual([true, false]);
    expect(steps(h.events, 'attempt').map((e) => (e as { slot: string }).slot)).toEqual(['a', 'b']);
    expect(steps(h.events, 'core_call')).toHaveLength(h.engine.callsFor('core', 'core').length);
    expect(steps(h.events, 'core_call').every((e) => (e as { slot: string }).slot === 'core')).toBe(
      true,
    );
    expect(types.slice(-3)).toEqual(['mission.working', 'mission.state', 'mission.completed']);
  });

  it('counts a failed turn of a Pilot as a step', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0 ? [{ error: 'network down' }] : [{ result: { output: 'a done' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    expect(steps(h.events, 'attempt')).toHaveLength(1);
    expect(workingOf(h.events)).toEqual([true, false]);
    h.registry.retry(id);
    await h.waitForState(id, 'completed');
    expect(steps(h.events, 'attempt')).toHaveLength(2);
    expect(workingOf(h.events)).toEqual([true, false, true, false]);
  });

  it('does not work while it waits for the Commander, and works again after the answer', async () => {
    h = await harness(
      [unit('a', [PASS], { mayAskCommander: true })],
      [linear([{ name: 'a', unit: 'a' }])],
    );
    h.engine.script('pilot', 'a', [{ question }, { result: { output: 'a done' } }]);
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_owner');
    expect(workingOf(h.events)).toEqual([true, false]);
    h.registry.answer(id, h.registry.get(id)!.pendingQuestion!.id, { 'Go on?': 'Yes' });
    await h.waitForState(id, 'completed');
    expect(workingOf(h.events)).toEqual([true, false, true, false]);
  });

  it('does not work while it waits for usage', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0
        ? [{ usageLimit: { resetsAt: new Date(Date.now() + 40).toISOString() } }]
        : [{ result: { output: 'a done' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');
    expect(workingOf(h.events)).toEqual([true, false, true, false]);
    // The wait is inside the Attempt: one step for both turns.
    expect(steps(h.events, 'attempt')).toHaveLength(1);
  });

  it('stops working before it is Stopped, and works again after a Resume', async () => {
    h = await harness([unit('a', [PASS])], [linear([{ name: 'a', unit: 'a' }])]);
    const held = gate();
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0
        ? [{ text: 'busy' }, held.step, { result: { output: 'never' } }]
        : [{ result: { output: 'a done' } }],
    );
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text'));
    await h.registry.stop(id);
    held.open();
    expect(workingOf(h.events)).toEqual([true, false]);
    expect(h.types(id).slice(-3)).toEqual(['mission.state', 'mission.working', 'mission.stopped']);
    await h.registry.resume(id);
    await h.waitForState(id, 'completed');
    expect(workingOf(h.events)).toEqual([true, false, true, false]);
  });

  it('keeps working while a Side Slot runs and the Mission waits for the Commander', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('b', [PASS], { mayAskCommander: true }), unit('docs')],
      [
        linear([
          { name: 'a', unit: 'a', sideSlots: [{ unit: 'docs' }] },
          { name: 'b', unit: 'b' },
        ]),
      ],
    );
    const held = gate();
    h.engine.script('pilot', 'docs', [held.step, { result: { output: 'docs done' } }]);
    h.engine.script('pilot', 'b', [{ question }, { result: { output: 'b done' } }]);
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_owner');
    expect(workingOf(h.events)).toEqual([true]);
    held.open();
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.ended'));
    expect(workingOf(h.events)).toEqual([true, false]);
    expect(steps(h.events, 'side_slot').map((e) => (e as { slot: string }).slot)).toEqual(['docs']);
    h.registry.answer(id, h.registry.get(id)!.pendingQuestion!.id, { 'Go on?': 'Yes' });
    await h.waitForState(id, 'completed');
    expect(workingOf(h.events)).toEqual([true, false, true, false]);
  });

  it('does not work while a Side Slot asks the Commander after the report', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs')],
      [linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs', mayAskCommander: true }] }])],
    );
    h.engine.script('pilot', 'docs', [{ question }, { result: { output: 'docs done' } }]);
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'question.asked'));
    await h.waitFor((es) => es.some((e) => e.type === 'mission.reported'));
    await h.waitFor((es) => workingOf(es).at(-1) === false);
    expect(h.registry.get(id)!.summary.state).toBe('running');
    const before = workingOf(h.events).length;
    h.registry.answer(id, h.registry.get(id)!.sideQuestions[0]!.id, { 'Go on?': 'Yes' });
    await h.waitForState(id, 'completed');
    expect(workingOf(h.events).slice(before)).toEqual([true, false]);
    expect(h.types(id).at(-1)).toBe('mission.completed');
  });

  it('counts every Slot Question as a step of its Side Slot', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs')],
      [
        linear([
          {
            name: 'a',
            unit: 'a',
            memoryMode: 'persistent',
            sideSlots: [{ unit: 'docs', slotQuestions: [{ slot: 'a', text: 'What was hard?' }] }],
          },
        ]),
      ],
    );
    h.engine.script('pilot', 'a', (call) =>
      call.prompt.startsWith(SLOT_QUESTION_FRAME)
        ? [{ result: { output: 'Nothing.', handover: null } }]
        : [{ result: { output: 'a output' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');
    expect(steps(h.events, 'slot_question').map((e) => (e as { slot: string }).slot)).toEqual([
      'docs',
    ]);
    expect(steps(h.events, 'side_slot')).toHaveLength(1);
  });
});

describe('Runner scenarios with the Usage', () => {
  let h: Harness | undefined;
  afterEach(() => {
    h?.registry.dispose();
    return cleanup(h);
  });

  const SETTLE_MS = 10;
  const question: Question[] = [
    {
      question: 'Go on?',
      header: 'Go',
      options: [{ label: 'Yes', description: '' }],
      multiSelect: false,
    },
  ];
  /** A harness whose fake account grows with every result and whose settle reading comes soon. */
  const metered = async (units: UnitFile[], assembly: AssemblyFile) => {
    const made = await harness(units, [assembly], 'repository', {}, { usageSettleMs: SETTLE_MS });
    made.engine.account.perResult = { current: 1, weekly: 0.5 };
    return made;
  };
  /** The percents of the fake account's two windows. */
  const account = (engine: FakeEngine) => {
    const usage = engine.account.usage;
    if (usage.kind !== 'windows') throw new Error('the fake account has no windows');
    return usage;
  };
  /** Lets the account do something that is not the Mission's. */
  const raise = (engine: FakeEngine, by: number) => {
    account(engine).current.percent += by;
    account(engine).weekly.percent += by;
  };
  /** Waits until the settle reading of a stretch that just ended is taken. */
  const settle = () => new Promise((r) => setTimeout(r, SETTLE_MS * 6));
  const usageOf = (harness: Harness, id: string) => harness.registry.get(id)!.summary.usage!;
  const oneSlot = () => linear([{ name: 'a', unit: 'a' }]);

  it('gives a linear Mission the growth of the account as its Usage, and tells it on the way', async () => {
    h = await metered(
      [unit('a', [PASS]), unit('b', [PASS])],
      linear([
        { name: 'a', unit: 'a' },
        { name: 'b', unit: 'b' },
      ]),
    );
    const id = await h.start();
    await h.waitForState(id, 'completed');
    await settle();
    const grown = account(h.engine);
    expect(grown.current.percent).toBeGreaterThan(3);
    expect(usageOf(h, id)).toEqual({
      current: { percent: grown.current.percent, atLeast: false },
      weekly: { percent: grown.weekly.percent, atLeast: false },
      precision: 'fine',
      otherMissions: [],
    });
    const told = h.events.flatMap((e) =>
      e.type === 'usage.updated' ? [e.usage.current.percent] : [],
    );
    expect(told.length).toBeGreaterThan(2);
    expect(told).toEqual([...told].sort((x, y) => x - y));
    expect(told.at(-1)).toBe(grown.current.percent);
  });

  it('adds nothing for the time the Mission waits for the Commander', async () => {
    h = await metered([unit('a', [PASS], { mayAskCommander: true })], oneSlot());
    h.engine.script('pilot', 'a', [{ question }, { result: { output: 'a done' } }]);
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_owner');
    await settle();
    raise(h.engine, 20);
    h.registry.answer(id, h.registry.get(id)!.pendingQuestion!.id, { 'Go on?': 'Yes' });
    await h.waitForState(id, 'completed');
    await settle();
    expect(usageOf(h, id).current.percent).toBe(account(h.engine).current.percent - 20);
    expect(usageOf(h, id).weekly.percent).toBe(account(h.engine).weekly.percent - 20);
    expect(usageOf(h, id).current.atLeast).toBe(false);
  });

  it('adds nothing for the time the Mission waits for usage', async () => {
    h = await metered([unit('a', [PASS])], oneSlot());
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0
        ? [{ usageLimit: { resetsAt: new Date(Date.now() + SETTLE_MS * 12).toISOString() } }]
        : [{ result: { output: 'a done' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_usage');
    await settle();
    raise(h.engine, 20);
    await h.waitForState(id, 'completed');
    await settle();
    expect(usageOf(h, id).current.percent).toBe(account(h.engine).current.percent - 20);
  });

  it('adds nothing for the time the Mission is in Needs Attention', async () => {
    h = await metered([unit('a', [PASS])], oneSlot());
    h.engine.script('pilot', 'a', (call) =>
      call.index === 0 ? [{ error: 'network down' }] : [{ result: { output: 'a done' } }],
    );
    const id = await h.start();
    await h.waitForState(id, 'needs_attention');
    await settle();
    raise(h.engine, 20);
    h.registry.retry(id);
    await h.waitForState(id, 'completed');
    await settle();
    expect(usageOf(h, id).current.percent).toBe(account(h.engine).current.percent - 20);
  });

  it('adds nothing between a Stop and a Resume, and adds to what the Mission had', async () => {
    h = await metered(
      [unit('a', [PASS]), unit('b', [PASS])],
      linear([
        { name: 'a', unit: 'a' },
        { name: 'b', unit: 'b' },
      ]),
    );
    h.engine.script('pilot', 'b', (call) =>
      call.index === 0
        ? [{ text: 'busy' }, { wait: new Promise(() => {}) }]
        : [{ result: { output: 'b done' } }],
    );
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'b'));
    await h.registry.stop(id);
    await settle();
    const stopped = usageOf(h, id).current.percent;
    expect(stopped).toBe(account(h.engine).current.percent);
    expect(stopped).toBeGreaterThan(0);
    raise(h.engine, 20);
    const resumed = await h.registry.resume(id);
    expect(resumed.usage!.current.percent).toBe(stopped);
    await h.waitForState(id, 'completed');
    await settle();
    expect(usageOf(h, id).current.percent).toBe(account(h.engine).current.percent - 20);
    expect(usageOf(h, id).current.percent).toBeGreaterThan(stopped);
  });

  it('keeps the Usage over a restart and adds to it after the Resume', async () => {
    h = await metered(
      [unit('a', [PASS]), unit('b', [PASS])],
      linear([
        { name: 'a', unit: 'a' },
        { name: 'b', unit: 'b' },
      ]),
    );
    h.engine.script('pilot', 'b', (call) =>
      call.index === 0
        ? [{ text: 'busy' }, { wait: new Promise(() => {}) }]
        : [{ result: { output: 'b done' } }],
    );
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'agent.text' && e.slot === 'b'));
    await h.registry.stop(id);
    await settle();
    const stopped = usageOf(h, id);
    await h.registry.flush();

    const restarted = new MissionRegistry({
      home: h.home,
      engine: h.engine,
      host: h.host,
      git: new RealGitClient(),
      usageSettleMs: SETTLE_MS,
    });
    restarted.events.onAny((e) => h!.events.push(e));
    const [recovered] = await restarted.recoverInterrupted();
    expect(recovered!.usage).toEqual(stopped);
    raise(h.engine, 20);
    await restarted.resume(id);
    await h.waitForState(id, 'completed');
    await settle();
    restarted.dispose();
    expect(restarted.get(id)!.summary.usage!.current.percent).toBe(
      account(h.engine).current.percent - 20,
    );
  });

  it.each([
    [
      'rejects',
      (engine: FakeEngine) => {
        engine.readAccountUsage = () => Promise.reject(new Error('spawn failed'));
      },
      'spawn failed',
    ],
    [
      'answers unknown',
      (engine: FakeEngine) => {
        engine.account.usage = { kind: 'unknown', reason: 'the reading timed out', readAt: '' };
      },
      'the reading timed out',
    ],
    [
      'has no Usage Windows',
      (engine: FakeEngine) => {
        engine.account.usage = { kind: 'no_windows', readAt: '' };
      },
      NO_USAGE_WINDOWS_REASON,
    ],
  ])(
    'completes a Mission all the same when the account %s',
    async (_name, breakAccount, reason) => {
      h = await metered([unit('a', [PASS])], oneSlot());
      breakAccount(h.engine);
      const id = await h.start();
      await h.waitForState(id, 'completed');
      await settle();
      expect(h.types(id)).not.toContain('agent.error');
      expect(h.registry.get(id)!.result?.report).toBe('All Slots completed.');
      expect(usageOf(h, id)).toMatchObject({
        current: { percent: 0 },
        weekly: { percent: 0 },
        unknown: reason,
      });
    },
  );

  it('keeps adding while a Side Slot works and the Mission waits for the Commander', async () => {
    h = await metered(
      [unit('a', [PASS]), unit('b', [PASS], { mayAskCommander: true }), unit('docs')],
      linear([
        { name: 'a', unit: 'a', sideSlots: [{ unit: 'docs' }] },
        { name: 'b', unit: 'b' },
      ]),
    );
    let open!: () => void;
    const held = new Promise<void>((resolve) => (open = resolve));
    h.engine.script('pilot', 'docs', [{ wait: held }, { result: { output: 'docs done' } }]);
    h.engine.script('pilot', 'b', [{ question }, { result: { output: 'b done' } }]);
    const id = await h.start();
    await h.waitForState(id, 'waiting_for_owner');
    const waiting = account(h.engine).current.percent;
    open();
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.ended'));
    await settle();
    expect(account(h.engine).current.percent).toBe(waiting + 1);
    expect(usageOf(h, id).current.percent).toBe(waiting + 1);
    h.registry.answer(id, h.registry.get(id)!.pendingQuestion!.id, { 'Go on?': 'Yes' });
    await h.waitForState(id, 'completed');
    await settle();
    expect(usageOf(h, id).current.percent).toBe(account(h.engine).current.percent);
  });

  it('names a Mission that worked at the same time', async () => {
    h = await metered([unit('a', [PASS])], oneSlot());
    let open!: () => void;
    const held = new Promise<void>((resolve) => (open = resolve));
    h.engine.script('pilot', 'a', [{ wait: held }, { result: { output: 'a done' } }]);
    const first = await h.start();
    const worktree = join(h.repo.root, 'wt');
    await h.repo.git(['worktree', 'add', '-q', '-b', 'feature/wt', worktree]);
    const second = await h.start('feature', { checkoutPath: worktree });
    await h.waitFor((es) => es.filter((e) => e.type === 'slot.started').length === 2);
    open();
    await h.waitForState(first, 'completed');
    await h.waitForState(second, 'completed');
    await settle();
    expect(usageOf(h, first).otherMissions).toEqual([second]);
    expect(usageOf(h, second).otherMissions).toEqual([first]);
  });
});

describe('The final report', () => {
  let h: Harness | undefined;
  afterEach(() => cleanup(h));

  it('is written by a Core that is given no price and is told to write none', async () => {
    h = await harness(
      [unit('a', [PASS]), unit('docs')],
      [linear([{ name: 'a', unit: 'a', sideSlots: [{ unit: 'docs' }] }])],
    );
    let open!: () => void;
    const held = new Promise<void>((resolve) => (open = resolve));
    // The Side Slot has ended before the report, so its record goes to the Core.
    h.engine.script('core', 'core', (call) =>
      coreCallName(call.prompt) === 'finalReport'
        ? [{ wait: held }, { result: { structured: { report: 'Done.' } } }]
        : defaultCoreScript(call),
    );
    const id = await h.start();
    await h.waitFor((es) => es.some((e) => e.type === 'side_slot.ended'));
    open();
    await h.waitForState(id, 'completed');
    const prompt = h.engine
      .callsFor('core', 'core')
      .find((c) => coreCallName(c.prompt) === 'finalReport')!.prompt;
    const input = coreCallInput(prompt) as { slots: object[]; sideSlots: object[] };
    expect(input.slots.length).toBeGreaterThan(0);
    expect(input.sideSlots).toHaveLength(1);
    expect(JSON.stringify(input)).not.toMatch(/"cost"|usd|inputTokens|outputTokens/);
    expect(prompt).toContain('Write no costs, prices, token counts or usage numbers');
    expect(prompt).not.toContain('and costs');
  });
});
