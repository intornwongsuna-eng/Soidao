// The one `storage` every screen uses. It is this device's own database (Dexie) unless the device
// was connected to the central database (Supabase), in which case it forwards to SupabaseStorage.
import { DexieStorage } from './dexieStorage';
import type { Storage } from './storage';
import type { Profile, SupabaseStorage } from './supabaseStorage';

export const localStorageDb = new DexieStorage();
let active: Storage = localStorageDb;

const CONF_KEY = 'kvk-central';
export interface CentralConfig { url: string; key: string }

const envConfig = (): CentralConfig | null => {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  return url && key ? { url, key } : null;
};
/** Project URL + public (anon) key: built in at deploy time, or typed in on this device. */
export function centralDefaults(): CentralConfig | null { return envConfig(); }
export function centralConfig(): CentralConfig | null {
  try { const v = JSON.parse(localStorage.getItem(CONF_KEY) ?? 'null'); return v?.url && v?.key ? v : null; } catch { return null; }
}
export function saveCentralConfig(c: CentralConfig | null) {
  if (c) localStorage.setItem(CONF_KEY, JSON.stringify(c)); else localStorage.removeItem(CONF_KEY);
}

export async function makeClient(c: CentralConfig) {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(c.url, c.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'kvk-central-auth' } });
}

/** Thrown by init() when the device is set to use the central database but nobody is signed in. */
export class NeedLogin extends Error { constructor() { super('need_login'); } }

/** Called once before the app renders. */
export async function chooseBackend() {
  const conf = centralConfig();
  if (!conf) return;
  const client = await makeClient(conf);
  const { SupabaseStorage } = await import('./supabaseStorage');
  const signOut = async () => { await client.auth.signOut().catch(() => undefined); saveCentralConfig(null); };
  const central = new SupabaseStorage(client, localStorageDb, signOut);
  const { data } = await client.auth.getSession();
  if (!data.session) {
    // this device's own data stays readable (for the sign-in screen); init() asks for a sign-in
    const s = Object.create(localStorageDb) as DexieStorage;
    s.init = async () => { await localStorageDb.init(); throw new NeedLogin(); };
    active = s;
    return;
  }
  active = central;
}

export function isCentral() { return (active as Partial<SupabaseStorage>).backend === 'central'; }
export function centralProfile(): Profile | null { return (active as Partial<SupabaseStorage>).profile ?? null; }
/** After the manager PIN is checked on screen, keep it in memory for manager actions on the server. */
export function rememberManagerPin(pin: string) { (active as Partial<SupabaseStorage>).setManagerPin?.(pin); }

/** Sign out but stay on the central database: the next screen asks for an account (to switch branch accounts). */
export async function signOutCentral() {
  const conf = centralConfig();
  if (conf) { const c = await makeClient(conf); await c.auth.signOut({ scope: 'local' }).catch(() => undefined); }
}

/** Sign this device out of the central database and go back to its own data. */
export async function disconnectCentral() {
  const conf = centralConfig();
  if (conf) { const c = await makeClient(conf); await c.auth.signOut().catch(() => undefined); }
  saveCentralConfig(null);
}

export const storage: Storage = new Proxy({} as Storage, {
  get: (_t, k) => {
    const v = (active as unknown as Record<PropertyKey, unknown>)[k];
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(active) : v;
  },
});
