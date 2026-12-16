import type { PendingQuestion } from '../domain/mission.js';
import type { Answers } from '../domain/transcript.js';

/** A question a Pilot asked, with the means to give the Pilot its answer or to withdraw it. */
export interface QueuedQuestion extends PendingQuestion {
  respond(answers: Answers): void;
  dismiss(): void;
}

/** What the owner of a queue does when a question is shown or answered. */
export interface QuestionQueueEvents {
  shown(question: PendingQuestion): void;
  answered(question: PendingQuestion, answers: Answers): void;
}

/**
 * The questions of one Pilot that the Commander has not answered, oldest first. A Pilot may ask
 * several in one turn (parallel tool calls); they are shown one at a time, and the Pilot goes on
 * when every one of them is answered, so none may be dropped.
 */
export class QuestionQueue {
  private queue: QueuedQuestion[] = [];

  constructor(private readonly events: QuestionQueueEvents) {}

  /** Queues a question; it is shown at once when no other is open. */
  push(question: QueuedQuestion): void {
    this.queue.push(question);
    if (this.queue.length === 1) this.events.shown(plain(question));
  }

  /** The question the Commander sees now. */
  shown(): PendingQuestion | undefined {
    const first = this.queue[0];
    return first && plain(first);
  }

  /**
   * Gives the shown question its answers and shows the next one; false when `id` is not the
   * shown question.
   */
  answer(id: string, answers: Answers): boolean {
    const question = this.queue[0];
    if (!question || question.id !== id) return false;
    this.queue.shift();
    question.respond(answers);
    this.events.answered(plain(question), answers);
    const next = this.queue[0];
    if (next) this.events.shown(plain(next));
    return true;
  }

  /** Withdraws every open question from the Pilot. */
  dismissAll(): void {
    const open = this.queue;
    this.queue = [];
    for (const question of open) question.dismiss();
  }
}

function plain({ id, slot, questions }: QueuedQuestion): PendingQuestion {
  return { id, slot, questions };
}
