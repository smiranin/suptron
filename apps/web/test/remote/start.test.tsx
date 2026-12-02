import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFakeHome } from '../fake-server';
import { runningDetail } from '../fixtures/missions';
import { renderRemote, stubScreen } from './render-remote';

describe('Remote: Start screen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists only the Assemblies that can be launched and no Checkout where there is no repository', async () => {
    const home = useFakeHome();
    const user = userEvent.setup();
    renderRemote('/start', home.live);
    const project = await screen.findByLabelText('Project');
    expect(
      within(project)
        .getAllByRole('option')
        .map((o) => o.getAttribute('value')),
    ).toEqual(['', 'my-app', 'notes', 'research']);

    await user.selectOptions(project, 'my-app');
    const assembly = screen.getByLabelText('Assembly');
    expect(
      within(assembly)
        .getAllByRole('option')
        .map((o) => o.getAttribute('value')),
    ).toEqual(['', 'feature']);
    expect(await screen.findByLabelText('Checkout')).toBeInTheDocument();

    await user.selectOptions(project, 'notes');
    expect(screen.queryByLabelText('Checkout')).toBeNull();
    await user.selectOptions(project, 'research');
    expect(screen.queryByLabelText('Checkout')).toBeNull();
  });

  it('names a busy Checkout by its Mission and does not let it be picked', async () => {
    const home = useFakeHome();
    home.seedMissions(runningDetail());
    const user = userEvent.setup();
    renderRemote('/start', home.live);
    await user.selectOptions(await screen.findByLabelText('Project'), 'my-app');
    const checkout = await screen.findByLabelText('Checkout');
    const busy = await within(checkout).findByRole('option', { name: /\/repos\/my-app \(main\)/ });
    expect(busy).toBeDisabled();
    expect(busy).toHaveTextContent('busy: feature · my-task');
    expect(within(checkout).getByRole('option', { name: /my-app-wt/ })).toBeEnabled();
  });

  it('brings a missing path back at the Task field', async () => {
    const home = useFakeHome();
    const user = userEvent.setup();
    renderRemote('/start', home.live);
    await user.selectOptions(await screen.findByLabelText('Project'), 'notes');
    await user.selectOptions(screen.getByLabelText('Assembly'), 'brief');
    await user.click(screen.getByRole('tab', { name: 'Path on the Base' }));
    await user.type(screen.getByLabelText('Task location'), '/tasks/nowhere');
    await user.click(screen.getByRole('button', { name: /Start/ }));
    await waitFor(() => expect(home.requestsTo('POST', '/api/missions')).toHaveLength(1));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The Task location does not exist: /tasks/nowhere',
    );
    expect(screen.getByLabelText('Task location')).toHaveAttribute('aria-invalid', 'true');
  });

  it('refuses a start it can tell is incomplete without asking the server', async () => {
    const home = useFakeHome();
    const user = userEvent.setup();
    renderRemote('/start', home.live);
    await user.click(await screen.findByRole('button', { name: /Start/ }));
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([
      'Pick a Project',
      'The Task text is empty',
    ]);
    await user.selectOptions(screen.getByLabelText('Project'), 'my-app');
    await user.selectOptions(screen.getByLabelText('Assembly'), 'feature');
    await user.type(screen.getByLabelText('Task text'), 'Build it.');
    await user.click(screen.getByRole('button', { name: /Start/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Pick a Checkout');
    expect(home.requestsTo('POST', '/api/missions')).toHaveLength(0);
  });

  it('starts without a title or the switches, opens the new Mission and stores nothing', async () => {
    stubScreen('phone');
    const home = useFakeHome();
    const user = userEvent.setup();
    // The test setup keeps a key of the full view; the Remote must add none.
    const storedBefore = { ...window.localStorage };
    const { router } = renderRemote('/start', home.live);
    await user.selectOptions(await screen.findByLabelText('Project'), 'my-app');
    await user.selectOptions(screen.getByLabelText('Assembly'), 'feature');
    await user.type(screen.getByLabelText('Task text'), 'Build the login form.');
    const checkout = await screen.findByLabelText('Checkout');
    await within(checkout).findByRole('option', { name: /my-app-wt/ });
    await user.selectOptions(checkout, '/repos/my-app-wt');
    await user.type(screen.getByLabelText('Work Item ID (optional)'), 'AB-1');
    await user.click(screen.getByRole('button', { name: /Start/ }));

    await waitFor(() => expect(home.requestsTo('POST', '/api/missions')).toHaveLength(1));
    expect(home.requestsTo('POST', '/api/missions')[0]!.body).toEqual({
      project: 'my-app',
      assembly: 'feature',
      task: { kind: 'text', text: 'Build the login form.' },
      workItemId: 'AB-1',
      checkoutPath: '/repos/my-app-wt',
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/missions/m1'));
    expect(await screen.findByTestId('mission-screen')).toBeInTheDocument();
    expect({ ...window.localStorage }).toEqual(storedBefore);
    expect(window.sessionStorage.length).toBe(0);
  });
});
