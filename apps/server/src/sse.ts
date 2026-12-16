import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  EVENT_STREAM_HEARTBEAT_MS,
  isEphemeralEvent,
  isGlobalStreamEvent,
  type AccountUsage,
  type MissionEvent,
} from '@suptron/runtime';

export const BUFFER_PER_MISSION = 5000;
/** The heartbeat of the stream, sent every `heartbeatMs`. */
const PING = 'event: ping\ndata: {}\n\n';

interface Client {
  missionId: string | null;
  write(chunk: string): void;
}

/**
 * Fans Mission events out to SSE clients and keeps a replay buffer per Mission. The event's
 * `seq` is the SSE id, so `Last-Event-ID` and `?after=` resume without a gap or a duplicate.
 */
export class EventHub {
  private readonly buffers = new Map<string, MissionEvent[]>();
  private readonly clients = new Set<Client>();

  constructor(private readonly heartbeatMs = EVENT_STREAM_HEARTBEAT_MS) {}

  publish(event: MissionEvent): void {
    if (event.type === 'mission.dismissed') {
      this.buffers.delete(event.missionId);
    } else if (!isEphemeralEvent(event)) {
      // A sign of life or the end of a call of the Core is worthless after the fact: never
      // replayed, never crowding the buffer. (It still takes a seq; a replay skips those numbers.)
      const buffer = this.buffers.get(event.missionId) ?? [];
      buffer.push(event);
      if (buffer.length > BUFFER_PER_MISSION) buffer.splice(0, buffer.length - BUFFER_PER_MISSION);
      this.buffers.set(event.missionId, buffer);
    }
    const chunk = format(event);
    for (const client of this.clients) {
      if (
        client.missionId === null
          ? isGlobalStreamEvent(event)
          : client.missionId === event.missionId
      ) {
        client.write(chunk);
      }
    }
  }

  /**
   * Sends a reading of the account to every client of the list stream, as the named message
   * `account-usage`. It belongs to no Mission: it has no id, is not kept and is never replayed.
   */
  publishAccountUsage(usage: AccountUsage): void {
    const chunk = `event: account-usage\ndata: ${JSON.stringify(usage)}\n\n`;
    for (const client of this.clients) {
      if (client.missionId === null) client.write(chunk);
    }
  }

  buffered(missionId: string, after: number): { events: MissionEvent[]; gap: boolean } {
    const buffer = this.buffers.get(missionId) ?? [];
    const first = buffer[0];
    // A gap exists when the client asks for events older than what the buffer still holds.
    const gap = first !== undefined ? after + 1 < first.seq : after > 0;
    return { events: buffer.filter((e) => e.seq > after), gap };
  }

  /** The Fastify handler of `GET /api/events`. */
  handle = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = request.query as { mission?: string; after?: string };
    const missionId = query.mission?.trim() || null;
    const header = request.headers['last-event-id'];
    const afterRaw = query.after ?? (Array.isArray(header) ? header[0] : header);
    const after = afterRaw !== undefined && /^\d+$/.test(afterRaw) ? Number(afterRaw) : 0;

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(': connected\n\n');

    const client: Client = { missionId, write: (chunk) => reply.raw.write(chunk) };
    if (missionId !== null) {
      const { events, gap } = this.buffered(missionId, after);
      if (gap) reply.raw.write('event: resync\ndata: {}\n\n');
      else for (const event of events) reply.raw.write(format(event));
    }
    this.clients.add(client);
    // An event, not a comment: a page sees it and knows the stream is alive.
    const heartbeat = setInterval(() => reply.raw.write(PING), this.heartbeatMs);
    await new Promise<void>((resolve) => {
      request.raw.on('close', () => {
        clearInterval(heartbeat);
        this.clients.delete(client);
        resolve();
      });
    });
  };
}

export function format(event: MissionEvent): string {
  return `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`;
}
