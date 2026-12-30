import { DogNotice } from '../components/DogNotice';
import { DogRetirement } from '../components/DogRetirement';
import { MilestoneOutcomeSelect } from '../components/MilestoneOutcomeSelect';
import { outcomeLabel } from '../lib/outcomeConfig';
import {
  calendarDateAtLocalNoon,
  isFutureSessionDate,
  isValidCalendarDate,
  localSessionDate,
  storedLocalCalendarDate,
} from '../../shared/sessionDate';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { distractionLabel } from '../lib/distractionAnalytics';
import { useSession } from '../lib/auth';
import { DistractionAnalytics } from '../components/DistractionAnalytics';
import { MoveDialog } from '../components/MoveDialog';
import { DailyWorkBadge } from '../components/DailyWorkStatus';
import { PencilIcon, TrashIcon } from '../components/icons';
import { PhaseGroupedPicker } from '../components/PhaseGroupedPicker';
import { PhotoCropDialog } from '../components/PhotoCropDialog';
import { ProgressBar } from '../components/ProgressBar';
import { uploadPhoto } from '../lib/api';
import { filterValidPhaseItemIds } from '../lib/phaseGroups';
import {
  deleteDog,
  deleteMostRecentMilestoneAttempt,
  deleteReport,
  markDogGraduated,
  moveDog,
  reactivateDog,
  recordMilestoneOutcomeAttempt,
  releaseDog,
  removeDogGraduatedStatus,
  setMilestoneOutcome,
  toggleChecklistCompletion,
  toggleChecklistItemFlag,
  toggleDogExcludedFromStats,
  toggleDogMilestoneCompletion,
  toggleReportRedFlag,
  updateDogGraduationDate,
  transferDogToInstructor,
  updateDog,
  updateReport,
  getSyncState,
  getStoreIdentity,
  isReportServerConfirmed,
  useReportServerConfirmed,
  useDeviceWriteFailed,
  waitForReportSync,
  useChecklistItems,
  useDistractionTemplates,
  useDog,
  useDogCompletions,
  useDogMilestoneCompletions,
  useDogMilestoneSessionCounts,
  useDogSkillSessionCounts,
  useDogSessionCountToday,
  useFolder,
  useLocations,
  useMilestoneAttempts,
  useMilestoneTemplates,
  useReportsForDog,
  useSharedReportsForDog,
} from '../data/store';
import {
  DISTRACTION_SEVERITIES,
  PHASES,
  type DistractionSeverity,
  type DistractionTemplate,
  type DogMilestoneCompletion,
  type FinalOutcome,
  type Location,
  type MilestoneTemplate,
  type Phase,
  type TrainingReport,
} from '../types';

type ReportEditDraft = {
  redFlag: boolean;
  locationId: string;
  notes: string;
  sessionDate: string;
  skillIds: string[];
  milestoneIds: string[];
  distractionSeverities: Record<string, DistractionSeverity | ''>;
  dirty: boolean;
  submitted?: TrainingReport;
  newer?: boolean;
};

// Keep unsaved drafts across DogProfile route unmounts in this tab. The owner
// key prevents one signed-in instructor from seeing another's drafts.
const reportDraftCache = new Map<string, Record<string, ReportEditDraft>>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    // The guard stays active while another route is shown. Only the current
    // instructor's drafts can trigger it; another account's cache is ignored.
    let ownerId = '';
    try {
      ownerId = (JSON.parse(localStorage.getItem('abbys-dog-chej:session') ?? 'null') as { instructorId?: string } | null)?.instructorId ?? '';
    } catch { /* No active session. */ }
    if (ownerId && Object.values(reportDraftCache.get(ownerId) ?? {}).some((draft) => draft.dirty)) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function EditReportForm({
  report,
  currentPhase,
  locations,
  distractionTemplates,
  draft,
  onDraftChange,
  onCancel,
}: {
  report: TrainingReport;
  currentPhase: Phase;
  locations: Location[];
  distractionTemplates: DistractionTemplate[];
  draft: ReportEditDraft;
  onDraftChange: (draft: ReportEditDraft) => void;
  onCancel: () => void;
}) {
  const skills = useChecklistItems();
  const milestones = useMilestoneTemplates();
  const { redFlag, locationId, notes, sessionDate, skillIds, milestoneIds, distractionSeverities } = draft;
  const [error, setError] = useState<string | null>(null);

  const [waiting, setWaiting] = useState(false);
  const confirmed = useReportServerConfirmed(draft.submitted ?? null);
  const deviceFailed = useDeviceWriteFailed();
  function changeDraft(change: Partial<ReportEditDraft>) {
    onDraftChange({ ...draft, ...change, dirty: true, newer: !!draft.submitted });
  }

  function toggleSkill(id: string) {
    changeDraft({ skillIds: skillIds.includes(id) ? skillIds.filter((s) => s !== id) : [...skillIds, id] });
  }

  function toggleMilestone(id: string) {
    changeDraft({ milestoneIds: milestoneIds.includes(id) ? milestoneIds.filter((s) => s !== id) : [...milestoneIds, id] });
  }

  function setDistractionSeverity(distractionId: string, severity: DistractionSeverity | '') {
    changeDraft({ distractionSeverities: { ...distractionSeverities, [distractionId]: severity } });
  }

  async function checkSave() {
    setWaiting(true);
    try { await waitForReportSync(); } finally { setWaiting(false); }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (waiting) return;
    setError(null);
    // A lost PUT reply must not manufacture a second edit timestamp.
    if (draft.submitted && !draft.newer) return checkSave();
    if (draft.submitted && !confirmed) {
      // Keep the newer text in the editor while reconciling the exact
      // previous snapshot. Only then can we edit against its revision.
      const owner = getStoreIdentity();
      const form = e.currentTarget;
      await checkSave();
      const key = JSON.stringify([report.dogId, report.id]);
      if (!form.isConnected || !owner.instructorId || getStoreIdentity().generation !== owner.generation ||
          reportDraftCache.get(owner.instructorId)?.[key] !== draft ||
          getSyncState().conflicts.length || !isReportServerConfirmed(draft.submitted)) return;
    }
    const validSkillIds = filterValidPhaseItemIds(skillIds, skills);
    const validMilestoneIds = filterValidPhaseItemIds(milestoneIds, milestones);
    const distractions = Object.entries(distractionSeverities)
      .filter((entry): entry is [string, DistractionSeverity] => entry[1] !== '')
      .map(([distractionId, severity]) => ({ distractionId, severity }));
    if (isFutureSessionDate(sessionDate)) {
      setError('Training logs cannot be dated in the future.');
      return;
    }
    updateReport(report.id, {
      phase: report.phase,
      redFlag,
      locationId: locationId || null,
      notes,
      picture: report.picture,
      skillIds: validSkillIds,
      milestoneIds: validMilestoneIds,
      distractions,
      sessionDate,
    });
    const staged = getSyncState().blob.reports.find(r => r.id === report.id && r.dogId === report.dogId);
    if (!staged) {
      setError('This log is no longer available. Copy your edits before leaving.');
      return;
    }
    onDraftChange({ ...draft, dirty: true, submitted: structuredClone(staged), newer: false });
    await checkSave();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2 text-sm">
      <label className="block space-y-1">
        <span className="text-xs uppercase tracking-wide text-gray-500">Training date</span>
        <input
          type="date"
          value={sessionDate}
          onChange={(e) => changeDraft({ sessionDate: e.target.value })}
          max={localSessionDate()}
          required
          className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1"
        />
      </label>
      <p className="rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-2 py-1 text-gray-600 dark:text-gray-400">
        {report.phase}{' '}
        <span className="text-xs text-gray-400">— phase is locked to the log's original phase</span>
      </p>
      <div>
        <p className="text-xs uppercase tracking-wide text-gray-500">Skills worked on</p>
        <PhaseGroupedPicker
          items={skills}
          selectedIds={skillIds}
          currentPhase={currentPhase}
          itemKind="skills"
          onToggle={toggleSkill}
        />
      </div>
      <div>
        <p className="text-xs uppercase tracking-wide text-gray-500">Milestones worked on</p>
        <PhaseGroupedPicker
          items={milestones}
          selectedIds={milestoneIds}
          currentPhase={currentPhase}
          itemKind="milestones"
          onToggle={toggleMilestone}
        />
      </div>
      <div className="space-y-1">
        <p className="text-xs uppercase tracking-wide text-gray-500">Distractions encountered</p>
        {distractionTemplates.map((d) => (
          <div key={d.id} className="flex items-center justify-between gap-2">
            <span>{d.title}</span>
            <select
              value={distractionSeverities[d.id] ?? ''}
              onChange={(e) =>
                setDistractionSeverity(d.id, e.target.value as DistractionSeverity | '')
              }
              className="rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1"
            >
              <option value="">Not encountered</option>
              {DISTRACTION_SEVERITIES.map((severity) => (
                <option key={severity} value={severity}>
                  {severity}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={redFlag} onChange={(e) => changeDraft({ redFlag: e.target.checked })} />
        🚩 Flag this log
      </label>
      <select
        value={locationId}
        onChange={(e) => changeDraft({ locationId: e.target.value })}
        className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1"
      >
        <option value="">No location</option>
        {locations.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <textarea
        value={notes}
        onChange={(e) => changeDraft({ notes: e.target.value })}
        rows={4}
        className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1"
      />
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {draft.submitted && !confirmed && (waiting
        ? <p role="status">Saving this edit to the server. Keep this page open.</p>
        : <p role="alert">Server save unconfirmed. {deviceFailed && 'No device copy was confirmed. '}Keep this page open and copy your notes somewhere private before leaving. Check save retries the same log.</p>)}
      {confirmed && draft.newer && <p role="status">The submitted edit was saved. Save again for your newer changes.</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={waiting}
          className="rounded-md bg-sky-500 px-3 py-1 font-medium text-white hover:bg-sky-600"
        >
          {waiting ? 'Saving…' : draft.submitted && !draft.newer ? 'Check save' : 'Save'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1 hover:bg-gray-50 dark:hover:bg-gray-800"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

// A repeatable final-outcome milestone (#33) renders as read-only current
// state plus a history and an explicit "Record Attempt" action, not a
// <select> — a select communicates "change this value," which is the wrong
// metaphor for an append-only historical event (and is silently broken for
// the most common retry case: picking the same outcome again, e.g. Fail
// after Fail, wouldn't fire a change event at all). Its own component
// because useMilestoneAttempts is a hook and this renders inside a .map().
function RepeatableMilestoneOutcome({
  dogId,
  milestone,
  completion,
}: {
  dogId: string;
  milestone: MilestoneTemplate;
  completion: DogMilestoneCompletion | undefined;
}) {
  const attempts = useMilestoneAttempts(dogId, milestone.id);
  const [recording, setRecording] = useState(false);
  const [outcome, setOutcome] = useState<FinalOutcome>('');

  useEffect(() => {
    if (!milestone.allowedOutcomes.includes(outcome)) {
      setOutcome('');
    }
  }, [milestone.allowedOutcomes, outcome]);
  const [notes, setNotes] = useState('');
  const [saveError, setSaveError] = useState('');
  const [cacheWarning, setCacheWarning] = useState(false);
  const attemptId = useRef<string | null>(null);

  function handleRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!outcome) return;
    attemptId.current ??= crypto.randomUUID();
    const result = recordMilestoneOutcomeAttempt(dogId, milestone.id, outcome, notes.trim() || null, attemptId.current);
    if (!result.applied) {
      setSaveError('This result was not recorded. Check the current outcome choices and start a new attempt.');
      return;
    }
    setSaveError('');
    setCacheWarning(!result.cached);
    setRecording(false);
    setNotes('');
    setOutcome('');
  }

  function handleUndo() {
    if (!confirm('Remove the most recent attempt for this milestone? This cannot be undone.')) {
      return;
    }
    deleteMostRecentMilestoneAttempt(dogId, milestone.id);
  }

  return (
    <li className="rounded-lg border border-gray-200 dark:border-gray-700 p-2 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium text-gray-800 dark:text-gray-200">{milestone.title}</span>
        <span className="text-xs text-gray-400" title="Each recorded outcome adds to this milestone's history instead of overwriting the last decision">
          🔁 Repeatable
        </span>
      </div>
      {completion?.outcome ? (
        <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
          Current: {completion.outcomeLabel ?? outcomeLabel(milestone, completion.outcome)}
        </span>
      ) : (
        <span className="text-xs text-gray-400">No attempts yet</span>
      )}
      {attempts.length > 0 && (
        <ul className="space-y-0.5 text-xs text-gray-500">
          {attempts.map((a) => (
            <li key={a.id}>
              {a.outcomeLabel ?? outcomeLabel(milestone, a.outcome)} —{' '}
              {a.migratedFromLegacyCompletion
                ? 'date unknown (migrated)'
                : new Date(a.attemptDate).toLocaleDateString()}
              {a.notes && <> — {a.notes}</>}
            </li>
          ))}
        </ul>
      )}
      {cacheWarning && (
        <p role="status" className="text-sm text-amber-600">Attempt added to history, but this device could not save a local copy. Check sync status before leaving; do not record it again.</p>
      )}
      {milestone.allowedOutcomes.length === 0 && (
        <p className="text-xs text-gray-500">Add choices in <Link to="/templates" className="text-sky-500 underline">Manage Training Options</Link> before recording a result.</p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={milestone.allowedOutcomes.length === 0}
          onClick={() => { attemptId.current = crypto.randomUUID(); setOutcome(''); setNotes(''); setSaveError(''); setRecording(true); }}
          className="rounded-md border border-gray-300 dark:border-gray-600 px-2 py-1 text-xs font-medium hover:bg-gray-50 dark:hover:bg-gray-800"
        >
          + Record Attempt
        </button>
        {attempts.length > 0 && (
          <button
            type="button"
            onClick={handleUndo}
            className="rounded-md border border-gray-300 dark:border-gray-600 px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-950"
          >
            Undo last attempt
          </button>
        )}
      </div>
      {recording && (
        <form
          onSubmit={handleRecord}
          className="space-y-1.5 rounded-md border border-sky-300 dark:border-sky-700 p-2"
        >
          <select
            aria-label={`${milestone.title} outcome`}
            required
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as FinalOutcome)}
            className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1 text-sm"
          >
            <option value="">Choose an outcome…</option>
            {milestone.allowedOutcomes.map((o) => (
              <option key={o} value={o}>
                {outcomeLabel(milestone, o)}
              </option>
            ))}
          </select>
          {saveError && <p role="alert" className="text-sm text-red-500">{saveError}</p>}
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (optional)"
            rows={2}
            className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1 text-sm"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              className="rounded-md bg-sky-500 px-3 py-1 text-xs font-medium text-white hover:bg-sky-600"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setRecording(false)}
              className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1 text-xs hover:bg-gray-50 dark:hover:bg-gray-800"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

function PreservedMilestoneAttemptHistory({
  dogId,
  milestone,
}: {
  dogId: string;
  milestone: MilestoneTemplate;
}) {
  const attempts = useMilestoneAttempts(dogId, milestone.id);
  if (attempts.length === 0) return null;

  return (
    <ul className="ml-6 space-y-0.5 text-xs text-gray-500">
      {attempts.map((attempt) => (
        <li key={attempt.id}>
          {attempt.outcomeLabel ?? outcomeLabel(milestone, attempt.outcome)} —{' '}
          {attempt.migratedFromLegacyCompletion
            ? 'date unknown (migrated)'
            : new Date(attempt.attemptDate).toLocaleDateString()}
          {attempt.notes && <> — {attempt.notes}</>}
        </li>
      ))}
    </ul>
  );
}


export function DogProfile() {
  const session = useSession();
  const { dogId } = useParams<{ dogId: string }>();
  const navigate = useNavigate();
  const dog = useDog(dogId);
  const folder = useFolder(dog?.folderId ?? null);
  const checklist = useChecklistItems(dog?.currentPhase);
  const allChecklistItems = useChecklistItems();
  const completions = useDogCompletions(dogId ?? '');
  const milestones = useMilestoneTemplates(dog?.currentPhase);
  const allMilestoneTemplates = useMilestoneTemplates();
  const milestoneCompletions = useDogMilestoneCompletions(dogId ?? '');
  const allReports = useReportsForDog(dogId ?? '');
  const sharedReports = useSharedReportsForDog(dogId ?? '');
  const sessionsToday = useDogSessionCountToday(dogId ?? '');
  const locations = useLocations();
  const distractionTemplates = useDistractionTemplates();
  const skillSessionCounts = useDogSkillSessionCounts(dogId ?? '');
  const milestoneSessionCounts = useDogMilestoneSessionCounts(dogId ?? '');

  // Snapshot the filter only on an explicit action, so consecutive checks do not remove rows.
  const [hiddenSkills, setHiddenSkills] = useState<{ dogId: string; ids: Set<string> } | null>(null);
  const hideCompletedSkills = hiddenSkills !== null && hiddenSkills.dogId === dogId;
  function refreshHiddenSkills() {
    setHiddenSkills({
      dogId: dogId ?? '',
      ids: new Set(completions.filter((c) => c.completed && !c.flagged).map((c) => c.checklistItemId)),
    });
  }
  const [phaseFilter, setPhaseFilter] = useState<Phase | 'all'>('all');
  const [redFlagOnly, setRedFlagOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [renamingSelf, setRenamingSelf] = useState(false);
  const [selfName, setSelfName] = useState(dog?.name ?? '');
  const [moving, setMoving] = useState(false);
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const draftOwnerId = session?.instructorId ?? '';
  const [editingReport, setEditingReport] = useState<{ ownerId: string; dogId: string; id: string; surface: 'dialog' | 'history' } | null>(null);
  const [ownedDrafts, setOwnedDrafts] = useState(() => ({
    ownerId: draftOwnerId,
    drafts: reportDraftCache.get(draftOwnerId) ?? {},
  }));
  const reportDrafts = useMemo(() => ownedDrafts.ownerId === draftOwnerId
    ? ownedDrafts.drafts : (reportDraftCache.get(draftOwnerId) ?? {}), [ownedDrafts, draftOwnerId]);
  function setReportDrafts(update: (previous: Record<string, ReportEditDraft>) => Record<string, ReportEditDraft>) {
    // Update the cache synchronously before a route change can unmount this page.
    const drafts = update(reportDraftCache.get(draftOwnerId) ?? reportDrafts);
    if (draftOwnerId) reportDraftCache.set(draftOwnerId, drafts);
    setOwnedDrafts({ ownerId: draftOwnerId, drafts });
  }
  // A reply can arrive after leaving the editor. Recheck on return, and
  // never remove a newer draft or let a late reply close a different editor.
  useEffect(() => {
    if (!draftOwnerId || getStoreIdentity().instructorId !== draftOwnerId || reportDraftCache.get(draftOwnerId) !== reportDrafts) return;
    const saved = Object.entries(reportDrafts).filter(([, draft]) =>
      draft.submitted && !draft.newer && isReportServerConfirmed(draft.submitted));
    if (!saved.length) return;
    const remaining = { ...reportDrafts };
    for (const [key] of saved) delete remaining[key];
    reportDraftCache.set(draftOwnerId, remaining);
    setOwnedDrafts({ ownerId: draftOwnerId, drafts: remaining });
    setEditingReport(active => active && active.ownerId === draftOwnerId &&
      saved.some(([key]) => key === JSON.stringify([active.dogId, active.id])) ? null : active);
  }, [allReports, draftOwnerId, reportDrafts]);
  useEffect(() => setEditingReport(null), [dogId, draftOwnerId]);
  const [transferring, setTransferring] = useState(false);
  const [transferName, setTransferName] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [editingGraduationDate, setEditingGraduationDate] = useState(false);
  const [graduationDateDraft, setGraduationDateDraft] = useState(localSessionDate);
  const [graduationDateError, setGraduationDateError] = useState<string | null>(null);

  const reports = useMemo(() => {
    return allReports.filter((r) => {
      // An optimistic edit can stop matching the active search or flag filter.
      // Keep the editor and its save status visible until it actually closes.
      if (editingReport?.surface === 'history' && editingReport.ownerId === draftOwnerId &&
          editingReport.dogId === r.dogId && editingReport.id === r.id) return true;
      if (phaseFilter !== 'all' && r.phase !== phaseFilter) return false;
      if (redFlagOnly && !r.redFlag) return false;
      if (search && !r.notes.toLowerCase().includes(search.toLowerCase()))
        return false;
      return true;
    });
  }, [allReports, phaseFilter, redFlagOnly, search, editingReport, draftOwnerId]);

  const visibleChecklist = useMemo(() => {
    if (!hideCompletedSkills) return checklist;
    return checklist.filter((item) => {
      const completion = completions.find((c) => c.checklistItemId === item.id);
      // A flagged skill means "needs attention" — that outranks "hide
      // completed", so a flagged-and-completed skill stays visible.
      if (completion?.flagged) return true;
      return !completion?.completed || !hiddenSkills?.ids.has(item.id);
    });
  }, [checklist, completions, hideCompletedSkills, hiddenSkills]);

  if (!dog) {
    return <p className="p-4 text-gray-500">Dog not found.</p>;
  }

  function reportDraftKey(r: TrainingReport) {
    return JSON.stringify([r.dogId, r.id]);
  }

  function beginReportEdit(r: TrainingReport, surface: 'dialog' | 'history') {
    const key = reportDraftKey(r);
    setReportDrafts((previous) => previous[key] ? previous : {
      ...previous,
      [key]: {
        redFlag: r.redFlag,
        locationId: r.locationId ?? '',
        notes: r.notes,
        sessionDate: r.sessionDate,
        // Keep valid historical selections from every phase while dropping
        // templates that have since been deleted.
        skillIds: filterValidPhaseItemIds(r.skillIds, allChecklistItems),
        milestoneIds: filterValidPhaseItemIds(r.milestoneIds, allMilestoneTemplates),
        distractionSeverities: Object.fromEntries(r.distractions.map((d) => [d.distractionId, d.severity])),
        dirty: false,
      },
    });
    setEditingReport({ ownerId: draftOwnerId, dogId: r.dogId, id: r.id, surface });
  }

  function clearReportDraft(r: TrainingReport) {
    const key = reportDraftKey(r);
    setReportDrafts((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
    setEditingReport(null);
  }

  function renderReport(r: TrainingReport, surface: 'dialog' | 'history') {
    if (!dog) return null;

    const location = locations.find((l) => l.id === r.locationId);
    const draftKey = reportDraftKey(r);
    if (editingReport?.ownerId === draftOwnerId && editingReport.dogId === r.dogId && editingReport.id === r.id && editingReport.surface === surface && reportDrafts[draftKey]) {
      return (
        <li
          key={r.id}
          className="rounded-lg border border-sky-300 dark:border-sky-700 p-3"
        >
          <EditReportForm
            report={r}
            currentPhase={dog.currentPhase}
            locations={locations}
            distractionTemplates={distractionTemplates}
            draft={reportDrafts[draftKey]}
            onDraftChange={(draft) => setReportDrafts((previous) => ({ ...previous, [draftKey]: draft }))}
            onCancel={() => clearReportDraft(r)}
          />
        </li>
      );
    }
    return (
      <li
        key={r.id}
        className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-1"
      >
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium">
            {r.phase} · {new Date(`${r.sessionDate}T12:00:00`).toLocaleDateString()}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => toggleReportRedFlag(r.id)}
              aria-pressed={r.redFlag}
              title="Toggle log flag"
              className={`flex h-7 w-7 items-center justify-center rounded-full text-sm transition-all duration-150 active:scale-90 ${
                r.redFlag
                  ? 'bg-red-100 ring-1 ring-red-400 dark:bg-red-950'
                  : 'bg-gray-100 opacity-40 grayscale hover:opacity-70 dark:bg-gray-800'
              }`}
            >
              🚩
            </button>
            <button
              onClick={() => beginReportEdit(r, surface)}
              className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
              title="Edit log"
            >
              <PencilIcon />
            </button>
            <button
              onClick={() => handleDeleteReport(r.id)}
              className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950"
              title="Delete log"
            >
              <TrashIcon />
            </button>
          </div>
        </div>
        {reportDrafts[draftKey]?.dirty && <p role="status" className="text-xs text-amber-600 dark:text-amber-400">Unsaved draft available. Choose Edit log to resume it.</p>}
        {location && (
          <p className="text-xs text-gray-500">📍 {location.name}</p>
        )}
        {r.picture && (
          <img
            src={r.picture}
            alt="Training log attachment"
            className="h-24 w-24 rounded-md object-cover"
          />
        )}
        <p className="text-sm text-gray-700 dark:text-gray-300">{r.notes}</p>
        {r.skillIds.length > 0 && (
          <p className="text-xs text-gray-500">
            Skills worked on:{' '}
            {r.skillIds
              .map((id) => allChecklistItems.find((i) => i.id === id)?.title)
              .filter(Boolean)
              .join(', ')}
          </p>
        )}
        {r.milestoneIds.length > 0 && (
          <p className="text-xs text-gray-500">
            Milestones worked on:{' '}
            {r.milestoneIds
              .map((id) => allMilestoneTemplates.find((m) => m.id === id)?.title)
              .filter(Boolean)
              .join(', ')}
          </p>
        )}
        {r.distractions.length > 0 && (
          <p className="text-xs text-gray-500">
            Distractions:{' '}
            {r.distractions
              .map((d) => `${distractionLabel(distractionTemplates, d.distractionId)} (${d.severity})`)
              .join(', ')}
          </p>
        )}
      </li>
    );
  }

  function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);
    setPendingPhotoFile(file);
  }

  async function handleCropConfirm(blob: Blob) {
    if (!dog) return;
    const { url } = await uploadPhoto(blob);
    setPendingPhotoFile(null);
    const persisted = updateDog(dog.id, { profilePhoto: url });
    if (!persisted) {
      setPhotoError(
        "Could not confirm a device copy of this photo change. Check sync status before leaving.",
      );
    }
  }

  function handleDeleteDog() {
    if (!dog) return;
    if (!confirm(`Delete ${dog.name}'s profile? This cannot be undone.`)) return;
    deleteDog(dog.id);
    navigate(folder ? `/folder/${folder.id}` : '/folders');
  }

  function handleRenameSelfSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = selfName.trim();
    if (dog && trimmed && trimmed !== dog.name) updateDog(dog.id, { name: trimmed });
    setRenamingSelf(false);
  }

  function handleMoveSelfSelect(destinationId: string | null) {
    if (dog && destinationId) moveDog(dog.id, destinationId);
    setMoving(false);
  }

  function handleRelease() {
    if (!dog) return;
    if (dog.graduated) {
      alert(`Remove ${dog.name}'s Graduated status before releasing them from training.`);
      return;
    }
    if (!confirm(`Mark ${dog.name} as released from training? Their record is kept, just marked inactive.`)) {
      return;
    }
    releaseDog(dog.id);
  }

  function handleReactivate() {
    if (!dog) return;
    if (!confirm(`Reactivate ${dog.name}? This removes the "released" marker.`)) return;
    reactivateDog(dog.id);
  }

  function openGraduationDateEditor() {
    if (!dog) return;
    if (dog.released) {
      alert(`Reactivate ${dog.name} before marking them Graduated.`);
      return;
    }
    setGraduationDateDraft(
      dog.graduatedDate ? storedLocalCalendarDate(dog.graduatedDate) : localSessionDate(),
    );
    setGraduationDateError(null);
    setEditingGraduationDate(true);
  }

  function handleGraduationDateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!dog) return;
    setGraduationDateError(null);
    if (!isValidCalendarDate(graduationDateDraft)) {
      setGraduationDateError('Choose a valid graduation date.');
      return;
    }
    if (isFutureSessionDate(graduationDateDraft)) {
      setGraduationDateError('Graduation dates cannot be in the future.');
      return;
    }
    if (dog.released && !dog.graduated) {
      setGraduationDateError(`Reactivate ${dog.name} before marking them Graduated.`);
      return;
    }
    if (
      !dog.graduated &&
      !confirm(
        `Mark ${dog.name} as Graduated on ${calendarDateAtLocalNoon(graduationDateDraft).toLocaleDateString()}? This checks off every current skill and milestone and freezes progress at 100%.`,
      )
    ) {
      return;
    }
    const persisted = dog.graduated
      ? updateDogGraduationDate(dog.id, graduationDateDraft)
      : markDogGraduated(dog.id, graduationDateDraft);
    if (!persisted) {
      setGraduationDateError(
        "Could not confirm a device copy of this graduation date. Check sync status before leaving.",
      );
      return;
    }
    setEditingGraduationDate(false);
  }

  function handleRemoveGraduatedStatus() {
    if (!dog) return;
    if (!confirm(`Remove ${dog.name}'s Graduated status? Their progress will recalculate live again.`)) {
      return;
    }
    if (removeDogGraduatedStatus(dog.id)) {
      setEditingGraduationDate(false);
    }
  }

  function handleTransferSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!dog) return;
    const name = transferName.trim();
    if (!name) return;
    setTransferBusy(true);
    setTransferError(null);
    transferDogToInstructor(dog.id, name)
      .then((result) => {
        setTransferring(false);
        setTransferName('');
        alert(
          result.alreadyLinked
            ? `${dog.name} was already passed back to ${result.instructorName}.`
            : `${dog.name} was passed back to ${result.instructorName}.`,
        );
      })
      .catch((err: unknown) => {
        setTransferError(err instanceof Error ? err.message : 'Transfer failed.');
      })
      .finally(() => setTransferBusy(false));
  }

  function handleDeleteReport(id: string) {
    if (!confirm('Delete this training log? This cannot be undone.')) return;
    deleteReport(id);
  }

  function handleMilestoneOutcomeChange(milestoneId: string, outcome: FinalOutcome | null) {
    if (!dog) return;
    if (!setMilestoneOutcome(dog.id, milestoneId, outcome).applied) {
      alert('Result not applied. Check the current milestone choices and try again.');
    }
  }

  return (
    <div className="max-w-3xl mx-auto p-4 space-y-6">
      <Link
        to={folder ? `/folder/${folder.id}` : '/folders'}
        className="text-sm text-sky-500 hover:underline"
      >
        ← Back to {folder ? folder.name : 'My Folders'}
      </Link>
      <DogNotice key={`notice-${draftOwnerId}-${dog.id}`} dog={dog} />

      <div className="flex items-start gap-4">
        <label className="h-24 w-24 shrink-0 cursor-pointer overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-4xl">
          {dog.profilePhoto ? (
            <img
              src={dog.profilePhoto}
              alt={dog.name}
              className="h-full w-full object-cover"
            />
          ) : (
            '🐕'
          )}
          <input type="file" accept="image/*" className="hidden" onChange={handlePhotoChange} />
        </label>
        <div className="flex-1 space-y-2">
          {renamingSelf ? (
            <form onSubmit={handleRenameSelfSubmit}>
              <input
                autoFocus
                value={selfName}
                onChange={(e) => setSelfName(e.target.value)}
                onBlur={handleRenameSelfSubmit}
                className="text-2xl font-semibold bg-transparent border-b border-sky-400 focus:outline-none text-gray-900 dark:text-gray-100"
              />
            </form>
          ) : (
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">
                {dog.name}
              </h1>
              <button
                title="Rename"
                onClick={() => {
                  setSelfName(dog.name);
                  setRenamingSelf(true);
                }}
                className="rounded p-1 hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                <PencilIcon />
              </button>
              <DailyWorkBadge count={sessionsToday} />
              {dog.excludedFromStats && (
                <span
                  title="This dog is omitted from Trainer History's refined success rate"
                  className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-400"
                >
                  Excluded from success rate
                </span>
              )}
              {dog.passBackSource && (
                <span
                  title="This is a pass-back copy — the original stays on the source instructor's own page"
                  className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-700 dark:bg-sky-950 dark:text-sky-400"
                >
                  🔁 Passed back from {dog.passBackSource.instructorName}
                </span>
              )}
            </div>
          )}
          <div className="flex items-center gap-2 text-sm">
            <label className="text-gray-500">Phase:</label>
            <select
              value={dog.currentPhase}
              onChange={(e) =>
                updateDog(dog.id, { currentPhase: e.target.value as Phase })
              }
              className="rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1"
            >
              {PHASES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <ProgressBar
            progress={dog.graduationProgress}
            status={dog.graduationStatus}
            released={dog.released}
          />
          {dog.released && dog.releasedDate && (
            <p className="text-xs text-red-500">
              Released on {new Date(dog.releasedDate).toLocaleDateString()}
            </p>
          )}
          {dog.graduated && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-emerald-600 dark:text-emerald-400">
                🎓 Graduated
                {dog.graduatedDate && (
                  <> on {calendarDateAtLocalNoon(dog.graduatedDate).toLocaleDateString()}</>
                )}
                {' — progress is frozen'}
              </p>
              <button
                type="button"
                onClick={openGraduationDateEditor}
                className="text-xs text-sky-600 hover:underline dark:text-sky-400"
              >
                Edit date
              </button>
            </div>
          )}
          {photoError && <p className="text-xs text-red-500">{photoError}</p>}
        </div>
      </div>
      <DogRetirement key={`retirement-${dog.id}`} dog={dog} />
      {editingGraduationDate && (
        <form
          onSubmit={handleGraduationDateSubmit}
          className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 dark:border-emerald-900 dark:bg-emerald-950/20"
        >
          <label
            htmlFor="graduation-date"
            className="block text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            {dog.graduated ? 'Correct graduation date' : 'Graduation date'}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="graduation-date"
              type="date"
              value={graduationDateDraft}
              onChange={(e) => setGraduationDateDraft(e.target.value)}
              max={localSessionDate()}
              required
              className="min-h-10 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-900"
            />
            <button
              type="submit"
              className="min-h-10 rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              {dog.graduated ? 'Save date' : 'Confirm Graduation'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingGraduationDate(false);
                setGraduationDateError(null);
              }}
              className="min-h-10 rounded-md border border-gray-300 px-3 py-2 text-sm dark:border-gray-600"
            >
              Cancel
            </button>
          </div>
          {graduationDateError && (
            <p className="text-sm text-red-500">{graduationDateError}</p>
          )}
        </form>
      )}
      {pendingPhotoFile && (
        <PhotoCropDialog
          file={pendingPhotoFile}
          onCancel={() => setPendingPhotoFile(null)}
          onConfirm={handleCropConfirm}
        />
      )}

      <div className="flex flex-wrap gap-2">
        <Link
          to={`/dog/${dog.id}/report/new`}
          className="rounded-md bg-sky-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-600"
        >
          + New Training Log
        </Link>
        <button
          onClick={() => setMoving(true)}
          className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1.5 text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800"
        >
          📂 Move to Folder
        </button>
        {dog.released ? (
          <button
            onClick={handleReactivate}
            className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1.5 text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800"
          >
            ↩️ Reactivate
          </button>
        ) : (
          <button
            onClick={handleRelease}
            disabled={dog.graduated}
            title={dog.graduated ? "Remove this dog's Graduated status first" : undefined}
            className={`rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-950 ${
              dog.graduated ? 'opacity-40 cursor-not-allowed hover:bg-transparent dark:hover:bg-transparent' : ''
            }`}
          >
            Release from Training
          </button>
        )}
        {dog.graduated ? (
          <button
            onClick={handleRemoveGraduatedStatus}
            className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1.5 text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800"
          >
            Remove Graduated Status
          </button>
        ) : (
          <button
            onClick={openGraduationDateEditor}
            disabled={dog.released}
            title={dog.released ? 'Reactivate this dog first' : undefined}
            className={`rounded-md border border-emerald-300 px-3 py-1.5 text-sm font-medium text-emerald-600 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950 ${
              dog.released ? 'opacity-40 cursor-not-allowed hover:bg-transparent dark:hover:bg-transparent' : ''
            }`}
          >
            🎓 Mark Graduated
          </button>
        )}
        <button
          onClick={() => toggleDogExcludedFromStats(dog.id)}
          title={
            dog.excludedFromStats
              ? 'Include this dog in Trainer History success-rate stats again'
              : "Omit this dog (e.g. a pass-back, or released for health) from Trainer History's refined success rate"
          }
          className={`rounded-md border px-3 py-1.5 text-sm font-medium ${
            dog.excludedFromStats
              ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-400'
              : 'border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800'
          }`}
        >
          {dog.excludedFromStats ? '📊 Excluded from Success Rate' : '📊 Exclude from Success Rate'}
        </button>
        <button
          onClick={() => setTransferring(true)}
          className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1.5 text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800"
        >
          🔁 Transfer to Instructor
        </button>
        <button
          onClick={handleDeleteDog}
          className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-950"
        >
          Delete Profile
        </button>
      </div>
      {transferring && (
        <form
          onSubmit={handleTransferSubmit}
          className="space-y-2 rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-sm"
        >
          <p className="text-gray-600 dark:text-gray-400">
            Creates a copy of {dog.name} on another instructor's page, marked as a pass-back to
            them — {dog.name}'s own record here is unaffected.
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Shared training history will appear for the receiving instructor; private
            flagged logs will not.
          </p>
          <input
            autoFocus
            value={transferName}
            onChange={(e) => setTransferName(e.target.value)}
            placeholder="Instructor's name"
            className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1"
          />
          {transferError && <p className="text-xs text-red-500">{transferError}</p>}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={transferBusy || !transferName.trim()}
              className="rounded-md bg-sky-500 px-3 py-1 font-medium text-white hover:bg-sky-600 disabled:opacity-50"
            >
              {transferBusy ? 'Creating…' : 'Create linked copy'}
            </button>
            <button
              type="button"
              onClick={() => {
                setTransferring(false);
                setTransferError(null);
              }}
              className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1 hover:bg-gray-50 dark:hover:bg-gray-800"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {moving && (
        <MoveDialog
          title={`Move ${dog.name} to…`}
          allowRoot={false}
          onSelect={handleMoveSelfSelect}
          onClose={() => setMoving(false)}
        />
      )}

      <p className="text-sm">
        <Link to="/templates" className="text-sky-500 hover:underline">
          ⚙️ Manage training options
        </Link>{' '}
        <span className="text-gray-400">— changes apply to every dog</span>
      </p>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium uppercase tracking-wide text-gray-500">
            {dog.currentPhase} Skills
          </h2>
          <label className="flex items-center gap-1.5 text-xs text-gray-500">
            <input
              type="checkbox"
              checked={hideCompletedSkills}
              onChange={(e) => e.target.checked ? refreshHiddenSkills() : setHiddenSkills(null)}
            />
            Hide completed skills
          </label>
        </div>
        {hideCompletedSkills && (
          <div className="space-y-1 text-xs text-gray-500">
            <p>New check-offs stay here until you hide them. Flagged skills stay visible.</p>
            <button type="button" className="underline" onClick={refreshHiddenSkills}>Hide newly completed</button>
          </div>
        )}
        <ul className="space-y-1">
          {visibleChecklist.map((item) => {
            const completion = completions.find((c) => c.checklistItemId === item.id);
            return (
              <li key={item.id} className="flex items-center gap-1">
                <label className="flex flex-1 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={completion?.completed ?? false}
                    onChange={() => toggleChecklistCompletion(dog.id, item.id)}
                  />
                  <span
                    className={
                      completion?.completed
                        ? 'line-through text-gray-400'
                        : 'text-gray-800 dark:text-gray-200'
                    }
                  >
                    {item.title}
                  </span>
                  {!completion?.completed && completion?.inProgress && (
                    <span className="text-xs text-sky-500">● In progress</span>
                  )}
                  {(skillSessionCounts[item.id] ?? 0) > 0 && (
                    <span className="text-xs text-gray-400">
                      Worked {skillSessionCounts[item.id]}×
                    </span>
                  )}
                </label>
                <button
                  onClick={() => toggleChecklistItemFlag(dog.id, item.id)}
                  aria-pressed={completion?.flagged ?? false}
                  title={completion?.flagged ? 'Unflag this skill' : 'Flag this skill'}
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs transition-all duration-150 active:scale-90 ${
                    completion?.flagged
                      ? 'bg-red-100 ring-1 ring-red-400 dark:bg-red-950'
                      : 'bg-gray-100 opacity-40 grayscale hover:opacity-70 dark:bg-gray-800'
                  }`}
                >
                  🚩
                </button>
              </li>
            );
          })}
          {checklist.length === 0 && (
            <p className="text-sm text-gray-400">
              No skills set up for this phase yet.{' '}
              <Link to="/templates" className="text-sky-500 hover:underline">
                Add some
              </Link>
              .
            </p>
          )}
          {checklist.length > 0 && visibleChecklist.length === 0 && (
            <p className="text-sm text-gray-400">All skills in this phase are complete.</p>
          )}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-medium uppercase tracking-wide text-gray-500">
          {dog.currentPhase} Milestones
        </h2>
        <p className="text-xs text-gray-500">Record the result of each evaluation here. Release and graduation are separate actions above.</p>
        <ul className="space-y-1">
          {milestones.map((m) => {
            const completion = milestoneCompletions.find((c) => c.milestoneTemplateId === m.id);
            if (m.isFinalOutcomeMilestone && m.repeatable) {
              return (
                <RepeatableMilestoneOutcome
                  key={m.id}
                  dogId={dog.id}
                  milestone={m}
                  completion={completion}
                />
              );
            }
            if (m.isFinalOutcomeMilestone) {
              return (
                <li
                  key={m.id}
                  className="rounded-lg border border-gray-200 dark:border-gray-700 p-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {m.title}
                    </span>
                    {(milestoneSessionCounts[m.id] ?? 0) > 0 && (
                      <span className="text-xs text-gray-400">
                        Worked {milestoneSessionCounts[m.id]}×
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <MilestoneOutcomeSelect
                      milestone={m}
                      completion={completion}
                      onChange={(outcome) => handleMilestoneOutcomeChange(m.id, outcome)}
                    />
                    {completion?.outcome && (
                      <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
                        {completion.outcomeLabel ?? outcomeLabel(m, completion.outcome)}
                      </span>
                    )}
                  </div>
                  {m.allowedOutcomes.length === 0 && (
                    <p className="text-xs text-gray-500">Add choices in <Link to="/templates" className="text-sky-500 underline">Manage Training Options</Link> before recording a result.</p>
                  )}
                  <PreservedMilestoneAttemptHistory
                    dogId={dog.id}
                    milestone={m}
                  />
                </li>
              );
            }
            return (
              <li key={m.id}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={completion?.completed ?? false}
                    onChange={() => toggleDogMilestoneCompletion(dog.id, m.id)}
                  />
                  <span
                    className={
                      completion?.completed
                        ? 'line-through text-gray-400'
                        : 'text-gray-800 dark:text-gray-200'
                    }
                  >
                    {m.title}
                  </span>
                  {(milestoneSessionCounts[m.id] ?? 0) > 0 && (
                    <span className="text-xs text-gray-400">
                      Worked {milestoneSessionCounts[m.id]}×
                    </span>
                  )}
                </label>
                {completion?.outcome && (
                  <span className="ml-6 text-xs font-medium text-gray-600 dark:text-gray-300">
                    Preserved outcome: {completion.outcomeLabel ?? outcomeLabel(m, completion.outcome)}
                  </span>
                )}
                <PreservedMilestoneAttemptHistory
                  dogId={dog.id}
                  milestone={m}
                />
              </li>
            );
          })}
          {milestones.length === 0 && (
            <p className="text-sm text-gray-400">
              No milestones set up for this phase yet.{' '}
              <Link to="/templates" className="text-sky-500 hover:underline">
                Add some
              </Link>
              .
            </p>
          )}
        </ul>
      </section>

      <DistractionAnalytics
        key={dog.id}
        dogId={dog.id}
        reports={allReports}
        templates={distractionTemplates}
        locations={locations}
        renderReport={(report) => renderReport(report, 'dialog')}
        onLeaveDetails={() => setEditingReport(null)}
      />

      <section className="space-y-2">
        <h2 className="text-sm font-medium uppercase tracking-wide text-gray-500">
          Log History
        </h2>
        <div className="flex flex-wrap gap-2 text-sm">
          <select
            value={phaseFilter}
            onChange={(e) => setPhaseFilter(e.target.value as Phase | 'all')}
            className="rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1"
          >
            <option value="all">All Phases</option>
            {PHASES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={redFlagOnly}
              onChange={(e) => setRedFlagOnly(e.target.checked)}
            />
            Flagged Logs
          </label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search notes..."
            className="flex-1 min-w-[150px] rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-1"
          />
        </div>
        <ul className="space-y-2">
          {reports.map((report) => renderReport(report, 'history'))}
          {reports.length === 0 && (
            <p className="text-sm text-gray-400">No training logs match these filters.</p>
          )}
        </ul>
      </section>

      {dog.passBackSource && sharedReports.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium uppercase tracking-wide text-gray-500">
            Read-only Shared History from {dog.passBackSource.instructorName}
          </h2>
          <p className="text-xs text-gray-400">
            These are {dog.passBackSource.instructorName}'s own logs, shown for context — they
            can't be edited here, and update after a refresh/reload rather than instantly.
          </p>
          <ul className="space-y-2">
            {sharedReports.map((r) => (
              <li
                key={r.id}
                className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20 p-3 space-y-1"
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">
                    {r.phase} · {new Date(`${r.sessionDate}T12:00:00`).toLocaleDateString()}
                  </span>
                  <span className="text-xs text-gray-500">
                    Logged by {r.authorInstructorName}
                  </span>
                </div>
                {r.locationLabel && <p className="text-xs text-gray-500">📍 {r.locationLabel}</p>}
                {r.picture && (
                  <img
                    src={r.picture}
                    alt="Training log attachment"
                    className="h-24 w-24 rounded-md object-cover"
                  />
                )}
                <p className="text-sm text-gray-700 dark:text-gray-300">{r.notes}</p>
                {r.skillLabels.length > 0 && (
                  <p className="text-xs text-gray-500">
                    Skills worked on: {r.skillLabels.join(', ')}
                  </p>
                )}
                {r.milestoneLabels.length > 0 && (
                  <p className="text-xs text-gray-500">
                    Milestones worked on: {r.milestoneLabels.join(', ')}
                  </p>
                )}
                {r.distractionLabels.length > 0 && (
                  <p className="text-xs text-gray-500">
                    Distractions:{' '}
                    {r.distractionLabels.map((d) => `${d.title} (${d.severity})`).join(', ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
