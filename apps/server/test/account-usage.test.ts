import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from './helpers.js';

const OWN = { 'sec-fetch-site': 'same-origin' };

describe('GET /api/account-usage', () => {
  let s: TestServer;
  beforeEach(async () => {
    s = await testServer();
  });
  afterEach(() => s.cleanup());

  it('answers the state of the account on the full door and on the door of the Remote', async () => {
    s.engine.account.usage = {
      kind: 'windows',
      current: { percent: 30.1, resetsAt: '2026-12-10T22:10:00.909Z' },
      weekly: { percent: 13.3, resetsAt: '2026-12-15T15:00:00.909Z' },
      precision: 'fine',
      readAt: '',
    };
    for (const [door, headers] of [
      [s.app, {}],
      [s.remote, OWN],
    ] as const) {
      const response = await door.inject({ method: 'GET', url: '/api/account-usage', headers });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        kind: 'windows',
        current: { percent: 30.1, resetsAt: '2026-12-10T22:10:00.909Z' },
        weekly: { percent: 13.3, resetsAt: '2026-12-15T15:00:00.909Z' },
        precision: 'fine',
        readAt: expect.any(String),
      });
    }
    expect(s.engine.account.reads).toBe(2);
  });

  it('answers 200 with the kind and the reason when the account cannot be read', async () => {
    s.engine.account.usage = { kind: 'unknown', reason: 'the reading timed out', readAt: '' };
    const unknown = await s.app.inject({ method: 'GET', url: '/api/account-usage' });
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json()).toMatchObject({ kind: 'unknown', reason: 'the reading timed out' });

    s.engine.readAccountUsage = () => Promise.reject(new Error('spawn failed'));
    const rejected = await s.app.inject({ method: 'GET', url: '/api/account-usage' });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({ kind: 'unknown', reason: 'spawn failed' });

    s.engine.readAccountUsage = async () => ({
      kind: 'no_windows',
      readAt: '2026-12-10T20:00:00Z',
    });
    const none = await s.app.inject({ method: 'GET', url: '/api/account-usage' });
    expect(none.json()).toEqual({ kind: 'no_windows', readAt: '2026-12-10T20:00:00Z' });
  });

  it('refuses a foreign page on the door of the Remote like every address of it', async () => {
    const response = await s.remote.inject({ method: 'GET', url: '/api/account-usage' });
    expect(response.statusCode).toBe(403);
  });
});
