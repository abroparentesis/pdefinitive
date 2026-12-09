import { describe, expect, test } from 'vitest';
import { computeLayout, MARGIN, positionAt } from './layout';
import {
  DEFAULT_ZOOM,
  MAX_PERCENT,
  MIN_PERCENT,
  PRESETS,
  PX_PER_PT,
  anchoredScroll,
  parsePercent,
  isPinchWheel,
  percentOf,
  pinchWheelZoom,
  stepZoom,
  wheelZoom,
  zoomScale,
  zoomScrollBase,
} from './zoom';

const a4 = { width: 595.28, height: 841.89 };
const landscape = { width: 841.89, height: 595.28 };
const view = { width: 1280, height: 720 };

describe('zoom model (F-02, T-19)', () => {
  test('100 % is the real size: 4/3 CSS px per point', () => {
    expect(PX_PER_PT).toBeCloseTo(4 / 3, 12);
    expect(zoomScale({ mode: 'percent', percent: 100 }, [a4], view)).toBeCloseTo(4 / 3, 12);
    expect(percentOf(2)).toBeCloseTo(150, 9);
  });

  test('the list and the limits', () => {
    expect(PRESETS).toEqual([50, 75, 100, 125, 150, 200, 300, 400]);
    expect([MIN_PERCENT, MAX_PERCENT]).toEqual([25, 400]);
    expect(zoomScale({ mode: 'percent', percent: 10 }, [a4], view)).toBeCloseTo(PX_PER_PT / 4, 12);
    expect(zoomScale({ mode: 'percent', percent: 900 }, [a4], view)).toBeCloseTo(PX_PER_PT * 4, 12);
  });

  test('fit width: the widest page fills the view minus the margins', () => {
    const narrow = { width: 600, height: 700 };
    for (const zoom of [{ mode: 'width' } as const, DEFAULT_ZOOM]) {
      expect(zoomScale(zoom, [a4, landscape], narrow)).toBeCloseTo((600 - 2 * MARGIN) / landscape.width, 12);
    }
  });

  test('the 150 % cap of fit width applies only on opening; chosen from the list, it fills up to 400 %', () => {
    const wide = { width: 2400, height: 1200 };
    expect(DEFAULT_ZOOM).toEqual({ mode: 'width', capped: true });
    expect(percentOf(zoomScale(DEFAULT_ZOOM, [a4], wide))).toBeCloseTo(150, 9);
    expect(percentOf(zoomScale({ mode: 'width' }, [a4], wide))).toBeCloseTo(
      percentOf((2400 - 2 * MARGIN) / a4.width),
      9,
    );
    expect(percentOf(zoomScale({ mode: 'width' }, [a4], { width: 9000, height: 1200 }))).toBeCloseTo(
      MAX_PERCENT,
      9,
    );
  });

  test('fit page: the whole page fits in the view, width and height', () => {
    const s = zoomScale({ mode: 'page' }, [a4], view);
    expect(s).toBeCloseTo((720 - 2 * MARGIN) / a4.height, 12);
    expect(a4.width * s).toBeLessThanOrEqual(1280 - 2 * MARGIN);
    const wide = zoomScale({ mode: 'page' }, [landscape], { width: 700, height: 2000 });
    expect(wide).toBeCloseTo((700 - 2 * MARGIN) / landscape.width, 12);
  });

  test('a fit never goes outside 25–400 %', () => {
    expect(percentOf(zoomScale({ mode: 'page' }, [a4], { width: 100, height: 100 }))).toBeCloseTo(
      MIN_PERCENT,
      9,
    );
    expect(zoomScale({ mode: 'width' }, [a4], { width: 0, height: 0 })).toBeCloseTo(PX_PER_PT / 4, 12);
  });

  test('Ctrl++ and Ctrl+− go to the next value of the list, down to 25 % and up to 400 %', () => {
    const at = (percent: number, step: 1 | -1) => stepZoom((percent * PX_PER_PT) / 100, step);
    expect(at(100, 1)).toEqual({ mode: 'percent', percent: 125 });
    expect(at(100, -1)).toEqual({ mode: 'percent', percent: 75 });
    expect(at(137, 1)).toEqual({ mode: 'percent', percent: 150 });
    expect(at(137, -1)).toEqual({ mode: 'percent', percent: 125 });
    expect(at(400, 1)).toEqual({ mode: 'percent', percent: 400 });
    expect(at(50, -1)).toEqual({ mode: 'percent', percent: 25 });
    expect(at(25, -1)).toEqual({ mode: 'percent', percent: 25 });
    expect(at(99.9999, 1)).toEqual({ mode: 'percent', percent: 125 }); // sin quedarse en el mismo
  });

  test('Ctrl+wheel: proportional to the wheel, both ways the same, within the limits', () => {
    const s = PX_PER_PT;
    const up = wheelZoom(s, -100, 0);
    const down = wheelZoom(s, 100, 0);
    expect(up.mode === 'percent' && up.percent).toBeGreaterThan(100);
    expect(down.mode === 'percent' && down.percent).toBeLessThan(100);
    if (up.mode === 'percent' && down.mode === 'percent')
      expect((up.percent * down.percent) / 1e4).toBeCloseTo(1, 9);
    // Líneas (Firefox) en lugar de píxeles: tres líneas, como una muesca de unos 100 px.
    const lines = wheelZoom(s, -3, 1);
    expect(lines.mode === 'percent' && lines.percent).toBeGreaterThan(110);
    expect(wheelZoom(s * 3.9, -1000, 0)).toEqual({ mode: 'percent', percent: 400 });
    expect(wheelZoom(s / 3.9, 1000, 0)).toEqual({ mode: 'percent', percent: 25 });
  });

  test('touchpad pinch, sent as Ctrl+wheel: told apart from Ctrl+wheel and follows the fingers', () => {
    // Chromium y Firefox: Ctrl+rueda sin la tecla Ctrl pulsada, en píxeles, con deltaY = −100·ln(escala).
    const pinch = { ctrlKey: true, deltaMode: 0, deltaX: 0, deltaY: -100 * Math.log(1.05) };
    expect(isPinchWheel(pinch, false)).toBe(true);
    expect(isPinchWheel(pinch, true)).toBe(false); // con Ctrl pulsado es la rueda
    expect(isPinchWheel({ ...pinch, ctrlKey: false }, false)).toBe(false);
    expect(isPinchWheel({ ...pinch, deltaMode: 1 }, false)).toBe(false);
    // Una muesca de rueda (100 px) con Ctrl pulsado fuera de la ventana: rueda, no pellizco.
    expect(isPinchWheel({ ...pinch, deltaY: -100 }, false)).toBe(false);
    expect(isPinchWheel({ ...pinch, deltaX: 3 }, false)).toBe(false);
    // Con la máquina cargada, Chromium junta varios eventos del pellizco en uno: deltaY de −11 con la
    // CPU frenada ×6. Sigue siendo pellizco.
    expect(isPinchWheel({ ...pinch, deltaY: -11.1 }, false)).toBe(true);
    expect(isPinchWheel({ ...pinch, deltaY: -40 }, false)).toBe(true);
    // Separar los dedos al 105 % amplía un 5 %; los pasos se componen como la escala de los dedos.
    const s = PX_PER_PT;
    expect(pinchWheelZoom(s, pinch.deltaY)).toEqual({ mode: 'percent', percent: expect.closeTo(105, 9) });
    let scale = s;
    for (let i = 0; i < 10; i++) {
      const z = pinchWheelZoom(scale, -100 * Math.log(1.1));
      scale = z.mode === 'percent' ? (z.percent / 100) * PX_PER_PT : scale;
    }
    expect((scale / PX_PER_PT) * 100).toBeCloseTo(100 * 1.1 ** 10, 6);
    expect(pinchWheelZoom(s * 3.99, -5)).toEqual({ mode: 'percent', percent: 400 });
  });

  test('a pinch (many zoom steps in a row) keeps the point under the fingers: each step starts from the exact scroll of the last one', () => {
    const sizes = [a4, a4, a4, a4];
    const anchor = { x: 300, y: 150 };
    // El punto del documento bajo el ancla, en fracciones de su página.
    const under = (l: ReturnType<typeof computeLayout>, s: { left: number; top: number }) => {
      const y = s.top + anchor.y;
      const x = s.left + anchor.x;
      const { page } = positionAt(l, y);
      return { page, fx: (x - l.lefts[page]) / l.widths[page], fy: (y - l.tops[page]) / l.heights[page] };
    };
    // Más estrecha que la página desde el principio: se puede desplazar en los dos ejes.
    let layout = computeLayout(sizes, 600, 1, PX_PER_PT);
    let shown = { left: 97, top: 1517 }; // lo que tiene el contenedor: píxeles enteros
    let last: { left: number; top: number } | null = null;
    const start = under(layout, shown);
    for (let i = 0; i < 18; i++) {
      const next = computeLayout(sizes, 600, 1, layout.scale * 1.032); // ×1,76 en 18 pasos
      const target = anchoredScroll(layout, next, zoomScrollBase(shown, last), anchor);
      last = target;
      shown = { left: Math.round(target.left), top: Math.round(target.top) };
      layout = next;
    }
    const end = under(layout, shown);
    expect(end.page).toBe(start.page);
    // Solo el redondeo del último paso: medio píxel como mucho.
    expect(Math.abs(end.fx - start.fx) * layout.widths[end.page]).toBeLessThanOrEqual(0.5);
    expect(Math.abs(end.fy - start.fy) * layout.heights[end.page]).toBeLessThanOrEqual(0.5);
    // Si la vista se movió (el usuario desplazó), se parte de donde está.
    expect(zoomScrollBase({ left: 0, top: 900 }, { left: 0.4, top: 1517.3 })).toEqual({ left: 0, top: 900 });
    expect(zoomScrollBase({ left: 0, top: 1517 }, { left: 0.4, top: 1517.3 })).toEqual({
      left: 0.4,
      top: 1517.3,
    });
  });

  test('a typed percentage: number with or without %, comma or point; out of range is clamped', () => {
    expect(parsePercent('150')).toBe(150);
    expect(parsePercent(' 150 % ')).toBe(150);
    expect(parsePercent('87,5%')).toBe(87.5);
    expect(parsePercent('87.5')).toBe(87.5);
    expect(parsePercent('10')).toBe(25);
    expect(parsePercent('1000')).toBe(400);
    expect(parsePercent('')).toBeNull();
    expect(parsePercent('abc')).toBeNull();
    expect(parsePercent('1e3')).toBeNull();
  });

  test('anchoring: the document point under the anchor stays under it', () => {
    const pages = Array.from({ length: 20 }, () => a4);
    const before = computeLayout(pages, 1280, 1.5, 2);
    const after = computeLayout(pages, 1280, 1.5, 4);
    const scroll = { left: 0, top: before.tops[6] + 300 };
    const anchor = { x: 640, y: 360 }; // el centro de la vista
    const next = anchoredScroll(before, after, scroll, anchor);
    // El punto bajo el ancla: página 7, a la misma fracción de su alto y de su ancho.
    const fy = (scroll.top + anchor.y - before.tops[6]) / before.heights[6];
    const fx = (scroll.left + anchor.x - before.lefts[6]) / before.widths[6];
    expect((next.top + anchor.y - after.tops[6]) / after.heights[6]).toBeCloseTo(fy, 9);
    expect((next.left + anchor.x - after.lefts[6]) / after.widths[6]).toBeCloseTo(fx, 9);
    // Bajo el puntero, igual: un ancla arriba a la izquierda.
    const corner = anchoredScroll(before, after, scroll, { x: 400, y: 50 });
    const fy2 = (scroll.top + 50 - before.tops[6]) / before.heights[6];
    expect((corner.top + 50 - after.tops[6]) / after.heights[6]).toBeCloseTo(fy2, 9);
    // Nunca un desplazamiento negativo.
    expect(anchoredScroll(after, before, { left: 0, top: 0 }, anchor)).toEqual({ left: 0, top: 0 });
  });
});
