import { z } from 'zod';

// What testwarden's Playwright reporter (reporter.ts) writes for one run: the facts as
// Playwright saw them, before anything is matched to the plan. analyze.ts interprets them.

const LocationSchema = z.object({ line: z.number(), column: z.number() });

export const RawErrorSchema = z.object({
  /** With terminal colour codes removed. */
  message: z.string(),
  location: LocationSchema.optional(),
});

export const RawStepSchema = z.object({
  /** An action (Playwright API call) or an assertion (expect). */
  kind: z.enum(['action', 'assertion']),
  /** Playwright's title: "Click", "Fill \"2\"", or an assertion's message such as "AC-1 subtotal". */
  title: z.string(),
  location: LocationSchema.optional(),
  durationMs: z.number(),
  error: RawErrorSchema.optional(),
});

export const RawAttachmentSchema = z.object({
  name: z.string(),
  contentType: z.string(),
  path: z.string().optional(),
});

export const RawTestSchema = z.object({
  title: z.string(),
  status: z.enum(['passed', 'failed', 'timedOut', 'skipped', 'interrupted']),
  durationMs: z.number(),
  errors: z.array(RawErrorSchema),
  steps: z.array(RawStepSchema),
  attachments: z.array(RawAttachmentSchema),
});

export const RawRunSchema = z.object({
  status: z.enum(['passed', 'failed', 'timedout', 'interrupted']),
  durationMs: z.number(),
  tests: z.array(RawTestSchema),
  /** Errors outside any test, such as a test file that does not compile. */
  loadErrors: z.array(RawErrorSchema),
});

export type RawError = z.infer<typeof RawErrorSchema>;
export type RawStep = z.infer<typeof RawStepSchema>;
export type RawTest = z.infer<typeof RawTestSchema>;
export type RawRun = z.infer<typeof RawRunSchema>;
