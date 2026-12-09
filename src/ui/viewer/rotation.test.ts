import { describe, expect, it } from 'vitest';
import { nextRotation, rotateArea, rotatePoint } from './rotation';

describe('rotatePoint', () => {
  it('lleva la esquina superior izquierda a donde queda tras girar la página', () => {
    expect(rotatePoint(0, 0, 0)).toEqual([0, 0]);
    expect(rotatePoint(0, 0, 90)).toEqual([1, 0]); // a la derecha: arriba a la derecha
    expect(rotatePoint(0, 0, 180)).toEqual([1, 1]);
    expect(rotatePoint(0, 0, 270)).toEqual([0, 1]);
  });

  it('cuatro giros de 90° dejan el punto donde estaba', () => {
    let p: [number, number] = [0.2, 0.7];
    for (let k = 0; k < 4; k++) p = rotatePoint(p[0], p[1], 90);
    expect(p[0]).toBeCloseTo(0.2);
    expect(p[1]).toBeCloseTo(0.7);
  });
});

describe('rotateArea', () => {
  const area = { left: 0.1, top: 0.2, right: 0.4, bottom: 0.3 };

  it('sin giro, la misma caja', () => {
    expect(rotateArea(area, 0)).toEqual(area);
  });

  it('a 90°, la franja de arriba pasa a la derecha', () => {
    const r = rotateArea(area, 90);
    expect(r.left).toBeCloseTo(0.7);
    expect(r.right).toBeCloseTo(0.8);
    expect(r.top).toBeCloseTo(0.1);
    expect(r.bottom).toBeCloseTo(0.4);
  });

  it('a 180° y 270°, ordenada (izquierda < derecha, arriba < abajo)', () => {
    for (const rotation of [180, 270] as const) {
      const r = rotateArea(area, rotation);
      expect(r.left).toBeLessThan(r.right);
      expect(r.top).toBeLessThan(r.bottom);
    }
    const r = rotateArea(area, 180);
    expect(r.left).toBeCloseTo(0.6);
    expect(r.top).toBeCloseTo(0.7);
  });
});

describe('nextRotation', () => {
  it('gira de 90 en 90, con vuelta, a la derecha y a la izquierda', () => {
    expect(nextRotation(0, 1)).toBe(90);
    expect(nextRotation(270, 1)).toBe(0);
    expect(nextRotation(0, -1)).toBe(270);
    expect(nextRotation(90, -1)).toBe(0);
  });
});
