import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOAD_RETRY_MS } from '../../src/features/missions/live';
import { mswServer, useFakeHome } from '../fake-server';
import {
  completedDetail,
  completedNoneDetail,
  interruptedDetail,
  runningDetail,
  runningFolderDetail,
  sideQuestionDetail,
  waitingDetail,
} from '../fixtures/missions';
import { renderApp } from '../render';

describe('Missions list', () => {
  it('groups Missions, updates live, counts in the badge and the title, and dismisses', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail(), waitingDetail(), completedDetail());
    renderApp('/missions', home.live);
    const needsYou = await screen.findByRole('region', { name: 'Needs you' });
    expect(within(needsYou).getByText('my-task (ABC-7)')).toBeInTheDocument();
    const running = screen.getByRole('region', { name: 'Running' });
    expect(within(running).getByTestId('current-slot')).toHaveTextContent('Slot: implementer');
    const finished = screen.getByRole('region', { name: 'Finished' });
    expect(within(finished).getByText('Completed')).toBeInTheDocument();
    expect(within(finished).queryByTestId('current-slot')).toBeNull();
    expect(screen.getByTestId('missions-badge')).toHaveTextContent('1');
    expect(document.title).toBe('(1) Missions · Suptron');

    // the running Mission asks the Commander: it moves to Needs you
    home.emit({
      type: 'mission.state',
      missionId: 'm-running',
      seq: 12,
      state: 'waiting_for_owner',
      slot: 'implementer',
    });
    await waitFor(() => expect(screen.getByTestId('missions-badge')).toHaveTextContent('2'));
    expect(
      within(screen.getByRole('region', { name: 'Needs you' })).getAllByTestId('mission-row'),
    ).toHaveLength(2);
    expect(screen.queryByRole('region', { name: 'Running' })).toBeNull();
    expect(document.title).toBe('(2) Missions · Suptron');

    const user = userEvent.setup();
    await user.click(within(finished).getByRole('button', { name: /Dismiss/ }));
    await waitFor(() =>
      expect(home.requestsTo('DELETE', '/api/missions/m-completed')).toHaveLength(1),
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Finished' })).toBeNull());
    expect(screen.getByRole('link', { name: /my-task \(ABC-7\)/ })).toHaveAttribute(
      'href',
      '/missions/m-waiting',
    );
  });

  it('lists a Running Mission whose Side Slot asks under Needs you until the answer', async () => {
    const home = useFakeHome();
    home.seedMissions(sideQuestionDetail());
    renderApp('/missions', home.live);
    const needsYou = await screen.findByRole('region', { name: 'Needs you' });
    expect(within(needsYou).getByTestId('mission-row')).toHaveTextContent(
      'Running · a Side Slot waits for you',
    );
    expect(screen.queryByRole('region', { name: 'Running' })).toBeNull();
    expect(screen.getByTestId('missions-badge')).toHaveTextContent('1');

    home.emit({
      type: 'question.answered',
      missionId: 'm-running',
      seq: 15,
      slot: 'docs',
      questionId: 'sq-1',
      answers: {},
      sideSlotOf: 'analyst',
    });
    const running = await screen.findByRole('region', { name: 'Running' });
    expect(within(running).getByTestId('mission-row')).not.toHaveTextContent('Side Slot');
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  it('shows the branch for a repository, the folder for a folder and nothing for no folder', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail(), runningFolderDetail(), completedNoneDetail());
    renderApp('/missions', home.live);
    const rows = await screen.findAllByTestId('mission-row');
    const location = (id: string) =>
      within(rows.find((r) => r.dataset.mission === id)!).queryByTestId('workspace-location');
    expect(location('m-running')).toHaveTextContent('feature/my-task');
    expect(location('m-notes')).toHaveTextContent('/notes');
    expect(location('m-brief')).toBeNull();
  });

  it('shows the Usage of a row and the state of the account, live and without a dollar', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail(), completedNoneDetail());
    renderApp('/missions', home.live);
    const running = await screen.findByRole('region', { name: 'Running' });
    expect(within(running).getByTestId('usage-label')).toHaveTextContent(
      'current +9.6% · weekly +4.8%',
    );
    const finished = screen.getByRole('region', { name: 'Finished' });
    expect(within(finished).getByTestId('usage-label')).toHaveTextContent('not recorded');

    const strip = await screen.findByTestId('account-usage');
    expect(strip).toHaveTextContent(
      /^Account: current 30\.1% · resets .+ · weekly 13\.3% · resets .+·read .+$/,
    );

    // a new reading arrives on the list stream: the strip changes without a reload
    home.live.emitAccountUsage({
      kind: 'windows',
      current: { percent: 42, resetsAt: null },
      weekly: { percent: 15, resetsAt: '2026-12-15T15:00:00.000Z' },
      precision: 'whole',
      readAt: new Date().toISOString(),
    });
    await waitFor(() => expect(strip).toHaveTextContent('Account: current ~42% · weekly ~15%'));
    expect(strip).toHaveTextContent(/weekly ~15% · resets /);

    home.live.emitAccountUsage({
      kind: 'unknown',
      reason: 'the reading timed out',
      readAt: new Date().toISOString(),
    });
    await waitFor(() =>
      expect(screen.getByTestId('account-usage')).toHaveTextContent(
        'Account usage unknown: the reading timed out·read just now',
      ),
    );
    home.live.emitAccountUsage({ kind: 'no_windows', readAt: new Date().toISOString() });
    await waitFor(() =>
      expect(screen.getByTestId('account-usage')).toHaveTextContent(
        'Account usage unknown: this account has no Usage Windows',
      ),
    );

    home.emit({
      type: 'usage.updated',
      missionId: 'm-running',
      seq: 12,
      usage: {
        current: { percent: 11, atLeast: true },
        weekly: { percent: 5.2, atLeast: false },
        precision: 'fine',
        otherMissions: [],
      },
    });
    await waitFor(() =>
      expect(within(running).getByTestId('usage-label')).toHaveTextContent(
        'current ≥ +11.0% · weekly +5.2%',
      ),
    );
    expect(document.body).not.toHaveTextContent('$');
  });

  it('shows the empty hint and the interrupted note', async () => {
    const home = useFakeHome();
    renderApp('/missions', home.live);
    expect(await screen.findByText('No Missions')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Projects' })).toHaveAttribute(
      'href',
      '/projects',
    );
    expect(document.title).toBe('Missions · Suptron');

    home.seedMissions(interruptedDetail());
    home.live.emit({
      type: 'mission.started',
      missionId: 'm-interrupted',
      seq: 1,
      mission: interruptedDetail().summary,
    });
    expect(await screen.findByText('Stopped · interrupted')).toBeInTheDocument();
    expect(screen.queryByTestId('current-slot')).toBeNull();
    home.live.setStatus('closed');
    expect(await screen.findByText('Connection lost, reconnecting')).toBeInTheDocument();
  });

  describe('when the first load fails', () => {
    afterEach(() => vi.useRealTimers());

    it('shows the list after the retry', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
      const home = useFakeHome();
      home.seedMissions(runningDetail());
      mswServer.use(http.get('/api/missions', () => HttpResponse.error(), { once: true }));
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      renderApp('/missions', home.live);
      await waitFor(() => expect(consoleError).toHaveBeenCalled());
      expect(screen.queryAllByTestId('mission-row')).toHaveLength(0);
      vi.advanceTimersByTime(LOAD_RETRY_MS);
      expect(await screen.findAllByTestId('mission-row')).toHaveLength(1);
      consoleError.mockRestore();
    });
  });
});
