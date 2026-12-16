import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeEngine, FakeHost, MissionRegistry, RealGitClient } from '@suptron/runtime';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type BuiltApp } from '../src/app.js';
import { testServer, type TestServer } from './helpers.js';

const OWN = { 'sec-fetch-site': 'same-origin' };
const FRAME_POLICY = "frame-ancestors 'none'";

describe('The two doors', () => {
  let s: TestServer;
  beforeEach(async () => {
    s = await testServer();
  });
  afterEach(() => s.cleanup());

  it('lets the Remote reach the Missions and nothing of the editors, Export or the tools', async () => {
    const missions = await s.remote.inject({ method: 'GET', url: '/api/missions', headers: OWN });
    expect(missions.statusCode).toBe(200);
    expect(missions.json()).toEqual([]);
    const checkouts = await s.remote.inject({
      method: 'GET',
      url: '/api/projects/my-app/checkouts',
      headers: OWN,
    });
    expect(checkouts.statusCode).toBe(200);
    const account = await s.remote.inject({
      method: 'GET',
      url: '/api/account-usage',
      headers: OWN,
    });
    expect(account.statusCode).toBe(200);
    expect(account.json()).toMatchObject({ kind: 'windows' });

    const closed: [string, string][] = [
      ['GET', '/api/units'],
      ['GET', '/api/projects'],
      ['GET', '/api/projects/my-app'],
      ['PUT', '/api/units/x'],
      ['POST', '/api/open'],
      ['GET', '/api/fs/stat'],
      ['POST', '/api/export'],
      ['GET', '/api/health'],
    ];
    for (const [method, url] of closed) {
      const response = await s.remote.inject({
        method: method as 'GET',
        url,
        headers: OWN,
        ...(method !== 'GET' && { payload: {} }),
      });
      expect({ method, url, status: response.statusCode }).toEqual({ method, url, status: 404 });
      expect(response.json()).toEqual({ reason: 'not_found' });
    }
  });

  it('refuses an API request on the door of the Remote unless the browser marked it same-origin', async () => {
    for (const mark of [undefined, 'cross-site', 'same-site', 'none']) {
      const response = await s.remote.inject({
        method: 'GET',
        url: '/api/missions',
        ...(mark && { headers: { 'sec-fetch-site': mark } }),
      });
      expect({ mark, status: response.statusCode }).toEqual({ mark, status: 403 });
      expect(response.json()).toMatchObject({ reason: 'foreign_page' });
    }
  });

  it('refuses a foreign host on the full door, on its pages and on its API', async () => {
    for (const url of ['/api/missions', '/']) {
      const response = await s.app.inject({
        method: 'GET',
        url,
        headers: { host: 'base.example.ts.net' },
      });
      expect({ url, status: response.statusCode }).toEqual({ url, status: 403 });
      expect(response.json()).toMatchObject({ reason: 'foreign_host' });
    }
  });

  it('lets a local request without a mark into the full door and refuses a foreign mark', async () => {
    for (const host of ['localhost:4777', '127.0.0.1:4777', '[::1]:4777', 'LOCALHOST']) {
      const response = await s.app.inject({
        method: 'GET',
        url: '/api/missions',
        headers: { host },
      });
      expect({ host, status: response.statusCode }).toEqual({ host, status: 200 });
    }
    for (const mark of ['same-origin', 'none']) {
      const response = await s.app.inject({
        method: 'GET',
        url: '/api/missions',
        headers: { 'sec-fetch-site': mark },
      });
      expect({ mark, status: response.statusCode }).toEqual({ mark, status: 200 });
    }
    for (const mark of ['cross-site', 'same-site']) {
      const response = await s.app.inject({
        method: 'GET',
        url: '/api/missions',
        headers: { 'sec-fetch-site': mark },
      });
      expect({ mark, status: response.statusCode }).toEqual({ mark, status: 403 });
      expect(response.json()).toMatchObject({ reason: 'foreign_page' });
    }
  });

  it('forbids framing on both doors', async () => {
    const full = await s.app.inject({ method: 'GET', url: '/api/missions' });
    const remote = await s.remote.inject({ method: 'GET', url: '/api/missions', headers: OWN });
    const refused = await s.remote.inject({ method: 'GET', url: '/api/missions' });
    for (const response of [full, remote, refused]) {
      expect(response.headers['content-security-policy']).toBe(FRAME_POLICY);
    }
  });
});

describe('The pages of the two doors', () => {
  let webDist: string;
  let built: BuiltApp;
  const FULL_PAGE = '<html>full view</html>';
  const REMOTE_PAGE = '<html>remote</html>';

  beforeEach(async () => {
    webDist = await mkdtemp(join(tmpdir(), 'suptron-web-'));
    await writeFile(join(webDist, 'index.html'), FULL_PAGE);
    await writeFile(join(webDist, 'remote.html'), REMOTE_PAGE);
    const home = await mkdtemp(join(tmpdir(), 'suptron-home-'));
    const engine = new FakeEngine();
    const host = new FakeHost();
    const git = new RealGitClient();
    built = await buildApp({
      home,
      registry: new MissionRegistry({ home, engine, host, git }),
      engine,
      host,
      git,
      webDist,
    });
  });
  afterEach(async () => {
    await Promise.all([built.app.close(), built.remote.close()]);
    await Promise.all([
      rm(webDist, { recursive: true, force: true }),
      rm(built.context.config.home, { recursive: true, force: true }),
    ]);
  });

  const page = async (door: FastifyInstance, url: string) => {
    const response = await door.inject({ method: 'GET', url });
    return { status: response.statusCode, body: response.body };
  };

  it('answers every page address of the Remote with the page of the Remote, never the full view', async () => {
    for (const url of ['/', '/hangar', '/missions/x', '/index.html']) {
      expect({ url, ...(await page(built.remote, url)) }).toEqual({
        url,
        status: 200,
        body: REMOTE_PAGE,
      });
    }
  });

  it('answers the page addresses of the full door with the full view', async () => {
    for (const url of ['/', '/missions/x']) {
      expect({ url, ...(await page(built.app, url)) }).toEqual({
        url,
        status: 200,
        body: FULL_PAGE,
      });
    }
  });

  it('answers an unknown API address with not found on both doors', async () => {
    const full = await built.app.inject({ method: 'GET', url: '/api/nothing' });
    const remote = await built.remote.inject({
      method: 'GET',
      url: '/api/nothing',
      headers: OWN,
    });
    for (const response of [full, remote]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ reason: 'not_found' });
    }
  });
});
