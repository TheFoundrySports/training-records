import { defineConfig, devices } from '@playwright/test'

// The default keeps CI on 5173. PLAYWRIGHT_PORT exists for a local run when
// another application already holds that port.
const port = process.env.PLAYWRIGHT_PORT || '5173'
const baseURL = `http://localhost:${port}`

/**
 * Playwright configuration.
 *
 * Projects:
 *   setup    — runs auth.setup.ts once to save .auth/athlete.json and
 *              .auth/admin.json
 *   chromium — the nine feature specs, authenticated (depends on setup)
 *   admin    — the admin-only specs, authenticated as the seeded admin
 *              (depends on setup)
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
      // One file, two storage states: auth.setup.ts logs in as the athlete
      // and as the admin. The pattern also covers a standalone
      // auth.admin.setup.ts — that name does not contain auth.setup.ts, so
      // it needs the extra branch.
      testMatch: /auth(\.admin)?\.setup\.ts/,
    },

    // ── Authenticated tests (default) ──────────────────────────────────────
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        storageState: '.auth/athlete.json',
      },
      dependencies: ['setup'],
      // The feature specs of this project, and nothing else. The a11y
      // specs, the calendar spec, auth.setup.ts, auth.spec.ts and
      // belt-progression.spec.ts each belong to their own project below, so
      // collecting them here would run them a second time under the athlete
      // storage state.
      testMatch:
        /\/(smoke|bjj-admin-techniques|bjj-dashboard\.d[12]|bjj-workout|garmin-import|load-workout|workout-type-picker|workout-with-format|role)\.spec\.ts$/,
    },

    // ── Admin tests (admin session) ───────────────────────────────────────
    {
      name: 'admin',
      use: {
        ...devices['Desktop Chrome'],
        storageState: '.auth/admin.json',
      },
      dependencies: ['setup'],
      // The admin-only specs: the admin dashboard widget and the admin-side
      // auth flows. The `chromium` project does not collect them: it matches
      // the nine feature specs by name.
      testMatch: /(bjj-dashboard\.admin|invite|admin-user)\.spec\.ts$/,
    },

    // ── Unauthenticated tests ──────────────────────────────────────────────
    {
      name: 'anon',
      use: {
        ...devices['Desktop Chrome'],
        storageState: { cookies: [], origins: [] },
      },
      // The unauthenticated specs: the login flow (auth.spec.ts), the public
      // sign-up (register.spec.ts), the password reset (reset.spec.ts) and
      // the authorization of the mail relay (send-email-auth.spec.ts). All
      // run without a storage state.
      testMatch: /\/(auth|register|reset|send-email-auth)\.spec\.ts$/,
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
