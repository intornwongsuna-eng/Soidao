/**
 * App updates without surprises: a new version is downloaded in the background, but only applied
 * (page reload) when the app is sitting on the idle tree screen. Never during a draw or a reveal.
 */
let apply: ((reload?: boolean) => Promise<void>) | null = null;
let ready = false;
const listeners = new Set<() => void>();

export function setUpdater(fn: (reload?: boolean) => Promise<void>) { apply = fn; }
export function markUpdateReady() { ready = true; listeners.forEach((l) => l()); }
export function updateReady() { return ready; }
export function onUpdateReady(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
export function applyUpdate() { if (apply) void apply(true); else location.reload(); }
