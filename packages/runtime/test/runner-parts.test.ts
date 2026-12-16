import { describe, expect, it } from 'vitest';
import type { Answers, PendingQuestion } from '../src/index.js';
import { QuestionQueue } from '../src/runner/question-queue.js';
import { SessionTurns } from '../src/runner/session-turns.js';

/** A promise with its resolve at hand. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('SessionTurns', () => {
  it('runs the turns of one Slot one after another, in the order queued', async () => {
    const turns = new SessionTurns();
    const log: string[] = [];
    const first = gate();
    const a = turns.run('implementer', async () => {
      log.push('a start');
      await first.promise;
      log.push('a end');
      return 'a';
    });
    const b = turns.run('implementer', async () => {
      log.push('b');
      return 'b';
    });
    await Promise.resolve();
    expect(log).toEqual(['a start']);
    first.open();
    expect(await Promise.all([a, b])).toEqual(['a', 'b']);
    expect(log).toEqual(['a start', 'a end', 'b']);
  });

  it('lets turns of different Slots run at once', async () => {
    const turns = new SessionTurns();
    const held = gate();
    const log: string[] = [];
    void turns.run('docs', async () => {
      log.push('docs');
      await held.promise;
    });
    await turns.run('notes', async () => {
      log.push('notes');
    });
    expect(log).toEqual(['docs', 'notes']);
    held.open();
  });

  it('goes on with the next turn when one rejects', async () => {
    const turns = new SessionTurns();
    const failed = turns.run('docs', () => Promise.reject(new Error('boom')));
    const next = turns.run('docs', () => Promise.resolve('next'));
    await expect(failed).rejects.toThrow('boom');
    expect(await next).toBe('next');
  });
});

describe('QuestionQueue', () => {
  const question = (id: string, log: string[]) => ({
    id,
    slot: 'notes',
    questions: [{ question: `q-${id}`, header: 'h', options: [], multiSelect: false }],
    respond: (answers: Answers) => log.push(`respond ${id} ${JSON.stringify(answers)}`),
    dismiss: () => log.push(`dismiss ${id}`),
  });

  it('shows one question at a time and the next after an answer', () => {
    const log: string[] = [];
    const shown: PendingQuestion[] = [];
    const queue = new QuestionQueue({
      shown: (q) => shown.push(q),
      answered: (q) => log.push(`answered ${q.id}`),
    });
    queue.push(question('1', log));
    queue.push(question('2', log));
    expect(shown.map((q) => q.id)).toEqual(['1']);
    expect(queue.answer('2', {})).toBe(false);
    expect(queue.answer('1', { 'q-1': 'yes' })).toBe(true);
    expect(log).toEqual(['respond 1 {"q-1":"yes"}', 'answered 1']);
    expect(shown.map((q) => q.id)).toEqual(['1', '2']);
    expect(queue.shown()?.id).toBe('2');
    expect(queue.shown()).not.toHaveProperty('respond');
  });

  it('withdraws every open question', () => {
    const log: string[] = [];
    const queue = new QuestionQueue({ shown: () => undefined, answered: () => undefined });
    queue.push(question('1', log));
    queue.push(question('2', log));
    queue.dismissAll();
    expect(log).toEqual(['dismiss 1', 'dismiss 2']);
    expect(queue.shown()).toBeUndefined();
    expect(queue.answer('1', {})).toBe(false);
  });
});
