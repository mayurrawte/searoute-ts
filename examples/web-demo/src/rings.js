// Plain JavaScript, because the page generator in scripts/ runs it without a build.

/** @typedef {[number, number]} LngLat */

/**
 * Unwrap a [-180, 180]-wrapped line so it renders continuously across the
 * antimeridian: each longitude is shifted by a multiple of 360° until the
 * step from the previous point is the short way round. MapLibre handles
 * out-of-range longitudes natively (issue #5).
 *
 * @param {LngLat[]} coords
 * @returns {LngLat[]}
 */
export function unwrapLine(coords) {
  if (coords.length === 0) return [];
  /** @type {LngLat[]} */
  const out = [[coords[0][0], coords[0][1]]];
  let offset = 0;
  for (let i = 1; i < coords.length; i++) {
    let lon = coords[i][0] + offset;
    const prev = out[i - 1][0];
    while (lon - prev > 180) {
      offset -= 360;
      lon -= 360;
    }
    while (lon - prev <= -180) {
      offset += 360;
      lon += 360;
    }
    out.push([lon, coords[i][1]]);
  }
  return out;
}

/**
 * Make a land outline safe to draw: rings that cross the antimeridian become
 * continuous, and Antarctica, which circles the pole, is closed along it.
 *
 * @param {LngLat[]} ring
 * @returns {LngLat[]}
 */
export function fixRing(ring) {
  const out = unwrapLine(ring);
  const first = out[0];
  const last = out[out.length - 1];
  if (Math.abs(last[0] - first[0]) > 180) out.push([last[0], -90], [first[0], -90], first);
  const west = Math.min(...out.map((p) => p[0]));
  return west < -180 ? out.map(([lon, lat]) => [lon + 360, lat]) : out;
}
