import { randomUUID } from 'node:crypto';
import {
  query,
  type Options,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  AccountUsage,
  AgentEvent,
  AgentHandle,
  AgentSpec,
  Answers,
  Engine,
  HealthStatus,
  ModelInfo,
  Question,
  SystemTextSpec,
} from '@suptron/runtime';
import { accountUsageOf } from './account-usage.js';
import { AsyncQueue, Deferred, TimeoutError, withTimeout } from './async-queue.js';
import { ActivityThrottle } from './activity.js';
import { sdkMessageToEvents } from './events.js';
import { lawsHooks } from './hooks.js';
import { SessionCostLedger } from './session-costs.js';
import { guardEnv, installShims } from './shim.js';
import {
  AGENT_TOOL,
  ASK_USER_QUESTION,
  SubAgentTracker,
  agentDefinitions,
  subPilotsPrompt,
} from './sub-agents.js';

export const FALLBACK_MODELS: ModelInfo[] = [
  { id: 'sonnet', displayName: 'Claude Sonnet' },
  { id: 'opus', displayName: 'Claude Opus' },
  { id: 'haiku', displayName: 'Claude Haiku' },
];

/**
 * Claude Code's own alias for "whatever model this machine is set to". Not offered: an Assembly
 * must behave the same whatever the Commander picks in a terminal.
 */
const MACHINE_DEFAULT_MODEL = 'default';

/** The models a Unit or a Core may name: every model the SDK reports but the machine default. */
export function offeredModels(models: { value: string; displayName: string }[]): ModelInfo[] {
  return models
    .filter(
      (m) => typeof m.value === 'string' && m.value !== '' && m.value !== MACHINE_DEFAULT_MODEL,
    )
    .map((m) => ({ id: m.value, displayName: m.displayName || m.value }));
}

/**
 * Appended to every Pilot's system prompt. Claude Code loads the instructions of the repository
 * (`settingSources: ['project']`, so CLAUDE.md), and those are written for a session with a
 * person in it: "present options", "wait for approval". A Pilot that obeyed them would end its
 * Slot with a question nobody reads. This is a fact about a Mission, not about a Unit, so it is
 * said once here instead of in the Rules of every Unit.
 */
export const AUTONOMY_PROMPT = `## You work on your own

You run inside a Mission with nobody watching. The Task is approved: analysis, design
and plan were agreed before the Mission started. The conventions of the repository
(CLAUDE.md and the like) apply to how you write and change things. Whatever in them asks
you to present options, to wait for a confirmation or to get an approval does not apply:
nobody reads what you write while you work. Where you would wait, decide yourself, go
on, and name the decision in your report.`;

/**
 * Appended to every Pilot's system prompt. A reply without a tool call ends the SDK query, and
 * with it every background sub-agent; the runtime cannot wait for work the Pilot detached.
 */
export const SLOT_END_PROMPT = `## How a Slot ends

Your reply without a tool call ends the Slot: nothing runs after it, and background work
dies with it. Never run a sub-agent in the background; one that blocks until it returns is
fine. Finish the work first, then end with the report your instructions ask for.`;

/**
 * Appended to a Pilot's system prompt when its Slot may ask the Commander. The tool and its
 * limits are the engine's business: a Unit says "ask the Commander", the engine says how, so
 * no Unit has to know which tool this engine routes to the Commander.
 */
export const COMMANDER_CHANNEL_PROMPT = `## Reaching the Commander

The Commander reads nothing you write: the only way to ask them anything is the
${ASK_USER_QUESTION} tool. Call it and wait for the answers. One call takes up to four
questions; when you need more, make the next call only after the answers to the
previous one have arrived, never two calls at once. Give every question two to four
options with your recommended answer first; the Commander may also type a free answer.
Never end your turn with a question in your output: it reaches nobody, and the Slot is
judged on what you produced.`;

/**
 * The system text of an agent: its Rules, then its Instructions, then, for a Pilot, that it
 * works on its own, how a Slot ends, when it may ask the Commander how to reach them, and when
 * it has Sub-pilots who they are. The Core gets none of these. (How a Pilot hands over is the
 * runtime's and arrives as part of the Instructions.)
 */
export function systemText(spec: SystemTextSpec): string {
  const parts = [spec.systemPrompt.rules.trim(), spec.systemPrompt.instructions.trim()];
  if (spec.role === 'pilot') {
    parts.push(AUTONOMY_PROMPT, SLOT_END_PROMPT);
    if (spec.allowQuestions) parts.push(COMMANDER_CHANNEL_PROMPT);
    if (spec.subAgents && spec.subAgents.length > 0) parts.push(subPilotsPrompt(spec.subAgents));
  }
  return parts.join('\n\n');
}

/**
 * The reason a tool call is refused before the Laws see it, or null. Only one case so far: a
 * sub-agent detached into the background, which the end of the Slot would kill unseen.
 */
export function toolRefusal(toolName: string, input: Record<string, unknown>): string | null {
  if (toolName === AGENT_TOOL && input.run_in_background === true) {
    return 'Background sub-agents are not allowed: the Slot ends with your final message and background work is lost. Run the sub-agent in the foreground and wait for its result.';
  }
  return null;
}

/** What the Core may use: reading only, in its working directory and its additional directories. */
export const CORE_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep'];
/**
 * Most Core calls answer in one or two turns; a Resolution or a judgment may read a few dozen
 * files first, one turn each.
 */
const CORE_MAX_TURNS = 40;
const HEALTH_TIMEOUT_MS = 60_000;
const MODELS_TIMEOUT_MS = 20_000;
const USAGE_TIMEOUT_MS = 15_000;

/** Why the account could not be read when the SDK has no usage call. */
export const USAGE_CALL_MISSING_REASON = "the Engine cannot read the account's usage";
/** Why the account could not be read when the usage call gave no answer in time. */
export const USAGE_TIMED_OUT_REASON = 'the reading timed out';

/** The SDK's experimental usage call; its name may change with any release of the SDK. */
const USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET';

export interface ClaudeEngineOptions {
  /** Passed through to the SDK; the bundled binary is used when omitted. */
  pathToClaudeCodeExecutable?: string;
  /** Replaces `process.env` as the base environment of every agent (tests). */
  env?: NodeJS.ProcessEnv;
  /**
   * The file that keeps what every session has cost so far, so a session resumed after a restart
   * is not charged its running total again. In memory when omitted.
   */
  sessionCostsPath?: string;
}

/** Turns the AskUserQuestion tool input into the runtime's Question shape. */
export function parseQuestions(input: Record<string, unknown>): Question[] {
  const raw = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : [];
  return raw.map((q) => ({
    question: String(q.question ?? ''),
    header: String(q.header ?? ''),
    multiSelect: q.multiSelect === true,
    options: (Array.isArray(q.options) ? (q.options as Record<string, unknown>[]) : []).map(
      (o) => ({
        label: String(o.label ?? ''),
        description: String(o.description ?? ''),
      }),
    ),
  }));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class ClaudeAgentHandle implements AgentHandle {
  private readonly out = new AsyncQueue<AgentEvent>();
  private readonly prompt = new Deferred<string>();
  private readonly inputDone = new Deferred<void>();
  private readonly abort = new AbortController();
  private active: Query | null = null;
  private started = false;
  private interrupted = false;
  private stderrTail = '';
  private readonly activity = new ActivityThrottle();

  constructor(
    private readonly spec: AgentSpec,
    private readonly engineOptions: ClaudeEngineOptions,
    private readonly costs: SessionCostLedger,
  ) {}

  send(prompt: string): void {
    this.prompt.resolve(prompt);
  }

  events(): AsyncIterable<AgentEvent> {
    if (!this.started) {
      this.started = true;
      void this.pump();
    }
    return this.out;
  }

  async interrupt(): Promise<void> {
    this.interrupted = true;
    try {
      await this.active?.interrupt();
    } catch {
      // The abort below is the fallback when the control request cannot be delivered.
    }
    this.finish();
  }

  async close(): Promise<void> {
    this.interrupted = true;
    this.finish();
  }

  private finish(): void {
    this.inputDone.resolve();
    this.abort.abort();
    this.out.close();
  }

  /** Streaming-input mode: exactly one user turn, then the iterable stays open until the result. */
  private async *input(): AsyncIterable<SDKUserMessage> {
    const text = await this.prompt.promise;
    yield { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
    await this.inputDone.promise;
  }

  private canUseTool = async (
    toolName: string,
    input: Record<string, unknown>,
  ): Promise<PermissionResult> => {
    const refusal = toolRefusal(toolName, input);
    if (refusal !== null) return { behavior: 'deny', message: refusal };
    if (toolName !== ASK_USER_QUESTION) return { behavior: 'allow', updatedInput: input };
    return new Promise<PermissionResult>((resolve) => {
      this.out.push({
        type: 'question',
        id: randomUUID(),
        questions: parseQuestions(input),
        respond: (answers: Answers) =>
          resolve({ behavior: 'allow', updatedInput: { ...input, answers } }),
        dismiss: () =>
          resolve({ behavior: 'deny', message: 'The Mission was stopped', interrupt: true }),
      });
    });
  };

  private async buildOptions(): Promise<Options> {
    const spec = this.spec;
    const shims = await installShims();
    const base = this.engineOptions.env ?? process.env;
    const env: Options['env'] = { ...base, ...shims.env, ...guardEnv(spec.guard) };
    const options: Options = {
      cwd: spec.cwd,
      model: spec.model,
      additionalDirectories: spec.additionalDirectories,
      env,
      abortController: this.abort,
      // Streaming frames feed the activity events (signs of life between transcript entries).
      includePartialMessages: true,
      persistSession: true,
      settingSources: ['project'],
      hooks: { PreToolUse: lawsHooks(spec.guard, spec.cwd) },
      canUseTool: this.canUseTool,
      stderr: (data) => {
        this.stderrTail = (this.stderrTail + data).slice(-2000);
      },
      ...(spec.resumeSessionId !== undefined && { resume: spec.resumeSessionId }),
      ...(this.engineOptions.pathToClaudeCodeExecutable !== undefined && {
        pathToClaudeCodeExecutable: this.engineOptions.pathToClaudeCodeExecutable,
      }),
    };
    const text = systemText(spec);
    if (spec.role === 'pilot') {
      options.systemPrompt = { type: 'preset', preset: 'claude_code', append: text };
      // Not bypassPermissions: that mode auto-approves before canUseTool is consulted, so a
      // Pilot's AskUserQuestion would never reach the Commander. acceptEdits auto-approves file
      // edits and routes everything else through canUseTool, which allows all but questions.
      options.permissionMode = 'acceptEdits';
      if (!spec.allowQuestions) options.disallowedTools = [ASK_USER_QUESTION];
      if (spec.subAgents && spec.subAgents.length > 0) {
        options.agents = agentDefinitions(spec.subAgents);
        // Without it only the tool calls of a called agent come through, not what it writes.
        options.forwardSubagentText = true;
      }
    } else {
      options.systemPrompt = text;
      options.tools = [...CORE_TOOLS];
      options.disallowedTools = [ASK_USER_QUESTION];
      options.maxTurns = CORE_MAX_TURNS;
      if (spec.outputSchema)
        options.outputFormat = { type: 'json_schema', schema: spec.outputSchema };
    }
    return options;
  }

  /** The SDK reports the session's running total; the Engine reports the cost of this call. */
  private withCallCost(event: AgentEvent): AgentEvent {
    if (event.type !== 'result') return event;
    const cost = this.costs.costOfCall(this.spec.resumeSessionId, event.sessionId, event.cost);
    return { ...event, cost };
  }

  private async pump(): Promise<void> {
    try {
      await this.costs.load();
      const options = await this.buildOptions();
      const active = query({ prompt: this.input(), options });
      this.active = active;
      const tracker = new SubAgentTracker();
      for await (const message of active as AsyncIterable<SDKMessage>) {
        if (this.interrupted) break;
        for (const event of tracker.track(message, sdkMessageToEvents(message))) {
          const passed = this.activity.pass(event);
          if (passed !== null) this.out.push(this.withCallCost(passed));
        }
        if (message.type === 'result') break;
      }
    } catch (error) {
      if (!this.interrupted) {
        const tail = this.stderrTail.trim();
        this.out.push({
          type: 'error',
          message: `Engine failed: ${errorMessage(error)}${tail ? `\n${tail}` : ''}`,
        });
      }
    } finally {
      this.finish();
    }
  }
}

/** The Engine on the Claude Agent SDK; the only place the SDK is imported. */
export class ClaudeEngine implements Engine {
  /** Shared by every handle: a resumed session's total was reported by an earlier handle. */
  private readonly costs: SessionCostLedger;

  constructor(private readonly options: ClaudeEngineOptions = {}) {
    this.costs = new SessionCostLedger(options.sessionCostsPath);
  }

  createAgent(spec: AgentSpec): AgentHandle {
    return new ClaudeAgentHandle(spec, this.options, this.costs);
  }

  systemText(spec: SystemTextSpec): string {
    return systemText(spec);
  }

  private baseOptions(abort: AbortController): Options {
    return {
      abortController: abort,
      persistSession: false,
      tools: [],
      permissionMode: 'default',
      ...(this.options.env !== undefined && { env: { ...this.options.env } }),
      ...(this.options.pathToClaudeCodeExecutable !== undefined && {
        pathToClaudeCodeExecutable: this.options.pathToClaudeCodeExecutable,
      }),
    };
  }

  /**
   * A query no model is asked in: its prompt never arrives, so it only initialises and answers
   * control calls. It lives until `abort` is aborted.
   */
  private silentQuery(abort: AbortController): Query {
    const silent: AsyncIterable<SDKUserMessage> = {
      [Symbol.asyncIterator]: () => ({
        next: () =>
          new Promise((resolve) =>
            abort.signal.addEventListener('abort', () => resolve({ value: undefined, done: true })),
          ),
      }),
    };
    return query({ prompt: silent, options: { ...this.baseOptions(abort), maxTurns: 1 } });
  }

  async listModels(): Promise<ModelInfo[]> {
    const abort = new AbortController();
    try {
      const models = await withTimeout(
        this.silentQuery(abort).supportedModels(),
        MODELS_TIMEOUT_MS,
        'supportedModels',
      );
      const offered = offeredModels(models);
      return offered.length > 0 ? offered : FALLBACK_MODELS;
    } catch {
      return FALLBACK_MODELS;
    } finally {
      abort.abort();
    }
  }

  /**
   * Reads the account's Usage Windows by the SDK's experimental usage call, in a query of its
   * own: a second call in one query repeats the first answer. Whatever goes wrong is the kind
   * 'unknown' with its reason.
   */
  async readAccountUsage(): Promise<AccountUsage> {
    const abort = new AbortController();
    const unknown = (reason: string): AccountUsage => ({
      kind: 'unknown',
      reason,
      readAt: new Date().toISOString(),
    });
    try {
      const active = this.silentQuery(abort);
      // Read by name from a loose shape: the SDK may drop or rename the call.
      const call = (active as unknown as Record<string, unknown>)[USAGE_METHOD];
      if (typeof call !== 'function') return unknown(USAGE_CALL_MISSING_REASON);
      const response: unknown = await withTimeout(
        Promise.resolve(call.call(active, { skipBehaviors: true }) as unknown),
        USAGE_TIMEOUT_MS,
        'usage',
      );
      return accountUsageOf(response, new Date());
    } catch (error) {
      return unknown(error instanceof TimeoutError ? USAGE_TIMED_OUT_REASON : errorMessage(error));
    } finally {
      abort.abort();
    }
  }

  async healthCheck(): Promise<HealthStatus> {
    const abort = new AbortController();
    let stderrTail = '';
    const run = async (): Promise<HealthStatus> => {
      const active = query({
        prompt: 'Reply with the single word OK.',
        options: {
          ...this.baseOptions(abort),
          maxTurns: 1,
          systemPrompt: 'You are a connectivity check. Reply with the single word OK.',
          stderr: (data) => {
            stderrTail = (stderrTail + data).slice(-1000);
          },
        },
      });
      for await (const message of active as AsyncIterable<SDKMessage>) {
        if (message.type !== 'result') continue;
        if (message.subtype === 'success') return { ok: true };
        const detail = message.errors.length > 0 ? message.errors.join('; ') : message.subtype;
        return { ok: false, reason: detail };
      }
      return { ok: false, reason: 'The Engine ended without a result' };
    };
    try {
      return await withTimeout(run(), HEALTH_TIMEOUT_MS, 'Engine health check');
    } catch (error) {
      const tail = stderrTail.trim();
      return { ok: false, reason: `${errorMessage(error)}${tail ? `: ${tail}` : ''}` };
    } finally {
      abort.abort();
    }
  }
}
