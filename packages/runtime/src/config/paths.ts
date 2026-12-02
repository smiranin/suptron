import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const HANGAR_DIR = 'hangar';
export const PROJECTS_DIR = 'projects';
export const ASSEMBLIES_DIR = 'assemblies';
export const PROFILE_FILE = 'profile.yaml';
export const MISSIONS_DIR = 'missions';
export const LEDGER_FILE = 'active.json';
/** What every Engine session has cost so far, kept next to the ledger. */
export const SESSION_COSTS_FILE = 'session-costs.json';
/** A Task given as text is stored under this name in the Mission folder. */
export const MISSION_TASK_FILE = 'task.md';

/** The sign of the user's home folder at the start of a path, as a shell writes it. */
const HOME_SIGN = '~';

/**
 * Makes a path typed by the Commander absolute: `~` and a leading `~/` stand for the user's home
 * folder, as in a shell, and a relative path resolves against the working folder of the server.
 * `~name/` is left as it is, since another user's home is not looked up.
 */
export function absoluteUserPath(path: string, userHome: string = homedir()): string {
  if (path === HOME_SIGN) return userHome;
  if (path.startsWith(`${HOME_SIGN}/`)) return join(userHome, path.slice(HOME_SIGN.length + 1));
  return resolve(path);
}

export function defaultConfigHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.SUPTRON_HOME && env.SUPTRON_HOME.trim() !== ''
    ? env.SUPTRON_HOME
    : join(homedir(), '.suptron');
}

export function unitRelPath(name: string): string {
  return join(HANGAR_DIR, `${name}.md`);
}

export function projectRelDir(project: string): string {
  return join(PROJECTS_DIR, project);
}

export function profileRelPath(project: string): string {
  return join(PROJECTS_DIR, project, PROFILE_FILE);
}

export function assemblyRelPath(project: string, assembly: string): string {
  return join(PROJECTS_DIR, project, ASSEMBLIES_DIR, `${assembly}.yaml`);
}

export function ledgerRelPath(): string {
  return join(MISSIONS_DIR, LEDGER_FILE);
}

export function sessionCostsRelPath(): string {
  return join(MISSIONS_DIR, SESSION_COSTS_FILE);
}

/** The folder of one Mission; it holds the Task document when the Task was given as text. */
export function missionRelDir(id: string): string {
  return join(MISSIONS_DIR, id);
}

export function missionTaskRelPath(id: string): string {
  return join(missionRelDir(id), MISSION_TASK_FILE);
}
