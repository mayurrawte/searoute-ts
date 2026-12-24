export type LngLat = [number, number];

/**
 * Unwrap a [-180, 180]-wrapped line so it renders continuously across the
 * antimeridian: each longitude is shifted by a multiple of 360° until the
 * step from the previous point is the short way round. MapLibre handles
 * out-of-range longitudes natively (issue #5).
 */
export function unwrapLine(coords: LngLat[]): LngLat[] {
  if (coords.length === 0) return [];
  const out: LngLat[] = [[coords[0][0], coords[0][1]]];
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

type Vec = [number, number, number];

const RAD = Math.PI / 180;

function toVec([lon, lat]: LngLat): Vec {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

function toLngLat([x, y, z]: Vec): LngLat {
  return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
}

function angle(a: Vec, b: Vec): number {
  return Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
}

export type Track = { points: LngLat[]; along: number[] };

/**
 * Split a route into short great-circle steps, so long legs curve on the globe
 * as the library measures them. `along` is the share of the voyage (0 to 1)
 * covered at each point.
 */
export function buildTrack(coords: LngLat[], stepDeg = 1): Track {
  const points: LngLat[] = [coords[0]];
  const along = [0];
  for (let i = 1; i < coords.length; i++) {
    const a = toVec(coords[i - 1]);
    const b = toVec(coords[i]);
    const w = angle(a, b);
    if (w < 1e-6) continue; // repeated point: acos rounding keeps this above 0
    const steps = Math.ceil(w / (stepDeg * RAD));
    const start = along[along.length - 1];
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const ka = Math.sin((1 - t) * w) / Math.sin(w);
      const kb = Math.sin(t * w) / Math.sin(w);
      points.push(
        toLngLat([a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb]),
      );
      along.push(start + w * t);
    }
  }
  const total = along[along.length - 1] || 1;
  return { points: unwrapLine(points), along: along.map((d) => d / total) };
}

/** Where the ship is, and which way it points, after a share of the voyage. */
export function positionAt({ points, along }: Track, share: number): { at: LngLat; heading: number } {
  if (points.length < 2) return { at: points[0], heading: 0 };
  let i = along.findIndex((d) => d >= share);
  if (i === -1) i = along.length - 1;
  i = Math.max(1, i);
  const [lon0, lat0] = points[i - 1];
  const [lon1, lat1] = points[i];
  const t = Math.min(1, Math.max(0, (share - along[i - 1]) / (along[i] - along[i - 1])));
  const heading = Math.atan2((lon1 - lon0) * Math.cos(((lat0 + lat1) / 2) * RAD), lat1 - lat0) / RAD;
  return { at: [lon0 + (lon1 - lon0) * t, lat0 + (lat1 - lat0) * t], heading };
}

/**
 * Centre and zoom that show a route on the globe, in a map of this size. A route
 * too long for one side of the globe gets the whole globe.
 */
export function globeView(points: LngLat[], width: number, height: number): { center: LngLat; zoom: number } {
  const vecs = points.map(toVec);
  // Step towards the farthest point, less each time: closes in on the middle of
  // the route's extent, so neither end slips round the back.
  let mid = vecs[0];
  let reach = 0;
  for (let i = 1; i <= 100; i++) {
    let far = vecs[0];
    for (const v of vecs) if (angle(mid, v) > angle(mid, far)) far = v;
    reach = angle(mid, far);
    const next = mid.map((m, k) => m + (far[k] - m) / (i + 1)) as Vec;
    const norm = Math.hypot(...next);
    mid = next.map((n) => n / norm) as Vec;
  }
  const size = Math.min(width, height);
  // Seen from MapLibre's camera (1.5 map heights away) a globe looks smaller
  // than its radius, so solve for the radius whose visible edge is `edge` px.
  const edge = size * 0.47;
  const k = (edge * edge) / (1.5 * height);
  const wholeGlobe = k + Math.sqrt(k * k + edge * edge);
  const radius = Math.max(wholeGlobe, (size * 0.4) / Math.sin(Math.min(Math.max(reach, 0.05), Math.PI / 2)));
  const center = toLngLat(mid);
  // A globe of zoom z has radius 512 * 2^z / 2π at the equator, larger towards the poles.
  return { center, zoom: Math.log2((radius * 2 * Math.PI * Math.cos(center[1] * RAD)) / 512) };
}

/**
 * Make a land outline safe to draw: rings that cross the antimeridian become
 * continuous, and Antarctica, which circles the pole, is closed along it.
 */
export function fixRing(ring: LngLat[]): LngLat[] {
  const out = unwrapLine(ring);
  const first = out[0];
  const last = out[out.length - 1];
  if (Math.abs(last[0] - first[0]) > 180) out.push([last[0], -90], [first[0], -90], first);
  const west = Math.min(...out.map((p) => p[0]));
  return west < -180 ? out.map(([lon, lat]) => [lon + 360, lat]) : out;
}
