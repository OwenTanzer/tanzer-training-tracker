import { isRetired } from './retirement.ts';
import type { Dog, DogMilestoneCompletion, MilestoneOutcomeAttempt, MilestoneTemplate } from '../types.ts';
import { outcomeOptions } from './outcomeConfig.ts';

export interface MilestoneStats {
  id: string;
  title: string;
  phase: string;
  outcomes: { id: string; label: string; count: number }[];
  evaluated: number;
  noOutcome: number;
  attempts: number;
}

// One current result per dog per milestone. Retakes are a separate measure.
// Exclusion from success rate intentionally does not enter this calculation.
export function milestoneStatistics(
  dogs: readonly Pick<Dog, 'id'>[],
  templates: readonly MilestoneTemplate[],
  completions: readonly DogMilestoneCompletion[],
  attempts: readonly MilestoneOutcomeAttempt[],
): MilestoneStats[] {
  const dogIds = new Set(dogs.map((dog) => dog.id));
  return [...templates].sort((a, b) => a.phase.localeCompare(b.phase) || a.sortOrder - b.sortOrder)
    .flatMap((template) => {
      const records = completions.filter((record) => record.milestoneTemplateId === template.id && dogIds.has(record.dogId));
      if (!template.isFinalOutcomeMilestone && !records.some((record) => record.outcome)) return [];
      const current = new Map(records.map((record) => [record.dogId, record]));
      const options = outcomeOptions(template);
      // A stable option ID may have several recorded labels after edits.
      // Keep those versions separate instead of relabeling past evaluations.
      const bucketId = (id: string, label: string) => JSON.stringify([id, label]);
      const counts = new Map(template.allowedOutcomes.map((id) => {
        const label = options.find((o) => o.id === id)?.label ?? id;
        const key = bucketId(id, label);
        return [key, { id: key, label, count: 0 }];
      }));
      let evaluated = 0;
      for (const record of current.values()) {
        if (!record.outcome) continue;
        const currentLabel = options.find((o) => o.id === record.outcome)?.label ?? record.outcome;
        const recordedLabel = record.outcomeLabel ?? currentLabel;
        const key = bucketId(record.outcome, recordedLabel);
        const retired = !template.allowedOutcomes.includes(record.outcome);
        const suffix = retired ? ' (retired)' : recordedLabel !== currentLabel ? ' (recorded label)' : '';
        const entry = counts.get(key) ?? {
          id: key, label: recordedLabel + suffix, count: 0,
        };
        entry.count += 1;
        evaluated += 1;
        counts.set(key, entry);
      }
      return [{
        id: template.id, title: template.title, phase: template.phase,
        outcomes: [...counts.values()], evaluated, noOutcome: dogIds.size - evaluated,
        attempts: attempts.filter((attempt) => attempt.milestoneTemplateId === template.id && dogIds.has(attempt.dogId)).length,
      }];
    });
}

export function dogStatistics(dogs: readonly Dog[]) {
  const all = [...dogs].sort((a, b) => a.name.localeCompare(b.name));
  const lists = {
    all,
    active: all.filter((dog) => !dog.graduated && !dog.released && !isRetired(dog)),
    retired: all.filter(isRetired),
    graduated: all.filter((dog) => dog.graduated),
    released: all.filter((dog) => dog.released),
  };
  function successRate(source: readonly Dog[]) {
    const graduated = source.filter((dog) => dog.graduated).length;
    const released = source.filter((dog) => dog.released).length;
    return { graduated, released, percent: graduated + released ? Math.round(100 * graduated / (graduated + released)) : null };
  }
  return {
    lists,
    overall: successRate(dogs),
    refined: successRate(dogs.filter((dog) => !dog.excludedFromStats)),
  };
}
