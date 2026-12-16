import type { Question } from '@suptron/runtime/browser';
import { Button } from '@suptron/ui/components/button';
import { Checkbox } from '@suptron/ui/components/checkbox';
import { Input } from '@suptron/ui/components/input';
import { Label } from '@suptron/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@suptron/ui/components/radio-group';
import { ChevronLeft, ChevronRight, Send } from 'lucide-react';
import { useState } from 'react';
import { missionsApi } from '../../api/missions';
import { answersOf, type Draft } from '../../features/missions/panel/QuestionForm';

const EMPTY_DRAFT: Draft = { chosen: [], other: '' };

/** One option of a question, with its description under the label. */
function OptionLabel({
  htmlFor,
  label,
  description,
}: {
  htmlFor: string;
  label: string;
  description?: string | undefined;
}) {
  return (
    <Label htmlFor={htmlFor} className="flex flex-col items-start gap-0.5 py-1">
      <span>{label}</span>
      {description && (
        <span className="text-muted-foreground text-xs font-normal">{description}</span>
      )}
    </Label>
  );
}

/** The options of one question: one choice, or several when the question allows it. */
function Options({
  question,
  index,
  draft,
  onChange,
}: {
  question: Question;
  index: number;
  draft: Draft;
  onChange: (chosen: string[]) => void;
}) {
  if (question.multiSelect) {
    return (
      <div className="flex flex-col gap-1">
        {question.options.map((o) => {
          const id = `answer-${index}-${o.label}`;
          return (
            <div key={o.label} className="flex items-start gap-2">
              <Checkbox
                id={id}
                className="mt-1.5"
                checked={draft.chosen.includes(o.label)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...draft.chosen, o.label]
                      : draft.chosen.filter((c) => c !== o.label),
                  )
                }
              />
              <OptionLabel htmlFor={id} label={o.label} description={o.description} />
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <RadioGroup value={draft.chosen[0] ?? ''} onValueChange={(value) => onChange([value])}>
      {question.options.map((o) => {
        const id = `answer-${index}-${o.label}`;
        return (
          <div key={o.label} className="flex items-start gap-2">
            <RadioGroupItem id={id} value={o.label} className="mt-1.5" />
            <OptionLabel htmlFor={id} label={o.label} description={o.description} />
          </div>
        );
      })}
    </RadioGroup>
  );
}

/**
 * The answer to a Human Checkpoint, at the bottom of the panel of the Slot that asked. The
 * questions come one at a time; Send is offered only when every question has an answer, and all
 * answers go in one request. A refusal (answered elsewhere meanwhile) stands in the form.
 */
export function AnswerForm({
  missionId,
  questionId,
  questions,
}: {
  missionId: string;
  questionId: string;
  questions: Question[];
}) {
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const question = questions[index];
  if (!question) return null;
  const draft = drafts[question.question] ?? EMPTY_DRAFT;
  const update = (patch: Partial<Draft>) =>
    setDrafts((d) => ({
      ...d,
      [question.question]: { ...EMPTY_DRAFT, ...d[question.question], ...patch },
    }));
  const answers = answersOf(questions, drafts);
  const complete = questions.every((q) => answers[q.question] !== '');
  const last = index === questions.length - 1;
  const otherId = `answer-${index}-other`;

  const send = async () => {
    setSending(true);
    setRefusal(null);
    try {
      await missionsApi.answer(missionId, questionId, answers);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3"
      data-testid="answer-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (complete && !sending) void send();
      }}
    >
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="flex w-full items-center justify-between gap-2 text-xs font-bold tracking-wider uppercase">
          <span>{question.header}</span>
          {questions.length > 1 && (
            <span
              className="text-muted-foreground font-normal normal-case"
              data-testid="question-count"
            >
              Question {index + 1} of {questions.length}
            </span>
          )}
        </legend>
        <p className="m-0 text-sm break-words">{question.question}</p>
        <Options
          question={question}
          index={index}
          draft={draft}
          onChange={(chosen) => update({ chosen })}
        />
        <div className="flex flex-col gap-1">
          <Label htmlFor={otherId} className="text-muted-foreground text-xs">
            Own answer
          </Label>
          <Input
            id={otherId}
            value={draft.other}
            onChange={(e) => update({ other: e.target.value })}
            placeholder="Your own answer"
          />
        </div>
      </fieldset>
      {refusal && (
        <p className="text-destructive m-0 text-sm" role="alert">
          {refusal}
        </p>
      )}
      <div className="flex items-center gap-2">
        {questions.length > 1 && (
          <Button
            type="button"
            variant="outline"
            disabled={index === 0}
            onClick={() => setIndex((i) => i - 1)}
          >
            <ChevronLeft aria-hidden="true" /> Back
          </Button>
        )}
        {!last && (
          <Button type="button" variant="outline" onClick={() => setIndex((i) => i + 1)}>
            Next <ChevronRight aria-hidden="true" />
          </Button>
        )}
        <Button type="submit" className="ml-auto" disabled={!complete || sending}>
          <Send aria-hidden="true" /> {sending ? 'Sending…' : 'Send'}
        </Button>
      </div>
    </form>
  );
}
