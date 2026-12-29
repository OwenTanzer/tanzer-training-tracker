import { isValidCalendarDate } from '../../shared/sessionDate.ts';
import { DISTRACTION_SEVERITIES, PHASES, type TrainingReport, type Dog } from '../types.ts';

export interface Scope {
  dog: string | null; // null means an explicit choice of all eligible dogs
  from: string;
  through: string;
  notes: boolean;
}

export function validRange(from: string, through: string) {
  return isValidCalendarDate(from) && isValidCalendarDate(through) && from <= through;
}

function count(ids: unknown) {
  return Array.isArray(ids) ? new Set(ids.filter(id => typeof id === 'string' && id)).size : 0;
}

// Consume only the authenticated server document, never the sharing overlay,
// local drafts, cached legacy records or the pending recovery queue.
export function exportSource(blob: unknown, instructor: string) {
  const data = blob as { dogs?: Dog[]; reports?: TrainingReport[] };
  if (!instructor || !Array.isArray(data?.dogs) || !Array.isArray(data.reports)) throw new Error('Invalid source');
  const dogs = new Map<string, string>();
  for (const dog of data.dogs) {
    if (typeof dog?.id !== 'string' || !dog.id || dogs.has(dog.id) || typeof dog.name !== 'string') throw new Error('Invalid dog');
    dogs.set(dog.id, dog.name);
  }
  const rows = data.reports
    .filter(r => r?.authorInstructorId === instructor && r.visibility === 'shared' && r.redFlag === false &&
      dogs.has(r.dogId) && typeof r.sessionDate === 'string' && isValidCalendarDate(r.sessionDate) && PHASES.includes(r.phase))
    .map(r => ({
      dog: r.dogId,
      date: r.sessionDate,
      phase: r.phase,
      skills: count(r.skillIds),
      milestones: count(r.milestoneIds),
      ratings: Array.isArray(r.distractions) ? r.distractions.map(d => d?.severity).filter(v => DISTRACTION_SEVERITIES.includes(v)) : [],
      notes: typeof r.notes === 'string' ? r.notes : '',
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const eligible = new Set(rows.map(row => row.dog));
  return { dogs: [...dogs].filter(([id]) => eligible.has(id)), rows };
}

export function makeLogExport(source: ReturnType<typeof exportSource>, scope: Scope) {
  if (!validRange(scope.from, scope.through)) throw new Error('Invalid dates');
  const aliases = new Map<string, string>();
  const sessions = source.rows
    .filter(r => (scope.dog === null || r.dog === scope.dog) && r.date >= scope.from && r.date <= scope.through)
    .map(r => {
      if (!aliases.has(r.dog)) aliases.set(r.dog, 'Dog ' + (aliases.size + 1));
      return {
        dog: aliases.get(r.dog)!, sessionDate: r.date, phase: r.phase,
        skillsWorkedOnCount: r.skills, milestonesWorkedOnCount: r.milestones,
        distractionRatings: r.ratings,
        ...(scope.notes === true ? { notes: r.notes } : {}),
      };
    });
  return {
    format: 'tanzer-training-logs-v1',
    from: scope.from, through: scope.through,
    dogLabels: 'Aliases apply only within this file.',
    sessions,
  };
}
