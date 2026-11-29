// Test harness: a real PostgreSQL (PGlite, in-process) loaded with the Supabase migration + seed,
// plus a tiny stand-in for supabase-js `.rpc()` so SupabaseStorage can run against it.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const root = new URL('..', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

export const USERS = {
  b1: '00000000-0000-0000-0000-0000000000b1',
  b3: '00000000-0000-0000-0000-0000000000b3',
  hq: '00000000-0000-0000-0000-00000000000f',
} as const;

export async function makeDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  // Supabase provides auth.uid() from the signed-in user's token; here it comes from a setting.
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `);
  const migrations = readdirSync(new URL('supabase/migrations/', root)).filter((f) => f.endsWith('.sql')).sort();
  await db.exec(read('supabase/migrations/' + migrations[0]));
  await db.exec(read('supabase/seed.sql'));
  for (const f of migrations.slice(1)) await db.exec(read('supabase/migrations/' + f));
  await db.exec(`
    insert into kvk_profile values ('${USERS.b1}', 'branch', 'b1', 'สาขา 1');
    insert into kvk_profile values ('${USERS.b3}', 'branch', 'b3', 'สาขา 3');
    insert into kvk_profile values ('${USERS.hq}', 'hq', null, 'สำนักงานใหญ่');
  `);
  return db;
}

export async function as(db: PGlite, user: string | null) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user ?? '']);
}

/** Call kvk_* with named args, like supabase.rpc(). Throws Error('KVK:code') like the server would. */
export async function call<T = unknown>(db: PGlite, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const keys = Object.keys(args);
  const sql = `select ${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  // jsonb parameters get JSON text (as PostgREST does); the rest go as plain values
  const JSONB = new Set(['p_value', 'p_before', 'p_after', 'p_filter', 'p_req', 'p_patch', 'p_staff']);
  const vals = keys.map((k) => { const v = args[k]; return v === null || v === undefined ? null : JSONB.has(k) || typeof v === 'object' ? JSON.stringify(v) : v; });
  const res = await db.query<{ r: T }>(sql, vals);
  return res.rows[0]?.r as T;
}

/** Minimal supabase-js look-alike: rpc(fn, args) -> { data, error } with the server's message. */
export function fakeClient(db: PGlite) {
  return {
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      try { return { data: await call(db, fn, args), error: null }; }
      catch (e) { return { data: null, error: { message: (e as Error).message, code: 'P0001' } }; }
    },
  };
}
