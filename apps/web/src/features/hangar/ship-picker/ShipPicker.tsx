import {
  SHIP_COLOURS,
  SHIP_MODELS,
  type ShipColour,
  type UnitShip,
} from '@suptron/runtime/browser';
import { Button } from '@suptron/ui/components/button';
import { cn } from '@suptron/ui/lib/utils';
import { shipFor } from '../../universe/world/ships';

/** The pictures of the ships, drawn by `mise run ship-previews`, by `<Model>_<Colour>`. */
const PREVIEW_URLS = import.meta.glob<string>('./previews/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** The swatch each colour of the pack is shown by. */
const SWATCHES: Record<ShipColour, string> = {
  Blue: '#3b82f6',
  Green: '#22c55e',
  Orange: '#f97316',
  Purple: '#a855f7',
  Red: '#ef4444',
};

/** The address of a ship's picture; a ship with no picture is a mistake of the preview script. */
function previewUrl(ship: UnitShip): string {
  const url = PREVIEW_URLS[`./previews/${ship.model}_${ship.colour}.webp`];
  if (!url) throw new Error(`No picture of the ship ${ship.model} ${ship.colour}`);
  return url;
}

/**
 * The ship a Unit flies in the Mission Universe: a model and a colour, or Automatic, where the
 * ship follows the Unit's ID. A Slot of the Unit starts from this colour; the Universe gives the
 * Unit's other Slots in a Mission the next free colours of the same model.
 */
export function ShipPicker({
  id,
  unitName,
  value,
  onChange,
}: {
  id: string;
  /** The Unit's ID, which gives the ship while none is chosen. */
  unitName: string;
  value: UnitShip | undefined;
  onChange: (ship: UnitShip | undefined) => void;
}) {
  const shown = value ?? shipFor(unitName);
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3" id={id}>
      <div className="flex items-center gap-3">
        <img
          src={previewUrl(shown)}
          alt={`${shown.model}, ${shown.colour}`}
          className="bg-muted size-20 shrink-0 rounded-md"
          data-testid="ship-preview"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">
            {shown.model} · {shown.colour}
          </span>
          <span className="text-muted-foreground text-xs">
            {value ? 'Chosen for this Unit.' : 'Automatic: follows the ID of the Unit.'}
          </span>
        </div>
        {value && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}>
            Automatic
          </Button>
        )}
      </div>
      <div role="radiogroup" aria-label="Ship colour" className="flex flex-wrap gap-2">
        {SHIP_COLOURS.map((colour) => (
          <button
            key={colour}
            type="button"
            role="radio"
            aria-checked={shown.colour === colour}
            aria-label={colour}
            title={colour}
            onClick={() => onChange({ model: shown.model, colour })}
            className={cn(
              'size-7 rounded-full border-2 border-transparent',
              shown.colour === colour && 'border-foreground',
            )}
            style={{ backgroundColor: SWATCHES[colour] }}
          />
        ))}
      </div>
      <div
        role="radiogroup"
        aria-label="Ship model"
        className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2"
      >
        {SHIP_MODELS.map((model) => (
          <button
            key={model}
            type="button"
            role="radio"
            aria-checked={shown.model === model}
            onClick={() => onChange({ model, colour: shown.colour })}
            className={cn(
              'hover:bg-muted flex flex-col items-center gap-1 rounded-md border p-1 text-xs',
              shown.model === model && 'border-foreground bg-muted',
            )}
          >
            <img
              src={previewUrl({ model, colour: shown.colour })}
              alt=""
              className="aspect-square w-full"
              loading="lazy"
            />
            {model}
          </button>
        ))}
      </div>
    </div>
  );
}
