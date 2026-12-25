import type { Dog } from '../types.ts';

type RosterDog = Pick<Dog, 'retirements'>;

export function isRetired(dog: RosterDog): boolean {
  return dog.retirements?.at(-1)?.restoredAt === null;
}

// Keep each interval (including its private note) on the original dog.
// No training result, progress, exclusion or transfer fields change here.
export function retirementChange(dog: RosterDog, at: string, reason?: string): RosterDog {
  const records = [...(dog.retirements ?? [])];
  if (isRetired(dog)) {
    records[records.length - 1] = { ...records[records.length - 1], restoredAt: at };
  } else {
    records.push({ retiredAt: at, reason: reason?.trim() || null, restoredAt: null });
  }
  return { retirements: records };
}
