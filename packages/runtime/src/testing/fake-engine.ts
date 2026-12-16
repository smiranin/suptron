import type { Cost } from '../domain/cost.js';
import { readHandoverStatus, type HandoverStatus } from '../domain/handover.js';
import type { Answers, Question } from '../domain/transcript.js';
import type { AccountUsage } from '../domain/usage.js';
import type { ActivityPhase } from '../events/mission-event.js';
import type {
  AgentEvent,
  AgentHandle,
  AgentMarker,
  AgentSpec,
  Engine,
  HealthStatus,
  ModelInfo,
  SystemTextSpec,
} from '../engine/index.js';
import { exec } from '../process/exec.js';

export type FakeStep =
  | { text: string }
  /** A sign of life (thinking, writing, a tool) with no transcript entry. */
  | { activity: { phase: ActivityPhase; detail?: string } }
  | { toolCall: { name: string; input: unknown }; result?: { output: string; isError?: boolean } }
  /** Runs a shell command in the agent's cwd (to make real commits in a temp repository). */
  | { shell: string }
  /** Asks the Commander and waits for the answer. */
  | { question: Question[] }
  /** Asks several questions at once, as parallel tool calls do, and waits for every answer. */
  | { questionsAtOnce: Question[][] }
  | {
      result: {
        output?: string;
        structured?: unknown;
        cost?: Partial<Cost>;
        /** The Status a Pilot hands over with; null leaves the Status line out. Default `done`. */
        handover?: HandoverStatus | null;
      };
    }
  /** `sessionLost`: the session the agent was to resume does not exist any more. */
  | { error: string; sessionLost?: true }
  /** The Engine refuses to go on by the usage limit until `resetsAt` (ISO); ends the turn. */
  | { usageLimit: { resetsAt: string } }
  | { delay: number }
  /** Holds the agent until the promise resolves (for Stop tests). */
  | { wait: Promise<unknown> }
  /**
   * Calls a named agent as an Engine's `Agent` tool does: the call, the called agent's own steps
   * (text, tool calls and shell commands, marked as its own), then its return unless `returns` is
   * null (a call that never came back).
   */
  | { subAgent: FakeSubAgent };

export interface FakeSubAgent {
  name: string;
  /** The called agent's own work; a delay keeps the call open for that long. */
  steps?: Extract<
    FakeStep,
    { text: string } | { toolCall: unknown } | { shell: string } | { delay: number }
  >[];
  returns?: string | null;
  isError?: boolean;
}

export interface FakeCall {
  key: string;
  spec: AgentSpec;
  prompt: string;
  /** How many times this key was called before. */
  index: number;
  sessionId: string;
  answers: Answers[];
  interrupted: boolean;
  dismissed: boolean;
}

export type FakeScript = FakeStep[] | ((call: FakeCall) => FakeStep[]);

/** The account a FakeEngine reads its Usage Windows from. Tests change it freely. */
export interface FakeAccount {
  /** What `readAccountUsage` answers. Default: windows at 0 percent, fine. */
  usage: AccountUsage;
  /** Added to both windows with every `result` an agent of this Engine reports. Default 0. */
  perResult: { current: number; weekly: number };
  /** How many times the account was read. */
  reads: number;
}

export const DEFAULT_FAKE_COST: Cost = { usd: 0.01, inputTokens: 100, outputTokens: 50 };

/** A Slot Output as a Pilot of the FakeEngine ends it: with the Status line of a Handover. */
export function handedOver(output: string, status: HandoverStatus = 'done'): string {
  return `${output}\n\nStatus: ${status}`;
}

export function scriptKey(role: AgentSpec['role'], label: string): string {
  return `${role}:${label}`;
}

/** The name of the Core call, read from the first line of the Core prompt (`# Core call: judge`). */
export function coreCallName(prompt: string): string | null {
  const match = /^# Core call: (\w+)/.exec(prompt);
  return match ? match[1]! : null;
}

/** Returns the JSON payload of a Core prompt, which CoreAgent appends in a ```json block. */
export function coreCallInput(prompt: string): unknown {
  const match = /```json\n([\s\S]*?)\n```/.exec(prompt);
  return match ? JSON.parse(match[1]!) : null;
}

/** A Core that composes a trivial prompt, judges everything as holding, and reports briefly. */
export function defaultCoreScript(call: FakeCall): FakeStep[] {
  const name = coreCallName(call.prompt);
  const input = coreCallInput(call.prompt) as Record<string, unknown> | null;
  switch (name) {
    case 'composeSlotPrompt': {
      const slot = (input?.slot as { name?: string } | undefined)?.name ?? 'slot';
      return [{ result: { structured: { prompt: `Do the work of ${slot}.` } } }];
    }
    case 'judge':
      return [{ result: { structured: { holds: true, reason: 'Looks fine.' } } }];
    case 'explainNeedsAttention':
      return [
        {
          result: {
            structured: { reason: `The Mission needs attention: ${String(input?.cause)}.` },
          },
        },
      ];
    // Hands every decision to the Commander, so a scenario opts into a Resolution by scripting one.
    case 'resolveAttention':
      return [
        {
          result: {
            structured: {
              decision: 'commander',
              reason: `The Mission needs attention: ${String(input?.cause)}.`,
            },
          },
        },
      ];
    case 'finalReport':
      return [{ result: { structured: { report: 'All Slots completed.' } } }];
    default:
      return [{ error: `Unknown Core call in prompt: ${call.prompt.slice(0, 80)}` }];
  }
}

class Deferred<T> {
  resolve!: (value: T) => void;
  reject!: (error: unknown) => void;
  readonly promise = new Promise<T>((resolve, reject) => {
    this.resolve = resolve;
    this.reject = reject;
  });
}

class Interrupted extends Error {
  constructor() {
    super('interrupted');
  }
}

class FakeAgentHandle implements AgentHandle {
  private prompt: string | null = null;
  private pending: Deferred<void> | null = null;
  private interrupted = false;
  private readonly abort = new AbortController();

  constructor(
    private readonly engine: FakeEngine,
    private readonly spec: AgentSpec,
    private readonly sessionIdValue: string,
  ) {}

  send(prompt: string): void {
    this.prompt = prompt;
  }

  async interrupt(): Promise<void> {
    this.interrupted = true;
    this.abort.abort();
    this.pending?.reject(new Interrupted());
  }

  async close(): Promise<void> {}

  /**
   * A Pilot's output gets the Status line a real Pilot is told to write, unless the script wrote
   * one itself, asked for none, or the output is empty (an empty output is an Engine error).
   */
  private output(result: { output?: string; handover?: HandoverStatus | null }): string {
    const output = result.output ?? '';
    const status = result.handover === undefined ? 'done' : result.handover;
    if (this.spec.role !== 'pilot' || status === null || output.trim() === '') return output;
    return readHandoverStatus(output) === null ? handedOver(output, status) : output;
  }

  /** Waits `ms`; an interrupt ends the wait at once. */
  private pause(ms: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      this.abort.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new Interrupted());
        },
        { once: true },
      );
    });
  }

  /**
   * Plays a step of work (a text, a tool call or a shell command), marked as a called agent's
   * when `agent` is given. False when a failed shell command ended the turn.
   */
  private async *work(
    step: Extract<FakeStep, { text: string } | { toolCall: unknown } | { shell: string }>,
    agent?: AgentMarker,
  ): AsyncGenerator<AgentEvent, boolean> {
    const marker = agent && { agent };
    if ('text' in step) {
      yield { type: 'text', text: step.text, ...marker };
    } else if ('toolCall' in step) {
      const id = `tool-${this.engine.nextId()}`;
      yield {
        type: 'tool_call',
        id,
        name: step.toolCall.name,
        input: step.toolCall.input,
        ...marker,
      };
      yield {
        type: 'tool_result',
        toolCallId: id,
        output: step.result?.output ?? '',
        isError: step.result?.isError ?? false,
        ...marker,
      };
    } else {
      const id = `tool-${this.engine.nextId()}`;
      yield { type: 'tool_call', id, name: 'Bash', input: { command: step.shell }, ...marker };
      const result = await exec('sh', ['-c', step.shell], {
        cwd: this.spec.cwd,
        signal: this.abort.signal,
      });
      yield {
        type: 'tool_result',
        toolCallId: id,
        output: (result.stdout + result.stderr).trim(),
        isError: result.code !== 0,
        ...marker,
      };
      if (result.code !== 0) {
        yield {
          type: 'error',
          message: `FakeEngine shell step failed: ${step.shell}\n${result.stderr}`,
        };
        return false;
      }
    }
    return true;
  }

  async *events(): AsyncIterable<AgentEvent> {
    if (this.prompt === null) throw new Error('FakeEngine: send() must be called before events()');
    const key = scriptKey(this.spec.role, this.spec.label);
    const call: FakeCall = {
      key,
      spec: this.spec,
      prompt: this.prompt,
      index: this.engine.calls.filter((c) => c.key === key).length,
      sessionId: this.sessionIdValue,
      answers: [],
      interrupted: false,
      dismissed: false,
    };
    this.engine.calls.push(call);
    const script = this.engine.scriptFor(this.spec);
    const steps = typeof script === 'function' ? script(call) : script;
    try {
      yield { type: 'session', sessionId: this.sessionIdValue };
      for (const step of steps) {
        if (this.interrupted) break;
        if ('text' in step || 'toolCall' in step || 'shell' in step) {
          if (!(yield* this.work(step))) return;
        } else if ('activity' in step) {
          yield { type: 'activity', ...step.activity };
        } else if ('subAgent' in step) {
          const { name, steps = [], returns = 'done', isError = false } = step.subAgent;
          const callId = `tool-${this.engine.nextId()}`;
          yield { type: 'tool_call', id: callId, name: 'Agent', input: { subagent_type: name } };
          yield { type: 'sub_agent_called', callId, name };
          for (const inner of steps) {
            if ('delay' in inner) await this.pause(inner.delay);
            else if (!(yield* this.work(inner, { name, callId }))) return;
          }
          if (returns !== null) {
            yield { type: 'tool_result', toolCallId: callId, output: returns, isError };
            yield { type: 'sub_agent_returned', callId, name, isError };
          }
        } else if ('question' in step) {
          const pending = new Deferred<void>();
          this.pending = pending;
          const id = `q-${this.engine.nextId()}`;
          yield {
            type: 'question',
            id,
            questions: step.question,
            respond: (answers) => {
              call.answers.push(answers);
              pending.resolve();
            },
            dismiss: () => {
              call.dismissed = true;
              pending.reject(new Interrupted());
            },
          };
          await pending.promise;
          this.pending = null;
        } else if ('questionsAtOnce' in step) {
          const pendings = step.questionsAtOnce.map(() => new Deferred<void>());
          for (const [index, questions] of step.questionsAtOnce.entries()) {
            const pending = pendings[index]!;
            yield {
              type: 'question',
              id: `q-${this.engine.nextId()}`,
              questions,
              respond: (answers) => {
                call.answers.push(answers);
                pending.resolve();
              },
              dismiss: () => {
                call.dismissed = true;
                pending.reject(new Interrupted());
              },
            };
          }
          await Promise.all(pendings.map((p) => p.promise));
        } else if ('result' in step) {
          this.engine.countResult();
          yield {
            type: 'result',
            output: this.output(step.result),
            ...(step.result.structured !== undefined && { structured: step.result.structured }),
            cost: { ...DEFAULT_FAKE_COST, ...step.result.cost },
            sessionId: this.sessionIdValue,
          };
          return;
        } else if ('error' in step) {
          yield {
            type: 'error',
            message: step.error,
            ...(step.sessionLost && { sessionLost: true as const }),
          };
          return;
        } else if ('usageLimit' in step) {
          yield { type: 'usage_limit', resetsAt: step.usageLimit.resetsAt };
          return;
        } else if ('delay' in step) {
          await this.pause(step.delay);
        } else if ('wait' in step) {
          const pending = new Deferred<void>();
          this.pending = pending;
          void step.wait.then(
            () => pending.resolve(),
            (e) => pending.reject(e),
          );
          await pending.promise;
          this.pending = null;
        }
      }
    } catch (error) {
      if (error instanceof Interrupted) {
        call.interrupted = true;
        return;
      }
      throw error;
    }
    if (this.interrupted) call.interrupted = true;
  }
}

/**
 * A scripted Engine: a test registers a script per `role:label` and the handle plays it.
 * Every created agent, its prompt and its answers are recorded in `calls` for assertions.
 */
export class FakeEngine implements Engine {
  readonly calls: FakeCall[] = [];
  readonly scripts = new Map<string, FakeScript>();
  models: ModelInfo[] = [
    { id: 'sonnet', displayName: 'Claude Sonnet' },
    { id: 'opus', displayName: 'Claude Opus' },
  ];
  health: HealthStatus = { ok: true };
  account: FakeAccount = {
    usage: {
      kind: 'windows',
      current: { percent: 0, resetsAt: null },
      weekly: { percent: 0, resetsAt: null },
      precision: 'fine',
      readAt: new Date(0).toISOString(),
    },
    perResult: { current: 0, weekly: 0 },
    reads: 0,
  };
  private counter = 0;
  /** Scripts for Pilots without a registered script. */
  defaultPilotScript: FakeScript = (call) => [
    { text: `Working on ${call.spec.label}.` },
    { result: { output: `${call.spec.label} output` } },
  ];
  defaultCoreScript: FakeScript = defaultCoreScript;

  nextId(): number {
    return ++this.counter;
  }

  script(role: AgentSpec['role'], label: string, script: FakeScript): this {
    this.scripts.set(scriptKey(role, label), script);
    return this;
  }

  /** Convenience: a Pilot that emits one text and finishes with `output`. */
  pilot(label: string, output: string, extra: FakeStep[] = []): this {
    return this.script('pilot', label, [
      { text: `Working on ${label}.` },
      ...extra,
      { result: { output } },
    ]);
  }

  scriptFor(spec: AgentSpec): FakeScript {
    return (
      this.scripts.get(scriptKey(spec.role, spec.label)) ??
      (spec.role === 'core' ? this.defaultCoreScript : this.defaultPilotScript)
    );
  }

  callsFor(role: AgentSpec['role'], label: string): FakeCall[] {
    const key = scriptKey(role, label);
    return this.calls.filter((c) => c.key === key);
  }

  async listModels(): Promise<ModelInfo[]> {
    return this.models;
  }

  async healthCheck(): Promise<HealthStatus> {
    return this.health;
  }

  systemText(spec: SystemTextSpec): string {
    return [spec.systemPrompt.rules, spec.systemPrompt.instructions].join('\n\n');
  }

  /** Answers a copy of the account's state, read now. */
  async readAccountUsage(): Promise<AccountUsage> {
    this.account.reads += 1;
    return { ...structuredClone(this.account.usage), readAt: new Date().toISOString() };
  }

  /** An agent reports a result: the account's windows grow by `perResult`. */
  countResult(): void {
    const { usage, perResult } = this.account;
    if (usage.kind !== 'windows') return;
    usage.current.percent += perResult.current;
    usage.weekly.percent += perResult.weekly;
  }

  createAgent(spec: AgentSpec): AgentHandle {
    const sessionId = spec.resumeSessionId ?? `fake-session-${this.nextId()}`;
    return new FakeAgentHandle(this, spec, sessionId);
  }
}
