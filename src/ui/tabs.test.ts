import { describe, expect, test } from 'vitest';
import { EMPTY_TABS, activateTab, activeTab, closeTab, cycleTab, findTab, openTab, type Tabs } from './tabs';

interface T {
  uid: number;
  key: string;
}
const tab = (uid: number, key = `k${uid}`): T => ({ uid, key });
const three = (): Tabs<T> =>
  [tab(1), tab(2), tab(3)].reduce((s, t) => openTab(s, t).tabs, EMPTY_TABS as Tabs<T>);

describe('tab model', () => {
  test('opening adds the tab at the end and activates it', () => {
    const s = three();
    expect(s.list.map((t) => t.uid)).toEqual([1, 2, 3]);
    expect(activeTab(s)?.uid).toBe(3);
  });

  test('opening a file that is already open activates its tab instead of duplicating it', () => {
    const s = activateTab(three(), 1);
    const again = openTab(s, tab(9, 'k2'));
    expect(again.added).toBe(false);
    expect(again.tabs.list).toHaveLength(3);
    expect(activeTab(again.tabs)?.uid).toBe(2);
    expect(findTab(again.tabs, 'k2')?.uid).toBe(2);
    expect(findTab(again.tabs, 'nope')).toBeUndefined();
  });

  test('closing the active tab activates the one beside it (right, or left at the end)', () => {
    let s = activateTab(three(), 2);
    s = closeTab(s, 2);
    expect(s.list.map((t) => t.uid)).toEqual([1, 3]);
    expect(activeTab(s)?.uid).toBe(3);
    s = closeTab(s, 3);
    expect(activeTab(s)?.uid).toBe(1);
  });

  test('closing an inactive tab keeps the active one; closing the last leaves none', () => {
    let s = activateTab(three(), 3);
    s = closeTab(s, 1);
    expect(activeTab(s)?.uid).toBe(3);
    s = closeTab(closeTab(s, 2), 3);
    expect(s.list).toEqual([]);
    expect(activeTab(s)).toBeNull();
    expect(closeTab(s, 7)).toBe(s);
  });

  test('next and previous go round', () => {
    let s = activateTab(three(), 3);
    s = cycleTab(s, 1);
    expect(activeTab(s)?.uid).toBe(1);
    s = cycleTab(s, -1);
    expect(activeTab(s)?.uid).toBe(3);
    expect(cycleTab(EMPTY_TABS, 1)).toBe(EMPTY_TABS);
  });
});
