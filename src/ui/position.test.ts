import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { POSITION_SAVE_DELAY_MS, createDebouncedSaver } from './position';

describe('when the position is saved (F-07)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('500 ms after scrolling stops, once, with the last position', () => {
    expect(POSITION_SAVE_DELAY_MS).toBe(500);
    const save = vi.fn();
    const saver = createDebouncedSaver<number>(save);
    saver.schedule(1);
    vi.advanceTimersByTime(300);
    saver.schedule(2); // sigue desplazándose: vuelve a empezar la cuenta
    vi.advanceTimersByTime(499);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(2);
    vi.advanceTimersByTime(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  test('flush saves at once (switching or closing a tab, hiding the page, closing the app)', () => {
    const save = vi.fn();
    const saver = createDebouncedSaver<number>(save);
    saver.schedule(7);
    saver.flush();
    expect(save).toHaveBeenCalledWith(7);
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1); // el temporal ya no guarda otra vez
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1); // nada pendiente, nada que guardar
  });

  test('cancel drops what was pending', () => {
    const save = vi.fn();
    const saver = createDebouncedSaver<number>(save);
    saver.schedule(3);
    saver.cancel();
    vi.advanceTimersByTime(1000);
    saver.flush();
    expect(save).not.toHaveBeenCalled();
  });
});
