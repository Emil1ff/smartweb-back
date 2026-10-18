import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const sourceRoot = join(process.cwd(), 'src');

function runtimeTypeScriptFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return runtimeTypeScriptFiles(path);
    return entry.isFile() &&
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.spec.ts')
      ? [path]
      : [];
  });
}

describe('generic platform boundary', () => {
  it('keeps retired SmartCare runtime modules, imports and routes out of src', () => {
    const offenders = runtimeTypeScriptFiles(sourceRoot)
      .map((path) => ({
        path: relative(sourceRoot, path).replaceAll('\\', '/'),
        content: readFileSync(path, 'utf8'),
      }))
      .filter(
        ({ path, content }) =>
          /(^|\/)smart-?care(?:\/|$)/i.test(path) ||
          /modules\/smart-?care|SmartCareModule|['"`]\/?smartcare(?:\/|['"`])|\/smartcare(?:\/|['"`])|smartCare\./i.test(
            content,
          ),
      )
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });
});
