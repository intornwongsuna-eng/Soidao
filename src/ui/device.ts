export type PerfTier = 'high' | 'mid' | 'low';

export function perfTier(): PerfTier {
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
  if (cores <= 4 || mem <= 2) return 'low';
  if (cores <= 6 || mem <= 4) return 'mid';
  return 'high';
}

export function hasWebGL() {
  if (new URLSearchParams(location.search).has('nogl')) return false;
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

let lock: { release(): Promise<void> } | null = null;
export async function keepAwake() {
  try {
    const wl = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (wl && document.visibilityState === 'visible' && !lock) {
      lock = await wl.request('screen');
      (lock as unknown as EventTarget).addEventListener?.('release', () => { lock = null; });
    }
  } catch { /* not supported or denied */ }
}

export async function persistStorage(): Promise<boolean> {
  try { return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false; } catch { return false; }
}

export function vibrate(pattern: number | number[]) { try { navigator.vibrate?.(pattern); } catch { /* iOS */ } }
