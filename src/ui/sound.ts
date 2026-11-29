/** Four synthesized sounds (no audio files, works offline). Starts only after the first tap (iOS rule). */
let ctx: AudioContext | null = null;
let muted = false;
export const setMuted = (m: boolean) => { muted = m; };
export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') void ctx.resume();
}
function tone(freq: number, start: number, dur: number, gain = 0.18, type: OscillatorType = 'sine') {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur + 0.05);
}
const bell = (f: number, t: number, g = 0.16) => { tone(f, t, 1.4, g); tone(f * 2.76, t, 0.6, g * 0.25); tone(f * 5.4, t, 0.3, g * 0.1); };
const ok = () => !!ctx && !muted;

export const sfx = {
  /** 1. resting chime on the idle tree */
  chime() { if (!ok()) return; bell(1318.5, 0); bell(1568, 0.18, 0.12); },
  /** 2. tapping a star */
  tap() { if (!ok()) return; tone(1760, 0, 0.12, 0.12, 'triangle'); tone(2637, 0.03, 0.1, 0.06); },
  /** 3. star leaves the branch and flies */
  fly() {
    if (!ok() || !ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(500, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(1800, ctx.currentTime + 0.7);
    g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.1, ctx.currentTime + 0.1); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.8);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.85);
  },
  /** 4. card opens - stronger by tier */
  open(tier: 'gold' | 'silver' | 'green') {
    if (!ok()) return;
    if (tier === 'gold') { [1046.5, 1318.5, 1568, 2093].forEach((f, i) => bell(f, i * 0.11, 0.2)); bell(2637, 0.5, 0.12); }
    else if (tier === 'silver') { bell(1318.5, 0, 0.16); bell(1760, 0.14, 0.14); }
    else { bell(1568, 0, 0.13); }
  },
};
