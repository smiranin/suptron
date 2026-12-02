import { Button } from '@suptron/ui/components/button';
import { Label } from '@suptron/ui/components/label';
import { Textarea } from '@suptron/ui/components/textarea';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { missionsApi } from '../../api/missions';

/** An optional note and Retry for a Mission in Needs Attention; a refusal stands in the form. */
export function RetryForm({ missionId }: { missionId: string }) {
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const retry = async () => {
    setSending(true);
    setRefusal(null);
    try {
      await missionsApi.retry(missionId, note.trim());
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-2"
      data-testid="retry-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!sending) void retry();
      }}
    >
      <Label htmlFor="remote-retry-note">Note to the agent (optional)</Label>
      <Textarea
        id="remote-retry-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        placeholder="What should the next Attempt do differently?"
      />
      {refusal && (
        <p className="text-destructive m-0 text-sm" role="alert">
          {refusal}
        </p>
      )}
      <Button type="submit" className="self-end" disabled={sending}>
        <RotateCcw aria-hidden="true" /> {sending ? 'Retrying…' : 'Retry'}
      </Button>
    </form>
  );
}
