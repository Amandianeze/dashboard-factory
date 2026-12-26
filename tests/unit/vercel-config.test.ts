import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ROOT } from '../../scripts/lib/root';

const Config = z.strictObject({
  $schema: z.string(),
  routes: z.tuple([
    z.strictObject({ handle: z.literal('hit') }),
    z.strictObject({
      src: z.string(),
      headers: z.strictObject({ 'Cache-Control': z.string() }),
      continue: z.literal(true),
    }),
  ]),
});

describe('vercel.json', () => {
  // Vercel's `headers` key also matches a missing file. A tab left open over a deploy would then keep
  // the 404 for a removed chunk for a year. Routes after `handle: hit` only see files that exist.
  it('caches hashed build files for a year, and only when the file exists', () => {
    const [, rule] = Config.parse(
      JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')),
    ).routes;
    expect(rule.headers['Cache-Control']).toBe('public, max-age=31536000, immutable');

    const cached = (path: string) => new RegExp(rule.src).test(path);
    expect(cached('/assets/index-C0OHJzbT.js')).toBe(true);
    // These keep their name when their content changes, so browsers must keep checking them.
    for (const path of ['/', '/index.html', '/data/sales_daily.json', '/favicon.svg'])
      expect(cached(path), path).toBe(false);
  });
});
