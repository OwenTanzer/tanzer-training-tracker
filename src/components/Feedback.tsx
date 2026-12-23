import { useRef, useState } from 'react';
import { useSession } from '../lib/auth';
import { ApiError, submitFeedback } from '../lib/api';

export function Feedback({ recovery = false }: { recovery?: boolean }) {
  const session = useSession();
  if (!session) return null;
  return <ReportForm key={session.instructorId} token={session.token} recovery={recovery} />;
}

function ReportForm({ token, recovery }: { token: string; recovery: boolean }) {
  const [state, setState] = useState<'idle' | 'sending' | 'saved' | 'failed' | 'limited'>('idle');
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const busy = state === 'sending';
  const [opened, setOpened] = useState(false);

  return (
    <details onToggle={event => { if (event.currentTarget.open) setOpened(true); }} className="mx-auto w-full max-w-lg rounded-lg bg-sky-50 text-left text-sky-950 dark:bg-sky-950 dark:text-sky-50">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">User Feedback &amp; Bug Reports</summary>
      {opened && <form className="px-4 pb-4" onChange={() => setState('idle')} onSubmit={async event => {
        event.preventDefault();
        if (busy) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        const description = String(data.get('description')).trim();
        const field = form.elements.namedItem('description') as HTMLTextAreaElement;
        if (!description) {
          field.setCustomValidity('Please describe what happened.');
          field.reportValidity();
          return;
        }
        const kind = data.get('kind') === 'bug' ? 'bug' : 'feedback';
        const screen = data.has('screen') ? (recovery ? 'recovery' : 'tracker') : undefined;
        const payload = JSON.stringify([kind, description, screen]);
        setState('sending');
        try {
          if (attempt.current?.payload !== payload) attempt.current = { payload, id: crypto.randomUUID() };
          await submitFeedback(token, { id: attempt.current.id, kind, description, screen });
          attempt.current = null;
          form.reset();
          setState('saved');
        } catch (error) {
          setState(error instanceof ApiError && error.status === 429 ? 'limited' : 'failed');
        }
      }}>
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <label className="block">Type
            <select name="kind" defaultValue={recovery ? 'bug' : 'feedback'} className="block w-full rounded border bg-white p-2 text-base text-gray-900">
              <option value="feedback">Feedback</option>
              <option value="bug">Bug report</option>
            </select>
          </label>
          <label className="block">What happened or could be better?
            <textarea name="description" required maxLength={2000} rows={4}
              onInput={event => event.currentTarget.setCustomValidity('')}
              className="block w-full rounded border bg-white p-2 text-base text-gray-900" />
          </label>
          <p className="text-sm">Leave out names, passcodes and training details.</p>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="screen" /> Include screen type ({recovery ? 'recovery' : 'tracker'})
          </label>
          <button className="min-h-11 w-full rounded bg-sky-700 px-3 font-semibold text-white disabled:opacity-70">
            {busy ? 'Sending…' : state === 'failed' ? 'Retry report' : 'Send report'}
          </button>
        </fieldset>
        <p role="status" className="mt-2 text-sm font-medium">
          {state === 'saved' && 'Report saved. Thank you!'}
          {state === 'failed' && 'We couldn’t confirm the save. Check your connection and retry before leaving this page.'}
          {state === 'limited' && 'Report limit reached. Try again in an hour.'}
        </p>
      </form>}
    </details>
  );
}
