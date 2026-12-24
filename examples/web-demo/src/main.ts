import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@fontsource-variable/instrument-sans';
import {
  NoRouteError,
  type Passage,
  seaRoute,
  type SeaRouteFeature,
  SnapFailedError,
} from 'searoute-ts';
import { feature } from 'topojson-client';
import landUrl from 'world-atlas/land-50m.json?url';

import { buildTrack, fixRing, globeView, type LngLat, positionAt, type Track } from './geo.js';
import { ALL_PORTS, findPort, portLabel, type PortOption, searchPorts } from './ports.js';
import { PRESETS, type Preset } from './presets.js';
import { fmtCoord, parsePlace, type Place, readUrl, writeUrl, type UrlState } from './url-state.js';
import './style.css';

const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Nautical chart colours: buff land, pale water, magenta for the route.
const COLORS = isDark
  ? { sea: '#183447', land: '#47584f', coast: '#7f9484', grid: '#28495d', route: '#ff8ccb', open: '#9fb6c3', port: '#c3d3dc' }
  : { sea: '#f6fbfd', land: '#efdc9e', coast: '#8a7a3c', grid: '#c4dbe6', route: '#ad0068', open: '#5d7381', port: '#3f5663' };

const map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    projection: { type: 'globe' },
    sources: {
      // Detail for placing pins, once zoomed in past the chart. The Carto basemaps
      // reject cross-origin requests without an API key (issue #4).
      osm: {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
      },
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': COLORS.sea } },
      {
        id: 'osm',
        type: 'raster',
        source: 'osm',
        minzoom: 6,
        paint: {
          'raster-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0, 7, 1],
          ...(isDark && { 'raster-brightness-max': 0.7, 'raster-saturation': -0.4 }),
        },
      },
    ],
  },
  center: [40, 15],
  zoom: 1.5,
  attributionControl: false,
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left');

// ── State ───────────────────────────────────────────────────────────────────

type Side = 'origin' | 'destination';
type Canal = { passage: Passage; name: string; at: LngLat; anchor: 'left' | 'right' | 'top' | 'bottom' };

const CANALS: Canal[] = [
  { passage: 'suez', name: 'Suez', at: [32.4, 30.3], anchor: 'left' },
  { passage: 'babelmandeb', name: 'Bab-el-Mandeb', at: [43.3, 12.6], anchor: 'right' },
  { passage: 'panama', name: 'Panama', at: [-79.7, 9.1], anchor: 'left' },
  { passage: 'malacca', name: 'Malacca', at: [100.6, 3], anchor: 'bottom' },
  { passage: 'gibraltar', name: 'Gibraltar', at: [-5.6, 35.95], anchor: 'top' },
];
const VOYAGE_MS = 14_000;
const VOYAGE_BAR = 76; // px at the foot of the map

const state: UrlState = readUrl();
if (!state.origin && !state.destination) {
  state.origin = parsePlace('SGSIN');
  state.destination = parsePlace('NLRTM');
}
const markers: Partial<Record<Side, maplibregl.Marker>> = {};
let dragging = false;
let drawFrame = 0;
let track: Track | undefined;
let shipMarker: maplibregl.Marker | undefined;
let share = 0; // of the voyage, 0 to 1
let voyageDays = 0;
let playing = !reducedMotion;
const canalButtons = new Map<Passage, HTMLButtonElement>();
const canalBoxes = new Map<Passage, HTMLInputElement>();
const landData = fetch(landUrl).then((r) => r.json());

// ── DOM ─────────────────────────────────────────────────────────────────────

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const originInput = $<HTMLInputElement>('#origin');
const destInput = $<HTMLInputElement>('#destination');
const speedInput = $<HTMLInputElement>('#speed');
const draftInput = $<HTMLInputElement>('#draft');
const resultsEl = $<HTMLElement>('#results');
const codeCard = $<HTMLElement>('#code-card');
const codeSnippet = $<HTMLPreElement>('#code-snippet');
const hint = $<HTMLElement>('#hint');
const voyageEl = $<HTMLElement>('#voyage');
const playButton = $<HTMLButtonElement>('#play');
const scrub = $<HTMLInputElement>('#scrub');
const dayLabel = $<HTMLOutputElement>('#day');
const presetButtons = $<HTMLElement>('#preset-buttons');
const arcticToggle = document.querySelector<HTMLInputElement>('[data-allow-arctic]')!;

// Populate presets
for (const p of PRESETS) {
  const btn = document.createElement('button');
  btn.className = 'preset-btn';
  btn.textContent = p.label;
  btn.addEventListener('click', () => applyPreset(p));
  presetButtons.appendChild(btn);
}

// Initial UI sync from URL
speedInput.value = String(state.speedKnots);
draftInput.value = String(state.draftMeters);
arcticToggle.checked = state.allowArctic;
for (const { passage, name } of CANALS) {
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.addEventListener('change', () => togglePassage(passage));
  canalBoxes.set(passage, box);
  const label = document.createElement('label');
  label.append(box, name);
  $('#passages').appendChild(label);
}
updateInputs();

// ── Helpers ─────────────────────────────────────────────────────────────────

function placeAt(lngLat: maplibregl.LngLat): Place {
  const { lng, lat } = lngLat.wrap();
  return { coord: [+lng.toFixed(5), +lat.toFixed(5)] };
}

function setPin(side: Side, place: Place) {
  const el = document.createElement('div');
  el.className = 'pin';
  el.setAttribute('aria-label', `${side === 'origin' ? 'From' : 'To'}: ${placeLabel(place)}`);
  el.textContent = side === 'origin' ? 'A' : 'B';
  const name = document.createElement('span');
  name.textContent = place.code ? placeLabel(place) : '';
  el.appendChild(name);

  const marker = new maplibregl.Marker({ element: el, draggable: true })
    .setLngLat(place.coord)
    .addTo(map);
  marker.on('dragstart', () => {
    dragging = true;
    name.textContent = '';
  });
  let frame = 0;
  marker.on('drag', () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      // Dragged off the port, so the code no longer describes this point.
      state[side] = placeAt(marker.getLngLat());
      updateInputs();
      recompute();
    });
  });
  marker.on('dragend', () => {
    cancelAnimationFrame(frame);
    dragging = false;
    state[side] = placeAt(marker.getLngLat());
    updateInputs();
    recompute();
  });

  markers[side]?.remove();
  markers[side] = marker;
  state[side] = place;
  updateInputs();
}

function placeLabel(p: Place): string {
  if (!p.code) return fmtCoord(p.coord);
  return findPort(p.code)?.name ?? p.code;
}

function updateInputs() {
  originInput.value = state.origin ? placeLabel(state.origin) : '';
  destInput.value = state.destination ? placeLabel(state.destination) : '';
  updateHint();
}

function updateHint() {
  hint.hidden = !!(state.origin && state.destination);
  hint.innerHTML = state.origin
    ? 'Click again to set <strong>B</strong> (destination)'
    : 'Click the globe to set <strong>A</strong> (origin)';
}

function reroute() {
  recompute();
  showRoute();
}

function togglePassage(passage: Passage) {
  state.restrictions = state.restrictions.includes(passage)
    ? state.restrictions.filter((r) => r !== passage)
    : [...state.restrictions, passage];
  reroute();
}

function applyPreset(p: Preset) {
  setPin('origin', parsePlace(p.from)!);
  setPin('destination', parsePlace(p.to)!);
  reroute();
}

function flyTo(points: LngLat[]) {
  const { clientWidth, clientHeight } = map.getContainer();
  const { center, zoom } = globeView(points, clientWidth, clientHeight - VOYAGE_BAR);
  map.flyTo({
    center,
    zoom: Math.min(zoom, 5.5),
    padding: { bottom: VOYAGE_BAR },
    duration: 1400, // MapLibre jumps instead under reduced motion
  });
}

/** Turn the globe to the whole route and draw it in from the start. */
function showRoute() {
  if (!state.origin || !state.destination) return;
  flyTo([state.origin.coord, ...(track?.points ?? []), state.destination.coord]);
  share = 0;
  if (reducedMotion) return;
  cancelAnimationFrame(drawFrame);
  const started = performance.now();
  const draw = (now: number) => {
    const done = Math.min(1, (now - started) / 1200);
    map.setPaintProperty('route-line', 'line-gradient', [
      'step',
      ['line-progress'],
      COLORS.route,
      Math.max(done, 0.001),
      done < 1 ? 'rgba(0,0,0,0)' : COLORS.route,
    ]);
    if (done < 1) drawFrame = requestAnimationFrame(draw);
  };
  drawFrame = requestAnimationFrame(draw);
}

// ── Port picker ─────────────────────────────────────────────────────────────

function attachPortPicker(side: Side, input: HTMLInputElement) {
  const list = $<HTMLUListElement>(`#${side}-options`);
  let options: PortOption[] = [];
  let active = -1;

  const close = () => {
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    options = [];
    active = -1;
  };

  const highlight = () => {
    for (const [i, li] of [...list.children].entries()) {
      li.setAttribute('aria-selected', String(i === active));
    }
  };

  const choose = (port: PortOption) => {
    close();
    setPin(side, { coord: port.coordinates, code: port.code });
    recompute();
    if (state.origin && state.destination) showRoute();
    else flyTo([port.coordinates]);
  };

  const open = (query: string) => {
    options = searchPorts(query);
    if (options.length === 0) return close();
    list.replaceChildren(
      ...options.map((port) => {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.append(`${port.name}, ${port.country} `);
        const code = document.createElement('span');
        code.className = 'port-code';
        code.textContent = port.code;
        li.appendChild(code);
        li.addEventListener('mousedown', (e) => {
          e.preventDefault(); // keep focus so the input's blur doesn't race the click
          choose(port);
        });
        return li;
      }),
    );
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  input.addEventListener('input', () => {
    active = -1;
    open(input.value);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return close();
    if (options.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      highlight();
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(options[active === -1 ? 0 : active]);
    }
  });

  // Leaving the field abandons a half-typed query; show the pin again.
  input.addEventListener('blur', () => {
    close();
    updateInputs();
  });
}

attachPortPicker('origin', originInput);
attachPortPicker('destination', destInput);

// ── Compute & render ────────────────────────────────────────────────────────

function shipOptions() {
  return {
    units: 'kilometers' as const,
    allowArctic: state.allowArctic,
    vesselDraftMeters: state.draftMeters > 0 ? state.draftMeters : undefined,
    speedKnots: state.speedKnots,
  };
}

function recompute() {
  state.speedKnots = Number(speedInput.value) || 22;
  state.draftMeters = Number(draftInput.value) || 0;
  state.allowArctic = arcticToggle.checked;
  for (const { passage, name } of CANALS) {
    const closed = state.restrictions.includes(passage);
    const button = canalButtons.get(passage)!;
    button.setAttribute('aria-pressed', String(closed));
    button.textContent = closed ? `${name} closed` : name;
    canalBoxes.get(passage)!.checked = closed;
    button.title = closed ? `Open ${name}` : `Close ${name}`;
    button.setAttribute('aria-label', name);
  }
  // Safari blocks pages that rewrite the address on every frame of a drag.
  if (!dragging) writeUrl(state);

  if (!state.origin || !state.destination) {
    drawRoute(undefined, undefined);
    renderResults();
    return;
  }

  const from = state.origin.coord;
  const to = state.destination.coord;
  const options = shipOptions();
  let open: SeaRouteFeature | undefined;
  try {
    open = seaRoute(from, to, options);
    const route = state.restrictions.length
      ? seaRoute(from, to, { ...options, restrictions: state.restrictions })
      : open;
    drawRoute(route, open);
    renderResults(route, open);
  } catch (err) {
    drawRoute(undefined, open);
    renderResults(undefined, undefined, err as Error);
  }
}

function drawRoute(route: SeaRouteFeature | undefined, open: SeaRouteFeature | undefined) {
  track = route && buildTrack(route.geometry.coordinates as LngLat[]);
  voyageDays = (route?.properties.durationHours ?? 0) / 24;
  const openTrack = open && buildTrack(open.geometry.coordinates as LngLat[]);
  for (const [id, points] of [
    ['route', track?.points],
    ['open-route', openTrack?.points],
  ] as const) {
    map.getSource<maplibregl.GeoJSONSource>(id)!.setData({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: points ?? [] },
      properties: {},
    });
  }
  voyageEl.hidden = !track;
  shipMarker!.getElement().hidden = !track;
  moveShip();
}

function moveShip() {
  if (!track) return;
  const { at, heading } = positionAt(track, share);
  shipMarker!.setLngLat(at).setRotation(heading);
  scrub.value = String(Math.round(share * 1000));
  const day = `Day ${(share * voyageDays).toFixed(1)} of ${voyageDays.toFixed(1)}`;
  dayLabel.textContent = day;
  scrub.setAttribute('aria-valuetext', day);
}

function setPlaying(on: boolean) {
  playing = on;
  playButton.setAttribute('aria-label', on ? 'Pause the ship' : 'Play the voyage');
  playButton.dataset.state = on ? 'playing' : 'paused';
}

const KM_TO_NM = 1 / 1.852;
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 0 });

function renderResults(route?: SeaRouteFeature, open?: SeaRouteFeature, err?: Error) {
  codeCard.hidden = !route;
  if (err) {
    const msg = err instanceof SnapFailedError
      ? `Couldn't snap ${err.side} to the network (nearest is ${err.distanceKm.toFixed(0)} km away).`
      : err instanceof NoRouteError
      ? 'No sea route is left. Open a passage to let ships through.'
      : err.message;
    resultsEl.innerHTML = `<div class="error-box">${escapeHtml(msg)}</div>`;
    return;
  }

  if (!route || !open) {
    resultsEl.innerHTML = '<p>Pick two ports, or click two points on the globe.</p>';
    return;
  }

  const p = route.properties;
  const extraKm = p.length - open.properties.length;
  const extraDays = ((p.durationHours ?? 0) - (open.properties.durationHours ?? 0)) / 24;
  // A link can also close passages that have no button here.
  const closed = state.restrictions.map((r) => CANALS.find((c) => c.passage === r)?.name ?? r);
  const closedNames = new Intl.ListFormat('en').format(closed);
  const longer = extraKm > 1;
  const headline = longer ? `+${extraDays.toFixed(1)} days` : `${voyageDays.toFixed(1)} days`;
  const note = longer
    ? `${fmt(extraKm)} km further with ${closedNames} closed.`
    : closed.length
    ? `Closing ${closedNames} makes no difference to this route.`
    : 'Every passage is open. Tap one on the globe to close it.';

  resultsEl.innerHTML = `
    <div class="headline">${headline}</div>
    <p class="note">${note}</p>
    <div class="bar-row"><span>This route</span><b>${fmt(p.length)} km</b></div>
    ${longer ? `<div class="bar"></div>
    <div class="bar-row"><span>All passages open</span><span>${fmt(open.properties.length)} km</span></div>
    <div class="bar bar-open" style="width:${(100 * open.properties.length) / p.length}%"></div>` : ''}
    <p class="detail">${fmt(p.length * KM_TO_NM)} nautical miles, ${voyageDays.toFixed(1)} days at ${state.speedKnots} knots, ${p.detourRatio.toFixed(2)} times the straight-line distance.</p>
  `;
  codeSnippet.textContent = generateCode();
}

function generateCode(): string {
  const o = state.origin!;
  const d = state.destination!;
  const opts = [`units: 'kilometers',`];
  if (state.restrictions.length) {
    opts.push(`restrictions: [${state.restrictions.map((r) => `'${r}'`).join(', ')}],`);
  }
  if (state.allowArctic) opts.push(`allowArctic: true,`);
  if (state.draftMeters > 0) opts.push(`vesselDraftMeters: ${state.draftMeters},`);
  opts.push(`speedKnots: ${state.speedKnots},`);
  // Both endpoints are ports — show the UN/LOCODE form, which needs the
  // `searoute-ts/ports` import to register the code resolver.
  const byCode = o.code && d.code;
  const args = byCode ? `'${o.code}', '${d.code}'` : `[${o.coord.join(', ')}], [${d.coord.join(', ')}]`;
  return `import { seaRoute } from 'searoute-ts';${byCode ? `\nimport 'searoute-ts/ports';` : ''}

const route = seaRoute(${args}, {
  ${opts.join('\n  ')}
});

console.log(route.properties.length); // km`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

// ── Globe clicks ────────────────────────────────────────────────────────────

map.on('click', (e) => {
  // Pins and passage buttons sit on top of the map and handle their own clicks.
  if (e.originalEvent.target !== map.getCanvas()) return;
  const port = map.queryRenderedFeatures(e.point, { layers: ['ports'] })[0];
  const place = port ? parsePlace(port.properties.code)! : placeAt(e.lngLat);

  if (!state.origin || !state.destination) {
    setPin(state.origin ? 'destination' : 'origin', place);
    reroute();
    return;
  }

  const menu = document.createElement('div');
  menu.className = 'place-menu';
  const title = document.createElement('b');
  title.textContent = place.code ? portLabel(findPort(place.code)!) : placeLabel(place);
  menu.appendChild(title);
  const popup = new maplibregl.Popup({ closeButton: false }).setLngLat(place.coord).setDOMContent(menu);
  for (const [side, label] of [['origin', 'Sail from here'], ['destination', 'Sail to here']] as const) {
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', () => {
      popup.remove();
      setPin(side, place);
      reroute();
    });
    menu.appendChild(button);
  }
  popup.addTo(map);
});

const portTip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'port-tip' });
map.on('mousemove', 'ports', (e) => {
  const port = findPort(e.features![0].properties.code)!;
  map.getCanvas().style.cursor = 'pointer';
  portTip.setLngLat(port.coordinates).setText(`${port.name}, ${port.country}`).addTo(map);
});
map.on('mouseleave', 'ports', () => {
  map.getCanvas().style.cursor = '';
  portTip.remove();
});

// ── Wiring ─────────────────────────────────────────────────────────────────

arcticToggle.addEventListener('change', reroute);
speedInput.addEventListener('input', recompute);
draftInput.addEventListener('change', recompute);

playButton.addEventListener('click', () => {
  if (share >= 1) share = 0;
  setPlaying(!playing);
});
scrub.addEventListener('input', () => {
  setPlaying(false);
  share = Number(scrub.value) / 1000;
  moveShip();
});

$<HTMLButtonElement>('#reset').addEventListener('click', () => {
  for (const side of ['origin', 'destination'] as const) {
    markers[side]?.remove();
    markers[side] = state[side] = undefined;
  }
  state.restrictions = [];
  updateInputs();
  recompute();
});

$<HTMLButtonElement>('#swap').addEventListener('click', () => {
  if (!state.origin || !state.destination) return;
  const o = state.origin;
  const d = state.destination;
  setPin('origin', d);
  setPin('destination', o);
  reroute();
});

$<HTMLButtonElement>('#random').addEventListener('click', () => {
  // Many bundled ports are up rivers or have no route for this ship; draw until
  // both ends are on the sea and the voyage is worth watching.
  for (let tries = 0; tries < 200; tries++) {
    const [from, to] = [0, 1].map(() => ALL_PORTS[Math.floor(Math.random() * ALL_PORTS.length)]);
    try {
      const { length, originSnapKm, destinationSnapKm } = seaRoute(from.coordinates, to.coordinates, {
        ...shipOptions(),
        restrictions: state.restrictions,
      }).properties;
      if (length < 3000 || originSnapKm > 80 || destinationSnapKm > 80) continue;
    } catch {
      continue;
    }
    setPin('origin', { coord: from.coordinates, code: from.code });
    setPin('destination', { coord: to.coordinates, code: to.code });
    reroute();
    return;
  }
});

$<HTMLButtonElement>('#share').addEventListener('click', async () => {
  const url = writeUrl(state);
  try {
    await navigator.clipboard.writeText(url);
    const btn = $<HTMLButtonElement>('#share');
    const orig = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => (btn.textContent = orig), 1500);
  } catch {
    prompt('Copy this URL:', url);
  }
});

// ── Initial state ───────────────────────────────────────────────────────────

map.on('load', async () => {
  const empty = { type: 'FeatureCollection' as const, features: [] };
  const line = { 'line-cap': 'round', 'line-join': 'round' } as const;
  const lines: LngLat[][] = [];
  for (let lon = -180; lon < 180; lon += 20) lines.push([[lon, -80], [lon, 80]]);
  for (let lat = -60; lat <= 60; lat += 20) lines.push([[-180, lat], [180, lat]]);
  map.addSource('grid', {
    type: 'geojson',
    data: { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: lines }, properties: {} },
  });
  map.addSource('land', { type: 'geojson', data: empty });
  map.addSource('open-route', { type: 'geojson', data: empty });
  map.addSource('route', { type: 'geojson', data: empty, lineMetrics: true });
  map.addSource('ports', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: ALL_PORTS.map(({ code, coordinates }) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates },
        properties: { code },
      })),
    },
  });
  map.addLayer({ id: 'grid', type: 'line', source: 'grid', paint: { 'line-color': COLORS.grid } }, 'osm');
  map.addLayer({ id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': COLORS.land, 'fill-outline-color': COLORS.coast } }, 'osm');
  map.addLayer({
    id: 'ports',
    type: 'circle',
    source: 'ports',
    paint: {
      'circle-color': COLORS.port,
      'circle-opacity': 0.55,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 1.4, 4, 3.5, 8, 6],
    },
  });
  map.addLayer({
    id: 'open-route',
    type: 'line',
    source: 'open-route',
    layout: line,
    paint: { 'line-color': COLORS.open, 'line-width': 2.5, 'line-dasharray': [0.5, 2.5] },
  });
  map.addLayer({
    id: 'route-line',
    type: 'line',
    source: 'route',
    layout: line,
    paint: { 'line-color': COLORS.route, 'line-width': 5 },
  });

  const ship = document.createElement('div');
  ship.className = 'ship';
  ship.innerHTML = '<svg viewBox="0 0 20 44" aria-hidden="true"><path d="M10 1C15 7 18 12 18 19V40Q18 43 15 43H5Q2 43 2 40V19C2 12 5 7 10 1Z"/><path class="deck" d="M6 17h8v5H6zM6 24h8v5H6zM6 31h8v5H6z"/></svg>';
  shipMarker = new maplibregl.Marker({ element: ship, rotationAlignment: 'map' })
    .setLngLat([0, 0])
    .addTo(map);

  for (const { passage, at, anchor } of CANALS) {
    const button = document.createElement('button');
    button.className = 'canal';
    button.addEventListener('click', () => togglePassage(passage));
    canalButtons.set(passage, button);
    const offset = { left: [12, 0], right: [-12, 0], top: [0, 12], bottom: [0, -12] }[anchor] as LngLat;
    new maplibregl.Marker({ element: button, anchor, offset }).setLngLat(at).addTo(map);
  }

  setPlaying(playing);
  if (state.origin) setPin('origin', state.origin);
  if (state.destination) setPin('destination', state.destination);
  reroute();
  $('#sidebar').inert = false;

  let last = performance.now();
  const sail = (now: number) => {
    if (playing && track) {
      share += (now - last) / VOYAGE_MS;
      if (share > 1.08) share = 0; // a short stay in port before sailing again
      moveShip();
    }
    last = now;
    requestAnimationFrame(sail);
  };
  requestAnimationFrame(sail);

  const topology = await landData;
  const land = feature(topology, topology.objects.land) as unknown as {
    features: { geometry: { coordinates: LngLat[][][] } }[];
  };
  map.getSource<maplibregl.GeoJSONSource>('land')!.setData({
    type: 'Feature',
    geometry: {
      type: 'MultiPolygon',
      coordinates: land.features.flatMap((f) => f.geometry.coordinates.map((rings) => rings.map(fixRing))),
    },
    properties: {},
  });
});
