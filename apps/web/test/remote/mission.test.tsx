import type { MissionDetail } from '@suptron/runtime/browser';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFakeHome, type FakeHome } from '../fake-server';
import {
  attentionDetail,
  completedDetail,
  interruptedDetail,
  runningDetail,
  sideQuestionDetail,
  stoppedDetail,
  waitingDetail,
} from '../fixtures/missions';
import { renderRemote, stubScreen, visit } from './render-remote';

const slotRow = (name: string) =>
  screen.getAllByTestId('slot-row').find((row) => row.dataset.slot === name)!;

/** Waits for the Mission screen and returns it. */
const missionScreen = () => screen.findByTestId('mission-screen');

/** Emits events of one Mission, numbered after `from`. */
function emitter(home: FakeHome, missionId: string, from: number) {
  let seq = from;
  return (event: Record<string, unknown>) =>
    home.emit({ missionId, seq: ++seq, ...event } as never);
}

/** The waiting fixture with a second question. */
function twoQuestions(): MissionDetail {
  const detail = waitingDetail();
  const second = {
    question: 'Which framework?',
    header: 'Framework',
    options: [
      { label: 'Fastify', description: 'Fast and small' },
      { label: 'Express', description: 'The old default' },
    ],
    multiSelect: false,
  };
  detail.pendingQuestion!.questions.push(second);
  return detail;
}

/** The running fixture with a Side Slot `docs` on the current implementer, running. */
function withSideSlot(status: 'running' | 'failed'): MissionDetail {
  const detail = runningDetail();
  detail.assembly.slots[1] = {
    ...detail.assembly.slots[1]!,
    sideSlots: [{ name: 'docs', unit: 'analyst' }],
  };
  detail.sideSlots = [
    {
      name: 'docs',
      parent: 'implementer',
      unit: 'analyst',
      status,
      starts: 1,
      cost: { usd: 0.01, inputTokens: 10, outputTokens: 5 },
    },
  ];
  return detail;
}

describe('Remote: Mission screen', () => {
  beforeEach(() => stubScreen('phone'));
  afterEach(() => vi.unstubAllGlobals());

  it('shows the header, no card while running, and the Assembly as a list with the current Slot unfolded', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    const header = screen.getByTestId('mission-header');
    expect(within(header).getByRole('heading')).toHaveTextContent('my-task');
    expect(header).toHaveTextContent('Running');
    expect(header).toHaveTextContent('my-app / feature');
    expect(within(header).getByTestId('mission-position')).toHaveTextContent('Slot 2 of 6');
    expect(within(header).getByTestId('usage-label')).toHaveTextContent(
      'current +9.6% · weekly +4.8%',
    );
    expect(within(screen.getByTestId('core-row')).getByTestId('share-label')).toHaveTextContent(
      'Share 0.0%',
    );
    const implementerRow = screen
      .getAllByTestId('slot-row')
      .find((row) => row.dataset.slot === 'implementer')!;
    expect(within(implementerRow).getByTestId('share-label')).toHaveTextContent('Share 71.4%');
    expect(document.body).not.toHaveTextContent('$');
    expect(document.title).toBe('feature · my-task · Suptron');
    expect(screen.queryByTestId('signal-card')).toBeNull();

    const list = screen.getByTestId('assembly-list');
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('Core');
    expect(screen.getAllByTestId('slot-row').map((r) => r.dataset.slot)).toEqual([
      'analyst',
      'implementer',
      'reviewer',
      'tester',
      'publisher',
      'pr-reviewer',
    ]);
    expect(slotRow('analyst')).toHaveAttribute('data-state', 'done');
    expect(within(slotRow('analyst')).queryByTestId('current-slot-detail')).toBeNull();
    const current = slotRow('implementer');
    expect(current).toHaveAttribute('data-current', 'true');
    expect(current).toHaveTextContent('Attempt 2');
    expect(within(current).getByTestId('returned-from')).toHaveTextContent('back from reviewer');
    expect(within(current).getByTestId('current-slot-detail')).toBeInTheDocument();
    expect(within(current).getByTestId('live-row')).toBeInTheDocument();
    expect(within(slotRow('reviewer')).getByTestId('loop-round')).toHaveTextContent('Loop 1 of 3');
    expect(slotRow('reviewer')).toHaveClass('opacity-50');
    expect(slotRow('analyst')).not.toHaveClass('opacity-50');
    expect(within(slotRow('pr-reviewer')).getByTestId('exit-point')).toBeInTheDocument();
    expect(within(slotRow('reviewer')).getByRole('link')).toHaveAttribute(
      'href',
      '/missions/m-running?panel=slot&slot=reviewer',
    );
    // Nothing is typed on the Mission screen itself.
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('follows an event without a reload', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    const emit = emitter(home, 'm-running', 11);
    emit({ type: 'slot.done', slot: 'implementer', output: 'ok' });
    emit({ type: 'slot.started', slot: 'reviewer', attempt: 2 });
    await waitFor(() => expect(slotRow('reviewer')).toHaveAttribute('data-current', 'true'));
    expect(slotRow('implementer')).toHaveAttribute('data-state', 'done');
    expect(screen.getByTestId('mission-position')).toHaveTextContent('Slot 3 of 6');
  });

  it('shows the right card for each state', async () => {
    const home = useFakeHome();
    home.seedMissions(
      waitingDetail(),
      attentionDetail(),
      stoppedDetail(),
      interruptedDetail(),
      completedDetail(),
    );
    const { router } = renderRemote('/missions/m-waiting', home.live);
    await missionScreen();
    let card = screen.getByTestId('signal-card');
    expect(card).toHaveTextContent('analyst waits for your answer');
    expect(card).toHaveAttribute('href', '/missions/m-waiting?panel=slot&slot=analyst');
    expect(within(slotRow('analyst')).getByLabelText('Waiting for you')).toBeInTheDocument();

    visit(router, '/missions/m-attention');
    await waitFor(() =>
      expect(screen.getByTestId('signal-card')).toHaveTextContent(
        'Needs attention: Loop limit reached on reviewer',
      ),
    );
    expect(screen.getByTestId('signal-card')).toHaveAttribute(
      'href',
      '/missions/m-attention?panel=slot&slot=reviewer',
    );

    visit(router, '/missions/m-stopped');
    await waitFor(() => expect(screen.getByTestId('signal-card')).toHaveTextContent('Stopped'));
    card = screen.getByTestId('signal-card');
    expect(card).not.toHaveTextContent('interrupted');
    expect(within(card).queryByRole('button', { name: /Resume/ })).toBeNull();

    visit(router, '/missions/m-interrupted');
    await waitFor(() =>
      expect(screen.getByTestId('signal-card')).toHaveTextContent(
        'Stopped: interrupted by a restart of the Base',
      ),
    );
    const user = userEvent.setup();
    await user.click(
      within(screen.getByTestId('signal-card')).getByRole('button', { name: /Resume/ }),
    );
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-interrupted/resume')).toHaveLength(1),
    );
    await waitFor(() => expect(screen.queryByTestId('signal-card')).toBeNull());

    visit(router, '/missions/m-completed');
    await waitFor(() => expect(screen.getByTestId('signal-card')).toHaveTextContent('Completed'));
    card = screen.getByTestId('signal-card');
    expect(within(card).getByTestId('pr-link')).toHaveAttribute(
      'href',
      'https://github.com/me/my-app/pull/42',
    );
    expect(within(card).getByRole('link', { name: /Final report/ })).toHaveAttribute(
      'href',
      '/missions/m-completed?panel=mission',
    );
  });

  it('says when a Mission waiting for usage goes on', async () => {
    const home = useFakeHome();
    const detail = runningDetail();
    detail.summary = { ...detail.summary, state: 'waiting_for_usage' };
    home.seedMissions(detail);
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    expect(screen.getByTestId('signal-card')).toHaveTextContent(
      'Waiting for usage: the Mission goes on when the limit resets',
    );
  });

  it('asks before it stops, sends the Stop and shows the reason of a refusal', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    const user = userEvent.setup();
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    const stop = async () => {
      await user.click(screen.getByRole('button', { name: 'Mission actions' }));
      await user.click(await screen.findByRole('button', { name: /Stop/ }));
      const dialog = await screen.findByRole('alertdialog');
      await user.click(within(dialog).getByRole('button', { name: 'Stop Mission' }));
    };

    home.refuseNextAction = { reason: 'not_running', message: 'The Mission already ended' };
    await stop();
    expect(
      await screen.findByText('Could not stop: The Mission already ended'),
    ).toBeInTheDocument();

    await stop();
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/stop')).toHaveLength(2),
    );
    await waitFor(() => expect(screen.getByTestId('signal-card')).toHaveTextContent('Stopped'));
  });

  it('dismisses a finished Mission and goes to the list', async () => {
    const home = useFakeHome();
    home.seedMissions(completedDetail(), runningDetail());
    const user = userEvent.setup();
    const { router } = renderRemote('/missions/m-completed', home.live);
    await missionScreen();
    await user.click(screen.getByRole('button', { name: 'Mission actions' }));
    expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
    await user.click(await screen.findByRole('button', { name: /Dismiss/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(home.requestsTo('DELETE', '/api/missions/m-completed')).toHaveLength(1);
    expect(await screen.findByTestId('missions-screen')).toBeInTheDocument();
  });

  it('says a Mission is gone', async () => {
    const home = useFakeHome();
    renderRemote('/missions/nope', home.live);
    expect(await screen.findByText('This Mission is gone')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Missions' })).toHaveAttribute('href', '/');
  });
});

describe('Remote: the panels', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('on a phone shows the list, then the panel of a tapped Slot alone, and "back" returns', async () => {
    stubScreen('phone');
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    const user = userEvent.setup();
    const { router } = renderRemote('/missions/m-running', home.live);
    await missionScreen();
    expect(screen.queryByTestId('transcript-scroll')).toBeNull();
    expect(screen.queryByTestId('mission-panel')).toBeNull();

    await user.click(within(slotRow('implementer')).getAllByRole('link')[0]!);
    const panel = await screen.findByTestId('mission-panel');
    expect(within(panel).getByTestId('panel-title')).toHaveTextContent('implementer');
    expect(within(panel).getByText('Addressing the review feedback.')).toBeInTheDocument();
    expect(screen.queryByTestId('assembly-list')).toBeNull();

    await user.click(within(panel).getByRole('button', { name: /Back/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(await screen.findByTestId('assembly-list')).toBeInTheDocument();
    expect(screen.queryByTestId('mission-panel')).toBeNull();
  });

  it('on a phone never opens a panel by itself', async () => {
    stubScreen('phone');
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    const emit = emitter(home, 'm-running', 11);
    emit({
      type: 'question.asked',
      slot: 'implementer',
      questionId: 'q-9',
      questions: [
        { question: 'Go on?', header: 'Go', options: [{ label: 'Yes' }], multiSelect: false },
      ],
    });
    emit({ type: 'mission.state', state: 'waiting_for_owner', slot: 'implementer' });
    expect(await screen.findByTestId('signal-card')).toHaveTextContent(
      'implementer waits for your answer',
    );
    expect(screen.queryByTestId('mission-panel')).toBeNull();
  });

  it('on a wide screen follows the current Slot until the Commander picks another', async () => {
    stubScreen('wide');
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    const user = userEvent.setup();
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    expect(screen.getByTestId('assembly-list')).toBeInTheDocument();
    const panel = () => screen.getByTestId('mission-panel');
    expect(panel()).toHaveAttribute('data-panel', 'slot');
    expect(within(panel()).getByTestId('slot-panel')).toHaveAttribute('data-slot', 'implementer');
    expect(within(panel()).queryByRole('button', { name: /Back/ })).toBeNull();

    const emit = emitter(home, 'm-running', 11);
    emit({ type: 'slot.done', slot: 'implementer', output: 'ok' });
    emit({ type: 'slot.started', slot: 'reviewer', attempt: 2 });
    await waitFor(() =>
      expect(within(panel()).getByTestId('slot-panel')).toHaveAttribute('data-slot', 'reviewer'),
    );

    await user.click(within(slotRow('analyst')).getAllByRole('link')[0]!);
    await waitFor(() =>
      expect(within(panel()).getByTestId('slot-panel')).toHaveAttribute('data-slot', 'analyst'),
    );
    emit({ type: 'slot.done', slot: 'reviewer', output: 'ok' });
    emit({ type: 'slot.started', slot: 'tester', attempt: 1 });
    await waitFor(() => expect(slotRow('tester')).toHaveAttribute('data-current', 'true'));
    expect(within(panel()).getByTestId('slot-panel')).toHaveAttribute('data-slot', 'analyst');
  });

  it('shows the Core with its two tabs and says a transcript was lost in a restart', async () => {
    stubScreen('wide');
    const home = useFakeHome();
    home.seedMissions(interruptedDetail());
    const user = userEvent.setup();
    const { router } = renderRemote('/missions/m-interrupted', home.live);
    await missionScreen();
    expect(screen.getByTestId('core-panel')).toBeInTheDocument();
    expect(screen.getByTestId('mission-level-view')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Transcript' }));
    expect(await screen.findByText('This Slot has not run yet.')).toBeInTheDocument();

    visit(router, '/missions/m-interrupted?panel=slot&slot=implementer');
    expect(await screen.findByTestId('transcript-lost')).toBeInTheDocument();
  });

  it('runs Stop and Run again of a Side Slot from its panel', async () => {
    stubScreen('phone');
    const home = useFakeHome();
    home.seedMissions(withSideSlot('running'));
    const user = userEvent.setup();
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    const row = within(slotRow('implementer')).getByTestId('side-slot-row');
    expect(row).toHaveTextContent('docs');
    expect(row).toHaveTextContent('running');
    await user.click(row);
    const view = await screen.findByTestId('side-slot-view');
    await user.click(within(view).getByRole('button', { name: 'Stop' }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/side-slots/docs/stop')).toHaveLength(
        1,
      ),
    );

    home.missions.get('m-running')!.sideSlots[0]!.status = 'failed';
    emitter(
      home,
      'm-running',
      11,
    )({
      type: 'side_slot.ended',
      slot: 'docs',
      parent: 'implementer',
      attempt: 1,
      status: 'failed',
    });
    await user.click(await within(view).findByRole('button', { name: /Run again/ }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/side-slots/docs/run')).toHaveLength(
        1,
      ),
    );
  });
});

describe('Remote: answering and Retry', () => {
  beforeEach(() => stubScreen('phone'));
  afterEach(() => vi.unstubAllGlobals());

  it('asks two questions one at a time and sends both answers in one request', async () => {
    const home = useFakeHome();
    home.seedMissions(twoQuestions());
    const user = userEvent.setup();
    renderRemote('/missions/m-waiting', home.live);
    await missionScreen();
    await user.click(screen.getByTestId('signal-card'));
    const form = await screen.findByTestId('answer-form');
    expect(form).toHaveTextContent('Which database?');
    expect(within(form).getByTestId('question-count')).toHaveTextContent('Question 1 of 2');
    expect(within(form).queryByText('Which framework?')).toBeNull();
    const send = () => within(form).getByRole('button', { name: /Send/ });
    expect(send()).toBeDisabled();

    await user.click(within(form).getByRole('radio', { name: /SQLite/ }));
    expect(send()).toBeDisabled();
    await user.click(within(form).getByRole('button', { name: /Next/ }));
    expect(form).toHaveTextContent('Which framework?');
    expect(within(form).getByText('Fast and small')).toBeInTheDocument();
    await user.click(within(form).getByRole('radio', { name: /Express/ }));
    // An own answer wins over the option chosen.
    await user.type(within(form).getByLabelText('Own answer'), 'Hono');
    expect(send()).toBeEnabled();
    await user.click(within(form).getByRole('button', { name: /Back/ }));
    expect(within(form).getByRole('radio', { name: /SQLite/ })).toBeChecked();
    await user.click(send());
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-waiting/answer')).toHaveLength(1),
    );
    expect(home.requestsTo('POST', '/api/missions/m-waiting/answer')[0]!.body).toEqual({
      questionId: 'q-1',
      answers: { 'Which database?': 'SQLite', 'Which framework?': 'Hono' },
    });
    await waitFor(() => expect(screen.queryByTestId('answer-form')).toBeNull());
  });

  it("leads from the card to a Side Slot's question and answers it while the Mission runs", async () => {
    const home = useFakeHome();
    home.seedMissions(sideQuestionDetail());
    const user = userEvent.setup();
    renderRemote('/missions/m-running', home.live);
    await missionScreen();
    expect(screen.getByTestId('mission-header')).toHaveTextContent(
      'Running · a Side Slot waits for you',
    );
    const card = screen.getByTestId('signal-card');
    expect(card).toHaveTextContent('Side Slot docs waits for your answer');
    await user.click(card);
    const panel = await screen.findByTestId('mission-panel');
    expect(panel).toHaveAttribute('data-panel', 'sideSlot');
    const form = within(panel).getByTestId('answer-form');
    expect(form).toHaveTextContent('Write the proposed additions to the notes?');
    await user.click(within(form).getByRole('radio', { name: /Skip/ }));
    await user.click(within(form).getByRole('button', { name: /Send/ }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-running/answer')).toHaveLength(1),
    );
    expect(home.requestsTo('POST', '/api/missions/m-running/answer')[0]!.body).toEqual({
      questionId: 'sq-1',
      answers: { 'Write the proposed additions to the notes?': 'Skip' },
    });
    await waitFor(() => expect(screen.queryByTestId('answer-form')).toBeNull());
  });

  it('shows the reason of an answer refused because it was answered elsewhere', async () => {
    const home = useFakeHome();
    home.seedMissions(waitingDetail());
    const user = userEvent.setup();
    renderRemote('/missions/m-waiting?panel=slot&slot=analyst', home.live);
    const form = await screen.findByTestId('answer-form');
    home.refuseNextAction = {
      reason: 'no_such_question',
      message: 'The question was already answered',
    };
    await user.click(within(form).getByRole('radio', { name: /Postgres/ }));
    await user.click(within(form).getByRole('button', { name: /Send/ }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'The question was already answered',
    );
  });

  it('ends the panel of the Slot concerned with the cause and sends Retry with and without a note', async () => {
    const home = useFakeHome();
    home.seedMissions(attentionDetail(), attentionDetail('m-second'));
    const user = userEvent.setup();
    const { router } = renderRemote('/missions/m-attention?panel=slot&slot=reviewer', home.live);
    const summary = await screen.findByTestId('attention-summary');
    expect(summary).toHaveTextContent('Loop limit reached');
    expect(summary).toHaveTextContent('The reviewer keeps finding the same blocking issue');
    expect(within(summary).getAllByTestId('failed-check')).toHaveLength(2);
    const form = screen.getByTestId('retry-form');
    await user.type(within(form).getByLabelText(/Note to the agent/), 'Focus on the validation.');
    await user.click(within(form).getByRole('button', { name: /Retry/ }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-attention/retry')).toHaveLength(1),
    );
    expect(home.requestsTo('POST', '/api/missions/m-attention/retry')[0]!.body).toEqual({
      note: 'Focus on the validation.',
    });
    await waitFor(() => expect(screen.queryByTestId('retry-form')).toBeNull());

    visit(router, '/missions/m-second?panel=slot&slot=reviewer');
    const second = await screen.findByTestId('retry-form');
    await user.click(within(second).getByRole('button', { name: /Retry/ }));
    await waitFor(() =>
      expect(home.requestsTo('POST', '/api/missions/m-second/retry')).toHaveLength(1),
    );
    expect(home.requestsTo('POST', '/api/missions/m-second/retry')[0]!.body).toEqual({ note: '' });
  });

  it('offers neither form in the panel of another Slot or in another state', async () => {
    const home = useFakeHome();
    home.seedMissions(waitingDetail(), attentionDetail(), runningDetail());
    const { router } = renderRemote('/missions/m-waiting?panel=slot&slot=implementer', home.live);
    await screen.findByTestId('slot-panel');
    expect(screen.queryByTestId('answer-form')).toBeNull();

    visit(router, '/missions/m-attention?panel=slot&slot=implementer');
    await waitFor(() =>
      expect(screen.getByTestId('slot-panel')).toHaveAttribute('data-slot', 'implementer'),
    );
    expect(screen.queryByTestId('retry-form')).toBeNull();

    visit(router, '/missions/m-running?panel=slot&slot=analyst');
    await waitFor(() =>
      expect(screen.getByTestId('slot-panel')).toHaveAttribute('data-slot', 'analyst'),
    );
    expect(screen.queryByTestId('answer-form')).toBeNull();
    expect(screen.queryByTestId('retry-form')).toBeNull();
    expect(screen.queryByTestId('panel-actions')).toBeNull();
  });
});
