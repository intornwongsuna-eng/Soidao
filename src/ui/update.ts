/**
 * App updates without surprises: a new version downloads in the background and is applied (page reload)
 * only when no customer is mid-flow: right after the app opens, or on the idle tree / setup screen.
 * Never during a draw or a reveal. Staff can also force a check from the back office.
 */
let apply: ((reload?: boolean) => Promise<void>) | null = null;
let ready = false;
const bootAt = Date.now();
const listeners = new Set<() => void>();

export function setUpdater(fn: (reload?: boolean) => Promise<void>) { apply = fn; }
export function markUpdateReady() { ready = true; listeners.forEach((l) => l()); }
export function updateReady() { return ready; }
export function onUpdateReady(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
export function applyUpdate() { if (apply) void apply(true); else location.reload(); }
/** True during the first seconds after the app opened: nothing is in progress yet, so updating now is safe. */
export const justOpened = () => Date.now() - bootAt < 8000;

/** Ask the server for a new version now. Resolves 'updating' (page will reload) or 'latest'. */
export async function checkForUpdate(): Promise<'updating' | 'latest' | 'offline'> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) return 'latest';
    await reg.update();
    // give a found update a moment to install
    for (let i = 0; i < 20 && reg.installing; i++) await new Promise((r) => setTimeout(r, 250));
    if (reg.waiting || ready) { applyUpdate(); return 'updating'; }
    return 'latest';
  } catch { return 'offline'; }
}
