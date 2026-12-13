import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** A file-name-safe slug: "Add 2 plants to the cart!" → "add-2-plants-to-the-cart". */
export function slugify(text: string, max = 48): string {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-');
  return slug.slice(0, max).replace(/-+$/, '') || 'test';
}

/**
 * One directory per command run, holding everything needed to understand it afterwards:
 * inputs, page snapshots, every model call, every attempt and the summary.
 */
export class RunDir {
  private constructor(readonly path: string) {}

  static async create(root: string, label: string, now = new Date()): Promise<RunDir> {
    await mkdir(root, { recursive: true });
    const stamp = localStamp(now);
    const base = path.resolve(root, `${stamp}-${slugify(label, 40)}`);
    for (let n = 1; ; n++) {
      const dir = n === 1 ? base : `${base}-${n}`;
      try {
        await mkdir(dir);
        return new RunDir(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
  }

  file(...parts: string[]): string {
    return path.join(this.path, ...parts);
  }

  async write(name: string, content: string | object): Promise<string> {
    const target = this.file(name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
    return target;
  }
}

/** 20261214-091530 in local time, so run folders sort by when they ran and read naturally. */
function localStamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-` +
    `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`
  );
}
