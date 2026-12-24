import { describe, expect, it } from 'vitest';

import { buildTrack, globeView, type LngLat, positionAt } from './geo.js';
import { fixRing, unwrapLine } from './rings.js';

describe('unwrapLine', () => {
  it('returns an empty array for empty input', () => {
    expect(unwrapLine([])).toEqual([]);
  });

  it('leaves lines that never cross the antimeridian untouched', () => {
    const line: LngLat[] = [
      [139.6, 35.4],
      [150.0, 37.0],
      [170.0, 40.0],
    ];
    expect(unwrapLine(line)).toEqual(line);
  });

  it('unwraps an eastward crossing so the line stays continuous', () => {
    expect(
      unwrapLine([
        [170, 40],
        [-175, 42],
      ]),
    ).toEqual([
      [170, 40],
      [185, 42],
    ]);
  });

  it('unwraps a westward crossing so the line stays continuous', () => {
    expect(
      unwrapLine([
        [-170, 40],
        [175, 42],
      ]),
    ).toEqual([
      [-170, 40],
      [-185, 42],
    ]);
  });

  it('keeps every consecutive longitude delta under 180° on a transpacific line', () => {
    // Shape of a Yokohama → LA route as the library returns it: wrapped to
    // [-180, 180], jumping from +179.x to -179.x mid-Pacific.
    const line: LngLat[] = [
      [139.6, 35.4],
      [160.0, 42.0],
      [179.5, 45.0],
      [-179.5, 45.2],
      [-150.0, 40.0],
      [-118.3, 33.7],
    ];
    const out = unwrapLine(line);
    for (let i = 1; i < out.length; i++) {
      expect(Math.abs(out[i][0] - out[i - 1][0])).toBeLessThan(180);
    }
    // Latitudes and point count must be preserved.
    expect(out.map((c) => c[1])).toEqual(line.map((c) => c[1]));
    expect(out).toHaveLength(line.length);
  });

  it('accumulates the offset across the rest of the line after a crossing', () => {
    const out = unwrapLine([
      [178, 10],
      [-178, 11],
      [-160, 12],
    ]);
    expect(out).toEqual([
      [178, 10],
      [182, 11],
      [200, 12],
    ]);
  });

  it('does not mutate its input', () => {
    const line: LngLat[] = [
      [179, 0],
      [-179, 1],
    ];
    unwrapLine(line);
    expect(line).toEqual([
      [179, 0],
      [-179, 1],
    ]);
  });
});

describe('buildTrack', () => {
  it('keeps both ends and splits a long leg into short steps', () => {
    const { points, along } = buildTrack([
      [0, 0],
      [90, 0],
    ]);
    expect(points[0]).toEqual([0, 0]);
    expect(points.at(-1)![0]).toBeCloseTo(90);
    expect(points).toHaveLength(91);
    expect(along[0]).toBe(0);
    expect(along.at(-1)).toBe(1);
  });

  it('follows the great circle, not a line of constant heading', () => {
    const { points } = buildTrack([
      [-60, 50],
      [0, 50],
    ]);
    expect(Math.max(...points.map((p) => p[1]))).toBeGreaterThan(53);
  });

  it('stays continuous across the antimeridian', () => {
    const { points } = buildTrack([
      [170, 40],
      [-170, 40],
    ]);
    expect(points.at(-1)![0]).toBeCloseTo(190);
  });

  it('skips repeated points', () => {
    const { points } = buildTrack([
      [10, 10],
      [10, 10],
      [10.5, 10],
    ]);
    expect(points).toHaveLength(2);
  });
});

describe('positionAt', () => {
  const track = buildTrack([
    [0, 0],
    [10, 0],
    [10, 30],
  ]);

  it('moves by distance and points along the leg', () => {
    const quarter = positionAt(track, 0.25);
    expect(quarter.at[0]).toBeCloseTo(10);
    expect(quarter.at[1]).toBeCloseTo(0);
    expect(quarter.heading).toBeCloseTo(90);
    expect(positionAt(track, 0.5).at[1]).toBeCloseTo(10);
    expect(positionAt(track, 0.5).heading).toBeCloseTo(0);
  });

  it('starts and ends at the ports', () => {
    expect(positionAt(track, 0).at).toEqual([0, 0]);
    expect(positionAt(track, 1).at[1]).toBeCloseTo(30);
  });

  it('handles a route with a single point', () => {
    expect(positionAt(buildTrack([[5, 5]]), 0.5).at).toEqual([5, 5]);
  });
});

describe('globeView', () => {
  it('centres a Pacific route on the Pacific', () => {
    const { center } = globeView(
      [
        [150, 0],
        [-150, 0],
      ],
      800,
      800,
    );
    expect(Math.abs(center[0])).toBeGreaterThan(179);
  });

  it('zooms in further for a short route', () => {
    const short = globeView([[0, 50], [5, 52]], 800, 800).zoom;
    const long = globeView([[0, 50], [100, 0]], 800, 800).zoom;
    expect(short).toBeGreaterThan(long);
  });
});

describe('fixRing', () => {
  it('keeps a ring that crosses the antimeridian in one piece', () => {
    const ring = fixRing([
      [179, -17],
      [-179, -17],
      [-179, -16],
      [179, -17],
    ]);
    expect(ring.map((p) => p[0])).toEqual([179, 181, 181, 179]);
  });

  it('starts on the east side of the antimeridian just as well', () => {
    const ring = fixRing([
      [-179, -17],
      [179, -17],
      [-179, -17],
    ]);
    expect(ring.map((p) => p[0])).toEqual([181, 179, 181]);
  });

  it('closes a ring around the pole along the pole', () => {
    const ring = fixRing([
      [-180, -80],
      [-60, -75],
      [60, -70],
      [180, -80],
    ]);
    expect(ring.slice(-3)).toEqual([
      [180, -90],
      [-180, -90],
      [-180, -80],
    ]);
  });
});
