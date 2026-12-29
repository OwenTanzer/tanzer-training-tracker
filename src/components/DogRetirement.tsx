import { useState } from 'react';
import { updateDog, useUnstoredDogFields } from '../data/store';
import { isRetired, retirementChange } from '../lib/retirement';
import type { Dog } from '../types';

export function DogRetirement({ dog }: { dog: Dog }) {
  const [editing, setEditing] = useState(false);
  const unstored = useUnstoredDogFields(dog.id, { retirements: dog.retirements });
  const retired = isRetired(dog);
  const records = dog.retirements ?? [];
  const current = retired ? records.at(-1) : null;
  const past = records.filter((record) => record.restoredAt);
  const action = retired ? 'Restore dog' : 'Retire dog';
  const button = 'min-h-11 rounded-lg border px-4 font-medium';

  function save(reason?: string) {
    updateDog(dog.id, retirementChange(dog, new Date().toISOString(), reason));
    setEditing(false);
  }

  return (
    <section aria-label="Retirement" className="space-y-2 text-sm [overflow-wrap:anywhere]">
      <div role="status">
        {current && (
          <div className="rounded-lg bg-sky-50 p-3 dark:bg-sky-950">
            <strong>Retired · {new Date(current.retiredAt).toLocaleDateString()}</strong>
            {current.reason && <p className="whitespace-pre-wrap">{current.reason}</p>}
          </div>
        )}
      </div>
      {unstored && <p role="alert">Retirement change unconfirmed. Keep this page open and check sync.</p>}
      {editing && !retired ? (
        <form className="space-y-3 rounded-lg border p-3" onSubmit={(event) => {
          event.preventDefault();
          save(String(new FormData(event.currentTarget).get('reason') ?? ''));
        }}>
          <p>Move {dog.name} to Retired dogs? You can restore this dog anytime. Logs, photos and training results stay in place.</p>
          <label className="block">
            Retirement reason (optional)
            <textarea autoFocus name="reason" rows={3} className="mt-1 block w-full rounded border bg-transparent p-2 text-base" />
          </label>
          <p>The reason stays in this account’s retirement history after restoration.</p>
          <div className="flex flex-wrap gap-2">
            <button className={button} type="button" onClick={() => setEditing(false)}>Cancel</button>
            <button className={button + ' bg-sky-700 text-white'} type="submit">Confirm retirement</button>
          </div>
        </form>
      ) : (
        <button className={button} type="button" onClick={() => retired ? save() : setEditing(true)}>{action}</button>
      )}
      {past.length > 0 && (
        <details>
          <summary className="cursor-pointer py-3">Past retirements ({past.length})</summary>
          {past.map((record, index) => (
            <div key={index} className="py-2">
              Retired {new Date(record.retiredAt).toLocaleDateString()} · Restored {new Date(record.restoredAt!).toLocaleDateString()}
              {record.reason && <p className="whitespace-pre-wrap">{record.reason}</p>}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
