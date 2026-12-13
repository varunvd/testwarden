import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, settingsFromEnv } from './config.js';
import { stripFence } from './generate/generator.js';
import { slugify } from './run-dir.js';

describe('settingsFromEnv', () => {
  it('defaults to Claude Sonnet 5.5 at medium effort', () => {
    expect(settingsFromEnv({})).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.model).toBe('claude-sonnet-5-5');
  });

  it('reads overrides from the environment', () => {
    expect(
      settingsFromEnv({
        TESTWARDEN_MODEL: 'claude-opus-5-5',
        TESTWARDEN_EFFORT: 'high',
        TESTWARDEN_MAX_ATTEMPTS: '5',
      }),
    ).toMatchObject({ model: 'claude-opus-5-5', effort: 'high', maxGenerateAttempts: 5 });
  });

  it('rejects values it cannot use', () => {
    expect(() => settingsFromEnv({ TESTWARDEN_PROVIDER: 'other' })).toThrow(/TESTWARDEN_PROVIDER/);
    expect(() => settingsFromEnv({ TESTWARDEN_EFFORT: 'extreme' })).toThrow(/TESTWARDEN_EFFORT/);
    expect(() => settingsFromEnv({ TESTWARDEN_MAX_ATTEMPTS: '0' })).toThrow(/1 to 20/);
  });
});

describe('slugify', () => {
  it('makes a short, file-name-safe slug', () => {
    expect(slugify('Add 2 Monstera plants to the cart!')).toBe('add-2-monstera-plants-to-the-cart');
    expect(slugify('Crème brûlée — café')).toBe('creme-brulee-cafe');
    expect(slugify('!!!')).toBe('test');
    expect(slugify('a b c d e f', 5)).toBe('a-b-c');
  });
});

describe('stripFence', () => {
  it('removes a Markdown fence around the code and leaves unfenced code alone', () => {
    expect(stripFence('```ts\nconst a = 1;\n```')).toBe('const a = 1;\n');
    expect(stripFence('const a = 1;')).toBe('const a = 1;\n');
  });
});
