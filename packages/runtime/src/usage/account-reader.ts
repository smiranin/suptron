import type { AccountUsage } from '../domain/usage.js';
import type { Engine } from '../engine/index.js';

/**
 * Reads the state of the account through the Engine, one read at a time, and keeps the latest
 * reading for whoever asks without reading.
 */
export class AccountUsageReader {
  private latestReading: AccountUsage | undefined;
  private reading: Promise<AccountUsage> | null = null;
  private readonly listeners = new Set<(usage: AccountUsage) => void>();

  constructor(
    private readonly engine: Pick<Engine, 'readAccountUsage'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The latest reading; undefined before the first. */
  get latest(): AccountUsage | undefined {
    return this.latestReading;
  }

  /** Reads the account. Callers that arrive while a read is under way share its answer. */
  read(): Promise<AccountUsage> {
    this.reading ??= this.readOnce().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  /** Calls `listener` with every reading, the failed ones included; returns the unsubscribe. */
  onReading(listener: (usage: AccountUsage) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** One read of the Engine; an Engine that rejects gives the kind 'unknown'. */
  private async readOnce(): Promise<AccountUsage> {
    let usage: AccountUsage;
    try {
      usage = await this.engine.readAccountUsage();
    } catch (error) {
      usage = {
        kind: 'unknown',
        reason: error instanceof Error ? error.message : String(error),
        readAt: this.now().toISOString(),
      };
    }
    this.latestReading = usage;
    for (const listener of [...this.listeners]) {
      try {
        listener(usage);
      } catch (error) {
        console.error('[suptron] a listener of the account usage failed', error);
      }
    }
    return usage;
  }
}
