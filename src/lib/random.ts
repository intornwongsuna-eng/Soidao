/** Uniform float in [0,1) with 53 bits of entropy from crypto.getRandomValues (never Math.random). */
export function secureRandom(): number {
  const u = new Uint32Array(2);
  crypto.getRandomValues(u);
  return (u[0] * 2 ** 21 + (u[1] >>> 11)) / 2 ** 53;
}
/** Uniform integer in [0, n) without modulo bias. */
export function secureInt(n: number): number {
  const u = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / n) * n;
  do crypto.getRandomValues(u); while (u[0] >= limit);
  return u[0] % n;
}
