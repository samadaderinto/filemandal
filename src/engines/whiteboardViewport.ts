/** Signed screen pixels per second. Capture can carry the pointer outside the canvas. */
export function edgeSpeed(position: number, extent: number): number {
  if (extent <= 0) return 0;
  const band: number = Math.min(48, extent / 4);
  const distance: number = Math.min(position, extent - position);
  const strength: number = Math.max(0, 1 - Math.max(0, distance) / band);
  return strength === 0 ? 0 : (position < extent / 2 ? 800 : -800) * strength ** 2;
}

export function anchoredOffset(offset: number, pixel: number, from: number, to: number): number {
  return offset + pixel / to - pixel / from;
}
