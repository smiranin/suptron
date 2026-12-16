import type { ResolvedSlot } from '../config/snapshot.js';
import { withHandover } from '../domain/handover.js';
import type { AgentSpec } from '../engine/index.js';
import { buildGuard, type Workspace } from '../workspace/workspace.js';
import { subAgentSpecs } from './pilot-events.js';
import type { MissionMeta } from './runner.js';
import { missionFolder } from './task.js';

/** What a Pilot is built from: the placement it works for, where and how. */
export interface PilotSpecInput {
  slot: Pick<ResolvedSlot, 'name' | 'model' | 'rules' | 'instructions' | 'subPilots'>;
  meta: MissionMeta;
  workspace: Workspace;
  allowQuestions: boolean;
  resumeSessionId?: string;
}

/**
 * The Engine spec of a Pilot of a Slot or a Side Slot: its Rules and Instructions with the
 * Handover, its Sub-pilots, the folders it may read and the guard of the Laws. Every Pilot of a
 * Mission is built here, so that each turn is held by the same means.
 */
export function pilotSpec({
  slot,
  meta,
  workspace,
  allowQuestions,
  resumeSessionId,
}: PilotSpecInput): AgentSpec {
  const missionDir = missionFolder(meta.configHome, meta.id);
  return {
    role: 'pilot',
    label: slot.name,
    model: slot.model,
    systemPrompt: { rules: slot.rules, instructions: withHandover(slot.instructions) },
    cwd: workspace.cwd,
    additionalDirectories: [meta.taskPath, missionDir],
    allowQuestions,
    ...(slot.subPilots.length > 0 && { subAgents: subAgentSpecs(slot.subPilots) }),
    ...(resumeSessionId !== undefined && { resumeSessionId }),
    guard: buildGuard(workspace, {
      taskPath: meta.taskPath,
      taskDocuments: meta.taskDocuments,
      configHome: meta.configHome,
      missionFolder: missionDir,
      outerFolders: meta.outerFolders ?? [],
    }),
  };
}
