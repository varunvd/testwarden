import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AnthropicProvider } from './anthropic.js';
import { CallLog, LoggedProvider, answerText } from './call-log.js';
import { ANTHROPIC_PRICES, costOf } from './pricing.js';
import { definePrompt } from './prompt.js';
import { ScriptedProvider } from './scripted.js';
import { AttemptsExhausted, askStructured, jsonSchemaFor } from './structured.js';
import { LlmError, type LlmProvider, type LlmRequest, type LlmResponse } from './types.js';

const prompt = definePrompt<{ question: string }>({
  id: 'test',
  version: 1,
  system: 'Answer in JSON.',
  build: (input) => [{ type: 'text', text: input.question, cacheBreakpoint: true }],
});

const Answer = z.strictObject({ value: z.number() });

describe('costOf', () => {
  it('prices Claude Sonnet 5.5 per million tokens, cache reads and writes included', () => {
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
    };
    expect(costOf(usage, ANTHROPIC_PRICES['claude-sonnet-5-5'])).toBeCloseTo(2 + 10 + 0.1 + 2.5, 10);
  });

  it('reports an unknown price as null rather than guessing', () => {
    expect(
      costOf({ inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, undefined),
    ).toBeNull();
  });
});

describe('definePrompt', () => {
  it('hashes the prompt text so an edit shows up in the call log', () => {
    const edited = definePrompt({ ...prompt, system: 'Answer in JSON, briefly.' });
    expect(prompt.ref.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(edited.ref.hash).not.toBe(prompt.ref.hash);
  });
});

describe('askStructured', () => {
  it('sends a malformed or rejected answer back with the reasons, then accepts a good one', async () => {
    const provider = new ScriptedProvider(['not json', '{"value": 1}', '{"value": 2}']);
    const { value, attempts } = await askStructured({
      provider,
      purpose: 'test',
      prompt,
      input: { question: 'Pick an even number.' },
      schema: Answer,
      maxAttempts: 3,
      check: (answer) => (answer.value % 2 === 0 ? [] : [`${answer.value} is odd.`]),
    });
    expect(value).toEqual({ value: 2 });
    expect(attempts.map((a) => a.problems)).toEqual([['The answer is not valid JSON.'], ['1 is odd.'], []]);
    const retry = provider.requests[2]?.content.at(-1);
    expect(retry?.type === 'text' && retry.text).toContain('- 1 is odd.');
    expect(provider.requests[0]?.jsonSchema).toEqual(jsonSchemaFor(Answer));
  });

  it('gives up after maxAttempts and keeps every attempt', async () => {
    const provider = new ScriptedProvider(['{"value": "one"}', '{"value": 1, "extra": true}']);
    const error = await askStructured({
      provider,
      purpose: 'test',
      prompt,
      input: { question: '?' },
      schema: Answer,
      maxAttempts: 2,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AttemptsExhausted);
    expect((error as AttemptsExhausted).attempts).toHaveLength(2);
    expect(provider.remaining).toBe(0);
  });
});

describe('jsonSchemaFor', () => {
  it('produces closed objects with every property required', () => {
    expect(jsonSchemaFor(z.strictObject({ a: z.string(), b: z.number().nullable() }))).toEqual({
      type: 'object',
      properties: { a: { type: 'string' }, b: { anyOf: [{ type: 'number' }, { type: 'null' }] } },
      required: ['a', 'b'],
      additionalProperties: false,
    });
  });
});

describe('LoggedProvider', () => {
  const request: LlmRequest = {
    purpose: 'plan',
    prompt: prompt.ref,
    system: 's',
    content: [{ type: 'text', text: 'q' }],
  };

  it('records every call, including failed ones, and totals them', async () => {
    const log = new CallLog();
    const failing: LlmProvider = {
      name: 'failing',
      model: 'm',
      complete: () => Promise.reject(new Error('overloaded')),
    };
    await new LoggedProvider(new ScriptedProvider(['{}', '{}']), log).complete(request);
    await new LoggedProvider(new ScriptedProvider(['{}']), log).complete({ ...request, purpose: 'generate' });
    await expect(new LoggedProvider(failing, log).complete(request)).rejects.toThrow('overloaded');

    expect(log.records.map((r) => [r.seq, r.purpose, r.stopReason])).toEqual([
      [1, 'plan', 'end_turn'],
      [2, 'generate', 'end_turn'],
      [3, 'plan', 'error'],
    ]);
    expect(log.records[0]?.prompt).toBe(`test@1#${prompt.ref.hash}`);
    expect(log.totals().calls).toBe(3);
    expect(log.totals((r) => r.purpose === 'generate').calls).toBe(1);
  });

  it('makes the total cost unknown when any call has no price', async () => {
    const log = new CallLog();
    const unpriced: LlmProvider = {
      name: 'x',
      model: 'x',
      complete: async () => ({ ...(await new ScriptedProvider(['{}']).complete(request)), costUsd: null }),
    };
    await new LoggedProvider(new ScriptedProvider(['{}']), log).complete(request);
    await new LoggedProvider(unpriced, log).complete(request);
    expect(log.totals().costUsd).toBeNull();
  });
});

describe('answerText', () => {
  const response = (stopReason: string, text = '{}'): LlmResponse => ({
    text,
    model: 'm',
    stopReason,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    costUsd: 0,
    latencyMs: 0,
    fallbackUsed: false,
  });

  it('refuses to read a refusal, a truncated answer or an empty one', () => {
    expect(() => answerText(response('refusal'))).toThrow(LlmError);
    expect(() => answerText(response('max_tokens'))).toThrow(/ran out of output tokens/);
    expect(() => answerText(response('end_turn', ' '))).toThrow(/empty/);
    expect(answerText(response('end_turn'))).toBe('{}');
  });
});

describe('AnthropicProvider', () => {
  function fakeClient(message: object) {
    const sent: Record<string, unknown>[] = [];
    const client = {
      beta: {
        messages: {
          stream: (params: Record<string, unknown>) => {
            sent.push(params);
            return { finalMessage: () => Promise.resolve(message) };
          },
        },
      },
    } as unknown as Anthropic;
    return { client, sent };
  }

  it('asks for structured output with the refusal fallback, effort and cache breakpoints', async () => {
    const { client, sent } = fakeClient({
      model: 'claude-sonnet-5-5',
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: '{"value":' },
        { type: 'text', text: '1}' },
      ],
      usage: {
        input_tokens: 1000,
        output_tokens: 200,
        cache_read_input_tokens: 4000,
        cache_creation_input_tokens: 0,
        iterations: null,
      },
    });
    const provider = new AnthropicProvider({ model: 'claude-sonnet-5-5', effort: 'medium', client });
    const response = await provider.complete({
      purpose: 'plan',
      prompt: prompt.ref,
      system: 'system text',
      content: [
        { type: 'image', mediaType: 'image/png', base64: 'AAAA' },
        { type: 'text', text: 'stable', cacheBreakpoint: true },
        { type: 'text', text: 'varies' },
      ],
      jsonSchema: { type: 'object' },
    });

    expect(sent[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: 'system text',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: { type: 'object' } } },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
            { type: 'text', text: 'stable', cache_control: { type: 'ephemeral' } },
            { type: 'text', text: 'varies' },
          ],
        },
      ],
    });
    expect(sent[0]).not.toHaveProperty('thinking');
    expect(sent[0]).not.toHaveProperty('temperature');
    expect(response.text).toBe('{"value":1}');
    expect(response.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 4000,
      cacheWriteTokens: 0,
    });
    expect(response.costUsd).toBeCloseTo((1000 * 2 + 200 * 10 + 4000 * 0.1) / 1_000_000, 12);
    expect(response.fallbackUsed).toBe(false);
  });

  it('reports which model answered when the request fell back after a refusal', async () => {
    const { client } = fakeClient({
      model: 'claude-sonnet-5',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '{}' }],
      usage: {
        input_tokens: 10,
        output_tokens: 10,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        iterations: [{ type: 'message' }, { type: 'fallback_message' }],
      },
    });
    const response = await new AnthropicProvider({
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      client,
    }).complete({
      purpose: 'plan',
      prompt: prompt.ref,
      system: 's',
      content: [{ type: 'text', text: 'q' }],
    });
    expect(response.model).toBe('claude-sonnet-5');
    expect(response.fallbackUsed).toBe(true);
    expect(response.costUsd).not.toBeNull();
  });
});
