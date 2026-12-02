import { MISSION_TITLE_MAX_LENGTH, type MissionTask } from '@suptron/runtime/browser';
import { Button } from '@suptron/ui/components/button';
import { Input } from '@suptron/ui/components/input';
import { Label } from '@suptron/ui/components/label';
import { Skeleton } from '@suptron/ui/components/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@suptron/ui/components/tabs';
import { Textarea } from '@suptron/ui/components/textarea';
import { cn } from '@suptron/ui/lib/utils';
import { ChevronLeft, Rocket } from 'lucide-react';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import {
  MissionValidationError,
  WorkspaceBusyError,
  missionsApi,
  type StartIssueField,
} from '../../api/missions';
import { useCheckouts, useStartOptions } from '../../api/queries';
import type { CheckoutItem } from '../../api/types';
import { useMissionSummary, usePageTitle } from '../../features/missions/MissionsProvider';
import { missionTitle } from '../../features/missions/model';
import { startMissionSchema, startMissionTaskSchema } from '../../features/missions/start/schema';
import { RemoteLink, useRemoteNavigate } from '../navigation';

/** The fields a refusal can stand at; `project` is the Remote's own, the rest the server's. */
type StartField = StartIssueField | 'project';
type StartErrors = Partial<Record<StartField, string>>;

/** The fields whose refusal stands at the form as a whole rather than at one field. */
const FORM_FIELDS: readonly StartField[] = ['assembly', 'workspace', 'outerFolders'];

/** A labelled field with its refusal under it. */
function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string | undefined;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-muted-foreground m-0 text-xs">{hint}</p>}
      {error && (
        <p className="text-destructive m-0 text-xs" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The device's own picker, styled like the other fields: the best list on a phone. */
function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'border-input bg-background h-10 w-full min-w-0 rounded-md border px-3 text-sm aria-invalid:border-destructive',
        className,
      )}
      {...props}
    />
  );
}

/** A Checkout; a busy one is disabled and named by the title of the Mission that holds it. */
function CheckoutOption({ checkout }: { checkout: CheckoutItem }) {
  const busy = useMissionSummary(checkout.busyMissionId);
  const branch = checkout.branch ? ` (${checkout.branch})` : ' (detached)';
  const holder = busy ? missionTitle(busy) : checkout.busyMissionId;
  return (
    <option value={checkout.path} disabled={checkout.busyMissionId !== null}>
      {checkout.path}
      {branch}
      {checkout.busyMissionId !== null && ` · busy: ${holder}`}
    </option>
  );
}

/**
 * Screen 3: a Mission from an existing Assembly. Project, Assembly, the Task as typed text or as a
 * path on the Base, a Checkout where the Workspace is a repository, a title and a Work Item ID.
 * Nothing is prefilled from an earlier start and nothing is stored; the path is checked by the
 * server when the Mission starts, and a refusal stands at the field it concerns.
 */
export function StartScreen() {
  usePageTitle('Start a Mission');
  const id = useId();
  const navigate = useRemoteNavigate();
  const options = useStartOptions();
  const [projectName, setProjectName] = useState('');
  const [assemblyName, setAssemblyName] = useState('');
  const [taskKind, setTaskKind] = useState<MissionTask['kind']>('text');
  const [taskText, setTaskText] = useState('');
  const [taskPath, setTaskPath] = useState('');
  const [checkoutPath, setCheckoutPath] = useState('');
  const [title, setTitle] = useState('');
  const [workItemId, setWorkItemId] = useState('');
  const [errors, setErrors] = useState<StartErrors>({});
  const [starting, setStarting] = useState(false);

  const project = options.data?.projects.find((p) => p.name === projectName);
  const hasCheckouts = project?.workspace === 'repository';
  const checkouts = useCheckouts(projectName, hasCheckouts);

  const chooseProject = (name: string) => {
    setProjectName(name);
    setAssemblyName('');
    setCheckoutPath('');
    setErrors({});
  };

  /** The refusals the form can tell before asking the server, by the rules of the full view. */
  const localErrors = (task: MissionTask): StartErrors => {
    const found: StartErrors = {};
    if (!project) found.project = 'Pick a Project';
    else if (!assemblyName) found.assembly = 'Pick an Assembly';
    const taskCheck = startMissionTaskSchema.safeParse(task);
    if (!taskCheck.success) {
      found[task.kind === 'path' ? 'taskPath' : 'taskText'] = taskCheck.error.issues[0]?.message;
    }
    const checkoutCheck = startMissionSchema.shape.checkoutPath.safeParse(
      hasCheckouts ? checkoutPath : undefined,
    );
    if (!checkoutCheck.success) found.checkoutPath = checkoutCheck.error.issues[0]?.message;
    const titleCheck = startMissionSchema.shape.title.safeParse(title);
    if (!titleCheck.success) found.title = titleCheck.error.issues[0]?.message;
    return found;
  };

  const start = async () => {
    const task: MissionTask =
      taskKind === 'path'
        ? { kind: 'path', path: taskPath.trim() }
        : { kind: 'text', text: taskText };
    const found = localErrors(task);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setStarting(true);
    try {
      const summary = await missionsApi.start({
        project: projectName,
        assembly: assemblyName,
        task,
        ...(title.trim() && { title: title.trim() }),
        ...(workItemId.trim() && { workItemId: workItemId.trim() }),
        ...(hasCheckouts && { checkoutPath }),
      });
      await navigate({ to: '/missions/$missionId', params: { missionId: summary.id } });
    } catch (error) {
      if (error instanceof MissionValidationError) {
        setErrors(Object.fromEntries(error.issues.map((i) => [i.field, i.message])));
      } else if (error instanceof WorkspaceBusyError) {
        if (hasCheckouts) {
          setErrors({ checkoutPath: 'This Checkout is busy with another Mission' });
          void checkouts.refetch();
        } else {
          setErrors({ workspace: 'The folder is busy with another Mission' });
        }
      } else {
        setErrors({ assembly: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      setStarting(false);
    }
  };

  const formError = FORM_FIELDS.map((field) => errors[field]).find(Boolean);
  const field = (name: string) => `${id}-${name}`;

  return (
    <main className="flex flex-col gap-5 px-4 pt-4 pb-10" data-testid="start-screen">
      <header className="flex flex-col gap-1">
        <RemoteLink
          to="/"
          className="text-muted-foreground -ml-1 inline-flex items-center gap-0.5 self-start text-sm no-underline"
        >
          <ChevronLeft aria-hidden="true" className="size-4" /> Missions
        </RemoteLink>
        <h1 className="m-0 text-2xl font-bold tracking-[-0.03em]">Start a Mission</h1>
      </header>
      {options.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : options.isError ? (
        <p className="text-destructive m-0 text-sm" role="alert">
          The Projects cannot be read: {options.error.message}
        </p>
      ) : (
        <form
          className="flex max-w-xl flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!starting) void start();
          }}
        >
          <Field label="Project" htmlFor={field('project')} error={errors.project}>
            <NativeSelect
              id={field('project')}
              value={projectName}
              onChange={(e) => chooseProject(e.target.value)}
              aria-invalid={errors.project ? true : undefined}
            >
              <option value="" disabled>
                Pick a Project
              </option>
              {options.data.projects.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {project && (
            <Field label="Assembly" htmlFor={field('assembly')}>
              <NativeSelect
                id={field('assembly')}
                value={assemblyName}
                onChange={(e) => setAssemblyName(e.target.value)}
                aria-invalid={errors.assembly ? true : undefined}
              >
                <option value="" disabled>
                  {project.assemblies.length === 0
                    ? 'No Assembly of this Project can be launched'
                    : 'Pick an Assembly'}
                </option>
                {project.assemblies.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.title}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Tabs value={taskKind} onValueChange={(v) => setTaskKind(v as MissionTask['kind'])}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Task</Label>
              <TabsList aria-label="How the Task is given">
                <TabsTrigger value="text">Text</TabsTrigger>
                <TabsTrigger value="path">Path on the Base</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="text" className="pt-2">
              <Field label="Task text" htmlFor={field('task-text')} error={errors.taskText}>
                <Textarea
                  id={field('task-text')}
                  value={taskText}
                  onChange={(e) => setTaskText(e.target.value)}
                  rows={6}
                  placeholder="What has to be done."
                  aria-invalid={errors.taskText ? true : undefined}
                />
              </Field>
            </TabsContent>
            <TabsContent value="path" className="pt-2">
              <Field
                label="Task location"
                htmlFor={field('task-path')}
                error={errors.taskPath}
                hint="A file or folder that already lies on the Base."
              >
                <Input
                  id={field('task-path')}
                  value={taskPath}
                  onChange={(e) => setTaskPath(e.target.value)}
                  placeholder="/absolute/path/to/task-folder-or-file"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={errors.taskPath ? true : undefined}
                />
              </Field>
            </TabsContent>
          </Tabs>
          {hasCheckouts && (
            <Field label="Checkout" htmlFor={field('checkout')} error={errors.checkoutPath}>
              {checkouts.isError ? (
                <p className="text-destructive m-0 text-sm" role="alert">
                  The Checkouts cannot be read: {checkouts.error.message}
                </p>
              ) : (
                <NativeSelect
                  id={field('checkout')}
                  value={checkoutPath}
                  onChange={(e) => setCheckoutPath(e.target.value)}
                  aria-invalid={errors.checkoutPath ? true : undefined}
                >
                  <option value="" disabled>
                    Pick a Checkout
                  </option>
                  {(checkouts.data ?? []).map((c) => (
                    <CheckoutOption key={c.path} checkout={c} />
                  ))}
                </NativeSelect>
              )}
            </Field>
          )}
          <Field label="Title (optional)" htmlFor={field('title')} error={errors.title}>
            <Input
              id={field('title')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={MISSION_TITLE_MAX_LENGTH}
              aria-invalid={errors.title ? true : undefined}
            />
          </Field>
          <Field
            label="Work Item ID (optional)"
            htmlFor={field('work-item')}
            error={errors.workItemId}
          >
            <Input
              id={field('work-item')}
              value={workItemId}
              onChange={(e) => setWorkItemId(e.target.value)}
              autoCapitalize="off"
              aria-invalid={errors.workItemId ? true : undefined}
            />
          </Field>
          {formError && (
            <p className="text-destructive m-0 text-sm" role="alert" data-testid="form-error">
              {formError}
            </p>
          )}
          <Button type="submit" className="self-start" disabled={starting}>
            <Rocket aria-hidden="true" /> {starting ? 'Starting…' : 'Start'}
          </Button>
        </form>
      )}
    </main>
  );
}
