import { randomUUID } from 'node:crypto';
import type { AppDatabase } from './db';

const prefix = 'diagnosticKey:';
export const validKey = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);

export interface DiagnosticIndex {
  scope(): { id: number; revision: number };
  key(id: number, create: boolean): string | null;
  liveKeys(): Set<string> | null;
}

// Row numbers can be reused after restoring an earlier backup. Never use them as file names.
// A random key is created on the first error, not on viewing an empty report.
export function diagnosticIndex(database: () => AppDatabase | null): DiagnosticIndex {
  return {
    scope() {
      const db = database();
      if (!db) return { id:0, revision:0 };
      try {
        const id = db.raw().prepare('SELECT id FROM profiles WHERE is_active = 1 ORDER BY id LIMIT 1')
          .pluck().get() as number | undefined;
        return { id:id ?? 0, revision:db.profileRevision };
      } catch {
        // No reliable active profile. Do not read any profile or pre-login records.
        return { id:-1, revision:-1 };
      }
    },
    key(id, create) {
      const db = database();
      if (!db || id <= 0) return null;
      const existing = db.getMeta(prefix + id);
      if (validKey(existing)) return existing;
      if (!create) return null;
      const fresh = randomUUID();
      db.setMeta(prefix + id, fresh);
      return fresh;
    },
    liveKeys() {
      const db = database();
      if (!db) return null;
      const keys = db.raw().prepare(
        'SELECT m.value FROM profiles p JOIN meta m ON m.key = ? || p.id'
      ).pluck().all(prefix);
      return new Set(keys.filter(validKey));
    },
  };
}

// Called inside the same transaction that deletes the profile and its authorization.
export function unlinkDiagnosticKey(db: AppDatabase, id: number): string | null {
  const key = db.getMeta(prefix + id);
  db.deleteMeta(prefix + id);
  return validKey(key) ? key : null;
}
