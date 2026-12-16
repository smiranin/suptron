import type { SlotQuestionFile } from '@suptron/runtime/browser';
import { Button } from '@suptron/ui/components/button';
import { Label } from '@suptron/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@suptron/ui/components/select';
import { Textarea } from '@suptron/ui/components/textarea';
import { Plus } from 'lucide-react';
import { AttachedRow, movedItem } from './AttachedRow';

/**
 * The Slot Questions of one Side Slot (`owner`): per row the Slot asked and the text of the
 * question. `slots` are the Slots a question may name, the parent Slot last; every change hands
 * the whole new list to `onChange`.
 */
export function SlotQuestionsField({
  owner,
  items,
  slots,
  onChange,
}: {
  owner: string;
  items: readonly SlotQuestionFile[];
  slots: readonly string[];
  onChange(items: SlotQuestionFile[]): void;
}) {
  const patchAt = (index: number, patch: Partial<SlotQuestionFile>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <div className="flex flex-col gap-2">
      {items.map((question, index) => {
        const label = `Slot Question ${index + 1} of ${owner}`;
        const id = `${owner}-slot-question-${index}`;
        return (
          <AttachedRow
            key={index}
            testId="slot-question-row"
            label={label}
            title={question.slot === '' ? `Question ${index + 1}` : `To ${question.slot}`}
            index={index}
            count={items.length}
            onMove={(to) => onChange(movedItem(items, index, to))}
            onRemove={() => onChange(items.filter((_, i) => i !== index))}
            focused={false}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-slot`}>Slot asked</Label>
              <Select value={question.slot} onValueChange={(slot) => patchAt(index, { slot })}>
                <SelectTrigger
                  id={`${id}-slot`}
                  aria-label={`Slot asked: ${label}`}
                  className="w-full"
                >
                  <SelectValue placeholder="Pick a Slot" />
                </SelectTrigger>
                <SelectContent>
                  {/* A Slot the file names but no longer may stays listed, so the select shows what the file says. */}
                  {question.slot !== '' && !slots.includes(question.slot) && (
                    <SelectItem value={question.slot}>{question.slot} (not available)</SelectItem>
                  )}
                  {slots.map((slot) => (
                    <SelectItem key={slot} value={slot}>
                      {slot}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-text`}>Question</Label>
              <Textarea
                id={`${id}-text`}
                aria-label={`Text: ${label}`}
                value={question.text}
                onChange={(e) => patchAt(index, { text: e.target.value })}
              />
            </div>
          </AttachedRow>
        );
      })}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...items, { slot: slots.at(-1) ?? '', text: '' }])}
        >
          <Plus aria-hidden="true" /> Add Slot Question
        </Button>
      </div>
    </div>
  );
}
