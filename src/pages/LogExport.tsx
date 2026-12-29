import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { localSessionDate } from '../../shared/sessionDate';
import { getStoreIdentity, getSyncState } from '../data/store';
import { fetchData, getAccount, getToken } from '../lib/api';
import { useSession, type Session } from '../lib/auth';
import { exportSource, makeLogExport, validRange } from '../lib/logExport';

type Source = ReturnType<typeof exportSource>;

async function readSource(session: Session) {
  const { token, instructorId } = session;
  if (!token || !instructorId || (await getAccount(token)).instructorId !== instructorId) throw new Error('Account changed');
  const { blob } = await fetchData(token);
  if (getToken() !== token) throw new Error('Session changed');
  return exportSource(blob, instructorId);
}

function download(json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'training-logs.json';
  document.body.appendChild(link);
  try { link.click(); } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

const input = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-gray-400 bg-transparent px-3 text-base dark:bg-gray-900';
const action = 'min-h-11 rounded-lg bg-sky-700 px-4 py-2 font-medium text-white disabled:opacity-50';

export function LogExport() {
  const session = useSession();
  return session && <ExportForm key={session.instructorId} session={session} />;
}

function ExportForm({ session }: { session: Session }) {
  const [source, setSource] = useState<Source | null>(null);
  const [choice, setChoice] = useState('');
  const [from, setFrom] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() - 29);
    return localSessionDate(date);
  });
  const [through, setThrough] = useState(() => localSessionDate());
  const [notes, setNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const lifetime = useRef<AbortSignal | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    lifetime.current = signal;
    setSource(null);
    setChoice('');
    setNotes(false);
    setNotice('');
    setBusy(false);
    readSource(session).then(data => {
      if (!signal.aborted) setSource(data);
    }).catch(() => {
      if (!signal.aborted) setNotice('Couldn’t verify saved logs. Check your connection and sign-in.');
    });
    return () => controller.abort();
  }, [session, attempt]);

  const selected = choice === 'all' ? null : source?.dogs[Number(choice) - 1]?.[0];
  const valid = validRange(from, through);
  const scope = selected !== undefined && valid ? { dog: selected, from, through, notes } : null;
  const preview = source && scope ? makeLogExport(source, scope) : null;
  const json = JSON.stringify(preview, null, 2);

  async function save() {
    if (!scope || !preview?.sessions.length || busy) return;
    const signal = lifetime.current;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setNotice('');
    try {
      const owner = getStoreIdentity();
      const fresh = await readSource(session);
      if (signal.aborted) return;
      const current = getStoreIdentity();
      if (getToken() !== session.token || current.instructorId !== session.instructorId ||
          current.generation !== owner.generation) throw new Error('Session changed');
      if (getSyncState().status !== 'synced') {
        setNotice('Finish syncing current edits before downloading. Only saved logs can be included.');
        return;
      }
      if (JSON.stringify(makeLogExport(fresh, scope), null, 2) !== json ||
          JSON.stringify(fresh.dogs) !== JSON.stringify(source?.dogs)) {
        setSource(fresh);
        setChoice('');
        setNotes(false);
        setNotice('Your saved logs changed. Select a dog and check the new preview before downloading.');
        return;
      }
      download(json);
      setNotice('Download requested. Check your downloads before sharing the file.');
    } catch {
      if (!signal.aborted) {
        setSource(null);
        setNotes(false);
        setNotice('Couldn’t verify or download the file. Check your connection and sign-in.');
      }
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return <main className="mx-auto max-w-lg space-y-4 p-4">
    <Link className="text-sm text-sky-700 underline dark:text-sky-300" to="/settings">← Settings</Link>
    <h1 className="text-2xl font-semibold">Export training logs</h1>
    <p>Download a JSON file to review and share yourself. Nothing is sent to anyone.</p>
    <p className="text-sm">Only your saved, shared logs with a recorded author and session date qualify. Private logs, red flags and drafts stay out. The file uses dog aliases and omits photos and locations.</p>
    {!source && (notice ? <button className={action} onClick={() => setAttempt(n => n + 1)}>Try again</button> : <p>Checking saved logs…</p>)}
    {source && (!source.dogs.length ? <p>No eligible logs found.</p> : <>
      <fieldset disabled={busy} className="min-w-0 space-y-3" onChange={() => setNotice('')}>
        <label className="block font-medium">Dog
          <select className={input} value={choice} onChange={e => { setChoice(e.target.value); setNotes(false); }}>
            <option value="">Choose a dog</option>
            {source.dogs.map(([id, name], i) => <option key={id} value={i + 1}>{name} (#{i + 1})</option>)}
            <option value="all">All eligible dogs</option>
          </select>
        </label>
        <label className="block">From<input type="date" className={input} value={from} onChange={e => { setFrom(e.target.value); setNotes(false); }} /></label>
        <label className="block">Through (inclusive)<input type="date" className={input} value={through} onChange={e => { setThrough(e.target.value); setNotes(false); }} /></label>
        {!valid && <p role="alert">Enter both dates with the start on or before the end.</p>}
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" checked={notes} onChange={e => setNotes(e.target.checked)} /> Include my written notes</label>
        {notes && <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Notes may contain names or private details. Read the entire file preview before sharing.</p>}
      </fieldset>
      {preview && (preview.sessions.length ? <>
        <h2 className="font-semibold">File preview · {preview.sessions.length} {preview.sessions.length === 1 ? 'log' : 'logs'}</h2>
        <pre tabIndex={0} className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-100 p-3 text-sm [overflow-wrap:anywhere] dark:bg-gray-800">{json}</pre>
        <button className={action} onClick={save} disabled={busy}>{busy ? 'Checking logs…' : 'Download JSON'}</button>
      </> : <p>No eligible logs in these dates.</p>)}
    </>)}
    <p role="status">{notice}</p>
  </main>;
}
