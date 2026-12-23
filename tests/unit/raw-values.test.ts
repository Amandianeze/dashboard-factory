/** lint:no-raw-values (scripts/inventory/code-inventory.ts): what the scanner finds in source. */
import { describe, expect, it } from 'vitest';
import { hitsIn } from '../../scripts/inventory/code-inventory';

const tsx = (className: string) => `export const X = () => <div className="${className}" />;`;
const found = (text: string, file = 'src/components/x.tsx') =>
  hitsIn(file, text).map((h) => `${h.category} ${h.value}`);

describe('raw design values in source', () => {
  it('finds the positive controls: a hex colour and a pixel length', () => {
    expect(found(`export const s = { color: '#ff0000', padding: '13px' };`)).toEqual([
      'color #ff0000',
      'spacing 13px',
    ]);
  });

  it('finds Tailwind arbitrary values, the main styling path', () => {
    expect(found(tsx('p-[13px] w-[217px] hover:rounded-[7px] text-[15px]'))).toEqual([
      'size 13px',
      'size 217px',
      'size 7px',
      'size 15px',
    ]);
    expect(found(tsx('[top:13px] h-[calc(var(--space-2)*3)]'))).toEqual([
      'size top:13px',
      'size calc(var(--space-2)*3)',
    ]);
  });

  it('allows arbitrary values made of token variables, and zero', () => {
    expect(
      found(
        tsx(
          'm-[0] top-[0] h-[var(--space-2)] w-(--skeleton-kpi-width) bg-(--button-primary-bg) [font:var(--kpi-value-typography-font)] data-[state=open]:flex',
        ),
      ),
    ).toEqual([]);
  });

  it('finds colours written with any CSS colour function', () => {
    expect(
      found(`export const s = { a: 'oklch(60% 0.2 250)', b: 'color-mix(in srgb, red, blue)' };`),
    ).toEqual(['color oklch(60% 0.2 250)', 'color color-mix(in srgb, red, blue)']);
    expect(found('.x {\n  color: lab(50% 40 59);\n}\n', 'src/x.css')).toEqual([
      'color lab(50% 40 59)',
    ]);
  });
});
