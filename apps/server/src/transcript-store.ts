import {
  SIDE_SLOTS_LEFT_OUT_NOTE,
  executionKeyOf,
  resolutionNote,
  sideSlotEndedNote,
  type MissionEvent,
  type TranscriptEntry,
  type TranscriptSection,
} from '@suptron/runtime';

type EntryBody = TranscriptEntry extends infer E
  ? E extends { id: string; at: string }
    ? Omit<E, 'id' | 'at'>
    : never
  : never;

export const SECTION_KEEP = 200;

interface MissionTranscript {
  sections: TranscriptSection[];
}

/** Shown in the transcript when a Slot is done through its Loop's Accept Condition. */
export const ACCEPTED_NOTE =
  'Accepted at the Loop limit: the Done Condition still fails, the Accept Condition holds.';

/**
 * Transcripts in memory, one list of sections per Mission: a section opens on every
 * `slot.started` and `side_slot.started`; earlier sections are trimmed to their last entries,
 * counting what was dropped.
 */
export class TranscriptStore {
  private readonly missions = new Map<string, MissionTranscript>();

  constructor(
    private readonly keep = SECTION_KEEP,
    private readonly now: () => Date = () => new Date(),
  ) {}

  sections(missionId: string): TranscriptSection[] {
    return this.missions.get(missionId)?.sections ?? [];
  }

  remove(missionId: string): void {
    this.missions.delete(missionId);
  }

  apply(event: MissionEvent): void {
    switch (event.type) {
      case 'slot.started': {
        const transcript = this.transcript(event.missionId);
        for (const section of transcript.sections) this.trim(section);
        const execution = executionKeyOf(event);
        const section: TranscriptSection = { execution, entries: [], dropped: 0 };
        if (event.note !== undefined) {
          section.entries.push(this.entry(event, { kind: 'note', text: event.note }));
        }
        transcript.sections.push(section);
        return;
      }
      case 'side_slot.started': {
        const transcript = this.transcript(event.missionId);
        for (const section of transcript.sections) this.trim(section);
        transcript.sections.push({
          execution: { slot: event.slot, attempt: event.attempt },
          sideSlotOf: event.parent,
          entries: [],
          dropped: 0,
        });
        return;
      }
      case 'side_slot.ended':
        // A Side Slot that ends without a run of its own (switched off) has no section to end.
        if (!this.hasSection(event.missionId, event.slot)) return;
        return this.append(event, {
          kind: 'note',
          text: sideSlotEndedNote(event.status, event.note),
        });
      case 'slot_question.asked':
        return this.append(event, { kind: 'slot_question', asked: event.asked, text: event.text });
      case 'slot_question.answered':
        return this.append(event, {
          kind: 'slot_answer',
          asked: event.asked,
          answer: event.answer,
        });
      case 'side_slots.left_out':
        return this.append(event, { kind: 'note', text: SIDE_SLOTS_LEFT_OUT_NOTE });
      case 'slot.done':
        if (event.acceptedAtLimit) return this.append(event, { kind: 'note', text: ACCEPTED_NOTE });
        return;
      case 'core.resolved':
        return this.append(event, { kind: 'note', text: resolutionNote(event.resolution) });
      case 'agent.text':
        return this.append(event, {
          kind: 'text',
          text: event.payload.text,
          ...(event.payload.agent && { agent: event.payload.agent }),
        });
      case 'agent.tool_call':
        return this.append(event, {
          kind: 'tool_call',
          toolCallId: event.payload.id,
          name: event.payload.name,
          input: event.payload.input,
          ...(event.payload.agent && { agent: event.payload.agent }),
        });
      case 'agent.tool_result': {
        const section = this.sectionFor(event);
        const call = section?.entries.find(
          (e) => e.kind === 'tool_call' && e.toolCallId === event.payload.toolCallId,
        );
        if (call && call.kind === 'tool_call') {
          call.result = { output: event.payload.output, isError: event.payload.isError };
          return;
        }
        // A result whose call was trimmed away or never seen: keep it as its own row.
        return this.append(event, {
          kind: 'tool_call',
          toolCallId: event.payload.toolCallId,
          name: '(result)',
          input: null,
          result: { output: event.payload.output, isError: event.payload.isError },
          ...(event.payload.agent && { agent: event.payload.agent }),
        });
      }
      case 'agent.error':
        return this.append(event, { kind: 'error', message: event.payload.message });
      case 'check.evaluated':
        return this.append(event, {
          kind: 'check',
          check: event.check,
          holds: event.holds,
          detail: event.detail,
        });
      case 'question.asked':
        return this.append(event, {
          kind: 'question',
          questionId: event.questionId,
          questions: event.questions,
        });
      case 'question.answered':
        return this.append(event, {
          kind: 'answer',
          questionId: event.questionId,
          answers: event.answers,
        });
      case 'mission.dismissed':
        this.remove(event.missionId);
        return;
      default:
        return;
    }
  }

  private transcript(missionId: string): MissionTranscript {
    let transcript = this.missions.get(missionId);
    if (!transcript) {
      transcript = { sections: [] };
      this.missions.set(missionId, transcript);
    }
    return transcript;
  }

  /**
   * The section an event belongs in: the latest one of the Slot it names, since a Side Slot works
   * while the ordered list goes on. An event without a Slot, or of a Slot without a section yet,
   * goes into the last one.
   */
  private sectionFor(event: MissionEvent): TranscriptSection | undefined {
    const sections = this.missions.get(event.missionId)?.sections;
    if (!sections) return undefined;
    const slot = 'slot' in event ? event.slot : undefined;
    return sections.findLast((s) => s.execution.slot === slot) ?? sections.at(-1);
  }

  /** True when the Slot or Side Slot has a section in the Mission's transcript. */
  private hasSection(missionId: string, slot: string): boolean {
    return (this.missions.get(missionId)?.sections ?? []).some((s) => s.execution.slot === slot);
  }

  private entry(event: MissionEvent, body: EntryBody): TranscriptEntry {
    return {
      id: `${event.missionId}:${event.seq}`,
      at: this.now().toISOString(),
      ...body,
    } as TranscriptEntry;
  }

  private append(event: MissionEvent, body: EntryBody): void {
    const section = this.sectionFor(event);
    if (!section) return;
    section.entries.push(this.entry(event, body));
  }

  private trim(section: TranscriptSection): void {
    if (section.entries.length <= this.keep) return;
    const excess = section.entries.length - this.keep;
    section.entries.splice(0, excess);
    section.dropped += excess;
  }
}
