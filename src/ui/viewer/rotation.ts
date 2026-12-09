/**
 * Giro de la vista (spec 001, F-02), sin DOM: puntos y cajas de la página sin girar (fracciones de su
 * ancho y su alto, desde arriba a la izquierda) en la página girada a la derecha.
 */
import type { Area, Rotation } from '../../engine/engine';

export function rotatePoint(fx: number, fy: number, rotation: Rotation): [number, number] {
  if (rotation === 90) return [1 - fy, fx];
  if (rotation === 180) return [1 - fx, 1 - fy];
  if (rotation === 270) return [fy, 1 - fx];
  return [fx, fy];
}

export function rotateArea(area: Area, rotation: Rotation): Area {
  if (rotation === 0) return area;
  const [x0, y0] = rotatePoint(area.left, area.top, rotation);
  const [x1, y1] = rotatePoint(area.right, area.bottom, rotation);
  return { left: Math.min(x0, x1), top: Math.min(y0, y1), right: Math.max(x0, x1), bottom: Math.max(y0, y1) };
}

/** R (`1`) gira a la derecha; Mayús+R (`-1`), a la izquierda. */
export function nextRotation(rotation: Rotation, step: 1 | -1): Rotation {
  return ((((rotation + step * 90) % 360) + 360) % 360) as Rotation;
}
