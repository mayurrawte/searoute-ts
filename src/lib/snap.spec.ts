import { coordEach, featureEach } from '@turf/meta';
import distance from '@turf/distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import test from 'ava';
import type { Feature, FeatureCollection, LineString, Point, Position } from 'geojson';

import { clearFinderCache, DEFAULT_MARNET } from './finder';
import { SnapFailedError, snapToNetwork } from './snap';

function pt(lon: number, lat: number): Feature<Point> {
  return { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } };
}

function net(...lines: Position[][]): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: lines.map((coordinates) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates },
    })),
  };
}

/** Reference implementation: measure every line, first one wins a tie. */
function snapByFullScan(point: Feature<Point>, network: FeatureCollection<LineString>) {
  let lineIndex = -1;
  let lineKm = Infinity;
  featureEach(network, (feature, idx) => {
    const d = pointToLineDistance(point, feature, { units: 'kilometers' });
    if (d < lineKm) {
      lineKm = d;
      lineIndex = idx;
    }
  });
  let snapped: Position = [];
  let distanceKm = Infinity;
  coordEach(network.features[lineIndex], (coord) => {
    const d = distance(point, coord, { units: 'kilometers' });
    if (d < distanceKm) {
      distanceKm = d;
      snapped = coord;
    }
  });
  return { snapped, distanceKm };
}

/** Small seeded generator (mulberry32), so a failure can be reproduced. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('snapping matches a full scan of the network', (t) => {
  const random = seededRandom(1);
  const points = [
    pt(121.5, 31),
    pt(-74.04, 40.69),
    pt(0, 90),
    pt(0, -90),
    pt(180, 0),
    pt(-180, 0),
    pt(190, -20), // longitude past the antimeridian
    pt(87, 46), // far inland
  ];
  for (let i = 0; i < 60; i++) points.push(pt(random() * 360 - 180, random() * 180 - 90));
  // Exactly on a shared vertex, where several lines tie at distance 0.
  for (let i = 0; i < 20; i++) {
    const line = DEFAULT_MARNET.features[Math.floor(random() * DEFAULT_MARNET.features.length)];
    const [lon, lat] = line.geometry.coordinates[0];
    points.push(pt(lon, lat));
  }

  for (const point of points) {
    const expected = snapByFullScan(point, DEFAULT_MARNET);
    const actual = snapToNetwork(point, DEFAULT_MARNET, 'origin');
    const label = `point ${point.geometry.coordinates.join(',')}`;
    t.deepEqual(actual.snapped.geometry.coordinates, expected.snapped, label);
    t.is(actual.distanceKm, expected.distanceKm, label);
  }
});

test('a long line counts where its arc runs, not only where its vertices are', (t) => {
  // The great circle between these vertices passes near 73°N, well outside their
  // latitude. The short line is closer to the point than either vertex is.
  const network = net(
    [
      [0, 73],
      [1, 85],
    ],
    [
      [-60, 60],
      [60, 60],
    ],
  );
  const point = pt(20, 72);
  const expected = snapByFullScan(point, network);
  t.deepEqual(expected.snapped, [60, 60]);
  t.deepEqual(snapToNetwork(point, network, 'origin').snapped.geometry.coordinates, [60, 60]);
});

test('the first line wins when two lines are equally near', (t) => {
  const network = net(
    [
      [0, 0],
      [0, 1],
      [0, 2],
    ],
    [
      [0, 2],
      [0, 1],
      [0, 0],
    ],
  );
  // Halfway between two vertices: the line order decides which one is returned.
  const point = pt(1, 0.5);
  t.deepEqual(
    snapToNetwork(point, network, 'origin').snapped.geometry.coordinates,
    snapByFullScan(point, network).snapped,
  );
});

test('snapping to an empty network throws SnapFailedError', (t) => {
  t.throws(() => snapToNetwork(pt(0, 0), net(), 'destination'), { instanceOf: SnapFailedError });
});

test('clearFinderCache also drops snapping data of a changed network', (t) => {
  const network = net([
    [0, 0],
    [1, 0],
  ]);
  snapToNetwork(pt(50, 0), network, 'origin');
  network.features.push(
    ...net([
      [50, 0],
      [51, 0],
    ]).features,
  );
  clearFinderCache();
  t.deepEqual(snapToNetwork(pt(50, 0), network, 'origin').snapped.geometry.coordinates, [50, 0]);
});
