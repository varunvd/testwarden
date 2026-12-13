import path from 'node:path';
import ts from 'typescript';
import { PACKAGE_ROOT } from '../paths.js';
import type { Finding } from './checks.js';

/** Where the candidate test pretends to live, so '@playwright/test' resolves from this package. */
export const VIRTUAL_TEST_FILE = path.join(PACKAGE_ROOT, 'generated', 'candidate.spec.ts');

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
  types: ['node'],
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  esModuleInterop: true,
};

let previous: ts.Program | undefined;

/** Compiles the candidate in memory with strict settings. Nothing is written to disk. */
export function typeCheck(code: string): Finding[] {
  const host = ts.createCompilerHost(OPTIONS, true);
  const isCandidate = (fileName: string) => path.resolve(fileName) === VIRTUAL_TEST_FILE;
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) =>
    isCandidate(fileName)
      ? ts.createSourceFile(fileName, code, languageVersion, true, ts.ScriptKind.TS)
      : getSourceFile.call(host, fileName, languageVersion, onError, shouldCreate);
  host.fileExists = (fileName) => isCandidate(fileName) || fileExists.call(host, fileName);
  host.readFile = (fileName) => (isCandidate(fileName) ? code : readFile.call(host, fileName));

  const program = ts.createProgram({
    rootNames: [VIRTUAL_TEST_FILE],
    options: OPTIONS,
    host,
    oldProgram: previous,
  });
  previous = program;

  return ts
    .getPreEmitDiagnostics(program)
    .filter((d) => !d.file || isCandidate(d.file.fileName))
    .map((d) => ({
      check: 'typescript',
      severity: 'error',
      ...(d.file && d.start !== undefined
        ? { line: d.file.getLineAndCharacterOfPosition(d.start).line + 1 }
        : {}),
      message: ts.flattenDiagnosticMessageText(d.messageText, ' '),
    }));
}
