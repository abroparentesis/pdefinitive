import { describe, expect, test } from 'vitest';
import { layerMounts, type MountEvent } from './mounts';

const at = (list: Omit<MountEvent, 'at'>[]): MountEvent[] => list.map((e, i) => ({ at: i, ...e }));
const viewer = (doc: number, mounted: boolean) => ({ what: 'viewer' as const, doc, mounted });
const page = (doc: number, n: number, mounted: boolean) => ({ what: 'page' as const, doc, page: n, mounted });
const layer = (doc: number, n: number, mounted: boolean, serial = 0) => ({
  what: 'text-layer' as const,
  doc,
  page: n,
  mounted,
  serial,
});

describe('layerMounts: el motivo de cada montaje de la capa de texto', () => {
  test('la primera de cada página de cada documento', () => {
    const list = at([viewer(1, true), page(1, 0, true), layer(1, 0, true), layer(1, 1, true)]);
    expect(layerMounts(list).map((m) => [m.page, m.reason])).toEqual([
      [0, 'primera'],
      [1, 'primera'],
    ]);
  });

  test('el visor de otro documento entre medias: cambio de pestaña', () => {
    const list = at([
      viewer(1, true),
      layer(1, 0, true),
      layer(1, 0, false),
      viewer(1, false),
      viewer(2, true),
      viewer(2, false),
      viewer(1, true),
      layer(1, 0, true),
    ]);
    expect(layerMounts(list).at(-1)?.reason).toBe('visor: cambio de pestaña');
  });

  test('el mismo visor otra vez, sin otro entre medias: rehecho en la misma pestaña', () => {
    const list = at([
      viewer(1, true),
      layer(1, 0, true),
      viewer(1, false),
      viewer(1, true),
      layer(1, 0, true),
    ]);
    expect(layerMounts(list).at(-1)?.reason).toBe('visor: rehecho en la misma pestaña');
  });

  test('la página fuera de las montadas y de vuelta', () => {
    const list = at([layer(1, 3, true), page(1, 3, false), page(1, 3, true), layer(1, 3, true)]);
    expect(layerMounts(list).at(-1)?.reason).toBe('página: desmontada y montada');
  });

  test('la página sigue y la capa se rehace', () => {
    const list = at([page(1, 0, true), layer(1, 0, true, 7), layer(1, 0, false, 7), layer(1, 0, true, 8)]);
    expect(layerMounts(list).at(-1)).toMatchObject({ reason: 'capa: rehecha en la misma página', serial: 8 });
  });
});
