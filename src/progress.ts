import path from 'node:path';
import { styleText } from 'node:util';

/** What a long command tells the person running it, as it goes. */
export interface Progress {
  step(message: string): void;
  ok(message: string): void;
  warn(message: string): void;
  fail(message: string): void;
  detail(message: string): void;
}

export const silentProgress: Progress = {
  step: () => undefined,
  ok: () => undefined,
  warn: () => undefined,
  fail: () => undefined,
  detail: () => undefined,
};

export function consoleProgress(
  write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): Progress {
  return {
    step: (message) => write(`${styleText('cyan', '›')} ${message}`),
    ok: (message) => write(`${styleText('green', '✔')} ${message}`),
    warn: (message) => write(`${styleText('yellow', '!')} ${message}`),
    fail: (message) => write(`${styleText('red', '✖')} ${message}`),
    detail: (message) => write(styleText('dim', `    ${message}`)),
  };
}

/** "1 step", "3 steps"; irregular plurals are passed in: plural(2, 'criterion', 'criteria'). */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A path relative to the working directory when it is inside it, absolute otherwise. */
export function displayPath(file: string): string {
  const relative = path.relative(process.cwd(), file);
  return relative === '' ? '.' : relative.startsWith('..') || path.isAbsolute(relative) ? file : relative;
}
