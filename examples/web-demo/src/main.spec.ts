// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import html from '../index.html?raw';

// The real map needs WebGL and never fires `load` here, which is exactly the
// window the deep-link restore has to handle before the basemap arrives.
vi.mock('maplibre-gl', () => {
  class Map {
    addControl() {}
    on() {}
  }
  class Control {}
  class Popup {}
  return { default: { Map, Popup, NavigationControl: Control, AttributionControl: Control } };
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
