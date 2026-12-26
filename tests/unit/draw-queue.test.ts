import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cancelDraw, queueDraw } from '../../src/hooks/useDrawTurn';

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

const chart = (contains = () => false) => ({ current: { contains } as unknown as Element });

test('draws one chart per frame, in order, and never in the same task as the click', () => {
  const drawn: string[] = [];
  queueDraw(() => drawn.push('a'), chart());
  queueDraw(() => drawn.push('b'), chart());
  expect(drawn).toEqual([]);
  vi.advanceTimersByTime(17);
  expect(drawn).toEqual(['a']);
  vi.advanceTimersByTime(17);
  expect(drawn).toEqual(['a', 'b']);
});

test('a cancelled draw never runs, and one that throws does not stop the rest', () => {
  const drawn: string[] = [];
  const cancelled = () => drawn.push('cancelled');
  queueDraw(() => {
    throw new Error('broken chart');
  }, chart());
  queueDraw(cancelled, chart());
  queueDraw(() => drawn.push('last'), chart());
  cancelDraw(cancelled);
  expect(() => vi.runAllTimers()).toThrow('broken chart');
  vi.runAllTimers();
  expect(drawn).toEqual(['last']);
});

test('while changes keep coming, the first chart follows them and the others wait 1 s at most', () => {
  const drawn: { name: string; at: number }[] = [];
  const start = performance.now();
  const draws = ['a', 'b', 'c'].map(
    (name) => () => drawn.push({ name, at: performance.now() - start }),
  );
  for (let frame = 0; frame < 150; frame++) {
    for (const draw of draws) queueDraw(draw, chart());
    vi.advanceTimersByTime(17);
  }
  draws.forEach(cancelDraw);
  expect(drawn.slice(0, 20).every(({ name }) => name === 'a')).toBe(true);
  for (const name of ['a', 'b', 'c']) {
    const times = [0, ...drawn.filter((d) => d.name === name).map((d) => d.at)];
    expect(times.length).toBeGreaterThan(2);
    expect(Math.max(...times.slice(1).map((t, i) => t - times[i]!))).toBeLessThan(1100);
  }
});
