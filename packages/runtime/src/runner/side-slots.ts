import type { MissionSnapshot, ResolvedSideSlot } from '../config/snapshot.js';
import { addCost, ZERO_COST, type Cost } from '../domain/cost.js';
import { readHandoverStatus } from '../domain/handover.js';
import {
  SWITCHED_OFF_BY_COMMANDER,
  noAnswerNote,
  type PendingQuestion,
  type SideSlotEnding,
  type SideSlotRecord,
} from '../domain/mission.js';
import type { Answers } from '../domain/transcript.js';
import type { AgentEvent, AgentHandle, Engine } from '../engine/index.js';
import type { MissionEventInput } from '../events/mission-event.js';
import type { Workspace } from '../workspace/workspace.js';
import { buildContextBundle } from './context.js';
import { SubPilotLog, reportedEvent } from './pilot-events.js';
import { pilotSpec } from './pilot-spec.js';
import { QuestionQueue } from './question-queue.js';
import { MissionStateError, type MissionMeta } from './runner.js';
import { composeSideSlotPrompt, type SlotQuestionAnswer } from './side-slot-prompt.js';
import type { SlotAnswer } from './slot-questions.js';
import { missionFolder } from './task.js';

/** One Slot Question as a Side Slot asks it: the Slot whose Pilot answers and the text. */
export interface AskSlotRequest {
  slot: string;
  text: string;
  /** Aborted by a Stop of the Side Slot or of the Mission. */
  signal: AbortSignal;
  /** A sign of life of the answering Pilot. */
  onActivity(event: Extract<AgentEvent, { type: 'activity' }>): void;
}

export interface SideSlotsDeps {
  engine: Engine;
  workspace: Workspace;
  meta: MissionMeta;
  /** The Runner's Slot Outputs, read when a Side Slot starts. */
  slotOutputs: ReadonlyMap<string, string>;
  emit: (event: MissionEventInput) => void;
  /** Adds a Side Slot's cost to the Mission's and returns the Mission's new total. */
  addMissionCost: (cost: Cost) => Cost;
  /** Puts a Slot Question to the Pilot of a Slot, in the session that Slot kept. */
  askSlot: (request: AskSlotRequest) => Promise<SlotAnswer>;
  /** The set of Side Slots with a question open for the Commander changed. */
  onAskingChanged: () => void;
  /** A Side Slot started, ended, began to ask the Commander or stopped asking. */
  onWorkingChanged: () => void;
}

/** The note of a Side Slot the Commander stopped. */
export const STOPPED_BY_COMMANDER = 'Stopped by the Commander';
/** The note of a Side Slot a Stop of the Mission interrupted. */
export const STOPPED_WITH_MISSION = 'The Mission was stopped';

type Ending = { status: SideSlotEnding; note: string };

/**
 * The Side Slots of one Mission. Each time a Slot is done its Side Slots run one after another
 * in a chain of their own, beside the ordered list: one Attempt each, no Check, no Core. Before
 * its Pilot starts, a Side Slot's Slot Questions are put to the Pilots of earlier Slots; one
 * without an answer skips it, as does the Commander's switch. A Side Slot is done when its Pilot
 * hands over `done` and every required Sub-pilot returned; anything else is failed, and the next
 * one starts all the same. A flagged Side Slot may ask the Commander: its chain waits, the
 * Mission does not. Nothing here touches the Mission's course.
 */
export class SideSlots {
  private readonly sides = new Map<string, { side: ResolvedSideSlot; parent: string }>();
  private readonly parents = new Map<string, ResolvedSideSlot[]>();
  private readonly records = new Map<string, SideSlotRecord>();
  /** The chain of each parent Slot that has one running. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly handles = new Map<string, AgentHandle>();
  /** One per run under way: aborted by a Stop, whatever the run is doing at that moment. */
  private readonly runs = new Map<string, AbortController>();
  /** The questions for the Commander of each flagged Side Slot whose Pilot is at work. */
  private readonly questionQueues = new Map<string, QuestionQueue>();
  private readonly stoppedByCommander = new Set<string>();
  /** The Side Slots the Commander switched off for this Mission. */
  private readonly off = new Set<string>();
  /** Set by a Stop of the Mission: nothing starts any more. */
  private closed = false;

  constructor(
    snapshot: MissionSnapshot,
    private readonly deps: SideSlotsDeps,
  ) {
    for (const slot of snapshot.assembly.slots) {
      this.parents.set(slot.name, slot.sideSlots);
      for (const side of slot.sideSlots) this.sides.set(side.name, { side, parent: slot.name });
    }
  }

  /**
   * Starts the Side Slots of a Slot that is done, in the order listed. When the chain of an
   * earlier time still runs, this start is left out and said so.
   */
  start(parent: string): void {
    const list = this.parents.get(parent) ?? [];
    if (list.length === 0 || this.closed) return;
    if (this.chains.has(parent)) {
      this.deps.emit({ type: 'side_slots.left_out', missionId: this.deps.meta.id, slot: parent });
      return;
    }
    for (const side of list) this.enqueue(side, parent);
    this.chain(parent, list);
  }

  /**
   * Stops one running Side Slot, whether it asks a Slot Question, waits for the Commander or its
   * Pilot works; it counts as failed, its open question is withdrawn and the next in its chain
   * starts.
   */
  async stopOne(name: string): Promise<void> {
    this.require(name);
    const run = this.runs.get(name);
    if (!run || this.records.get(name)?.status !== 'running') {
      throw new MissionStateError(
        'side_slot_not_running',
        `The Side Slot "${name}" is not running`,
      );
    }
    this.stoppedByCommander.add(name);
    this.withdrawQuestions(name);
    run.abort();
    await this.handles.get(name)?.interrupt();
  }

  /** True when the Side Slot ended failed, interrupted or skipped and the Mission is not stopped. */
  canRunAgain(name: string): boolean {
    const status = this.records.get(name)?.status;
    return (
      !this.closed && (status === 'failed' || status === 'interrupted' || status === 'skipped')
    );
  }

  /**
   * Runs a failed, interrupted or skipped Side Slot once more, at the end of its parent's chain;
   * one the Commander switched off is switched on again.
   */
  runAgain(name: string): void {
    const entry = this.require(name);
    if (!this.canRunAgain(name)) {
      throw new MissionStateError(
        'side_slot_not_runnable',
        `The Side Slot "${name}" can be run again only when it failed, was interrupted or was skipped`,
      );
    }
    if (this.off.has(name)) this.setSwitch(name, true);
    this.enqueue(entry.side, entry.parent);
    this.chain(entry.parent, [entry.side]);
  }

  /**
   * Switches a Side Slot on or off for this Mission; it acts on its next turn. Refused while the
   * Side Slot runs: a Stop is the means then.
   */
  setSwitch(name: string, on: boolean): void {
    this.require(name);
    if (this.records.get(name)?.status === 'running') {
      throw new MissionStateError(
        'side_slot_running',
        `The Side Slot "${name}" is running: stop it instead`,
      );
    }
    if (on === !this.off.has(name)) return;
    if (on) this.off.delete(name);
    else this.off.add(name);
    this.deps.emit({ type: 'side_slot.switched', missionId: this.deps.meta.id, slot: name, on });
  }

  /** The Side Slots switched off for this Mission, in Assembly order. */
  switchedOff(): string[] {
    return [...this.sides.keys()].filter((name) => this.off.has(name));
  }

  /** Gives the shown question of a Side Slot its answers; false when no Side Slot shows `questionId`. */
  answer(questionId: string, answers: Answers): boolean {
    for (const queue of this.questionQueues.values()) {
      if (queue.answer(questionId, answers)) return true;
    }
    return false;
  }

  /** The question each asking Side Slot shows now, in Assembly order. */
  questions(): PendingQuestion[] {
    return [...this.sides.keys()].flatMap((name) => this.questionQueues.get(name)?.shown() ?? []);
  }

  /** The Side Slots with a question open for the Commander, in Assembly order. */
  asking(): string[] {
    return this.questions().map((question) => question.slot);
  }

  /** True while a Side Slot runs and does not wait for the Commander's answer. */
  working(): boolean {
    const asking = new Set(this.asking());
    return [...this.records.values()].some(
      (record) => record.status === 'running' && !asking.has(record.name),
    );
  }

  /** Interrupts every running Side Slot and every waiting one; nothing starts afterwards. */
  async stopAll(): Promise<void> {
    this.closed = true;
    for (const name of [...this.questionQueues.keys()]) this.withdrawQuestions(name);
    for (const run of this.runs.values()) run.abort();
    await Promise.all([...this.handles.values()].map((handle) => handle.interrupt()));
    await this.idle();
  }

  /** Resolves when no chain runs. */
  async idle(): Promise<void> {
    while (this.chains.size > 0) await Promise.all(this.chains.values());
  }

  /** True while a chain runs. */
  busy(): boolean {
    return this.chains.size > 0;
  }

  /** The Side Slots started so far, in Assembly order. */
  list(): SideSlotRecord[] {
    return [...this.sides.keys()].flatMap((name) => {
      const record = this.records.get(name);
      return record ? [structuredClone(record)] : [];
    });
  }

  /** Takes over the records and switches of a Runner of this Mission that was stopped or interrupted. */
  restore(records: readonly SideSlotRecord[], switchedOff: readonly string[] = []): void {
    for (const record of records) {
      if (this.sides.has(record.name)) this.records.set(record.name, structuredClone(record));
    }
    for (const name of switchedOff) if (this.sides.has(name)) this.off.add(name);
  }

  /** The Side Slot of this name with its parent; `not_found` when the Mission has none. */
  private require(name: string): { side: ResolvedSideSlot; parent: string } {
    const entry = this.sides.get(name);
    if (!entry) throw new MissionStateError('not_found', `Unknown Side Slot ${name}`);
    return entry;
  }

  /** Puts a Side Slot in its chain as waiting. */
  private enqueue(side: ResolvedSideSlot, parent: string): void {
    const previous = this.records.get(side.name);
    const { note: _dropped, ...kept } = previous ?? {
      name: side.name,
      parent,
      unit: side.unit,
      starts: 0,
      cost: ZERO_COST,
    };
    void _dropped;
    this.records.set(side.name, { ...kept, status: 'waiting' });
    this.deps.emit({
      type: 'side_slot.waiting',
      missionId: this.deps.meta.id,
      slot: side.name,
      parent,
    });
  }

  /** Runs `list` after whatever the parent's chain still has to run. */
  private chain(parent: string, list: readonly ResolvedSideSlot[]): void {
    const before = this.chains.get(parent) ?? Promise.resolve();
    const chain = before.then(async () => {
      for (const side of list) await this.runOne(side, parent);
    });
    this.chains.set(parent, chain);
    void chain.then(() => {
      if (this.chains.get(parent) === chain) this.chains.delete(parent);
    });
  }

  /** One run of a Side Slot, from its start to its end; never rejects. */
  private async runOne(side: ResolvedSideSlot, parent: string): Promise<void> {
    const record = this.records.get(side.name)!;
    if (this.closed) {
      this.end(record, { status: 'interrupted', note: STOPPED_WITH_MISSION });
      return;
    }
    // Switched off: it does not start and asks nobody.
    if (this.off.has(side.name)) {
      this.end(record, { status: 'skipped', note: SWITCHED_OFF_BY_COMMANDER });
      return;
    }
    record.status = 'running';
    record.starts += 1;
    delete record.note;
    this.deps.emit({
      type: 'side_slot.started',
      missionId: this.deps.meta.id,
      slot: side.name,
      parent,
      attempt: record.starts,
    });
    this.deps.onWorkingChanged();
    const run = new AbortController();
    this.runs.set(side.name, run);
    let ending: Ending;
    try {
      const asked = await this.askSlotQuestions(side, record, run.signal);
      ending =
        asked.kind === 'skipped'
          ? asked.ending
          : await this.drive(side, parent, record, run.signal, asked.answers);
    } catch (error) {
      ending = { status: 'failed', note: `The Side Slot could not run: ${errorMessage(error)}` };
    } finally {
      this.runs.delete(side.name);
    }
    if (this.stoppedByCommander.delete(side.name)) {
      ending = { status: 'failed', note: STOPPED_BY_COMMANDER };
    } else if (this.closed && ending.status !== 'done') {
      ending = { status: 'interrupted', note: STOPPED_WITH_MISSION };
    }
    this.end(record, ending);
  }

  /**
   * Puts the Side Slot's Slot Questions, in order, to the Pilots of the Slots they name. Plain
   * code asks; the Core takes no part. The first question without an answer skips the Side Slot.
   */
  private async askSlotQuestions(
    side: ResolvedSideSlot,
    record: SideSlotRecord,
    signal: AbortSignal,
  ): Promise<
    { kind: 'answered'; answers: SlotQuestionAnswer[] } | { kind: 'skipped'; ending: Ending }
  > {
    const { meta } = this.deps;
    const answers: SlotQuestionAnswer[] = [];
    for (const question of side.slotQuestions) {
      this.deps.emit({
        type: 'slot_question.asked',
        missionId: meta.id,
        slot: side.name,
        asked: question.slot,
        text: question.text,
      });
      const answer = await this.deps.askSlot({
        slot: question.slot,
        text: question.text,
        signal,
        onActivity: (event) =>
          this.deps.emit({
            type: 'agent.activity',
            missionId: meta.id,
            slot: side.name,
            payload: event,
          }),
      });
      if (!isZeroCost(answer.cost)) this.addCost(record, answer.cost);
      this.deps.emit({
        type: 'step.ended',
        missionId: meta.id,
        kind: 'slot_question',
        slot: side.name,
      });
      if (answer.kind === 'none') {
        return {
          kind: 'skipped',
          ending: { status: 'skipped', note: noAnswerNote(question.slot, answer.reason) },
        };
      }
      this.deps.emit({
        type: 'slot_question.answered',
        missionId: meta.id,
        slot: side.name,
        asked: question.slot,
        answer: answer.text,
      });
      answers.push({ slot: question.slot, question: question.text, answer: answer.text });
    }
    return { kind: 'answered', answers };
  }

  /** Drives the Side Slot's Pilot through its one turn and reads how it ended. */
  private async drive(
    side: ResolvedSideSlot,
    parent: string,
    record: SideSlotRecord,
    signal: AbortSignal,
    answers: readonly SlotQuestionAnswer[],
  ): Promise<Ending> {
    const { meta, workspace } = this.deps;
    const missionDir = missionFolder(meta.configHome, meta.id);
    const bundle = buildContextBundle(
      side,
      { ...meta, workspace: workspace.fragment, missionFolder: missionDir },
      this.deps.slotOutputs,
    );
    if (signal.aborted) return { status: 'failed', note: STOPPED_BY_COMMANDER };
    const handle = this.deps.engine.createAgent(
      pilotSpec({ slot: side, meta, workspace, allowQuestions: side.mayAskCommander }),
    );
    this.handles.set(side.name, handle);
    const log = new SubPilotLog(side.subPilots);
    const target = { missionId: meta.id, slot: side.name, attempt: record.starts };
    let output: string | null = null;
    let failure: string | null = null;
    try {
      handle.send(composeSideSlotPrompt(bundle, parent, answers));
      for await (const event of handle.events()) {
        const reported = reportedEvent(event, target, log);
        if (reported) {
          this.deps.emit(reported);
          continue;
        }
        if (event.type === 'error') {
          failure = event.message;
          this.deps.emit({
            type: 'agent.error',
            missionId: meta.id,
            slot: side.name,
            payload: { type: 'error', message: event.message },
          });
        } else if (event.type === 'question') {
          if (!side.mayAskCommander || this.closed || signal.aborted) {
            event.dismiss();
            continue;
          }
          this.questionQueue(side.name, parent).push({
            id: event.id,
            slot: side.name,
            questions: event.questions,
            respond: event.respond,
            dismiss: event.dismiss,
          });
        } else if (event.type === 'usage_limit') {
          failure = `The usage limit refused the Side Slot until ${event.resetsAt}; run it again after that`;
          break;
        } else if (event.type === 'result') {
          output = event.output;
          this.addCost(record, event.cost);
        }
      }
    } finally {
      this.handles.delete(side.name);
      this.withdrawQuestions(side.name);
      await handle.close().catch(() => undefined);
    }
    if (failure !== null) return { status: 'failed', note: failure };
    if (output === null || output.trim() === '') {
      return { status: 'failed', note: 'The Pilot ended without any output' };
    }
    const missing = log.missingRequired();
    if (missing.length > 0) {
      const names = missing.map((unit) => `"${unit}"`).join(', ');
      return {
        status: 'failed',
        note: `The required Sub-pilot ${names} did not return.\n\n${output.trim()}`,
      };
    }
    return {
      status: readHandoverStatus(output) === 'done' ? 'done' : 'failed',
      note: output.trim(),
    };
  }

  /**
   * The queue of the Side Slot's questions for the Commander, made on its first question. A
   * shown question goes out as `question.asked` with the parent Slot; the Mission does not wait.
   */
  private questionQueue(name: string, parent: string): QuestionQueue {
    const existing = this.questionQueues.get(name);
    if (existing) return existing;
    const { meta } = this.deps;
    const queue = new QuestionQueue({
      shown: (question) => {
        this.deps.emit({
          type: 'question.asked',
          missionId: meta.id,
          slot: name,
          questionId: question.id,
          questions: question.questions,
          sideSlotOf: parent,
        });
        this.askingChanged();
      },
      answered: (question, answers) => {
        this.deps.emit({
          type: 'question.answered',
          missionId: meta.id,
          slot: name,
          questionId: question.id,
          answers,
          sideSlotOf: parent,
        });
        this.askingChanged();
      },
    });
    this.questionQueues.set(name, queue);
    return queue;
  }

  /**
   * Withdraws the open questions of a Side Slot from its Pilot. No event says so: the end of
   * the run tells every consumer that its question is gone.
   */
  private withdrawQuestions(name: string): void {
    const queue = this.questionQueues.get(name);
    if (!queue) return;
    this.questionQueues.delete(name);
    const wasAsking = queue.shown() !== undefined;
    queue.dismissAll();
    if (wasAsking) this.askingChanged();
  }

  /** Tells that a Side Slot began or stopped asking the Commander: it works when it does not ask. */
  private askingChanged(): void {
    this.deps.onAskingChanged();
    this.deps.onWorkingChanged();
  }

  private end(record: SideSlotRecord, { status, note }: Ending): void {
    record.status = status;
    record.note = note;
    this.deps.emit({
      type: 'side_slot.ended',
      missionId: this.deps.meta.id,
      slot: record.name,
      parent: record.parent,
      attempt: record.starts,
      status,
      note,
    });
    this.deps.emit({
      type: 'step.ended',
      missionId: this.deps.meta.id,
      kind: 'side_slot',
      slot: record.name,
    });
    this.deps.onWorkingChanged();
  }

  private addCost(record: SideSlotRecord, cost: Cost): void {
    record.cost = addCost(record.cost, cost);
    const missionTotal = this.deps.addMissionCost(cost);
    this.deps.emit({
      type: 'cost.updated',
      missionId: this.deps.meta.id,
      slot: record.name,
      cost: record.cost,
      missionTotal,
    });
  }
}

/** True for a cost of nothing: a Slot Question that never reached the Engine. */
function isZeroCost(cost: Cost): boolean {
  return cost.usd === 0 && cost.inputTokens === 0 && cost.outputTokens === 0;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
