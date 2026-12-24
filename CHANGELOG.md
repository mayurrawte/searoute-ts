# Changelog

## 2.3.3 — 2026-12-24

### Fixed
- `returnPassages` no longer reports `malacca` for routes that only start or end
  at Singapore, such as Singapore to Shanghai or Sydney. The area used to detect
  the strait included Singapore and part of Malaysia's east coast. Routes are
  unchanged.
- Routes past Jeju, South Korea, such as Shanghai to Busan, no longer run across
  the island. They go around it and are slightly longer. This applies to all three
  bundled networks.

## 2.3.2 — 2026-12-24

### Changed
- Snapping a point to the network no longer measures the exact distance to every
  line. Lines that cannot be the nearest are skipped, which makes a typical
  `seaRoute` call about 10 times faster after the first one. Snapped points and
  routes are unchanged. Thanks to @edwardrenton. (#46)
- The `license` field is now `MIT AND EUPL-1.2` instead of `MIT`. The code is still
  MIT; the bundled Eurostat network has always been EUPL-1.2, and the package now
  says so and includes a `NOTICE` and the licence text. (#45)

## 2.3.1 — 2026-10-14

### Changed
- When origin and destination snap to the same network vertex (points closer
  together than the network resolution), `NoRouteError` now says so instead of
  the generic "No sea route found between origin and destination". Same error
  class, so existing `instanceof` checks are unaffected.

## 2.3.0 — 2026-08-20

### Added
- `@searoute-ts/mcp` — an MCP server (in `examples/mcp-server`) exposing
  `sea_route`, `sea_route_alternatives`, and `sea_route_multi` as tools so AI
  agents can compute sea routes directly. (#13)
- Optional higher-resolution networks as **subpath exports**. Import
  `DEFAULT_MARNET` from `searoute-ts/marnet-20km` (Eurostat `marnet_plus_20km`,
  ~29,581 segments) or `searoute-ts/marnet-50km` (~15,498 segments) and pass it
  to the `network` option for finer coastal routing than the bundled 100 km
  default. Each variant ships once as a shared `dist/data/marnet-<res>.cjs`
  asset that both the CJS and ESM builds load at runtime (building on #10), so
  importing a variant doesn't bloat the core or duplicate data across builds.
  `scripts/build-marnet.cjs` now takes a resolution label and can generate any
  Eurostat resolution (5/10/20/50/100 km); the 10 km and 5 km networks are too
  large to bundle and are documented for use via `loadNetwork`. A size/accuracy
  tradeoff table was added to the README. (#11)
- `via` option — require a route to traverse named passages, the inverse of
  `restrictions`. `seaRoute(o, d, { via: ['panama'] })` forces a Pacific + Panama
  routing; `via` accepts the same `Passage` names as `restrictions` and visits
  multiple passages in order (routing `origin → passage → destination` through
  each passage's location via the multi-leg machinery). A passage named in `via`
  is never blocked out from under the requirement (so `via: ['northeast']` needs
  no `allowArctic`); naming a passage in both `via` and `restrictions` throws
  `NoRouteError`. (#8)
- Emissions & ECA/SECA reporting (opt-in, rough estimates). Pass
  `emissions: true` to fill new `properties`:
  - `ecaKm` / `ecaFraction` — how much of the route lies inside ECA/SECA
    emission-control areas (Baltic, North Sea, Mediterranean, North American, US
    Caribbean). The zones ship behind a new `searoute-ts/eca` subpath export
    (bounding-box approximations of the IMO MARPOL Annex VI areas); importing it
    registers them, so the core stays lean. Also exports `ECA_ZONES`,
    `registerEcaZones`, `getEcaZones`, `hasEcaZones`, `ecaDistanceKm`, `EcaZone`,
    `EcaBbox`.
  - `co2eTonnes` — a rough CO₂e estimate (`distance × vessel-class factor`), when
    a `vesselClass` or `co2eFactorKgPerKm` is given. Factors derive transparently
    from representative fuel burn and the IMO HFO CO₂ conversion; `glecInflation`
    applies the GLEC ~15 % distance uplift. New exports `VESSEL_CLASSES`,
    `co2eFactorKgPerKm`, `CO2_PER_TONNE_FUEL`, `VesselClass`, `VesselClassSpec`.
    Documented clearly as estimates, not certified figures. (#12)

## 2.2.0 — 2026-07-03

### Added
- Port-code (UN/LOCODE) input: `seaRoute`, `seaRouteMulti` and
  `seaRouteAlternatives` accept a code string (e.g. `seaRoute('CNSHA', 'NLRTM')`)
  anywhere a point is accepted, mixable with coordinates. The ~1 600-port dataset
  ships behind the new `searoute-ts/ports` subpath export (source:
  [marchah/sea-ports](https://github.com/marchah/sea-ports), MIT, based on
  UN/LOCODE), so the core stays lean — importing the subpath registers the
  resolver. New `searoute-ts/ports` exports `lookupPort`, `resolvePort`, `PORTS`,
  `PORT_COUNT`, `Port`, `PortRecord`; the core adds `UnknownPortError`,
  `registerPortResolver` and a `PortResolver` type. Unknown codes throw
  `UnknownPortError`. (#7)
- `loadPorts(url, options?)` — optionally fetch the UN/LOCODE port dataset from a
  URL/CDN at runtime and register it, enabling `seaRoute('CNSHA', 'NLRTM')`
  without bundling the `searoute-ts/ports` dataset. The dataset also ships as a
  raw `dist/ports.json`, so it is served versioned by jsDelivr/unpkg
  (`https://cdn.jsdelivr.net/npm/searoute-ts@latest/dist/ports.json`). Uses the
  global `fetch`; pass `{ fetch }` to override. (#7)

## 2.1.0 — 2026-07-03

### Added
- `loadNetwork(url, options?)` — optionally fetch the maritime network from a
  URL (CDN/host) at runtime and pass it via the existing `network` option,
  instead of using the bundled copy. Non-breaking: the bundled network stays
  the default and `seaRoute` remains synchronous. The network is also published
  as a CORS-enabled asset on the demo's GitHub Pages site
  (`/searoute-ts/marnet.json`).
- `antimeridian` option on `seaRoute` / `seaRouteMulti` for map-ready output of
  routes crossing the ±180° dateline. `'unwrap'` returns one continuous
  `LineString` (longitudes may exceed ±180°, ideal for MapLibre/Leaflet/Deck.gl);
  `'split'` returns a `MultiLineString` cut at ±180° (RFC 7946-friendly). Default
  is unchanged (wrapped `LineString`). New `Antimeridian` and
  `SeaRouteMultiFeature` exports. (#9)

### Changed
- The Eurostat network is no longer inlined into each build. It now ships once
  as a single shared `dist/data/marnet.cjs` asset that both the CJS and ESM
  builds load at runtime, roughly halving the published package size
  (~329 KB → ~184 KB packed, ~2.5 MB → ~1.3 MB unpacked). No API change. (#10)

## 2.0.1 — 2026-07-02

### Fixed
- Passage detection now uses an exact segment-vs-bbox intersection
  (Liang–Barsky) instead of sampling 5 points along each network edge. Narrow
  straits could slip between samples: `restrictions: ['bosporus']` silently
  failed to block the Bosporus (the strait sits mid-way along a long network
  edge), and `returnPassages` never reported it. Affects all bbox-detected
  passages (`bosporus`, `ormuz`, `sunda`, `cape_horn`) and makes the labelled
  ones more robust too.

### Added
- Tests: `NoRouteError` is actually thrown when restrictions sever the only
  path (Odessa with the Bosporus blocked); `returnPassages` reports straits
  crossed mid-edge.
- CI: lint, format check, build, and tests on Node 18/20/22 for every push
  and pull request.

### Demo
- Basemap switched from Carto (now rejects cross-origin tile requests) to
  OpenStreetMap (#4).
- Routes crossing the antimeridian (e.g. Yokohama → LA) no longer render as a
  straight line across the map — longitudes are unwrapped before rendering (#5).

## 2.0.0 — 2026-05-14

Major modernisation. Breaking changes; see migration notes below.

### Added
- `restrictions` option to forbid named passages (Suez, Panama, Gibraltar,
  Bab-el-Mandeb, Bosphorus, Hormuz, Malacca, Sunda, Dover, Kiel, Corinth, Bering,
  Magellan, Cape Horn, Northwest Passage, Northeast Passage). Implemented as a
  weight function over the Dijkstra graph; zero-weight edges are non-passable.
- `allowArctic` option (default `false`) — gates the Northwest and Northeast
  Passages, which are mathematically the shortest path for many Asia-Europe
  pairs but ice-blocked most of the year.
- `vesselDraftMeters` option — auto-blocks canals whose draft limit the vessel
  exceeds. Limits exposed via `CANAL_MAX_DRAFT_M` (Panama 15.2 m, Suez 20.1 m,
  Kiel 7.0 m, Corinth 7.3 m).
- `maxSnapDistanceKm` option — throw `SnapFailedError` when an input is
  further than the threshold from any sea route.
- `network` option — bring your own marnet `FeatureCollection<LineString>`.
- `speedKnots` option → `properties.durationHours`.
- `appendOriginDestination` option to prepend/append the raw input points.
- `returnPassages` option → `properties.passages` lists straits the route crossed.
- `seaRouteMulti(points[], options)` — concatenated route through ordered waypoints.
- `seaRouteAlternatives(o, d, { k })` — up to K distinct alternative routes by
  canal permutation (baseline / no-suez / no-panama / no-suez-no-panama /
  no-malacca / no-gibraltar). Sorted ascending by length; deduplicated by
  configurable similarity threshold.
- `properties.bbox` (always populated).
- `properties.greatCircleLength` and `properties.detourRatio` (always populated).
- `properties.originSnapKm` and `properties.destinationSnapKm` (always populated)
  — matches Eurostat searoute's `dFromKM` / `dToKM`.
- Typed `SnapFailedError` (with `.side` and `.distanceKm`) and `NoRouteError`
  instead of returning `null` silently.
- `clearFinderCache()` escape hatch (mostly for tests and hot reloads).
- Position-array input is now accepted in addition to GeoJSON points.
- Dual ESM/CJS build with proper `exports` map and `types`.
- Comprehensive [`DOCS.md`](./DOCS.md) explainer covering algorithms, data,
  antimeridian handling, restrictions, alternatives, custom networks, and
  performance characteristics.

### Fixed
- Nautical-mile length calculation was off by ~32% — previously computed
  `miles × 1.15078` instead of using Turf's `nauticalmiles` unit directly.
- `snapToNetwork` no longer falls back to feature index 0 when no line is
  within 30 000 km — the initial distance is `Infinity`, and a `SnapFailedError`
  is thrown if snapping truly fails.
- Stray `console.log(nearestLineIndex)` removed.
- The 0-byte `src/constants/marnetDensified.json` placeholder is gone.

### Changed (breaking)
- Replaced abandoned `ts-geojson-path-finder@1.0.3` with upstream
  `geojson-path-finder@^2` (TypeScript rewrite, actively maintained as of
  2025-11-15).
- Upgraded all `@turf/*` deps from 6.x → 7.x; dropped the monolithic
  `@turf/turf` (only five sub-packages are actually used).
- Function returns `SeaRouteFeature` (typed) instead of a loosely-typed Feature.
- Node engines bumped from `>=10` to `>=18`.
- TypeScript 4.0 → 5.7; ESLint 7 → 9 (flat config); Prettier 2 → 3.
- Removed deprecated tooling: `cspell`, `codecov`, `nyc`, `eslint-plugin-functional`,
  `standard-version`, the `prepare-release` workflow.

### Migration

```diff
- import seaRoute from 'searoute-ts';
- const route = seaRoute(origin, destination, 'miles');
+ import { seaRoute } from 'searoute-ts';
+ const route = seaRoute(origin, destination, 'miles');
```

If you previously checked `route === null`, switch to a `try/catch` on
`NoRouteError`. If you relied on the inflated v1 nautical-mile lengths, you'll
see ~24% smaller numbers — they now match the geodesic length in nm correctly.

### Data
- Embedded network refreshed from the 2022 `marnet_densified_` snapshot to
  Eurostat searoute v3.5 `marnet_plus_100km.gpkg` (Sep 2025). 9 847 segments
  (was 3 599) with explicit `pass` labels for Suez, Panama, Malacca,
  Gibraltar, Bab-el-Mandeb, Kiel, Corinth, Dover, Bering, Magellan,
  Northwest Passage, Northeast Passage.
- Restrictions now use the native `pass` attribute when available and fall
  back to bounding-box detection for the four unlabelled passages
  (`sunda`, `bosporus`, `ormuz`, `cape_horn`).
- Fixed antimeridian gap: vertices at `lon === 180` are normalised to
  `lon === -180` so the graph isn't disconnected across the Pacific. Without
  this, trans-Pacific routes (Yokohama → LA, Sydney → Vancouver) were
  taking absurd ~30 000 km detours via Suez and Panama.
- Added `allowArctic` option (default `false`) that gates the Northwest and
  Northeast Passages, which are mathematically the shortest path for many
  Asia ↔ Europe and Asia ↔ East-Coast-Americas routes but ice-blocked most
  of the year. Opt in to allow them.
- Validated against published reference distances on 12 real-world lanes
  (Shanghai-Rotterdam, NY-Rotterdam, Yokohama-LA, etc.) within ±10%.

### Known follow-ups
- ~~The marnet is inlined in the bundle (~1.1 MB per build, ~2.2 MB total
  unpacked). Migrating to a single shared JSON asset is a non-breaking
  follow-up and would roughly halve published size.~~ Done in Unreleased (#10).
- ~~Multi-resolution networks (Eurostat ships 5 km / 10 km / 20 km / 50 km /
  100 km). Currently we only ship 100 km. Other resolutions could be loaded
  via a separate import path.~~ 20 km and 50 km now ship as the
  `searoute-ts/marnet-20km` / `searoute-ts/marnet-50km` subpath exports; 10 km
  and 5 km are generatable via `scripts/build-marnet.cjs`. Done in Unreleased (#11).

## 1.2.1 — 2022-07-12
First public release of the TypeScript port. See git history for prior 1.x
patch releases.
