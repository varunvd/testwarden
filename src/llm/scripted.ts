import type { LlmProvider, LlmRequest, LlmResponse } from './types.js';

/** A canned answer, or a function of the request for answers that depend on what was asked. */
export type ScriptedAnswer = string | ((request: LlmRequest) => string);

/**
 * A provider that replays answers from a script, for tests. It is not a language model and
 * nothing measured with it says anything about one; it exists so the pipeline's own logic
 * (exploration, validation, retries, logging) can be tested without a network or a key.
 */
export class ScriptedProvider implements LlmProvider {
  readonly name = 'scripted';
  readonly model = 'scripted';
  readonly requests: LlmRequest[] = [];
  private readonly answers: ScriptedAnswer[];

  constructor(answers: ScriptedAnswer[]) {
    this.answers = [...answers];
  }

  get remaining(): number {
    return this.answers.length;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const answer = this.answers.shift();
    if (answer === undefined) {
      throw new Error(`ScriptedProvider has no answer left for a "${request.purpose}" request`);
    }
    const text = typeof answer === 'function' ? answer(request) : answer;
    const promptChars = request.system.length + JSON.stringify(request.content).length;
    return {
      text,
      model: this.model,
      stopReason: 'end_turn',
      usage: {
        inputTokens: Math.ceil(promptChars / 4),
        outputTokens: Math.ceil(text.length / 4),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      costUsd: 0,
      latencyMs: 1,
      fallbackUsed: false,
    };
  }
}
