import { Feedback } from './Feedback';
import { useState } from 'react';
import { deferSyncRecovery, resumeSyncRecovery, useDeferredPreview, useDeviceWriteFailed, useStorageErrorServerMatch, useActiveDocumentServerConfirmed, resolveSyncConflict, retrySync, useSyncConflicts, useSyncStatus } from '../data/store';
import type { Conflict } from '../lib/sync';

function versionLabel(value: unknown): string {
  if (value === undefined) return 'Deleted';
  if (value === null || typeof value !== 'object') return String(value);
  const record = value as Record<string, unknown>;
  return String(record.name ?? record.title ?? record.sessionDate ?? record.notes ?? 'Saved record');
}
function Version({ value }: { value: unknown }) {
  if (value === undefined) return <p>This version deletes the record.</p>;
  if (value === null || typeof value !== 'object') return <p>{String(value)}</p>;
  return <dl className="space-y-2 text-sm">
    {Object.entries(value).filter(([key]) => key !== 'id').map(([key, v]) => <div key={key}>
      <dt className="font-medium capitalize">{key.replace(/([A-Z])/g, ' $1')}</dt>
      <dd className="whitespace-pre-wrap break-words">{v === null ? 'None' : typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v)}</dd>
    </div>)}
  </dl>;
}
export function SyncRecovery() {
  const conflicts = useSyncConflicts();
  const status = useSyncStatus();
  const [choice, setChoice] = useState<{ side: 'local' | 'remote'; conflict: Conflict } | null>(null);
  const [message, setMessage] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const conflict = conflicts[0];
  if (!conflict) return null;
  const currentChoice = choice?.conflict === conflict ? choice.side : null;
  const fields = conflict.profileFields?.map(k => k.replace(/([A-Z])/g, ' $1').toLowerCase()).join(', ');
  const deviceRecovery = conflict.source === 'device';
  return <main className="mx-auto max-w-2xl space-y-4 p-4">
    <h1 className="text-xl font-semibold">Your changes need attention</h1>
    <Feedback recovery />
    <section className="space-y-2 rounded border border-sky-300 p-3">
      <button disabled={continuing} className="rounded bg-sky-600 px-4 py-3 font-medium text-white disabled:opacity-50" onClick={async () => {
        setContinuing(true);
        const continued = await deferSyncRecovery();
        if (!continued) setMessage('Your account changed. Open the app again.');
        setContinuing(false);
      }}>{continuing ? 'Opening app…' : 'Continue to app'}</button>
      <p className="text-sm">Open the app using the last server data already loaded. Every earlier unsynced change is set aside for later review. You can continue even if device storage or the network is unavailable.</p>
    </section>
    <p>{deviceRecovery ? 'Compare the earlier copy with the current version before choosing.' : 'This record changed in two different ways. Review both versions before choosing.'}</p>
    {status === 'storage-error' && <p role="status" className="text-sm text-amber-700">Device storage is unavailable. You can still continue into the app.</p>}
    {message && <p role="status">{message}</p>}
    <button disabled={retrying} className="rounded border px-3 py-2" onClick={() => { setRetrying(true); void retrySync().finally(() => setRetrying(false)); }}>Retry recovery</button>
    <p className="font-medium">{versionLabel(conflict.local ?? conflict.remote)} · {conflicts.length} remaining</p>
    {fields && <p>Only these fields differ between the choices — {fields}. Other current details stay in place.</p>}
    {conflict.earlierBlocked && <p role="alert">The earlier copy can’t be applied safely. Continue to the app to keep both copies for later, or choose the current version to give up the earlier edits to this dog.</p>}
    {conflict.deletionBlocked && <p>New or changed records still depend on this item. Keep it here so those records remain accessible; you can review and remove them in the app afterward.</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {(['local', 'remote'] as const).map(side => <section key={side} className="min-w-0 rounded-xl border p-3">
        <h2 className="mb-3 font-semibold">{deviceRecovery ? (side === 'local' ? 'Earlier version' : 'Current version') : (side === 'local' ? 'This device’s version' : 'Server version')}</h2>
        <div className="max-h-72 overflow-auto"><Version value={conflict[side]} /></div>
        <button disabled={(side === 'local' && conflict.earlierBlocked) || (conflict.deletionBlocked && conflict[side] === undefined)} onClick={() => setChoice({ side, conflict })} className="mt-3 rounded bg-sky-600 px-3 py-2 text-white">Use this version</button>
      </section>)}
    </div>
    {choice && !currentChoice && <p role="status">The versions changed. Review them again before choosing.</p>}
    {currentChoice && <div className="space-y-2 rounded border p-3">
      {fields ? <p>Use the {currentChoice === 'local' ? 'earlier' : 'current'} values for {fields}? All other current fields will stay the same.</p> :
      <p>Keep {deviceRecovery ? (currentChoice === 'local' ? 'the earlier' : 'the current') : (currentChoice === 'local' ? 'this device’s' : 'the server')} version? The competing version will not be used for this record.</p>}
      <button className="rounded bg-sky-600 px-3 py-2 text-white" onClick={() => { const stored = resolveSyncConflict(0, currentChoice, conflict); setChoice(null); if (!stored) setMessage('The choice was not stored. Both versions remain available. Continue to the app now, or retry recovery later.'); }}>Confirm choice</button>
      <button className="ml-3 px-3 py-2" onClick={() => setChoice(null)}>Cancel</button>
    </div>}
  </main>;
}
export function SyncIndicator() {
  const status = useSyncStatus();
  const serverConfirmed = useActiveDocumentServerConfirmed();
  const labels = {
    idle: '', synced: 'Saved to server', syncing: 'Syncing…', pending: 'Saved on this device · awaiting sync',
    rejected: 'Server declined this save. Check your edits.',
    conflict: 'Changes need attention', 'storage-error': 'Not saved on this device · keep this page open', auth: 'Sign in to sync saved changes',
  };
  const deviceFailed = useDeviceWriteFailed();
  const liveMatch = useStorageErrorServerMatch();
  const storageOnly = status === 'storage-error' && serverConfirmed;
  const refreshOnly = status === 'pending' && serverConfirmed;
  const deviceLabels = {
    confirmed: 'Current changes saved to server · device copy unavailable',
    cached: 'Device copy unavailable · keep this page open and reconnect',
    uploading: 'Syncing… No device copy · keep this page open',
    refresh: 'Couldn’t refresh · no current edits waiting',
  };
  const label = storageOnly ? (liveMatch ? deviceLabels.confirmed : deviceLabels.cached)
    : status === 'syncing' && deviceFailed ? deviceLabels.uploading
    : refreshOnly ? deviceLabels.refresh : labels[status];
  const retryable = ['pending', 'storage-error'].includes(status);
  // Reserve the longest status at the actual font size and viewport width.
  // Changing a sync label or showing Retry must never move the training list.
  const possibleLabels = [...Object.values(labels), ...Object.values(deviceLabels)];
  return <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-2 text-xs dark:border-gray-700">
    <div className="grid min-w-0 flex-1">
      {possibleLabels.map(text => <span key={text} aria-hidden="true" className="invisible col-start-1 row-start-1">{text || '\u00a0'}</span>)}
      <span role="status" className="col-start-1 row-start-1">{label}</span>
    </div>
    <button disabled={!retryable} tabIndex={retryable ? 0 : -1} aria-hidden={!retryable} className={`w-20 shrink-0 underline ${retryable ? '' : 'invisible'}`} onClick={() => void retrySync()}>
      {storageOnly ? 'Retry storage' : refreshOnly ? 'Refresh' : 'Retry sync'}
    </button>
  </div>;
}
// A full-width strip under the header: the header row is already at its width
// budget on a 320px phone, and a status-line button there wrapped to four lines.
function Comparison({ change }: { change: Conflict }) {
  return <details className="my-2 break-words">
    <summary>{change.collection} · {versionLabel(change.local ?? change.remote)}</summary>
    <h3 className="font-semibold">Earlier version</h3>
    <Version value={change.local} />
    <h3 className="font-semibold">Current version</h3>
    <Version value={change.remote} />
  </details>;
}

export function DeferredRecoveryBanner() {
  const preview = useDeferredPreview();
  const deviceFailed = useDeviceWriteFailed();
  const status = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!preview || preview.kind === 'matched') return null;
  if (preview.kind === 'unreadable') return <p role="alert" className="p-3">
    Earlier changes couldn’t be read. Keep this page open and contact support.
  </p>;

  async function openReview() {
    if (!preview || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const opened = await resumeSyncRecovery(preview);
      setFailed(!opened);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const compare = preview.kind === 'conflict';
  const button = 'min-h-11 rounded border border-current px-3 font-medium disabled:opacity-60';
  return <div className="space-y-2 border-b border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100">
    <p>Earlier changes need separate review.</p>
    {deviceFailed && <p role="alert">Keep this page open to protect earlier changes until device storage works again.</p>}
    <button type="button" className={button} disabled={busy}
      onClick={() => compare ? void openReview() : setExpanded(!expanded)}>
      {busy ? 'Opening review…' : expanded && !compare ? 'Close review' : 'Review earlier changes'}
    </button>
    {failed && <div role="alert">
      {status === 'storage-error'
        ? 'Device storage is unavailable. Compare the copies below. Keep this page open and retry after freeing space.'
        : 'Couldn’t start review. Check the current copies and try again.'}
    </div>}
    {failed && preview.kind === 'conflict' && <Comparison change={preview.conflict} />}
    {expanded && preview.kind === 'changes' && <div>
      <p>Applying these changes will update the current records and start syncing.</p>
      {preview.changes.map((change, i) => <Comparison key={i} change={change} />)}
      <button type="button" className={button} disabled={busy} onClick={() => void openReview()}>Apply earlier changes</button>
    </div>}
  </div>;
}
