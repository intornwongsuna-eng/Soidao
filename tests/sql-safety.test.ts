// Supabase refuses UPDATE / DELETE without WHERE (safeupdate), which PGlite does not check.
// Check the latest definition of every kvk_* function, plus the top-level statements of each migration.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const dir = new URL('../supabase/migrations/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

/** Statements starting with UPDATE or DELETE that have no WHERE before their semicolon. */
function unguarded(sql: string) {
  const out: string[] = [];
  for (const m of sql.matchAll(/^\s*(update|delete\s+from)\b[^;]*;/gim)) if (!/\bwhere\b/i.test(m[0])) out.push(m[0].trim());
  return out;
}

describe('SQL safe for Supabase', () => {
  it('the current version of every function has a WHERE on each UPDATE / DELETE', () => {
    const latest = new Map<string, string>();
    for (const f of files) {
      const sql = readFileSync(new URL(f, dir), 'utf8');
      for (const m of sql.matchAll(/create or replace function (kvk\w*)\([\s\S]*?end \$\$;/g)) latest.set(m[1], m[0]);
    }
    expect(latest.size).toBeGreaterThan(30);
    const bad = [...latest].flatMap(([name, body]) => unguarded(body).map((s) => `${name}: ${s}`));
    expect(bad).toEqual([]);
  });

  it('top-level statements in migrations have a WHERE too', () => {
    for (const f of files) {
      const sql = readFileSync(new URL(f, dir), 'utf8').replace(/create or replace function[\s\S]*?end \$\$;/g, '').replace(/do \$\$[\s\S]*?end \$\$;/g, '');
      expect(unguarded(sql), f).toEqual([]);
    }
  });
});
