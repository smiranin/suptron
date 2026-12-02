import { briefAssembly, briefUnits, noneProfile } from '@suptron/runtime';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from './helpers.js';

describe('Start options', () => {
  let s: TestServer;
  beforeEach(async () => {
    const broken = { ...briefAssembly('broken'), title: 'Broken' };
    broken.slots = [{ ...broken.slots[0]!, unit: 'no-such-unit' }];
    s = await testServer({
      units: briefUnits(),
      projects: [
        {
          profile: noneProfile(),
          assemblies: [{ ...briefAssembly(), title: 'Brief' }, briefAssembly('untitled'), broken],
        },
      ],
    });
  });
  afterEach(() => s.cleanup());

  /** Exactly what the Start screen may know: a Profile field or a path would fail the equality. */
  const expected = {
    projects: [
      {
        name: 'my-app',
        workspace: 'repository',
        assemblies: [{ name: 'feature', title: expect.any(String) }],
      },
      {
        name: 'research',
        workspace: 'none',
        assemblies: [
          { name: 'brief', title: 'Brief' },
          { name: 'untitled', title: 'untitled' },
        ],
      },
    ],
  };

  it('returns names and kinds only, and only the Assemblies that can be launched', async () => {
    const response = await s.app.inject({ method: 'GET', url: '/api/start-options' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(expected);
  });

  it('answers on the door of the Remote for its own pages', async () => {
    const response = await s.remote.inject({
      method: 'GET',
      url: '/api/start-options',
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(expected);
  });
});
