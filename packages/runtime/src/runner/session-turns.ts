/**
 * One turn at a time per Slot name. An Attempt of a Slot and a Slot Question put to its Pilot run
 * in the same kept session; two turns at once in one session would spoil the Pilot's memory, so
 * each waits for the one before it, first come first served.
 */
export class SessionTurns {
  private readonly tails = new Map<string, Promise<unknown>>();

  /** Runs `turn` once every turn queued earlier for `slot` has ended, whatever its outcome. */
  run<T>(slot: string, turn: () => Promise<T>): Promise<T> {
    const before = this.tails.get(slot) ?? Promise.resolve();
    const result = before.then(turn, turn);
    const tail = result.catch(() => undefined);
    this.tails.set(slot, tail);
    void tail.then(() => {
      if (this.tails.get(slot) === tail) this.tails.delete(slot);
    });
    return result;
  }
}
