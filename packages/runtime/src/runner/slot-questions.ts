import type { ResolvedSlot } from '../config/snapshot.js';
import { ZERO_COST, addCost, type Cost } from '../domain/cost.js';
import type { AgentEvent, Engine } from '../engine/index.js';
import type { Workspace } from '../workspace/workspace.js';
import { pilotSpec } from './pilot-spec.js';
import type { MissionMeta } from './runner.js';

/**
 * What the system tells a Pilot before a Slot Question, in its own words: the Commander's text
 * follows it.
 */
export const SLOT_QUESTION_FRAME = [
  'The work on the Task is over; this is not a new Attempt.',
  'Answer the question below from what you know of this Mission.',
  'Change no file and run nothing that changes anything.',
  'Reply with the answer only, and end without a Handover block.',
].join(' ');

/** The reason of a Slot Question a Stop cut short. */
export const SLOT_QUESTION_STOPPED = 'the question was stopped';

/** The answer of a Pilot to a Slot Question, or why there is none; either way what it cost. */
export type SlotAnswer =
  | { kind: 'answer'; text: string; cost: Cost; sessionId: string }
  | { kind: 'none'; reason: string; cost: Cost };

/** What `askSlotQuestion` needs of the Mission. */
export interface SlotQuestionDeps {
  engine: Engine;
  meta: MissionMeta;
  workspace: Workspace;
}

/** One Slot Question: the asked Slot, the session it kept and the Commander's text. */
export interface SlotQuestionRequest {
  slot: ResolvedSlot;
  sessionId: string;
  text: string;
  /** Aborted by a Stop of the asking Side Slot or of the Mission: the turn is interrupted. */
  signal: AbortSignal;
  /** A sign of life of the answering Pilot. */
  onActivity(event: Extract<AgentEvent, { type: 'activity' }>): void;
}

/**
 * Puts one Slot Question to the Pilot of a Slot as one more turn in the session it kept, with
 * the Slot's own Rules, Instructions, Sub-pilots and the Laws. The Pilot may not ask the
 * Commander, and only its final answer counts: what it writes and calls on the way is not
 * reported. A turn that fails, finds no session, is refused by the usage limit, ends empty or is
 * aborted gives no answer.
 */
export async function askSlotQuestion(
  deps: SlotQuestionDeps,
  request: SlotQuestionRequest,
): Promise<SlotAnswer> {
  const { slot, sessionId, text, signal, onActivity } = request;
  if (signal.aborted) return { kind: 'none', reason: SLOT_QUESTION_STOPPED, cost: ZERO_COST };
  const handle = deps.engine.createAgent(
    pilotSpec({
      slot,
      meta: deps.meta,
      workspace: deps.workspace,
      allowQuestions: false,
      resumeSessionId: sessionId,
    }),
  );
  const interrupt = () => void handle.interrupt().catch(() => undefined);
  signal.addEventListener('abort', interrupt, { once: true });
  let cost: Cost = ZERO_COST;
  let failure: string | null = null;
  let answer: { text: string; sessionId: string } | null = null;
  try {
    handle.send(`${SLOT_QUESTION_FRAME}\n\n${text}`);
    for await (const event of handle.events()) {
      if (event.type === 'activity') onActivity(event);
      else if (event.type === 'question') event.dismiss();
      else if (event.type === 'error') {
        failure = event.sessionLost
          ? 'the session of that Slot no longer exists'
          : `the Engine failed: ${event.message}`;
      } else if (event.type === 'usage_limit') {
        failure = `the usage limit refused the question until ${event.resetsAt}`;
        break;
      } else if (event.type === 'result') {
        cost = addCost(cost, event.cost);
        answer = { text: event.output, sessionId: event.sessionId };
      }
    }
  } catch (error) {
    failure = `the Engine failed: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    signal.removeEventListener('abort', interrupt);
    await handle.close().catch(() => undefined);
  }
  if (signal.aborted) return { kind: 'none', reason: SLOT_QUESTION_STOPPED, cost };
  if (failure !== null) return { kind: 'none', reason: failure, cost };
  if (answer === null || answer.text.trim() === '') {
    return { kind: 'none', reason: 'the Pilot ended without an answer', cost };
  }
  return { kind: 'answer', text: answer.text.trim(), cost, sessionId: answer.sessionId };
}
