import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  LlmError,
  addUsage,
  emptyUsage,
  formatPromptRef,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type Usage,
} from './types.js';

/** One line of calls.jsonl: everything needed to account for a model call afterwards. */
export interface CallRecord {
  seq: number;
  at: string;
  purpose: string;
  prompt: string;
  provider: string;
  requestedModel: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  latencyMs: number;
  stopReason: string;
  fallbackUsed: boolean;
  error?: string;
}

export interface CallTotals {
  calls: number;
  usage: Usage;
  /** null if any call's cost is unknown, so a partial sum is never shown as the total. */
  costUsd: number | null;
  latencyMs: number;
}

/**
 * Records every model call. With a directory, it appends to `calls.jsonl` and saves the full
 * request and response of each call under `calls/`, so any decision can be traced afterwards.
 */
export class CallLog {
  readonly records: CallRecord[] = [];

  constructor(private readonly dir?: string) {}

  async add(
    record: Omit<CallRecord, 'seq' | 'at'>,
    request: LlmRequest,
    response?: LlmResponse,
  ): Promise<void> {
    const full: CallRecord = { seq: this.records.length + 1, at: new Date().toISOString(), ...record };
    this.records.push(full);
    if (!this.dir) return;

    const callsDir = path.join(this.dir, 'calls');
    await mkdir(callsDir, { recursive: true });
    await appendFile(path.join(this.dir, 'calls.jsonl'), `${JSON.stringify(full)}\n`);
    const body = {
      record: full,
      request: {
        ...request,
        content: request.content.map((part) =>
          part.type === 'image'
            ? { type: 'image', mediaType: part.mediaType, bytes: part.base64.length }
            : part,
        ),
      },
      response: response ? { text: response.text } : undefined,
    };
    const name = `${String(full.seq).padStart(3, '0')}-${request.purpose}.json`;
    await writeFile(path.join(callsDir, name), `${JSON.stringify(body, null, 2)}\n`);
  }

  totals(filter?: (record: CallRecord) => boolean): CallTotals {
    const records = filter ? this.records.filter(filter) : this.records;
    let usage = emptyUsage();
    let cost: number | null = 0;
    let latencyMs = 0;
    for (const r of records) {
      usage = addUsage(usage, r);
      cost = cost === null || r.costUsd === null ? null : cost + r.costUsd;
      latencyMs += r.latencyMs;
    }
    return { calls: records.length, usage, costUsd: cost, latencyMs };
  }

  /** The totals for each purpose, such as plan or repair-step, in the order they were first used. */
  totalsByPurpose(): Record<string, CallTotals> {
    const purposes = [...new Set(this.records.map((r) => r.purpose))];
    return Object.fromEntries(purposes.map((p) => [p, this.totals((r) => r.purpose === p)]));
  }
}

/** Wraps any provider so that no call can bypass the log. */
export class LoggedProvider implements LlmProvider {
  constructor(
    private readonly inner: LlmProvider,
    readonly log: CallLog,
  ) {}

  get name(): string {
    return this.inner.name;
  }

  get model(): string {
    return this.inner.model;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const started = performance.now();
    const base = {
      purpose: request.purpose,
      prompt: formatPromptRef(request.prompt),
      provider: this.inner.name,
      requestedModel: this.inner.model,
    };
    let response: LlmResponse;
    try {
      response = await this.inner.complete(request);
    } catch (error) {
      await this.log.add(
        {
          ...base,
          model: this.inner.model,
          ...emptyUsage(),
          costUsd: 0,
          latencyMs: Math.round(performance.now() - started),
          stopReason: 'error',
          fallbackUsed: false,
          error: error instanceof Error ? error.message : String(error),
        },
        request,
      );
      throw error;
    }
    await this.log.add(
      {
        ...base,
        model: response.model,
        ...response.usage,
        costUsd: response.costUsd,
        latencyMs: response.latencyMs,
        stopReason: response.stopReason,
        fallbackUsed: response.fallbackUsed,
      },
      request,
      response,
    );
    return response;
  }
}

/** The answer text of a response that finished normally; anything else is an error. */
export function answerText(response: LlmResponse): string {
  if (response.stopReason === 'refusal') {
    throw new LlmError('refusal', 'The model declined to answer this request.');
  }
  if (response.stopReason === 'max_tokens') {
    throw new LlmError('truncated', 'The model ran out of output tokens before finishing its answer.');
  }
  if (response.text.trim() === '') {
    throw new LlmError('empty', 'The model returned an empty answer.');
  }
  return response.text;
}
