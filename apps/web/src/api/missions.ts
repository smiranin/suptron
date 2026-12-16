import type {
  AccountUsage,
  MissionDetail,
  MissionSummary,
  MissionTask,
} from '@suptron/runtime/browser';
import { HttpError, NotFoundError, request } from './client';
import type { StartOptions } from './types';

export type StartIssueField =
  | 'taskPath'
  | 'taskText'
  | 'title'
  | 'checkoutPath'
  | 'workspace'
  | 'assembly'
  | 'workItemId'
  | 'outerFolders';

export class MissionValidationError extends Error {
  constructor(readonly issues: { field: StartIssueField; message: string }[]) {
    super(issues.map((i) => i.message).join('; '));
    this.name = 'MissionValidationError';
  }
}

/** The Checkout or the folder is in use by another Mission (`409 workspace_busy`). */
export class WorkspaceBusyError extends Error {
  constructor(readonly missionId: string) {
    super('The Workspace is busy with another Mission');
    this.name = 'WorkspaceBusyError';
  }
}

export interface StartMissionRequest {
  project: string;
  assembly: string;
  task: MissionTask;
  /** Absent: the server names the Mission after the Project and the date. */
  title?: string;
  workItemId?: string;
  /** Only for a repository Project. */
  checkoutPath?: string;
  /** Absent: every Slot asks the Commander as its Assembly says. */
  mayAskCommander?: Record<string, boolean>;
}

/** The server refused an action on a Mission (`409`); `message` is the server's reason. */
export class MissionRefusedError extends Error {
  constructor(
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = 'MissionRefusedError';
  }
}

/**
 * Runs an action on a Mission and turns a `409` into the error that says why: `workspace_busy`
 * becomes WorkspaceBusyError, any other reason a MissionRefusedError with the server's message,
 * or `fallback` when the body carries none.
 */
async function refusable<T>(action: () => Promise<T>, fallback: string): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      const body = error.body as { reason?: string; message?: string; missionId?: string };
      if (body?.reason === 'workspace_busy') throw new WorkspaceBusyError(body.missionId ?? '');
      throw new MissionRefusedError(body?.reason ?? '', body?.message ?? fallback);
    }
    throw error;
  }
}

/** The address of a Mission, or of one of its actions. */
function missionPath(id: string, ...rest: string[]): string {
  return ['/api/missions', ...[id, ...rest].map(encodeURIComponent)].join('/');
}

/** A Side Slot action; a refusal carries the server's reason. */
function sideSlotAction(id: string, name: string, action: 'stop' | 'run'): Promise<void> {
  return refusable(
    () => request<void>(missionPath(id, 'side-slots', name, action), { method: 'POST' }),
    `The Side Slot cannot ${action}`,
  );
}

export const missionsApi = {
  list: () => request<MissionSummary[]>('/api/missions'),
  get: (id: string) => request<MissionDetail>(missionPath(id)),
  /** The state of the account's Usage Windows, read now; an account that cannot be read says why. */
  accountUsage: () => request<AccountUsage>('/api/account-usage'),
  /** The Projects and Assemblies a Mission can be started from: names and kinds only. */
  startOptions: () => request<StartOptions>('/api/start-options'),
  async start(body: StartMissionRequest): Promise<MissionSummary> {
    try {
      return await request<MissionSummary>('/api/missions', { method: 'POST', body });
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        const payload = error.body as { missionId?: string } | undefined;
        throw new WorkspaceBusyError(payload?.missionId ?? '');
      }
      if (error && typeof error === 'object' && 'issues' in error) {
        const issues = (error as { issues: { field: StartIssueField; message: string }[] }).issues;
        throw new MissionValidationError(issues);
      }
      throw error;
    }
  },
  /** Refused with a message when the Workspace is busy or gone, or the Mission holds nothing to go on from. */
  resume: (id: string) =>
    refusable(
      () => request<MissionSummary>(missionPath(id, 'resume'), { method: 'POST' }),
      'The Mission cannot be resumed',
    ),
  stop: (id: string) =>
    refusable(
      () => request<void>(missionPath(id, 'stop'), { method: 'POST' }),
      'The Mission cannot be stopped',
    ),
  /** Stops one running Side Slot; a refusal carries the server's message. */
  stopSideSlot: (id: string, name: string) => sideSlotAction(id, name, 'stop'),
  /** Runs a failed, interrupted or skipped Side Slot once more; refused while the Workspace is busy. */
  runSideSlot: (id: string, name: string) => sideSlotAction(id, name, 'run'),
  /**
   * Switches a Side Slot on or off for its next turn in this Mission; refused while it runs and
   * for a Mission that has no Runner to hold the switch.
   */
  switchSideSlot: (id: string, name: string, on: boolean) =>
    refusable(
      () =>
        request<void>(missionPath(id, 'side-slots', name, 'switch'), {
          method: 'PUT',
          body: { on },
        }),
      'The Side Slot cannot be switched',
    ),
  retry: (id: string, note: string) =>
    refusable(
      () => request<void>(missionPath(id, 'retry'), { method: 'POST', body: { note } }),
      'The Mission cannot be retried',
    ),
  answer: (id: string, questionId: string, answers: Record<string, string>) =>
    refusable(
      () =>
        request<void>(missionPath(id, 'answer'), {
          method: 'POST',
          body: { questionId, answers },
        }),
      'The question cannot be answered',
    ),
  dismiss: (id: string) =>
    refusable(
      () => request<void>(missionPath(id), { method: 'DELETE' }),
      'The Mission cannot be dismissed',
    ),
};

export { NotFoundError };
