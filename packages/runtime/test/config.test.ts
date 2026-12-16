import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfigWriter,
  DEFAULTS,
  absoluteUserPath,
  assemblyFileSchema,
  buildSnapshot,
  chosenShips,
  defaultMemoryMode,
  findUnitUsage,
  loadConfig,
  parseUnitMarkdown,
  profileFileSchema,
  readStoredSnapshot,
  referencesToSlot,
  resolveCore,
  resolveSlot,
  serializeAssembly,
  serializeProfile,
  serializeUnit,
  uniqueSlotName,
  validateAssembly,
  type AssemblyFile,
  type SlotFile,
  type UnitFile,
} from '../src/index.js';
import {
  briefAssembly,
  briefUnits,
  folderProfile,
  noneProfile,
  primaryAssembly,
  primaryProfile,
  primaryUnits,
  writePrimaryHome,
} from '../src/testing/index.js';
import { capabilitiesOf, missingCapabilities, type Capability } from '../src/workspace/kinds.js';

const units = primaryUnits();
const ALL: ReadonlySet<Capability> = new Set<Capability>(['files', 'git', 'host']);
const NONE: ReadonlySet<Capability> = new Set();
const NO_HOST: ReadonlySet<Capability> = new Set<Capability>(['files', 'git']);

function assembly(overrides: Partial<AssemblyFile> = {}): AssemblyFile {
  return { ...primaryAssembly(), ...overrides };
}

describe('absoluteUserPath', () => {
  const home = '/Users/commander';

  it('reads a leading ~/ and a lone ~ as the home folder', () => {
    expect(absoluteUserPath('~/Docs/plan.md', home)).toBe('/Users/commander/Docs/plan.md');
    expect(absoluteUserPath('~', home)).toBe(home);
  });

  it('keeps an absolute path and resolves a relative one against the working folder', () => {
    expect(absoluteUserPath('/srv/task.md', home)).toBe('/srv/task.md');
    expect(absoluteUserPath('task.md', home)).toBe(resolve('task.md'));
  });

  it('leaves the home of another user and a ~ inside the path alone', () => {
    expect(absoluteUserPath('~someone/plan.md', home)).toBe(resolve('~someone/plan.md'));
    expect(absoluteUserPath('/srv/~/plan.md', home)).toBe('/srv/~/plan.md');
  });
});

describe('validateAssembly', () => {
  it('accepts the primary scenario', () => {
    const result = validateAssembly(primaryAssembly(), units, ALL);
    expect(result.errors).toEqual([]);
  });

  it.each([
    ['unknown_unit', { slots: [{ name: 'a', unit: 'nope' }] }],
    [
      'duplicate_slot_name',
      {
        slots: [
          { name: 'a', unit: 'analyst' },
          { name: 'a', unit: 'tester' },
        ],
      },
    ],
    ['no_slots', { slots: [] }],
    [
      'loop_target_not_earlier',
      { slots: [{ name: 'a', unit: 'analyst', loop: { target: 'a', limit: 3 } }] },
    ],
    [
      'loop_target_not_earlier',
      {
        slots: [
          { name: 'a', unit: 'analyst', loop: { target: 'b', limit: 3 } },
          { name: 'b', unit: 'tester' },
        ],
      },
    ],
    [
      'loop_target_missing',
      { slots: [{ name: 'a', unit: 'analyst', loop: { target: 'zz', limit: 3 } }] },
    ],
    [
      'context_reference_not_earlier',
      {
        slots: [
          { name: 'a', unit: 'analyst', context: { slotOutputs: ['b'] } },
          { name: 'b', unit: 'tester' },
        ],
      },
    ],
    [
      'context_reference_missing',
      { slots: [{ name: 'a', unit: 'analyst', context: { slotOutputs: ['zz'] } }] },
    ],
    [
      'exit_condition_required',
      {
        slots: [
          { name: 'a', unit: 'analyst', exitPoint: true },
          { name: 'b', unit: 'tester' },
        ],
      },
    ],
    ['last_slot_not_exit_point', { slots: [{ name: 'a', unit: 'analyst', exitPoint: false }] }],
  ] as [string, Partial<AssemblyFile>][])('reports %s', (code, overrides) => {
    const result = validateAssembly(assembly(overrides), units, ALL);
    expect(result.errors.map((e) => e.code)).toContain(code);
  });

  it('warns about an unread Slot Output', () => {
    const result = validateAssembly(primaryAssembly(), units, ALL);
    expect(result.warnings.map((w) => w.slotName)).toEqual(['implementer', 'publisher']);
  });

  it('rejects host Checks and Git conventions the Workspace does not provide', () => {
    const none = validateAssembly(primaryAssembly(), units, NONE);
    const codes = none.errors.map((e) => [e.code, e.slotName, e.path]);
    expect(codes).toContainEqual(['check_unavailable', 'publisher', 'doneCondition[0]']);
    expect(codes).toContainEqual(['check_unavailable', 'pr-reviewer', 'doneCondition[0]']);
    expect(codes).toContainEqual(['check_unavailable', 'pr-reviewer', 'doneCondition[1]']);
    expect(codes).toContainEqual([
      'context_source_unavailable',
      'implementer',
      'context.gitConventions',
    ]);
    expect(none.errors.find((e) => e.slotName === 'publisher')?.message).toBe(
      'Slot "publisher" uses the Check "Pull Request exists", which needs a host this Project\'s Workspace does not provide',
    );
    // command and llm_judgment need nothing (the reviewer only loses its Git conventions)
    expect(codes.some(([code, slot]) => code === 'check_unavailable' && slot === 'reviewer')).toBe(
      false,
    );
    expect(codes.some(([, slot]) => slot === 'tester')).toBe(false);
    // a repository without a host keeps the Git conventions but loses the host Checks
    const noHost = validateAssembly(primaryAssembly(), units, NO_HOST);
    expect(noHost.errors.map((e) => e.code)).toEqual([
      'check_unavailable',
      'check_unavailable',
      'check_unavailable',
    ]);
    // an Exit Condition and a Slot override are judged too; the Unit default is replaced by the override
    const overridden = assembly({
      slots: [
        {
          name: 'publisher',
          unit: 'publisher',
          doneCondition: [{ kind: 'command', command: 'true' }],
        },
        { name: 'tester', unit: 'tester', exitPoint: true, exitCondition: [{ kind: 'ci_green' }] },
      ],
    });
    expect(validateAssembly(overridden, units, NONE).errors).toEqual([
      expect.objectContaining({
        code: 'check_unavailable',
        slotName: 'tester',
        path: 'exitCondition[0]',
      }),
    ]);
    // null capabilities (invalid Profile): the capability rules are skipped
    expect(validateAssembly(primaryAssembly(), units, null).errors).toEqual([]);
    expect(validateAssembly(briefAssembly(), briefUnits(), NONE).errors).toEqual([]);
  });
});

describe('capabilities', () => {
  it('derives them from the Workspace kind and the host', () => {
    expect([...capabilitiesOf({ kind: 'none' })]).toEqual([]);
    expect([...capabilitiesOf({ kind: 'folder', path: '/x' })]).toEqual(['files']);
    expect([...capabilitiesOf(primaryProfile('/repo').workspace)]).toEqual([
      'files',
      'git',
      'host',
    ]);
    expect([
      ...capabilitiesOf({ ...primaryProfile('/repo').workspace, host: 'none' } as never),
    ]).toEqual(['files', 'git']);
    expect(missingCapabilities(['host'], NO_HOST)).toEqual(['host']);
    expect(missingCapabilities(['git'], NO_HOST)).toEqual([]);
  });
});

describe('buildSnapshot', () => {
  it('gives each Slot the ship its Unit chose, and chosenShips lists them by Unit', () => {
    const units = primaryUnits().map((u) =>
      u.name === 'reviewer' ? { ...u, ship: { model: 'Zenith', colour: 'Blue' } as const } : u,
    );
    const doc = assembly({
      slots: [
        { name: 'analyst', unit: 'analyst' },
        { name: 'reviewer', unit: 'reviewer' },
      ],
    });
    const snapshot = buildSnapshot(primaryProfile('/repo'), doc, units);
    expect(snapshot.assembly.slots[0]!.ship).toBeUndefined();
    expect(snapshot.assembly.slots[1]!.ship).toEqual({ model: 'Zenith', colour: 'Blue' });
    expect(chosenShips(snapshot)).toEqual({ reviewer: { model: 'Zenith', colour: 'Blue' } });
    expect(chosenShips(null)).toEqual({});
  });

  it('merges Slot overrides over Unit values over defaults', () => {
    const doc = assembly({
      slots: [
        { name: 'analyst', unit: 'analyst' },
        {
          name: 'reviewer',
          unit: 'reviewer',
          model: 'sonnet',
          instructions: 'Also check the docs.',
          doneCondition: [{ kind: 'command', command: 'pnpm lint' }],
          attemptLimit: 5,
          loop: {
            target: 'analyst',
            limit: 2,
            acceptCondition: [{ kind: 'llm_judgment', criterion: 'Nothing blocking remains.' }],
          },
        },
      ],
    });
    const snapshot = buildSnapshot(primaryProfile('/repo'), doc, primaryUnits(), {
      analyst: false,
    });
    const [analyst, reviewer] = snapshot.assembly.slots;
    expect(analyst!.mayAskCommander).toBe(false);
    expect(analyst!.attemptLimit).toBe(2);
    expect(analyst!.memoryMode).toBe('fresh');
    expect(analyst!.context).toEqual({ ...DEFAULTS.slot.context, slotOutputs: [] });
    expect(analyst!.exitPoint).toBe(false);
    expect(analyst!.skipWhenDone).toBe(false);
    expect(reviewer!.model).toBe('sonnet');
    expect(reviewer!.instructions).toMatch(/^Review the diff[\s\S]*Also check the docs\.$/);
    expect(reviewer!.doneCondition).toEqual([{ kind: 'command', command: 'pnpm lint' }]);
    expect(reviewer!.attemptLimit).toBe(5);
    expect(reviewer!.loop).toEqual({
      target: 'analyst',
      limit: 2,
      acceptCondition: [{ kind: 'llm_judgment', criterion: 'Nothing blocking remains.' }],
    });
    expect(reviewer!.exitPoint).toBe(true);
    expect(Object.isFrozen(snapshot.assembly.slots)).toBe(true);
  });
});

describe('buildSnapshot memory default', () => {
  it('keeps the session of a Slot that may ask the Commander unless the file says otherwise', () => {
    const doc = assembly({
      slots: [
        { name: 'analyst', unit: 'analyst' },
        { name: 'analyst-fresh', unit: 'analyst', memoryMode: 'fresh' },
        { name: 'reviewer', unit: 'reviewer' },
      ],
    });
    const asks = buildSnapshot(primaryProfile('/repo'), doc, primaryUnits(), { analyst: true });
    const [analyst, analystFresh, reviewer] = asks.assembly.slots;
    expect(analyst!.mayAskCommander).toBe(true);
    expect(analyst!.memoryMode).toBe('persistent');
    expect(analystFresh!.memoryMode).toBe('fresh');
    expect(reviewer!.mayAskCommander).toBe(false);
    expect(reviewer!.memoryMode).toBe('fresh');
    expect(defaultMemoryMode(true)).toBe('persistent');
    expect(defaultMemoryMode(false)).toBe(DEFAULTS.slot.memoryMode);
  });
});

describe('unit markdown', () => {
  it('parses frontmatter and the two sections', () => {
    const parsed = parseUnitMarkdown(
      '---\nname: reviewer\nmodel: sonnet\n---\n## Rules\nNever edit.\n\n## Instructions\nReview.\n',
    );
    expect(parsed.unit).toEqual({
      name: 'reviewer',
      model: 'sonnet',
      mayAskCommander: false,
      doneCondition: [],
      rules: 'Never edit.',
      instructions: 'Review.',
    });
  });

  it('reports a missing section', () => {
    const parsed = parseUnitMarkdown('---\nname: x\nmodel: m\n---\n## Rules\nr\n');
    expect(parsed.unit).toBeNull();
    expect(parsed.issues[0]?.code).toBe('invalid_sections');
  });

  it('keeps the ship a Unit chose through a write and a read', () => {
    const unit = { ...primaryUnits()[0]!, ship: { model: 'Omen', colour: 'Green' } as const };
    const text = serializeUnit(unit);
    expect(text).toContain('ship:\n  model: Omen\n  colour: Green');
    expect(parseUnitMarkdown(text).unit).toEqual(unit);
  });

  it('refuses a ship that is not in the pack', () => {
    const parsed = parseUnitMarkdown(
      '---\nname: x\nmodel: m\nship:\n  model: Falcon\n  colour: Teal\n---\n## Rules\nr\n\n## Instructions\ni\n',
    );
    expect(parsed.unit).toBeNull();
    expect(parsed.issues.map((issue) => issue.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Pick one of the ship models'),
        expect.stringContaining('Pick one of the ship colours'),
      ]),
    );
  });
});

describe('serialize round-trips', () => {
  it('units', () => {
    for (const unit of primaryUnits()) {
      const parsed = parseUnitMarkdown(serializeUnit(unit));
      expect(parsed.unit).toEqual(unit);
    }
  });

  it('profile of every Workspace kind, with path and text Knowledge Sources', () => {
    const repository = primaryProfile('/repo');
    expect(profileFileSchema.parse(serializeProfileToObject(repository))).toEqual(repository);
    const text = serializeProfile(repository);
    expect(text).not.toContain('remote:');
    expect(text).not.toContain('host:');
    expect(text).not.toContain('engine:');
    const folder = {
      ...folderProfile('/notes'),
      knowledgeSources: [
        { path: 'conventions.md', title: 'Conventions' },
        { text: 'Write short sentences.' },
      ],
    };
    expect(profileFileSchema.parse(serializeProfileToObject(folder))).toEqual(folder);
    const none = noneProfile();
    expect(profileFileSchema.parse(serializeProfileToObject(none))).toEqual(none);
    const noHost = {
      ...repository,
      workspace: { ...repository.workspace, host: 'none' as const, ciWaitTimeoutMinutes: 5 },
    };
    expect(serializeProfile(noHost)).toContain('host: none');
    expect(profileFileSchema.parse(serializeProfileToObject(noHost))).toEqual(noHost);
  });

  it('rejects foreign fields of another kind and a relative path without a Workspace', () => {
    const stray = profileFileSchema.safeParse({
      name: 'x',
      workspace: { kind: 'folder', path: '/x', protectedBranch: 'main' },
    });
    expect(stray.success).toBe(false);
    const relative = profileFileSchema.safeParse({
      name: 'x',
      workspace: { kind: 'none' },
      knowledgeSources: [{ path: 'README.md' }],
    });
    expect(relative.success).toBe(false);
    if (!relative.success) {
      expect(relative.error.issues[0]?.path).toEqual(['knowledgeSources', 0, 'path']);
    }
    expect(
      profileFileSchema.safeParse({
        name: 'x',
        workspace: { kind: 'none' },
        knowledgeSources: [{ path: '/abs/README.md' }, { text: 't' }],
      }).success,
    ).toBe(true);
  });

  it('assembly with every optional field', async () => {
    const doc = assembly({
      slots: [
        {
          name: 'analyst',
          unit: 'analyst',
          mayAskCommander: true,
          context: { taskDocuments: false },
        },
        {
          name: 'reviewer',
          unit: 'reviewer',
          model: 'sonnet',
          instructions: 'x',
          memoryMode: 'persistent',
          context: { knowledgeSources: false, gitConventions: true, slotOutputs: ['analyst'] },
          doneCondition: [],
          attemptLimit: 1,
          loop: {
            target: 'analyst',
            limit: 2,
            acceptCondition: [{ kind: 'llm_judgment', criterion: 'nothing blocking' }],
          },
          exitPoint: true,
          exitCondition: [{ kind: 'llm_judgment', criterion: 'ok' }],
        },
      ],
    });
    const text = serializeAssembly(doc);
    const reparsed = assemblyFileSchema.parse(parse(text));
    expect(reparsed).toEqual(doc);
    expect(text).toContain('exitPoint: true');
    expect(text).toContain('acceptCondition');
    expect(text).not.toContain('memoryMode: fresh');
  });

  it('omits defaults and writes exitPoint on the last Slot', async () => {
    const text = serializeAssembly(primaryAssembly());
    expect(text).not.toContain('defaultAttemptLimit');
    expect(text).not.toContain('resolutionLimit');
    expect(text.trim().endsWith('exitPoint: true')).toBe(true);
    expect(assemblyFileSchema.parse(parse(text))).toEqual(primaryAssembly());
  });

  it('writes skipWhenDone only when it is set', async () => {
    const doc = primaryAssembly();
    doc.slots[2] = { ...doc.slots[2]!, skipWhenDone: true };
    const text = serializeAssembly(doc);
    expect(text.match(/skipWhenDone/g)).toHaveLength(1);
    const reparsed = assemblyFileSchema.parse(parse(text));
    expect(reparsed).toEqual(doc);
    expect(buildSnapshot(primaryProfile('/repo'), reparsed, units).assembly.slots[2]).toMatchObject(
      { name: 'reviewer', skipWhenDone: true },
    );
    doc.slots[2] = { ...doc.slots[2]!, skipWhenDone: false };
    expect(serializeAssembly(doc)).not.toContain('skipWhenDone');
  });

  it('writes a Resolution limit that differs from the default, 0 included', async () => {
    const doc = primaryAssembly();
    doc.core.resolutionLimit = 0;
    const text = serializeAssembly(doc);
    expect(text).toContain('resolutionLimit: 0');
    expect(assemblyFileSchema.parse(parse(text)).core.resolutionLimit).toBe(0);
    expect(
      assemblyFileSchema.safeParse({ ...doc, core: { ...doc.core, resolutionLimit: -1 } }).success,
    ).toBe(false);
  });

  it('leaves out Git conventions nobody set, and the Branch convention line with them', async () => {
    const { renderGitConventions } = await import('../src/templates/index.js');
    const base = primaryProfile('/repo');
    const bare = profileFileSchema.parse({
      name: base.name,
      workspace: { kind: 'repository', path: '/repo' },
    });
    expect(serializeProfile(bare)).not.toContain('git:');
    if (bare.workspace.kind !== 'repository') throw new Error('expected a repository');
    expect(bare.workspace.git.branchNameTemplate).toBe('');
    const rendered = renderGitConventions(bare.workspace, { taskTitle: 'T', taskSlug: 't' });
    expect(rendered).toBe('Protected branch: main\nRemote: origin');
  });

  it("appends a Slot's Rules to its Unit's Rules", () => {
    const assembly = primaryAssembly();
    const slot = { ...assembly.slots[1]!, rules: 'Never touch docs/.' };
    const unit = primaryUnits().find((u) => u.name === slot.unit)!;
    const resolved = resolveSlot(slot, unit, resolveCore(assembly.core), false, primaryUnits());
    expect(resolved.rules).toBe(`${unit.rules.trim()}\n\nNever touch docs/.`);
    expect(serializeAssembly({ ...assembly, slots: [assembly.slots[0]!, slot] })).toContain(
      'rules: Never touch docs/.',
    );
  });

  it('writes the title right after the name and keeps files without one valid', () => {
    const unit = { ...primaryUnits()[0]!, title: 'Code analyst' };
    const unitText = serializeUnit(unit);
    expect(unitText).toMatch(/^---\nname: [a-z-]+\ntitle: Code analyst\nmodel:/);
    expect(parseUnitMarkdown(unitText).unit).toEqual(unit);
    const profile = { ...primaryProfile('/repo'), title: 'My App' };
    expect(serializeProfile(profile)).toMatch(/^name: my-app\ntitle: My App\nworkspace:/);
    expect(profileFileSchema.parse(serializeProfileToObject(profile))).toEqual(profile);
    const assembly = { ...primaryAssembly(), title: 'Feature to PR' };
    expect(serializeAssembly(assembly)).toMatch(/^name: feature\ntitle: Feature to PR\ncore:/);
    expect(assemblyFileSchema.parse(parse(serializeAssembly(assembly)))).toEqual(assembly);
    // no title, no key: the files of before keep their exact shape
    expect(serializeAssembly(primaryAssembly())).not.toContain('title:');
    expect(assemblyFileSchema.safeParse({ ...primaryAssembly(), title: '  ' }).success).toBe(false);
  });
});

function serializeProfileToObject(profile: ReturnType<typeof primaryProfile>) {
  return parse(serializeProfile(profile));
}

describe('slot names and usage', () => {
  it('uniqueSlotName adds a numeric suffix', () => {
    expect(uniqueSlotName('reviewer', ['reviewer', 'reviewer-2'])).toBe('reviewer-3');
    expect(uniqueSlotName('tester', [])).toBe('tester');
  });

  it('referencesToSlot finds loops and slot outputs', () => {
    expect(referencesToSlot(primaryAssembly(), 'implementer')).toEqual([
      { from: 'reviewer', kind: 'loop' },
      { from: 'tester', kind: 'loop' },
      { from: 'pr-reviewer', kind: 'loop' },
    ]);
    expect(referencesToSlot(primaryAssembly(), 'analyst')).toEqual([
      { from: 'implementer', kind: 'slotOutput' },
    ]);
  });
});

describe('loadConfig and ConfigWriter', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'suptron-home-'));
    await writePrimaryHome(home, '/repo');
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  it('loads the primary scenario with zero issues', async () => {
    const config = await loadConfig(home);
    expect(config.units.map((u) => u.name)).toEqual([
      'analyst',
      'implementer',
      'pr-reviewer',
      'publisher',
      'reviewer',
      'tester',
    ]);
    expect(config.units.every((u) => u.issues.length === 0 && u.unit)).toBe(true);
    const project = config.projects[0]!;
    expect(project.name).toBe('my-app');
    expect(project.issues).toEqual([]);
    expect(project.assemblies[0]).toMatchObject({ name: 'feature', status: 'valid' });
    expect(findUnitUsage(config, 'implementer')).toEqual([
      { project: 'my-app', assembly: 'feature' },
    ]);
  });

  it('reports a name mismatch, an invalid and an unparseable file', async () => {
    await writeFile(
      join(home, 'hangar', 'other.md'),
      serializeUnit({ ...primaryUnits()[0]!, name: 'analyst' }),
    );
    await writeFile(
      join(home, 'projects', 'my-app', 'assemblies', 'broken.yaml'),
      'name: broken\ncore: { model: opus }\nslots:\n  - name: a\n    unit: analyst\n    loop: { target: b }\n  - name: b\n    unit: tester\n',
    );
    await writeFile(join(home, 'projects', 'my-app', 'assemblies', 'bad.yaml'), 'name: [unclosed');
    const config = await loadConfig(home);
    expect(config.units.find((u) => u.name === 'other')?.issues[0]?.code).toBe('name_mismatch');
    const assemblies = config.projects[0]!.assemblies;
    expect(assemblies.find((a) => a.name === 'broken')?.status).toBe('invalid');
    expect(assemblies.find((a) => a.name === 'broken')?.issues.errors[0]?.code).toBe(
      'loop_target_not_earlier',
    );
    expect(assemblies.find((a) => a.name === 'bad')?.status).toBe('unparseable');
  });

  it('writes atomically with etag checks', async () => {
    const writer = new ConfigWriter(home);
    const rel = 'hangar/analyst.md';
    const current = (await writer.read(rel))!;
    const stale = await writer.writeIfMatch(rel, 'x', { etag: 'nope' });
    expect(stale).toMatchObject({ ok: false, reason: 'conflict' });
    expect(await readFile(join(home, rel), 'utf8')).toBe(current.text);
    const ok = await writer.writeIfMatch(rel, 'new text', { etag: current.etag });
    expect(ok).toEqual({ ok: true, etag: writer.etagOf('new text') });
    expect(await writer.writeIfMatch(rel, 'again', { create: true })).toMatchObject({
      ok: false,
      reason: 'exists',
    });
    expect(await writer.writeIfMatch('hangar/missing.md', 'x', { etag: 'e' })).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(await writer.writeIfMatch(rel, 'forced', { force: true })).toMatchObject({ ok: true });
    expect(() => writer.resolve('../outside')).toThrow();
    await writer.rename(rel, 'hangar/renamed.md');
    expect(await writer.read(rel)).toBeNull();
    expect((await writer.read('hangar/renamed.md'))?.text).toBe('forced');
  });
});

describe('templates', () => {
  it('renders placeholders and drops an empty work item with its separator', async () => {
    const { render, slugify, renderGitConventions } = await import('../src/templates/index.js');
    const values = { workItemId: 'ABC-12', taskTitle: 'Add Login', taskSlug: 'add-login' };
    expect(render('feature/{work_item_id}-{task_slug}', values)).toBe('feature/ABC-12-add-login');
    expect(render('feature/{work_item_id}-{task_slug}', { ...values, workItemId: '' })).toBe(
      'feature/add-login',
    );
    expect(
      render('{task_slug}/{work_item_id}', {
        taskTitle: values.taskTitle,
        taskSlug: values.taskSlug,
      }),
    ).toBe('add-login');
    expect(render('## {task_title}', values)).toBe('## Add Login');
    expect(slugify('Add  Login — v2!')).toBe('add-login-v2');
    const workspace = primaryProfile('/repo').workspace;
    if (workspace.kind !== 'repository') throw new Error('unexpected kind');
    const text = renderGitConventions(workspace, values);
    expect(text).toContain('Branch convention: feature/ABC-12-add-login');
    expect(text).not.toMatch(/suggest/i);
    expect(text).toContain('## Add Login');
  });
});

describe('UnitFile type', () => {
  it('is the parsed shape', () => {
    const unit: UnitFile = primaryUnits()[0]!;
    expect(unit.name).toBe('analyst');
  });
});

describe('Sub-pilots and Side Slots in the configuration', () => {
  /** analyst → tester (last), where the tester carries the attached work under test. */
  function withAttached(tester: Partial<SlotFile>): AssemblyFile {
    return assembly({
      slots: [
        { name: 'analyst', unit: 'analyst' },
        { name: 'tester', unit: 'tester', ...tester },
      ],
    });
  }

  it('accepts Sub-pilots and Side Slots that name existing Units', () => {
    const doc = withAttached({
      subPilots: [{ unit: 'reviewer', required: true }, { unit: 'implementer' }],
      sideSlots: [
        { unit: 'publisher', context: { slotOutputs: ['analyst', 'tester'] } },
        { name: 'notes', unit: 'reviewer', subPilots: [{ unit: 'analyst' }] },
      ],
    });
    expect(validateAssembly(doc, units, ALL).errors).toEqual([]);
  });

  it.each([
    ['unknown_unit', { subPilots: [{ unit: 'nope' }] }, 'subPilots[0].unit'],
    ['unknown_unit', { sideSlots: [{ unit: 'nope' }] }, 'sideSlots[0].unit'],
    [
      'unknown_unit',
      { sideSlots: [{ unit: 'publisher', subPilots: [{ unit: 'nope' }] }] },
      'sideSlots[0].subPilots[0].unit',
    ],
    [
      'duplicate_sub_pilot',
      { subPilots: [{ unit: 'reviewer' }, { unit: 'reviewer', required: true }] },
      'subPilots[1].unit',
    ],
    ['duplicate_side_slot_name', { sideSlots: [{ unit: 'analyst' }] }, 'sideSlots[0].name'],
    [
      'duplicate_side_slot_name',
      { sideSlots: [{ name: 'core', unit: 'analyst' }] },
      'sideSlots[0].name',
    ],
    [
      'duplicate_side_slot_name',
      { sideSlots: [{ unit: 'publisher' }, { unit: 'publisher' }] },
      'sideSlots[1].name',
    ],
    [
      'context_reference_missing',
      { sideSlots: [{ unit: 'publisher', context: { slotOutputs: ['zz'] } }] },
      'sideSlots[0].context.slotOutputs',
    ],
    [
      'system_check_in_condition',
      { doneCondition: [{ kind: 'sub_pilot_returned', unit: 'reviewer' }] },
      'doneCondition[0]',
    ],
  ] as [string, Partial<SlotFile>, string][])('reports %s at %s', (code, tester, path) => {
    const errors = validateAssembly(withAttached(tester), units, ALL).errors;
    expect(errors.map((e) => [e.code, e.slotName, e.path])).toContainEqual([code, 'tester', path]);
  });

  it('lets a Side Slot read only Slot Outputs of its Slot and earlier ones', () => {
    const doc = assembly({
      slots: [
        {
          name: 'analyst',
          unit: 'analyst',
          sideSlots: [{ unit: 'publisher', context: { slotOutputs: ['tester'] } }],
        },
        { name: 'tester', unit: 'tester' },
      ],
    });
    expect(validateAssembly(doc, units, ALL).errors.map((e) => [e.code, e.slotName])).toEqual([
      ['context_reference_not_earlier', 'analyst'],
    ]);
  });

  it('reports Git conventions a Side Slot reads but the Workspace cannot give', () => {
    const doc = withAttached({
      sideSlots: [{ unit: 'publisher', context: { gitConventions: true } }],
    });
    expect(
      validateAssembly(doc, units, NONE).errors.map((e) => [e.code, e.slotName, e.path]),
    ).toContainEqual([
      'context_source_unavailable',
      'tester',
      'sideSlots[0].context.gitConventions',
    ]);
  });

  it.each(['loop', 'exitPoint', 'doneCondition', 'memoryMode', 'sideSlots'])(
    'refuses a Side Slot with %s',
    (key) => {
      const value: Record<string, unknown> = {
        loop: { target: 'analyst' },
        exitPoint: true,
        doneCondition: [],
        memoryMode: 'fresh',
        sideSlots: [],
      };
      const parsed = assemblyFileSchema.safeParse({
        ...withAttached({}),
        slots: [
          { name: 'analyst', unit: 'analyst' },
          { name: 'tester', unit: 'tester', sideSlots: [{ unit: 'publisher', [key]: value[key] }] },
        ],
      });
      expect(parsed.success).toBe(false);
      const issue = parsed.error!.issues[0]!;
      expect(issue.path).toEqual(['slots', 1, 'sideSlots', 0]);
      expect(issue.message).toContain(key);
    },
  );

  it('refuses a Sub-pilot with a setting it cannot have', () => {
    const parsed = assemblyFileSchema.safeParse({
      ...withAttached({}),
      slots: [{ name: 'tester', unit: 'tester', subPilots: [{ unit: 'reviewer', loop: {} }] }],
    });
    expect(parsed.success).toBe(false);
  });

  it('snapshots both lists and puts a Check per required Sub-pilot first', () => {
    const doc = withAttached({
      subPilots: [
        { unit: 'reviewer', required: true, model: 'opus', instructions: 'Only the diff.' },
        { unit: 'implementer' },
      ],
      sideSlots: [
        {
          unit: 'publisher',
          rules: 'Never push.',
          context: { slotOutputs: ['tester'] },
          subPilots: [{ unit: 'analyst', required: true }],
        },
      ],
    });
    const tester = buildSnapshot(primaryProfile('/repo'), doc, primaryUnits()).assembly.slots[1]!;
    const reviewer = primaryUnits().find((u) => u.name === 'reviewer')!;
    expect(tester.doneCondition[0]).toEqual({ kind: 'sub_pilot_returned', unit: 'reviewer' });
    expect(tester.doneCondition.slice(1)).toEqual(
      primaryUnits().find((u) => u.name === 'tester')!.doneCondition,
    );
    expect(tester.subPilots).toEqual([
      {
        unit: 'reviewer',
        title: reviewer.title ?? 'reviewer',
        model: 'opus',
        rules: reviewer.rules,
        instructions: `${reviewer.instructions.trim()}\n\nOnly the diff.`,
        required: true,
      },
      expect.objectContaining({ unit: 'implementer', required: false }),
    ]);
    expect(tester.sideSlots).toEqual([
      expect.objectContaining({
        name: 'publisher',
        unit: 'publisher',
        rules: expect.stringMatching(/Never push\.$/),
        context: { ...DEFAULTS.slot.context, slotOutputs: ['tester'] },
        subPilots: [expect.objectContaining({ unit: 'analyst', required: true })],
      }),
    ]);
  });

  it('snapshots an Assembly without attached work as before', () => {
    const snapshot = buildSnapshot(primaryProfile('/repo'), primaryAssembly(), primaryUnits());
    for (const [index, slot] of snapshot.assembly.slots.entries()) {
      expect(slot.subPilots).toEqual([]);
      expect(slot.sideSlots).toEqual([]);
      const unit = primaryUnits().find((u) => u.name === slot.unit)!;
      expect(slot.doneCondition).toEqual(
        primaryAssembly().slots[index]!.doneCondition ?? unit.doneCondition,
      );
    }
    expect(serializeAssembly(primaryAssembly())).not.toMatch(/subPilots|sideSlots/);
  });

  it('round-trips both lists through the file and finds their Units in use', () => {
    const doc = withAttached({
      exitPoint: true,
      subPilots: [{ unit: 'reviewer', required: true, model: 'opus', instructions: 'x' }],
      sideSlots: [
        {
          name: 'notes',
          unit: 'publisher',
          model: 'sonnet',
          rules: 'r',
          instructions: 'i',
          context: { taskDocuments: false, slotOutputs: ['analyst'] },
          subPilots: [{ unit: 'implementer' }],
        },
      ],
    });
    expect(assemblyFileSchema.parse(parse(serializeAssembly(doc)))).toEqual(doc);
    const config = {
      home: '/h',
      units: [],
      projects: [
        {
          name: 'p',
          assemblies: [{ name: 'a', assembly: doc }],
        },
      ],
    } as unknown as Parameters<typeof findUnitUsage>[0];
    for (const unit of ['tester', 'reviewer', 'publisher', 'implementer']) {
      expect(findUnitUsage(config, unit)).toEqual([{ project: 'p', assembly: 'a' }]);
    }
    expect(findUnitUsage(config, 'pr-reviewer')).toEqual([]);
  });

  it('accepts Slot Questions to its Slot and earlier Slots with a kept session', () => {
    const doc = withAttached({
      memoryMode: 'persistent',
      sideSlots: [
        {
          name: 'notes',
          unit: 'publisher',
          mayAskCommander: true,
          slotQuestions: [
            { slot: 'analyst', text: 'What did you have to find out?' },
            { slot: 'tester', text: 'Anything nobody told you?' },
          ],
        },
      ],
    });
    expect(validateAssembly(doc, units, ALL).errors).toEqual([]);
  });

  it.each([
    ['slot_question_missing_slot', { slot: 'zz', text: 'q' }, 'slot'],
    ['slot_question_missing_slot', { slot: '', text: 'q' }, 'slot'],
    ['slot_question_missing_slot', { slot: 'other', text: 'q' }, 'slot'],
    ['slot_question_fresh_slot', { slot: 'tester', text: 'q' }, 'slot'],
    ['slot_question_empty', { slot: 'analyst', text: '  ' }, 'text'],
  ])('reports %s for a Slot Question %j', (code, question, field) => {
    const doc = withAttached({
      sideSlots: [
        { name: 'other', unit: 'reviewer' },
        { name: 'notes', unit: 'publisher', slotQuestions: [question] },
      ],
    });
    const errors = validateAssembly(doc, units, ALL).errors;
    expect(errors.map((e) => [e.code, e.slotName, e.path])).toEqual([
      [code, 'tester', `sideSlots[1].slotQuestions[0].${field}`],
    ]);
  });

  it("reports a Slot Question to a Slot after the Side Slot's own", () => {
    const doc = assembly({
      slots: [
        {
          name: 'analyst',
          unit: 'analyst',
          sideSlots: [{ unit: 'publisher', slotQuestions: [{ slot: 'tester', text: 'q' }] }],
        },
        { name: 'tester', unit: 'tester', memoryMode: 'persistent' },
      ],
    });
    expect(validateAssembly(doc, units, ALL).errors.map((e) => [e.code, e.slotName])).toEqual([
      ['slot_question_not_earlier', 'analyst'],
    ]);
  });

  it("tells the Memory Mode of an asked Slot by its own flag before its Unit's", () => {
    const doc = withAttached({
      mayAskCommander: true,
      sideSlots: [{ unit: 'publisher', slotQuestions: [{ slot: 'tester', text: 'q' }] }],
    });
    expect(validateAssembly(doc, units, ALL).errors).toEqual([]);
  });

  it('round-trips Slot Questions and the flag, and an old file resolves to neither', () => {
    const doc = withAttached({
      exitPoint: true,
      sideSlots: [
        {
          name: 'notes',
          unit: 'publisher',
          instructions: 'i',
          mayAskCommander: true,
          context: { slotOutputs: ['analyst'] },
          slotQuestions: [{ slot: 'analyst', text: 'What was missing?' }],
        },
        { name: 'plain', unit: 'reviewer' },
      ],
    });
    const text = serializeAssembly(doc);
    expect(assemblyFileSchema.parse(parse(text))).toEqual(doc);
    expect(text.indexOf('mayAskCommander')).toBeGreaterThan(text.indexOf('instructions: i'));
    expect(text.indexOf('slotQuestions')).toBeGreaterThan(text.indexOf('context'));
    const [notes, plain] = buildSnapshot(primaryProfile('/repo'), doc, primaryUnits()).assembly
      .slots[1]!.sideSlots;
    expect(notes).toMatchObject({
      mayAskCommander: true,
      slotQuestions: [{ slot: 'analyst', text: 'What was missing?' }],
    });
    // The Unit asks the Commander; placed as a Side Slot without the flag it does not.
    const asking = withAttached({ sideSlots: [{ name: 'asker', unit: 'analyst' }] });
    expect(
      buildSnapshot(primaryProfile('/repo'), asking, primaryUnits()).assembly.slots[1]!
        .sideSlots[0],
    ).toMatchObject({ mayAskCommander: false, slotQuestions: [] });
    expect(plain).toMatchObject({ mayAskCommander: false, slotQuestions: [] });
    expect(serializeAssembly(withAttached({ sideSlots: [{ unit: 'publisher' }] }))).not.toMatch(
      /slotQuestions|mayAskCommander/,
    );
  });

  it('reads a stored snapshot without Slot Questions with the defaults', () => {
    const snapshot = buildSnapshot(
      primaryProfile('/repo'),
      withAttached({ sideSlots: [{ unit: 'publisher' }] }),
      primaryUnits(),
    );
    const stored = structuredClone(snapshot) as unknown as {
      assembly: { slots: { sideSlots: Record<string, unknown>[] }[] };
    };
    delete stored.assembly.slots[1]!.sideSlots[0]!.mayAskCommander;
    delete stored.assembly.slots[1]!.sideSlots[0]!.slotQuestions;
    const read = readStoredSnapshot(stored as unknown as typeof snapshot);
    expect(read.assembly.slots[1]!.sideSlots[0]).toMatchObject({
      mayAskCommander: false,
      slotQuestions: [],
    });
  });

  it('finds the references a Side Slot holds to a Slot', () => {
    const doc = withAttached({
      sideSlots: [{ name: 'notes', unit: 'publisher', context: { slotOutputs: ['analyst'] } }],
    });
    expect(referencesToSlot(doc, 'analyst')).toEqual([{ from: 'notes', kind: 'slotOutput' }]);
    const asking = withAttached({
      sideSlots: [
        { name: 'notes', unit: 'publisher', slotQuestions: [{ slot: 'analyst', text: 'q' }] },
      ],
    });
    expect(referencesToSlot(asking, 'analyst')).toEqual([{ from: 'notes', kind: 'slotQuestion' }]);
  });
});
