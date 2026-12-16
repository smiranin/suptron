import { describe, expect, it } from 'vitest';
import {
  initMissionPage,
  type MissionPageState,
  type ReadyMissionState,
} from '../../src/features/missions/model';
import { signalOf } from '../../src/remote/mission/signal';
import {
  attentionDetail,
  completedDetail,
  completedNoneDetail,
  interruptedDetail,
  runningDetail,
  sideQuestionDetail,
  stoppedDetail,
  waitingDetail,
} from '../fixtures/missions';

function ready(state: MissionPageState): ReadyMissionState {
  if (state.status !== 'ready') throw new Error(`expected ready, got ${state.status}`);
  return state;
}

describe('the signal of a Mission', () => {
  it('is nothing while the Mission simply runs', () => {
    expect(signalOf(ready(initMissionPage(runningDetail())))).toBeNull();
  });

  it('names the Slot of a Human Checkpoint and of Needs Attention', () => {
    expect(signalOf(ready(initMissionPage(waitingDetail())))).toEqual({
      kind: 'question',
      slot: 'analyst',
    });
    expect(signalOf(ready(initMissionPage(attentionDetail())))).toEqual({
      kind: 'attention',
      slot: 'reviewer',
      cause: 'loop_limit',
    });
  });

  it('names a Side Slot that asks when the Mission has nothing stronger to tell', () => {
    expect(signalOf(ready(initMissionPage(sideQuestionDetail())))).toEqual({
      kind: 'sideQuestion',
      sideSlot: 'docs',
    });
    const usage = sideQuestionDetail();
    usage.summary.state = 'waiting_for_usage';
    expect(signalOf(ready(initMissionPage(usage)))).toEqual({
      kind: 'sideQuestion',
      sideSlot: 'docs',
    });
    const attention = attentionDetail();
    attention.sideQuestions = sideQuestionDetail().sideQuestions;
    expect(signalOf(ready(initMissionPage(attention)))?.kind).toBe('attention');
  });

  it('tells a Stopped Mission by its reason and whether it can be resumed', () => {
    expect(signalOf(ready(initMissionPage(stoppedDetail())))).toEqual({
      kind: 'stopped',
      interrupted: false,
      resumable: false,
      slot: 'implementer',
    });
    expect(signalOf(ready(initMissionPage(interruptedDetail())))).toEqual({
      kind: 'stopped',
      interrupted: true,
      resumable: true,
      slot: null,
    });
  });

  it('says when a Mission waiting for usage goes on', () => {
    const detail = runningDetail();
    detail.summary = {
      ...detail.summary,
      state: 'waiting_for_usage',
      usageResetsAt: '2026-10-23T15:00:00.000Z',
    };
    expect(signalOf(ready(initMissionPage(detail)))).toEqual({
      kind: 'usage',
      resetsAt: '2026-10-23T15:00:00.000Z',
      slot: 'implementer',
    });
  });

  it('gives the result of a Completed Mission, with its Pull Request where there is one', () => {
    expect(signalOf(ready(initMissionPage(completedDetail())))).toEqual({
      kind: 'completed',
      pr: { number: 42, url: 'https://github.com/me/my-app/pull/42' },
    });
    expect(signalOf(ready(initMissionPage(completedNoneDetail())))).toEqual({
      kind: 'completed',
      pr: null,
    });
  });
});
