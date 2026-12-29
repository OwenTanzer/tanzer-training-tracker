import { useState } from 'react';
import { localSessionDate } from '../../shared/sessionDate';
import { updateDog, useCurrentLocalDate, useSyncStatus, useUnstoredDogFields } from '../data/store';
import { isCurrentlyAssigned } from '../lib/dailyWork';
import type { Dog } from '../types';

export function SkipToday({ dog, skipped, compact = false }: { dog: Dog; skipped: boolean; compact?: boolean }) {
  if (!skipped && !isCurrentlyAssigned(dog)) return null;
  const action = skipped ? 'Undo skip' : 'Skip today';
  return (
    <button
      type="button"
      aria-label={`${action} for ${dog.name}`}
      className={compact
        ? 'w-20 shrink-0 bg-indigo-700 px-2 text-sm font-medium text-white'
        : 'min-h-11 rounded-lg border px-3 text-sm font-medium'}
      onClick={() => {
        // Undo must never turn into a new skip if midnight passed mid-tap.
        updateDog(dog.id, { skippedDate: skipped ? null : localSessionDate() });
      }}
    >
      {action}
    </button>
  );
}

export function DogNotice({ dog }: { dog: Dog }) {
  const [draft, setDraft] = useState<string | null>(null);
  const status = useSyncStatus();
  const unstored = useUnstoredDogFields(dog.id, { warning: dog.warning, skippedDate: dog.skippedDate });
  const today = useCurrentLocalDate();
  const skipped = dog.skippedDate === today;

  function save(warning: string | null) {
    // updateDog returns device persistence, while the server write is async.
    if (warning !== dog.warning) updateDog(dog.id, { warning });
    setDraft(null);
  }

  return (
    <section aria-label="Profile warning and daily work" className="space-y-2 text-sm">
      {dog.warning && (
        <div role="note" className="rounded-lg border-2 border-red-600 bg-red-50 p-3 text-red-950 dark:bg-red-950 dark:text-red-50">
          <strong>⚠ Profile warning</strong>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{dog.warning}</p>
        </div>
      )}
      {draft === null ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="min-h-11 rounded-lg border px-3 font-medium"
            onClick={() => setDraft(dog.warning ?? '')}>
            {dog.warning ? 'Edit warning' : 'Add warning'}
          </button>
          <SkipToday dog={dog} skipped={skipped} />
        </div>
      ) : (
        <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          if (draft.trim()) save(draft.trim());
        }}>
          <label className="block">
            Profile warning
            <textarea autoFocus rows={2} value={draft} onChange={e => setDraft(e.target.value)}
              className="block w-full rounded border bg-transparent p-2 text-base" />
          </label>
          <p>Shown on this profile only. This does not add a log to Flagged Logs.</p>
          <div className="flex flex-wrap gap-2">
            <button className="min-h-11 rounded bg-red-700 px-3 text-white disabled:opacity-50" disabled={!draft.trim()}>Save warning</button>
            <button className="min-h-11 px-2" type="button" onClick={() => setDraft(null)}>Cancel</button>
            {dog.warning && (
              <button className="min-h-11 px-2 underline" type="button" onClick={() => {
                if (confirm('Clear this profile warning?')) save(null);
              }}>Clear warning</button>
            )}
          </div>
        </form>
      )}
      {unstored && (status === 'syncing' ? (
        <p role="status">Saving profile to server. No device copy yet. Keep this page open.</p>
      ) : (
        <p role="alert">Profile save unconfirmed. Keep this page open and check sync.</p>
      ))}
      <p role="status">{skipped && 'Skipped today. Needs Attention resumes at local midnight.'}</p>
    </section>
  );
}
