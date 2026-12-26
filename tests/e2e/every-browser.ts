/** `test` for the files that run in every project of playwright.config.ts. */
import { test as base } from '@playwright/test';

/**
 * A machine without Firefox or WebKit, or without the libraries they need, skips their tests and
 * says why. CI has them all, so there a browser that doesn't start fails the tests.
 */
export const test = base.extend<{ skipWithoutBrowser: void }, { noBrowser: string }>({
  noBrowser: [
    async ({ playwright, browserName, launchOptions }, use) => {
      let reason = '';
      if (!process.env.CI && browserName !== 'chromium')
        try {
          await (await playwright[browserName].launch(launchOptions)).close();
        } catch (e) {
          reason = `${browserName} doesn't start on this machine`;
          console.log(`SKIPPED: ${reason}. ${String(e).split('\n')[0]}`);
        }
      await use(reason);
    },
    { scope: 'worker' },
  ],
  skipWithoutBrowser: [
    async ({ noBrowser }, use, testInfo) => {
      testInfo.skip(!!noBrowser, noBrowser);
      await use();
    },
    { auto: true },
  ],
});
