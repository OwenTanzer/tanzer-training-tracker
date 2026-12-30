import { deviceWriteFailure } from '../lib/deviceWrite';
import type { Envelope } from '../lib/sync';
import { legacySessionDate, storedLocalCalendarDate } from '../../shared/sessionDate';
import type {
  Dog,
  DogChecklistCompletion,
  DogEvent,
  DogMilestoneCompletion,
  DistractionTemplate,
  Folder,
  Location,
  MilestoneOutcomeAttempt,
  MilestoneTemplate,
  Phase,
  PhaseChecklistItem,
  TrainingReport,
} from '../types';
import { buildDefaultChecklist } from './defaultChecklist';
import { buildDefaultMilestones } from './defaultMilestones';
import { backfillAllowedOutcomes, normalizeMilestoneTemplate, outcomeLabel } from '../lib/outcomeConfig';

export interface Database {
  folders: Folder[];
  dogs: Dog[];
  reports: TrainingReport[];
  locations: Location[];
  checklistItems: PhaseChecklistItem[];
  completions: DogChecklistCompletion[];
  milestoneTemplates: MilestoneTemplate[];
  dogMilestoneCompletions: DogMilestoneCompletion[];
  // Append-only history of decisions on repeatable final-outcome milestones
  // (#33) — see MilestoneOutcomeAttempt's own comment. Empty for accounts
  // that have never flagged a milestone repeatable.
  milestoneOutcomeAttempts: MilestoneOutcomeAttempt[];
  distractionTemplates: DistractionTemplate[];
  dogEvents: DogEvent[];
  // One-time gate for migrateLegacyDefaultTemplates() (#30) — true means this
  // account's checklist/milestones either started on, or have already been
  // upgraded to, Abby's real defaults, so the migration must never touch them
  // again. Without this, any edit made after a migration run would look
  // "different from Abby's defaults" and get silently overwritten on the next
  // login.
  templatesMigratedToAbbyDefaults: boolean;
  // The one folder pinned to the top of Trainer History for quick access —
  // null means nothing is pinned. Cleared automatically if that folder is
  // deleted (see deleteFolder in store.ts).
  pinnedFolderId: string | null;
}

const STORAGE_KEY = 'abbys-dog-chej:db:v1';

export function emptyDatabase(): Database {
  return {
    folders: [],
    dogs: [],
    reports: [],
    locations: [],
    checklistItems: buildDefaultChecklist(),
    completions: [],
    milestoneTemplates: buildDefaultMilestones(),
    dogMilestoneCompletions: [],
    milestoneOutcomeAttempts: [],
    distractionTemplates: [],
    dogEvents: [],
    templatesMigratedToAbbyDefaults: true,
    pinnedFolderId: null,
  };
}

// Milestones used to be freeform per-dog entries (dogId, phase, title, completed...).
// They're now global templates shared by every dog, like checklist items, with
// completion tracked separately per dog. This converts any old-shape data on load
// so nobody's existing folders/dogs/reports/milestones are lost in the switch.
interface LegacyMilestone {
  id: string;
  dogId: string;
  phase: Phase;
  title: string;
  completed: boolean;
  dateCompleted: string | null;
  notes: string | null;
  photo: string | null;
  createdDate: string;
  updatedDate: string;
}

function migrateLegacyMilestones(legacy: LegacyMilestone[]): {
  milestoneTemplates: MilestoneTemplate[];
  dogMilestoneCompletions: DogMilestoneCompletion[];
} {
  const milestoneTemplates: MilestoneTemplate[] = [];
  const dogMilestoneCompletions: DogMilestoneCompletion[] = [];
  const templateIdByKey = new Map<string, string>();

  [...legacy]
    .sort((a, b) => a.createdDate.localeCompare(b.createdDate))
    .forEach((m) => {
      const key = `${m.phase}::${m.title}`;
      let templateId = templateIdByKey.get(key);
      if (!templateId) {
        templateId = crypto.randomUUID();
        templateIdByKey.set(key, templateId);
        milestoneTemplates.push({
          id: templateId,
          phase: m.phase,
          title: m.title,
          sortOrder: milestoneTemplates.length,
          isFinalOutcomeMilestone: false,
          isTerminalOutcomeMilestone: false,
          allowedOutcomes: backfillAllowedOutcomes(),
          repeatable: false,
          createdDate: m.createdDate,
          updatedDate: m.updatedDate,
        });
      }
      dogMilestoneCompletions.push({
        id: m.id,
        dogId: m.dogId,
        milestoneTemplateId: templateId,
        completed: m.completed,
        dateCompleted: m.dateCompleted,
        notes: m.notes,
        photo: m.photo,
        outcome: null,
      });
    });

  return { milestoneTemplates, dogMilestoneCompletions };
}

// Folders/dogs predating manual drag-reordering (#16) won't have a sortOrder,
// so give each one a stable position based on its existing array order,
// grouped by sibling group (parent folder, or containing folder for dogs).
function backfillSortOrder<T extends { sortOrder?: number }>(
  items: T[],
  groupKey: (item: T) => string,
): (T & { sortOrder: number })[] {
  const counters = new Map<string, number>();
  return items.map((item) => {
    if (typeof item.sortOrder === 'number') return item as T & { sortOrder: number };
    const key = groupKey(item);
    const next = counters.get(key) ?? 0;
    counters.set(key, next + 1);
    return { ...item, sortOrder: next };
  });
}

// Dogs predating the "released" status (#13), "graduated" lock (#31),
// stats-exclusion flag, or pass-back linkage (#32/#34) won't have these
// fields in their stored JSON at all, so they'd otherwise come back as
// undefined.
function backfillDogs(dogs: Dog[]): Dog[] {
  return backfillSortOrder(
    dogs.map((dog) => ({
      ...dog,
      released: dog.released ?? false,
      releasedDate: dog.releasedDate ?? null,
      releasedByTerminalOutcome: dog.releasedByTerminalOutcome ?? false,
      graduated: dog.graduated ?? false,
      graduatedDate: dog.graduatedDate ? storedLocalCalendarDate(dog.graduatedDate) : null,
      excludedFromStats: dog.excludedFromStats ?? false,
      passBackSource: dog.passBackSource ?? null,
      passBackCopies: dog.passBackCopies ?? [],
    })),
    (dog) => dog.folderId,
  );
}

// Backfill legacy choices without replacing explicit custom/empty lists.
// Terminal flags and dog lifecycle are never inferred from a generic prompt.
function backfillMilestoneTemplates(templates: MilestoneTemplate[]): MilestoneTemplate[] {
  return templates.map(normalizeMilestoneTemplate);
}

// Completions predating the final-outcome picker won't have this stored.
function backfillDogMilestoneCompletions(
  completions: DogMilestoneCompletion[],
): DogMilestoneCompletion[] {
  return completions.map((completion) => ({
    ...completion,
    outcome: completion.outcome ?? null,
  }));
}

function backfillFolders(folders: Folder[]): Folder[] {
  return backfillSortOrder(folders, (folder) => folder.parentFolderId ?? 'root');
}

// Reports predating "skills worked on" (#18), "milestones worked on" and
// "distractions encountered" (#35/#36), or authorship/visibility (#34) won't
// have these fields stored. ownerInstructorId is the instructor whose blob
// this report is being loaded into, when known (see normalizeDatabase) — a
// report missing authorInstructorId predates pass-back copies entirely, so
// it was necessarily self-authored by whoever owns this blob.
function backfillReports(
  reports: TrainingReport[],
  ownerInstructorId?: string,
): TrainingReport[] {
  return reports.map((report) => ({
    ...report,
    skillIds: report.skillIds ?? [],
    milestoneIds: report.milestoneIds ?? [],
    distractions: report.distractions ?? [],
    authorInstructorId: report.authorInstructorId ?? ownerInstructorId ?? null,
    visibility: report.visibility ?? (report.redFlag ? 'private' : 'shared'),
    sessionDate: report.sessionDate ?? legacySessionDate(report.createdDate),
  }));
}

// Completions predating the "in progress" status (#18) won't have inProgress
// stored, and completions predating per-skill flags (#44) won't have flagged.
function backfillCompletions(completions: DogChecklistCompletion[]): DogChecklistCompletion[] {
  return completions.map((completion) => ({
    ...completion,
    inProgress: completion.inProgress ?? false,
    flagged: completion.flagged ?? false,
  }));
}

export function normalizeDatabase(
  parsed: Record<string, unknown>,
  ownerInstructorId?: string,
): Database {
  if (
    Array.isArray(parsed.milestoneTemplates) &&
    Array.isArray(parsed.dogMilestoneCompletions)
  ) {
    const database = parsed as unknown as Database;
    database.folders = backfillFolders(database.folders ?? []);
    database.dogs = backfillDogs(database.dogs ?? []);
    database.reports = backfillReports(database.reports ?? [], ownerInstructorId);
    database.completions = backfillCompletions(database.completions ?? []);
    database.milestoneTemplates = backfillMilestoneTemplates(database.milestoneTemplates ?? []);
    database.dogMilestoneCompletions = backfillDogMilestoneCompletions(
      database.dogMilestoneCompletions ?? [],
    );
    // Accounts predating repeatable milestones (#33) won't have this field
    // at all — no migration needed here, since a milestone can only ever
    // have accumulated ledger rows after being flagged repeatable, which
    // this same normalizeDatabase pass also defaults to false for every
    // template that predates the flag.
    database.milestoneOutcomeAttempts = database.milestoneOutcomeAttempts ?? [];
    // Snapshot old labels before the settings editor can rename them. Do not
    // invent decisions for unchecked/graduate-completed milestones.
    for (const record of [...database.dogMilestoneCompletions, ...database.milestoneOutcomeAttempts]) {
      const template = database.milestoneTemplates.find((m) => m.id === record.milestoneTemplateId);
      if (record.outcome && record.outcomeLabel == null) {
        record.outcomeLabel = template ? outcomeLabel(template, record.outcome) : record.outcome;
      }
    }
    for (const attempt of database.milestoneOutcomeAttempts) {
      // Legacy semantics were fixed. Preserve them for undo even after editing options.
      attempt.completedMilestone ??= attempt.outcome === 'Placement Ready';
    }
    // Accounts predating distraction templates (#36) won't have this field at all.
    database.distractionTemplates = database.distractionTemplates ?? [];
    database.dogEvents = database.dogEvents ?? [];
    // Accounts persisted before #30 won't have this field at all — treat its
    // absence as "not yet migrated" so migrateLegacyDefaultTemplates() runs
    // for them exactly once.
    database.templatesMigratedToAbbyDefaults = database.templatesMigratedToAbbyDefaults ?? false;
    // Accounts predating the pinned-folder feature won't have this field at all.
    database.pinnedFolderId = database.pinnedFolderId ?? null;
    return database;
  }

  const legacy = Array.isArray(parsed.milestones)
    ? (parsed.milestones as LegacyMilestone[])
    : [];
  const migrated = migrateLegacyMilestones(legacy);

  const database: Database = {
    folders: backfillFolders((parsed.folders as Folder[]) ?? []),
    dogs: backfillDogs((parsed.dogs as Dog[]) ?? []),
    reports: backfillReports((parsed.reports as TrainingReport[]) ?? [], ownerInstructorId),
    locations: (parsed.locations as Location[]) ?? [],
    checklistItems: (parsed.checklistItems as PhaseChecklistItem[]) ?? buildDefaultChecklist(),
    completions: backfillCompletions((parsed.completions as DogChecklistCompletion[]) ?? []),
    milestoneTemplates:
      migrated.milestoneTemplates.length > 0
        ? migrated.milestoneTemplates
        : buildDefaultMilestones(),
    dogMilestoneCompletions: migrated.dogMilestoneCompletions,
    milestoneOutcomeAttempts:
      (parsed.milestoneOutcomeAttempts as MilestoneOutcomeAttempt[]) ?? [],
    distractionTemplates: (parsed.distractionTemplates as DistractionTemplate[]) ?? [],
    dogEvents: (parsed.dogEvents as DogEvent[]) ?? [],
    templatesMigratedToAbbyDefaults: (parsed.templatesMigratedToAbbyDefaults as boolean | undefined) ?? false,
    pinnedFolderId: (parsed.pinnedFolderId as string | null | undefined) ?? null,
  };
  return database;
}

// Reads/writes the legacy single-browser key. normalizeDatabase itself is a
// pure function (safe to reuse for server-fetched blobs too, e.g. from
// store.ts) — this is the only place that persists an upgraded shape back to
// that specific key, since it's the only caller that owns it.
export function loadDatabase(): Database {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    const db = emptyDatabase();
    saveDatabase(db);
    return db;
  }
  try {
    const db = normalizeDatabase(JSON.parse(raw));
    saveDatabase(db);
    return db;
  } catch {
    const db = emptyDatabase();
    saveDatabase(db);
    return db;
  }
}

export function saveDatabase(db: Database): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    return true;
  } catch {
    return false;
  }
}

// Server-backed accounts cache their last-synced blob under a key scoped to
// the instructor, completely separate from the legacy single-browser
// STORAGE_KEY above — that key is reserved for Phase 4's "import this
// browser's existing data" migration and must never be overwritten by the
// server-backed code path, or the very data that migration needs to read
// would be destroyed before it ships.
function serverCacheKey(instructorId: string): string {
  return `abbys-dog-chej:server-cache:${instructorId}`;
}

export interface ServerCacheEntry {
  blob: Database;
  // The server's updated_at as of the last confirmed sync, not a value made
  // up for this cache entry — callers must pass through their own
  // lastKnownUpdatedAt. This is what lets a later PUT built from this cache
  // (e.g. after an offline fallback) still use optimistic concurrency
  // correctly instead of being forced into a blind unconditional write.
  updatedAt: string | null;
}

export function loadServerCache(instructorId: string): ServerCacheEntry | null {
  try {
    const raw = localStorage.getItem(serverCacheKey(instructorId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ServerCacheEntry> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.blob) return null;
    return {
      blob: normalizeDatabase(parsed.blob as unknown as Record<string, unknown>, instructorId),
      updatedAt: parsed.updatedAt ?? null,
    };
  } catch {
    return null;
  }
}

export function saveServerCache(
  instructorId: string,
  blob: Database,
  updatedAt: string | null,
): boolean {
  try {
    const entry: ServerCacheEntry = { blob, updatedAt };
    localStorage.setItem(serverCacheKey(instructorId), JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}

// Marks whether the legacy STORAGE_KEY blob has already been offered for
// import into a server account (either imported or explicitly declined), so
// a device isn't re-prompted on every future login.
const LEGACY_CLAIMED_KEY = 'abbys-dog-chej:db:v1:claimed';

// Side-effect-free read of the legacy key — unlike loadDatabase(), never
// writes STORAGE_KEY, since this is only used to peek at pre-migration data
// for the one-time import prompt, not to adopt it as the active database.
export function peekLegacyDatabase(): Database | null {
  try {
    const raw = peekLegacyDatabaseRaw();
    return raw ? normalizeDatabase(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function peekLegacyDatabaseRaw(): string | null {
  try { return localStorage.getItem(STORAGE_KEY); }
  catch { return null; }
}

export function hasLegacyContent(db: Database): boolean {
  return (
    db.folders.length > 0 ||
    db.dogs.length > 0 ||
    db.reports.length > 0 ||
    db.locations.length > 0
  );
}

export function isLegacyDataClaimed(): boolean {
  return localStorage.getItem(LEGACY_CLAIMED_KEY) === 'true';
}

export function markLegacyDataClaimed(): void {
  localStorage.setItem(LEGACY_CLAIMED_KEY, 'true');
}

// Only a verified import or explicit confirmed decline may remove the
// pre-account blob. A populated account alone says nothing about its owner.
export function clearLegacyDatabase(): void {
  localStorage.removeItem(STORAGE_KEY);
  if (localStorage.getItem(STORAGE_KEY) !== null) throw new Error('Pre-account data could not be removed from this device.');
}

// One atomic write contains both the confirmed base and pending edits. Never
// reconstruct pending work from the cache's revision alone.
export function loadOutbox(instructorId: string): Envelope | null {
  const raw = localStorage.getItem(`abbys-dog-chej:outbox:${instructorId}`);
  if (!raw) return null;
  const entry = JSON.parse(raw) as Envelope;
  if (!entry.base || !entry.local || typeof entry.batchId !== 'string' || [entry.recoveries, entry.deferred].some(branches => branches !== undefined && (!Array.isArray(branches) || branches.some(r => !r || !r.base || !r.local)))) throw new Error('Saved changes could not be read. Keep this browser data and contact support.');
  return entry;
}
export function saveOutbox(instructorId: string, entry: Envelope, failed?: (detail: string) => void): boolean {
  let value = '';
  try {
    value = JSON.stringify(entry);
    localStorage.setItem(`abbys-dog-chej:outbox:${instructorId}`, value);
    return true;
  } catch (error) {
    const branches = (entry.deferred?.length ?? 0) + (entry.recoveries?.length ?? 0);
    failed?.(deviceWriteFailure(error, value.length) + ' · recovery copies ' + Math.min(branches, 2) + (branches > 2 ? '+' : ''));
    return false;
  }
}
