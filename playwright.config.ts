import { defineConfig, devices } from '@playwright/test'

// The default keeps CI on 5173. PLAYWRIGHT_PORT exists for a local run when
// another application already holds that port.
const port = process.env.PLAYWRIGHT_PORT || '5173'
const baseURL = `http://localhost:${port}`

/**
 * Playwright configuration.
 *
 * Projects:
 *   setup    — runs auth.setup.ts once to save .auth/athlete.json
 *   chromium — the nine feature specs, authenticated (depends on setup)
 *   anon     — auth.spec.ts unauthenticated tests (no storageState)
 *
 * Prerequisites:
 *   1. supabase start
 *   2. supabase db reset   (seeds exercises + public_wods)
 *   3. bash scripts/seed-users.sh
 *   4. npm run dev  (or use webServer below)
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',

  use: {
    baseURL,
    trace: 'on-first-retry',
  },

  projects: [
    // ── Auth setup ─────────────────────────────────────────────────────────
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
    },

    // ── Authenticated tests (default) ──────────────────────────────────────
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        storageState: '.auth/athlete.json',
      },
      dependencies: ['setup'],
      // The nine feature specs of this project, and nothing else. The a11y
      // specs, the calendar spec, auth.setup.ts, auth.spec.ts and
      // belt-progression.spec.ts each belong to their own project below, so
      // collecting them here would run them a second time under the athlete
      // storage state.
      testMatch:
        /\/(smoke|bjj-admin-techniques|bjj-dashboard\.d[12]|bjj-workout|garmin-import|load-workout|workout-type-picker|workout-with-format)\.spec\.ts$/,
    },

    // ── Unauthenticated tests ──────────────────────────────────────────────
    {
      name: 'anon',
      use: {
        ...devices['Desktop Chrome'],
        storageState: { cookies: [], origins: [] },
      },
      testMatch: /auth\.spec\.ts/,
    },

    // ── Calendar E2E tests (authenticated) ───────────────────────────────────
    {
      name: 'calendar-e2e',
      use: {
        ...devices['Desktop Chrome'],
        storageState: '.auth/athlete.json',
      },
      testMatch: /calendar\.e2e\.spec\.ts/,
      dependencies: ['setup'],
    },

    // ── Accessibility tests (authenticated) ────────────────────────────────
    {
      name: 'a11y',
      use: {
        ...devices['Desktop Chrome'],
        storageState: '.auth/athlete.json',
      },
      testMatch: /a11y\/.*\.spec\.ts/,
      dependencies: ['setup'],
    },

    // ── Belt Progression E2E tests (authenticated) ─────────────────────────
    {
      name: 'belt-progression',
      use: {
        ...devices['Desktop Chrome'],
        storageState: '.auth/athlete.json',
      },
      testMatch: /belt-progression\.spec\.ts/,
      dependencies: ['setup'],
    },
  ],

  webServer: {
    command: `npm run dev -- --port ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
})
