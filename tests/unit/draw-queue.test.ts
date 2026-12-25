import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { queueDraw } from '../../src/hooks/useDrawTurn';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { hidden: false });
  vi.stubGlobal('window', { addEventListener: () => {} });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 16));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('draws one chart per frame, in order, and never in the same task as the click', () => {
  const drawn: string[] = [];
  queueDraw(() => drawn.push('a'));
  queueDraw(() => drawn.push('b'));
  expect(drawn).toEqual([]);
  vi.advanceTimersByTime(17);
  expect(drawn).toEqual(['a']);
  vi.advanceTimersByTime(17);
  expect(drawn).toEqual(['a', 'b']);
});

test('a cancelled draw never runs, and one that throws does not stop the rest', () => {
  const drawn: string[] = [];
  queueDraw(() => {
    throw new Error('broken chart');
  });
  queueDraw(() => drawn.push('cancelled'))();
  queueDraw(() => drawn.push('last'));
  expect(() => vi.runAllTimers()).toThrow('broken chart');
  vi.runAllTimers();
  expect(drawn).toEqual(['last']);
});
