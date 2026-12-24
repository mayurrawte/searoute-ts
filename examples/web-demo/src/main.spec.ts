// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import html from '../index.html?raw';

// The real map needs WebGL. This one records its handlers, so a test can fire
// `load` itself or stay in the window before the basemap arrives.
const handlers: Record<string, (e?: unknown) => void> = {};
vi.mock('maplibre-gl', () => {
  const source = { setData() {} };
  class Map {
    addControl() {}
    on(type: string, handler: (e?: unknown) => void) {
      handlers[type] = handler;
    }
    addSource() {}
    addLayer() {}
    getSource() {
      return source;
    }
    getContainer() {
      return { clientWidth: 800, clientHeight: 600 };
    }
    flyTo() {}
    setPaintProperty() {}
  }
  class Marker {
    element: HTMLElement;
    constructor({ element }: { element: HTMLElement }) {
      this.element = element;
    }
    setLngLat() {
      return this;
    }
    setRotation() {
      return this;
    }
    addTo() {
      document.querySelector('#map')!.append(this.element);
      return this;
    }
    getElement() {
      return this.element;
    }
    on() {}
    remove() {
      this.element.remove();
    }
  }
  class Control {}
  class Popup {}
  return { default: { Map, Marker, Popup, NavigationControl: Control, AttributionControl: Control } };
});

async function boot(search: string) {
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  window.history.replaceState(null, '', `/${search}`);
  vi.resetModules();
  await import('./main.js');
  return document.querySelector<HTMLElement>('#hint')!;
}

describe('deep-link restore', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    window.matchMedia = () => ({ matches: false }) as MediaQueryList;
  });

  it('hides the click hint when the link sets both ends', async () => {
    const hint = await boot('?from=CNSHA&to=NLRTM');
    expect(hint.hidden).toBe(true);
    expect(document.querySelector<HTMLInputElement>('#origin')!.value).toBe('Shanghai');
  });

  it('asks for B when the link sets only A', async () => {
    const hint = await boot('?from=CNSHA');
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('Click again to set B (destination)');
  });

  it('opens on an example route on a plain visit', async () => {
    const hint = await boot('');
    expect(hint.hidden).toBe(true);
    expect(document.querySelector<HTMLInputElement>('#origin')!.value).toBe('Singapore');
    expect(document.querySelector<HTMLInputElement>('#destination')!.value).toBe('Rotterdam');
  });
});

describe('route results', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    // Each test boots its own copy of the page; a late address update would leak into the next.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    window.matchMedia = () => ({ matches: true }) as MediaQueryList;
  });

  async function results(search: string) {
    await boot(search);
    handlers.load();
    return document.querySelector('#results')!.textContent!;
  }

  it('says when the draught, not the visitor, has closed a canal', async () => {
    expect(await results('?from=USNYC&to=USLAX&draft=16')).toContain('Panama is too shallow for a 16 m draught');
    expect(await results('?from=USNYC&to=USLAX')).not.toContain('too shallow');
  });

  it('refuses a pin far from any sea route', async () => {
    expect(await results('?from=77,28&to=67,22')).toMatch(/^Pin A is 1,\d+ km from the nearest sea route/);
  });

  it('warns when a pin is inland, and drops the straight-line ratio', async () => {
    const text = await results('?from=77,18&to=NLRTM');
    expect(text).toMatch(/Pin A is \d+ km from the sea route/);
    expect(text).not.toContain('straight-line');
  });

  it('does not blame the passages when both ends are the same port', async () => {
    expect(await results('?from=SGSIN&to=SGSIN')).toBe(
      'There is no sea route between these two points. Try moving one of them.',
    );
  });

  it('reports the extra distance when a canal is closed', async () => {
    expect(await results('?from=SGSIN&to=NLRTM&restrict=suez')).toContain('further with Suez closed');
  });
});
