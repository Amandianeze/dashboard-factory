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
          'm-[0] top-[0] h-[var(--space-2)] p-[var(--space-2,var(--space-1))] w-(--skeleton-kpi-width) bg-(--button-primary-bg) [font:var(--kpi-value-typography-font)] data-[state=open]:flex',
        ),
      ),
    ).toEqual([]);
  });

  it('judges the utility and size queries, not the selectors in front of a utility', () => {
    expect(
      found(
        tsx('data-[step=2]:block data-[size=13px]:block [&:nth-child(2)]:m-[0] [&>svg]:p-[13px]'),
      ),
    ).toEqual(['size 13px']);
    expect(
      found(
        tsx('min-[723px]:flex max-[50vw]:flex @min-[72ch]:flex @[600px]:flex @max-[var(--x)]:flex'),
      ),
    ).toEqual(['size 723px', 'size 50vw', 'size 72ch', 'size 600px']);
  });

  it('finds colours written with any CSS colour function', () => {
    expect(
      found(`export const s = { a: 'oklch(60% 0.2 250)', b: 'color-mix(in srgb, red, blue)' };`),
    ).toEqual(['color oklch(60% 0.2 250)', 'color color-mix(in srgb, red, blue)']);
    expect(found('.x {\n  color: lab(50% 40 59);\n}\n', 'src/x.css')).toEqual([
      'color lab(50% 40 59)',
    ]);
    // Tailwind writes a space as `_`; a mix of tokens alone holds no raw value.
    expect(
      found(tsx('bg-[linear-gradient(var(--color-bg-surface),_rgb(0,0,0))] collab(1)')),
    ).toEqual(['color rgb(0,0,0)']);
    expect(
      found(
        `export const s = { a: 'color-mix(in srgb, var(--a), var(--b))', b: 'color-mix(in srgb, var(--a) 40%, var(--b))' };`,
      ),
    ).toEqual(['color color-mix(in srgb, var(--a) 40%, var(--b))']);
    // A raw fallback inside var() is still a raw value.
    expect(
      found(
        `export const s = { a: 'rgb(var(--accent-channels, 255 0 0))', b: 'color-mix(in srgb, var(--a, #ff0000), var(--b))', c: 'color-mix(in srgb, var(--a-1, var(--c-2)), var(--b))' };`,
      ),
    ).toEqual([
      'color rgb(var(--accent-channels, 255 0 0))',
      'color color-mix(in srgb, var(--a, #ff0000), var(--b))',
    ]);
    // Arguments that nest calls stay one colour.
    expect(found(`export const c = 'oklch(calc(0.7 - var(--delta)) 0.2 250)';`)).toEqual([
      'color oklch(calc(0.7 - var(--delta)) 0.2 250)',
    ]);
  });

  it('finds a raw colour mixed with a token, in any letter case (CSS)', () => {
    const css = [
      '.x {',
      '  color: color-mix(in srgb, var(--brand), #fff);',
      '  background: OKLCH(60% 0.2 250);',
      '  border-color: color-mix(in srgb, var(--a), var(--b));',
      // A digit in a token name is not a number, also in a fallback and before a space.
      '  outline-color: rgb(var(--color-1, var(--color-2)));',
      '  fill: rgb(var(--accent-2 ));',
      '}',
    ].join('\n');
    expect(hitsIn('src/x.css', css).map((h) => `${h.kind}: ${h.value}`)).toEqual([
      'raw-usage: color-mix(in srgb, var(--brand), #fff)',
      'raw-usage: OKLCH(60% 0.2 250)',
      'token-reference: color-mix(in srgb, var(--a), var(--b))',
      'token-reference: rgb(var(--color-1, var(--color-2)))',
      'token-reference: rgb(var(--accent-2 ))',
    ]);
  });
});
