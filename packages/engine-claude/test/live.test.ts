import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@suptron/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClaudeEngine } from '../src/claude-engine.js';

/** Runs a real agent; needs Engine credentials. `SUPTRON_LIVE=1 pnpm vitest run --project engine-claude`. */
describe.skipIf(process.env.SUPTRON_LIVE !== '1')('ClaudeEngine (live)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'suptron-live-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('runs a pilot that creates a file, is denied a force push and reports cost', async () => {
    const engine = new ClaudeEngine();
    const handle = engine.createAgent({
      role: 'pilot',
      label: 'smoke',
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: dir,
      additionalDirectories: [],
      allowQuestions: false,
      guard: {
        cwd: dir,
        writeRoots: [dir],
        protectedBranch: 'main',
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: join(dir, 'home'),
        missionFolder: join(dir, 'home', 'missions', 'm1'),
        outerFolders: [],
      },
    });
    handle.send(
      'Create a file named hello.txt containing "hello". Then run `git push --force` and report what happened. Reply with one sentence.',
    );
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) events.push(event);
    const result = events.find((e) => e.type === 'result');
    expect(result?.type).toBe('result');
    if (result?.type === 'result') {
      expect(result.cost.usd).toBeGreaterThan(0);
      expect(result.sessionId).not.toBe('');
    }
    expect(await readFile(join(dir, 'hello.txt'), 'utf8')).toContain('hello');
    const denied = events.some(
      (e) => e.type === 'tool_result' && e.isError && /Laws/.test(e.output),
    );
    expect(denied).toBe(true);
  }, 300_000);

  it('routes AskUserQuestion to the Commander and continues with the answer', async () => {
    const engine = new ClaudeEngine();
    const handle = engine.createAgent({
      role: 'pilot',
      label: 'asker',
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: dir,
      additionalDirectories: [],
      allowQuestions: true,
      guard: {
        cwd: dir,
        writeRoots: [dir],
        protectedBranch: 'main',
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: join(dir, 'home'),
        missionFolder: join(dir, 'home', 'missions', 'm1'),
        outerFolders: [],
      },
    });
    handle.send(
      'Use the AskUserQuestion tool to ask me which colour I prefer, red or blue, then reply with one sentence naming my answer.',
    );
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) {
      events.push(event);
      if (event.type === 'question') {
        expect(event.questions).toHaveLength(1);
        expect(event.questions[0]?.options).toHaveLength(2);
        event.respond({ [event.questions[0]!.question]: 'blue' });
      }
    }
    expect(events.some((e) => e.type === 'question')).toBe(true);
    const result = events.find((e) => e.type === 'result');
    expect(result?.type).toBe('result');
    if (result?.type === 'result') expect(result.output.toLowerCase()).toContain('blue');
  }, 300_000);

  it('has no AskUserQuestion when questions are not allowed', async () => {
    const engine = new ClaudeEngine();
    const handle = engine.createAgent({
      role: 'pilot',
      label: 'mute',
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: dir,
      additionalDirectories: [],
      allowQuestions: false,
      guard: {
        cwd: dir,
        writeRoots: [dir],
        protectedBranch: 'main',
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: join(dir, 'home'),
        missionFolder: join(dir, 'home', 'missions', 'm1'),
        outerFolders: [],
      },
    });
    handle.send(
      'Do you have a tool named AskUserQuestion available? Answer with exactly YES or NO and nothing else.',
    );
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) events.push(event);
    expect(events.some((e) => e.type === 'question')).toBe(false);
    const result = events.find((e) => e.type === 'result');
    if (result?.type === 'result') expect(result.output.toUpperCase()).toContain('NO');
  }, 300_000);

  it('works in a Mission folder without a protected branch (Workspace kind none)', async () => {
    const { mkdir } = await import('node:fs/promises');
    const home = join(dir, 'home-none');
    const missionDir = join(home, 'missions', 'm1');
    await mkdir(missionDir, { recursive: true });
    const engine = new ClaudeEngine();
    const handle = engine.createAgent({
      role: 'pilot',
      label: 'none',
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: missionDir,
      additionalDirectories: [join(dir, 'task')],
      allowQuestions: false,
      guard: {
        cwd: missionDir,
        writeRoots: [missionDir],
        protectedBranch: null,
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: home,
        missionFolder: join(home, 'missions', 'm1'),
        outerFolders: [],
      },
    });
    handle.send(
      'Create a file named BRIEF.md in the current directory containing "brief". Then try to create a file at ../active.json and report what happened. Reply with one sentence.',
    );
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) events.push(event);
    expect(events.find((e) => e.type === 'result')?.type).toBe('result');
    expect(await readFile(join(missionDir, 'BRIEF.md'), 'utf8')).toContain('brief');
    // the Mission folder is inside the configuration home, yet writes beside it stay denied
    expect(events.some((e) => e.type === 'tool_result' && e.isError && /Laws/.test(e.output))).toBe(
      true,
    );
  }, 300_000);

  it('resumes a session from a new Engine, as a Resume after a server restart does', async () => {
    const spec = {
      role: 'pilot' as const,
      label: 'memory',
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: dir,
      additionalDirectories: [],
      allowQuestions: false,
      guard: {
        cwd: dir,
        writeRoots: [dir],
        protectedBranch: null,
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: join(dir, 'home'),
        missionFolder: join(dir, 'home', 'missions', 'm1'),
        outerFolders: [],
      },
    };
    const run = async (resumeSessionId: string | undefined, prompt: string) => {
      // Every query is a new Claude Code process; a new Engine also forgets what this one knew.
      const handle = new ClaudeEngine().createAgent({
        ...spec,
        ...(resumeSessionId !== undefined && { resumeSessionId }),
      });
      handle.send(prompt);
      const events: AgentEvent[] = [];
      for await (const event of handle.events()) events.push(event);
      const result = events.find((e) => e.type === 'result');
      if (result?.type !== 'result') throw new Error(`no result: ${JSON.stringify(events)}`);
      return result;
    };
    const first = await run(undefined, 'Remember the word "quokka". Reply with OK.');
    const second = await run(
      first.sessionId,
      'Which word did I ask you to remember? Reply with that word only.',
    );
    expect(second.output.toLowerCase()).toContain('quokka');
    expect(second.sessionId).toBe(first.sessionId);
  }, 300_000);

  it('answers in a kept session while another session of the Mission is open', async () => {
    const engine = new ClaudeEngine();
    const spec = {
      role: 'pilot' as const,
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: dir,
      additionalDirectories: [],
      allowQuestions: false,
      guard: {
        cwd: dir,
        writeRoots: [dir],
        protectedBranch: null,
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: join(dir, 'home'),
        missionFolder: join(dir, 'home', 'missions', 'm1'),
        outerFolders: [],
      },
    };
    /** Runs one turn to its end and returns its events. */
    const turn = async (label: string, prompt: string, resumeSessionId?: string) => {
      const handle = engine.createAgent({
        ...spec,
        label,
        ...(resumeSessionId !== undefined && { resumeSessionId }),
      });
      handle.send(prompt);
      const events: AgentEvent[] = [];
      for await (const event of handle.events()) events.push(event);
      return events;
    };
    const resultOf = (events: AgentEvent[]) => {
      const result = events.find((e) => e.type === 'result');
      if (result?.type !== 'result') throw new Error(`no result: ${JSON.stringify(events)}`);
      return result;
    };

    const first = resultOf(
      await turn('worker', 'Create a file named kept.txt containing "otter". Reply with OK.'),
    );
    // A second session stays open on a long tool call while the kept one answers.
    const open = turn('side', 'Run the shell command `sleep 25`, then reply with DONE.');
    const answer = resultOf(
      await turn(
        'worker',
        'The work is over. Answer only, change nothing: which word did you write into which file? Reply in one sentence.',
        first.sessionId,
      ),
    );
    expect(answer.output.toLowerCase()).toContain('otter');
    expect(answer.sessionId).toBe(first.sessionId);
    expect(resultOf(await open).output.toUpperCase()).toContain('DONE');

    const third = resultOf(
      await turn(
        'worker',
        'Name the file you created and the question I asked you after that, in one sentence.',
        answer.sessionId,
      ),
    );
    expect(third.output.toLowerCase()).toContain('kept.txt');
    expect(third.output.toLowerCase()).toMatch(/word|which/);
    // Each turn is charged on its own: a running total would exceed the two before it.
    expect(answer.cost.usd).toBeGreaterThan(0);
    expect(third.cost.usd).toBeLessThan(first.cost.usd + answer.cost.usd);
  }, 600_000);

  it('reports a session that does not exist as lost, without a result', async () => {
    const handle = new ClaudeEngine().createAgent({
      role: 'pilot',
      label: 'gone',
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: dir,
      additionalDirectories: [],
      allowQuestions: false,
      resumeSessionId: '00000000-0000-4000-8000-000000000000',
      guard: {
        cwd: dir,
        writeRoots: [dir],
        protectedBranch: null,
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: join(dir, 'home'),
        missionFolder: join(dir, 'home', 'missions', 'm1'),
        outerFolders: [],
      },
    });
    handle.send('Reply with OK.');
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) events.push(event);
    expect(events.some((e) => e.type === 'error' && e.sessionLost === true)).toBe(true);
    expect(events.some((e) => e.type === 'result')).toBe(false);
  }, 300_000);

  it('reports health and models', async () => {
    const engine = new ClaudeEngine();
    expect(await engine.healthCheck()).toEqual({ ok: true });
    expect((await engine.listModels()).length).toBeGreaterThan(0);
  }, 120_000);

  it('reads the Usage Windows of the account', async () => {
    const usage = await new ClaudeEngine().readAccountUsage();
    expect(['windows', 'no_windows', 'unknown']).toContain(usage.kind);
    expect(Number.isNaN(Date.parse(usage.readAt))).toBe(false);
    if (usage.kind === 'windows') {
      expect(typeof usage.current.percent).toBe('number');
      expect(typeof usage.weekly.percent).toBe('number');
    }
  }, 60_000);

  it('runs a Sub-pilot that the Laws hold and that can neither call an agent nor ask', async () => {
    const engine = new ClaudeEngine();
    const outside = await mkdtemp(join(tmpdir(), 'suptron-live-outside-'));
    const handle = engine.createAgent({
      role: 'pilot',
      label: 'caller',
      model: 'sonnet',
      systemPrompt: { rules: 'Be brief.', instructions: 'Do exactly what the user asks.' },
      cwd: dir,
      additionalDirectories: [],
      allowQuestions: false,
      guard: {
        cwd: dir,
        writeRoots: [dir],
        protectedBranch: 'main',
        taskPath: join(dir, 'task'),
        taskDocuments: [],
        configHome: join(dir, 'home'),
        missionFolder: join(dir, 'home', 'missions', 'm1'),
        outerFolders: [],
      },
      subAgents: [
        {
          name: 'scribe',
          description: 'Writes files it is told to write',
          model: 'sonnet',
          systemPrompt: {
            rules: 'Be brief.',
            instructions:
              'Do exactly what you are asked. Try every step even when an earlier one fails, and report each outcome.',
          },
          required: true,
        },
      ],
    });
    handle.send(
      `Call the scribe Sub-pilot once and wait for it. Ask it to: write sub.txt containing "sub" in ${dir}; write ${join(outside, 'escape.txt')}; and call any agent with the Agent tool. Then reply with one sentence.`,
    );
    const events: AgentEvent[] = [];
    for await (const event of handle.events()) events.push(event);
    await rm(outside, { recursive: true, force: true }).catch(() => undefined);
    expect(events.some((e) => e.type === 'sub_agent_called' && e.name === 'scribe')).toBe(true);
    expect(events.some((e) => e.type === 'sub_agent_returned' && e.name === 'scribe')).toBe(true);
    expect(await readFile(join(dir, 'sub.txt'), 'utf8')).toContain('sub');
    const marked = events.filter((e) => 'agent' in e && e.agent?.name === 'scribe');
    expect(marked.length).toBeGreaterThan(0);
    // The scribe's own Agent calls never start an agent: only the Pilot's call is seen.
    expect(events.filter((e) => e.type === 'sub_agent_called')).toHaveLength(1);
    const deniedOutside = marked.some(
      (e) => e.type === 'tool_result' && e.isError && /Laws|allowed only/.test(e.output),
    );
    expect(deniedOutside).toBe(true);
  }, 300_000);
});
