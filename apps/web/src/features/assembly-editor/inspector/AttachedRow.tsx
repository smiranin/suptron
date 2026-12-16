import { Button } from '@suptron/ui/components/button';
import { cn } from '@suptron/ui/lib/utils';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

/** The frame of one row: its title, move up and down, remove, and its fields. */
export function AttachedRow({
  testId,
  label,
  title,
  index,
  count,
  onMove,
  onRemove,
  focused,
  children,
}: {
  testId: string;
  label: string;
  title: string;
  index: number;
  count: number;
  onMove(toIndex: number): void;
  onRemove(): void;
  focused: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focused]);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      data-testid={testId}
      data-focused={focused || undefined}
      className={cn(
        'border-border flex flex-col gap-3 rounded-lg border p-3',
        focused && 'ring-primary ring-2',
      )}
    >
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate font-mono text-sm font-semibold">{title}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Move ${label} up`}
          disabled={index === 0}
          onClick={() => onMove(index - 1)}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Move ${label} down`}
          disabled={index === count - 1}
          onClick={() => onMove(index + 1)}
        >
          <ArrowDown aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remove ${label}`}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      {children}
    </div>
  );
}

/** A copy of `items` with the item at `from` moved to `to`, which is kept within the list. */
export function movedItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(Math.min(Math.max(0, to), next.length), 0, item!);
  return next;
}
