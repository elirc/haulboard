import { defineConfig } from '@playwright/test';

/** Runs against the stack from `docker compose up --build --detach --wait`. */
export default defineConfig({
  testDir: 'tests',
  forbidOnly: Boolean(process.env.CI),
  // The tests share one database, and the pictures should show the same data every time.
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.WEB_URL ?? 'http://localhost:5400',
    // The Chrome that is already on the machine, so that there is nothing to download.
    channel: 'chrome',
    locale: 'en-US',
    timezoneId: 'America/Chicago',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'laptop', use: { viewport: { width: 1366, height: 768 } } },
    {
      name: 'phone',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
});
