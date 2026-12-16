import {
  EVENT_STREAM_HEARTBEAT_MS,
  type AccountUsage,
  type MissionEvent,
} from '@suptron/runtime/browser';
import {
  eventsUrl,
  type LiveEvents,
  type LiveHandlers,
  type LiveStatus,
  type SubscribeOptions,
} from './LiveEvents';

/** How long a stream may stay without a sign of life before it counts as dead. */
export const STALE_AFTER_MS = 2.5 * EVENT_STREAM_HEARTBEAT_MS;
/** How long after a failed or dead stream the next attempt starts. */
export const RECONNECT_MS = 3000;

/** The event the server sends as its heartbeat. */
const PING_EVENT = 'ping';
/** The event the server sends when the replay a Mission stream asked for is no longer held. */
const RESYNC_EVENT = 'resync';
/** The event the list stream sends with every new reading of the account's Usage Windows. */
const ACCOUNT_USAGE_EVENT = 'account-usage';
const VISIBILITY_CHANGE = 'visibilitychange';

export interface EventSourceLiveEventsOptions {
  /** Creates the stream; tests pass a fake. Default: `new EventSource(url)`. */
  createSource?: (url: string) => EventSource;
  staleAfterMs?: number;
  reconnectMs?: number;
}

/**
 * The production port: one `EventSource` per subscription, watched by a watchdog. A stream that
 * fails, or stays silent for longer than `staleAfterMs`, is closed and opened again after
 * `reconnectMs`; when the page returns to the screen every stream is opened again at once. The
 * adapter makes every reconnection itself and never leaves one to the browser.
 */
export class EventSourceLiveEvents implements LiveEvents {
  private readonly createSource: (url: string) => EventSource;
  private readonly staleAfterMs: number;
  private readonly reconnectMs: number;

  constructor(options: EventSourceLiveEventsOptions = {}) {
    this.createSource = options.createSource ?? ((url) => new EventSource(url));
    this.staleAfterMs = options.staleAfterMs ?? STALE_AFTER_MS;
    this.reconnectMs = options.reconnectMs ?? RECONNECT_MS;
  }

  subscribe(options: SubscribeOptions, handlers: LiveHandlers): () => void {
    const subscription = new WatchedSubscription(options, handlers, {
      createSource: this.createSource,
      staleAfterMs: this.staleAfterMs,
      reconnectMs: this.reconnectMs,
    });
    subscription.start();
    return () => subscription.stop();
  }
}

/**
 * One subscription and the stream that currently serves it. A Mission subscription remembers the
 * `seq` of the last event it delivered, so a new stream resumes right after it.
 */
class WatchedSubscription {
  private source: EventSource | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private status: LiveStatus | null = null;
  private after: number | undefined;
  private stopped = false;

  constructor(
    private readonly options: SubscribeOptions,
    private readonly handlers: LiveHandlers,
    private readonly config: Required<EventSourceLiveEventsOptions>,
  ) {
    this.after = options.after;
  }

  /** Opens the first stream and starts listening for the page's return to the screen. */
  start(): void {
    document.addEventListener(VISIBILITY_CHANGE, this.onVisibilityChange);
    this.connect('connecting');
  }

  /** Closes the stream, clears the timers and removes the listener. */
  stop(): void {
    this.stopped = true;
    document.removeEventListener(VISIBILITY_CHANGE, this.onVisibilityChange);
    this.closeSource();
    this.clearRetry();
  }

  private readonly onVisibilityChange = (): void => {
    if (this.stopped || document.visibilityState !== 'visible') return;
    // After sleep a stream may be silent without an error; a fresh one costs one request.
    this.connect('connecting');
  };

  /** Replaces the current stream with a new one; `status` is reported unless it is null. */
  private connect(status: LiveStatus | null): void {
    this.closeSource();
    this.clearRetry();
    if (status) this.report(status);
    const source = this.config.createSource(
      eventsUrl({
        ...(this.options.missionId !== undefined && { missionId: this.options.missionId }),
        ...(this.after !== undefined && { after: this.after }),
      }),
    );
    this.source = source;
    source.onopen = () => {
      this.alive();
      this.report('open');
    };
    source.onerror = () => this.fail();
    source.onmessage = (message: MessageEvent<string>) => {
      this.alive();
      this.deliver(message.data);
    };
    source.addEventListener(PING_EVENT, () => this.alive());
    source.addEventListener(RESYNC_EVENT, () => {
      this.alive();
      this.handlers.onResync();
    });
    if (this.options.missionId === undefined) {
      source.addEventListener(ACCOUNT_USAGE_EVENT, (message) => {
        this.alive();
        this.deliverAccountUsage((message as MessageEvent<string>).data);
      });
    }
    // The same timer gives up an attempt that never opens.
    this.alive();
  }

  /** Parses one Mission event and hands it on; a Mission stream remembers how far it got. */
  private deliver(data: string): void {
    let event: MissionEvent;
    try {
      event = JSON.parse(data) as MissionEvent;
    } catch (error) {
      console.error('[suptron] bad event payload', error);
      return;
    }
    if (this.options.missionId !== undefined) {
      this.after = Math.max(this.after ?? 0, event.seq);
    }
    this.handlers.onEvent(event);
  }

  /** Parses one reading of the account and hands it on. */
  private deliverAccountUsage(data: string): void {
    let usage: AccountUsage;
    try {
      usage = JSON.parse(data) as AccountUsage;
    } catch (error) {
      console.error('[suptron] bad account usage payload', error);
      return;
    }
    this.handlers.onAccountUsage?.(usage);
  }

  /** A sign of life: the stream counts as dead only after `staleAfterMs` without another. */
  private alive(): void {
    if (this.staleTimer !== null) clearTimeout(this.staleTimer);
    this.staleTimer = setTimeout(() => this.fail(), this.config.staleAfterMs);
  }

  /** The stream failed or went silent: close it, report it and try again later. */
  private fail(): void {
    if (this.stopped) return;
    this.closeSource();
    this.report('closed');
    this.clearRetry();
    this.retryTimer = setTimeout(() => this.connect(null), this.config.reconnectMs);
  }

  private report(status: LiveStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.handlers.onStatus(status);
  }

  private closeSource(): void {
    if (this.staleTimer !== null) clearTimeout(this.staleTimer);
    this.staleTimer = null;
    if (!this.source) return;
    this.source.onopen = null;
    this.source.onerror = null;
    this.source.onmessage = null;
    this.source.close();
    this.source = null;
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}
