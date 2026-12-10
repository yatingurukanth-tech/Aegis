import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolves a runtime file inside the repository `data/` directory regardless of
 * whether the server is launched from the repo root (e.g. Docker / Cloud Run)
 * or from the `apps/server` workspace directory during Vitest runs.
 */
export function resolveDataFilePath(filename: string): string {
  const candidates = [
    path.resolve(process.cwd(), 'data', filename),
    path.resolve(process.cwd(), '../../data', filename),
    path.resolve(MODULE_DIR, '../../../../data', filename),
    path.resolve(MODULE_DIR, '../../../data', filename),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0] ?? path.resolve(process.cwd(), 'data', filename);
}
