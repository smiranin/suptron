import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFakeHome } from '../fake-server';
import {
  attentionDetail,
  completedDetail,
  runningDetail,
  waitingDetail,
} from '../fixtures/missions';
import { renderRemote } from './render-remote';

describe('Remote: Missions screen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('puts the Missions that wait for the Commander first and shows the facts of a row', async () => {
    const home = useFakeHome();
    home.seedMissions(completedDetail(), runningDetail(), waitingDetail(), attentionDetail());
    renderRemote('/', home.live);
    const screenOfMissions = await screen.findByTestId('missions-screen');
    const groups = within(screenOfMissions).getAllByRole('region');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Needs you',
      'Running',
      'Finished',
    ]);
    const needsYou = within(groups[0]!).getAllByTestId('mission-row');
    expect(needsYou.map((r) => r.dataset.mission)).toEqual(['m-waiting', 'm-attention']);

    const running = within(groups[1]!).getByTestId('mission-row');
    expect(running).toHaveTextContent('my-task');
    expect(running).toHaveTextContent('Running');
    expect(within(running).getByTestId('mission-origin')).toHaveTextContent('my-app / feature');
    expect(within(running).getByTestId('current-slot')).toHaveTextContent('Slot: implementer');
    expect(within(running).getByTestId('usage-label')).toHaveTextContent(
      'current +9.6% · weekly +4.8%',
    );
    const strip = await screen.findByTestId('account-usage');
    expect(strip).toHaveTextContent(
      /Account: current 30\.1% · resets .+ · weekly 13\.3% · resets .+·read /,
    );
    expect(screenOfMissions).not.toHaveTextContent('$');
    expect(within(running).getByRole('time')).toBeInTheDocument();
    expect(within(running).getByRole('link')).toHaveAttribute('href', '/missions/m-running');

    const finished = within(groups[2]!).getByTestId('mission-row');
    expect(within(finished).queryByTestId('current-slot')).toBeNull();
    expect(screen.getByRole('link', { name: /Start a Mission/ })).toHaveAttribute('href', '/start');
  });

  it('changes a row on an event of the global stream', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    renderRemote('/', home.live);
    await screen.findByRole('region', { name: 'Running' });
    home.emit({
      type: 'mission.state',
      missionId: 'm-running',
      seq: 12,
      state: 'waiting_for_owner',
      slot: 'implementer',
    });
    const needsYou = await screen.findByRole('region', { name: 'Needs you' });
    expect(within(needsYou).getByTestId('mission-row')).toHaveTextContent('Waiting for you');
    expect(screen.queryByRole('region', { name: 'Running' })).toBeNull();
  });

  it('says so when there are no Missions', async () => {
    const home = useFakeHome();
    renderRemote('/', home.live);
    expect(await screen.findByText('No Missions')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Start a Mission/ })).toBeInTheDocument();
  });

  it('replaces the screen while the Base cannot be reached and comes back with a fresh list', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    renderRemote('/', home.live);
    await screen.findByRole('region', { name: 'Running' });
    home.live.setStatus('closed');
    expect(await screen.findByText('The Base cannot be reached')).toBeInTheDocument();
    expect(screen.queryByTestId('missions-screen')).toBeNull();
    expect(screen.queryByText('my-task')).toBeNull();

    // While the Base was away a Mission was answered and another one started.
    home.missions.get('m-running')!.summary.state = 'waiting_for_owner';
    home.seedMissions(completedDetail());
    home.live.setStatus('open');
    expect(await screen.findByRole('region', { name: 'Needs you' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Finished' })).toBeInTheDocument();
    expect(screen.queryByText('The Base cannot be reached')).toBeNull();
  });

  it('shows "This page isn\'t here" for an address of the full view', async () => {
    const home = useFakeHome();
    renderRemote('/hangar', home.live);
    expect(await screen.findByText('This page isn’t here')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the Missions' })).toHaveAttribute('href', '/');
  });
});
