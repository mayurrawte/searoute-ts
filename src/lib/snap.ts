import distance from '@turf/distance';
import { degreesToRadians, point as turfPoint, radiansToLength } from '@turf/helpers';
import { coordEach } from '@turf/meta';
import pointToLineDistance from '@turf/point-to-line-distance';
import type { Feature, FeatureCollection, LineString, Point, Position } from 'geojson';

/** Thrown when an input point cannot be projected onto the network. */
export class SnapFailedError extends Error {
  readonly side: 'origin' | 'destination';
  readonly distanceKm: number;
  constructor(side: 'origin' | 'destination', distanceKm: number) {
    super(
      `Failed to snap ${side} to the maritime network` +
        (Number.isFinite(distanceKm) ? ` (nearest line is ${distanceKm.toFixed(1)} km away)` : ''),
    );
    this.name = 'SnapFailedError';
    this.side = side;
    this.distanceKm = distanceKm;
  }
}

export type SnapResult = {
  snapped: Feature<Point>;
  /** Great-circle distance from the input to the snapped network vertex, km. */
  distanceKm: number;
};

/**
 * One bounding cap (a circle on the sphere) per network line, packed as
 * `[x, y, z, radius]` — unit vector of the centre, angular radius in radians.
 */
type LineCaps = Float64Array;
const CAP_STRIDE = 4;

/**
 * Subtracted from every lower bound so floating-point error can never skip the
 * true nearest line. 1e-6 rad is about 6 m, far above the error of the maths.
 */
const BOUND_SLACK_RAD = 1e-6;

// Keyed by network identity, like the finder cache.
let capsCache = new WeakMap<FeatureCollection<LineString>, LineCaps>();

/** Drop the cached bounding caps of every network. */
export function clearSnapCache(): void {
  capsCache = new WeakMap();
}

function toUnitVector(position: Position): [number, number, number] {
  const lon = degreesToRadians(position[0]);
  const lat = degreesToRadians(position[1]);
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

function angleFromDot(dot: number): number {
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

function capsOf(network: FeatureCollection<LineString>): LineCaps {
  const cached = capsCache.get(network);
  if (cached) return cached;

  const caps = new Float64Array(network.features.length * CAP_STRIDE);
  network.features.forEach((feature, idx) => {
    const vectors = (feature.geometry?.coordinates ?? []).map(toUnitVector);
    let x = 0;
    let y = 0;
    let z = 0;
    for (const v of vectors) {
      x += v[0];
      y += v[1];
      z += v[2];
    }
    const norm = Math.hypot(x, y, z);
    x /= norm;
    y /= norm;
    z /= norm;

    let radius = 0;
    for (const v of vectors) {
      radius = Math.max(radius, angleFromDot(x * v[0] + y * v[1] + z * v[2]));
    }
    // A cap smaller than a hemisphere contains the great-circle arc between any
    // two points in it, so it contains the whole line and not only its vertices.
    // Anything else gets an infinite radius, which means "always measure".
    const offset = idx * CAP_STRIDE;
    caps[offset] = x;
    caps[offset + 1] = y;
    caps[offset + 2] = z;
    caps[offset + 3] = radius < Math.PI / 2 ? radius : Infinity;
  });
  capsCache.set(network, caps);
  return caps;
}

/**
 * Find the line nearest to `pt`. Measuring a line exactly is slow, so each line
 * first gets a cheap lower bound from its cap, and is skipped when that bound is
 * already further than the best line so far. The result is the same as measuring
 * every line, including ties, where the first line in the network wins.
 */
function findNearestLine(
  pt: Feature<Point>,
  network: FeatureCollection<LineString>,
): { index: number; distanceKm: number } {
  const caps = capsOf(network);
  const count = caps.length / CAP_STRIDE;
  const [px, py, pz] = toUnitVector(pt.geometry.coordinates);

  const lowerBoundsKm = new Float64Array(count);
  let closestBoundIndex = 0;
  for (let i = 0; i < count; i++) {
    const offset = i * CAP_STRIDE;
    const toCentre = angleFromDot(
      px * caps[offset] + py * caps[offset + 1] + pz * caps[offset + 2],
    );
    lowerBoundsKm[i] = radiansToLength(toCentre - caps[offset + 3] - BOUND_SLACK_RAD, 'kilometers');
    if (lowerBoundsKm[i] < lowerBoundsKm[closestBoundIndex]) closestBoundIndex = i;
  }

  let index = -1;
  let distanceKm = Infinity;
  const measure = (i: number) => {
    const d = pointToLineDistance(pt, network.features[i], { units: 'kilometers' });
    if (d < distanceKm || (d === distanceKm && i < index)) {
      distanceKm = d;
      index = i;
    }
  };

  // Start with the most promising line, so that most others can be skipped.
  if (count > 0) measure(closestBoundIndex);
  for (let i = 0; i < count; i++) {
    if (i === closestBoundIndex || lowerBoundsKm[i] > distanceKm) continue;
    measure(i);
  }
  return { index, distanceKm };
}

/**
 * Snap a point onto the nearest vertex of the network.
 *
 * The function works in two passes — first find the nearest LineString
 * (point-to-segment distance), then find the nearest vertex on that line. This
 * is the same approach used by the original Eurostat searoute Java library.
 *
 * If `maxKm` is provided and the input is further than `maxKm` from any line,
 * `SnapFailedError` is thrown rather than silently snapping to a faraway
 * coast — useful to catch landlocked or typo'd inputs early.
 */
export function snapToNetwork(
  pt: Feature<Point>,
  network: FeatureCollection<LineString>,
  side: 'origin' | 'destination',
  maxKm?: number,
): SnapResult {
  const { index: nearestLineIndex, distanceKm: nearestLineDistance } = findNearestLine(pt, network);

  if (nearestLineIndex < 0) throw new SnapFailedError(side, Infinity);
  if (maxKm !== undefined && nearestLineDistance > maxKm) {
    throw new SnapFailedError(side, nearestLineDistance);
  }

  let nearestCoord: Feature<Point> | undefined;
  let nearestVertexDist = Infinity;
  coordEach(network.features[nearestLineIndex], (coord) => {
    const candidate = turfPoint(coord);
    const d = distance(pt, candidate, { units: 'kilometers' });
    if (d < nearestVertexDist) {
      nearestVertexDist = d;
      nearestCoord = candidate;
    }
  });

  if (!nearestCoord) throw new SnapFailedError(side, nearestLineDistance);
  return { snapped: nearestCoord, distanceKm: nearestVertexDist };
}
