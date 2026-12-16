import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useFakeHome } from '../fake-server';
import {
  attentionDetail,
  completedDetail,
  completedNoneDetail,
  interruptedDetail,
  runningDetail,
  runningFolderDetail,
  sideQuestionDetail,
  waitingDetail,
} from '../fixtures/missions';
import { renderApp } from '../render';

const card = (name: string) => screen.getByRole('button', { name: `Slot ${name}` });

describe('Mission page', () => {
  it('draws the running fixture: six cards, the current implementer, the reviewer chord Loop 1 of 3, the title', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    renderApp('/missions/m-running', home.live);
    expect(await screen.findByTestId('mission-page')).toBeInTheDocument();
    expect(screen.getAllByTestId('slot-card')).toHaveLength(6);
    expect(card('implementer')).toHaveAttribute('data-state', 'running');
    expect(card('implementer')).toHaveAttribute('data-current', 'true');
    expect(within(card('implementer')).getByTestId('attempt-counter')).toHaveTextContent(
      'Attempt 2',
    );
    expect(card('analyst')).toHaveAttribute('data-state', 'done');
    expect(within(card('analyst')).queryByTestId('attempt-counter')).toBeNull();
    const chord = screen.getAllByTestId('loop-chord').find((c) => c.dataset.from === 'reviewer')!;
    expect(chord).toHaveTextContent('Loop 1 of 3');
    expect(screen.getByTestId('core-state')).toHaveTextContent('Running');
    expect(document.title).toBe('feature · my-task · Suptron');
    expect(screen.getByTestId('tab-main')).toHaveTextContent('implementer');
    const sections = screen.getAllByTestId('execution-section');
    expect(sections.map((s) => s.textContent)).toEqual([
      expect.stringContaining('Attempt 1'),
      expect.stringContaining('Loop 1 from reviewer'),
    ]);
    expect(sections[0]).toHaveAttribute('data-open', 'false');
    expect(sections[1]).toHaveAttribute('data-open', 'true');
    expect(screen.getByText('Addressing the review feedback.')).toBeInTheDocument();
  });

  it('pins a Slot, resumes following, appends live text and expands a tool call', async () => {
    const home = useFakeHome();
    const detail = runningDetail();
    detail.transcript[0]!.dropped = 50;
    home.seedMissions(detail);
    const user = userEvent.setup();
    renderApp('/missions/m-running', home.live);
    await screen.findByTestId('mission-page');
    await user.click(card('analyst'));
    expect(screen.getByTestId('tab-main')).toHaveTextContent('analyst');
    expect(screen.getByTestId('back-to-current')).toBeInTheDocument();
    const section = screen.getByTestId('execution-section');
    expect(section).toHaveAttribute('data-open', 'false');
    await user.click(within(section).getByRole('button', { name: /Attempt 1/ }));
    expect(screen.getByTestId('dropped-note')).toHaveTextContent('50 earlier entries were dropped');
    const toolRow = screen.getByRole('button', { name: /Read/ });
    await user.click(toolRow);
    expect(screen.getByTestId('tool-input')).toHaveTextContent('/tasks/my-task/SPEC.md');
    expect(screen.getByTestId('tool-result')).toHaveTextContent('# My task');

    home.emit({
      type: 'slot.done',
      missionId: 'm-running',
      seq: 12,
      slot: 'implementer',
      output: 'ok',
    });
    home.emit({
      type: 'slot.started',
      missionId: 'm-running',
      seq: 13,
      slot: 'tester',
      attempt: 1,
    });
    await waitFor(() => expect(card('tester')).toHaveAttribute('data-state', 'running'));
    expect(screen.getByTestId('tab-main')).toHaveTextContent('analyst');
    await user.click(screen.getByTestId('back-to-current'));
    expect(screen.getByTestId('tab-main')).toHaveTextContent('tester');
    home.emit({
      type: 'agent.text',
      missionId: 'm-running',
      seq: 14,
      slot: 'tester',
      payload: { type: 'text', text: 'Running the tests now.' },
    });
    expect(await screen.findByText('Running the tests now.')).toBeInTheDocument();
    home.emit({ type: 'slot.done', missionId: 'm-running', seq: 15, slot: 'tester', output: 'ok' });
    home.emit({
      type: 'slot.started',
      missionId: 'm-running',
      seq: 16,
      slot: 'publisher',
      attempt: 1,
    });
    await waitFor(() => expect(screen.getByTestId('tab-main')).toHaveTextContent('publisher'));
  });

  it('shows the Attention tab and runs a Retry with a note', async () => {
    const home = useFakeHome();
    home.seedMissions(attentionDetail());
    const user = userEvent.setup();
    renderApp('/missions/m-attention', home.live);
    await screen.findByTestId('mission-page');
    expect(card('reviewer')).toHaveAttribute('data-state', 'failed');
    expect(within(card('reviewer')).getByLabelText('Needs attention')).toBeInTheDocument();
    expect(screen.getByTestId('mission-banners')).toHaveTextContent(
      'Needs attention: Loop limit reached on reviewer',
    );
    const tab = await screen.findByTestId('attention-tab');
    expect(tab).toHaveTextContent('Loop limit reached');
    expect(tab).toHaveTextContent('The reviewer keeps finding the same blocking issue');
    expect(within(tab).getAllByTestId('failed-check')).toHaveLength(2);
    expect(within(tab).getAllByTestId('failed-check')[1]).toHaveTextContent('pnpm lint');
    await user.type(within(tab).getByLabelText(/Note to the agent/), 'Focus on the validation.');
    await user.click(within(tab).getByRole('button', { name: /Retry/ }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-attention/retry')).toHaveLength(1),
    );
    expect(home.requestsTo('POST', '/api/missions/m-attention/retry')[0]!.body).toEqual({
      note: 'Focus on the validation.',
    });
    await waitFor(() => expect(screen.queryByTestId('attention-tab')).toBeNull());
    expect(screen.queryByTestId('tab-attention')).toBeNull();
    const sections = screen.getAllByTestId('execution-section');
    const latest = sections.at(-1)!;
    expect(latest).toHaveTextContent('Attempt 3');
    expect(latest).toHaveAttribute('data-open', 'true');
    expect(within(latest).getByText('Focus on the validation.')).toBeInTheDocument();
    expect(card('reviewer')).toHaveAttribute('data-state', 'running');
    expect(screen.queryByText(/Needs attention:/)).toBeNull();
  });

  it('answers a Human Checkpoint from the Question tab', async () => {
    const home = useFakeHome();
    home.seedMissions(waitingDetail());
    const user = userEvent.setup();
    renderApp('/missions/m-waiting', home.live);
    await screen.findByTestId('mission-page');
    expect(screen.getByTestId('mission-banners')).toHaveTextContent(
      'Waiting for your answer on analyst',
    );
    expect(within(card('analyst')).getByLabelText('Waiting for you')).toBeInTheDocument();
    const tab = await screen.findByTestId('question-tab');
    expect(tab).toHaveTextContent('Which database?');
    expect(within(tab).getByRole('button', { name: 'Answer' })).toBeDisabled();
    await user.click(within(tab).getByRole('radio', { name: /SQLite/ }));
    await user.click(within(tab).getByRole('button', { name: 'Answer' }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-waiting/answer')).toHaveLength(1),
    );
    expect(home.requestsTo('POST', '/api/missions/m-waiting/answer')[0]!.body).toEqual({
      questionId: 'q-1',
      answers: { 'Which database?': 'SQLite' },
    });
    await waitFor(() => expect(screen.queryByTestId('question-tab')).toBeNull());
    expect(screen.queryByText(/Waiting for your answer/)).toBeNull();
    const section = screen.getByTestId('execution-section');
    expect(within(section).getByText('Database')).toBeInTheDocument();
    expect(within(section).getByText('SQLite')).toBeInTheDocument();
  });

  it('shows the reason of a refused Stop and of a refused answer', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail(), waitingDetail());
    const user = userEvent.setup();
    const { router } = renderApp('/missions/m-running', home.live);
    await screen.findByText('Addressing the review feedback.');
    home.refuseNextAction = { reason: 'not_running', message: 'The Mission already ended' };
    await user.click(screen.getByRole('button', { name: /Stop/ }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Stop Mission' }));
    expect(
      await screen.findByText('Could not stop: The Mission already ended'),
    ).toBeInTheDocument();

    await router.navigate({ to: '/missions/$id', params: { id: 'm-waiting' } });
    const tab = await screen.findByTestId('question-tab');
    home.refuseNextAction = {
      reason: 'no_such_question',
      message: 'The question was already answered',
    };
    await user.click(within(tab).getByRole('radio', { name: /SQLite/ }));
    await user.click(within(tab).getByRole('button', { name: 'Answer' }));
    expect(
      await screen.findByText('Could not answer: The question was already answered'),
    ).toBeInTheDocument();
  });

  it('shows the Completed layout and Stops from the header', async () => {
    const home = useFakeHome();
    home.seedMissions(completedDetail(), runningDetail());
    const user = userEvent.setup();
    const { router } = renderApp('/missions/m-completed', home.live);
    await screen.findByTestId('mission-page');
    const exit = screen.getAllByTestId('exit-arrow').find((e) => e.dataset.slot === 'pr-reviewer')!;
    expect(exit).toHaveAttribute('data-highlighted', 'true');
    expect(within(screen.getByTestId('mission-header')).getByTestId('pr-link')).toHaveAttribute(
      'href',
      'https://github.com/me/my-app/pull/42',
    );
    const view = screen.getByTestId('mission-level-view');
    expect(within(view).getByTestId('final-report')).toHaveTextContent(
      'The login form was built and verified.',
    );
    const rows = within(view).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.getAttribute('data-slot'))).toEqual([
      'analyst',
      'implementer',
      'reviewer',
      'tester',
      'publisher',
      'pr-reviewer',
      'core',
    ]);
    expect(rows[2]).toHaveTextContent('reviewer21');
    expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
    await user.click(card('implementer'));
    expect(screen.getByTestId('tab-main')).toHaveTextContent('implementer');

    await router.navigate({ to: '/missions/$id', params: { id: 'm-running' } });
    await screen.findByText('Addressing the review feedback.');
    await user.click(screen.getByRole('button', { name: /Stop/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('can be resumed later');
    await user.click(within(dialog).getByRole('button', { name: 'Stop Mission' }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/stop')).toHaveLength(1),
    );
    await waitFor(() => expect(screen.getByTestId('mission-banners')).toHaveTextContent('Stopped'));
    expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Dismiss/ })).toBeInTheDocument();
  });

  it('shows the Usage in the header and the panel, Shares in place of costs, and takes a late Usage', async () => {
    const home = useFakeHome();
    const detail = runningDetail();
    detail.summary.usage = { ...detail.summary.usage!, otherMissions: ['m-a', 'm-b'] };
    home.seedMissions(detail, completedNoneDetail(), completedDetail());
    const user = userEvent.setup();
    const { router } = renderApp('/missions/m-running', home.live);
    await screen.findByTestId('mission-page');
    const header = () => screen.getByTestId('mission-header');
    expect(within(header()).getByTestId('usage-label')).toHaveTextContent(
      'Usage: current +9.6% · weekly +4.8%',
    );
    expect(within(card('implementer')).getByTestId('share-label')).toHaveTextContent('Share 71.4%');

    await user.click(screen.getByRole('button', { name: 'Core' }));
    const view = await screen.findByTestId('mission-level-view');
    expect(within(view).getByTestId('usage-label')).toHaveTextContent(
      'Usage: current +9.6% · weekly +4.8%',
    );
    const notes = within(view).getByTestId('usage-notes');
    expect(notes).toHaveTextContent('Holds everything the account did while this Mission worked.');
    expect(notes).toHaveTextContent('2 other Missions worked at the same time.');
    const table = within(view).getByTestId('slots-table');
    expect(within(table).getByRole('columnheader', { name: 'Share' })).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'Cost' })).toBeNull();
    const shares = within(table)
      .getAllByTestId('share-label')
      .map((cell) => Number.parseFloat(cell.textContent ?? ''));
    expect(shares).toHaveLength(7);
    expect(Math.round(shares.reduce((sum, share) => sum + share * 10, 0))).toBe(1000);

    // "at least" in one window, read in whole percent
    home.emit({
      type: 'usage.updated',
      missionId: 'm-running',
      seq: 12,
      usage: {
        current: { percent: 12.4, atLeast: true },
        weekly: { percent: 5.6, atLeast: false },
        precision: 'whole',
        otherMissions: [],
      },
    });
    await waitFor(() =>
      expect(within(header()).getByTestId('usage-label')).toHaveTextContent(
        'Usage: current ≥ ~+12% · weekly ~+6%',
      ),
    );
    expect(within(view).getByTestId('usage-notes')).toHaveTextContent(
      'At least: a part could not be measured.',
    );
    expect(within(view).getByTestId('usage-notes')).toHaveTextContent(
      'Approximate: only whole percent could be read.',
    );
    expect(document.body).not.toHaveTextContent('$');
    expect(document.body).not.toHaveTextContent(/tokens/i);

    // a Mission that ended before Usage was measured: no Usage, Shares all the same
    await router.navigate({ to: '/missions/$id', params: { id: 'm-brief' } });
    await waitFor(() => expect(header()).toHaveTextContent('research / brief'));
    expect(within(header()).getByTestId('usage-label')).toHaveTextContent('Usage: not recorded');
    const briefView = screen.getByTestId('mission-level-view');
    expect(within(briefView).queryByTestId('usage-notes')).toBeNull();
    expect(
      within(within(briefView).getByTestId('slots-table'))
        .getAllByTestId('share-label')
        .map((cell) => cell.textContent),
    ).toEqual(['75.0%', '25.0%', '0.0%']);
    expect(document.body).not.toHaveTextContent('$');

    // the Usage of a Completed Mission still changes: its last reading comes after its end
    await router.navigate({ to: '/missions/$id', params: { id: 'm-completed' } });
    await waitFor(() => expect(header()).toHaveTextContent('Completed'));
    home.emit({
      type: 'usage.updated',
      missionId: 'm-completed',
      seq: 31,
      usage: {
        current: { percent: 10.1, atLeast: false },
        weekly: { percent: 5, atLeast: false },
        precision: 'fine',
        otherMissions: [],
      },
    });
    await waitFor(() =>
      expect(within(header()).getByTestId('usage-label')).toHaveTextContent(
        'Usage: current +10.1% · weekly +5.0%',
      ),
    );
  });

  it('shows the Workspace per kind in the header and the Completed view', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail(), runningFolderDetail(), completedNoneDetail());
    const { router } = renderApp('/missions/m-running', home.live);
    await screen.findByTestId('mission-page');
    expect(
      within(screen.getByTestId('mission-header')).getByTestId('workspace-location'),
    ).toHaveTextContent('/repos/my-app @ feature/my-task');

    await router.navigate({ to: '/missions/$id', params: { id: 'm-notes' } });
    await waitFor(() =>
      expect(screen.getByTestId('mission-header')).toHaveTextContent('notes / brief'),
    );
    expect(
      within(screen.getByTestId('mission-header')).getByTestId('workspace-location'),
    ).toHaveTextContent('/notes');
    expect(screen.getByTestId('mission-header')).not.toHaveTextContent('@');

    await router.navigate({ to: '/missions/$id', params: { id: 'm-brief' } });
    await waitFor(() =>
      expect(screen.getByTestId('mission-header')).toHaveTextContent('research / brief'),
    );
    expect(
      within(screen.getByTestId('mission-header')).queryByTestId('workspace-location'),
    ).toBeNull();
    expect(within(screen.getByTestId('mission-header')).queryByTestId('pr-link')).toBeNull();
    const view = screen.getByTestId('mission-level-view');
    expect(within(view).getByTestId('workspace-outcome')).toHaveTextContent(
      'Produced next to the Task: /home/me/.suptron/missions/m-brief',
    );
    expect(within(view).getByTestId('final-report')).toHaveTextContent(
      'BRIEF.md sits next to the Task',
    );
  });

  it('handles absence, the lost transcript, connection loss, resync and Dismiss', async () => {
    const home = useFakeHome();
    home.seedMissions(interruptedDetail(), runningDetail());
    const user = userEvent.setup();
    const { router } = renderApp('/missions/nope', home.live);
    expect(await screen.findByText('This Mission is gone')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Missions' })).toHaveAttribute(
      'href',
      '/missions',
    );

    await router.navigate({ to: '/missions/$id', params: { id: 'm-interrupted' } });
    expect(await screen.findByTestId('transcript-lost')).toBeInTheDocument();
    expect(screen.getByTestId('mission-banners')).toHaveTextContent('interrupted');

    await router.navigate({ to: '/missions/$id', params: { id: 'm-running' } });
    await screen.findByText('Addressing the review feedback.');
    const fetches = () => home.requestsTo('GET', '/api/missions/m-running').length;
    const before = fetches();
    home.live.setStatus('closed', 'm-running');
    expect(await screen.findByText('Connection lost, reconnecting')).toBeInTheDocument();
    // while disconnected the server moved on; the reopen refetch shows it without duplicates
    home.missions
      .get('m-running')!
      .transcript.at(-1)!
      .entries.push({ id: 'm-running:12', at: 'x', kind: 'text', text: 'Missed while offline.' });
    home.missions.get('m-running')!.seq = 12;
    home.live.setStatus('open', 'm-running');
    expect(await screen.findByText('Missed while offline.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Connection lost, reconnecting')).toBeNull());
    expect(fetches()).toBe(before + 1);
    expect(screen.getAllByText('Addressing the review feedback.')).toHaveLength(1);
    home.live.resync('m-running');
    await waitFor(() => expect(fetches()).toBe(before + 2));

    home.live.emit({ type: 'mission.dismissed', missionId: 'm-running', seq: 99 });
    expect(await screen.findByText('This Mission is gone')).toBeInTheDocument();

    await router.navigate({ to: '/missions/$id', params: { id: 'm-interrupted' } });
    await screen.findByTestId('transcript-lost');
    await user.click(screen.getByRole('button', { name: /Dismiss/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/missions'));
    expect(await screen.findByRole('heading', { name: 'Missions' })).toBeInTheDocument();
    expect(screen.queryByText('Stopped · interrupted')).toBeNull();
  });

  it('loads the Mission again on a second open of its stream, also without a close between', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    renderApp('/missions/m-running', home.live);
    await screen.findByText('Addressing the review feedback.');
    const fetches = () => home.requestsTo('GET', '/api/missions/m-running').length;
    await waitFor(() => expect(home.live.missionSubscriptions('m-running')).toHaveLength(1));
    const before = fetches();
    home.live.setStatus('connecting', 'm-running');
    home.live.setStatus('open', 'm-running');
    await waitFor(() => expect(fetches()).toBe(before + 1));
  });

  it('resumes an interrupted Mission from its page and shows a wait for usage', async () => {
    const home = useFakeHome();
    home.seedMissions(interruptedDetail());
    const user = userEvent.setup();
    renderApp('/missions/m-interrupted', home.live);
    await screen.findByTestId('transcript-lost');
    await user.click(await screen.findByRole('button', { name: 'Resume' }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-interrupted/resume')).toHaveLength(1),
    );
    const header = screen.getByTestId('mission-header');
    expect(await within(header).findByText('Running')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(screen.getByRole('button', { name: /Stop/ })).toBeInTheDocument();

    // The resumed Slot has a transcript again; the Slot that ran before the restart has not.
    home.emit({
      type: 'slot.started',
      missionId: 'm-interrupted',
      seq: home.nextSeq('m-interrupted'),
      slot: 'implementer',
      attempt: 2,
      note: 'The Commander resumed the Mission.',
    });
    expect(await screen.findByText('The Commander resumed the Mission.')).toBeInTheDocument();
    expect(screen.queryByTestId('transcript-lost')).toBeNull();

    home.emit({
      type: 'mission.state',
      missionId: 'm-interrupted',
      seq: home.nextSeq('m-interrupted'),
      state: 'waiting_for_usage',
      resetsAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    expect(await within(header).findByText('Waiting for usage')).toBeInTheDocument();
    expect(screen.getByTestId('mission-banners')).toHaveTextContent(
      /Waiting for usage: the limit resets at .+, then the Mission goes on/,
    );
    expect(screen.getByRole('button', { name: /Stop/ })).toBeInTheDocument();
  });

  it('shows Side Slots and Sub-pilots on plates, with Stop, Run again and the report while Running', async () => {
    const home = useFakeHome();
    const detail = runningDetail();
    detail.assembly.slots[3] = {
      ...detail.assembly.slots[3]!,
      subPilots: [{ unit: 'reviewer', required: true }],
    };
    detail.assembly.slots[5] = {
      ...detail.assembly.slots[5]!,
      sideSlots: [{ name: 'docs', unit: 'analyst' }],
    };
    home.seedMissions(detail);
    const user = userEvent.setup();
    renderApp('/missions/m-running', home.live);
    await screen.findByTestId('mission-page');
    const plate = (label: string) => screen.getByRole('button', { name: label });
    const docs = 'Side Slot docs of pr-reviewer';
    const reviewer = 'Sub-pilot reviewer of tester';
    expect(plate(docs)).not.toHaveAttribute('data-status');

    let seq = detail.seq;
    const emit = (event: Record<string, unknown>) =>
      home.emit({ missionId: 'm-running', seq: ++seq, ...event } as never);
    emit({ type: 'slot.started', slot: 'tester', attempt: 1 });
    emit({
      type: 'agent.sub_pilot_called',
      slot: 'tester',
      attempt: 1,
      subPilot: 'reviewer',
      callId: 'c1',
    });
    emit({
      type: 'agent.text',
      slot: 'tester',
      payload: {
        type: 'text',
        text: 'Reviewing inside.',
        agent: { name: 'reviewer', callId: 'c1' },
      },
    });
    emit({
      type: 'agent.text',
      slot: 'tester',
      payload: { type: 'text', text: 'Testing myself.' },
    });
    await waitFor(() => expect(plate(reviewer)).toHaveAttribute('data-status', 'running'));
    await user.click(plate(reviewer));
    expect(screen.getByTestId('tab-main')).toHaveTextContent('tester · reviewer');
    expect(screen.getByText('Reviewing inside.')).toBeInTheDocument();
    expect(screen.queryByText('Testing myself.')).toBeNull();
    expect(screen.getByTestId('agent-badge')).toHaveTextContent('reviewer');

    emit({ type: 'side_slot.waiting', slot: 'docs', parent: 'pr-reviewer' });
    await waitFor(() => expect(plate(docs)).toHaveAttribute('data-status', 'waiting'));
    emit({ type: 'side_slot.started', slot: 'docs', parent: 'pr-reviewer', attempt: 1 });
    emit({
      type: 'agent.text',
      slot: 'docs',
      payload: { type: 'text', text: 'Writing the docs.' },
    });
    await waitFor(() => expect(plate(docs)).toHaveAttribute('data-status', 'running'));
    await user.click(plate(docs));
    const view = screen.getByTestId('side-slot-view');
    expect(within(view).getByText('Writing the docs.')).toBeInTheDocument();
    await user.click(within(view).getByRole('button', { name: 'Stop' }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/side-slots/docs/stop')).toHaveLength(
        1,
      ),
    );

    emit({
      type: 'side_slot.ended',
      slot: 'docs',
      parent: 'pr-reviewer',
      attempt: 1,
      status: 'failed',
      note: 'Stopped by the Commander',
    });
    await waitFor(() => expect(plate(docs)).toHaveAttribute('data-status', 'failed'));
    expect(within(view).getByTestId('side-slot-note')).toHaveTextContent(
      'Stopped by the Commander',
    );
    await user.click(within(view).getByRole('button', { name: 'Run again' }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/side-slots/docs/run')).toHaveLength(
        1,
      ),
    );

    emit({
      type: 'mission.reported',
      result: { report: 'All done here.', pr: null, exitSlot: 'pr-reviewer' },
    });
    await user.click(screen.getByTestId('core-circle').querySelector('[aria-label="Core"]')!);
    const mission = await screen.findByTestId('mission-level-view');
    expect(within(mission).getByTestId('final-report')).toHaveTextContent('All done here.');
    expect(within(mission).getByTestId('side-slots-still-run')).toBeInTheDocument();
    expect(within(mission).getByTestId('side-slots-table')).toHaveTextContent('docs');
    expect(screen.getByTestId('core-state')).toHaveTextContent('Running');

    emit({ type: 'mission.state', state: 'stopped' });
    emit({ type: 'mission.stopped' });
    await user.click(plate(docs));
    expect(
      within(screen.getByTestId('side-slot-view')).queryByRole('button', { name: 'Run again' }),
    ).toBeNull();
  });

  it("answers a Side Slot's question in its view while the Mission runs, without the Question tab", async () => {
    const home = useFakeHome();
    home.seedMissions(sideQuestionDetail());
    const user = userEvent.setup();
    renderApp('/missions/m-running', home.live);
    await screen.findByTestId('mission-page');
    const plate = screen.getByRole('button', { name: 'Side Slot docs of analyst' });
    expect(plate).toHaveAttribute('data-waiting', 'true');
    expect(screen.queryByTestId('tab-question')).toBeNull();
    expect(screen.getByTestId('tab-main')).toHaveTextContent('implementer');
    expect(screen.getByTestId('core-state')).toHaveTextContent('Running');
    expect(screen.getByText('Running · a Side Slot waits for you')).toBeInTheDocument();

    await user.click(plate);
    const view = screen.getByTestId('side-slot-view');
    expect(within(view).getByText('Slot Question to the Pilot of analyst')).toBeInTheDocument();
    expect(within(view).getByText('What was missing?')).toBeInTheDocument();
    expect(within(view).getByText('The build steps.')).toBeInTheDocument();
    // A running Side Slot cannot be switched.
    expect(within(view).queryByRole('switch')).toBeNull();
    const form = within(view).getByTestId('side-slot-question');
    await user.click(within(form).getByLabelText(/Write them/));
    await user.click(within(form).getByRole('button', { name: 'Answer' }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/answer')).toHaveLength(1),
    );
    expect(home.requestsTo('POST', '/api/missions/m-running/answer')[0]!.body).toEqual({
      questionId: 'sq-1',
      answers: { 'Write the proposed additions to the notes?': 'Write them' },
    });
    await waitFor(() => expect(within(view).queryByTestId('side-slot-question')).toBeNull());
    expect(screen.getByTestId('tab-main')).toHaveTextContent('docs');
    expect(plate).not.toHaveAttribute('data-waiting');
    expect(screen.queryByText('Running · a Side Slot waits for you')).toBeNull();
  });

  it('switches a Side Slot that has not started off and on, shows it skipped and runs it again', async () => {
    const home = useFakeHome();
    const detail = runningDetail();
    detail.assembly.slots[5] = {
      ...detail.assembly.slots[5]!,
      sideSlots: [{ name: 'docs', unit: 'analyst' }],
    };
    home.seedMissions(detail);
    const user = userEvent.setup();
    renderApp('/missions/m-running', home.live);
    await screen.findByTestId('mission-page');
    const plate = screen.getByRole('button', { name: 'Side Slot docs of pr-reviewer' });
    expect(plate).not.toHaveAttribute('data-status');
    await user.click(plate);
    const view = screen.getByTestId('side-slot-view');
    expect(within(view).getByTestId('side-slot-status')).toHaveTextContent('Not started');
    const toggle = within(view).getByRole('switch', { name: 'Run docs in this Mission' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    const switches = home.requestsTo('PUT', '/api/missions/m-running/side-slots/docs/switch');
    expect(switches.map((r) => r.body)).toEqual([{ on: false }]);
    expect(view).toHaveTextContent('Off for this Mission');

    home.refuseNextAction = { reason: 'side_slot_running', message: 'The Side Slot runs' };
    await user.click(toggle);
    expect(
      await screen.findByText('Could not switch on docs: The Side Slot runs'),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    home.emit({
      type: 'side_slot.ended',
      missionId: 'm-running',
      seq: home.nextSeq('m-running'),
      slot: 'docs',
      parent: 'pr-reviewer',
      attempt: 0,
      status: 'skipped',
      note: 'Switched off by the Commander',
    });
    await waitFor(() => expect(plate).toHaveAttribute('data-status', 'skipped'));
    expect(within(view).getByTestId('side-slot-status')).toHaveTextContent('Skipped');
    expect(within(view).getByTestId('side-slot-note')).toHaveTextContent(
      'Switched off by the Commander',
    );
    await user.click(within(view).getByRole('button', { name: 'Run again' }));
    // Run again of a switched-off Side Slot switches it on.
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    expect(home.requestsTo('POST', '/api/missions/m-running/side-slots/docs/run')).toHaveLength(1);
  });

  it('offers no switch for a Mission recovered after a restart', async () => {
    const home = useFakeHome();
    const detail = interruptedDetail();
    detail.assembly.slots[5] = {
      ...detail.assembly.slots[5]!,
      sideSlots: [{ name: 'docs', unit: 'analyst' }],
    };
    home.seedMissions(detail);
    const user = userEvent.setup();
    renderApp('/missions/m-interrupted', home.live);
    await screen.findByTestId('mission-page');
    await user.click(screen.getByRole('button', { name: 'Side Slot docs of pr-reviewer' }));
    const view = screen.getByTestId('side-slot-view');
    expect(within(view).queryByRole('switch')).toBeNull();
  });
});
