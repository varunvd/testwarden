/** One line of a diff: kept, removed or added, with its line numbers before and after. */
export interface DiffLine {
  kind: ' ' | '-' | '+';
  text: string;
  before: number | null;
  after: number | null;
}

/** Lines of `before` and `after`, matched by their longest common subsequence. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  // common[i][j]: length of the longest common subsequence of a[i..] and b[j..].
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const at = (i: number, j: number) => common[i]?.[j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = common[i];
      if (row) row[j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: ' ', text: a[i] ?? '', before: i + 1, after: j + 1 });
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && at(i + 1, j) >= at(i, j + 1))) {
      lines.push({ kind: '-', text: a[i] ?? '', before: i + 1, after: null });
      i++;
    } else {
      lines.push({ kind: '+', text: b[j] ?? '', before: null, after: j + 1 });
      j++;
    }
  }
  return lines;
}

/** The changes with `context` unchanged lines around each, in unified diff format. */
export function unifiedDiff(before: string, after: string, context = 2): string {
  const lines = lineDiff(before, after);
  const changed = lines.flatMap((line, index) => (line.kind === ' ' ? [] : [index]));
  if (changed.length === 0) return '';

  // Group changes whose context overlaps into hunks.
  const hunks: [number, number][] = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(lines.length - 1, index + context);
    const last = hunks.at(-1);
    if (last && start <= last[1] + 1) last[1] = end;
    else hunks.push([start, end]);
  }
  return hunks
    .map(([start, end]) => {
      const slice = lines.slice(start, end + 1);
      const firstBefore = slice.find((l) => l.before !== null)?.before ?? 0;
      const firstAfter = slice.find((l) => l.after !== null)?.after ?? 0;
      const countBefore = slice.filter((l) => l.kind !== '+').length;
      const countAfter = slice.filter((l) => l.kind !== '-').length;
      return [
        `@@ -${firstBefore},${countBefore} +${firstAfter},${countAfter} @@`,
        ...slice.map((l) => `${l.kind}${l.text}`),
      ].join('\n');
    })
    .join('\n');
}
