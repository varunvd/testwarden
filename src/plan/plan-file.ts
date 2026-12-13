import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { CriterionSchema, StepSchema } from './schema.js';

/**
 * Saved next to every generated test as `<name>.plan.json`. It records what the test is meant
 * to check, so a later repair can be held to the same criteria and expected values.
 */
export const PlanFileSchema = z.strictObject({
  testwarden: z.literal(1),
  requirement: z.string(),
  url: z.string(),
  title: z.string(),
  criteria: z.array(CriterionSchema),
  steps: z.array(StepSchema),
  notes: z.array(z.string()),
  generated: z.strictObject({ at: z.string(), model: z.string(), run: z.string() }),
});

export type PlanFile = z.infer<typeof PlanFileSchema>;

export function planFileFor(testFile: string): string {
  return testFile.replace(/(\.spec)?\.ts$/, '.plan.json');
}

export async function readPlanFile(file: string): Promise<PlanFile> {
  return PlanFileSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}
